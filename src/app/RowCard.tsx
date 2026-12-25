import { memo, useCallback, useId, useMemo, useRef, useState, type PointerEvent } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { Box, Check, Copy, Download, GripVertical, ListTree, MoreHorizontal, Pause, Play, Trash2 } from 'lucide-react';
import { isSpatialNote, MAX_EXPR_LENGTH, type RowResult } from '../engine/document';
import type { Settings } from '../engine/evaluator';
import { formatNumber, plainValue, type DisplayOpts } from '../engine/format';
import { isWarningNote } from '../engine/errors';
import { isUnit, otherUnit } from '../engine/units';
import { isDist } from '../engine/values';
import { formatDisplayPreview } from '../ui/answerlayout';
import { VIEW_OPTIONS, viewOf } from '../ui/blockcontrols';
import { tableAsCsv, type DocRow } from '../ui/document';
import { friendlyError, lineErrorText, lineFixes } from '../ui/errortext';
import { figureData, figureQuiet, type FigureEdit } from '../ui/figures';
import { copyableValue } from '../ui/linestate';
import { hasNumber } from '../ui/scrub';
import { wholeAwareRange, type SliderRange } from '../ui/slider';
import type { SheetNames } from '../ui/typeset';
import { pasteCells, tableFits, TABLE_FITS, type FitModel } from '../ui/tableData';
import { nextTableColumn, TABLE_DEFAULT_ROW_HEIGHT, TABLE_VIRTUAL_THRESHOLD, tableVisibleSlice } from '../ui/tables';
import { canUnfold, stepAnswer, unfoldSteps } from '../ui/unfold';
import { copyText } from './clipboard';
import { downloadBlob, fileDate } from './download';
import { hasInlineFigure, InlineFigure } from './Figures';
import { MathView } from './MathView';
import { curveColor } from './store';
import { Button, cn, ContextMenu, Menu, type MenuEntry, Slider } from './ui';
import { useNumberDrag } from './useNumberDrag';

/** The live region in App that reads out a number as the arrow keys change it. One for all lines, and always there. */
export const PICKED_NUMBER_ID = 'picked-number';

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

export type TableScroll = Map<string, { top: number; left: number }>;

export interface RowCardProps {
  row: DocRow;
  index?: number;
  rowCount?: number;
  prevRowId?: string;
  nextRowId?: string;
  tableScroll: TableScroll;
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
  /** How far the answer has moved in the drag that is on, or has just ended: +12.4%. */
  delta?: string;
  inSheet?: boolean;
  isPaired?: boolean;
  /** Given to the one line that was just entered or opened, which scrolls itself into view as this attaches. */
  revealRef?: (card: HTMLElement | null) => void;
  /** On a phone: the line that was tapped, which wears the accent and shows what can be done to it. */
  selected?: boolean;
  /** On a phone: how far the line steps right, in px, for the lines above that it reads. */
  indent?: number;
  /** On a phone a tap picks a line (or lets go of it, with null); Edit in its bar opens it. */
  onSelect?: (rowId: string | null) => void;
  onEdit: (rowId: string) => void;
  onUpdateExpr: (rowId: string, text: string, label?: string) => void;
  onUpdateRow: (rowId: string, patch: Partial<DocRow>, field?: symbol) => void;
  onApplyFigureEdits: (ownId: string, edits: readonly FigureEdit[], commit: boolean) => void;
  onSliderDrag: (rowId: string, varName: string, value: number) => void;
  /** A number in the line is being dragged: the start, the line at each step, then the end of the drag, or its being taken back. */
  onNumberDragStart: () => void;
  onNumberDrag: (rowId: string, text: string) => void;
  onNumberDragEnd: () => void;
  onNumberDragCancel: () => void;
  onTogglePlay: (rowId: string, range: SliderRange) => void;
  onCycleSpeed: () => void;
  onDuplicate: (rowId: string) => void;
  onInsertAbove: (rowId: string) => void;
  onSpatial: (rowId: string) => void;
  onFit: (rowId: string, model: FitModel) => void;
  onMove: (rowId: string, targetId: string, after: boolean) => void;
  onDelete: (rowId: string) => void;
  onHover: (rowId: string | null) => void;
  onToast: (msg: string) => void;
}

function formatSliderNum(v: number): string {
  const rounded = Number(v.toPrecision(5));
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function sameDeps(a: readonly string[], b: readonly string[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function sameResult(a: RowResult | undefined, b: RowResult | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (
    !Object.is(a.value, b.value) ||
    a.error !== b.error ||
    a.lineName !== b.lineName ||
    a.heading !== b.heading ||
    a.distProb !== b.distProb ||
    a.distError !== b.distError ||
    a.spatial !== b.spatial ||
    a.prob !== b.prob ||
    a.precise !== b.precise ||
    a.defines !== b.defines ||
    a.table !== b.table ||
    a.graph.length !== b.graph.length
  ) return false;
  if (a.slider !== b.slider) {
    if (!a.slider || !b.slider || a.slider.name !== b.slider.name || !Object.is(a.slider.value, b.slider.value)) return false;
  }
  if (a.notes !== b.notes) {
    if (!a.notes || !b.notes || a.notes.length !== b.notes.length) return false;
    for (let i = 0; i < a.notes.length; i++) if (a.notes[i] !== b.notes[i]) return false;
  }
  return true;
}

function areRowCardPropsEqual(prev: RowCardProps, next: RowCardProps): boolean {
  if (
    prev.row !== next.row ||
    prev.index !== next.index ||
    prev.rowCount !== next.rowCount ||
    prev.prevRowId !== next.prevRowId ||
    prev.nextRowId !== next.nextRowId ||
    prev.tableScroll !== next.tableScroll ||
    prev.settings !== next.settings ||
    prev.display !== next.display ||
    prev.names !== next.names ||
    prev.isDark !== next.isDark ||
    prev.isEditing !== next.isEditing ||
    prev.playing !== next.playing ||
    prev.playSpeed !== next.playSpeed ||
    prev.delta !== next.delta ||
    prev.inSheet !== next.inSheet ||
    prev.isPaired !== next.isPaired ||
    prev.revealRef !== next.revealRef ||
    prev.selected !== next.selected ||
    prev.indent !== next.indent ||
    prev.onSelect !== next.onSelect ||
    prev.onEdit !== next.onEdit ||
    prev.onUpdateExpr !== next.onUpdateExpr ||
    prev.onUpdateRow !== next.onUpdateRow ||
    prev.onApplyFigureEdits !== next.onApplyFigureEdits ||
    prev.onSliderDrag !== next.onSliderDrag ||
    prev.onNumberDragStart !== next.onNumberDragStart ||
    prev.onNumberDrag !== next.onNumberDrag ||
    prev.onNumberDragEnd !== next.onNumberDragEnd ||
    prev.onNumberDragCancel !== next.onNumberDragCancel ||
    prev.onTogglePlay !== next.onTogglePlay ||
    prev.onCycleSpeed !== next.onCycleSpeed ||
    prev.onDuplicate !== next.onDuplicate ||
    prev.onInsertAbove !== next.onInsertAbove ||
    prev.onSpatial !== next.onSpatial ||
    prev.onFit !== next.onFit ||
    prev.onMove !== next.onMove ||
    prev.onDelete !== next.onDelete ||
    prev.onHover !== next.onHover ||
    prev.onToast !== next.onToast
  ) return false;
  if (!sameDeps(prev.deps, next.deps) || !sameResult(prev.result, next.result)) return false;
  // Tables, unfolded step drawers, and inline figures read the full rows/results arrays.
  if (
    next.row.kind === 'table' ||
    next.row.open ||
    hasInlineFigure(next.row, next.result, Boolean(next.isPaired))
  ) {
    return prev.rows === next.rows && prev.results === next.results;
  }
  return true;
}

export const RowCard = memo(function RowCard({
  row,
  index,
  rowCount,
  prevRowId,
  nextRowId,
  tableScroll,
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
  delta,
  inSheet = false,
  isPaired = false,
  revealRef,
  selected = false,
  indent = 0,
  onSelect,
  onEdit,
  onUpdateExpr,
  onUpdateRow,
  onApplyFigureEdits,
  onSliderDrag,
  onNumberDragStart,
  onNumberDrag,
  onNumberDragEnd,
  onNumberDragCancel,
  onTogglePlay,
  onCycleSpeed,
  onDuplicate,
  onInsertAbove,
  onSpatial,
  onFit,
  onMove,
  onDelete,
  onHover,
  onToast,
}: RowCardProps) {
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const [editingBounds, setEditingBounds] = useState<'min' | 'max' | null>(null);
  const [boundEdit, setBoundEdit] = useState<{ bound: keyof SliderRange; value: string } | null>(null);
  const cancelBoundRef = useRef(false);
  const [barActive, setBarActive] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const pendingMenuFocus = useRef(false);
  const showBar = barActive || isEditing || menuOpen;
  const menuTriggerRef = useCallback((el: HTMLButtonElement | null) => {
    if (el && pendingMenuFocus.current) {
      pendingMenuFocus.current = false;
      el.focus({ preventScroll: true });
    }
  }, []);
  const boundsOpener = useRef<HTMLButtonElement>(null);
  const tableContainerRef = useRef<HTMLDivElement | null>(null);
  const [tableScrollTop, setTableScrollTop] = useState(() => tableScroll.get(row.id)?.top ?? 0);
  const [tableViewportH, setTableViewportH] = useState(352);
  const [tableRowH, setTableRowH] = useState(TABLE_DEFAULT_ROW_HEIGHT);
  const [focusedTableRow, setFocusedTableRow] = useState<number | null>(null);
  const tableViewport = useCallback((node: HTMLDivElement | null) => {
    tableContainerRef.current = node;
    if (!node) return;
    const saved = tableScroll.get(row.id);
    if (saved) {
      node.scrollTo(saved);
      if (saved.top > 0) setTableScrollTop(saved.top);
    }
    const ch = node.clientHeight;
    if (ch > 0) setTableViewportH((prev) => (Math.abs(prev - ch) > 1 ? ch : prev));
    const tr = node.querySelector<HTMLTableRowElement>('tbody tr[data-row-idx]');
    const rh = tr ? tr.getBoundingClientRect().height : 0;
    if (rh >= 16) setTableRowH((prev) => (Math.abs(prev - rh) > 0.5 ? rh : prev));
  }, [row.id, tableScroll]);
  const boundsId = useId();
  const distErrorId = useId();
  const lockedRangeRef = useRef<SliderRange | null>(null);
  const [, setDragging] = useState(false);
  const sliderInfo = result?.slider;
  const lockRange = () => {
    if (row.kind === 'expr' && sliderInfo && !lockedRangeRef.current) {
      lockedRangeRef.current = wholeAwareRange(sliderInfo.value, row.slider);
      setDragging(true);
    }
  };
  const unlockRange = () => {
    lockedRangeRef.current = null;
    setDragging(false);
  };
  // On a phone a line is picked first, so a finger scrolling the sheet can't change a number on its way. A line with an
  // error keeps its numbers: a drag to 0 can divide by it, and has to be able to come back.
  const numbersDrag = row.kind === 'expr' && !isEditing && (!inSheet || selected);
  const hasNumbers = useMemo(() => numbersDrag && hasNumber(row.text.trim()), [numbersDrag, row]);
  const numberDrag = useNumberDrag({
    line: row.kind === 'expr' ? row.text.trim() : '',
    enabled: numbersDrag,
    reach: inSheet,
    onStart: () => { lockRange(); onNumberDragStart(); },
    onChange: (text) => onNumberDrag(row.id, text),
    onEnd: () => { unlockRange(); onNumberDragEnd(); },
    onCancel: () => { unlockRange(); onNumberDragCancel(); },
  });

  const color = curveColor(row.color, isDark);

  const showFigureToggle = useMemo(() => hasInlineFigure(row, result, isPaired), [row, result, isPaired]);
  const figView = row.kind === 'expr' ? viewOf(row) : 'figure';
  const renderFigure = showFigureToggle && figView === 'figure' && !isEditing;
  const figData = useMemo(
    () => (renderFigure ? figureData({ rows, results, settings, id: row.id }) : null),
    [renderFigure, rows, results, settings, row.id],
  );
  const hideInlineAnswer = Boolean(figData && figureQuiet(figData));
  const hasAnswer = Boolean(result && !result.error && (result.distProb !== undefined || result.value !== undefined));
  const needAnswerText = !hideInlineAnswer || Boolean(numberDrag.picked?.keys);

  const answerText = useMemo(() => {
    if (!needAnswerText || !result || result.error) return null;
    if (result.distProb !== undefined) return plainValue(result.distProb, display, true);
    const v = result.value;
    if (v !== undefined) {
      const format = typeof v === 'number' || v.t === 'record' ? plainValue : formatDisplayPreview;
      return format(v, display, result.prob, result.precise);
    }
    return null;
  }, [needAnswerText, result, display]);
  const source = row.kind === 'expr' ? row.text : '';
  const inlineLimit = inSheet && (renderFigure || source.length > 18) ? 10 : 16;
  const stackAnswer =
    answerText !== null &&
    !hideInlineAnswer &&
    (!renderFigure || inSheet) &&
    (answerText.includes('\n') || answerText.length > inlineLimit);

  const errorText = useMemo(() => {
    if (!result?.error || row.kind !== 'expr') return null;
    return lineErrorText(row.text, result.error, isUnit, otherUnit);
  }, [result, row]);

  const fixes = useMemo(() => {
    return row.kind === 'expr' ? lineFixes(row.text, result, isUnit) : [];
  }, [result, row]);

  const showStepsBtn = useMemo(() => {
    if (row.kind !== 'expr') return false;
    return canUnfold(row.text, result, names.vars);
  }, [row, result, names]);

  const unfolded = useMemo(() => {
    if (row.kind !== 'expr' || !row.open) return null;
    return unfoldSteps(row.text, { rows, settings, id: row.id, results });
  }, [row, rows, settings, results]);

  const copyValue = copyableValue(result, source);
  const canCopy = Boolean(copyValue || source.trim());
  const copyLabel = copyValue ? 'Copy answer' : 'Copy expression';
  const textToCopy = () => copyValue?.() ?? source;
  // The check clears when the answer changes.
  const copied = copiedText !== null && copiedText === textToCopy();

  const copyAnswer = async () => {
    const text = textToCopy();
    if (!text) return;
    if (!(await copyText(text))) {
      onToast('Clipboard blocked. Select and copy manually.');
      return;
    }
    setCopiedText(text);
    onToast(`Copied ${text.length > 32 ? text.slice(0, 32) + '…' : text}`);
  };

  const tableField = useRef<symbol | undefined>(undefined);
  const startTableField = () => { tableField.current = Symbol(); };
  const at = index ?? rows.findIndex((r) => r.id === row.id);
  const totalRows = rowCount ?? rows.length;
  const prevId = index !== undefined ? prevRowId : rows[at - 1]?.id;
  const nextId = index !== undefined ? nextRowId : rows[at + 1]?.id;
  const canDrag = !inSheet && totalRows > 1;
  const dropTarget = useRef<{ card: HTMLElement; after: boolean } | null>(null);
  const clearDrop = () => {
    if (dropTarget.current) delete dropTarget.current.card.dataset.rowDrop;
    dropTarget.current = null;
  };
  const markDrop = (e: PointerEvent<HTMLElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    clearDrop();
    const card = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('article[data-row-id]');
    if (!card || card.dataset.rowId === row.id) return;
    const { top, height } = card.getBoundingClientRect();
    const after = e.clientY >= top + height / 2;
    card.dataset.rowDrop = after ? 'after' : 'before';
    dropTarget.current = { card, after };
  };
  const finishDrop = () => {
    const target = dropTarget.current;
    clearDrop();
    if (target?.card.dataset.rowId) onMove(row.id, target.card.dataset.rowId, target.after);
  };
  const placing: MenuEntry[] = [
    ...(result?.spatial ? [{ label: 'Show in 3D', onSelect: () => onSpatial(row.id) }] : []),
    { label: 'Insert line above', onSelect: () => onInsertAbove(row.id) },
    { label: 'Move up', disabled: at <= 0 || !prevId, onSelect: () => { if (prevId) onMove(row.id, prevId, false); } },
    { label: 'Move down', disabled: at >= totalRows - 1 || !nextId, onSelect: () => { if (nextId) onMove(row.id, nextId, true); } },
  ];
  const menuTriggerClass = cn('inline-flex items-center justify-center rounded-md text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] cursor-pointer', inSheet ? 'ph-act ph-act-menu' : 'size-6.5');
  const rowMenu = (extra: React.ComponentProps<typeof Menu>['items'] = [], lazy = false) => (
    <span className="print-controls inline-flex">
      {canDrag && (
        <span aria-hidden="true" title="Drag to reorder" className="grid size-6.5 touch-none select-none cursor-grab place-items-center rounded-md text-[var(--muted-foreground)] hover:bg-[var(--muted)]"
          onPointerDown={(e) => { if (e.button === 0 && e.isPrimary) e.currentTarget.setPointerCapture(e.pointerId); }}
          onPointerMove={markDrop}
          onPointerUp={finishDrop}
          onLostPointerCapture={clearDrop}>
          <GripVertical className="pointer-events-none size-3.5" />
        </span>
      )}
      {lazy && !showBar ? (
        <button
          type="button"
          aria-label="Line options"
          className={menuTriggerClass}
          onFocus={() => { pendingMenuFocus.current = true; setBarActive(true); }}
          onMouseEnter={() => setBarActive(true)}
        >
          <MoreHorizontal className="size-4" />
        </button>
      ) : (
        <Menu
          aria-label="Line options"
          triggerRef={lazy ? menuTriggerRef : undefined}
          triggerClassName={menuTriggerClass}
          trigger={<MoreHorizontal className="size-4" />}
          onOpenChange={lazy ? setMenuOpen : undefined}
          items={[
            ...placing,
            ...(!inSheet || row.kind === 'table' ? [{ label: 'Duplicate', onSelect: () => onDuplicate(row.id) }] : []),
            ...extra,
          ]}
        />
      )}
    </span>
  );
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
      onUpdateRow(row.id, { columns }, tableField.current);
    };
    const updateColName = (colIdx: number, header: string) => {
      const columns = row.columns.map((c, ci) => (ci === colIdx ? { ...c, header } : c));
      onUpdateRow(row.id, { columns }, tableField.current);
    };
    const addRow = () => {
      onUpdateRow(row.id, { columns: row.columns.map((c) => ({
        ...c, cells: [...c.cells, ...Array<string>(rowCount + 1 - c.cells.length).fill('')],
      })) });
    };
    const tableColumns = result?.table?.columns;
    const exportCsv = () => {
      try {
        const csv = tableAsCsv(row, result);
        downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `slopculator-table-${fileDate(true)}.csv`);
        onToast('Exported table CSV');
      } catch {
        onToast('Could not download table CSV');
      }
    };
    const tableNotes = [
      ...(result?.table?.ev !== undefined ? [{ text: `E(X) = ${formatNumber(result.table.ev, display)}`, error: false }] : []),
      ...(tableColumns ?? []).flatMap((c) => [
        ...(c.probWarning ? [{ text: c.probWarning, error: false }] : []),
        ...(c.error ? [{ text: friendlyError(c.error), error: true }] : []),
      ]),
      ...(result?.error ? [{ text: friendlyError(result.error), error: true }] : []),
    ];
    const addCol = () => {
      onUpdateRow(row.id, { columns: [...row.columns, nextTableColumn(rows, row.columns, rowCount)] });
    };
    const slice = tableVisibleSlice(rowCount, tableScrollTop, tableViewportH, tableRowH, focusedTableRow);
    const focusTableCell = (colIdx: number, targetRow: number) => {
      if (targetRow < 0 || targetRow >= rowCount) return;
      const container = tableContainerRef.current;
      if (!container) return;
      const tryFocus = () => {
        const input = container.querySelector<HTMLInputElement>(`input[data-table-cell="${colIdx}:${targetRow}"]`);
        if (input) {
          input.focus();
          return true;
        }
        return false;
      };
      if (tryFocus()) return;
      const headerH = container.querySelector('thead')?.getBoundingClientRect().height ?? tableRowH;
      const targetTop = targetRow * tableRowH;
      const visibleH = Math.max(tableRowH, container.clientHeight - headerH);
      let nextScroll = container.scrollTop;
      if (targetTop < nextScroll) nextScroll = targetTop;
      else if (targetTop + tableRowH > nextScroll + visibleH) nextScroll = Math.max(0, targetTop + tableRowH - visibleH);
      container.scrollTop = nextScroll;
      tableScroll.set(row.id, { top: nextScroll, left: container.scrollLeft });
      flushSync(() => {
        setFocusedTableRow(targetRow);
        setTableScrollTop(nextScroll);
      });
      tryFocus();
    };
    const renderTableRow = (ri: number, rowKey: string | number) => (
      <tr key={rowKey} data-row-idx={ri}>
        {row.columns.map((col, ci) => {
          // A column headed by a formula shows what the engine worked out, which is what the graph plots.
          const worked = tableColumns?.[ci]?.computed ? tableColumns[ci].values[ri] : undefined;
          return (
            <td key={ci} data-print-cell={tableColumns?.[ci]?.computed ? undefined : col.cells[ri] ?? ''} className="border-b border-r border-[var(--border)] p-0">
              {tableColumns?.[ci]?.computed ? (
                <output aria-live="off" className="block px-2 py-1.5 text-[var(--muted-foreground)]" aria-label={`${col.header} row ${ri + 1}`}>
                  {worked == null ? '\u00a0' : formatNumber(worked, display)}
                </output>
              ) : (
                <input
                  data-table-cell={`${ci}:${ri}`}
                  className="w-full bg-transparent px-2 py-1.5 text-[var(--foreground)] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ring)]"
                  value={col.cells[ri] ?? ''}
                  maxLength={MAX_EXPR_LENGTH}
                  onPaste={(e) => {
                    const source = e.clipboardData.getData('text/plain');
                    if (!/[\t\r\n]/.test(source)) return;
                    e.preventDefault();
                    const edit = pasteCells(source, rows, row.columns, ci, ri);
                    if ('message' in edit) return onToast(edit.message);
                    onUpdateRow(row.id, edit);
                  }}
                  aria-label={`${col.header} row ${ri + 1}`}
                  onFocus={() => {
                    startTableField();
                    if (slice.virtualized && focusedTableRow !== ri) setFocusedTableRow(ri);
                  }}
                  onBlur={(e) => {
                    if (focusedTableRow !== null && !e.currentTarget.closest('tbody')?.contains(e.relatedTarget as Node | null)) {
                      setFocusedTableRow(null);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown' || (e.key === 'Enter' && !e.shiftKey)) {
                      if (ri + 1 < rowCount) {
                        e.preventDefault();
                        focusTableCell(ci, ri + 1);
                      }
                    } else if (e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey)) {
                      if (ri > 0) {
                        e.preventDefault();
                        focusTableCell(ci, ri - 1);
                      }
                    } else if (e.key === 'Tab' && slice.virtualized) {
                      const editableCols = row.columns
                        .map((_, idx) => idx)
                        .filter((idx) => !tableColumns?.[idx]?.computed);
                      const pos = editableCols.indexOf(ci);
                      if (pos < 0) return;
                      const nextPos = e.shiftKey ? pos - 1 : pos + 1;
                      if (nextPos >= 0 && nextPos < editableCols.length) return;
                      const targetRow = e.shiftKey ? ri - 1 : ri + 1;
                      if (targetRow < 0 || targetRow >= rowCount) return;
                      const targetCol = e.shiftKey ? editableCols[editableCols.length - 1] : editableCols[0];
                      const targetInput = tableContainerRef.current?.querySelector<HTMLInputElement>(
                        `input[data-table-cell="${targetCol}:${targetRow}"]`,
                      );
                      if (!targetInput) {
                        e.preventDefault();
                        focusTableCell(targetCol, targetRow);
                      }
                    }
                  }}
                  onChange={(e) => updateCell(ci, ri, e.target.value)}
                />
              )}
            </td>
          );
        })}
      </tr>
    );

    return (
      <article
        ref={revealRef}
        data-row-id={row.id}
        data-kind="table"
        data-span=""
        className={cn(
          'glass scroll-my-2 p-3',
          inSheet ? 'ph-block' : 'rounded-[var(--glass-radius)]',
        )}
        onMouseEnter={() => onHover(row.id)}
        onMouseLeave={() => onHover(null)}
      >
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          {result?.graph.length
            ? <PlotDot color={color} hidden={Boolean(row.hidden)} onToggle={() => onUpdateRow(row.id, { hidden: row.hidden ? undefined : true })} />
            : <span className="size-2 rounded-full" style={{ background: color }} />}
          <span className="flex-1 text-[12.5px] font-semibold">Data Table</span>
          <Button className="print-controls" size="sm" disabled={!tableFits(row.columns.length, rowCount + 1)} onClick={addRow}>+ Row</Button>
          <Button className="print-controls" size="sm" disabled={!tableFits(row.columns.length + 1, rowCount)} onClick={addCol}>+ Col</Button>
          {rowMenu([
            'separator',
            ...TABLE_FITS.map(({ label, id }) => ({ label, onSelect: () => onFit(row.id, id) })),
            ...(inSheet ? [
              'separator' as const,
              { label: 'Export table as CSV', onSelect: exportCsv },
              { label: 'Delete table', onSelect: () => onDelete(row.id), destructive: true },
            ] : []),
          ])}
          {!inSheet && (
            <>
              <Button className="print-controls" size="icon-sm" aria-label="Export table as CSV" title="Export table as CSV" onClick={exportCsv}>
                <Download className="size-3.5" />
              </Button>
              <Button className="print-controls" variant="destructive" size="icon-sm" aria-label="Delete table" onClick={() => onDelete(row.id)}>
                <Trash2 className="size-3.5" />
              </Button>
            </>
          )}
        </div>
        <div
          ref={tableViewport}
          role="region"
          aria-label="Data table cells"
          tabIndex={0}
          className="table-cells scroll-area max-h-[min(22rem,48dvh)] overflow-auto overscroll-contain scroll-pt-8 focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[var(--ring)]"
          onScroll={(e) => {
            const el = e.currentTarget;
            const top = el.scrollTop;
            tableScroll.set(row.id, { top, left: el.scrollLeft });
            if (rowCount > TABLE_VIRTUAL_THRESHOLD) {
              const curFirst = Math.floor(tableScrollTop / tableRowH);
              const nextFirst = Math.floor(top / tableRowH);
              if (nextFirst !== curFirst) setTableScrollTop(top);
            }
          }}
        >
          <table className="w-full border-separate border-spacing-0 border-l border-[var(--border)] font-mono text-[12.5px]">
            <thead className="sticky top-0 z-10">
              <tr>
                {row.columns.map((col, ci) => (
                  <th key={ci} scope="col" data-print-cell={col.header} className="min-w-32 border-y border-r border-[var(--border)] p-0">
                    <input
                      className="w-full bg-transparent px-2 py-1.5 font-semibold text-[var(--foreground)] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ring)]"
                      value={col.header}
                      maxLength={MAX_EXPR_LENGTH}
                      aria-label={`Column ${ci + 1} name`}
                      title={col.header || undefined}
                      onFocus={startTableField}
                      onChange={(e) => updateColName(ci, e.target.value)}
                    />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(() => {
                let poolSlot = 0;
                return slice.segments.flatMap((seg) => {
                  if (seg.kind === 'spacer') {
                    return (
                      <tr key={`sp-${seg.key}`} aria-hidden="true">
                        <td
                          colSpan={row.columns.length}
                          style={{ height: seg.height, padding: 0, border: 0, lineHeight: 0, fontSize: 0 }}
                        />
                      </tr>
                    );
                  }
                  const out = [];
                  for (let ri = seg.start; ri < seg.end; ri++) {
                    // Reuse fixed slot keys for non-focused virtualized rows so scrolling causes zero DOM mount/unmount churn.
                    const key = !slice.virtualized
                      ? ri
                      : ri === focusedTableRow
                        ? `focused-${ri}`
                        : `slot-${poolSlot++}`;
                    out.push(renderTableRow(ri, key));
                  }
                  return out;
                });
              })()}
            </tbody>
            {tableColumns?.some((c) => c.sum !== undefined) && (
              <tfoot>
                <tr>
                  {row.columns.map((_, ci) => {
                    const sum = tableColumns[ci]?.sum;
                    return (
                      <td key={ci} className="border-b border-r border-[var(--border)] bg-[var(--well)] px-2 py-1 text-[var(--muted-foreground)]">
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
            {tableNotes.map((note, index) => (
              <span key={`${index}:${note.text}`} className={cn('[overflow-wrap:anywhere]', note.error ? 'text-[var(--destructive)]' : 'text-[var(--muted-foreground)]')}>{note.text}</span>
            ))}
          </div>
        )}
      </article>
    );
  }

  if (result?.heading !== undefined) {
    return (
      <article
        ref={revealRef}
        data-row-id={row.id}
        className="group flex w-full items-center justify-between gap-1 px-1 pt-2.5 pb-0.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--muted-foreground)]"
      >
        <button type="button" onClick={() => onEdit(row.id)} className="min-w-0 cursor-pointer text-left uppercase tracking-[inherit] [overflow-wrap:anywhere]">
          {result.heading}
        </button>
        <div className="print-controls flex shrink-0 items-center gap-0.5">
          {rowMenu(inSheet ? [{ label: 'Duplicate', onSelect: () => onDuplicate(row.id) }, { label: 'Delete', destructive: true, onSelect: () => onDelete(row.id) }] : [])}
          {!inSheet && (
            <button
              type="button"
              aria-label="Delete heading"
              onClick={() => onDelete(row.id)}
              className="pointer-events-none shrink-0 rounded-md p-1 text-[var(--muted-foreground)] opacity-0 hover:bg-[var(--muted)] hover:text-[var(--destructive)] group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 cursor-pointer"
            >
              <Trash2 className="size-3.5" />
            </button>
          )}
        </div>
      </article>
    );
  }

  const sliderRange = sliderInfo
    ? lockedRangeRef.current ?? wholeAwareRange(sliderInfo.value, row.slider)
    : null;

  const commitBound = (bound: keyof SliderRange, raw: string) => {
    setBoundEdit(null);
    if (!sliderRange) return;
    const value = Number(raw);
    const valid = raw.trim() !== '' && Number.isFinite(value) && (bound === 'min' ? value < sliderRange.max
      : bound === 'max' ? value > sliderRange.min : value > 0);
    if (!valid || value === sliderRange[bound]) return;
    unlockRange();
    onUpdateRow(row.id, { slider: { ...sliderRange, [bound]: value } });
  };

  const isPlotted = Boolean(result?.graph.length);
  const toggleSteps = () => onUpdateRow(row.id, { open: row.open ? undefined : true });
  /** A tap on the line: a wide window opens it in the composer, a phone picks it and shows its bar. */
  const open = () => {
    if (inSheet && onSelect) onSelect(selected ? null : row.id);
    else onEdit(row.id);
  };

  /** Everything a line can do, for a right click on it or a held finger. */
  const everything: MenuEntry[] = [
    { label: 'Edit', onSelect: () => onEdit(row.id) },
    ...(canCopy ? [{ label: copyLabel, onSelect: () => { void copyAnswer(); } }] : []),
    { label: 'Duplicate', onSelect: () => onDuplicate(row.id) },
    ...(showStepsBtn ? [{ label: row.open ? 'Hide steps' : 'Show steps', onSelect: toggleSteps }] : []),
    ...(isPlotted ? [{ label: row.hidden ? 'Show curve' : 'Hide curve', onSelect: () => onUpdateRow(row.id, { hidden: row.hidden ? undefined : true }) }] : []),
    'separator',
    ...placing,
    'separator',
    { label: 'Delete', destructive: true, onSelect: () => onDelete(row.id) },
  ];

  const showInlineAnswer = answerText !== null && !stackAnswer && !hideInlineAnswer && !(inSheet && sliderInfo);

  return (
    <ContextMenu items={everything} mayOpen={numberDrag.menuMayOpen}>
      <article
        ref={revealRef}
        data-row-id={row.id}
        data-kind={sliderInfo ? 'slider' : isPlotted ? 'curve' : 'line'}
        data-editing={isEditing ? '' : undefined}
        data-selected={selected || isEditing ? '' : undefined}
        data-error={result?.error && !inSheet ? '' : undefined}
        data-span={renderFigure || unfolded || stackAnswer ? '' : undefined}
        style={indent ? { '--row-indent': `${indent}px` } as React.CSSProperties : undefined}
        onMouseEnter={() => { if (!inSheet) setBarActive(true); onHover(row.id); }}
        onMouseLeave={() => { if (!inSheet) setBarActive(false); onHover(null); }}
        onFocusCapture={() => { if (!inSheet) setBarActive(true); }}
        onBlurCapture={(e) => { if (!inSheet && !e.currentTarget.contains(e.relatedTarget as Node | null)) setBarActive(false); }}
        className={cn(
          'glass row-card group relative scroll-my-2',
          inSheet ? 'ph-block' : 'rounded-[var(--glass-radius)]',
        )}
      >
        {numberDrag.picked?.keys && numberDrag.picked.text !== null && createPortal(
          `${numberDrag.picked.text}${answerText !== null && !sliderInfo ? `, answer ${answerText}` : ''}`,
          document.getElementById(PICKED_NUMBER_ID)!,
        )}
        <div
          role="button"
          tabIndex={0}
          aria-description={hasNumbers ? 'Left and Right pick a number, Up and Down change it' : undefined}
          data-picked-number={numberDrag.picked ? '' : undefined}
          data-has-numbers={hasNumbers ? '' : undefined}
          data-has-answer={showInlineAnswer ? '' : undefined}
          {...numberDrag.bind}
          onClick={() => { if (!numberDrag.wasDrag()) open(); }}
          onKeyDown={(e) => {
            numberDrag.bind.onKeyDown(e);
            if (!e.defaultPrevented && e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(); }
          }}
          className="row-main flex items-center justify-between gap-3 rounded-[17px] px-3.5 py-2.5 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ring)] cursor-pointer"
        >
          <div className="row-left flex min-w-0 flex-1 items-center gap-2.5">
            {inSheet ? (
              // The phone app marks a curve with a bar of its colour down the line's left edge.
              isPlotted && <span className="ph-bar" style={{ background: row.hidden ? undefined : color }} />
            ) : isPlotted ? (
              <PlotDot color={color} hidden={Boolean(row.hidden)} onToggle={() => onUpdateRow(row.id, { hidden: row.hidden ? undefined : true })} />
            ) : (
              // A line that is neither plotted nor a slider has nothing to show here; the gap keeps the lines in one column.
              <span className="size-2 shrink-0 rounded-full" style={{ background: sliderInfo ? color : undefined }} />
            )}
            {result?.lineName && (
              <span className="shrink-0 rounded bg-[var(--well)] px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--muted-foreground)]">
                {result.lineName}
              </span>
            )}
            <div className="flex min-w-0 flex-col gap-1">
              <MathView src={row.text} names={names} numbers={numbersDrag} picked={numberDrag.picked?.at} />
              {deps.length > 0 && !inSheet && (
                <div className="flex flex-wrap gap-1" aria-label="Reads variables">
                  {deps.map((d) => (
                    <span
                      key={d}
                      title={d}
                      className="max-w-full truncate rounded-full bg-[var(--well)] px-2 py-0.5 font-mono text-[10px] text-[var(--muted-foreground)]"
                    >
                      ← {d}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="row-right flex shrink-0 items-center gap-2">
            {/* A slider's line already says its value, so on a phone its answer isn't said twice. */}
            {delta && answerText !== null && !stackAnswer && !hideInlineAnswer && <span className="row-delta" aria-hidden="true">{delta}</span>}
            {answerText !== null && !stackAnswer && !hideInlineAnswer && !(inSheet && sliderInfo) && inSheet && (
              <span className="ph-eq" aria-hidden="true">=</span>
            )}
            {answerText !== null && !stackAnswer && !hideInlineAnswer && !(inSheet && sliderInfo) && (
              <span
                title={answerText}
                className="row-answer max-w-[165px] truncate font-mono text-[15px] font-semibold tracking-[-0.02em] tabular-nums text-[var(--foreground)] pointer-coarse:text-[17px]"
              >
                {answerText}
              </span>
            )}
            {/* A curve on the graph says so with its dot; only one taken off the graph needs the word. */}
            {!hasAnswer && isPlotted && !result?.error && row.hidden && (
              <span className="rounded-md border border-[var(--border)] bg-[var(--well)] px-2 py-0.5 text-[11.5px] font-medium text-[var(--muted-foreground)]">
                Hidden
              </span>
            )}
            {showFigureToggle && (
              <div
                role="group"
                aria-label="Show figure or numbers"
                onClick={(e) => e.stopPropagation()}
                className="inline-flex items-center rounded-md border border-[var(--border)] bg-[var(--well)] p-0.5"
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
                        'inline-flex h-5 min-w-5 items-center justify-center rounded px-1 text-[11px] font-semibold transition-colors cursor-pointer pointer-coarse:h-8 pointer-coarse:min-w-8 pointer-coarse:text-[13px]',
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
          </div>
        </div>

        {/*
          What can be done to the line. A wide window shows it on the card's top edge while the pointer is over the card,
          so the answer keeps the card's right edge. A phone has no pointer to hover with: the line being edited shows
          them as words under it.
        */}
        {!inSheet && (
          <div
            onClick={(e) => e.stopPropagation()}
            data-editing={isEditing ? '' : undefined}
            className={cn(
              // It rides the top edge, clear of the answer under it. Glass only attaches while visible to avoid idle surfaces.
              'row-actions absolute -top-[19px] right-2 z-10 flex items-center gap-0.5 rounded-full p-0.5 [&_button]:rounded-full pointer-events-none opacity-0 transition-opacity duration-100 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100',
              showBar && 'glass',
              isEditing && 'pointer-events-auto opacity-100',
            )}
          >
            {showStepsBtn && (
              <button
                type="button"
                title={row.open ? 'Hide steps' : 'Show steps'}
                aria-label="Toggle steps"
                aria-pressed={Boolean(row.open)}
                onClick={toggleSteps}
                className={cn(
                  'inline-flex size-6.5 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] cursor-pointer',
                  row.open && 'bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] text-[var(--accent-ink)]',
                )}
              >
                <ListTree className="size-3.5" />
              </button>
            )}
            {canCopy && (
              <button
                type="button"
                title={copyLabel}
                aria-label={copyLabel}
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
            {rowMenu([], true)}
          </div>
        )}
        {inSheet && selected && !isEditing && (
          <div className="glass ph-actions" role="toolbar" aria-label="Line actions" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="ph-act ph-act-main" onClick={() => onEdit(row.id)}>Edit</button>
            {canCopy && (
              <button type="button" className="ph-act" aria-label={copied ? 'Copied' : copyLabel} onClick={() => { void copyAnswer(); }} onBlur={() => setCopiedText(null)}>
                {copied ? 'Copied' : 'Copy'}
              </button>
            )}
            <button type="button" className="ph-act" onClick={() => onDuplicate(row.id)}>Duplicate</button>
            {showStepsBtn && (
              <button type="button" className="ph-act" aria-pressed={Boolean(row.open)} onClick={toggleSteps}>Steps</button>
            )}
            {isPlotted && (
              <button type="button" className="ph-act" onClick={() => onUpdateRow(row.id, { hidden: row.hidden ? undefined : true })}>
                {row.hidden ? 'Show' : 'Hide'}
              </button>
            )}
            {rowMenu()}
            <button type="button" className="ph-act ph-act-del" onClick={() => onDelete(row.id)}>Delete</button>
          </div>
        )}

        {answerText !== null && stackAnswer && (
          <div
            onClick={() => onEdit(row.id)}
            className="row-strip cursor-pointer border-t border-[var(--border)] bg-[color-mix(in_srgb,var(--well)_65%,transparent)] px-3.5 py-2 font-mono text-[12.5px] leading-relaxed font-semibold tabular-nums text-[var(--foreground)] [overflow-wrap:anywhere] whitespace-pre-wrap last:rounded-b-[calc(var(--glass-radius)-1px)]"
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
            data={figData}
            onApplyEdits={onApplyFigureEdits}
          />
        )}

        {/* Inline Base UI Slider for variable rows */}
        {sliderInfo && sliderRange && (
          <div
            className="row-slider flex items-center gap-2 border-t border-[var(--border)] px-3.5 py-2"
          >
            <Button
              size="icon-sm"
              className="row-s-play"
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
                className="row-s-speed rounded-md border border-[var(--border)] bg-[var(--well)] px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--foreground)] cursor-pointer"
              >
                {playSpeed}×
              </button>
            )}
            <button
              type="button"
              onClick={(e) => {
                boundsOpener.current = e.currentTarget;
                setEditingBounds(editingBounds ? null : 'min');
              }}
              aria-label={`${formatSliderNum(sliderRange.min)}, edit slider minimum`}
              aria-expanded={Boolean(editingBounds)}
              aria-controls={editingBounds ? boundsId : undefined}
              title="Edit slider minimum"
              className="row-s-end min-w-[30px] rounded px-1 py-0.5 text-center font-mono text-[11px] text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] cursor-pointer"
            >
              {formatSliderNum(sliderRange.min)}
            </button>
            <div
              className="row-s-track min-w-0 flex-1"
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
              onClick={(e) => {
                boundsOpener.current = e.currentTarget;
                setEditingBounds(editingBounds ? null : 'max');
              }}
              aria-label={`${formatSliderNum(sliderRange.max)}, edit slider maximum`}
              aria-expanded={Boolean(editingBounds)}
              aria-controls={editingBounds ? boundsId : undefined}
              title="Edit slider maximum"
              className="row-s-end min-w-[30px] rounded px-1 py-0.5 text-center font-mono text-[11px] text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] cursor-pointer"
            >
              {formatSliderNum(sliderRange.max)}
            </button>
          </div>
        )}

        {sliderInfo && sliderRange && editingBounds && (
          <div id={boundsId} data-slider-bounds onKeyDown={(e) => {
            if (e.key !== 'Escape' && e.key !== 'Enter') return;
            e.preventDefault();
            if (e.key === 'Escape') {
              cancelBoundRef.current = true;
              setBoundEdit(null);
            }
            // Focusing the opener commits any edited field through its blur handler (unless Escape cancelled it).
            boundsOpener.current?.focus();
            setEditingBounds(null);
          }} className="print-controls flex flex-wrap gap-3 border-t border-[var(--border)] px-3.5 py-2 text-[11.5px] text-[var(--muted-foreground)]">
            {(['min', 'max', 'step'] as const).map((bound) => (
              <label key={bound} className="flex items-center gap-1.5">
                <span>{bound === 'min' ? 'Min' : bound === 'max' ? 'Max' : 'Step'}</span>
                <input
                  type="number"
                  step="any"
                  autoFocus={editingBounds === bound}
                  value={boundEdit?.bound === bound ? boundEdit.value : String(sliderRange[bound])}
                  className="w-16 rounded-md border border-[var(--border)] bg-[var(--input)] px-2 py-0.5 font-mono text-[12px] text-[var(--foreground)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                  onChange={(e) => { cancelBoundRef.current = false; setBoundEdit({ bound, value: e.currentTarget.value }); }}
                  onBlur={(e) => {
                    if (cancelBoundRef.current) { cancelBoundRef.current = false; setBoundEdit(null); return; }
                    if (boundEdit?.bound === bound) commitBound(bound, e.currentTarget.value);
                  }}
                />
              </label>
            ))}
          </div>
        )}

        {result?.value !== undefined && isDist(result.value) && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] px-3.5 py-2 text-[12px] text-[var(--muted-foreground)]">
            <label className="print-controls inline-flex items-center gap-1.5 cursor-pointer">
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
                  aria-invalid={Boolean(result.distError)}
                  aria-describedby={result.distError ? distErrorId : undefined}
                  onChange={(e) => onUpdateRow(row.id, { dist: { ...row.dist!, min: e.target.value } })}
                />
                <span>≤ X ≤</span>
                <input
                  className="w-14 rounded-md border border-[var(--border)] bg-[var(--input)] px-1.5 py-0.5 text-center text-[12px] text-[var(--foreground)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                  placeholder="∞"
                  value={row.dist.max}
                  aria-label="Upper bound"
                  aria-invalid={Boolean(result.distError)}
                  aria-describedby={result.distError ? distErrorId : undefined}
                  onChange={(e) => onUpdateRow(row.id, { dist: { ...row.dist!, max: e.target.value } })}
                />
              </div>
            )}
            <span id={distErrorId} role="status" className={result.distError ? 'basis-full text-[var(--destructive)]' : 'sr-only'}>{result.distError}</span>
          </div>
        )}

        {errorText && (
          <div className="row-card-end flex flex-wrap items-center justify-between gap-2 border-t border-[color-mix(in_srgb,var(--destructive)_25%,transparent)] bg-[color-mix(in_srgb,var(--destructive)_10%,transparent)] px-3.5 py-2 last:rounded-b-[calc(var(--glass-radius)-1px)]">
            <span className="min-w-0 text-[12px] text-[var(--destructive)] [overflow-wrap:anywhere]">{errorText}</span>
            {fixes.length > 0 && (
              <div className="flex max-w-full min-w-0 flex-wrap gap-1.5">
                {fixes.map((fix, fi) => (
                  <Button key={fi} size="sm" className="h-auto max-w-full whitespace-normal py-1 text-left [overflow-wrap:anywhere]" title={fix.title} onClick={() => onUpdateExpr(row.id, fix.text, fix.label)}>
                    {fix.label}
                  </Button>
                ))}
              </div>
            )}
          </div>
        )}

        {result?.notes && result.notes.length > 0 && (
          <div className="flex flex-wrap gap-1.5 border-t border-[var(--border)] px-3.5 py-1.5">
            {result.notes.map((n) => isSpatialNote(n) ? (
              <Button key={n} size="sm" onClick={() => onSpatial(row.id)}>
                <Box className="size-3.5" />
                {n}
              </Button>
            ) : (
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
            {!errorText && fixes.map((fix) => (
              <Button key={fix.text} size="sm" className="h-auto max-w-full whitespace-normal py-1 text-left [overflow-wrap:anywhere]" title={fix.title} onClick={() => onUpdateExpr(row.id, fix.text, fix.label)}>
                {fix.label}
              </Button>
            ))}
          </div>
        )}

        {unfolded && unfolded.steps.length > 0 && (
          <div className="row-card-end border-t border-[var(--border)] bg-[color-mix(in_srgb,var(--well)_65%,transparent)] px-3.5 py-2.5 last:rounded-b-[calc(var(--glass-radius)-1px)]">
            <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--muted-foreground)]">
              Steps
            </div>
            <div className="flex flex-col gap-1">
              {unfolded.steps.map((s) => (
                <div key={s.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[13px]">
                  <MathView src={s.text} names={names} />
                  <span className="text-[var(--muted-foreground)]">=</span>
                  <span className="min-w-0 [overflow-wrap:anywhere] font-mono text-[12.5px] font-semibold text-[var(--accent-ink)]">
                    {stepAnswer(s, display)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </article>
    </ContextMenu>
  );
}, areRowCardPropsEqual);
