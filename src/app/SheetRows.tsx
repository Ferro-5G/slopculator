import type { RowResult } from '../engine/document';
import type { Settings } from '../engine/evaluator';
import type { DisplayOpts } from '../engine/format';
import { memo, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { CLEAR_EXAMPLE, EXAMPLE_GRAPH, GRAPH_BLOCK, isExampleRow, stepDepths, WELCOME_EXAMPLE, type Wire } from '../ui/canvas';
import { CASCADE_PHONE } from '../ui/cascade';
import type { DocRow } from '../ui/document';
import { STARTERS, type Starter } from '../ui/starters';
import type { SheetNames } from '../ui/typeset';
import { PsychChartCard } from './Figures';
import { RowCard, type RowCardProps, type TableScroll } from './RowCard';
import { cn, Button } from './ui';

/** Where the sheet is drawn: on the phone's canvas, floating over the graph, or centered with nothing plotted. */
export type SheetPlacement = 'phone' | 'floating' | 'centered';

/** What a line card does, the same wherever the sheet is drawn. */
export type RowActions = Pick<
  RowCardProps,
  'onEdit' | 'onSelect' | 'onUpdateExpr' | 'onUpdateRow' | 'onApplyFigureEdits' | 'onSliderDrag' | 'onTogglePlay' | 'onCycleSpeed' | 'onDuplicate' | 'onInsertAbove' | 'onMove' | 'onDelete' | 'onHover' | 'onToast'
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
  hasExample: boolean;
  /** The line to bring into view, and the callback that does it as it attaches to that line's card. */
  revealId: string | null;
  revealRef: (card: HTMLElement | null) => void;
  /** The phone's canvas: what reads what, the picked line, and the graph's block with the line it goes under. */
  wires?: readonly Wire[];
  selectedId?: string | null;
  graphBlock?: ReactNode;
  graphAfterId?: string | null;
  actions: RowActions;
  onClearExample: () => void;
  onLoadStarter: (starter: Starter) => void;
}

const EXAMPLE_HINT: Record<SheetPlacement, string> = {
  phone: 'Drag a slider to change the graph.',
  floating: 'Drag sliders or click a line to edit.',
  centered: 'Drag a slider or press Ctrl+K to open Find.',
};

const NO_DEPS: readonly string[] = [];
const NO_WIRES: readonly Wire[] = [];

interface Drop { key: string; x: number; y1: number; y2: number }
const sameDrops = (a: readonly Drop[], b: readonly Drop[]): boolean =>
  a.length === b.length && a.every((d, i) => d.key === b[i].key && d.x === b[i].x && d.y1 === b[i].y1 && d.y2 === b[i].y2);

/**
 * The phone's canvas, as the phone app lays it out: the lines in one column, each a pill as wide as what it says. A
 * line steps right for the lines above that it reads, so the wire from each of those drops straight down open canvas
 * into it. The graph is a block under the last line it draws, and the first visit's example stands in a frame.
 */
function PhoneColumn({ rows, wires, graphBlock, graphAfterId, card, chart, onClearExample, onLoadStarter }: {
  rows: readonly DocRow[];
  wires: readonly Wire[];
  graphBlock: ReactNode;
  graphAfterId: string | null;
  card: (row: DocRow, index: number, indent: number) => ReactNode;
  chart: ReactNode;
  onClearExample: () => void;
  onLoadStarter: (starter: Starter) => void;
}) {
  const column = useRef<HTMLDivElement>(null);
  const [drops, setDrops] = useState<readonly Drop[]>([]);
  const knownIdsRef = useRef<Set<string> | null>(null);

  // After every draw: a wire runs between two blocks' edges, and those are only known once the browser has laid the
  // blocks out (a pill is as wide as its text). The state only changes when a wire has moved, so this settles at once.
  useLayoutEffect(() => {
    const col = column.current;
    const prevIds = knownIdsRef.current;
    const nextIds = new Set(rows.map((r) => r.id));
    knownIdsRef.current = nextIds;
    if (!col) return;
    const box = col.getBoundingClientRect();
    const at = new Map<string, DOMRect>();
    const els = new Map<string, HTMLElement>();
    col.querySelectorAll<HTMLElement>('[data-row-id]').forEach((el) => {
      const id = el.dataset.rowId!;
      at.set(id, el.getBoundingClientRect());
      els.set(id, el);
    });
    const next: Drop[] = [];
    const seen = new Set<string>();
    for (const w of wires) {
      const from = at.get(w.from);
      const to = at.get(w.to === EXAMPLE_GRAPH ? GRAPH_BLOCK : w.to);
      // Only down the column: a line that reads one below it has no wire here.
      if (!from || !to || to.top < from.bottom) continue;
      const inset = CASCADE_PHONE.inset;
      const x = Math.round(Math.min(Math.max(to.left + inset, from.left + inset), from.right - inset) - box.left);
      const drop = { key: `${w.from}>${w.to}`, x, y1: Math.round(from.bottom - box.top), y2: Math.round(to.top - box.top) };
      if (seen.has(drop.key)) continue;
      seen.add(drop.key);
      next.push(drop);
    }
    setDrops((was) => (sameDrops(was, next) ? was : next));

    // Launch glide + land halo when a single new block is sent from the composer (runs after wire measurement).
    if (!prevIds) return;
    const pref = document.documentElement.dataset.motion;
    const fullMotion = pref !== 'off' && pref !== 'reduced' && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!fullMotion) return;
    const added = rows.filter((r) => !prevIds.has(r.id));
    if (added.length === 1) {
      const el = els.get(added[0].id);
      const elRect = at.get(added[0].id);
      if (el && elRect && typeof el.animate === 'function') {
        const canvas = col.closest('.ph-canvas');
        const lift = canvas ? Math.max(0, Math.min(28, Math.floor(canvas.getBoundingClientRect().bottom - elRect.bottom))) : 28;
        el.animate(
          [
            { transform: `translateY(${lift}px) scale(0.95)`, opacity: 0.35 },
            { transform: 'translateY(-1px) scale(1.006)', opacity: 1, offset: 0.72 },
            { transform: 'translateY(0) scale(1)', opacity: 1 },
          ],
          { duration: 380, easing: 'cubic-bezier(.22, 1, .36, 1)' },
        );
        if (!col.closest('.ph')?.hasAttribute('data-plain')) {
          const tint = getComputedStyle(col).getPropertyValue('--ph-deck-tint').trim() || '#7cb0ff';
          const restShadow = getComputedStyle(el).boxShadow;
          const halo = `0 0 22px color-mix(in srgb, ${tint} 48%, transparent)`;
          el.animate(
            [
              { boxShadow: restShadow && restShadow !== 'none' ? `${restShadow}, ${halo}` : halo },
              { boxShadow: restShadow || 'none' },
            ],
            { duration: 900, easing: 'cubic-bezier(.22, 1, .36, 1)' },
          );
        }
      }
    }
  });

  if (rows.length === 0) {
    return (
      <div className="ph-col">
        <div className="ph-empty">
          <div className="ph-empty-say">Try an example</div>
          <div className="ph-empty-row">
            {STARTERS.slice(0, 4).map((s) => (
              <button key={s.id} type="button" className="ph-glass ph-word" onClick={() => onLoadStarter(s)}>{s.title}</button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const depths = stepDepths(rows.map((r) => r.id), wires);
  const block = (row: DocRow, k: number) => [
    card(row, k, Math.min(depths.get(row.id) ?? 0, CASCADE_PHONE.maxDepth) * CASCADE_PHONE.step),
    row.id === graphAfterId ? graphBlock : null,
  ];
  // The example's lines open the sheet, together.
  const framed = rows.findIndex((r) => !isExampleRow(r));
  const exampleEnd = framed < 0 ? rows.length : framed;
  return (
    <div className="ph-col" ref={column}>
      <svg className="ph-wires" aria-hidden="true">
        {drops.map((d) => (
          <g key={d.key}>
            <path d={`M${d.x} ${d.y1}V${d.y2}`} />
            <circle className="w-from" cx={d.x} cy={d.y1} r="3.5" />
            <circle className="w-to" cx={d.x} cy={d.y2} r="3.5" />
          </g>
        ))}
      </svg>
      {chart}
      {exampleEnd > 0 && (
        <div className="ph-example">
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
  placement, tableScroll, rows, results, settings, display, names, depsByRow, pairedIds, isDark, editingId, playingRowId, playSpeed, hasExample, revealId, revealRef, wires = NO_WIRES, selectedId = null, graphBlock = null, graphAfterId = null, actions, onClearExample, onLoadStarter,
}: SheetRowsProps) {
  const inSheet = placement === 'phone';
  if (inSheet) {
    const card = (row: DocRow, k: number, indent: number) => (
      <RowCard
        key={row.id}
        row={row}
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
        inSheet
        isPaired={pairedIds.has(row.id)}
        revealRef={row.id === revealId ? revealRef : undefined}
        selected={selectedId === row.id}
        indent={indent}
        {...actions}
      />
    );
    return (
      <PhoneColumn
        rows={rows}
        wires={wires}
        graphBlock={graphBlock}
        graphAfterId={graphAfterId}
        card={card}
        chart={<PsychChartCard rows={rows} results={results} settings={settings} inSheet onApplyEdits={actions.onApplyFigureEdits} />}
        onClearExample={onClearExample}
        onLoadStarter={onLoadStarter}
      />
    );
  }
  return (
    <>
      {hasExample && (
        <div
          className={cn(
            'flex items-center justify-between gap-2 rounded-xl px-3.5 py-2.5',
            inSheet
              ? 'border border-[color-mix(in_srgb,var(--accent)_30%,var(--border))] bg-[color-mix(in_srgb,var(--accent)_10%,var(--surface))]'
              : 'surface-glass',
          )}
        >
          <div className="min-w-0">
            <div className="text-[12.5px] font-semibold">{WELCOME_EXAMPLE.title}</div>
            <div className="text-[11.5px] text-[var(--muted-foreground)]">{EXAMPLE_HINT[placement]}</div>
          </div>
          <Button size="sm" onClick={onClearExample}>{CLEAR_EXAMPLE}</Button>
        </div>
      )}

      {rows.length === 0 ? (
        <EmptySheet compact={inSheet} onLoadStarter={onLoadStarter} />
      ) : (
        <>
          <PsychChartCard rows={rows} results={results} settings={settings} inSheet={inSheet} onApplyEdits={actions.onApplyFigureEdits} />
          {rows.map((row, k) => (
            <RowCard
              key={row.id}
              row={row}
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
              inSheet={inSheet}
              isPaired={pairedIds.has(row.id)}
              revealRef={row.id === revealId ? revealRef : undefined}
              {...actions}
            />
          ))}
        </>
      )}
    </>
  );
});

const CODE = 'rounded bg-[var(--well)] px-1.5 py-0.5 font-mono text-[12px] text-[var(--foreground)]';

function EmptySheet({ compact, onLoadStarter }: { compact: boolean; onLoadStarter: (starter: Starter) => void }) {
  const starters = STARTERS.slice(0, 4);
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
      <h1 className="text-[22px] font-semibold tracking-[-0.025em]">Start calculating</h1>
      <p className="text-[13.5px] text-[var(--muted-foreground)]">
        Plot a curve with <code className={CODE}>y = sin(x)</code>.
      </p>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {starters.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => onLoadStarter(s)}
            className="flex flex-col gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5 text-left hover:bg-[var(--surface-hover)] cursor-pointer"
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
