import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Copy, Download, Maximize2, Pause, Play, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import type { RowResult } from '../engine/document';
import type { DocRow } from '../ui/document';
import { draggablePoints, draggedLines } from '../ui/plotmodel';
import { wholeAwareRange, type SliderRange } from '../ui/slider';
import { Graph, type Draggable, type Drawable } from './graph';
import { curveColor } from './store';
import { Button, Slider } from './ui';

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
  isDark: boolean;
  isPhone: boolean;
  showQuickSliders: boolean;
  offsetLeftPx?: number;
  coverBottomPx?: number;
  deg: boolean;
  motionOff: boolean;
  themeKey: string;
  activeRowId: string | null;
  hoverRowId: string | null;
  playingRowId: string | null;
  onSliderChange: (rowId: string, varName: string, value: number) => void;
  /** A point built from two sliders was dragged on the graph: the lines to rewrite. */
  onPointDrag: (edits: { rowId: string; text: string }[]) => void;
  onTogglePlay: (rowId: string, range: SliderRange) => void;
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
      <span className="min-w-[16px] font-serif italic font-semibold text-[15px]" style={{ color }}>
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

export const GraphPane = forwardRef<GraphPaneHandle, GraphPaneProps>(function GraphPane(
  {
    rows,
    results,
    isDark,
    isPhone,
    showQuickSliders,
    offsetLeftPx = 0,
    coverBottomPx = 72,
    deg,
    motionOff,
    themeKey,
    activeRowId,
    hoverRowId,
    playingRowId,
    onSliderChange,
    onPointDrag,
    onTogglePlay,
    onToast,
  },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const graphRef = useRef<Graph | null>(null);
  const offsetLeftRef = useRef(offsetLeftPx);
  offsetLeftRef.current = offsetLeftPx;
  const isPhoneRef = useRef(isPhone);
  isPhoneRef.current = isPhone;

  const drawables = useMemo<Drawable[]>(() => {
    const out: Drawable[] = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const r = results[i];
      if (!r || !r.graph.length || row.hidden) continue;
      const color = curveColor(row.color, isDark);
      const text = row.kind === 'expr' ? row.text.trim() : undefined;
      for (const item of r.graph) {
        out.push({ rowId: row.id, color, item, text });
      }
    }
    return out;
  }, [rows, results, isDark]);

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
          color: curveColor(row.color, isDark),
        });
      }
    }
    return out.slice(0, 4);
  }, [rows, results, isDark]);

  const centerOffset = (g: Graph, animate = false) => {
    g.reset(animate);
    const pad = offsetLeftRef.current;
    const w = hostRef.current?.clientWidth ?? 0;
    if (pad > 0 && w > pad * 1.3) {
      g.pan(-(pad / 2) / w, 0);
    }
  };

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const g = new Graph(host, () => isPhoneRef.current);
    g.setCover({ top: 64, bottom: coverBottomPx });
    graphRef.current = g;
    if (offsetLeftRef.current > 0 && host.clientWidth > offsetLeftRef.current * 1.3) {
      g.pan(-(offsetLeftRef.current / 2) / host.clientWidth, 0);
    }
    return () => {
      g.destroy();
      graphRef.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    graphRef.current?.setCover({ top: 64, bottom: coverBottomPx });
  }, [coverBottomPx]);

  useEffect(() => {
    const g = graphRef.current;
    if (!g) return;
    g.motionOff = motionOff;
  }, [motionOff]);

  useEffect(() => {
    graphRef.current?.refreshTheme();
  }, [themeKey, isDark]);

  useEffect(() => {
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

  const handleCopy = async () => {
    const ok = await graphRef.current?.copyImage();
    onToast(ok ? 'Graph copied to clipboard' : 'Could not copy graph image');
  };

  useImperativeHandle(ref, () => ({
    fitAll: () => graphRef.current?.fitAll(true),
    reset: () => { if (graphRef.current) centerOffset(graphRef.current, true); },
    toDataURL: () => graphRef.current?.toDataURL() ?? '',
    copyPng: () => { void handleCopy(); },
    downloadPng: () => graphRef.current?.exportPNG(),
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
    <section className="absolute inset-0 overflow-hidden bg-[var(--graph-bg)]" aria-label="2D Graph">
      <div className="absolute inset-0" ref={hostRef} />

      {!drawables.length && !isPhone && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center" aria-hidden="true">
          <div className="surface-glass rounded-xl px-4 py-3 text-center">
            <div className="text-[13px] font-semibold">2D Plot Ready</div>
            <div className="mt-0.5 text-[12px] text-[var(--muted-foreground)]">
              Try <code className="font-mono text-[var(--foreground)]">y = sin(x)</code> or{' '}
              <code className="font-mono text-[var(--foreground)]">x^2 + y^2 = 16</code>
            </div>
          </div>
        </div>
      )}

      {showQuickSliders && sliders.length > 0 && drawables.length > 0 && (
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

      {!isPhone ? (
        <div className="absolute right-4 bottom-4 z-10 flex items-center gap-1.5">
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
            <Button variant="ghost" size="icon-sm" aria-label="Reset view" title="Reset view" onClick={() => { if (graphRef.current) centerOffset(graphRef.current, true); }}>
              <RotateCcw className="size-3.5" />
            </Button>
          </div>
          <div className="surface-glass inline-flex items-center gap-0.5 rounded-lg p-0.5">
            <Button variant="ghost" size="icon-sm" aria-label="Copy PNG" title="Copy PNG" onClick={() => { void handleCopy(); }}>
              <Copy className="size-3.5" />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="Download PNG" title="Download PNG" onClick={() => graphRef.current?.exportPNG()}>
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
            <Button variant="ghost" size="icon-sm" aria-label="Reset view" onClick={() => { if (graphRef.current) centerOffset(graphRef.current, true); }}>
              <RotateCcw className="size-3.5" />
            </Button>
          </div>
        </div>
      )}
    </section>
  );
});
