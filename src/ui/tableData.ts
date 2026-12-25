import { isGraphVar, namesIn } from '../engine/ast';
import { CONSTANTS } from '../engine/builtins';
import { MAX_EXPR_LENGTH, MAX_TABLE_CELLS, MAX_TABLE_COLS, MAX_TABLE_ROWS, type RowInput, type RowResult, type TableColumn } from '../engine/document';
import { canonicalName, isIdentifier } from '../engine/lexer';
import { parse } from '../engine/parser';
import { numberedColumnName, readableColumnName } from './tables';
import { freeSuffix } from './editors';
import { isReservedName, sheetProtectedNames } from './links';

export const TABLE_FILE_LIMIT = 5_000_000;
export const TABLE_FILE_TOO_LARGE = 'Choose a CSV or TSV file under 5 MB.';
export const TABLE_FITS = [
  { id: 'linear', label: 'Linear fit' },
  { id: 'quadratic', label: 'Quadratic fit' },
  { id: 'exponential', label: 'Exponential fit' },
] as const;
export type FitModel = (typeof TABLE_FITS)[number]['id'];
type Problem = { message: string };
export type TableEdit = { columns: TableColumn[] } | Problem;
const tooBig = { message: 'Tables hold up to 1,000 rows, 32 columns and 5,000 cells.' };
const empty = { message: 'Enter or select at least one value.' };
const malformed = { message: 'Check the quotes in the CSV file.' };

/** Intercept a spreadsheet in the empty composer, leaving multi-line math and decimal commas alone. */
export function spreadsheetPaste(source: string): boolean {
  if (source.includes('\t')) return true;
  const lines = source.trim().split(/\r\n?|\n/, MAX_TABLE_ROWS + 2);
  if (lines.length < 2) return false;
  const number = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
  return lines.every((line) => line.split(',', MAX_TABLE_COLS + 1).every((s) => number.test(s.trim())));
}

export function tableFits(width: number, height: number): boolean {
  return width <= MAX_TABLE_COLS && height <= MAX_TABLE_ROWS && width * height <= MAX_TABLE_CELLS;
}

/** Use the first record with a separator. A short first row can be a single cell of a wider TSV. */
function delimiter(text: string): string {
  let quoted = false, comma = false;
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    if (quoted) continue;
    if (ch === '\t') return '\t';
    if (ch === ',') comma = true;
    if (comma && ch === '\n') break;
  }
  return ',';
}

/** Read one bounded rectangle, preserving empty cells, quoted newlines and doubled quotes. */
function grid(source: string, skipLeadingLines = false): { cells: string[][]; width: number } | Problem {
  if (source.length > TABLE_FILE_LIMIT) return { message: TABLE_FILE_TOO_LARGE };
  if (source.includes(String.fromCharCode(0))) return { message: 'Choose a UTF-8 text file.' };
  const normalized = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  // Padding before a file header is harmless. In a cell paste the same lines occupy real rows.
  const text = skipLeadingLines ? normalized.replace(/^(?: *\n)+/, '') : normalized;
  const sep = delimiter(text);
  const cells: string[][] = [];
  let width = 0, row: string[] = [], value = '', quoted = false, closed = false;
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i];
    if (value.length > MAX_EXPR_LENGTH) return { message: 'One cell exceeds 20,000 characters.' };
    if (quoted) {
      if (ch === undefined) return malformed;
      if (ch !== '"') value += ch;
      else if (text[i + 1] === '"') { value += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (ch === sep || ch === '\n' || ch === undefined) {
      if (ch === undefined && !row.length && !value && !closed) break;
      row.push(value);
      if (row.length > MAX_TABLE_COLS) return tooBig;
      value = '';
      closed = false;
      if (ch !== sep) {
        width = Math.max(width, row.length);
        if (!tableFits(width, cells.length)) return tooBig; // One spare row for the header.
        cells.push(row);
        row = [];
      }
    } else if (closed) {
      if (ch !== ' ') return malformed;
    } else if (ch === '"' && !value) quoted = true;
    else value += ch;
  }
  if (!cells.some((r) => r.some((v) => v.trim()))) return empty;
  return { cells, width };
}

function available(base: string, used: Set<string>, start = 0): string {
  const name = !start && !used.has(base) && readableColumnName(base) && !isReservedName(base) && !isGraphVar(base)
    ? base : numberedColumnName(base, used, start || 1);
  used.add(name);
  return name;
}

/** Accept conventional column labels. A first line containing numbers or math stays data. */
function looksLikeHeader(row: readonly string[]): boolean {
  const first = row[0].trim();
  return row.some((cell) => cell.trim()) && row.every((cell, i) => {
    const name = cell.trim();
    if (!name) return true;
    if (Object.hasOwn(CONSTANTS, canonicalName(name))) return false;
    if (i > 0 && /^p\(x\)$/i.test(name)) return true;
    if (/^\p{L}[\p{L}\p{N} _.,%°/\-]*(?: \([^()]+\))?$/u.test(name)) return true;
    // A CSV exported from a computed column has a formula for its title. Its data is a snapshot.
    if (!i || !isIdentifier(first)) return false;
    try { return namesIn(parse(name)).includes(first); } catch { return false; }
  });
}

export function importTable(source: string, rows: readonly RowInput[], results?: readonly RowResult[]): TableEdit {
  const data = grid(source, true);
  if ('message' in data) return data;
  const { cells, width } = data;
  const headers = cells.length > 1 && looksLikeHeader(cells[0]) ? cells.shift()! : [];
  if (!tableFits(width, cells.length)) return tooBig;
  const used = sheetProtectedNames(rows, false, results);
  const pair = freeSuffix(used, ['x', 'y']);
  const columns = Array.from({ length: width }, (_, c) => {
    const label = headers[c]?.trim().replace(/[^\p{L}\p{N}_]+/gu, '_').replace(/_+$/, '');
    const base = label || (c === 0 ? 'x' : c === 1 ? 'y' : '');
    const header = base ? available(base, used, isGraphVar(base) ? pair : 0) : available('c', used, c + 1);
    return { header, cells: cells.map((row) => row[c] ?? '') };
  });
  return { columns };
}

/** Pasting at a cell never consumes a header or overwrites a formula hidden behind calculated values. */
export function pasteCells(source: string, rows: readonly RowInput[], before: readonly TableColumn[], col: number, row: number): TableEdit {
  const data = grid(source);
  if ('message' in data) return data;
  const { cells, width } = data;
  const w = Math.max(before.length, col + width);
  const h = Math.max(...before.map((c) => c.cells.length), row + cells.length);
  if (!tableFits(w, h)) return tooBig;
  if (before.slice(col, col + width).some((c, i) => col + i > 0 && c.header.trim() && !isIdentifier(c.header.trim()))) {
    return { message: 'Choose a range without formula columns.' };
  }
  const used = sheetProtectedNames(rows);
  for (const c of before) used.add(c.header.trim());
  const columns = Array.from({ length: w }, (_, i) => {
    const header = before[i]?.header ?? available('c', used, i + 1);
    const values = Array.from({ length: h }, (_, j) => {
      if (j >= row && j < row + cells.length && i >= col && i < col + width) return cells[j - row][i - col] ?? '';
      return before[i]?.cells[j] ?? '';
    });
    return { header, cells: values };
  });
  return { columns };
}

/** The inserted line is normal, editable calculator syntax. The engine still owns the calculation. */
export function tableFit(rows: readonly RowInput[], columns: readonly TableColumn[], model: FitModel, results?: readonly RowResult[]): { text: string } | Problem {
  const [x, y] = columns.map((c) => c.header.trim());
  if (!x || !y || !readableColumnName(x) || !readableColumnName(y) || canonicalName(x) === canonicalName(y)) return { message: 'Give the first two columns distinct names.' };
  const [xs, ys] = [columns[0].cells, columns[1].cells];
  let points = Math.max(xs.length, ys.length);
  while (points && !xs[points - 1]?.trim() && !ys[points - 1]?.trim()) points--;
  const min = model === 'quadratic' ? 3 : 2;
  if (points < min) return { message: 'Enter at least ' + min + ' pairs of values in the first two columns.' };
  for (let i = 0; i < points; i++) {
    if (!xs[i]?.trim() || !ys[i]?.trim()) return { message: 'Fill both cells in row ' + (i + 1) + ' before fitting.' };
  }
  const used = sheetProtectedNames(rows, false, results);
  for (const col of columns) used.add(col.header.trim());
  const a = available(model === 'linear' ? 'm' : 'a', used);
  const b = available('b', used);
  const rhs = model === 'linear' ? a + ' * ' + x + ' + ' + b
    : model === 'quadratic' ? a + ' * ' + x + '^2 + ' + b + ' * ' + x + ' + ' + available('c', used)
    : a + ' * ' + b + '^' + x;
  const text = y + ' ~ ' + rhs;
  return text.length <= MAX_EXPR_LENGTH ? { text } : { message: 'Shorten the first two column names.' };
}
