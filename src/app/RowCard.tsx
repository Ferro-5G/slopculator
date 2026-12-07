import { useMemo, useRef, useState } from 'react';
import { Check, Copy, ListTree, Pause, Play, Trash2 } from 'lucide-react';
import type { RowResult } from '../engine/document';
import type { Settings } from '../engine/evaluator';
import { formatNumber, plainValue, type DisplayOpts } from '../engine/format';
import { isWarningNote } from '../engine/errors';
import { isUnit, otherUnit } from '../engine/units';
import { isDist } from '../engine/values';
import { VIEW_OPTIONS, viewOf } from '../ui/blockcontrols';
import type { DocRow } from '../ui/document';
import { errorFixes, friendlyError, lineErrorText } from '../ui/errortext';
import type { FigureEdit } from '../ui/figures';
import { wholeAwareRange, type SliderRange } from '../ui/slider';
import type { SheetNames } from '../ui/typeset';
import { canUnfold, stepAnswer, unfoldSteps } from '../ui/unfold';
import { hasInlineFigure, InlineFigure, isQuietFigure } from './Figures';
import { MathView } from './MathView';
import { curveColor } from './store';
import { cn, Button, Slider } from './ui';

/**
 * The dot at the start of a line that plots: its curve's color, and the switch that takes the curve off the graph and
 * puts it back. A sheet from an earlier version can arrive with hidden lines, so there has to be a way to show them.
 */
function PlotDot({ color, hidden, onToggle }: { color: string; hidden: boolean; onToggle: () => void }) {
  const label = hidden ? 'Show on graph' : 'Hide from graph';
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={!hidden}
      title={label}
      onClick={(e) => { e.stopPropagation(); onToggle(); }}
      className="-m-1.5 grid size-5 shrink-0 place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] cursor-pointer"
    >
      <span className="size-2 rounded-full border" style={{ borderColor: color, background: hidden ? 'transparent' : color }} />
    </button>
  );
}

export interface RowCardProps {
  row: DocRow;
  rows: readonly DocRow[];
  results: readonly RowResult[];
  result: RowResult | undefined;
  settings: Required<Settings>;
  display: DisplayOpts;
  names: SheetNames;
  deps: readonly string[];
  isDark: boolean;
  isEditing: boolean;
  playing: boolean;
  playSpeed: number;
  inSheet?: boolean;
  isPaired?: boolean;
  onEdit: (rowId: string) => void;
  onUpdateExpr: (rowId: string, text: string, label?: string) => void;
  onUpdateRow: (rowId: string, patch: Partial<DocRow>) => void;
  onApplyFigureEdits: (ownId: string, edits: readonly FigureEdit[], commit: boolean) => void;
  onSliderDrag: (rowId: string, varName: string, value: number) => void;
  onTogglePlay: (rowId: string, range: SliderRange) => void;
  onCycleSpeed: () => void;
  onDelete: (rowId: string) => void;
  onHover: (rowId: string | null) => void;
  onToast: (msg: string) => void;
}

function formatSliderNum(v: number): string {
  const rounded = Number(v.toPrecision(5));
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

export function RowCard({
  row,
  rows,
  results,
  result,
  settings,
  display,
  names,
  deps,
  isDark,
  isEditing,
  playing,
  playSpeed,
  inSheet = false,
  isPaired = false,
  onEdit,
  onUpdateExpr,
  onUpdateRow,
  onApplyFigureEdits,
  onSliderDrag,
  onTogglePlay,
  onCycleSpeed,
  onDelete,
  onHover,
  onToast,
}: RowCardProps) {
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const [editingBounds, setEditingBounds] = useState(false);
  const lockedRangeRef = useRef<SliderRange | null>(null);
  const [, setDragging] = useState(false);

  const color = curveColor(row.color, isDark);

  const answerText = useMemo(() => {
    if (!result || result.error) return null;
    if (result.distProb !== undefined) return plainValue(result.distProb, display, true);
    if (result.value !== undefined) return plainValue(result.value, display, result.prob, result.precise);
    return null;
  }, [result, display]);
  const showFigureToggle = hasInlineFigure(row, result, isPaired);
  const figView = row.kind === 'expr' ? viewOf(row) : 'figure';
  const renderFigure = showFigureToggle && figView === 'figure' && !isEditing;
  const hideInlineAnswer = renderFigure && isQuietFigure(row, rows, results, settings, result, isPaired);
  const stackAnswer =
    answerText !== null &&
    !renderFigure &&
    (answerText.includes('\n') || answerText.length > 16);

  const errorText = useMemo(() => {
    if (!result?.error || row.kind !== 'expr') return null;
    return lineErrorText(row.text, result.error, isUnit, otherUnit);
  }, [result, row]);

  const fixes = useMemo(() => {
    if (!result?.error || row.kind !== 'expr') return [];
    return errorFixes(row.text, result.error, isUnit);
  }, [result, row]);

  const showStepsBtn = useMemo(() => {
    if (row.kind !== 'expr') return false;
    return canUnfold(row.text, result, names.vars);
  }, [row, result, names]);

  const unfolded = useMemo(() => {
    if (row.kind !== 'expr' || !row.open) return null;
    return unfoldSteps(row.text, { rows, settings, id: row.id, results });
  }, [row, rows, settings, results]);

  const copyTarget = answerText ?? (row.kind === 'expr' ? row.text : '');
  // The check shows only while the copied text is still what the row displays.
  const copied = copiedText !== null && copiedText === copyTarget;

  const copyAnswer = async () => {
    const text = copyTarget;
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedText(text);
      onToast(`Copied ${text}`);
    } catch {
      onToast('Clipboard unavailable');
    }
  };

  if (row.kind === 'table') {
    const rowCount = Math.max(1, ...row.columns.map((c) => c.cells.length));
    const updateCell = (colIdx: number, rIdx: number, val: string) => {
      const columns = row.columns.map((c, ci) => {
        if (ci !== colIdx) return c;
        const cells = [...c.cells];
        while (cells.length <= rIdx) cells.push('');
        cells[rIdx] = val;
        return { ...c, cells };
      });
      onUpdateRow(row.id, { columns });
    };
    const updateColName = (colIdx: number, header: string) => {
      const columns = row.columns.map((c, ci) => (ci === colIdx ? { ...c, header } : c));
      onUpdateRow(row.id, { columns });
    };
    const addRow = () => {
      onUpdateRow(row.id, { columns: row.columns.map((c) => ({ ...c, cells: [...c.cells, ''] })) });
    };
    const tableColumns = result?.table?.columns;
    const tableNotes = [
      ...(result?.table?.ev !== undefined ? [{ text: `E(X) = ${formatNumber(result.table.ev, display)}`, error: false }] : []),
      ...(tableColumns ?? []).flatMap((c) => [
        ...(c.probWarning ? [{ text: c.probWarning, error: false }] : []),
        ...(c.error ? [{ text: friendlyError(c.error), error: true }] : []),
      ]),
      ...(result?.error ? [{ text: friendlyError(result.error), error: true }] : []),
    ];
    const addCol = () => {
      const nextIdx = row.columns.length + 1;
      onUpdateRow(row.id, { columns: [...row.columns, { header: `c${nextIdx}`, cells: Array<string>(rowCount).fill('') }] });
    };

    return (
      <article
        className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3"
        onMouseEnter={() => onHover(row.id)}
        onMouseLeave={() => onHover(null)}
      >
        <div className="mb-2 flex items-center gap-2">
          {result?.graph.length
            ? <PlotDot color={color} hidden={Boolean(row.hidden)} onToggle={() => onUpdateRow(row.id, { hidden: row.hidden ? undefined : true })} />
            : <span className="size-2 rounded-full" style={{ background: color }} />}
          <span className="flex-1 text-[12.5px] font-semibold">Data Table</span>
          <Button size="sm" onClick={addRow}>+ Row</Button>
          <Button size="sm" onClick={addCol}>+ Col</Button>
          <Button variant="destructive" size="icon-sm" aria-label="Delete table" onClick={() => onDelete(row.id)}>
            <Trash2 className="size-3.5" />
          </Button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse font-mono text-[12.5px]">
            <thead>
              <tr>
                {row.columns.map((col, ci) => (
                  <th key={ci} className="border border-[var(--border)] bg-[var(--well)] p-0">
                    <input
                      className="w-full bg-transparent px-2 py-1.5 font-semibold text-[var(--foreground)] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ring)]"
                      value={col.header}
                      aria-label={`Column ${ci + 1} name`}
                      onChange={(e) => updateColName(ci, e.target.value)}
                    />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: rowCount }, (_, ri) => (
                <tr key={ri}>
                  {row.columns.map((col, ci) => {
                    // A column headed by a formula shows what the engine worked out, which is what the graph plots.
                    const worked = tableColumns?.[ci]?.computed ? tableColumns[ci].values[ri] : undefined;
                    return (
                      <td key={ci} className="border border-[var(--border)] p-0">
                        {tableColumns?.[ci]?.computed ? (
                          <output className="block px-2 py-1.5 text-[var(--muted-foreground)]" aria-label={`${col.header} row ${ri + 1}`}>
                            {worked == null ? '\u00a0' : formatNumber(worked, display)}
                          </output>
                        ) : (
                          <input
                            className="w-full bg-transparent px-2 py-1.5 text-[var(--foreground)] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ring)]"
                            value={col.cells[ri] ?? ''}
                            aria-label={`${col.header} row ${ri + 1}`}
                            onChange={(e) => updateCell(ci, ri, e.target.value)}
                          />
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
            {tableColumns?.some((c) => c.sum !== undefined) && (
              <tfoot>
                <tr>
                  {row.columns.map((_, ci) => {
                    const sum = tableColumns[ci]?.sum;
                    return (
                      <td key={ci} className="border border-[var(--border)] bg-[var(--well)] px-2 py-1 text-[var(--muted-foreground)]">
                        {sum === undefined ? '' : `Σ ${formatNumber(sum, display)}`}
                      </td>
                    );
                  })}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        {tableNotes.length > 0 && (
          <div className="mt-2 flex flex-col gap-1 text-[12px]">
            {tableNotes.map((note) => (
              <span key={note.text} className={note.error ? 'text-[var(--destructive)]' : 'text-[var(--muted-foreground)]'}>{note.text}</span>
            ))}
          </div>
        )}
      </article>
    );
  }

  if (result?.heading !== undefined) {
    return (
      <div
        role="button"
        tabIndex={0}
        onClick={() => onEdit(row.id)}
        onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onEdit(row.id); } }}
        className="group flex items-center justify-between px-1 pt-2.5 pb-0.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--muted-foreground)] cursor-pointer"
      >
        <span>{result.heading}</span>
        <button
          type="button"
          aria-label="Delete heading"
          onClick={(e) => { e.stopPropagation(); onDelete(row.id); }}
          className="rounded-md p-1 text-[var(--muted-foreground)] opacity-0 hover:bg-[var(--muted)] hover:text-[var(--destructive)] group-hover:opacity-100 cursor-pointer"
        >
          <Trash2 className="size-3.5" />
        </button>
      </div>
    );
  }

  const sliderInfo = result?.slider;
  const sliderRange = sliderInfo
    ? lockedRangeRef.current ?? wholeAwareRange(sliderInfo.value, row.slider)
    : null;

  const lockRange = () => {
    if (sliderInfo && !lockedRangeRef.current) {
      lockedRangeRef.current = wholeAwareRange(sliderInfo.value, row.slider);
      setDragging(true);
    }
  };
  const unlockRange = () => {
    lockedRangeRef.current = null;
    setDragging(false);
  };

  const isPlotted = Boolean(result?.graph.length);

  return (
    <article
      data-row-id={row.id}
      onMouseEnter={() => onHover(row.id)}
      onMouseLeave={() => onHover(null)}
      className={cn(
        'group rounded-xl border transition-colors',
        inSheet
          ? 'border-[var(--border)] bg-[var(--surface)]'
          : 'surface-glass',
        'hover:bg-[var(--surface-hover)]',
        isEditing && 'border-[var(--accent)] ring-2 ring-[color-mix(in_srgb,var(--accent)_22%,transparent)]',
        result?.error && 'border-[color-mix(in_srgb,var(--destructive)_50%,var(--border))]',
      )}
    >
      <div
        role="button"
        tabIndex={0}
        onClick={() => onEdit(row.id)}
        onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onEdit(row.id); } }}
        className="flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ring)] cursor-pointer"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          {isPlotted ? (
            <PlotDot color={color} hidden={Boolean(row.hidden)} onToggle={() => onUpdateRow(row.id, { hidden: row.hidden ? undefined : true })} />
          ) : (
            <span className="size-2 shrink-0 rounded-full bg-[var(--well)]" style={{ background: sliderInfo ? color : undefined }} />
          )}
          {result?.lineName && (
            <span className="shrink-0 rounded bg-[var(--well)] px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--muted-foreground)]">
              {result.lineName}
            </span>
          )}
          <div className="flex min-w-0 flex-col gap-1">
            <MathView src={row.text} names={names} />
            {deps.length > 0 && (
              <div className="flex flex-wrap gap-1" aria-label="Reads variables">
                {deps.map((d) => (
                  <span
                    key={d}
                    className="rounded-md border border-[var(--border)] bg-[var(--well)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--muted-foreground)]"
                  >
                    ← {d}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {answerText !== null && !stackAnswer && !hideInlineAnswer && (
            <span
              title={answerText}
              className="max-w-[165px] truncate font-mono text-[15px] font-semibold tracking-[-0.02em] tabular-nums text-[var(--foreground)]"
            >
              {answerText}
            </span>
          )}
          {answerText === null && isPlotted && !result?.error && (
            <span
              className="rounded-md border border-[var(--border)] bg-[var(--well)] px-2 py-0.5 font-mono text-[10.5px] font-semibold uppercase tracking-[0.04em]"
              style={{ color: row.hidden ? undefined : color }}
            >
              {row.hidden ? 'Hidden' : 'Plotted'}
            </span>
          )}
          <div
            onClick={(e) => e.stopPropagation()}
            className={cn(
              'flex items-center gap-0.5 transition-opacity',
              inSheet || showFigureToggle ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100',
              isEditing && 'opacity-100',
            )}
          >
            {showFigureToggle && (
              <div
                role="group"
                aria-label="Show figure or numbers"
                className="mr-1 inline-flex items-center rounded-md border border-[var(--border)] bg-[var(--well)] p-0.5"
              >
                {VIEW_OPTIONS.map((opt) => {
                  const active = figView === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      title={opt.label}
                      aria-label={opt.label}
                      aria-pressed={active}
                      onClick={() => onUpdateRow(row.id, { view: opt.value === 'numbers' ? 'numbers' : undefined })}
                      className={cn(
                        'inline-flex h-5 min-w-5 items-center justify-center rounded px-1 text-[11px] font-semibold transition-colors cursor-pointer',
                        active
                          ? 'bg-[var(--control-active)] text-[var(--foreground)] shadow-xs'
                          : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]',
                      )}
                    >
                      {opt.glyph}
                    </button>
                  );
                })}
              </div>
            )}
            {showStepsBtn && (
              <button
                type="button"
                title="Show working steps"
                aria-label="Toggle steps"
                aria-pressed={Boolean(row.open)}
                onClick={() => onUpdateRow(row.id, { open: row.open ? undefined : true })}
                className={cn(
                  'inline-flex size-6.5 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] cursor-pointer',
                  row.open && 'bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] text-[var(--accent)]',
                )}
              >
                <ListTree className="size-3.5" />
              </button>
            )}
            {answerText && (
              <button
                type="button"
                title="Copy answer"
                aria-label="Copy answer"
                onClick={() => { void copyAnswer(); }}
                onBlur={() => setCopiedText(null)}
                onMouseLeave={() => setCopiedText(null)}
                className="inline-flex size-6.5 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] cursor-pointer"
              >
                {copied ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
              </button>
            )}
            <button
              type="button"
              title="Delete line"
              aria-label="Delete line"
              onClick={() => onDelete(row.id)}
              className="inline-flex size-6.5 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:bg-[color-mix(in_srgb,var(--destructive)_14%,transparent)] hover:text-[var(--destructive)] cursor-pointer"
            >
              <Trash2 className="size-3.5" />
            </button>
          </div>
        </div>
      </div>

      {answerText !== null && stackAnswer && (
        <div
          onClick={() => onEdit(row.id)}
          className="cursor-pointer border-t border-[var(--border)] bg-[color-mix(in_srgb,var(--well)_65%,transparent)] px-3.5 py-2 font-mono text-[12.5px] leading-relaxed font-semibold tabular-nums text-[var(--foreground)] break-all whitespace-pre-wrap"
        >
          {answerText}
        </div>
      )}

      {renderFigure && (
        <InlineFigure
          row={row}
          rows={rows}
          results={results}
          result={result}
          settings={settings}
          isPaired={isPaired}
          onApplyEdits={onApplyFigureEdits}
        />
      )}

      {/* Inline Base UI Slider for variable rows */}
      {sliderInfo && sliderRange && (
        <div
          className="flex items-center gap-2 border-t border-[var(--border)] px-3.5 py-2"
        >
          <Button
            size="icon-sm"
            aria-label={playing ? `Pause ${sliderInfo.name}` : `Play ${sliderInfo.name}`}
            onClick={() => onTogglePlay(row.id, sliderRange)}
          >
            {playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
          </Button>
          {playing && (
            <button
              type="button"
              onClick={onCycleSpeed}
              title="Animation speed"
              className="rounded-md border border-[var(--border)] bg-[var(--well)] px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--foreground)] cursor-pointer"
            >
              {playSpeed}×
            </button>
          )}
          <button
            type="button"
            onClick={() => setEditingBounds((b) => !b)}
            title="Edit slider bounds"
            className="min-w-[30px] rounded px-1 py-0.5 text-center font-mono text-[11px] text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] cursor-pointer"
          >
            {formatSliderNum(sliderRange.min)}
          </button>
          <div
            className="min-w-0 flex-1"
            onPointerDownCapture={lockRange}
            onKeyDownCapture={lockRange}
            onBlur={unlockRange}
          >
            <Slider
              aria-label={`Value for ${sliderInfo.name}`}
              min={sliderRange.min}
              max={sliderRange.max}
              step={sliderRange.step}
              value={sliderInfo.value}
              onValueChange={(v) => onSliderDrag(row.id, sliderInfo.name, v)}
              onValueCommitted={unlockRange}
            />
          </div>
          <button
            type="button"
            onClick={() => setEditingBounds((b) => !b)}
            title="Edit slider bounds"
            className="min-w-[30px] rounded px-1 py-0.5 text-center font-mono text-[11px] text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] cursor-pointer"
          >
            {formatSliderNum(sliderRange.max)}
          </button>
        </div>
      )}

      {sliderInfo && sliderRange && editingBounds && (
        <div className="flex flex-wrap gap-3 border-t border-[var(--border)] px-3.5 py-2 text-[11.5px] text-[var(--muted-foreground)]">
          <label className="flex items-center gap-1.5">
            <span>Min</span>
            <input
              type="number"
              defaultValue={sliderRange.min}
              className="w-16 rounded-md border border-[var(--border)] bg-[var(--input)] px-2 py-0.5 font-mono text-[12px] text-[var(--foreground)] outline-none focus:border-[var(--accent)]"
              onBlur={(e) => {
                const min = Number(e.target.value);
                if (Number.isFinite(min) && min < sliderRange.max) {
                  unlockRange();
                  onUpdateRow(row.id, { slider: { ...sliderRange, min } });
                }
              }}
            />
          </label>
          <label className="flex items-center gap-1.5">
            <span>Max</span>
            <input
              type="number"
              defaultValue={sliderRange.max}
              className="w-16 rounded-md border border-[var(--border)] bg-[var(--input)] px-2 py-0.5 font-mono text-[12px] text-[var(--foreground)] outline-none focus:border-[var(--accent)]"
              onBlur={(e) => {
                const max = Number(e.target.value);
                if (Number.isFinite(max) && max > sliderRange.min) {
                  unlockRange();
                  onUpdateRow(row.id, { slider: { ...sliderRange, max } });
                }
              }}
            />
          </label>
          <label className="flex items-center gap-1.5">
            <span>Step</span>
            <input
              type="number"
              step="any"
              defaultValue={sliderRange.step}
              className="w-16 rounded-md border border-[var(--border)] bg-[var(--input)] px-2 py-0.5 font-mono text-[12px] text-[var(--foreground)] outline-none focus:border-[var(--accent)]"
              onBlur={(e) => {
                const step = Number(e.target.value);
                if (Number.isFinite(step) && step > 0) {
                  unlockRange();
                  onUpdateRow(row.id, { slider: { ...sliderRange, step } });
                }
              }}
            />
          </label>
        </div>
      )}

      {result?.value !== undefined && isDist(result.value) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] px-3.5 py-2 text-[12px] text-[var(--muted-foreground)]">
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(row.dist?.cdf)}
              onChange={(e) =>
                onUpdateRow(row.id, {
                  dist: { cdf: e.target.checked, min: row.dist?.min ?? '', max: row.dist?.max ?? '' },
                })
              }
            />
            <span>Shade probability</span>
          </label>
          {row.dist?.cdf && (
            <div className="inline-flex items-center gap-1.5 font-mono">
              <input
                className="w-14 rounded-md border border-[var(--border)] bg-[var(--input)] px-1.5 py-0.5 text-center text-[12px] text-[var(--foreground)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                placeholder="-∞"
                value={row.dist.min}
                aria-label="Lower bound"
                onChange={(e) => onUpdateRow(row.id, { dist: { ...row.dist!, min: e.target.value } })}
              />
              <span>≤ X ≤</span>
              <input
                className="w-14 rounded-md border border-[var(--border)] bg-[var(--input)] px-1.5 py-0.5 text-center text-[12px] text-[var(--foreground)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                placeholder="∞"
                value={row.dist.max}
                aria-label="Upper bound"
                onChange={(e) => onUpdateRow(row.id, { dist: { ...row.dist!, max: e.target.value } })}
              />
            </div>
          )}
        </div>
      )}

      {errorText && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-b-xl border-t border-[color-mix(in_srgb,var(--destructive)_25%,transparent)] bg-[color-mix(in_srgb,var(--destructive)_10%,transparent)] px-3.5 py-2">
          <span className="text-[12px] text-[var(--destructive)]">{errorText}</span>
          {fixes.length > 0 && (
            <div className="flex gap-1.5">
              {fixes.map((fix, fi) => (
                <Button key={fi} size="sm" onClick={() => onUpdateExpr(row.id, fix.text, fix.label)}>
                  {fix.label}
                </Button>
              ))}
            </div>
          )}
        </div>
      )}

      {result?.notes && result.notes.length > 0 && (
        <div className="flex flex-wrap gap-1.5 border-t border-[var(--border)] px-3.5 py-1.5">
          {result.notes.map((n) => (
            <span
              key={n}
              className={cn(
                'rounded-md bg-[var(--well)] px-1.5 py-0.5 font-mono text-[10.5px]',
                isWarningNote(n) ? 'text-[var(--warning)]' : 'text-[var(--muted-foreground)]',
              )}
            >
              {n}
            </span>
          ))}
        </div>
      )}

      {unfolded && unfolded.steps.length > 0 && (
        <div className="rounded-b-xl border-t border-[var(--border)] bg-[color-mix(in_srgb,var(--well)_65%,transparent)] px-3.5 py-2.5">
          <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--muted-foreground)]">
            Working Steps
          </div>
          <div className="flex flex-col gap-1">
            {unfolded.steps.map((s) => (
              <div key={s.id} className="flex items-baseline gap-2 text-[13px]">
                <MathView src={s.text} names={names} />
                <span className="text-[var(--muted-foreground)]">=</span>
                <span className="font-mono text-[12.5px] font-semibold text-[var(--accent)]">
                  {stepAnswer(s, display)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </article>
  );
}
