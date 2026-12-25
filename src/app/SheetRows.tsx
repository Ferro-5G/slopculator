import type { RowResult } from '../engine/document';
import type { Settings } from '../engine/evaluator';
import type { DisplayOpts } from '../engine/format';
import { memo, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { CLEAR_EXAMPLE, EXAMPLE_GRAPH, GRAPH_BLOCK, isExampleRow, stepDepths, type Wire } from '../ui/canvas';
import { CASCADE_PHONE, CASCADE_SHEET } from '../ui/cascade';
import type { DocRow } from '../ui/document';
import { EXAMPLES, WELCOME, type Example } from '../ui/starters';
import type { SheetNames } from '../ui/typeset';
import { PsychChartCard } from './Figures';
import { RowCard, type RowCardProps, type TableScroll } from './RowCard';
import { Button } from './ui';

/** Where the sheet is drawn: on the phone's canvas, floating over the graph, or centered with nothing plotted. */
export type SheetPlacement = 'phone' | 'floating' | 'centered';

/** What a line card does, the same wherever the sheet is drawn. */
export type RowActions = Pick<
  RowCardProps,
  'onEdit' | 'onSelect' | 'onUpdateExpr' | 'onUpdateRow' | 'onApplyFigureEdits' | 'onSliderDrag' | 'onNumberDragStart' | 'onNumberDrag' | 'onNumberDragEnd' | 'onNumberDragCancel' | 'onTogglePlay' | 'onCycleSpeed' | 'onDuplicate' | 'onInsertAbove' | 'onSpatial' | 'onFit' | 'onMove' | 'onDelete' | 'onHover' | 'onToast'
>;

interface SheetRowsProps {
  placement: SheetPlacement;
  tableScroll: TableScroll;
  rows: readonly DocRow[];
  results: readonly RowResult[];
  settings: Required<Settings>;
  display: DisplayOpts;
  names: SheetNames;
  depsByRow: ReadonlyMap<string, readonly string[]>;
  pairedIds: ReadonlySet<string>;
  isDark: boolean;
  editingId: string | null;
  playingRowId: string | null;
  playSpeed: number;
  /** How far each answer has moved in a drag, by row id. */
  deltas: ReadonlyMap<string, string>;
  hasExample: boolean;
  /** The line to bring into view, and the callback that does it as it attaches to that line's card. */
  revealId: string | null;
  revealRef: (card: HTMLElement | null) => void;
  /** What reads what. */
  wires?: readonly Wire[];
  /** The phone's canvas: the picked line, and the graph's block with the line it goes under. */
  selectedId?: string | null;
  graphBlock?: ReactNode;
  graphAfterId?: string | null;
  actions: RowActions;
  onClearExample: () => void;
  onPlotExample: () => void;
  onLoadStarter: (starter: Example) => void;
}

const PLOT_EXAMPLE = 'Plot a curve';

const NO_DEPS: readonly string[] = [];
const NO_WIRES: readonly Wire[] = [];
const EMPTY_DROPS: readonly Drop[] = [];
const EMPTY_DEPTHS: ReadonlyMap<string, number> = new Map();

/** A wire down the column at x, from y1 to y2. With x2 it turns there and runs into the side of a card. */
interface Drop { key: string; x: number; y1: number; y2: number; x2?: number }
const sameDrops = (a: readonly Drop[], b: readonly Drop[]): boolean =>
  a.length === b.length && a.every((d, i) => d.key === b[i].key && d.x === b[i].x && d.y1 === b[i].y1 && d.y2 === b[i].y2 && d.x2 === b[i].x2);

/** Where a block sits in the column, whatever animation is moving it. */
function boxIn(column: HTMLElement, el: HTMLElement) {
  let left = 0, top = 0;
  for (let at: HTMLElement | null = el; at && at !== column; at = at.offsetParent as HTMLElement | null) {
    left += at.offsetLeft;
    top += at.offsetTop;
  }
  return { left, top, right: left + el.offsetWidth, bottom: top + el.offsetHeight };
}

/** The wires between the column's blocks, and the glide of a line that has just been sent. */
function useWires(rows: readonly DocRow[], wires: readonly Wire[], sheet = false) {
  const column = useRef<HTMLDivElement>(null);
  const [drops, setDrops] = useState<readonly Drop[]>(EMPTY_DROPS);
  const knownIdsRef = useRef<Set<string> | null>(null);
  const stateRef = useRef({ wires, sheet });
  stateRef.current = { wires, sheet };

  // A wire runs between two blocks' edges, and those are only known once the browser has laid the blocks out (a pill is
  // as wide as its text). Only rows connected by a wire are measured, avoiding forced layout scans across unrelated rows.
  const measureRef = useRef(() => {
    const col = column.current;
    const { wires: curWires, sheet: curSheet } = stateRef.current;
    if (!col || curWires.length === 0) {
      setDrops((was) => (was.length === 0 ? was : EMPTY_DROPS));
      return;
    }
    const needed = new Set<string>();
    for (const w of curWires) {
      needed.add(w.from);
      needed.add(w.to === EXAMPLE_GRAPH ? GRAPH_BLOCK : w.to);
    }
    const at = new Map<string, ReturnType<typeof boxIn>>();
    for (const el of col.querySelectorAll<HTMLElement>('[data-row-id]')) {
      const id = el.dataset.rowId;
      if (id && needed.has(id)) at.set(id, boxIn(col, el));
    }
    const next = new Map<string, Drop>();
    for (const w of curWires) {
      const from = at.get(w.from);
      const to = at.get(w.to === EXAMPLE_GRAPH ? GRAPH_BLOCK : w.to);
      const key = `${w.from}>${w.to}`;
      // Only down the column: a line that reads one below it has no wire here.
      if (!from || !to || to.top < from.bottom || next.has(key)) continue;
      if (curSheet && to.left > from.left) {
        next.set(key, { key, x: from.left + CASCADE_SHEET.inset, y1: from.bottom, y2: to.top + Math.min(24, (to.bottom - to.top) / 2), x2: to.left });
        continue;
      }
      const inset = CASCADE_PHONE.inset;
      const x = Math.round(Math.min(Math.max(to.left + inset, from.left + inset), from.right - inset));
      next.set(key, { key, x, y1: from.bottom, y2: to.top });
    }
    const list = [...next.values()];
    setDrops((was) => (sameDrops(was, list) ? was : list));
  });

  const hasRows = rows.length > 0;
  useLayoutEffect(() => {
    // A card can also grow by itself: its slider's range fields, a figure that loads, a narrower window.
    const col = column.current;
    if (!col || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => measureRef.current());
    watch.observe(col);
    return () => watch.disconnect();
  }, [hasRows]);

  // Re-measure only when wire topology, row ordering, or layout mode changes (slider ticks reuse the observer above).
  const wireKey = wires.length === 0 ? '' : wires.map((w) => `${w.from}>${w.to}`).join('|');
  const orderKey = wires.length === 0 ? '' : rows.map((r) => r.id).join(',');
  useLayoutEffect(() => {
    measureRef.current();
  }, [wireKey, orderKey, sheet]);

  // Launch glide + land halo when a single new block is sent from the composer.
  useLayoutEffect(() => {
    const col = column.current;
    const prevIds = knownIdsRef.current;
    knownIdsRef.current = new Set(rows.map((r) => r.id));
    if (!prevIds || !col) return;
    const root = document.documentElement;
    const pref = root.dataset.motion;
    if (pref === 'off' || pref === 'reduced' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const added = rows.filter((r) => !prevIds.has(r.id));
    if (added.length !== 1) return;
    const el = [...col.querySelectorAll<HTMLElement>('[data-row-id]')].find((e) => e.dataset.rowId === added[0].id);
    if (!el || typeof el.animate !== 'function') return;
    const canvas = col.closest('.ph-canvas, .scroll-area');
    const lift = canvas ? Math.max(0, Math.min(28, Math.floor(canvas.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom))) : 28;
    el.animate(
      [
        { transform: `translateY(${lift}px) scale(0.95)`, opacity: 0.35 },
        { transform: 'translateY(-1px) scale(1.006)', opacity: 1, offset: 0.72 },
        { transform: 'translateY(0) scale(1)', opacity: 1 },
      ],
      { duration: 380, easing: 'cubic-bezier(.22, 1, .36, 1)' },
    );
    if (root.dataset.contrast === 'true') return;
    const deckHost = col.closest('.ph, .app-shell')?.querySelector('.ph-dock, .ph-air') ?? col;
    const tint = getComputedStyle(deckHost).getPropertyValue('--ph-deck-tint').trim() || '#7cb0ff';
    const restShadow = getComputedStyle(el).boxShadow;
    const halo = `0 0 22px color-mix(in srgb, ${tint} 48%, transparent)`;
    el.animate(
      [
        { boxShadow: restShadow && restShadow !== 'none' ? `${restShadow}, ${halo}` : halo },
        { boxShadow: restShadow || 'none' },
      ],
      { duration: 900, easing: 'cubic-bezier(.22, 1, .36, 1)' },
    );
  }, [rows]);

  return { column, drops };
}

const Wires = ({ drops }: { drops: readonly Drop[] }) => (
  <svg className="ph-wires" aria-hidden="true">
    {drops.map(({ key, x, y1, y2, x2 }) => (
      <g key={key}>
        <path d={x2 === undefined ? `M${x} ${y1}V${y2}` : `M${x} ${y1}V${y2 - CASCADE_SHEET.turn}Q${x} ${y2} ${x + CASCADE_SHEET.turn} ${y2}H${x2}`} />
        <circle className="w-from" cx={x} cy={y1} r="3.5" />
        <circle className="w-to" cx={x2 ?? x} cy={y2} r="3.5" />
      </g>
    ))}
  </svg>
);

/** The desktop's lines: cards to the sheet's right edge, each stepped right for the lines above that it reads. */
function SheetColumn({ rows, wires, hasEditing, card, chart }: {
  rows: readonly DocRow[];
  wires: readonly Wire[];
  hasEditing: boolean;
  card: (row: DocRow, index: number, indent: number) => ReactNode;
  chart: ReactNode;
}) {
  const { column, drops } = useWires(rows, wires, true);
  const depths = wires.length === 0 ? EMPTY_DEPTHS : stepDepths(rows.map((r) => r.id), wires);
  const kbFocusRef = useRef<Element[]>([]);
  const clearKbFocus = () => {
    for (const el of kbFocusRef.current) el.removeAttribute('data-kb-focus');
    kbFocusRef.current = [];
  };
  return (
    <div
      className="sheet-col"
      ref={column}
      onMouseOver={(e) => {
        const col = e.currentTarget;
        const needHideOthers = hasEditing || col.contains(document.activeElement);
        const overCard = needHideOthers && Boolean((e.target as Element | null)?.closest('.row-card'));
        if (overCard !== col.hasAttribute('data-card-hover')) col.toggleAttribute('data-card-hover', overCard);
      }}
      onMouseLeave={(e) => {
        if (e.currentTarget.hasAttribute('data-card-hover')) e.currentTarget.removeAttribute('data-card-hover');
      }}
      onFocus={(e) => {
        clearKbFocus();
        const target = e.target as Element;
        if (!target.matches(':focus-visible')) return;
        const marked: Element[] = [];
        const cardEl = target.closest('.row-card');
        if (cardEl) { cardEl.setAttribute('data-kb-focus', ''); marked.push(cardEl); }
        const actionsEl = target.closest('.row-actions');
        if (actionsEl) { actionsEl.setAttribute('data-kb-focus', ''); marked.push(actionsEl); }
        kbFocusRef.current = marked;
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) clearKbFocus();
      }}
    >
      <Wires drops={drops} />
      {chart}
      {rows.map((row, k) => card(row, k, Math.min(depths.get(row.id) ?? 0, CASCADE_SHEET.maxDepth) * CASCADE_SHEET.step))}
    </div>
  );
}

/**
 * The phone's canvas, as the phone app lays it out: the lines in one column, each a pill as wide as what it says. A
 * line steps right for the lines above that it reads, so the wire from each of those drops straight down open canvas
 * into it. The graph is a block under the last line it draws, and the first visit's example stands in a frame.
 */
function PhoneColumn({ rows, wires, graphBlock, graphAfterId, card, chart, onClearExample, onPlotExample, onLoadStarter }: {
  rows: readonly DocRow[];
  wires: readonly Wire[];
  graphBlock: ReactNode;
  graphAfterId: string | null;
  card: (row: DocRow, index: number, indent: number) => ReactNode;
  chart: ReactNode;
  onClearExample: () => void;
  onPlotExample: () => void;
  onLoadStarter: (starter: Example) => void;
}) {
  const { column, drops } = useWires(rows, wires);

  if (rows.length === 0) {
    return (
      <div className="ph-col">
        <div className="ph-empty">
          <div className="ph-empty-say">Try an example</div>
          <div className="ph-empty-row">
            {EXAMPLES.slice(0, 4).map((s) => (
              <button key={s.id} type="button" className="glass ph-glass ph-word" onClick={() => onLoadStarter(s)}>{s.title}</button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const depths = wires.length === 0 ? EMPTY_DEPTHS : stepDepths(rows.map((r) => r.id), wires);
  const block = (row: DocRow, k: number) => [
    card(row, k, Math.min(depths.get(row.id) ?? 0, CASCADE_PHONE.maxDepth) * CASCADE_PHONE.step),
    row.id === graphAfterId ? graphBlock : null,
  ];
  // The example's lines open the sheet, together.
  const framed = rows.findIndex((r) => !isExampleRow(r));
  const exampleEnd = framed < 0 ? rows.length : framed;
  return (
    <div className="ph-col" ref={column}>
      <Wires drops={drops} />
      {chart}
      {exampleEnd > 0 && (
        <div className="ph-example">
          <button type="button" className="glass ph-glass ph-word" onClick={onPlotExample}>{PLOT_EXAMPLE}</button>
          <button type="button" className="ph-clear" onClick={onClearExample}>{CLEAR_EXAMPLE}</button>
          {rows.slice(0, exampleEnd).map((row, k) => block(row, k))}
        </div>
      )}
      {rows.slice(exampleEnd).map((row, k) => block(row, exampleEnd + k))}
      {graphAfterId === null && graphBlock}
    </div>
  );
}

/** The sheet's contents: the welcome banner, the psychrometric chart, then a card per line, or what to try on an empty sheet. */
export const SheetRows = memo(function SheetRows({
  placement, tableScroll, rows, results, settings, display, names, depsByRow, pairedIds, isDark, editingId, playingRowId, playSpeed, deltas, hasExample, revealId, revealRef, wires = NO_WIRES, selectedId = null, graphBlock = null, graphAfterId = null, actions, onClearExample, onPlotExample, onLoadStarter,
}: SheetRowsProps) {
  const inSheet = placement === 'phone';
  const card = (row: DocRow, k: number, indent: number) => (
    <RowCard
      key={row.id}
      row={row}
      index={k}
      rowCount={rows.length}
      prevRowId={rows[k - 1]?.id}
      nextRowId={rows[k + 1]?.id}
      tableScroll={tableScroll}
      rows={rows}
      results={results}
      result={results[k]}
      settings={settings}
      display={display}
      names={names}
      deps={depsByRow.get(row.id) ?? NO_DEPS}
      isDark={isDark}
      isEditing={editingId === row.id}
      playing={playingRowId === row.id}
      playSpeed={playSpeed}
      delta={deltas.get(row.id)}
      inSheet={inSheet}
      isPaired={pairedIds.has(row.id)}
      revealRef={row.id === revealId ? revealRef : undefined}
      selected={selectedId === row.id}
      indent={indent}
      {...actions}
    />
  );
  const chart = <PsychChartCard rows={rows} results={results} settings={settings} inSheet={inSheet} onApplyEdits={actions.onApplyFigureEdits} />;
  if (inSheet) {
    return (
      <PhoneColumn
        rows={rows}
        wires={wires}
        graphBlock={graphBlock}
        graphAfterId={graphAfterId}
        card={card}
        chart={chart}
        onClearExample={onClearExample}
        onPlotExample={onPlotExample}
        onLoadStarter={onLoadStarter}
      />
    );
  }
  return (
    <>
      {hasExample && (
        <div
          className="glass flex items-center justify-between gap-2 rounded-[var(--glass-radius)] px-3.5 py-2.5"
        >
          <div className="min-w-0">
            <div className="text-[12.5px] font-semibold">{WELCOME.title}</div>
            <div className="text-[11.5px] text-[var(--muted-foreground)]">Drag the 4 to change the split, or click a line to edit.</div>
          </div>
          <div className="flex shrink-0 gap-1.5">
            <Button size="sm" onClick={onPlotExample}>{PLOT_EXAMPLE}</Button>
            <Button size="sm" onClick={onClearExample}>{CLEAR_EXAMPLE}</Button>
          </div>
        </div>
      )}

      {rows.length === 0 ? (
        <EmptySheet compact={inSheet} onLoadStarter={onLoadStarter} />
      ) : (
        <SheetColumn rows={rows} wires={wires} hasEditing={editingId !== null} card={card} chart={chart} />
      )}
    </>
  );
});

const CODE = 'rounded bg-[var(--well)] px-1.5 py-0.5 font-mono text-[12px] text-[var(--foreground)]';

function EmptySheet({ compact, onLoadStarter }: { compact: boolean; onLoadStarter: (starter: Example) => void }) {
  const starters = EXAMPLES.slice(0, 4);
  if (compact) {
    return (
      <div className="space-y-2.5 py-2">
        <div className="text-[13px] text-[var(--muted-foreground)]">Try an example</div>
        <div className="flex flex-wrap gap-1.5">
          {starters.map((s) => (
            <Button key={s.id} size="sm" onClick={() => onLoadStarter(s)}>{s.title}</Button>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-4 py-8">
      <h1 className="text-[22px] font-semibold tracking-[-0.025em]">Start a sheet</h1>
      <p className="text-[13.5px] text-[var(--muted-foreground)]">
        Name a number like <code className={CODE}>rent = 1200</code> and use it on any line, or plot <code className={CODE}>y = sin(x)</code>.
      </p>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {starters.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => onLoadStarter(s)}
            className="glass flex flex-col gap-1 rounded-[var(--glass-radius)] p-3.5 text-left cursor-pointer"
          >
            <div className="text-[13.5px] font-semibold">{s.title}</div>
            {s.subtitle && <div className="text-[12px] text-[var(--muted-foreground)]">{s.subtitle}</div>}
            <div className="mt-1 truncate font-mono text-[11.5px] text-[var(--accent-ink)]">{s.lines.join('  ·  ')}</div>
          </button>
        ))}
      </div>
    </div>
  );
}
