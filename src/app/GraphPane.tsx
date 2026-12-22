import { type CSSProperties, forwardRef, memo, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Copy, Download, Maximize2, Pause, Play, RotateCcw, Spline, ZoomIn, ZoomOut } from 'lucide-react';
import type { RowResult } from '../engine/document';
import { atLeast } from '../ui/appearance';
import type { DocRow } from '../ui/document';
import { draggablePoints, draggedLines } from '../ui/plotmodel';
import { wholeAwareRange, type SliderRange } from '../ui/slider';
import { Graph, type Draggable, type Drawable } from './graph';
import { paletteCurve, type Palette } from '../ui/palettes';
import { Button, Menu, Slider } from './ui';

export interface GraphPaneHandle {
  fitAll: () => void;
  reset: () => void;
  toDataURL: () => string;
  /** The graph as a PNG, to the clipboard or as a download. The phone reaches these from the menu. */
  copyPng: () => void;
  downloadPng: () => void;
  names: () => { text: string; box: number[] }[];
  view: () => { xmin: number; xmax: number; ymin: number; ymax: number };
  readoutAt: (x: number, y: number, dx?: number, dy?: number) => string | null;
}

interface GraphPaneProps {
  rows: readonly DocRow[];
  results: readonly RowResult[];
  palette: Palette;
  isPhone: boolean;
  showQuickSliders: boolean;
  offsetLeftPx?: number;
  coverBottomPx?: number;
  /** How much of the graph's top something lies over: the header's bar, unless the graph is a block of its own. */
  coverTopPx?: number;
  /** A graph shown small, as a picture of itself: no buttons on it. */
  covered?: boolean;
  deg: boolean;
  motionOff: boolean;
  activeRowId: string | null;
  hoverRowId: string | null;
  playingRowId: string | null;
  onSliderChange: (rowId: string, varName: string, value: number) => void;
  /** A point built from two sliders was dragged on the graph: the lines to rewrite. */
  onPointDrag: (edits: { rowId: string; text: string }[]) => void;
  onTogglePlay: (rowId: string, range: SliderRange) => void;
  onToggleCurve?: (row: DocRow) => void;
  onToast: (msg: string) => void;
}

function QuickGraphSlider({
  row,
  name,
  value,
  color,
  playing,
  onChange,
  onTogglePlay,
}: {
  row: DocRow;
  name: string;
  value: number;
  color: string;
  playing: boolean;
  onChange: (v: number) => void;
  onTogglePlay: (range: SliderRange) => void;
}) {
  const custom = row.kind === 'expr' ? row.slider : undefined;
  const lockedRef = useRef<SliderRange | null>(null);
  const [, setDragging] = useState(false);

  const range = lockedRef.current ?? wholeAwareRange(value, custom);

  // The range is taken when a drag or key press on the slider starts and held until the value is committed or focus leaves.
  const lock = () => {
    if (!lockedRef.current) lockedRef.current = wholeAwareRange(value, custom);
    setDragging(true);
  };
  const unlock = () => {
    lockedRef.current = null;
    setDragging(false);
  };

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        aria-label={playing ? `Pause ${name}` : `Play ${name}`}
        onClick={() => onTogglePlay(range)}
        style={{ color }}
        className="inline-flex size-6 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--control)] hover:bg-[var(--control-hover)] cursor-pointer"
      >
        {playing ? <Pause className="size-3" /> : <Play className="size-3" />}
      </button>
      <span title={name} className="min-w-[16px] max-w-[35%] truncate font-serif italic font-semibold text-[15px]" style={{ color }}>
        {name}
      </span>
      <div
        className="min-w-0 flex-1"
        onPointerDownCapture={lock}
        onKeyDownCapture={lock}
        onBlur={unlock}
      >
        <Slider
          aria-label={`Slider ${name}`}
          min={range.min}
          max={range.max}
          step={range.step}
          value={value}
          onValueChange={onChange}
          onValueCommitted={unlock}
        />
      </div>
      <span className="min-w-[38px] text-right font-mono text-[12px] text-[var(--muted-foreground)]">
        {Number(value.toPrecision(4))}
      </span>
    </div>
  );
}

export const GraphPane = memo(forwardRef<GraphPaneHandle, GraphPaneProps>(function GraphPane(
  {
    rows,
    results,
    palette,
    isPhone,
    showQuickSliders,
    offsetLeftPx = 0,
    coverBottomPx = 72,
    coverTopPx = 64,
    covered = false,
    deg,
    motionOff,
    activeRowId,
    hoverRowId,
    playingRowId,
    onSliderChange,
    onPointDrag,
    onTogglePlay,
    onToggleCurve,
    onToast,
  },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const printImage = useRef<HTMLImageElement>(null);
  const graphRef = useRef<Graph | null>(null);
  const isPhoneRef = useRef(isPhone);
  isPhoneRef.current = isPhone;
  const [mark, setMark] = useState('');

  const drawables = useMemo<Drawable[]>(() => {
    const out: Drawable[] = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const r = results[i];
      if (!r || !r.graph.length || row.hidden) continue;
      const color = paletteCurve(palette, row.color);
      const text = row.kind === 'expr' ? row.text.trim() : undefined;
      for (const item of r.graph) {
        out.push({ rowId: row.id, color, item, text });
      }
    }
    return out;
  }, [rows, results, palette]);

  const onPointDragRef = useRef(onPointDrag);
  onPointDragRef.current = onPointDrag;
  // Each point keeps the sliders it had when this list was made. The graph holds on to the one it is dragging, so
  // both sliders' stops stay as they were when the drag began.
  const draggables = useMemo<Draggable[]>(
    () => draggablePoints(rows, results).map((point) => ({
      x: point.x,
      y: point.y,
      onMove: (x, y) => onPointDragRef.current(draggedLines(point, x, y).map(({ line, text }) => ({ rowId: line.id, text }))),
    })),
    [rows, results],
  );

  const sliders = useMemo(() => {
    const out: { row: DocRow; name: string; value: number; color: string }[] = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const r = results[i];
      if (row.kind === 'expr' && r?.slider && typeof r.slider.value === 'number') {
        out.push({
          row,
          name: r.slider.name,
          value: r.slider.value,
          color: atLeast(paletteCurve(palette, row.color), palette.dark ? '#25252b' : '#e9e9ed', 4.5),
        });
      }
    }
    const playing = out.findIndex(({ row }) => row.id === playingRowId);
    return playing < 4 ? out.slice(0, 4) : [...out.slice(0, 3), out[playing]];
  }, [rows, results, palette, playingRowId]);

  const showSliders = showQuickSliders && sliders.length > 0;
  const bottom = showSliders ? Math.max(coverBottomPx, 32 + sliders.length * 30) : coverBottomPx;
  const curves = onToggleCurve
    ? rows.flatMap((row, i) => results[i]?.graph.length ? [{
        label: row.kind === 'expr' ? row.text.trim() : `Data table, line ${i + 1}`,
        checked: !row.hidden,
        onSelect: () => onToggleCurve(row),
      }] : [])
    : [];

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const g = new Graph(host, () => isPhoneRef.current);
    graphRef.current = g;
    const media = window.matchMedia('print');
    const image = printImage.current;
    const capture = () => {
      if (image && !image.hasAttribute('src')) image.src = g.toDataURL();
    };
    const clear = () => { if (!media.matches) image?.removeAttribute('src'); };
    const change = () => { if (media.matches) capture(); else clear(); };
    media.addEventListener('change', change);
    window.addEventListener('beforeprint', capture);
    window.addEventListener('afterprint', clear);
    return () => {
      media.removeEventListener('change', change);
      window.removeEventListener('beforeprint', capture);
      window.removeEventListener('afterprint', clear);
      g.destroy();
      graphRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    graphRef.current?.setCover({ top: coverTopPx, bottom, left: offsetLeftPx });
  }, [bottom, coverTopPx, offsetLeftPx]);

  useLayoutEffect(() => {
    const g = graphRef.current;
    if (!g) return;
    g.motionOff = motionOff;
  }, [motionOff]);

  useLayoutEffect(() => {
    const g = graphRef.current;
    if (!g) return;
    g.update({
      items: drawables,
      draggables,
      piTicks: !deg,
      degreeWaves: deg,
      asymptotes: true,
      activeRowId,
      hoverRowId,
    });
    if (drawables.length && g.distributionsNeedFit()) {
      g.fitAll(false);
    }
  }, [drawables, draggables, deg, activeRowId, hoverRowId]);

  useLayoutEffect(() => {
    graphRef.current?.refreshTheme();
  }, [palette]);

  const handleCopy = async () => {
    const ok = await graphRef.current?.copyImage();
    onToast(ok ? 'Graph copied to clipboard' : 'Could not copy graph image');
  };

  const handleDownload = async () => {
    if (!(await graphRef.current?.exportPNG())) onToast('Could not download graph image');
  };

  useImperativeHandle(ref, () => ({
    fitAll: () => graphRef.current?.fitAll(true),
    reset: () => graphRef.current?.reset(true),
    toDataURL: () => graphRef.current?.toDataURL() ?? '',
    copyPng: () => { void handleCopy(); },
    downloadPng: () => { void handleDownload(); },
    names: () => (graphRef.current?.curveNames ?? []).map(({ text, box }) => ({ text, box: [...box] })),
    view: () => ({ ...(graphRef.current?.view ?? { xmin: -10, xmax: 10, ymin: -7, ymax: 7 }) }),
    readoutAt: (x, y, dx = 0, dy = 0) => {
      const g = graphRef.current;
      if (!g) return null;
      const at = g.pixelOf(x, y);
      return g.readoutAt(at.px + dx, at.py + dy);
    },
  }));

  return (
    <section
      className="print-graph absolute inset-0 overflow-hidden bg-[var(--graph-bg)]"
      aria-label="2D Graph"
      style={{
        '--graph-bg': palette.graphBg,
        '--graph-grid': palette.grid,
        '--graph-grid-major': palette.gridMajor,
        '--graph-axis': palette.axis,
        '--graph-mark': palette.axis,
        '--graph-flat': palette.hc ? '1' : '0',
        '--ink-2': palette.ink2,
        '--panel': palette.surface,
        '--rule-2': palette.rule2,
      } as CSSProperties}
    >
      <div
        className="absolute inset-0 focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-[var(--ring)]"
        ref={hostRef}
        tabIndex={covered ? undefined : 0}
        role={covered ? undefined : 'group'}
        aria-label={covered ? undefined : 'Plot canvas. Arrow keys pan. Plus and minus zoom. Home resets. Brackets read points. Enter pins a point.'}
        aria-keyshortcuts={covered ? undefined : 'ArrowLeft ArrowRight ArrowUp ArrowDown Home [ ] Enter'}
        onBlur={() => { graphRef.current?.blurMarks(); setMark(''); }}
        onKeyDown={(e) => {
          const g = graphRef.current;
          if (!g || e.altKey || e.ctrlKey || e.metaKey) return;
          switch (e.key) {
            case 'ArrowLeft': g.pan(-0.1, 0); break;
            case 'ArrowRight': g.pan(0.1, 0); break;
            case 'ArrowDown': g.pan(0, -0.1); break;
            case 'ArrowUp': g.pan(0, 0.1); break;
            case '+': case '=': g.zoomStep(1 / 1.4); break;
            case '-': g.zoomStep(1.4); break;
            case 'Home': g.reset(true); break;
            case '[': case ']': setMark(g.stepMark(e.key === ']' ? 1 : -1) ?? 'No points of interest in view.'); e.preventDefault(); return;
            case 'Enter': if (g.pinFocusedMark()) setMark((text) => text.startsWith('Pinned ') ? text : `Pinned ${text}`); e.preventDefault(); return;
            default: return;
          }
          g.blurMarks();
          setMark('');
          e.preventDefault();
        }}
      />
      <img ref={printImage} className="print-graph-image" alt="2D graph" />
      {!covered && <div role="status" className="sr-only">{mark}</div>}

      {!drawables.length && !covered && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center" style={{ left: offsetLeftPx, top: coverTopPx, bottom }}>
          <div className="surface-glass rounded-xl px-4 py-3 text-center">
            <div className="text-[13px] font-semibold">Plot a curve</div>
            <div className="mt-0.5 text-[12px] text-[var(--muted-foreground)]">
              Try <code className="font-mono text-[var(--foreground)]">y = sin(x)</code> or{' '}
              <code className="font-mono text-[var(--foreground)]">x^2 + y^2 = 16</code>
            </div>
          </div>
        </div>
      )}

      {showSliders && (
        <div className="absolute bottom-4 left-4 z-10 w-[min(290px,calc(100%-32px))]">
          <div className="surface-glass flex flex-col gap-1.5 rounded-xl px-3 py-2.5">
            {sliders.map((s) => (
              <QuickGraphSlider
                key={s.row.id}
                row={s.row}
                name={s.name}
                value={s.value}
                color={s.color}
                playing={playingRowId === s.row.id}
                onChange={(v) => onSliderChange(s.row.id, s.name, v)}
                onTogglePlay={(range) => onTogglePlay(s.row.id, range)}
              />
            ))}
          </div>
        </div>
      )}

      {covered ? null : !isPhone ? (
        <div className="absolute right-4 bottom-4 z-10 flex items-center gap-1.5">
          {curves.length > 0 && <Menu aria-label="Graph curves" trigger={<Spline className="size-3.5" />} items={curves} />}
          <div className="surface-glass inline-flex items-center gap-0.5 rounded-lg p-0.5">
            <Button variant="ghost" size="icon-sm" aria-label="Zoom out" title="Zoom out" onClick={() => graphRef.current?.zoomStep(1.4)}>
              <ZoomOut className="size-3.5" />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="Zoom in" title="Zoom in" onClick={() => graphRef.current?.zoomStep(1 / 1.4)}>
              <ZoomIn className="size-3.5" />
            </Button>
          </div>
          <div className="surface-glass inline-flex items-center gap-0.5 rounded-lg p-0.5">
            <Button variant="ghost" size="icon-sm" aria-label="Fit curves" title="Fit curves" onClick={() => graphRef.current?.fitAll(true)}>
              <Maximize2 className="size-3.5" />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="Reset view" title="Reset view" onClick={() => graphRef.current?.reset(true)}>
              <RotateCcw className="size-3.5" />
            </Button>
          </div>
          <div className="surface-glass inline-flex items-center gap-0.5 rounded-lg p-0.5">
            <Button variant="ghost" size="icon-sm" aria-label="Copy PNG" title="Copy PNG" disabled={!drawables.length} onClick={() => { void handleCopy(); }}>
              <Copy className="size-3.5" />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="Download PNG" title="Download PNG" disabled={!drawables.length} onClick={() => { void handleDownload(); }}>
              <Download className="size-3.5" />
            </Button>
          </div>
        </div>
      ) : (
        <div
          className="absolute right-2.5 z-10 transition-[bottom] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]"
          style={{ bottom: `calc(${coverBottomPx}px + 10px)` }}
        >
          <div className="surface-glass inline-flex items-center gap-0.5 rounded-lg p-0.5">
            <Button variant="ghost" size="icon-sm" aria-label="Fit curves" onClick={() => graphRef.current?.fitAll(true)}>
              <Maximize2 className="size-3.5" />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="Reset view" onClick={() => graphRef.current?.reset(true)}>
              <RotateCcw className="size-3.5" />
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}));
