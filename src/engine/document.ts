import { errorSpan, lineWarnings, type LineWarning, type Span } from './diagnostics';
import { BudgetError, CalcError, EdgeError, FunctionCallError, MAX_EXPR_LENGTH, OrderError, OverflowError, charge, drawDeadline, errorText, isDrawing, quietBatchEpoch, quietSample, varErrorText, withLineBudget, withSheetBudget } from './errors';
import { isHeading, parse, parseSpanned, type Node, type RelOp, type Spanned } from './parser';
import { canonicalName, isIdentifier } from './lexer';
import { Env, RESERVED, SETTINGS, compile, percentOf, settingsKey, type Fn, type FuncDef, type Settings } from './evaluator';
import { callsValue } from './resolve';
import { BUILTINS, CONSTANTS, readsAsValue, soleUnknown } from './builtins';
import { normBetween, scaledDifference, binomRange, ridders } from './numeric';
import { type Value, type NormalDist, type BinomDist, isDist, num, tidy, weightedTotal } from './values';
import { PreciseState, sameShape, toValue, type Precise } from './precise';
import { children, isGraphVar, lettersOf, namesIn } from './ast';
import { Lru } from './memo';
import { Fingerprints, type Fingerprint } from './fingerprint';
import { unitPhrase } from './units';
import { percentRewrite, timesRewrite } from './rewrites';
import { isFitNode, planFit, type FitOutcome, type FitPlan } from './regress';

interface DistState {
  cdf: boolean;
  min: string;
  max: string;
}

export interface TableColumn {
  header: string;
  cells: string[];
}

export type RowInput =
  | { id: string; kind: 'expr'; text: string; hidden?: boolean; dist?: DistState; slider?: SliderRange }
  | { id: string; kind: 'table'; columns: TableColumn[]; hidden?: boolean };

export interface SliderRange {
  min: number;
  max: number;
  step: number;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * A document's settings read back from storage or a file, each missing or of the wrong type falling back to the default.
 * Sheets saved before a setting existed get its default too, so a document's readers use the plain field.
 */
export function cleanSettings(raw: unknown): Required<Settings> {
  const set = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const out = {} as Required<Settings>;
  for (const name of Object.keys(SETTINGS) as (keyof Settings)[]) {
    const v = Object.hasOwn(set, name) ? set[name] : undefined;
    out[name] = typeof v === 'boolean' ? v : SETTINGS[name].fallback;
  }
  return out;
}

export const MAX_SHEET_ROWS = 500;
export { MAX_EXPR_LENGTH };
export const MAX_TABLE_COLS = 32;
export const MAX_TABLE_ROWS = 1000;
export const MAX_TABLE_CELLS = 5000;

/**
 * A row read back from storage or a file, keeping only fields of the right type, or null when nothing usable is left.
 * Saved sheets can be hand-edited or come from another version, and one bad row must not stop a sheet from opening.
 * The id is '' when missing; the caller assigns a fresh one.
 */
export function cleanRow(raw: unknown): RowInput | null {
  if (!isRecord(raw)) return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.slice(0, 128) : '';
  const hidden = raw.hidden === true ? { hidden: true } : {};
  if (raw.kind === 'table') {
    if (!Array.isArray(raw.columns)) return null;
    const rawCols = [];
    for (const column of raw.columns) {
      if (isRecord(column)) rawCols.push(column);
      if (rawCols.length === MAX_TABLE_COLS) break;
    }
    const maxCellsPerCol = Math.min(MAX_TABLE_ROWS, Math.max(1, Math.floor(MAX_TABLE_CELLS / Math.max(1, rawCols.length))));
    const columns = rawCols.map((c) => ({
      header: typeof c.header === 'string' ? c.header.slice(0, MAX_EXPR_LENGTH) : '',
      cells: Array.isArray(c.cells)
        ? c.cells.slice(0, maxCellsPerCol).map((x) => (typeof x === 'string' ? x.slice(0, MAX_EXPR_LENGTH) : isFiniteNum(x) ? String(x) : ''))
        : [],
    }));
    return columns.length ? { id, kind: 'table', columns, ...hidden } : null;
  }
  if ((raw.kind !== undefined && raw.kind !== 'expr') || typeof raw.text !== 'string') return null;
  const row: Extract<RowInput, { kind: 'expr' }> = { id, kind: 'expr', text: raw.text.slice(0, MAX_EXPR_LENGTH), ...hidden };
  const d = raw.dist, s = raw.slider;
  if (isRecord(d) && typeof d.cdf === 'boolean') {
    row.dist = { cdf: d.cdf, min: typeof d.min === 'string' ? d.min.slice(0, 256) : '-inf', max: typeof d.max === 'string' ? d.max.slice(0, 256) : '' };
  }
  if (isRecord(s) && isFiniteNum(s.min) && isFiniteNum(s.max) && isFiniteNum(s.step) && s.min < s.max && s.step > 0 && Number.isFinite((s.max - s.min) / s.step)
    && s.min + s.step > s.min && s.max - s.step < s.max) {
    row.slider = { min: s.min, max: s.max, step: s.step };
  }
  return row;
}

type Ineq = '<' | '>' | '<=' | '>=';

/**
 * What a row draws. Call f and test synchronously, a whole drawing at a time: a drawing's samples share one line's
 * budget, and the end of the current task is what marks the drawing as over (see sampler).
 */
export type GraphItem =
  | { type: 'fx'; f: (x: number) => number; ineq?: Ineq }
  | { type: 'fy'; f: (y: number) => number; ineq?: Ineq }
  | { type: 'implicit'; f: (x: number, y: number) => number; ineq?: Ineq }
  | { type: 'region'; test: (x: number, y: number) => boolean }
  | { type: 'points'; pts: number[][]; connect?: boolean }
  | { type: 'polygon'; pts: number[][] }
  | { type: 'vector'; to: number[] }
  | { type: 'normal'; mu: number; sigma: number; shade?: [number, number] }
  | { type: 'binom'; n: number; p: number; shade?: [number, number] };

export type Point3 = readonly [number, number, number];

/** These plots have their own viewport. The plane's trace, bounds and hit tests only see GraphItem. */
export type SpatialItem =
  | { type: 'surface'; f: (x: number, y: number) => number }
  | { type: 'curve'; f: (t: number) => Point3 | null }
  | { type: 'point' | 'vector'; coords: Point3 };

function coords3(v: Value): Point3 | null {
  if (typeof v !== 'object' || (v.t !== 'point' && v.t !== 'vector') || v.c.length !== 3 || !v.c.every(Number.isFinite)) return null;
  return [v.c[0], v.c[1], v.c[2]];
}

interface TableResult {
  columns: { values: (number | null)[]; computed: boolean; error?: string; sum?: number; probWarning?: string }[];
  ev?: number;
}

export interface RowResult {
  id: string;
  value?: Value;
  /**
   * The exact value behind `value` when exact math covers the line: rationals, π multiples, or proven balls.
   * `value` is then its nearest double. Pass it to the format functions to show every proven digit. Holds bigints.
   */
  precise?: Precise;
  error?: string;
  errorPos?: number;
  errorSpan?: Span;
  warnings?: LineWarning[];
  notes: string[];
  /** The whole line as it may have been meant. The note that says why is the last one (src/engine/rewrites.ts). */
  rewrite?: string;
  prob: boolean;
  /** `percent`: the line is a typed percent, which the slider moves as typed (withPercentSliders in src/ui/slider.ts). */
  slider?: { name: string; value: number; percent?: true };
  defines?: string;
  graph: GraphItem[];
  spatial?: SpatialItem;
  distProb?: number;
  distError?: string;
  table?: TableResult;
  truth?: boolean;
  heading?: string;
  lineName?: string;
}

/**
 * Same graph item: the same function object (see graphCache), or the same data. A front end can keep what it drew
 * for an item that is the same.
 */
export function sameGraphItem(a: GraphItem, b: GraphItem): boolean {
  if (a === b) return true;
  if (a.type !== b.type) return false;
  switch (a.type) {
    case 'fx': case 'fy': case 'implicit': {
      const o = b as typeof a;
      return a.f === o.f && a.ineq === o.ineq;
    }
    case 'region': return a.test === (b as typeof a).test;
    case 'points': {
      const o = b as typeof a;
      return a.connect === o.connect && samePts(a.pts, o.pts);
    }
    case 'polygon': return samePts(a.pts, (b as typeof a).pts);
    case 'vector': return samePts([a.to], [(b as typeof a).to]);
    case 'normal': {
      const o = b as typeof a;
      return a.mu === o.mu && a.sigma === o.sigma && a.shade?.[0] === o.shade?.[0] && a.shade?.[1] === o.shade?.[1];
    }
    case 'binom': {
      const o = b as typeof a;
      return a.n === o.n && a.p === o.p && a.shade?.[0] === o.shade?.[0] && a.shade?.[1] === o.shade?.[1];
    }
  }
}

function samePts(a: number[][], b: number[][]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const p = a[i], q = b[i];
    if (p.length !== q.length) return false;
    for (let j = 0; j < p.length; j++) if (!Object.is(p[j], q[j])) return false;
  }
  return true;
}

/** Line letters: 0 → A, 25 → Z, 26 → AA, 27 → AB, … */
export function lineName(index: number): string {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function isLiteral(n: Node): number | null {
  if (n.k === 'num') return n.v;
  if (n.k === 'un' && n.a.k === 'num') return -n.a.v;
  return null;
}

function freeXY(n: Node, env: Env, bound: Set<string>): { x: boolean; y: boolean } {
  const out = { x: false, y: false };
  const seen = new Set<string>();
  const functions: FuncDef[] = [];
  const visit = (m: Node, b: Set<string>): void => {
    switch (m.k) {
      case 'id': {
        const name = m.name;
        if (b.has(name)) return;
        if (name === 'x') { out.x = true; return; }
        if (name === 'y') { out.y = true; return; }
        if (env.hasVar(name) || env.hasFunc(name) || name in CONSTANTS || readsAsValue(name)) return;
        // A word reads as letters multiplied (xy, 2tx) only when every letter is defined or is x or y. An unknown word
        // that happens to hold an x or a y (tax) is just unknown, not a graph of x.
        const letters = lettersOf(name, (ch) => isGraphVar(ch) || b.has(ch) || env.hasVar(ch) || ch in CONSTANTS);
        for (const ch of letters ?? []) {
          if (ch === 'x' && !b.has('x')) out.x = true;
          if (ch === 'y' && !b.has('y')) out.y = true;
        }
        return;
      }
      case 'call': {
        if (m.base) visit(m.base, b);
        const valueCall = callsValue(m.name, env, [...b]);
        // solve(3x = 12) solves for x, as solve(3x = 12, x) does, and solve(t^2 = 9) for t.
        const boundName = m.args.length >= 2 ? (m.args[1].k === 'id' ? m.args[1].name : null) : m.name === 'solve' && m.args[0] ? soleUnknown(m.args[0], (n) => b.has(n) || env.hasVar(n) || env.hasFunc(n)) : null;
        const lazyBinder = !!BUILTINS[m.name]?.binds && !env.hasFunc(m.name) && !valueCall && boundName !== null;
        if (lazyBinder) {
          const inner = new Set(b);
          inner.add(boundName);
          visit(m.args[0], inner);
          m.args.slice(2).forEach((a) => visit(a, b));
          if (BUILTINS[m.name].readsBound && m.args.length === 2) visit(m.args[1], b);
        } else m.args.forEach((a) => visit(a, b));
        const f = valueCall ? undefined : env.funcDef(m.name);
        if (f && !seen.has(m.name)) {
          seen.add(m.name);
          functions.push(f);
        }
        // A field after a dot (A.h) is no name of the sheet's.
        if (!f && !(m.name in BUILTINS) && !env.hasVar(m.name) && !(m.dot && m.args.length === 1)) visit({ k: 'id', name: m.name, pos: 0 }, b);
        return;
      }
      default: children(m).forEach((c) => visit(c, b));
    }
  };
  visit(n, bound);
  while (functions.length) {
    const f = functions.pop()!;
    visit(f.body, new Set(f.params));
  }
  return out;
}

const FLIP: Record<Ineq, Ineq> = { '<': '>', '>': '<', '<=': '>=', '>=': '<=' };

function numericFn1(f: Fn): (t: number) => number {
  if (f.num1) {
    const fast = f.num1;
    return (t) => {
      try {
        return fast(t);
      } catch {
        return NaN;
      }
    };
  }
  const s: Value[] = [0];
  const sample = sampler(numberSample, NaN);
  return (t) => {
    s[0] = t;
    return sample(f, s);
  };
}

function numericFn2(f: Fn): (x: number, y: number) => number {
  if (f.num2) {
    const fast = f.num2;
    return (x, y) => {
      try {
        return fast(x, y);
      } catch {
        return NaN;
      }
    };
  }
  const s: Value[] = [0, 0];
  const sample = sampler(numberSample, NaN);
  return (x, y) => {
    s[0] = x;
    s[1] = y;
    return sample(f, s);
  };
}

const numberSample = (v: Value): number => typeof v === 'number' ? v : NaN;

/**
 * Runs one sample of a graph function. A graph is drawn after evaluateDocument returns, where no line's budget is
 * open, and f(60) for f(n) = f(n−1) + f(n−1) would never finish. A draw samples synchronously, so its samples share
 * one line's budget, opened at the first sample and reset once the draw is over; past it the rest of the draw is a gap.
 */
function sampler<T>(read: (value: Value) => T, gap: T): (f: Fn, s: Value[]) => T {
  let until = 0;
  let spent = false;
  let spentEpoch = 0;
  return (f, s) => {
    const epoch = quietBatchEpoch();
    if (epoch > 0) {
      if (spentEpoch === epoch) return gap;
      try {
        return read(f(s));
      } catch (e) {
        if (e instanceof BudgetError) spentEpoch = epoch;
        return gap;
      }
    }
    const drawing = isDrawing();
    if (drawing) {
      if (!until) {
        until = drawDeadline();
        void Promise.resolve().then(() => {
          until = 0;
          spent = false;
        });
      }
      if (spent) return gap;
    }
    try {
      return read(quietSample(f, s, drawing ? until : undefined));
    } catch (e) {
      if (drawing && e instanceof BudgetError) spent = true;
      return gap;
    }
  };
}

interface Parsed {
  row: RowInput;
  index: number;
  ast?: Node;
  error?: CalcError;
  defVar?: { name: string; node: Node };
  defFunc?: { name: string; params: string[]; body: Node };
  surface?: Node;
  /** The line is a regression, y1 ~ m x1 + b. */
  fit?: FitPlan;
  fitPrint?: () => Fingerprint;
}

/**
 * Graph functions from earlier evaluations, by what they were built from. A keystroke on one line re-evaluates the
 * whole sheet, but a curve whose line and definitions didn't change keeps its old function object, so the graph can
 * tell it apart and skip re-sampling it. The old function still works: it was built from the same definitions.
 */
const graphCache = new Lru<string, { graph: GraphItem[]; notes: string[] }>(256);
const spatialCache = new Lru<string, { spatial: SpatialItem; notes: string[] }>(128);
const fitCache = new Lru<string, { outcome: FitOutcome; notes: string[] }>(64);

interface GraphCacheCtx {
  store: boolean;
  built: boolean;
}

function cachedGraph(tag: string, print: Fingerprint, env: Env, res: RowResult, build: () => void, ctx: GraphCacheCtx): void {
  if (print.reachesAns || print.reachesRandom) {
    ctx.built = true;
    return build();
  }
  const key = `${tag}${settingsKey(env.settings)}|${print.key}`;
  const hit = graphCache.get(key);
  if (hit) {
    res.graph.push(...hit.graph);
    for (const n of hit.notes) env.note(n);
    return;
  }
  ctx.built = true;
  const notes = env.notesDuring(build);
  if (ctx.store && res.graph.length) graphCache.set(key, { graph: res.graph.slice(), notes });
}

function cachedSpatial(tag: string, print: Fingerprint, env: Env, res: RowResult, build: () => SpatialItem, ctx: GraphCacheCtx): void {
  if (print.reachesAns || print.reachesRandom) {
    ctx.built = true;
    res.spatial = build();
    return;
  }
  const key = `${tag}${settingsKey(env.settings)}|${print.key}`;
  const hit = spatialCache.get(key);
  if (hit) {
    res.spatial = hit.spatial;
    for (const n of hit.notes) env.note(n);
    return;
  }
  ctx.built = true;
  let built: SpatialItem | undefined;
  const notes = env.notesDuring(() => { built = build(); });
  if (built) {
    res.spatial = built;
    if (ctx.store) spatialCache.set(key, { spatial: built, notes });
  }
}

function classifyDefinition(ast: Node): Pick<Parsed, 'defVar' | 'defFunc'> {
  if (ast.k !== 'rel' || ast.ops.length !== 1 || ast.ops[0] !== '=') return {};
  const [lhs, rhs] = ast.items;
  // xy = 1 is a curve: a name made only of x and y is those letters multiplied, never a variable.
  if (lhs.k === 'id' && !isGraphVar(lhs.name) && !lettersOf(lhs.name, isGraphVar)) {
    if (RESERVED.has(lhs.name)) throw new CalcError(`"${lhs.name}" is a built-in name and can't be redefined`);
    return { defVar: { name: lhs.name, node: rhs } };
  }
  if (lhs.k === 'call' && !lhs.base && lhs.args.length > 0 && lhs.args.every((a) => a.k === 'id')) {
    if (isGraphVar(lhs.name)) return {};
    if (lhs.name in CONSTANTS) throw new CalcError(`"${lhs.name}" is a constant, so it can't name a function. Try another name, like f`);
    const params = lhs.args.map((a) => (a as { name: string }).name);
    if (new Set(params).size !== params.length) throw new CalcError('Function inputs need different names');
    return { defFunc: { name: lhs.name, params, body: rhs } };
  }
  return {};
}

/** Resolve graph coordinates without evaluating any user expression or registering z as a variable.
 * A local x in sum(x, x, 1, 3) stays local. A product ax depends on x only when a is defined. */
function surfaceScope(rows: readonly Parsed[] = [], settings?: Settings): Env {
  const scope = new Env(settings ?? cleanSettings({}), { improve: () => undefined, reachRow: () => {} });
  const rawRows = rows.map((p) => p.row);
  for (const p of rows) {
    if (p.defVar) scope.defineVar({ ...p.defVar, row: p.index });
    if (p.defFunc) scope.defineFunc(p.defFunc);
    if (p.row.kind === 'table') for (const { header } of p.row.columns) {
      const name = canonicalName(header.trim());
      if (isIdentifier(name) && !isGraphVar(name)) scope.defineVar({ name, row: p.index });
    }
  }
  if (settings?.lineNames) {
    for (const p of rows) {
      const name = lineName(p.index);
      if (scope.hasVar(name) || scope.hasFunc(name)) continue;
      if (p.defVar || (p.ast && !p.defFunc && p.ast.k !== 'rel')) {
        scope.defineVar({ name, row: p.index });
      }
    }
  }
  for (const p of rows) {
    if (!p.ast || !isFitNode(p.ast)) continue;
    const plan = planFit(p.ast, p.index, scope, (name) => tableColumn(rawRows, p.index, name), () => false);
    for (const name of plan.params) {
      if (!scope.hasVar(name)) scope.defineVar({ name, row: p.index });
    }
  }
  return scope;
}

function surfaceDependsOnXY(node: Node, scope: Env): boolean {
  const xy = freeXY(node, scope, new Set());
  return xy.x || xy.y;
}

/** The variable or function a line defines, by the rules a sheet uses, or null: y = 2x is a curve, not a definition of y. */
export function lineDefines(text: string): string | null {
  try {
    const { defVar, defFunc } = classifyDefinition(parse(text));
    if (defVar?.name === 'z' && surfaceDependsOnXY(defVar.node, surfaceScope())) return null;
    return defVar?.name ?? defFunc?.name ?? null;
  } catch {
    return null;
  }
}

const parsedLines = new Lru<string, Node | CalcError>(4000);

/** A line's syntax tree, as the sheet reads it: "5 mi to km" is the convert call it names. Throws a CalcError. */
export function parseLine(text: string): Node {
  let hit = parsedLines.get(text);
  if (hit === undefined) {
    try {
      hit = parse(unitPhrase(text) ?? text);
    } catch (e) {
      if (!(e instanceof CalcError)) throw e;
      hit = e;
    }
    parsedLines.set(text, hit);
  }
  if (hit instanceof CalcError) throw new CalcError(hit.message, hit.pos);
  return hit;
}
/** parseLine with where each part was typed (see parseSpanned). */
export const parseLineSpanned = (text: string): Spanned => parseSpanned(unitPhrase(text) ?? text);

/** Options for evaluating a document. */
export interface EvalOptions {
  /**
   * When false, skip BigInt/ball exact evaluation during live drags or Play for speed (exact fallback still runs if a
   * double overflows or hits an edge error). Defaults to true.
   */
  exact?: boolean;
}

const RANDOM_NAMES = new Set(['random', 'rand', 'randint', 'randnorm', 'randbin', 'shuffle']);

interface TableSnap {
  index: number;
  cols: { header: string; cells: string[] }[];
}

interface EvalSession {
  rowCount: number;
  rowIds: string[];
  rowTexts: (string | undefined)[];
  rowDistKeys: (string | undefined)[];
  tables?: TableSnap[];
  settingsId: string;
  exactEnabled: boolean;
  env: Env;
  exact: PreciseState;
  prints: Fingerprints;
  counts: Map<string, number>;
  parsed: Parsed[];
  hasRandom: boolean;
  percentVars: Set<string> | null;
  refNames?: Set<string>;
}

const sessionsByResults = new WeakMap<readonly (RowResult | undefined)[], EvalSession>();
const sessionsByRows = new WeakMap<readonly RowInput[], Map<string, EvalSession>>();
const rowResultCache = new Lru<string, RowResult>(2000);

function distKeyOf(d: DistState | undefined): string | undefined {
  return d?.cdf ? `${d.min.length}:${d.min}|${d.max}` : undefined;
}

function buildRowSnapshot(rows: readonly RowInput[]): Pick<EvalSession, 'rowCount' | 'rowIds' | 'rowTexts' | 'rowDistKeys' | 'tables'> {
  const n = rows.length;
  const rowIds = new Array<string>(n);
  const rowTexts = new Array<string | undefined>(n);
  const rowDistKeys = new Array<string | undefined>(n);
  let tables: TableSnap[] | undefined;
  for (let i = 0; i < n; i++) {
    const row = rows[i];
    rowIds[i] = row.id;
    if (row.kind === 'expr') {
      rowTexts[i] = row.text;
      if (row.dist?.cdf) rowDistKeys[i] = distKeyOf(row.dist);
    } else {
      tables ??= [];
      tables.push({ index: i, cols: row.columns.map((c) => ({ header: c.header, cells: c.cells.slice() })) });
    }
  }
  return { rowCount: n, rowIds, rowTexts, rowDistKeys, tables };
}

function sessionMatchesRows(session: EvalSession, rows: readonly RowInput[], settingsId: string): boolean {
  if (session.settingsId !== settingsId || session.rowCount !== rows.length) return false;
  const { rowIds, rowTexts, rowDistKeys, tables } = session;
  let ti = 0;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (rowIds[i] !== row.id) return false;
    if (row.kind === 'expr') {
      if (rowTexts[i] !== row.text) return false;
      const dk = row.dist?.cdf ? distKeyOf(row.dist) : undefined;
      if (rowDistKeys[i] !== dk) return false;
    } else {
      const snap = tables?.[ti++];
      if (!snap || snap.index !== i || snap.cols.length !== row.columns.length) return false;
      for (let c = 0; c < snap.cols.length; c++) {
        const a = snap.cols[c], b = row.columns[c];
        if (a.header !== b.header || a.cells.length !== b.cells.length) return false;
        for (let k = 0; k < a.cells.length; k++) if (a.cells[k] !== b.cells[k]) return false;
      }
    }
  }
  return !tables || ti === tables.length;
}

function storeSession(rows: readonly RowInput[], results: RowResult[], session: EvalSession): void {
  sessionsByResults.set(results, session);
  let byKey = sessionsByRows.get(rows);
  if (!byKey) {
    byKey = new Map();
    sessionsByRows.set(rows, byKey);
  }
  byKey.set(`${session.settingsId}|${session.exactEnabled ? 1 : 0}`, session);
}

function findSession(
  rows: readonly RowInput[],
  results: readonly (RowResult | undefined)[] | undefined,
  settings: Settings,
  requireExact: boolean,
): EvalSession | undefined {
  const sKey = settingsKey(settings);
  if (results) {
    const hit = sessionsByResults.get(results);
    if (hit && (!requireExact || hit.exactEnabled) && sessionMatchesRows(hit, rows, sKey)) return hit;
  }
  const byKey = sessionsByRows.get(rows);
  if (byKey) {
    const exactHit = byKey.get(`${sKey}|1`);
    if (exactHit && sessionMatchesRows(exactHit, rows, sKey)) return exactHit;
    if (!requireExact) {
      const fastHit = byKey.get(`${sKey}|0`);
      if (fastHit && sessionMatchesRows(fastHit, rows, sKey)) return fastHit;
    }
  }
  return undefined;
}

function collectReferencedNames(session: EvalSession): Set<string> {
  if (session.refNames) return session.refNames;
  const set = new Set<string>();
  const addNode = (n: Node | undefined) => {
    if (!n) return;
    for (const name of namesIn(n)) {
      set.add(name);
      if (name.length >= 2 && !name.includes('_') && !(name in BUILTINS) && !(name in CONSTANTS)) {
        for (const ch of name) set.add(ch);
      }
    }
  };
  for (const p of session.parsed) {
    addNode(p.ast);
    if (p.row.kind === 'table') {
      for (const col of p.row.columns) {
        const h = col.header.trim();
        if (h && !isIdentifier(h)) {
          try { addNode(parse(h)); } catch { /* ignore invalid formula header */ }
        }
        for (const cell of col.cells) {
          if (cell.trim()) {
            try { addNode(parse(cell)); } catch { /* ignore invalid cell */ }
          }
        }
      }
    }
  }
  session.refNames = set;
  return set;
}

export function evaluateDocument(rows: RowInput[], settings: Settings, options?: EvalOptions): RowResult[] {
  const useExact = options?.exact ?? true;
  return withSheetBudget(() => evaluateSheet(rows, settings, undefined, useExact));
}

/**
 * Evaluates a single draft row against an already-evaluated sheet. When the draft is appended at the end and does not
 * shadow or affect existing definitions, only the draft row is evaluated against a lightweight child/shared Env;
 * otherwise falls back cleanly to evaluateDocument.
 */
export function evaluateDraft(
  rows: readonly RowInput[],
  results: readonly (RowResult | undefined)[] | undefined,
  settings: Settings,
  draftRow: RowInput,
  insertAt: number = rows.length,
): RowResult {
  const at = Math.max(0, Math.min(rows.length, insertAt));
  const fallback = (): RowResult => {
    const probe = [...rows.slice(0, at), draftRow, ...rows.slice(at)];
    return evaluateDocument(probe, settings)[at];
  };
  if (draftRow.kind !== 'expr' || at !== rows.length) return fallback();
  const session = findSession(rows, results, settings, true);
  if (!session || session.hasRandom) return fallback();

  const text = draftRow.text.trim();
  const letterCandidate = settings.lineNames ? lineName(at) : undefined;
  if (!text || isHeading(text)) {
    const res: RowResult = { id: draftRow.id, notes: [], prob: false, graph: [] };
    if (isHeading(draftRow.text)) res.heading = text.replace(/^#+\s*/, '');
    return res;
  }

  let ast: Node;
  let defVar: Parsed['defVar'];
  let defFunc: Parsed['defFunc'];
  let surface: Node | undefined;
  try {
    ast = parseLine(text);
    const classified = classifyDefinition(ast);
    defVar = classified.defVar;
    defFunc = classified.defFunc;
  } catch (e) {
    const err = e instanceof CalcError ? e : new CalcError(errorText(e));
    const res: RowResult = { id: draftRow.id, notes: [], prob: false, graph: [], error: err.message, errorPos: err.pos };
    res.errorSpan = errorSpan(draftRow.text, res.error!, res.errorPos) ?? undefined;
    return res;
  }

  const isRel = ast.k === 'rel';
  if (isFitNode(ast)) return fallback();
  if (namesIn(ast).some((n) => RANDOM_NAMES.has(n.toLowerCase()))) return fallback();

  if (defVar?.name === 'z') {
    if (session.counts.has('z')) return fallback();
    if (surfaceDependsOnXY(defVar.node, session.env)) {
      surface = defVar.node;
      defVar = undefined;
    }
  }

  const defName = defVar?.name ?? defFunc?.name;
  if (defName) {
    if (session.counts.has(defName) || session.env.hasVar(defName) || session.env.hasFunc(defName)) return fallback();
    if (collectReferencedNames(session).has(defName)) return fallback();
  }

  let assignedLetter: string | undefined;
  if (letterCandidate && !session.counts.has(letterCandidate) && !session.env.hasFunc(letterCandidate) && letterCandidate !== defName) {
    if (collectReferencedNames(session).has(letterCandidate) || namesIn(ast).includes(letterCandidate)) return fallback();
    if (defVar || (!defFunc && !isRel)) assignedLetter = letterCandidate;
  }

  const parsedDraft: Parsed = { row: draftRow, index: at, ast, defVar, defFunc, surface };
  return withSheetBudget(() => {
    let targetEnv = session.env;
    let targetPrints = session.prints;
    let targetExact = session.exact;
    if (defVar || defFunc) {
      let childExact!: PreciseState;
      const childEnv = session.env.child({
        improve: (name, v) => {
          const pr = childExact.varFinal(name);
          if (!pr || (v !== undefined && !sameShape(pr, v))) return undefined;
          return toValue(pr);
        },
        reachRow: () => {},
      });
      targetPrints = new Fingerprints(childEnv, session.prints);
      childExact = new PreciseState(childEnv, targetPrints, session.exact);
      if (defVar) childEnv.defineVar({ name: defVar.name, node: defVar.node, row: at });
      if (defFunc) childEnv.defineFunc({ ...defFunc });
      if (assignedLetter && defVar) childEnv.defineVar({ name: assignedLetter, node: { k: 'id', name: defVar.name, pos: 0 }, row: at, letter: true });
      targetEnv = childEnv;
      targetExact = childExact;
    }

    const draftCacheCtx: GraphCacheCtx = { store: false, built: false };
    const res: RowResult = { id: draftRow.id, notes: [], prob: false, graph: [], lineName: assignedLetter };
    targetEnv.inRow(res.notes, () => withLineBudget(() => {
      try {
        evalExprRow(parsedDraft, targetEnv, res, () => false, targetExact, targetPrints, true, draftCacheCtx);
      } catch (e) {
        res.error = errorText(e);
        res.graph = [];
      }
    }));
    finalizeExprResult(parsedDraft, targetEnv, res, settings, session.percentVars);
    if (res.graph.some((g) => 'f' in g || 'test' in g) || (res.spatial && 'f' in res.spatial)) {
      const reached = graphReach([ast], targetEnv);
      for (const name of reached.vars) {
        if (targetEnv.known(name)) continue;
        withLineBudget(() => {
          try {
            targetEnv.getVar(name);
          } catch (e) {
            if (e instanceof BudgetError) targetEnv.remember(name, new CalcError(varErrorText(name, e.message)));
          }
        });
      }
    }
    return res;
  });
}

/** A part of a line worked out on its own: its value (and exact value, as a line gets one), or its error's text. */
export type PartResult = { value: Value; precise?: Precise } | { error: string };

/**
 * Works out parts of one line's tree (parseLine(text) of `rows[index]`, or nodes in it) where that line sits on the
 * sheet: every name means what it means on that line, ans included. Each part gets a line's budget, and the value
 * or error the line itself would get for it. A line's steps (src/ui/unfold.ts) are worked out this way.
 */
export function evaluateParts(
  rows: RowInput[],
  settings: Settings,
  index: number,
  parts: readonly Node[],
  results?: readonly (RowResult | undefined)[],
): PartResult[] {
  const out: PartResult[] = [];
  const runParts = (env: Env, exact: PreciseState, useExact: boolean) => {
    for (const part of parts) {
      env.inRow([], () => withLineBudget(() => {
        try {
          const { value, precise } = valueOf(part, env, exact, index, useExact);
          out.push(precise ? { value, precise } : { value });
        } catch (e) {
          out.push({ error: errorText(e) });
        }
      }));
    }
  };
  const session = findSession(rows, results, settings, !results);
  withSheetBudget(() => {
    if (session) runParts(session.env, session.exact, session.exactEnabled);
    else evaluateSheet(rows, settings, (env, exact) => runParts(env, exact, true), true);
  });
  return out;
}

/** A function a figure draws: its name on the sheet (f, or a built-in like sin), and whether it's the slope f′ instead. */
export interface FigureFunction { name: string; slope?: boolean }

/**
 * As evaluateParts, and each of `fns` as a function of one number that a figure can sample (a function's name called
 * with it, or the slope of one), compiled where the line sits. A name that isn't a one-input function gives null.
 * Samples outside the domain are NaN, never an error. Figures (src/ui/figures.ts) read their math this way.
 */
export function evaluateFigureParts(
  rows: RowInput[],
  settings: Settings,
  index: number,
  parts: readonly Node[],
  fns: readonly FigureFunction[],
  results?: readonly (RowResult | undefined)[],
): { parts: PartResult[]; fns: (((x: number) => number) | null)[] } {
  const out: PartResult[] = [];
  const fs: (((x: number) => number) | null)[] = [];
  const runFigure = (env: Env, exact: PreciseState, useExact: boolean) => {
    for (const part of parts) {
      env.inRow([], () => withLineBudget(() => {
        try {
          const { value, precise } = valueOf(part, env, exact, index, useExact);
          out.push(precise ? { value, precise } : { value });
        } catch (e) {
          out.push({ error: errorText(e) });
        }
      }));
    }
    const extra: Node[] = [];
    for (const { name, slope } of fns) {
      const b = BUILTINS[name];
      if (!env.hasFunc(name) && !(b && b.min <= 1 && b.max >= 1 && !b.lazy)) { fs.push(null); continue; }
      try {
        const callNode: Node = { k: 'call', name, args: [{ k: 'id', name: 'x', pos: 0 }], pos: 0 };
        const f = numericFn1(compile(callNode, env, ['x'], index));
        extra.push(callNode);
        fs.push(slope ? (x) => { const d = ridders(f, x, 1); return Number.isFinite(d.value) && d.err <= 1e-4 * Math.max(1, Math.abs(d.value)) ? d.value : NaN; } : f);
      } catch {
        fs.push(null);
      }
    }
    return extra;
  };
  const session = findSession(rows, results, settings, !results);
  withSheetBudget(() => {
    if (session) runFigure(session.env, session.exact, session.exactEnabled);
    else evaluateSheet(rows, settings, (env, exact) => runFigure(env, exact, true), true);
  });
  return { parts: out, fns: fs };
}

function finalizeExprResult(p: Parsed, env: Env, res: RowResult, settings: Settings, percentVars: Set<string> | null): void {
  if (p.row.kind !== 'expr' || res.heading !== undefined) return;
  if (res.error) res.errorSpan = errorSpan(p.row.text, res.error, res.errorPos) ?? undefined;
  else {
    const warnings = lineWarnings(p.row.text, settings);
    if (warnings.length) res.warnings = warnings;
    const answers = res.value !== undefined || res.truth !== undefined || !!p.defFunc;
    let meant = null;
    if (p.ast && answers && percentVars !== null && namesIn(p.ast).some((n) => percentVars.has(n))) {
      const worth = (part: Node): Value | undefined => {
        try {
          return env.inRow([], () => withLineBudget(() => compile(part, env, [], p.index)([])));
        } catch {
          return undefined;
        }
      };
      meant = percentRewrite(p.ast, p.row.text, (name) => env.varDef(name)?.node, worth, p.defFunc?.params);
    } else if (res.graph.length) {
      meant = timesRewrite(p.row.text);
    }
    if (meant) {
      res.notes.push(meant.note);
      res.rewrite = meant.text;
    }
  }
}

function evaluateSheet(rows: RowInput[], settings: Settings, after?: (env: Env, exact: PreciseState) => Node[] | void, useExact = true): RowResult[] {
  const sKey = settingsKey(settings);
  const env: Env = new Env(settings, {
    improve: (name, v) => {
      if (!useExact && v !== undefined) return undefined;
      const pr = exact.varFinal(name);
      if (!pr || (v !== undefined && !sameShape(pr, v))) return undefined;
      return toValue(pr);
    },
    // ans in a definition means the row above the definition's own, even when an earlier row asks for it first, so
    // the rows it reads are worked out then.
    reachRow: (r) => {
      if (results[r] || !parsed[r]) return;
      if (running.has(r)) throw new OrderError(`ans would read line ${r + 1}, which is still waiting on this value`);
      results[r] = evalRow(parsed[r]);
    },
  });
  const prints = new Fingerprints(env);
  const exact = new PreciseState(env, prints);
  let hasRandom = false;
  const parsed: Parsed[] = rows.map((row, index) => {
    if (row.kind === 'table') return { row, index };
    const text = row.text.trim();
    if (!text || isHeading(text)) return { row, index };
    try {
      const ast = parseLine(text);
      if (!hasRandom) {
        for (const n of namesIn(ast)) {
          if (RANDOM_NAMES.has(n.toLowerCase())) { hasRandom = true; break; }
        }
      }
      return { row, index, ast, ...classifyDefinition(ast) };
    } catch (e) {
      return { row, index, error: e instanceof CalcError ? e : new CalcError(errorText(e)) };
    }
  });

  // Classify before duplicate detection so several surfaces can coexist with a scalar z.
  const zs = parsed.filter((p) => p.defVar?.name === 'z');
  if (zs.length) {
    const scope = surfaceScope(parsed, settings);
    for (const p of zs) {
      if (p.defVar && surfaceDependsOnXY(p.defVar.node, scope)) {
        p.surface = p.defVar.node;
        p.defVar = undefined;
      }
    }
  }
  const counts = new Map<string, number>();
  const tableNames = new Map<number, string[]>();
  rows.forEach((row, i) => {
    if (row.kind !== 'table') return;
    const names = row.columns.map((c) => canonicalName(c.header.trim())).filter((h) => isIdentifier(h) && !isGraphVar(h));
    tableNames.set(i, names);
  });
  const bump = (n: string) => counts.set(n, (counts.get(n) ?? 0) + 1);
  for (const p of parsed) {
    if (p.defVar) bump(p.defVar.name);
    if (p.defFunc) bump(p.defFunc.name);
  }
  tableNames.forEach((names) => names.forEach(bump));
  const dup = (n: string) => (counts.get(n) ?? 0) > 1;
  for (const p of parsed) {
    if (p.defVar && !dup(p.defVar.name)) env.defineVar({ name: p.defVar.name, node: p.defVar.node, row: p.index });
    if (p.defFunc && !dup(p.defFunc.name)) env.defineFunc({ ...p.defFunc });
  }
  const lettered = new Map<number, string>();
  if (settings.lineNames) {
    for (const p of parsed) {
      const name = lineName(p.index);
      if (counts.has(name) || env.hasFunc(name)) continue;
      if (p.row.kind === 'expr' && !p.row.text.trim()) {
        env.markEmptyLine(name);
        continue;
      }
      let node: Node | undefined;
      if (p.defVar && !dup(p.defVar.name)) node = { k: 'id', name: p.defVar.name, pos: 0 };
      else if (p.ast && !p.defFunc && p.ast.k !== 'rel') node = p.ast;
      if (!node) continue;
      env.defineVar({ name, node, row: p.index, letter: true });
      lettered.set(p.index, name);
    }
  }

  tableNames.forEach((names, i) => {
    const row = rows[i] as Extract<RowInput, { kind: 'table' }>;
    for (const col of row.columns) {
      const h = canonicalName(col.header.trim());
      if (!names.includes(h) || dup(h)) continue;
      env.defineVar({ name: h, node: parsedColumn(col.cells), row: i, table: true });
    }
  });

  // Collect variables whose definition resolves to a percent (e.g. tip = 18%, or an alias t = tip). Most sheets have
  // none, so per-row percentRewrite is skipped outright.
  const percentVars = percentOf(settings) ? collectPercentVars(parsed, lettered, env) : null;

  // A regression reads every other definition, so its unknowns are whatever is still undefined once those are in.
  // In line order: a later regression reads an earlier one's unknowns as values.
  for (const p of parsed) {
    if (!p.ast || !isFitNode(p.ast)) continue;
    const plan = planFit(p.ast, p.index, env, (name) => tableColumn(rows, p.index, name), (name) => {
      const at = isGraphVar(name) ? undefined : env.varDef(name)?.row;
      return isGraphVar(name) || (at !== undefined && rows[at]?.kind === 'table');
    });
    let fitPrint: Fingerprint | undefined;
    const getPrint = () => (fitPrint ??= prints.of(plan.key, p.index));
    const run = (): FitOutcome => {
      const print = getPrint();
      if (!plan.params.length || print.reachesAns || print.reachesRandom) return plan.run();
      const key = `${settingsKey(env.settings)}|${plan.params.join(',')}|${plan.drawnTag}|${print.key}`;
      const hit = fitCache.get(key);
      if (hit) {
        for (const n of hit.notes) env.note(n);
        return hit.outcome;
      }
      let outcome!: FitOutcome;
      const notes = env.notesDuring(() => { outcome = plan.run(); });
      fitCache.set(key, { outcome, notes });
      return outcome;
    };
    p.fit = { ...plan, run };
    p.fitPrint = getPrint;
    for (const name of plan.params) env.defineVar({ name, node: plan.key, row: p.index, compute: () => run().params.get(name)! });
  }

  // Always key by exact results so unchanged rows keep their exact RowResult references even during live drags,
  // and live drag frames (useExact === false) never evict settled exact entries from rowResultCache.
  const rowCacheKey = (p: Parsed): string | null => {
    if (hasRandom || p.row.kind !== 'expr' || p.error || p.fit || p.row.dist?.cdf) return null;
    const letter = lettered.get(p.index) ?? '';
    const trimmed = p.row.text.trim();
    if (!trimmed) return `B|${p.row.id}|${letter}`;
    if (isHeading(trimmed)) return `H|${p.row.id}|${trimmed}|${letter}`;
    if (!p.ast) return null;
    try {
      let tag: string;
      let fp: Fingerprint;
      if (p.surface) {
        tag = 'S';
        fp = prints.of(p.surface, p.index);
      } else if (p.defFunc) {
        if (dup(p.defFunc.name)) return null;
        env.checkFunc(p.defFunc.name);
        tag = 'F';
        fp = prints.ofFunc(p.defFunc.name);
      } else if (p.defVar) {
        if (dup(p.defVar.name)) return null;
        tag = 'V';
        fp = prints.of(p.defVar.node, p.index);
      } else {
        tag = 'E';
        fp = prints.of(p.ast, p.index);
      }
      if (fp.reachesAns || fp.reachesRandom) return null;
      return `${tag}|${sKey}|${p.row.id}|${p.row.text}|${letter}|${fp.key}`;
    } catch {
      return null;
    }
  };

  const cacheCtx: GraphCacheCtx = { store: true, built: false };
  const results: RowResult[] = [];
  const running = new Set<number>();
  const evalRow = (p: Parsed): RowResult => {
    const cacheKey = rowCacheKey(p);
    if (cacheKey !== null) {
      const hit = rowResultCache.get(cacheKey);
      if (hit) {
        const rowNode = p.defVar?.node ?? p.ast;
        env.finishRow(p.index, hit.value, rowNode);
        if (rowNode) exact.rememberRowFinal(p.index, rowNode, hit.precise ?? null);
        if (p.defVar && hit.value !== undefined) {
          env.remember(p.defVar.name, hit.value);
          exact.rememberFinal(p.defVar.name, hit.precise ?? null);
        }
        const letter = lettered.get(p.index);
        if (letter && hit.value !== undefined) env.remember(letter, hit.value);
        return hit;
      }
    }
    const res: RowResult = { id: p.row.id, notes: [], prob: false, graph: [], lineName: lettered.get(p.index) };
    if (p.row.kind === 'expr' && isHeading(p.row.text)) res.heading = p.row.text.trim().replace(/^#+\s*/, '');
    const timeoutsBefore = exact.timeoutCount;
    running.add(p.index);
    env.inRow(res.notes, () => withLineBudget(() => {
      try {
        if (p.row.kind === 'table') evalTable(p.row, env, res, p.index);
        else if (p.error) {
          res.error = p.error.message;
          res.errorPos = p.error.pos;
        } else if (p.ast) {
          evalExprRow(p, env, res, dup, exact, prints, useExact, cacheCtx);
        }
      } catch (e) {
        res.error = errorText(e);
        res.graph = [];
        // Its own line ran out of time, so the timeout is its answer: every line that reads it would otherwise spend
        // its own 2 seconds finding that out again.
        if (e instanceof BudgetError && p.defVar && !dup(p.defVar.name)) env.remember(p.defVar.name, new BudgetError(varErrorText(p.defVar.name, e.message)));
      }
    }));
    running.delete(p.index);
    finalizeExprResult(p, env, res, settings, percentVars);
    env.finishRow(p.index, res.error ? undefined : res.value, p.defVar?.node ?? p.ast);
    const letter = lettered.get(p.index);
    if (letter && res.error) env.remember(letter, new CalcError(varErrorText(letter, res.error)));
    else if (letter && res.value !== undefined) env.remember(letter, res.value);
    if (useExact && cacheKey !== null && !res.error && !res.distError && exact.timeoutCount === timeoutsBefore) rowResultCache.set(cacheKey, res);
    return res;
  };
  for (const p of parsed) results[p.index] ??= evalRow(p);
  // A graph is drawn after this returns, where no line's budget is open, so nothing is left for it to work out: each
  // variable a curve can read that no line asked for (a table column, a letter only a graph reads) gets a line's
  // budget here.
  const drawn: Node[] = [];
  for (const p of parsed) {
    if (!p.ast) continue;
    const r = results[p.index];
    if (r.graph.some((g) => 'f' in g || 'test' in g) || (r.spatial && 'f' in r.spatial)) drawn.push(p.ast);
  }
  const extraDrawn = after?.(env, exact);
  if (extraDrawn?.length) {
    drawn.push(...extraDrawn);
    cacheCtx.built = true;
  }
  const reached = graphReach(drawn, env);
  for (const name of reached.vars) {
    if (env.known(name)) continue;
    withLineBudget(() => {
      try {
        env.getVar(name);
      } catch (e) {
        // It had a whole budget of its own, so the timeout is its answer.
        if (e instanceof BudgetError) env.remember(name, new CalcError(varErrorText(name, e.message)));
      }
    });
  }
  // When any newly compiled graph/spatial closure captured `env`, clone the full sheet state for EvalSession and
  // detach `env` so global caches retain only the definitions those curves actually reach.
  let sessionEnv: Env;
  let sessionPrints: Fingerprints;
  let sessionExact: PreciseState;
  if (cacheCtx.built) {
    let sExact!: PreciseState;
    sessionEnv = env.cloneForSession({
      improve: (name, v) => {
        if (!useExact && v !== undefined) return undefined;
        const pr = sExact.varFinal(name);
        if (!pr || (v !== undefined && !sameShape(pr, v))) return undefined;
        return toValue(pr);
      },
      reachRow: () => {},
    });
    sessionPrints = new Fingerprints(sessionEnv);
    sExact = exact.copyForSession(sessionEnv, sessionPrints);
    sessionExact = sExact;
    env.detach(reached.vars, reached.funcs, reached.usesAns);
  } else {
    env.setHooks({
      improve: (name, v) => {
        if (!useExact && v !== undefined) return undefined;
        const pr = exact.varFinal(name);
        if (!pr || (v !== undefined && !sameShape(pr, v))) return undefined;
        return toValue(pr);
      },
      reachRow: () => {},
    });
    sessionEnv = env;
    sessionPrints = prints;
    sessionExact = exact;
  }
  storeSession(rows, results, {
    ...buildRowSnapshot(rows),
    settingsId: sKey,
    exactEnabled: useExact,
    env: sessionEnv,
    exact: sessionExact,
    prints: sessionPrints,
    counts,
    parsed,
    hasRandom,
    percentVars,
  });
  return results;
}

function collectPercentVars(parsed: readonly Parsed[], lettered: ReadonlyMap<number, string>, env: Env): Set<string> | null {
  const isDirectPercent = (n: Node | undefined): boolean => {
    while (n?.k === 'un') n = n.a;
    return n?.k === 'post' && n.op === '%';
  };
  let anyDirect = false;
  for (const p of parsed) {
    if (p.defVar && isDirectPercent(p.defVar.node)) { anyDirect = true; break; }
    const letter = lettered.get(p.index);
    if (letter && isDirectPercent(env.varDef(letter)?.node)) { anyDirect = true; break; }
  }
  if (!anyDirect) return null;
  const resolved = new Map<string, boolean>();
  const visiting = new Set<string>();
  const isPercentVar = (name: string): boolean => {
    const hit = resolved.get(name);
    if (hit !== undefined) return hit;
    if (visiting.has(name)) return false;
    visiting.add(name);
    let n = env.varDef(name)?.node;
    while (n?.k === 'un') n = n.a;
    const ans = !!n && ((n.k === 'post' && n.op === '%') || (n.k === 'id' && isPercentVar(n.name)));
    visiting.delete(name);
    resolved.set(name, ans);
    return ans;
  };
  const out = new Set<string>();
  for (const p of parsed) {
    if (p.defVar && isPercentVar(p.defVar.name)) out.add(p.defVar.name);
    const letter = lettered.get(p.index);
    if (letter && isPercentVar(letter)) out.add(letter);
  }
  return out.size ? out : null;
}

function graphReach(nodes: Node[], env: Env): { vars: Set<string>; funcs: Set<string>; usesAns: boolean } {
  const vars = new Set<string>();
  const funcs = new Set<string>();
  let usesAns = false;
  const seen = new Set<string>();
  const pending = nodes.flatMap(namesIn).reverse();
  while (pending.length) {
    const name = pending.pop()!;
    if (name === 'ans') { usesAns = true; continue; }
    if (seen.has(name)) continue;
    seen.add(name);
    const v = env.varDef(name);
    const f = env.funcDef(name);
    const reads = v ? (v.node ? namesIn(v.node) : []) : f ? namesIn(f.body) : lettersOf(name) ?? [];
    if (v) vars.add(name);
    if (f) funcs.add(name);
    for (let i = reads.length - 1; i >= 0; i--) {
      pending.push(reads[i]);
    }
  }
  return { vars, funcs, usesAns };
}

/** The column headed name in the table nearest above a line, or else the first one below it, as a list. */
function tableColumn(rows: RowInput[], index: number, name: string): Node | null {
  const order = [...rows.keys()].filter((i) => i < index).reverse().concat([...rows.keys()].filter((i) => i > index));
  for (const i of order) {
    const row = rows[i];
    if (row.kind !== 'table') continue;
    const col = row.columns.find((c) => c.header.trim() === name);
    if (col) return parsedColumn(col.cells);
  }
  return null;
}

type ColumnNode = Extract<Node, { k: 'list' }>;
const parsedColumns = new WeakMap<string[], { source: string[]; node: ColumnNode }>();
const PLAIN_CELL_NUM = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const NAN_NODE: Node = { k: 'num', v: NaN };
const parsedCells = new Lru<string, Node>(4096);

/** Parse one data-table cell: fast-path plain numeric literals without lexing, and cache expression cells by string. */
export function parseTableCell(cell: string): Node {
  const t = cell.trim();
  if (!t) return NAN_NODE;
  if (t.length <= 64 && PLAIN_CELL_NUM.test(t)) {
    const norm = t.includes('E') ? t.replace('E', 'e') : t;
    if (norm.charCodeAt(0) === 45) {
      const rest = norm.slice(1);
      return { k: 'un', op: '-', a: { k: 'num', v: Number(rest), s: rest } };
    }
    return { k: 'num', v: Number(norm), s: norm };
  }
  const hit = parsedCells.get(t);
  if (hit) return hit;
  let node: Node;
  try {
    node = parse(t);
  } catch {
    // A blank or invalid cell has no numeric value.
    node = NAN_NODE;
  }
  parsedCells.set(t, node);
  return node;
}

function parsedColumn(cells: string[]): ColumnNode {
  const cached = parsedColumns.get(cells);
  if (cached?.source.length === cells.length && cells.every((cell, i) => cell === cached.source[i])) return cached.node;
  let end = cells.length;
  while (end > 0 && !cells[end - 1].trim()) end--;
  const items = new Array<Node>(end);
  for (let i = 0; i < end; i++) items[i] = parseTableCell(cells[i]);
  const node: ColumnNode = { k: 'list', items };
  parsedColumns.set(cells, { source: cells.slice(), node });
  return node;
}

/** The notes under a line only the 3D viewer can draw. The front ends make them the way into it. */
const SPATIAL_NOTES = { surface: 'Surface in 3D Graph', curve: 'Curve in 3D Graph' };
export const isSpatialNote = (note: string): boolean => note === SPATIAL_NOTES.surface || note === SPATIAL_NOTES.curve;

const EXACT_SHAPES = new Set(['list', 'point', 'vector', 'matrix', 'complex']);

function evalExprRow(p: Parsed, env: Env, res: RowResult, dup: (n: string) => boolean, exact: PreciseState, prints: Fingerprints, useExact: boolean, cacheCtx: GraphCacheCtx): void {
  const ast = p.ast!;
  const row = p.row as Extract<RowInput, { kind: 'expr' }>;
  if (p.surface) {
    env.checkCalls(p.surface, ['x', 'y']);
    cachedSpatial('S', prints.of(p.surface, p.index), env, res, () => ({
      type: 'surface',
      f: numericFn2(compile(p.surface!, env, ['x', 'y'], p.index)),
    }), cacheCtx);
    res.notes.push(SPATIAL_NOTES.surface);
    return;
  }
  if (p.defFunc) {
    const { name, params, body } = p.defFunc;
    if (dup(name)) throw new CalcError(`${name} is defined more than once`);
    res.defines = name;
    if (name in BUILTINS) env.note(`${name} replaces the built-in ${name} in this session`);
    if (params.length === 1 && params[0] === 'x') {
      env.checkFunc(name);
      cachedGraph('F', prints.ofFunc(name), env, res, () => {
        res.graph.push({ type: 'fx', f: numericFn1(env.getFunc(name)) });
      }, cacheCtx);
    } else if (params.length === 1 && params[0] === 't' &&
      (body.k === 'point' || body.k === 'vec' || body.k === 'bracket') && body.items.length === 3) {
      env.checkFunc(name);
      cachedSpatial('C', prints.ofFunc(name), env, res, () => {
        const f = env.getFunc(name);
        const sample = sampler(coords3, null);
        return { type: 'curve', f: (t) => sample(f, [t]) };
      }, cacheCtx);
      res.notes.push(SPATIAL_NOTES.curve);
    } else {
      env.getFunc(name);
    }
    return;
  }
  if (p.defVar) {
    const { name, node } = p.defVar;
    if (dup(name)) throw new CalcError(`${name} is defined more than once`);
    res.defines = name;
    const xy = freeXY(node, env, new Set());
    if (xy.x || xy.y) throw new CalcError(`${name} can't depend on x or y. To graph, write y = …, or define a function ${name}(x) = …`);
    const lit = isLiteral(node);
    if (lit !== null) res.slider = { name, value: lit };
    try {
      res.value = env.getVar(name);
    } finally {
      for (const n of env.notesOf(name)) env.note(n);
    }
    const pr = useExact ? exact.varFinal(name) : exact.cachedVarFinal(name);
    if (pr && sameShape(pr, res.value)) res.precise = pr;
    res.prob = isProbNode(node);
    if (isDist(res.value)) evalDist(res.value, row.dist, env, res, p.index);
    else addValueGraph(res, res.value);
    return;
  }
  if (p.fit) {
    const fit = p.fit.run();
    res.value = fit.value;
    // Separate cache tags for fits that draw their own points vs. table-backed fits whose table draws the points.
    cachedGraph(fit.points?.length ? 'RP' : 'R', p.fitPrint ? p.fitPrint() : prints.of(p.fit.key, p.index), env, res, () => {
      if (fit.curve) res.graph.push({ type: 'fx', f: numericFn1(fit.curve) });
      if (fit.points?.length) res.graph.push({ type: 'points', pts: fit.points });
    }, cacheCtx);
    return;
  }
  if (ast.k === 'rel') {
    evalRelation(ast, env, res, p.index, prints, cacheCtx);
    return;
  }
  const xy = freeXY(ast, env, new Set());
  if (xy.y) throw new CalcError('To graph in terms of y, write x = …');
  if (xy.x) {
    env.checkCalls(ast, ['x']);
    cachedGraph('X', prints.of(ast, p.index), env, res, () => {
      res.graph.push({ type: 'fx', f: numericFn1(compile(ast, env, ['x'], p.index)) });
    }, cacheCtx);
    return;
  }
  const { value: v, precise } = valueOf(ast, env, exact, p.index, useExact);
  if (precise) res.precise = precise;
  res.value = v;
  res.prob = isProbNode(ast);
  if (isDist(v)) evalDist(v, row.dist, env, res, p.index);
  else addValueGraph(res, v);
}

/** An expression's value, with its exact value when exact math covers it. Throws the expression's error. */
function valueOf(ast: Node, env: Env, exact: PreciseState, row: number, useExact = true): { value: Value; precise?: Precise } {
  let v: Value;
  let precise: Precise | undefined;
  try {
    v = compile(ast, env, [], row)([]);
  } catch (e) {
    // 200!/199! overflows doubles on the way, and 1/(1e16 + 1 − 1e16) divides by a zero only doubles see. Exact math
    // gets to both.
    let pr: Precise | null = null;
    if (e instanceof OverflowError || e instanceof EdgeError) {
      try {
        pr = exact.evaluate(ast, row);
      } catch {
        // Exact math has no value for it either, so the double's error stands.
      }
    }
    if (!pr) throw e;
    precise = pr;
    v = toValue(pr);
  }
  if (useExact && !precise && (typeof v === 'number' || EXACT_SHAPES.has(v.t))) {
    const pr = exact.evaluate(ast, row);
    if (pr && sameShape(pr, v)) {
      precise = pr;
      v = toValue(pr);
    }
  }
  return { value: v, precise };
}

function isProbNode(n: Node): boolean {
  // p_hat has always ignored the % toggle. It's kept that way for now: the fix is removing this test.
  if (n.k === 'call') return !!BUILTINS[n.name]?.prob && n.name !== 'p_hat';
  if (n.k === 'bin' && (n.op === '+' || n.op === '-')) return isProbNode(n.a) && isProbNode(n.b);
  return false;
}

function addValueGraph(res: RowResult, v: Value): void {
  if (typeof v !== 'object') return;
  if ((v.t === 'point' || v.t === 'vector') && v.c.length === 3) {
    const coords = coords3(v);
    if (coords) res.spatial = { type: v.t, coords };
  } else if (v.t === 'point' && v.c.length === 2) res.graph.push({ type: 'points', pts: [v.c] });
  else if (v.t === 'list' && v.items.length && v.items.every((i) => typeof i === 'object' && i.t === 'point' && i.c.length === 2))
    res.graph.push({ type: 'points', pts: v.items.map((i) => (i as { c: number[] }).c) });
  else if (v.t === 'polygon') res.graph.push({ type: 'polygon', pts: v.pts });
  else if (v.t === 'vector' && v.c.length === 2) res.graph.push({ type: 'vector', to: v.c });
}

function evalBound(src: string, env: Env, row: number, fallback: number): number {
  const t = src.trim();
  if (!t) return fallback;
  const bound = num(compile(parse(t), env, [], row)([]), 'Bound');
  if (Number.isNaN(bound)) throw new CalcError('The bound is undefined');
  return bound;
}

function evalDist(v: NormalDist | BinomDist, dist: DistState | undefined, env: Env, res: RowResult, row: number): void {
  const item: Extract<GraphItem, { type: 'normal' | 'binom' }> = v.t === 'normal' ? { type: 'normal', mu: v.mu, sigma: v.sigma } : { type: 'binom', n: v.n, p: v.p };
  res.graph.push(item);
  if (!dist?.cdf) return;
  try {
    const lo = evalBound(dist.min, env, row, -Infinity);
    const hi = evalBound(dist.max, env, row, Infinity);
    if (lo > hi) throw new CalcError('Min is above max');
    if (v.t === 'normal') res.distProb = normBetween(scaledDifference(lo, v.mu, v.sigma), scaledDifference(hi, v.mu, v.sigma));
    else res.distProb = binomRange(v.n, v.p, lo, hi);
    item.shade = [lo, hi];
  } catch (e) {
    res.distError = errorText(e);
  }
}

function evalRelation(ast: Extract<Node, { k: 'rel' }>, env: Env, res: RowResult, row: number, prints: Fingerprints, cacheCtx: GraphCacheCtx): void {
  const xy = freeXY(ast, env, new Set());
  if (!xy.x && !xy.y) {
    res.truth = compile(ast, env, [], row)([]) === 1;
    return;
  }
  env.checkCalls(ast, ['x', 'y']);
  cachedGraph('G', prints.of(ast, row), env, res, () => graphRelation(ast, env, res, row), cacheCtx);
}

function graphRelation(ast: Extract<Node, { k: 'rel' }>, env: Env, res: RowResult, row: number): void {
  if (ast.ops.length === 1) {
    const op = ast.ops[0] as RelOp;
    if (op === '!=') throw new CalcError('≠ relations can\'t be graphed. Use =, <, <=, >, or >=');
    const [lhs, rhs] = ast.items;
    const sideXY = (n: Node) => freeXY(n, env, new Set());
    const explicit = (target: 'y' | 'x', other: Node, flip: boolean): boolean => {
      const d = sideXY(other);
      if (target === 'y' ? d.y : d.x) return false;
      const f = numericFn1(compile(other, env, [target === 'y' ? 'x' : 'y'], row));
      const ineq = op === '=' ? undefined : flip ? FLIP[op as Ineq] : (op as Ineq);
      res.graph.push(target === 'y' ? { type: 'fx', f, ineq } : { type: 'fy', f, ineq });
      return true;
    };
    if (lhs.k === 'id' && lhs.name === 'y' && explicit('y', rhs, false)) return;
    if (rhs.k === 'id' && rhs.name === 'y' && explicit('y', lhs, true)) return;
    if (lhs.k === 'id' && lhs.name === 'x' && explicit('x', rhs, false)) return;
    if (rhs.k === 'id' && rhs.name === 'x' && explicit('x', lhs, true)) return;
    const diff = compile({ k: 'bin', op: '-', a: lhs, b: rhs }, env, ['x', 'y'], row);
    res.graph.push({ type: 'implicit', f: numericFn2(diff), ineq: op === '=' ? undefined : (op as Ineq) });
    return;
  }
  if (ast.ops.includes('=')) throw new CalcError('Chains with = can\'t be graphed. Split them into separate lines');
  const test = numericFn2(compile(ast, env, ['x', 'y'], row));
  res.graph.push({ type: 'region', test: (x, y) => test(x, y) === 1 });
}

// A CSV headed "price" or "pressure" contains ordinary data. Import turns P(x) into P_x
// and can number a repeated header, so both forms must keep the probability behavior.
const isProbHeader = (header: string): boolean => /^(?:p|p_x|pr|prob|probability|probabilities|pmf)(?:_?\d+)?$/i.test(header);

function evalTable(row: Extract<RowInput, { kind: 'table' }>, env: Env, res: RowResult, index: number): void {
  const cols = row.columns;
  const table: TableResult = { columns: [] };
  res.table = table;
  if (cols.length === 0) return;
  const firstRaw = cols[0].header.trim();
  const first = canonicalName(firstRaw);
  const firstIsName = isIdentifier(first);
  const firstValues = evalCells(cols[0].cells, env, index);
  table.columns.push(summarize(firstValues, firstRaw, false));
  if (!firstIsName) table.columns[0].error = 'The first column header must be a name, like x or x_1';
  const n = firstValues.length;
  for (let c = 1; c < cols.length; c++) {
    const h = cols[c].header.trim();
    if (!h || isIdentifier(canonicalName(h))) {
      table.columns.push(summarize(evalCells(cols[c].cells, env, index), h, false));
      continue;
    }
    try {
      const f = compile(parse(h), env, firstIsName ? [first] : [], index);
      // Formulas are opaque here, so noise is judged against the whole column of inputs. All zeros, or none: the old 1.
      const big = firstValues.reduce<number>((m, x) => (x === null ? m : Math.max(m, Math.abs(x))), 0) || 1;
      let sawNonNumber = false;
      const vals = firstValues.map((x) => {
        charge(1);
        if (x === null) return null;
        try {
          const v = f([x]);
          if (typeof v !== 'number') {
            sawNonNumber = true;
            return null;
          }
          return isFiniteNum(v) ? tidy(v, big) : null;
        } catch (e) {
          if (e instanceof BudgetError || e instanceof FunctionCallError) throw e;
          return null;
        }
      });
      const col = summarize(vals, h, true);
      if (sawNonNumber && vals.every((v) => v === null)) {
        col.error = firstIsName
          ? `A formula column can only use "${first}" and single numbers, not another column`
          : 'A formula column must evaluate to a single number';
      }
      table.columns.push(col);
    } catch (e) {
      if (e instanceof BudgetError) throw e;
      table.columns.push({ values: new Array(n).fill(null), computed: true, error: errorText(e) });
    }
  }
  const probCol = table.columns.findIndex((c, k) => k > 0 && isProbHeader(cols[k].header.trim()) && !c.computed);
  if (probCol > 0) {
    const xs = table.columns[0].values, ps = table.columns[probCol].values;
    const outcomes: number[] = [], chances: number[] = [];
    let ok = true;
    for (let k = 0; k < Math.max(xs.length, ps.length); k++) {
      const x = xs[k], p = ps[k];
      if (x == null && p == null) continue;
      if (x == null || p == null) { ok = false; break; }
      outcomes.push(x);
      chances.push(p);
    }
    if (ok) table.ev = weightedTotal(outcomes, chances);
  }
  for (let c = 1; c < table.columns.length; c++) {
    const pts: number[][] = [];
    table.columns[0].values.forEach((x, k) => {
      const y = table.columns[c].values[k];
      if (x !== null && y !== null && y !== undefined) pts.push([x, y]);
    });
    if (pts.length) res.graph.push({ type: 'points', pts });
  }
}

function evalCells(cells: string[], env: Env, row: number): (number | null)[] {
  return parsedColumn(cells).items.map((node) => {
    charge(1);
    if (node.k === 'num') return isFiniteNum(node.v) ? node.v : null;
    if (node.k === 'un' && node.op === '-' && node.a.k === 'num') return isFiniteNum(node.a.v) ? -node.a.v : null;
    try {
      const v = compile(node, env, [], row)([]);
      return isFiniteNum(v) ? v : null;
    } catch (e) {
      if (e instanceof BudgetError) throw e;
      return null;
    }
  });
}

function summarize(values: (number | null)[], header: string, computed: boolean): TableResult['columns'][number] {
  const present = values.filter((v): v is number => v !== null && Number.isFinite(v));
  const sum = present.length ? tidy(present.reduce((a, b) => a + b, 0), present.reduce((a, b) => a + Math.abs(b), 0)) : undefined;
  const col: TableResult['columns'][number] = { values, computed, sum };
  if (isProbHeader(header) && present.length >= 2 && present.every((v) => v >= 0 && v <= 1) && sum !== undefined && Math.abs(sum - 1) > 1e-9)
    col.probWarning = `ΣP = ${sum}, should be 1`;
  return col;
}
