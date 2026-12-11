import { MAX_EXPR_LENGTH, type RowInput, type TableColumn } from '../engine/document';
import { isIdentifier, lexedText, tokenize } from '../engine/lexer';
import { definedNames, freeSuffix } from './editors';
import { isFitLine } from './ports';

function reserveTokens(used: Set<string>, source: string): void {
  try {
    for (const token of tokenize(source)) if (token.type === 'ident') used.add(token.value);
  } catch {
    // An unfinished expression has no bindings yet.
  }
}

function columnNames(rows: readonly RowInput[]): Set<string> {
  const used = definedNames(rows);
  // A regression defines parameters without an assignment line.
  for (const r of rows) if (r.kind === 'expr' && isFitLine(r.text)) reserveTokens(used, r.text);
  return used;
}

/** A column must still be one identifier when read back in a calculation. */
export function readableColumnName(name: string): boolean {
  if (!isIdentifier(name)) return false;
  try {
    const tokens = tokenize(name);
    return tokens.length === 2 && tokens[0].type === 'ident' && tokens[0].value === name;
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
  const n = freeSuffix(columnNames(rows), ['x', 'y']);
  return [
    { header: 'x' + n, cells: ['1', '2', '3', '4'] },
    { header: 'y' + n, cells: ['2.1', '3.9', '6.2', '8.1'] },
  ];
}

export function nextTableColumn(rows: readonly RowInput[], columns: readonly TableColumn[], height: number): TableColumn {
  const used = columnNames(rows);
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
  const used = columnNames(rows);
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
