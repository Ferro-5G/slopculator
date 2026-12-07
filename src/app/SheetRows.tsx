import type { RowResult } from '../engine/document';
import type { Settings } from '../engine/evaluator';
import type { DisplayOpts } from '../engine/format';
import { CLEAR_EXAMPLE, WELCOME_EXAMPLE } from '../ui/canvas';
import type { DocRow } from '../ui/document';
import { STARTERS, type Starter } from '../ui/starters';
import type { SheetNames } from '../ui/typeset';
import { PsychChartCard } from './Figures';
import { RowCard, type RowCardProps } from './RowCard';
import { cn, Button } from './ui';

/** Where the sheet is drawn: in the phone's bottom sheet, floating over the graph, or centered with nothing plotted. */
export type SheetPlacement = 'phone' | 'floating' | 'centered';

/** What a line card does, the same wherever the sheet is drawn. */
export type RowActions = Pick<
  RowCardProps,
  'onEdit' | 'onUpdateExpr' | 'onUpdateRow' | 'onApplyFigureEdits' | 'onSliderDrag' | 'onTogglePlay' | 'onCycleSpeed' | 'onDelete' | 'onHover' | 'onToast'
>;

interface SheetRowsProps {
  placement: SheetPlacement;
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
  actions: RowActions;
  onClearExample: () => void;
  onLoadStarter: (starter: Starter) => void;
}

const EXAMPLE_HINT: Record<SheetPlacement, string> = {
  phone: 'Scrub sliders to watch the graph respond live above.',
  floating: 'Drag sliders or click a line to edit.',
  centered: 'Drag any slider, click a line to edit, or open Find with Ctrl+K.',
};

const NO_DEPS: readonly string[] = [];

/** The sheet's contents: the welcome banner, the psychrometric chart, then a card per line, or what to try on an empty sheet. */
export function SheetRows({
  placement, rows, results, settings, display, names, depsByRow, pairedIds, isDark, editingId, playingRowId, playSpeed, hasExample, actions, onClearExample, onLoadStarter,
}: SheetRowsProps) {
  const inSheet = placement === 'phone';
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
              {...actions}
            />
          ))}
        </>
      )}
    </>
  );
}

const CODE = 'rounded bg-[var(--well)] px-1.5 py-0.5 font-mono text-[12px] text-[var(--foreground)]';

function EmptySheet({ compact, onLoadStarter }: { compact: boolean; onLoadStarter: (starter: Starter) => void }) {
  const starters = STARTERS.slice(0, 4);
  if (compact) {
    return (
      <div className="space-y-2.5 py-2">
        <div className="text-[14px] font-semibold tracking-[-0.01em]">Ready to calculate</div>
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
        Type an expression, define a slider like <code className={CODE}>a = 2</code>, or plot <code className={CODE}>y = a sin(x)</code>.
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
            <div className="mt-1 truncate font-mono text-[11.5px] text-[var(--accent)]">{s.lines.join('  ·  ')}</div>
          </button>
        ))}
      </div>
    </div>
  );
}
