import { isGraphVar, lettersOf, namesIn } from '../engine/ast';
import { BUILTINS, CONSTANTS } from '../engine/builtins';
import { lineDefines, lineName, parseLine, type RowInput, type RowResult } from '../engine/document';
import { canonicalName, tokenize } from '../engine/lexer';
import { isHeading } from '../engine/parser';
import { anyCase } from '../engine/resolve';
import { localNames } from './canvas';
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
  if (rows.some((row) => row.kind === 'table')) return { message: 'Links cannot include data tables. Use Export JSON instead.' };
  const lines = rows.flatMap((row) => row.kind === 'expr' && row.text.trim() ? [row.text] : []);
  if (!lines.length) return { message: 'Nothing on the sheet to link' };
  const { dropped, clashes } = linkLines(lines);
  if (dropped) return { message: 'Use a sheet export for more than 50 expressions or lines over 1,000 characters' };
  if (clashes.length) return { message: `A share link can hold one definition of each name. Remove the extra ${orList([...new Set(clashes)], 'and')}` };
  try {
    const hash = lines.map((line) => `q=${encodeURIComponent(line)}`).join('&');
    return { url: `${base.split('#')[0]}#${hash}` };
  } catch {
    return { message: 'A line has an invalid character. Check pasted text and try again.' };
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
  let usable = 0;
  let seen = 0;
  const maxSeen = LINK_LINES_MAX * 4;
  let start = 0;
  while (start <= query.length) {
    const amp = query.indexOf('&', start);
    const end = amp < 0 ? query.length : amp;
    const seg = query.slice(start, end);
    let value: string | null = null;
    if (seg === 'q' || seg === '%71') value = '';
    else if (seg.startsWith('q=')) value = seg.slice(2);
    else if (seg.startsWith('%71=')) value = seg.slice(4);
    if (value !== null) {
      // Stop decoding once the link already fills LINK_LINES_MAX usable lines (or hits a bounded cap of blank/bad params).
      if (usable >= LINK_LINES_MAX || seen >= maxSeen) break;
      seen++;
      try {
        const decoded = decodeURIComponent(value.includes('+') ? value.replace(/\+/g, ' ') : value);
        lines.push(decoded);
        if (decoded.trim() && decoded.length <= LINK_LINE_LENGTH_MAX) usable++;
      } catch {
        malformed++;
      }
    }
    if (amp < 0) break;
    start = amp + 1;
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
 * A built-in is protected once a line reads it: total = 5 would change total({1, 2}).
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
    for (const name of namesRead(src)) if (isReservedName(name)) taken.add(name);
  };
  for (const r of rows) {
    if (r.kind === 'expr') scan(r.text);
    else for (const c of r.columns) { scan(c.header); for (const cell of c.cells) scan(cell); }
  }
  return taken;
}

/**
 * The names a line reads, with the ones behind its signs: sqrt for √ and convert for 5 mi to km. A function's inputs are
 * its own, so f(total) = total + 1 doesn't read total.
 */
function namesRead(text: string): string[] {
  if (!text.trim() || isHeading(text)) return [];
  try {
    const line = parseLine(text), own = localNames(line);
    return namesIn(line).filter((name) => !own.has(name));
  } catch {
    try {
      return tokenize(text).flatMap((t) => (t.type === 'ident' ? [t.value] : []));
    } catch {
      return [];
    }
  }
}

const isConstantName = (name: string): boolean => Object.hasOwn(CONSTANTS, name) || Object.hasOwn(CONSTANTS, canonicalName(name.toLowerCase()));

export function isReservedName(name: string): boolean {
  return name === 'ans' || name === 'i' || Object.hasOwn(BUILTINS, name) || anyCase(name) !== undefined || isConstantName(name);
}

/** Whether a line gives a built-in function or constant a new meaning: sqrt(t) = t*100, PI = 4. A variable called total doesn't. */
function replacesBuiltin(text: string, name: string): boolean {
  if (isConstantName(name)) return true;
  const line = parseLine(text);
  return isReservedName(name) && line.k === 'rel' && line.items[0].k === 'call';
}

/**
 * The lines a link may add, in order; how many of its non-blank lines were too long or too many; and the names of the
 * ones left out because they would quietly change what a name means on the sheet: one it defines or reads (`taken`, from
 * sheetProtectedNames), so ab = 99 can't shadow a·b, nor total = 5 a total({1, 2}). A name the sheet has no use for is
 * free, built-in or not, or a sheet with total = subtotal + tax would lose that line in its own link. Only a new meaning
 * for a built-in itself, sqrt(t) = t*100 or PI = 4, also needs a sheet with no names in it.
 */
export function linkLines(asked: string[], taken: ReadonlySet<string> = new Set()): { lines: string[]; dropped: number; clashes: string[] } {
  const wanted = asked.filter((q) => q.trim());
  const fit = wanted.filter((q) => q.length <= LINK_LINE_LENGTH_MAX).slice(0, LINK_LINES_MAX);
  const clashes: string[] = [];
  const defined = new Set(taken);
  const lines = fit.filter((q) => {
    const name = lineDefines(q);
    if (name === null) return true;
    if (defined.has(name) || (taken.size > 0 && replacesBuiltin(q, name))) {
      clashes.push(name);
      return false;
    }
    defined.add(name);
    return true;
  });
  return { lines, dropped: wanted.length - fit.length, clashes };
}

const orList = (names: string[], word = 'or'): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} ${word} ${names.at(-1)}`);

export function linkLinesLabel(added: number, dropped: number, clashes: readonly string[] = []): string {
  const out = dropped + clashes.length;
  const counts = added ? `Added ${linesLabel(added)} from the link${out ? ` and left out ${out}` : ''}` : `Left out ${linesLabel(out)} from the link`;
  return clashes.length ? `${counts}. A link can't redefine ${orList([...new Set(clashes)])}` : counts;
}
