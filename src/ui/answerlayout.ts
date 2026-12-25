import { DIGITS, type Num } from '../engine/exact';
import { formatNumber, formatValue, type DisplayOpts, type Precise } from '../engine/format';
import type { UnitCircleFigure, Value } from '../engine/values';

export const UNIT_CIRCLE = { size: 120, center: 60, radius: 40, arcRadius: 12, axisFrom: 6, axisTo: 114, cosLabel: [114, 55], sinLabel: [64, 13] } as const;

export interface UnitCircleDrawing {
  tip: [number, number];
  /** The angle's arc from the positive x-axis, counter-clockwise; null at 0. */
  arc: { large: boolean; end: [number, number] } | null;
  label: string;
}

export function unitCircleDrawing({ cos, sin, angle }: UnitCircleFigure): UnitCircleDrawing {
  const { center, radius, arcRadius } = UNIT_CIRCLE;
  const turn = ((angle % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  return {
    tip: [center + radius * cos, center - radius * sin],
    arc: turn > 1e-9 ? { large: turn > Math.PI, end: [center + arcRadius * Math.cos(turn), center - arcRadius * Math.sin(turn)] } : null,
    label: `Unit circle with an arrow to the point (${cos.toFixed(2)}, ${sin.toFixed(2)})`,
  };
}

/** The most rows, and the most columns, a matrix answer shows. identity() stops at 20, so most matrices fit whole. */
export const MATRIX_SHOWN_MAX = 20;

/**
 * The cells a matrix answer shows, formatted by cell: all of them, or the top-left corner of a bigger matrix with … and
 * ⋮ where the rest would be, plus a line that says so. A 256 × 256 matrix (twenty lines of augment) used to draw all
 * 65,536 cells on every load, which froze the page for seconds. Copying the answer still copies every entry.
 */
export function matrixCells<T>(m: readonly (readonly T[])[], cell: (c: T, i: number, j: number) => string): { cells: string[][]; more: string | null } {
  const rows = m.length, cols = m[0]?.length ?? 0;
  const r = Math.min(rows, MATRIX_SHOWN_MAX), c = Math.min(cols, MATRIX_SHOWN_MAX);
  const cells = m.slice(0, r).map((row, i) => {
    const out = row.slice(0, c).map((x, j) => cell(x, i, j));
    if (c < cols) out.push('…');
    return out;
  });
  if (r < rows) cells.push(Array.from({ length: cells[0]?.length ?? 0 }, () => '⋮'));
  return { cells, more: r < rows || c < cols ? `${rows} × ${cols} matrix, showing the top-left ${r} × ${c}` : null };
}

const MATRIX_MIN_FONT = 12;

/** The font size that fits a matrix `need` wide into `room`, or null when it already fits or there's no room to measure. */
export function matrixFitFont(font: number, room: number, need: number): number | null {
  return room && need > room ? Math.max(MATRIX_MIN_FONT, Math.floor(font * (room / need) * 10) / 10) : null;
}

/** Null for an answer with no single line of text, like a matrix. */
export function isLongAnswer(text: string | null | undefined, o: DisplayOpts): boolean {
  return !!o.fullDigits && !!text && !text.includes('×') && text.replace(/[^0-9]/g, '').length > DIGITS.wholeOnScreen;
}

/** Bounds for inline/strip answer previews; Copy still exports the full exact value via valueExpression(). */
export const PREVIEW_LIST_MAX = 60;
export const PREVIEW_LIST_HEAD = 50;
export const PREVIEW_MATRIX_MAX = 8;
export const PREVIEW_MATRIX_CELLS = 64;
export const PREVIEW_MATRIX_HEAD = 6;

const formatCount = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

const isExactNum = (v: Precise): v is Num => 'k' in v;
const exactListPart = (ex: Precise | undefined, i: number): Precise | undefined =>
  ex && !isExactNum(ex) && ex.t === 'list' ? ex.items[i] : undefined;
const exactMatrixCell = (ex: Precise | undefined, i: number, j: number): Num | undefined =>
  ex && !isExactNum(ex) && ex.t === 'matrix' ? ex.m[i]?.[j] : undefined;

/** Whether a value exceeds inline display preview limits and should be truncated on screen. */
export function needsDisplayPreview(v: Value): boolean {
  if (typeof v !== 'object') return false;
  if (v.t === 'list') return v.items.length > PREVIEW_LIST_MAX || v.items.some(needsDisplayPreview);
  if (v.t === 'matrix') {
    const rows = v.m.length;
    const cols = v.m[0]?.length ?? 0;
    return rows > PREVIEW_MATRIX_MAX || cols > PREVIEW_MATRIX_MAX || rows * cols > PREVIEW_MATRIX_CELLS;
  }
  return false;
}

/**
 * Formats a value for on-screen display, bounding massive lists and matrices so rendering stays instant.
 * Values within bounds delegate directly to formatValue().
 */
export function formatDisplayPreview(v: Value, o: DisplayOpts, prob = false, ex?: Precise): string {
  if (typeof v === 'object') {
    if (v.t === 'list') {
      if (v.items.length > PREVIEW_LIST_MAX) {
        const head = v.items
          .slice(0, PREVIEW_LIST_HEAD)
          .map((it, i) => formatDisplayPreview(it, o, prob, exactListPart(ex, i)));
        return `{${head.join(', ')}, … (${formatCount(v.items.length)} items)}`;
      }
      if (v.items.some(needsDisplayPreview)) {
        return `{${v.items.map((it, i) => formatDisplayPreview(it, o, prob, exactListPart(ex, i))).join(', ')}}`;
      }
    } else if (v.t === 'matrix') {
      const rows = v.m.length;
      const cols = v.m[0]?.length ?? 0;
      if (rows > PREVIEW_MATRIX_MAX || cols > PREVIEW_MATRIX_MAX || rows * cols > PREVIEW_MATRIX_CELLS) {
        const r = Math.min(rows, PREVIEW_MATRIX_HEAD);
        const c = Math.min(cols, PREVIEW_MATRIX_HEAD);
        const rowTexts = v.m.slice(0, r).map((row, i) => {
          const cells = row.slice(0, c).map((x, j) => formatNumber(x, o, false, exactMatrixCell(ex, i, j)));
          if (c < cols) cells.push('…');
          return `[${cells.join(', ')}]`;
        });
        if (r < rows) rowTexts.push('…');
        return `[${rowTexts.join(', ')}] (${rows} × ${cols} matrix)`;
      }
    }
  }
  return formatValue(v, o, prob, ex);
}
