import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { RowResult } from '../engine/document';
import type { Settings } from '../engine/evaluator';
import { RULE_OPTIONS, type BlockView } from '../ui/blockcontrols';
import type { DocRow } from '../ui/document';
import {
  dragHandle,
  figureData,
  figureKind,
  figureLabel,
  figureQuiet,
  figureScene,
  figureSize,
  handleAt,
  HANDLE_HIT,
  HANDLE_R,
  holdFigure,
  nudgeHandle,
  riemannRuleText,
  sceneSvg,
  type FigHandle,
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
  psychLabel,
  psychScene,
  psychSize,
  psychStates,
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
  if (!figureKind(row.text, result, isPaired)) return false;
  const d = figureData({ rows, results, settings, id: row.id });
  return d ? figureQuiet(d) : false;
}

export function InlineFigure({
  row,
  rows,
  results,
  result,
  settings,
  isPaired,
  onApplyEdits,
}: InlineFigureProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const holdRef = useRef<FigureHold | null>(null);
  const activeRef = useRef<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [overHandle, setOverHandle] = useState(false);
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, '');

  const [containerW, wrapRef] = useContainerWidth(340);

  // A drag always ends with its commit, even if the pointer is lost or the figure unmounts first.
  const applyRef = useRef(onApplyEdits);
  applyRef.current = onApplyEdits;
  useEffect(
    () => () => {
      if (activeRef.current) {
        activeRef.current = null;
        applyRef.current(row.id, [], true);
      }
    },
    [row.id],
  );

  const kind = useMemo(
    () => (row.kind === 'expr' ? figureKind(row.text, result, isPaired) : null),
    [row, result, isPaired],
  );

  const data: FigureData | null = useMemo(() => {
    if (!kind || row.kind !== 'expr') return null;
    return figureData({ rows, results, settings, id: row.id });
  }, [kind, row, rows, results, settings]);

  const size = useMemo(() => (data ? figureSize(data.kind, containerW) : { w: 340, h: 180 }), [data, containerW]);

  const scene = useMemo(() => {
    if (!data) return null;
    return figureScene(data, size, { view: holdRef.current?.view, active: activeId });
  }, [data, size, activeId]);

  const svgMarkup = useMemo(
    () => (scene ? sceneSvg(`f${reactId}`, scene) : ''),
    [reactId, scene],
  );

  const sideReadouts = useMemo(() => {
    if (!data || (data.kind !== 'stats' && data.kind !== 'pairs')) return [];
    return rowReadouts({ rows, results, settings, id: row.id }) ?? [];
  }, [data, rows, results, settings, row.id]);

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

  if (!data || !scene) return null;

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const pt = toLocal(e.clientX, e.clientY);
    const hit = handleAt(scene, pt, e.pointerType !== 'mouse');
    if (!hit || !hit.draggable) return;
    e.preventDefault();
    e.stopPropagation();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    holdRef.current = holdFigure(data, scene);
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
      const edits = dragHandle(data, size, holdRef.current, activeRef.current, pt);
      if (edits.length) onApplyEdits(row.id, edits, false);
      return;
    }
    const hit = handleAt(scene, pt, e.pointerType !== 'mouse');
    setOverHandle(Boolean(hit?.draggable));
  };

  // Pointer up releases the capture, which then fires lostpointercapture: the first call commits, the second finds no drag.
  const endDrag = () => {
    if (!activeRef.current) return;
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
        <g aria-hidden="true" dangerouslySetInnerHTML={{ __html: svgMarkup }} />
        <g>
          {scene.handles.map((hd) => (
            <FigureHandleEl key={hd.id} hd={hd} active={activeId === hd.id} onNudge={handleNudge} />
          ))}
        </g>
      </svg>

      {scene.readouts.length > 0 && (
        <div className="cv-readouts">
          {scene.readouts.map((r) => (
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

  const states: PsychState[] = useMemo(
    () => psychStates({ rows, results, settings }),
    [rows, results, settings],
  );

  const [containerW, wrapRef] = useContainerWidth(360);

  const applyRef = useRef(onApplyEdits);
  applyRef.current = onApplyEdits;
  useEffect(
    () => () => {
      const id = activeRef.current;
      if (id) {
        activeRef.current = null;
        applyRef.current(id, [], true);
      }
    },
    [],
  );
  const size = useMemo(() => psychSize(containerW), [containerW]);

  const scene = useMemo(() => {
    if (!states.length) return null;
    return psychScene(states, size, { view: holdRef.current?.view, active: activeId });
  }, [states, size, activeId]);

  const svgMarkup = useMemo(
    () => (scene ? sceneSvg('psych', scene) : ''),
    [scene],
  );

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

  if (!states.length || !scene) return null;

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const pt = toLocal(e.clientX, e.clientY);
    const hit = handleAt(scene, pt, e.pointerType !== 'mouse');
    if (!hit || !hit.draggable) return;
    const st = states.find((s) => s.id === hit.id);
    if (!st) return;
    e.preventDefault();
    e.stopPropagation();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    holdRef.current = holdPsych(states, scene);
    activeRef.current = hit.id;
    setActiveId(hit.id);
    const edits = dragPsych(st, size, holdRef.current, pt);
    if (edits.length) onApplyEdits(st.id, edits, false);
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const pt = toLocal(e.clientX, e.clientY);
    if (activeRef.current && holdRef.current) {
      const st = states.find((s) => s.id === activeRef.current);
      if (!st) return;
      e.preventDefault();
      e.stopPropagation();
      const edits = dragPsych(st, size, holdRef.current, pt);
      if (edits.length) onApplyEdits(st.id, edits, false);
      return;
    }
    const hit = handleAt(scene, pt, e.pointerType !== 'mouse');
    setOverHandle(Boolean(hit?.draggable));
  };

  const endDrag = () => {
    const id = activeRef.current;
    if (!id) return;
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
        'overflow-hidden rounded-xl border transition-colors',
        inSheet
          ? 'border-[var(--border)] bg-[var(--surface)]'
          : 'surface-glass',
      )}
    >
      <div className="flex items-center justify-between gap-2 px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[12.5px] font-semibold tracking-[-0.01em] text-[var(--foreground)]">
            Psychrometric Chart
          </span>
          <span className="shrink-0 whitespace-nowrap rounded-md border border-[var(--border)] bg-[var(--well)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--muted-foreground)]">
            {scene.units.si ? 'SI' : 'IP'} · {states.length}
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
            <g aria-hidden="true" dangerouslySetInnerHTML={{ __html: svgMarkup }} />
            <g>
              {scene.handles.map((hd) => (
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
