import { isGraphVar, lettersOf } from '../engine/ast';
import { BUILTINS, CONSTANTS } from '../engine/builtins';
import { lineDefines, lineName, type RowInput, type RowResult } from '../engine/document';
import { canonicalName, tokenize } from '../engine/lexer';
import { anyCase } from '../engine/resolve';
import { linesLabel } from './document';
import { fitParams, isFitLine } from './ports';

/**
 * A link (#q=…) adds lines to whatever sheet is open, and those lines are someone else's text. Enough of them to share
 * a worked problem get in. Past these limits a link could freeze the tab: every line is evaluated, typeset and scanned
 * for hints, and the lines are saved, so the cost would come back on each load.
 */
export const LINK_LINES_MAX = 50;
export const LINK_LINE_LENGTH_MAX = 1000;
export const PUBLIC_APP_URL = 'https://slopculator.com/app';

const MAX_LINK_LENGTH = 1_000_000;

/** Expression links carry source lines. The receiver evaluates them with their current sheet's modes. */
export function expressionLink(rows: readonly RowInput[], base = PUBLIC_APP_URL): { url: string } | { message: string } {
  if (rows.some((row) => row.kind === 'table')) return { message: 'Expression links only include sheets without data tables' };
  const lines = rows.flatMap((row) => row.kind === 'expr' && row.text.trim() ? [row.text] : []);
  if (!lines.length) return { message: 'Nothing on the sheet to link' };
  const { dropped, clashes } = linkLines(lines);
  if (dropped) return { message: 'Use a sheet export for more than 50 expressions or lines over 1,000 characters' };
  if (clashes.length) return { message: `An expression link can't redefine ${orList([...new Set(clashes)])}` };
  try {
    const hash = lines.map((line) => `q=${encodeURIComponent(line)}`).join('&');
    return { url: `${base.split('#')[0]}#${hash}` };
  } catch {
    return { message: 'An expression contains invalid Unicode' };
  }
}

export function readLinkQueries(hash: string): { lines: string[]; malformed: number; oversized: boolean } | null {
  const query = hash.slice(1);
  // Recognize an oversized link without splitting or decoding its contents.
  if (query.length > MAX_LINK_LENGTH) {
    return /(?:^|&)(?:q|%71)(?:=|&|$)/.test(query) ? { lines: [], malformed: 0, oversized: true } : null;
  }
  const lines: string[] = [];
  let malformed = 0;
  for (const [, value = ''] of query.matchAll(/(?:^|&)(?:q|%71)(?:=([^&]*)|(?=&|$))/g)) {
    try {
      lines.push(decodeURIComponent(value.replace(/\+/g, ' ')));
    } catch {
      malformed++;
    }
  }
  return lines.length || malformed ? { lines, malformed, oversized: false } : null;
}

/** The names a sheet's lines and table columns define, and with line letters on, each line's letter. */
export function sheetNames(rows: readonly ({ kind: 'expr'; text: string } | { kind: 'table'; columns: readonly { header: string }[] })[], lineNames = false): Set<string> {
  const names = rows.flatMap((r) => (r.kind === 'table' ? r.columns.map((c) => c.header.trim()) : [lineDefines(r.text) ?? '']));
  // A definition of A takes the letter from line 1, so A + 1 on the sheet would read the link's A.
  if (lineNames) names.push(...rows.map((_, k) => lineName(k)));
  return new Set(names.filter(Boolean));
}

/**
 * A link, imported column or example must leave existing calculations intact. A regression
 * defines its parameters without an assignment, and those names can be part of a product.
 */
export function sheetProtectedNames(rows: readonly RowInput[], lineNames = false, results?: readonly RowResult[]): Set<string> {
  const taken = sheetNames(rows, lineNames);
  const byId = new Map(results?.map((r) => [r.id, r]));
  for (const row of rows) {
    const result = byId.get(row.id);
    if (result?.lineName) taken.add(result.lineName);
    if (result?.defines) taken.add(result.defines);
    if (row.kind !== 'expr' || !isFitLine(row.text)) continue;
    const value = result?.value;
    if (value && typeof value === 'object' && value.t === 'record') {
      for (const name of fitParams(value)) taken.add(name);
    } else {
      // An unfinished fit or an editor without results can still reserve the names it mentions.
      for (const token of tokenize(row.text)) if (token.type === 'ident') taken.add(token.value);
    }
  }
  const known = (p: string) => isGraphVar(p) || taken.has(p) || Object.hasOwn(CONSTANTS, p) || p === 'i';
  const scan = (src: string) => {
    try {
      for (const tok of tokenize(src)) {
        if (tok.type !== 'ident' || tok.value.length < 2 || taken.has(tok.value)) continue;
        if (lettersOf(tok.value, known)) taken.add(tok.value);
      }
    } catch { /* ignore unparseable rows */ }
  };
  for (const r of rows) {
    if (r.kind === 'expr') scan(r.text);
    else for (const c of r.columns) { scan(c.header); for (const cell of c.cells) scan(cell); }
  }
  return taken;
}

export function isReservedName(name: string): boolean {
  if (name === 'ans' || name === 'i') return true;
  if (Object.hasOwn(BUILTINS, name) || anyCase(name) !== undefined) return true;
  const lower = canonicalName(name.toLowerCase());
  return Object.hasOwn(CONSTANTS, name) || Object.hasOwn(CONSTANTS, lower);
}

/**
 * The lines a link may add, in order; how many of its non-blank lines were too long or too many; and the names of the
 * ones left out because they define a built-in (any case), constant, or a name the sheet already uses. Those would
 * quietly change answers already on the sheet: sqrt(t) = t*100 or SIN(t) = 0 changes calls, and ab = 99 shadows a·b.
 */
export function linkLines(asked: string[], taken: ReadonlySet<string> = new Set()): { lines: string[]; dropped: number; clashes: string[] } {
  const wanted = asked.filter((q) => q.trim());
  const fit = wanted.filter((q) => q.length <= LINK_LINE_LENGTH_MAX).slice(0, LINK_LINES_MAX);
  const clashes: string[] = [];
  const defined = new Set(taken);
  const lines = fit.filter((q) => {
    const name = lineDefines(q);
    if (name === null) return true;
    if (defined.has(name) || isReservedName(name)) {
      clashes.push(name);
      return false;
    }
    defined.add(name);
    return true;
  });
  return { lines, dropped: wanted.length - fit.length, clashes };
}

const orList = (names: string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`);

export function linkLinesLabel(added: number, dropped: number, clashes: readonly string[] = []): string {
  const out = dropped + clashes.length;
  const counts = added ? `Added ${linesLabel(added)} from the link${out ? ` and left out ${out}` : ''}` : `Left out ${linesLabel(out)} from the link`;
  return clashes.length ? `${counts}. A link can't redefine ${orList([...new Set(clashes)])}` : counts;
}
