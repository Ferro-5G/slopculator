import { Fragment, memo, useCallback, useLayoutEffect, useMemo, useReducer, useRef, useState, type Dispatch, type RefObject } from 'react';
import { Check, Layers, Minus, Plus, RotateCcw, SlidersHorizontal } from 'lucide-react';
import type { RowInput, RowResult } from '../engine/document';
import type { Settings } from '../engine/evaluator';
import { buildScene, describeScene, legendRows, plotChoices, sceneHint, sceneLabels, type PlotChoice } from '../ui/graph3d';
import type { Palette } from '../ui/palettes';
import { HOME_VIEW, orbit, projectScene, zoom, type OrbitView, type ProjectedScene, type Scene3D } from '../ui/scene3d';
import { ENDS, INPUT_AXES, startViewer, updateViewer, type ViewerAction, type ViewerState } from '../ui/viewer3d';
import { GlassSegmented, GlassSegmentedItem } from '@moerat/liquid-glass/react';
import { useGlassControls } from './glass/scene';
import { createSurface } from './surface3d';
import { Button, handleChoiceKeys, Modal } from './ui';

type Surface = ReturnType<typeof createSurface>;
interface ThemeInk { key: string; border: string; muted: string; ground: string }

function readThemeInk(el: HTMLElement, cache: ThemeInk): ThemeInk {
  const root = document.documentElement;
  const key = `${root.className}|${root.dataset.oled ?? ''}|${root.dataset.theme ?? ''}|${root.dataset.contrast ?? ''}|${root.getAttribute('style') ?? ''}`;
  if (cache.key === key) return cache;
  const css = getComputedStyle(el);
  cache.key = key;
  cache.border = css.getPropertyValue('--border').trim();
  cache.muted = css.getPropertyValue('--muted-foreground').trim();
  cache.ground = css.getPropertyValue('--background').trim();
  return cache;
}

function prepare(canvas: HTMLCanvasElement, width: number, height: number, dpr: number) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const w = Math.round(width * dpr), h = Math.round(height * dpr);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.lineCap = ctx.lineJoin = 'round';
  return ctx;
}

function strokes(ctx: CanvasRenderingContext2D, edges: ProjectedScene['grid'], ink: string, weight: number) {
  ctx.beginPath();
  for (let i = 0; i < edges.length; i++) {
    const { a, b } = edges[i];
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
  }
  ctx.strokeStyle = ink;
  ctx.lineWidth = weight;
  ctx.stroke();
}

function drawBase(ctx: CanvasRenderingContext2D, frame: ProjectedScene, ink: ThemeInk) {
  strokes(ctx, frame.grid, ink.border, 0.9);
  strokes(ctx, frame.axes, ink.muted, 1.25);
  const faces = frame.faces;
  if (!faces.length) return;
  ctx.strokeStyle = 'rgba(11,21,55,0.4)';
  ctx.lineWidth = 0.75;
  let lastColor = '';
  for (let i = 0; i < faces.length; i++) {
    const { points, color, wire } = faces[i];
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (let k = 1; k < points.length; k++) ctx.lineTo(points[k][0], points[k][1]);
    ctx.closePath();
    if (color !== lastColor) { ctx.fillStyle = color; lastColor = color; }
    ctx.fill();
    if (wire) {
      if (wire.length) {
        ctx.beginPath();
        for (let w = 0; w < wire.length; w++) {
          const [a, b] = wire[w];
          ctx.moveTo(points[a][0], points[a][1]);
          ctx.lineTo(points[b][0], points[b][1]);
        }
        ctx.stroke();
      }
    } else {
      ctx.stroke();
    }
  }
}

function drawPaths(ctx: CanvasRenderingContext2D, frame: ProjectedScene, ground: string) {
  for (let i = 0; i < frame.paths.length; i++) {
    const { lines, color, dot, radius, hollow } = frame.paths[i];
    if (lines.length) {
      strokes(ctx, lines, ground, 5);
      strokes(ctx, lines, color, 3);
    }
    if (dot) {
      ctx.beginPath();
      ctx.arc(dot[0], dot[1], radius, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.strokeStyle = ground;
      ctx.lineWidth = 3;
      if (!lines.length) ctx.stroke();
      ctx.fill();
      if (hollow) {
        ctx.beginPath();
        ctx.arc(dot[0], dot[1], radius / 2, 0, Math.PI * 2);
        ctx.fillStyle = ground;
        ctx.fill();
      }
    }
  }
}

const AXIS_NAMES = ['x', 'y', 'z'] as const;

const Viewport = memo(function Viewport({ scene }: { scene: Scene3D }) {
  const viewRef = useRef<OrbitView>(HOME_VIEW);
  const drag = useRef<{ pointer: number; x: number; y: number; view: OrbitView } | null>(null);
  const paper = useRef<HTMLCanvasElement>(null);
  const labelEls = useRef<(HTMLSpanElement | null)[]>([]);
  const themeInk = useRef<ThemeInk>({ key: '', border: '', muted: '', ground: '' });
  const repaintRef = useRef<() => void>(() => {});
  const [surface, setSurface] = useState<Surface | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const measure = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const observer = new ResizeObserver(([{ contentRect: { width, height } }]) => setSize({ width, height }));
    observer.observe(el);
    // Repaint when root theme attributes change (Light/Dark/OLED/High Contrast) while the viewer is open.
    const themeObserver = new MutationObserver(() => repaintRef.current());
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'style', 'data-oled', 'data-theme', 'data-contrast'],
    });
    return () => {
      observer.disconnect();
      themeObserver.disconnect();
    };
  }, []);
  const hasFaces = scene.layers.some((l) => l.faces.length);
  // Acquire WebGL2 on the first surface and reuse it across visibility changes. Context loss uses the software mesh.
  const attachSurface = useCallback((canvas: HTMLCanvasElement | null) => {
    if (!canvas) return;
    let renderer: Surface | undefined;
    const fallback = () => setSurface(null);
    canvas.addEventListener('webglcontextlost', fallback);
    const context = canvas.getContext('webgl2', { alpha: true, antialias: true, preserveDrawingBuffer: true });
    if (context) {
      try {
        renderer = createSurface(canvas, context);
        setSurface(renderer);
      } catch {
        // Software fallback stays active if shader compilation fails on a driver.
      }
    }
    return () => {
      canvas.removeEventListener('webglcontextlost', fallback);
      renderer?.dispose();
    };
  }, []);

  const { width, height } = size;
  const gpu = hasFaces ? surface : null;

  // Imperative draw keeps orbit drags free of React re-renders and style recalculations.
  const renderView = useCallback((nextView: OrbitView) => {
    viewRef.current = nextView;
    const canvas = paper.current;
    if (!canvas || !width || !height) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const base = prepare(canvas, width, height, dpr);
    if (!base) return;
    const ink = readThemeInk(canvas, themeInk.current);
    const frame = projectScene(scene, nextView, width, height, !gpu, !gpu);
    drawBase(base, frame, ink);
    if (gpu) {
      gpu.draw(scene, nextView, width, height, dpr, ink.ground);
    } else if (frame.paths.length) {
      drawPaths(base, frame, ink.ground);
    }
    for (let i = 0; i < AXIS_NAMES.length; i++) {
      const el = labelEls.current[i];
      if (!el) continue;
      const found = frame.labels.find((l) => l.name === AXIS_NAMES[i]);
      if (found) {
        el.style.display = '';
        el.style.left = `${found.label[0]}px`;
        el.style.top = `${found.label[1]}px`;
      } else {
        el.style.display = 'none';
      }
    }
  }, [scene, width, height, gpu]);

  useLayoutEffect(() => {
    repaintRef.current = () => renderView(viewRef.current);
    renderView(viewRef.current);
  }, [renderView]);

  const drawn = scene.layers.some((l) => l.vertices.length);
  const labels = useMemo(() => (drawn ? sceneLabels(scene) : []), [scene, drawn]);
  return (
    <div className="spatial-plot" data-base-ui-swipe-ignore="">
      <div ref={measure} role="group" tabIndex={0} aria-label={describeScene(scene, labels)}
        aria-describedby="spatial-hint" data-plot-renderer={gpu ? 'webgl2' : 'canvas'}
        className="relative min-h-0 flex-1 touch-none cursor-grab overflow-hidden select-none active:cursor-grabbing focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ring)]"
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY, view: viewRef.current };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (d?.pointer === e.pointerId) renderView(orbit(d.view, e.clientX - d.x, e.clientY - d.y));
        }}
        onLostPointerCapture={(e) => { if (drag.current?.pointer === e.pointerId) drag.current = null; }}
        onKeyDown={(e) => {
          const view = viewRef.current;
          switch (e.key) {
            case 'ArrowLeft': renderView(orbit(view, -26, 0)); break;
            case 'ArrowRight': renderView(orbit(view, 26, 0)); break;
            case 'ArrowUp': renderView(orbit(view, 0, -26)); break;
            case 'ArrowDown': renderView(orbit(view, 0, 26)); break;
            case '+': case '=': renderView(zoom(view, 1.25)); break;
            case '-': renderView(zoom(view, 0.8)); break;
            case 'Home': renderView(HOME_VIEW); break;
            default: return;
          }
          e.preventDefault();
        }}>
        <canvas aria-hidden data-lg-ignore="" ref={paper} className="absolute inset-0 size-full" />
        {(hasFaces || surface) && <canvas aria-hidden data-lg-ignore="" data-mesh ref={attachSurface} className="absolute inset-0 size-full" hidden={!gpu} />}
        {AXIS_NAMES.map((name, i) => (
          <span aria-hidden key={name} ref={(el) => { labelEls.current[i] = el; }}
            className="absolute -translate-1/2 rounded-full bg-[var(--background)] px-1 font-mono text-xs font-semibold"
            style={{ display: 'none' }}>{name}</span>
        ))}
      </div>
      <div className="spatial-scale" aria-live="polite">
        {labels.map((s) => <span key={s}>{s}</span>)}
      </div>
      <div className="spatial-tools flex items-center justify-between gap-1 border-t border-[var(--border)] px-2 py-1">
        <span id="spatial-hint" className="pl-1 text-xs text-[var(--muted-foreground)]">
          {sceneHint(scene)}{drawn && <span className="pointer-coarse:hidden max-[830px]:hidden"> or use the arrow keys</span>}
        </span>
        <div className="flex gap-0.5">
          <Button size="icon" variant="ghost" aria-label="Zoom out" title="Zoom out" onClick={() => renderView(zoom(viewRef.current, 0.8))}><Minus className="size-4" /></Button>
          <Button size="icon" variant="ghost" aria-label="Reset view" title="Reset view" onClick={() => renderView(HOME_VIEW)}><RotateCcw className="size-4" /></Button>
          <Button size="icon" variant="ghost" aria-label="Zoom in" title="Zoom in" onClick={() => renderView(zoom(viewRef.current, 1.25))}><Plus className="size-4" /></Button>
        </div>
      </div>
    </div>
  );
});

/** Breaks a formula between its terms. A browser would also break after a minus sign and leave "π)" on a line alone. */
const formulaParts = (text: string) => text.split(' ').map((part, i) => (
  <Fragment key={i}>{i > 0 && ' '}<span className="inline-block max-w-full align-top [overflow-wrap:anywhere]">{part}</span></Fragment>
));

type PanelProps = { state: ViewerState; dispatch: Dispatch<ViewerAction> };

function Legend({ choices, scene, dispatch, add }: { choices: PlotChoice[]; scene: Scene3D; add: (text: string) => void } & Pick<PanelProps, 'dispatch'>) {
  return (
    <div role="group" aria-label="3D plots" className="min-h-0 overflow-y-auto overscroll-contain">
      {legendRows(choices, scene).map(({ id, label, detail, firstExample, text, color, ink, checked, addLabel }, i) => {
        const description = 'plot-' + i;
        return (
          <div key={id}>
            {firstExample && (
              <div className="flex items-center justify-between px-2 py-2 text-xs text-[var(--muted-foreground)]">
                <span className="font-medium">Examples</span><span>Add to sheet</span>
              </div>
            )}
            <div className="spatial-row" data-visible={checked}>
              <button type="button" className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-lg px-2 py-2 text-left"
                aria-label={label} aria-pressed={checked} aria-describedby={description} title={text} onClick={() => dispatch({ type: 'toggle', id })}>
                <span className="flex size-[18px] shrink-0 items-center justify-center rounded-full border-2"
                  style={{ borderColor: color, backgroundColor: checked ? color : undefined, color: ink }}>
                  {checked && <Check className="size-3.5" strokeWidth={3} />}
                </span>
                <span className="min-w-0" id={description}>
                  <span className="block text-[13px] font-semibold">{label}
                    <span className="ml-2 text-xs font-normal text-[var(--muted-foreground)]">{detail}</span>
                  </span>
                  <code className="line-clamp-2 text-xs">{formulaParts(text)}</code>
                </span>
              </button>
              {addLabel && <Button variant="ghost" size="icon" aria-label={addLabel} title={addLabel}
                onClick={() => add(text)}><Plus className="size-4" /></Button>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

const focusField = (input: HTMLInputElement | null) => input?.focus();
const focusPlots = (tab: HTMLButtonElement | null) => tab?.focus({ preventScroll: true });

function Ranges({ state, dispatch, deg }: PanelProps & { deg: boolean }) {
  const { fields, problem } = state;
  if (!fields) return null;
  return (
    <form className="spatial-fields min-h-0 overflow-y-auto overscroll-contain px-0.5 py-1"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
        e.preventDefault();
        e.stopPropagation();
        dispatch({ type: 'cancel' });
      }}
      onSubmit={(e) => { e.preventDefault(); dispatch({ type: 'apply' }); }}>
      <div className="spatial-bounds grid grid-cols-[auto_1fr_1fr] items-center gap-2">
        {INPUT_AXES.map((axis) => (
          <div className="contents" key={axis}>
            <span className="spatial-end col-start-2 text-xs font-medium">Min</span>
            <span className="spatial-end text-xs font-medium">Max</span>
            <span className="px-1 font-mono text-sm font-semibold">{axis}</span>
            {ENDS.map((end) => {
              const invalid = problem?.axis === axis && problem.end === end;
              return <input key={end} type="text" autoComplete="off" spellCheck={false} autoCapitalize="none" maxLength={64}
                className="dialog-field h-10 min-w-0 rounded-lg border bg-[var(--well)] px-2 font-mono text-base outline-none focus:ring-2 focus:ring-inset focus:ring-[var(--ring)] aria-invalid:ring-2 aria-invalid:ring-inset aria-invalid:ring-[var(--destructive)] pointer-coarse:h-11"
                aria-label={axis + ' ' + end} aria-invalid={invalid} aria-describedby={invalid ? 'range-problem' : undefined} ref={invalid ? focusField : undefined}
                value={fields[axis][end]} onChange={(e) => dispatch({ type: 'field', axis, end, value: e.target.value })} />;
            })}
          </div>
        ))}
      </div>
      {problem ? <p id="range-problem" role="alert" className="my-2 text-xs text-[var(--destructive)]">{problem.message}</p>
        : <p className="my-2 text-xs text-[var(--muted-foreground)]">x and y for surfaces, t for curves ({deg ? 'deg' : 'rad'}).</p>}
      <div className="spatial-actions flex flex-wrap justify-end gap-1">
        <Button className="mr-auto" size="sm" variant="ghost" onClick={() => dispatch({ type: 'defaults', deg })}>Defaults</Button>
        <Button size="sm" variant="ghost" onClick={() => dispatch({ type: 'cancel' })}>Cancel</Button>
        <Button size="sm" type="submit" variant="primary">Apply</Button>
      </div>
    </form>
  );
}

interface Props {
  rows: RowInput[];
  results: RowResult[];
  settings: Settings;
  palette: Palette;
  initialId?: string;
  close: () => void;
  add: (text: string) => void;
  finalFocus?: RefObject<HTMLButtonElement | null>;
}

export function SpatialModal({ rows, results, settings, palette, initialId, close, add, finalFocus }: Props) {
  const { motion } = useGlassControls();
  const choices = useMemo(() => plotChoices(rows, results, settings, palette, initialId), [rows, results, settings, palette, initialId]);
  const [state, dispatch] = useReducer(updateViewer, null, () => startViewer(choices[0].id, settings.deg));
  const scene = useMemo(() => buildScene(choices, state.visible, state.ranges, settings.deg), [choices, state.visible, state.ranges, settings.deg]);
  const editing = !!state.fields;
  const tabs = motion ? (
    <GlassSegmented
      kind="tabs"
      aria-label="3D controls"
      labelsInGlass={false}
      tint="var(--glass-track)"
      value={editing ? 'ranges' : 'plots'}
      onValueChange={(v) => { if (v === 'ranges' && !editing) dispatch({ type: 'edit' }); else if (v === 'plots' && editing) dispatch({ type: 'cancel' }); }}
      className="spatial-tabs"
    >
      <GlassSegmentedItem value="plots" id="spatial-plots" ref={editing ? undefined : focusPlots} aria-controls="spatial-panel">
        <Layers className="size-4" />Plots <span aria-hidden>{scene.layers.length}</span>
      </GlassSegmentedItem>
      <GlassSegmentedItem value="ranges" id="spatial-ranges" aria-controls="spatial-panel">
        <SlidersHorizontal className="size-4" />Ranges
      </GlassSegmentedItem>
    </GlassSegmented>
  ) : (
    <div className="spatial-tabs" role="tablist" aria-label="3D controls" onKeyDown={handleChoiceKeys}>
      <button role="tab" type="button" id="spatial-plots" ref={editing ? undefined : focusPlots} aria-controls="spatial-panel" aria-selected={!editing} tabIndex={editing ? -1 : 0}
        onClick={() => dispatch({ type: 'cancel' })}><Layers className="size-4" />Plots <span aria-hidden>{scene.layers.length}</span></button>
      <button role="tab" type="button" id="spatial-ranges" aria-controls="spatial-panel" aria-selected={editing} tabIndex={editing ? 0 : -1}
        onClick={() => { if (!editing) dispatch({ type: 'edit' }); }}><SlidersHorizontal className="size-4" />Ranges</button>
    </div>
  );
  return (
    <Modal open title="3D Graph" action={tabs} maxWidth="spatial-dialog max-w-[1000px]" finalFocus={finalFocus} onOpenChange={(open) => { if (!open) close(); }}>
      <div className="spatial-layout" data-editing={editing}>
        <Viewport scene={scene} />
        <div id="spatial-panel" role="tabpanel" aria-labelledby={editing ? 'spatial-ranges' : 'spatial-plots'} className="flex min-h-0 min-w-0 flex-col">
          {editing ? <Ranges state={state} dispatch={dispatch} deg={settings.deg} />
            : <Legend choices={choices} scene={scene} dispatch={dispatch} add={add} />}
        </div>
      </div>
    </Modal>
  );
}
