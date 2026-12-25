import { MAX_EXPR_LENGTH, type RowInput, type TableColumn } from '../engine/document';
import { canonicalName, isIdentifier, lexedText, tokenize } from '../engine/lexer';
import { freeSuffix } from './editors';
import { sheetProtectedNames } from './links';

function reserveTokens(used: Set<string>, source: string): void {
  try {
    for (const token of tokenize(source)) if (token.type === 'ident') used.add(token.value);
  } catch {
    // An unfinished expression has no bindings yet.
  }
}

/** A column must still be one identifier when read back in a calculation. */
export function readableColumnName(name: string): boolean {
  if (!isIdentifier(name)) return false;
  try {
    const tokens = tokenize(name);
    return tokens.length === 2 && tokens[0].type === 'ident' && tokens[0].value === canonicalName(name);
  } catch {
    return false;
  }
}

export function numberedColumnName(name: string, used: ReadonlySet<string>, start = 1): string {
  const stem = name.replace(/\d+$/, '').slice(0, MAX_EXPR_LENGTH - 6);
  // α1 means α times 1. A subscript keeps the suffix attached to the name.
  for (const base of [stem, stem + '_']) {
    const next = base + freeSuffix(used, [base], start);
    if (readableColumnName(next)) return next;
  }
  return 'c' + freeSuffix(used, ['c'], start);
}

/** A new pair is one data set. An existing definition of either coordinate reserves the pair. */
export function newTableColumns(rows: readonly RowInput[]): TableColumn[] {
  const n = freeSuffix(sheetProtectedNames(rows), ['x', 'y']);
  return [
    { header: 'x' + n, cells: ['1', '2', '3', '4'] },
    { header: 'y' + n, cells: ['2.1', '3.9', '6.2', '8.1'] },
  ];
}

export function nextTableColumn(rows: readonly RowInput[], columns: readonly TableColumn[], height: number): TableColumn {
  const used = sheetProtectedNames(rows);
  // A table editor may still have uncommitted column names.
  for (const column of columns) used.add(column.header.trim());
  return { header: 'c' + freeSuffix(used, ['c'], columns.length + 1), cells: Array<string>(height).fill('') };
}

/** The first column is the local argument in a computed header. Keep quoted text and longer names intact. */
function rebindFormula(header: string, before: string, after: string): string {
  if (before === after || !isIdentifier(before)) return header;
  try {
    const text = lexedText(header);
    const tokens = tokenize(text);
    let out = '', from = 0;
    for (let i = 0; i < tokens.length - 1; i++) {
      const token = tokens[i];
      if (token.type !== 'ident' || token.value !== before) continue;
      // x_{1} and x_1 have the same value but different widths. As in parseSpanned, the
      // next token bounds this one. Retain any spacing or math delimiters the lexer skipped.
      out += text.slice(from, token.pos) + after;
      from = tokens[i + 1].pos;
      while (from > token.pos && /[\s$]/.test(text[from - 1])) from--;
      if (from === tokens[i + 1].pos && ['ident', 'num'].includes(tokens[i + 1].type)) out += ' ';
    }
    return from ? out + text.slice(from) : header;
  } catch {
    return header; // Leave an unfinished formula editable.
  }
}

export function copyTableColumns(rows: readonly RowInput[], columns: readonly TableColumn[]): TableColumn[] {
  const used = sheetProtectedNames(rows);
  // Local names in "with", sum and other formulas would shadow the new input. Reserve
  // them before choosing any suffix, even when the editor has uncommitted headers.
  for (const column of columns) reserveTokens(used, column.header);
  const first = columns[0]?.header.trim();
  const pair = first?.match(/^x(_?)(\d*)$/);
  const bases = pair && columns[1]?.header.trim() === 'y' + first.slice(1) ? ['x' + pair[1], 'y' + pair[1]] : null;
  const paired = bases && freeSuffix(used, bases);
  const copy = columns.map((column, i) => {
    const name = column.header.trim();
    let header = column.header;
    if (bases && paired && i < 2) header = bases[i] + paired;
    else if (isIdentifier(name)) header = numberedColumnName(name, used);
    used.add(header);
    return { header, cells: [...column.cells] };
  });
  for (const c of copy.slice(1)) {
    if (!isIdentifier(c.header.trim())) c.header = rebindFormula(c.header, first, copy[0].header.trim());
  }
  return copy;
}

/** Small tables mount every row directly; larger tables virtualize their scroll body. */
export const TABLE_VIRTUAL_THRESHOLD = 60;
export const TABLE_VIRTUAL_OVERSCAN = 8;
export const TABLE_DEFAULT_ROW_HEIGHT = 32;

export type TableSliceSegment =
  | { kind: 'spacer'; key: string; height: number }
  | { kind: 'rows'; start: number; end: number };

export interface TableVisibleSlice {
  virtualized: boolean;
  start: number;
  end: number;
  segments: TableSliceSegment[];
}

/**
 * The row ranges and spacer heights for a virtualized data table body. Keeps `focusedRow` mounted at its exact
 * vertical slot even if scrolled out of view so keyboard editing never drops focus.
 */
export function tableVisibleSlice(
  rowCount: number,
  scrollTop: number,
  viewportHeight: number,
  rowHeight = TABLE_DEFAULT_ROW_HEIGHT,
  focusedRow: number | null = null,
  overscan = TABLE_VIRTUAL_OVERSCAN,
): TableVisibleSlice {
  if (rowCount <= TABLE_VIRTUAL_THRESHOLD) {
    return { virtualized: false, start: 0, end: rowCount, segments: [{ kind: 'rows', start: 0, end: rowCount }] };
  }
  const rh = Math.max(16, rowHeight);
  const vh = Math.max(rh, viewportHeight);
  const top = Math.max(0, scrollTop);
  const visibleStart = Math.floor(top / rh);
  const visibleCount = Math.max(1, Math.ceil(vh / rh));
  // Keep window size constant across scroll positions so pooled table rows stay in place without DOM churn.
  const windowSize = Math.min(rowCount, visibleCount + 2 * overscan);
  const start = Math.max(0, Math.min(rowCount - windowSize, visibleStart - overscan));
  const end = start + windowSize;
  const focused = focusedRow !== null && focusedRow >= 0 && focusedRow < rowCount ? focusedRow : null;

  const segments: TableSliceSegment[] = [];
  const pushSpacer = (key: string, rows: number) => {
    segments.push({ kind: 'spacer', key, height: Math.max(0, Math.round(rows * rh)) });
  };

  if (focused !== null && focused < start) {
    pushSpacer('top-a', focused);
    segments.push({ kind: 'rows', start: focused, end: focused + 1 });
    pushSpacer('top-b', start - focused - 1);
    segments.push({ kind: 'rows', start, end });
    pushSpacer('bot', rowCount - end);
  } else if (focused !== null && focused >= end) {
    pushSpacer('top', start);
    segments.push({ kind: 'rows', start, end });
    pushSpacer('bot-a', focused - end);
    segments.push({ kind: 'rows', start: focused, end: focused + 1 });
    pushSpacer('bot-b', rowCount - focused - 1);
  } else {
    pushSpacer('top', start);
    segments.push({ kind: 'rows', start, end });
    pushSpacer('bot', rowCount - end);
  }

  return { virtualized: true, start, end, segments };
}
