import { type CSSProperties, forwardRef, memo, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Copy, Download, FileCode2, Maximize2, Pause, Play, RotateCcw, Spline, ZoomIn, ZoomOut } from 'lucide-react';
import type { RowResult } from '../engine/document';
import { atLeast, fade } from '../ui/appearance';
import { airStrength } from '../ui/glass';
import type { DocRow } from '../ui/document';
import { lineLabel } from '../ui/linestate';
import { prettyText } from '../ui/typeset';
import { distFitKey, draggablePoints, draggedLines, slidersOnGraph, wantsDegreeWaves, wantsPiTicks } from '../ui/plotmodel';
import { plotSVG } from '../ui/svg';
import { downloadBlob, fileDate } from './download';
import { movesPercent, wholeAwareRange, type SliderRange } from '../ui/slider';
import { Graph, type Draggable, type Drawable } from './graph';
import { analogousTint, paletteCurve, type Palette } from '../ui/palettes';
import { Button, GlassGroup, LiquidCluster, Menu, Slider } from './ui';

export interface GraphPaneHandle {
  fitAll: () => void;
  reset: () => void;
  toDataURL: () => string;
  /** The graph as a PNG or SVG, to the clipboard or as a download. The phone reaches these from the menu. */
  copyPng: () => void;
  downloadPng: () => void;
  downloadSvg: () => void;
  names: () => { text: string; box: number[] }[];
  view: () => { xmin: number; xmax: number; ymin: number; ymax: number };
  readoutAt: (x: number, y: number, dx?: number, dy?: number) => string | null;
  setHoverRow: (rowId: string | null) => void;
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
  lineNames: boolean;
  motionOff: boolean;
  activeRowId: string | null;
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
  percent,
  color,
  playing,
  onChange,
  onTogglePlay,
}: {
  row: DocRow;
  name: string;
  value: number;
  percent: boolean;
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
        className="inline-flex size-6 items-center justify-center rounded-full border border-[var(--control-edge)] bg-[var(--control)] hover:bg-[var(--control-hover)] cursor-pointer"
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
        {Number(value.toPrecision(4))}{percent && '%'}
      </span>
    </div>
  );
}

export function buildGraphDrawables(
  rows: readonly DocRow[],
  results: readonly RowResult[],
  palette: Palette,
  lineNames: boolean,
): Drawable[] {
  const out: Drawable[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const r = results[i];
    if (!r || !r.graph.length || row.hidden) continue;
    const color = paletteCurve(palette, row.color);
    const { label } = lineLabel(r, i, lineNames);
    const text = row.kind === 'expr' ? prettyText(row.text) : undefined;
    for (const item of r.graph) {
      out.push({ rowId: row.id, color, item, label, text });
    }
  }
  return out;
}

export function buildGraphSvg(
  rows: readonly DocRow[],
  results: readonly RowResult[],
  view: { xmin: number; xmax: number; ymin: number; ymax: number },
  size: { width: number; height: number },
  palette: Palette,
  deg: boolean,
): string {
  const visible = results.map((res, k) => (rows[k]?.hidden ? { ...res, graph: [] } : res));
  return plotSVG(visible, {
    width: Math.round(size.width) || 720,
    height: Math.round(size.height) || 480,
    xmin: view.xmin,
    xmax: view.xmax,
    ymin: view.ymin,
    ymax: view.ymax,
    theme: palette.dark ? 'dark' : 'light',
    colors: rows.map((row) => paletteCurve(palette, row.color)),
    piTicks: wantsPiTicks(rows, results, deg),
  });
}

export function pickGraphSliders(
  rows: readonly DocRow[],
  results: readonly RowResult[],
  palette: Palette,
  playingRowId: string | null,
): { row: DocRow; name: string; value: number; percent: boolean; color: string }[] {
  const byId = new Map(rows.map((row, k) => [row.id, results[k]]));
  const toEntry = ({ row, name, value }: { row: DocRow; name: string; value: number }) => {
    const r = byId.get(row.id);
    return {
      row,
      name,
      value,
      percent: !!r?.slider && movesPercent(r.slider),
      color: atLeast(paletteCurve(palette, row.color), palette.dark ? '#25252b' : '#e9e9ed', 4.5),
    };
  };
  const out = slidersOnGraph(rows, results).map(toEntry);
  const playing = out.findIndex(({ row }) => row.id === playingRowId);
  if (playing >= 4) return [...out.slice(0, 3), out[playing]];
  if (playing === -1 && playingRowId !== null) {
    const idx = rows.findIndex((r) => r.id === playingRowId);
    const row = rows[idx], r = results[idx];
    if (row?.kind === 'expr' && r?.slider && typeof r.slider.value === 'number') {
      return [...out.slice(0, 3), toEntry({ row, name: r.slider.name, value: r.slider.value })];
    }
  }
  return out.slice(0, 4);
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
    lineNames,
    motionOff,
    activeRowId,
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
  const [offerFit, setOfferFit] = useState(false);

  const drawables = useMemo<Drawable[]>(
    () => buildGraphDrawables(rows, results, palette, lineNames),
    [rows, results, palette, lineNames],
  );

  const waves = useMemo(() => wantsDegreeWaves(rows, results, deg), [rows, results, deg]);
  const piTicks = useMemo(() => wantsPiTicks(rows, results, deg), [rows, results, deg]);
  const distKey = useMemo(() => distFitKey(drawables.map((d) => d.item)), [drawables]);
  const lastDistKey = useRef('');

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

  const sliders = useMemo(
    () => pickGraphSliders(rows, results, palette, playingRowId),
    [rows, results, palette, playingRowId],
  );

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
    g.onFitOffer = setOfferFit;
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
    g.playing = playingRowId !== null;
    g.update({
      items: drawables,
      draggables,
      piTicks,
      degreeWaves: waves,
      asymptotes: true,
      activeRowId,
    });
    if (distKey !== lastDistKey.current) {
      lastDistKey.current = distKey;
      if (distKey && g.distributionsNeedFit()) g.fitAll(false);
    }
  }, [drawables, draggables, piTicks, waves, distKey, activeRowId, playingRowId]);

  useLayoutEffect(() => {
    graphRef.current?.refreshTheme();
  }, [palette]);

  const handleCopy = async () => {
    const ok = await graphRef.current?.copyImage();
    onToast(ok ? 'Graph copied to clipboard' : 'Could not copy image. Try Download PNG instead.');
  };

  const handleDownload = async () => {
    if (!(await graphRef.current?.exportPNG())) onToast('Could not download graph image');
  };

  const handleDownloadSvg = () => {
    const v = graphRef.current?.view;
    if (!v) return;
    const rect = hostRef.current?.getBoundingClientRect();
    const svg = buildGraphSvg(rows, results, v, { width: rect?.width ?? 0, height: rect?.height ?? 0 }, palette, deg);
    downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), `slopculator-graph-${fileDate(true)}.svg`);
  };

  useImperativeHandle(ref, () => ({
    fitAll: () => graphRef.current?.fitAll(true),
    reset: () => graphRef.current?.reset(true),
    toDataURL: () => graphRef.current?.toDataURL() ?? '',
    copyPng: () => { void handleCopy(); },
    downloadPng: () => { void handleDownload(); },
    downloadSvg: () => { handleDownloadSvg(); },
    names: () => (graphRef.current?.curveNames ?? []).map(({ text, box }) => ({ text, box: [...box] })),
    view: () => ({ ...(graphRef.current?.view ?? { xmin: -10, xmax: 10, ymin: -7, ymax: 7 }) }),
    readoutAt: (x, y, dx = 0, dy = 0) => {
      const g = graphRef.current;
      if (!g) return null;
      const at = g.pixelOf(x, y);
      return g.readoutAt(at.px + dx, at.py + dy);
    },
    setHoverRow: (rowId) => {
      const g = graphRef.current;
      if (g && g.hoveredRow !== rowId) g.update({ hoverRowId: rowId });
    },
  }));

  // White glass can't be seen on white paper, so in Light the plot stands on a cool grey. The grid is see-through ink, so it
  // stays a shade of the ground wherever the air lights it.
  const paper = !palette.dark && !palette.hc;
  const lines = palette.hc ? [palette.grid, palette.gridMajor]
    : palette.dark ? ['rgba(255, 255, 255, 0.045)', 'rgba(255, 255, 255, 0.1)'] : ['rgba(28, 36, 72, 0.05)', 'rgba(28, 36, 72, 0.11)'];
  const [airNear, airFar] = airStrength(palette);
  return (
    <section
      className="print-graph absolute inset-0 overflow-hidden bg-[var(--graph-bg)]"
      aria-label="2D Graph"
      style={{
        '--graph-bg': paper ? '#eef0f5' : palette.graphBg,
        '--graph-grid': lines[0],
        '--graph-grid-major': lines[1],
        '--graph-air-1': airNear ? fade(palette.accent2, airNear) : '',
        '--graph-air-2': airFar ? fade(analogousTint(palette.accent2, palette.dark), airFar) : '',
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
          <div className="glass rounded-[var(--glass-radius)] px-4 py-3 text-center">
            <div className="text-[13px] font-semibold">Nothing plotted yet</div>
            <div className="mt-0.5 text-[12px] text-[var(--muted-foreground)]">
              Enter <code className="font-mono text-[var(--foreground)]">y = sin(x)</code> or{' '}
              <code className="font-mono text-[var(--foreground)]">x^2 + y^2 = 16</code>
            </div>
          </div>
        </div>
      )}

      {offerFit && drawables.length > 0 && (
        <div className="pointer-events-none absolute inset-0 z-[3] grid place-items-center" style={{ left: offsetLeftPx, top: coverTopPx, bottom }}>
          <div className="pointer-events-auto">
            <GlassGroup>
              <Button variant="ghost" size="sm" onClick={() => graphRef.current?.fitAll(true)}>Fit curves</Button>
            </GlassGroup>
          </div>
        </div>
      )}

      {showSliders && (
        <div className="quick-sliders absolute bottom-4 left-4 z-10 w-[min(290px,calc(100%-32px))]">
          <div className="glass flex flex-col gap-1.5 rounded-[var(--glass-radius)] px-3 py-2.5">
            {sliders.map((s) => (
              <QuickGraphSlider
                key={s.row.id}
                row={s.row}
                name={s.name}
                value={s.value}
                percent={s.percent}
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
        <LiquidCluster className="absolute right-4 bottom-4 z-10 flex items-center gap-1.5">
          {curves.length > 0 && <Menu aria-label="Graph curves" trigger={<Spline className="size-3.5" />} items={curves} />}
          <GlassGroup>
            <Button variant="ghost" size="icon-sm" aria-label="Zoom out" title="Zoom out" onClick={() => graphRef.current?.zoomStep(1.4)}>
              <ZoomOut className="size-3.5" />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="Zoom in" title="Zoom in" onClick={() => graphRef.current?.zoomStep(1 / 1.4)}>
              <ZoomIn className="size-3.5" />
            </Button>
          </GlassGroup>
          <GlassGroup>
            <Button variant="ghost" size="icon-sm" aria-label="Fit curves" title="Fit curves" onClick={() => graphRef.current?.fitAll(true)}>
              <Maximize2 className="size-3.5" />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="Reset view" title="Reset view" onClick={() => graphRef.current?.reset(true)}>
              <RotateCcw className="size-3.5" />
            </Button>
          </GlassGroup>
          <GlassGroup>
            <Button variant="ghost" size="icon-sm" aria-label="Copy PNG" title="Copy PNG" disabled={!drawables.length} onClick={() => { void handleCopy(); }}>
              <Copy className="size-3.5" />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="Download PNG" title="Download PNG" disabled={!drawables.length} onClick={() => { void handleDownload(); }}>
              <Download className="size-3.5" />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="Save the graph as SVG" title="Save the graph as SVG" disabled={!drawables.length} onClick={handleDownloadSvg}>
              <FileCode2 className="size-3.5" />
            </Button>
          </GlassGroup>
        </LiquidCluster>
      ) : (
        <div
          className="absolute right-2.5 z-10 transition-[bottom] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]"
          style={{ bottom: `calc(${coverBottomPx}px + 10px)` }}
        >
          <GlassGroup>
            <Button variant="ghost" size="icon-sm" aria-label="Fit curves" onClick={() => graphRef.current?.fitAll(true)}>
              <Maximize2 className="size-3.5" />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="Reset view" onClick={() => graphRef.current?.reset(true)}>
              <RotateCcw className="size-3.5" />
            </Button>
          </GlassGroup>
        </div>
      )}
    </section>
  );
}));
