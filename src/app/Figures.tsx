import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { RowResult } from '../engine/document';
import type { Settings } from '../engine/evaluator';
import { RULE_OPTIONS, type BlockView } from '../ui/blockcontrols';
import type { DocRow } from '../ui/document';
import {
  clipPathId,
  dragHandle,
  figureData,
  figureKind,
  figureLabel,
  figureQuietKind,
  figureSceneParts,
  figureSize,
  handleAt,
  HANDLE_HIT,
  HANDLE_R,
  holdFigure,
  nudgeHandle,
  riemannRuleText,
  sceneSvg,
  type FigHandle,
  type FigMark,
  type FigureData,
  type FigureEdit,
  type FigureHold,
  type NudgeKey,
  type RiemannRule,
} from '../ui/figures';
import {
  dragPsych,
  holdPsych,
  nudgePsych,
  psychBackdrop,
  psychLabel,
  psychOverlay,
  psychSize,
  psychStates,
  psychView,
  type PsychHold,
  type PsychState,
} from '../ui/psych';
import { rowReadouts } from '../ui/readouts';
import { cn, Segmented } from './ui';

const NUDGE_KEYS: Record<string, NudgeKey> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
};

const n1 = (v: number) => (Math.round(v * 10) / 10).toString();
const SVG_BASE = { top: 'hanging', middle: 'central', bottom: 'text-after-edge' } as const;

/**
 * Coalesces high-rate pointermove drag callbacks to at most one update per animation frame, while letting pointerup or
 * pointercancel flush the latest position immediately before committing the undo step.
 */
function useFrameCoalescer() {
  const rafRef = useRef<number | null>(null);
  const pendingRef = useRef<(() => void) | null>(null);

  const flush = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const fn = pendingRef.current;
    pendingRef.current = null;
    if (fn) fn();
  }, []);

  const cancel = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    pendingRef.current = null;
  }, []);

  const schedule = useCallback((fn: () => void) => {
    pendingRef.current = fn;
    if (rafRef.current !== null) return;
    // Coalesce high-frequency pointermove handle drags to one sheet update per display frame.
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const run = pendingRef.current;
      pendingRef.current = null;
      if (run) run();
    });
  }, []);

  return { schedule, flush, cancel };
}

/** Static SVG backdrop: memoized on markup string so React never touches its DOM while dragging a handle. */
const StaticBackdropLayer = memo(function StaticBackdropLayer({ html }: { html: string }) {
  return <g aria-hidden="true" dangerouslySetInnerHTML={{ __html: html }} />;
});

/** Renders a single FigMark as a declarative React SVG element so attributes patch in place with zero DOM churn. */
function FigMarkEl({ mark }: { mark: FigMark }) {
  switch (mark.t) {
    case 'line':
      return (
        <line
          x1={n1(mark.x1)}
          y1={n1(mark.y1)}
          x2={n1(mark.x2)}
          y2={n1(mark.y2)}
          className={`fs-${mark.tone}`}
          strokeWidth={mark.w}
          strokeDasharray={mark.dash ? mark.dash.join(' ') : undefined}
          opacity={mark.op}
        />
      );
    case 'path':
      if (!mark.d) return null;
      return (
        <path
          d={mark.d}
          className={`${mark.stroke ? `fs-${mark.stroke}` : 'fs-none'} ${mark.fill ? `ff-${mark.fill}` : 'ff-none'}`}
          strokeWidth={mark.w || undefined}
          fillOpacity={mark.fillOp}
          strokeDasharray={mark.dash ? mark.dash.join(' ') : undefined}
          strokeOpacity={mark.op}
        />
      );
    case 'text':
      return (
        <text
          x={n1(mark.x)}
          y={n1(mark.y)}
          className={`ft ff-${mark.tone}${mark.math ? ' math' : ''}${mark.plate ? ' plate' : ''}`}
          fontSize={mark.size}
          fontWeight={mark.weight}
          textAnchor={mark.anchor}
          dominantBaseline={SVG_BASE[mark.base]}
        >
          {mark.s}
        </text>
      );
    case 'dot':
      return <circle cx={n1(mark.x)} cy={n1(mark.y)} r={mark.r} className={`fd ff-${mark.tone}`} />;
  }
}

/** Dynamic foreground marks grouped by pane clip-path, patched in place without innerHTML teardown. */
const OverlayMarks = memo(function OverlayMarks({ id, marks }: { id: string; marks: readonly FigMark[] }) {
  if (!marks.length) return null;
  const runs: { pane: number; items: FigMark[] }[] = [];
  for (const m of marks) {
    const prev = runs[runs.length - 1];
    if (prev && prev.pane === m.pane) prev.items.push(m);
    else runs.push({ pane: m.pane, items: [m] });
  }
  return (
    <g aria-hidden="true">
      {runs.map((run, ri) => (
        <g key={`${ri}:${run.pane}`} clipPath={run.pane >= 0 ? `url(#${clipPathId(id, run.pane)})` : undefined}>
          {run.items.map((m, mi) => (
            <FigMarkEl key={`${mi}:${m.t}`} mark={m} />
          ))}
        </g>
      ))}
    </g>
  );
});

/** The element is held in state so the width follows it when it mounts later or is replaced. */
function useContainerWidth(fallback: number): [number, (el: HTMLDivElement | null) => void] {
  const [width, setWidth] = useState(fallback);
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!el) return;
    const update = () => {
      const w = Math.floor(el.clientWidth);
      if (w > 120) setWidth(w);
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [width, setEl];
}

function FigureHandleEl({
  hd,
  active,
  onNudge,
}: {
  hd: FigHandle;
  active: boolean;
  onNudge: (id: string, key: NudgeKey, big: boolean) => void;
}) {
  return (
    <g
      className={cn('fh', !hd.draggable && 'fixed', active && 'on')}
      data-h={hd.id}
      transform={`translate(${n1(hd.x)},${n1(hd.y)})`}
      style={{ '--fh': `var(--fig-${hd.tone})` } as React.CSSProperties}
      tabIndex={hd.draggable ? 0 : undefined}
      role={hd.draggable ? 'slider' : undefined}
      aria-label={hd.draggable ? hd.label : undefined}
      aria-valuetext={hd.draggable ? hd.value : undefined}
      onKeyDown={(e) => {
        const key = NUDGE_KEYS[e.key];
        if (!key || !hd.draggable) return;
        e.preventDefault();
        e.stopPropagation();
        onNudge(hd.id, key, e.shiftKey);
      }}
    >
      <circle className="fh-hit" r={HANDLE_HIT.mouse} />
      <circle className="fh-halo" r={12} />
      <circle className="fh-dot" r={HANDLE_R} />
    </g>
  );
}

interface InlineFigureProps {
  row: DocRow;
  rows: readonly DocRow[];
  results: readonly (RowResult | undefined)[];
  result?: RowResult;
  settings: Settings;
  isPaired: boolean;
  /** Precomputed figure data from RowCard, avoiding a duplicate figureData/evaluateFigureParts call. */
  data?: FigureData | null;
  onApplyEdits: (ownId: string, edits: readonly FigureEdit[], commit: boolean) => void;
}

export function hasInlineFigure(row: DocRow, result: RowResult | undefined, isPaired: boolean): boolean {
  if (row.kind !== 'expr') return false;
  return figureKind(row.text, result, isPaired) !== null;
}

export function isQuietFigure(
  row: DocRow,
  rows: readonly DocRow[],
  results: readonly (RowResult | undefined)[],
  settings: Settings,
  result: RowResult | undefined,
  isPaired: boolean,
): boolean {
  if (row.kind !== 'expr') return false;
  const kind = figureKind(row.text, result, isPaired);
  if (!kind) return false;
  return figureQuietKind(row.text, kind, { rows, results, settings, id: row.id });
}

export function InlineFigure({
  row,
  rows,
  results,
  result,
  settings,
  isPaired,
  data: precomputedData,
  onApplyEdits,
}: InlineFigureProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const holdRef = useRef<FigureHold | null>(null);
  const activeRef = useRef<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [overHandle, setOverHandle] = useState(false);
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const svgId = `f${reactId}`;
  const coalescer = useFrameCoalescer();

  const [containerW, wrapRef] = useContainerWidth(340);

  // A drag always ends with its commit, even if the pointer is lost or the figure unmounts first.
  const applyRef = useRef(onApplyEdits);
  applyRef.current = onApplyEdits;
  const cancelRef = useRef(coalescer.cancel);
  cancelRef.current = coalescer.cancel;
  useEffect(
    () => () => {
      cancelRef.current();
      if (activeRef.current) {
        activeRef.current = null;
        applyRef.current(row.id, [], true);
      }
    },
    [row.id],
  );

  const kind = useMemo(
    () => (precomputedData !== undefined ? (precomputedData?.kind ?? null) : row.kind === 'expr' ? figureKind(row.text, result, isPaired) : null),
    [precomputedData, row, result, isPaired],
  );

  const data: FigureData | null = useMemo(() => {
    if (precomputedData !== undefined) return precomputedData;
    if (!kind || row.kind !== 'expr') return null;
    return figureData({ rows, results, settings, id: row.id });
  }, [precomputedData, kind, row, rows, results, settings]);

  const size = useMemo(() => (data ? figureSize(data.kind, containerW) : { w: 340, h: 180 }), [data, containerW]);

  const parts = useMemo(() => {
    if (!data) return null;
    return figureSceneParts(data, size, { view: holdRef.current?.view, active: activeId });
  }, [data, size, activeId]);

  const backdrop = parts?.backdrop ?? null;
  const overlay = parts?.overlay ?? null;

  const backdropSvg = useMemo(
    () => (backdrop ? sceneSvg(svgId, backdrop) : ''),
    [svgId, backdrop],
  );

  const sideReadouts = useMemo(() => {
    if (!data || (data.kind !== 'stats' && data.kind !== 'pairs')) return [];
    return rowReadouts({ rows, results, settings, id: row.id }, data) ?? [];
  }, [data, rows, results, settings, row.id]);

  const liveRef = useRef({ data, size, rowId: row.id, onApplyEdits });
  liveRef.current = { data, size, rowId: row.id, onApplyEdits };

  const toLocal = useCallback(
    (clientX: number, clientY: number) => {
      const svg = svgRef.current;
      if (!svg) return { x: 0, y: 0 };
      const r = svg.getBoundingClientRect();
      const scale = r.width / (size.w || 1);
      return { x: (clientX - r.left) / scale, y: (clientY - r.top) / scale };
    },
    [size.w],
  );

  const handleNudge = useCallback(
    (hid: string, key: NudgeKey, big: boolean) => {
      if (!data) return;
      const edits = nudgeHandle(data, null, hid, key, big);
      if (edits.length) onApplyEdits(row.id, edits, true);
    },
    [data, onApplyEdits, row.id],
  );

  if (!data || !backdrop || !overlay) return null;

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const pt = toLocal(e.clientX, e.clientY);
    const hit = handleAt(overlay, pt, e.pointerType !== 'mouse');
    if (!hit || !hit.draggable) return;
    e.preventDefault();
    e.stopPropagation();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    holdRef.current = holdFigure(data, backdrop);
    activeRef.current = hit.id;
    setActiveId(hit.id);
    const edits = dragHandle(data, size, holdRef.current, hit.id, pt);
    if (edits.length) onApplyEdits(row.id, edits, false);
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const pt = toLocal(e.clientX, e.clientY);
    if (activeRef.current && holdRef.current) {
      e.preventDefault();
      e.stopPropagation();
      coalescer.schedule(() => {
        const cur = liveRef.current;
        if (!cur.data || !activeRef.current || !holdRef.current) return;
        const edits = dragHandle(cur.data, cur.size, holdRef.current, activeRef.current, pt);
        if (edits.length) cur.onApplyEdits(cur.rowId, edits, false);
      });
      return;
    }
    const hit = handleAt(overlay, pt, e.pointerType !== 'mouse');
    setOverHandle(Boolean(hit?.draggable));
  };

  // Pointer up releases the capture, which then fires lostpointercapture: the first call commits, the second finds no drag.
  const endDrag = () => {
    if (!activeRef.current) return;
    coalescer.flush();
    holdRef.current = null;
    activeRef.current = null;
    setActiveId(null);
    onApplyEdits(row.id, [], true);
  };
  const finishDrag = (e: React.PointerEvent<SVGSVGElement>) => {
    if (activeRef.current) e.stopPropagation();
    endDrag();
  };

  const handleRiemannRule = (nextRule: string) => {
    if (data.kind !== 'riemann') return;
    const nextText = riemannRuleText(data, nextRule as RiemannRule);
    if (nextText) onApplyEdits(row.id, [{ kind: 'line', text: nextText }], true);
  };

  return (
    <div
      ref={wrapRef}
      onClick={(e) => e.stopPropagation()}
      className={cn(
        'cv-fig border-t border-[var(--border)] px-3 py-2.5',
        overHandle && 'over-handle',
        activeId && 'grabbing',
      )}
    >
      {data.kind === 'riemann' && (
        <div className="mb-2 flex justify-end">
          <Segmented
            aria-label="Sample at"
            value={data.rule}
            onValueChange={handleRiemannRule}
            items={RULE_OPTIONS.map((o) => ({ value: o.value, label: o.glyph }))}
          />
        </div>
      )}

      <svg
        ref={svgRef}
        className="cv-fig-svg w-full h-auto"
        viewBox={`0 0 ${size.w} ${size.h}`}
        width={size.w}
        height={size.h}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onLostPointerCapture={endDrag}
        role="group"
        aria-label={figureLabel(data)}
      >
        <StaticBackdropLayer html={backdropSvg} />
        <OverlayMarks id={svgId} marks={overlay.marks} />
        <g>
          {overlay.handles.map((hd) => (
            <FigureHandleEl key={hd.id} hd={hd} active={activeId === hd.id} onNudge={handleNudge} />
          ))}
        </g>
      </svg>

      {overlay.readouts.length > 0 && (
        <div className="cv-readouts">
          {overlay.readouts.map((r) => (
            <div key={r.id} className={`ro ro-${r.id}`}>
              <span className="rl">{r.label}</span>
              <span className="eq">=</span>
              <span className="rv">{r.value}</span>
            </div>
          ))}
        </div>
      )}

      {sideReadouts.length > 0 && (
        <div className="mt-2 grid grid-cols-2 gap-1.5">
          {sideReadouts.map((r, i) => (
            <div
              key={`${r.label}-${i}`}
              className="flex items-baseline justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--well)] px-2.5 py-1.5"
            >
              <span className="text-[11.5px] font-medium text-[var(--muted-foreground)]">
                {r.label}
                {r.sub && <sub>{r.sub}</sub>}
                {r.sup && <sup>{r.sup}</sup>}
              </span>
              <span className="font-mono text-[12px] font-semibold tabular-nums text-[var(--foreground)]">
                {r.text}
                {r.unit && <span className="ml-0.5 text-[10.5px] text-[var(--muted-foreground)]">{r.unit}</span>}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

interface PsychChartCardProps {
  rows: readonly DocRow[];
  results: readonly (RowResult | undefined)[];
  settings: Settings;
  inSheet?: boolean;
  onApplyEdits: (ownId: string, edits: readonly FigureEdit[], commit: boolean) => void;
}

export function PsychChartCard({ rows, results, settings, inSheet, onApplyEdits }: PsychChartCardProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const holdRef = useRef<PsychHold | null>(null);
  const activeRef = useRef<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [overHandle, setOverHandle] = useState(false);
  const [view, setView] = useState<BlockView>('figure');
  const coalescer = useFrameCoalescer();

  const states: PsychState[] = useMemo(
    () => psychStates({ rows, results, settings }),
    [rows, results, settings],
  );

  const [containerW, wrapRef] = useContainerWidth(360);

  const applyRef = useRef(onApplyEdits);
  applyRef.current = onApplyEdits;
  const cancelRef = useRef(coalescer.cancel);
  cancelRef.current = coalescer.cancel;
  useEffect(
    () => () => {
      cancelRef.current();
      const id = activeRef.current;
      if (id) {
        activeRef.current = null;
        applyRef.current(id, [], true);
      }
    },
    [],
  );
  const size = useMemo(() => psychSize(containerW), [containerW]);

  const chartView = useMemo(() => {
    if (!states.length) return null;
    return holdRef.current?.view ?? psychView(states);
  }, [states, activeId]);

  // Cached static backdrop: same reference across drag frames while holdRef.current.view is locked.
  const backdrop = useMemo(
    () => (chartView ? psychBackdrop(chartView, size) : null),
    [chartView, size],
  );

  const backdropSvg = useMemo(
    () => (backdrop ? sceneSvg('psych', backdrop) : ''),
    [backdrop],
  );

  const overlay = useMemo(() => {
    if (!states.length || !chartView) return null;
    return psychOverlay(states, chartView, size, { active: activeId });
  }, [states, chartView, size, activeId]);

  const liveRef = useRef({ states, size, onApplyEdits });
  liveRef.current = { states, size, onApplyEdits };

  const toLocal = useCallback(
    (clientX: number, clientY: number) => {
      const svg = svgRef.current;
      if (!svg) return { x: 0, y: 0 };
      const r = svg.getBoundingClientRect();
      const scale = r.width / (size.w || 1);
      return { x: (clientX - r.left) / scale, y: (clientY - r.top) / scale };
    },
    [size.w],
  );

  const handleNudge = useCallback(
    (hid: string, key: NudgeKey, big: boolean) => {
      const st = states.find((s) => s.id === hid);
      if (!st) return;
      const edits = nudgePsych(st, null, key, big);
      if (edits.length) onApplyEdits(st.id, edits, true);
    },
    [states, onApplyEdits],
  );

  if (!states.length || !backdrop || !overlay) return null;

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const pt = toLocal(e.clientX, e.clientY);
    const hit = handleAt(overlay, pt, e.pointerType !== 'mouse');
    if (!hit || !hit.draggable) return;
    const st = states.find((s) => s.id === hit.id);
    if (!st) return;
    e.preventDefault();
    e.stopPropagation();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    holdRef.current = holdPsych(states, backdrop);
    activeRef.current = hit.id;
    setActiveId(hit.id);
    const edits = dragPsych(st, size, holdRef.current, pt);
    if (edits.length) onApplyEdits(st.id, edits, false);
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const pt = toLocal(e.clientX, e.clientY);
    if (activeRef.current && holdRef.current) {
      e.preventDefault();
      e.stopPropagation();
      coalescer.schedule(() => {
        const cur = liveRef.current;
        if (!activeRef.current || !holdRef.current) return;
        const st = cur.states.find((s) => s.id === activeRef.current);
        if (!st) return;
        const edits = dragPsych(st, cur.size, holdRef.current, pt);
        if (edits.length) cur.onApplyEdits(st.id, edits, false);
      });
      return;
    }
    const hit = handleAt(overlay, pt, e.pointerType !== 'mouse');
    setOverHandle(Boolean(hit?.draggable));
  };

  const endDrag = () => {
    const id = activeRef.current;
    if (!id) return;
    coalescer.flush();
    holdRef.current = null;
    activeRef.current = null;
    setActiveId(null);
    onApplyEdits(id, [], true);
  };
  const finishDrag = (e: React.PointerEvent<SVGSVGElement>) => {
    if (activeRef.current) e.stopPropagation();
    endDrag();
  };

  return (
    <article
      aria-label="Psychrometric chart"
      className={cn(
        'glass overflow-hidden',
        inSheet ? 'ph-block w-full' : 'rounded-[var(--glass-radius)]',
      )}
    >
      <div className="flex items-center justify-between gap-2 px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[12.5px] font-semibold tracking-[-0.01em] text-[var(--foreground)]">
            Psychrometric Chart
          </span>
          <span className="shrink-0 whitespace-nowrap rounded-md border border-[var(--border)] bg-[var(--well)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--muted-foreground)]">
            {backdrop.units.si ? 'SI' : 'IP'} · {states.length}
          </span>
        </div>
        <Segmented
          aria-label="Psychrometric view"
          value={view}
          onValueChange={(v) => setView(v as BlockView)}
          items={[
            { value: 'figure', label: 'Chart' },
            { value: 'numbers', label: 'Hidden' },
          ]}
        />
      </div>

      {view === 'figure' && (
        <div
          ref={wrapRef}
          className={cn(
            'cv-fig cv-fig-psych border-t border-[var(--border)] px-3 py-2.5',
            overHandle && 'over-handle',
            activeId && 'grabbing',
          )}
        >
          <svg
            ref={svgRef}
            className="cv-fig-svg w-full h-auto"
            viewBox={`0 0 ${size.w} ${size.h}`}
            width={size.w}
            height={size.h}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={finishDrag}
            onPointerCancel={finishDrag}
            onLostPointerCapture={endDrag}
            role="group"
            aria-label={psychLabel(states)}
          >
            <StaticBackdropLayer html={backdropSvg} />
            <OverlayMarks id="psych" marks={overlay.marks} />
            <g>
              {overlay.handles.map((hd) => (
                <FigureHandleEl key={hd.id} hd={hd} active={activeId === hd.id} onNudge={handleNudge} />
              ))}
            </g>
          </svg>
          <div className="mt-1.5 text-[11px] text-[var(--muted-foreground)]">
            Drag any moist-air state point on the chart (or use arrow keys) to update its line live.
          </div>
        </div>
      )}
    </article>
  );
}
