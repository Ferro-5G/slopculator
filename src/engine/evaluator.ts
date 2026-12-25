import {
  BudgetError, CalcError, EdgeError, FunctionCallError, FUNCTION_DEPTH, OrderError, OverflowError, arityText, charge, emptyLineText, errorText, fail, functionCycleText, isDrawing, orDouble, undefinedNameText, unknownFunctionText, unknownNameText, varErrorText, withFullErrors,
} from './errors';
import type { Node } from './parser';
import { children, isGraphVar } from './ast';
import { canonicalName } from './lexer';
import { arith, negate, num, type Value, list, point, vector, matrix, complex, typeName, mapNum, recordField, text } from './values';
import { factorial, nCr, nPr } from './numeric';
import { BUILTINS, CONSTANTS } from './builtins';
import { MAX_CALL_DEPTH, bracketKind, isConstantE, oddRootOf, resolveCall, resolveId, rewritePower } from './resolve';

export interface Settings {
  deg: boolean;
  complex: boolean;
  sample: boolean;
  lineNames?: boolean;
  /**
   * Adding a percent, as the iPhone Calculator does: a + b% is a plus b% of a, so 80 + 15% = 92. Off, % only divides
   * by 100 (80.15). Missing reads as on.
   */
  percentOf?: boolean;
  /**
   * The extras that explain an answer without changing it: the angle unit under trig answers, substituted formulas, the
   * unit circle's drawing, asymptote lines. Missing reads as on. Notes about what a function did to get its answer (a
   * unit converted, the range searched) stay either way.
   */
  working?: boolean;
}

/**
 * Every setting: what a missing one reads as, and the letters it adds to a cache key when on and off. A Record, so a new
 * field of Settings can't be left out.
 */
export const SETTINGS: Record<keyof Settings, { fallback: boolean; on: string; off?: string }> = {
  deg: { fallback: true, on: 'D', off: 'R' },
  complex: { fallback: false, on: 'C' },
  sample: { fallback: false, on: 'S' },
  lineNames: { fallback: false, on: 'L' },
  percentOf: { fallback: true, on: 'P' },
  working: { fallback: true, on: 'W' },
};

const settingNames = Object.keys(SETTINGS) as (keyof Settings)[];

/** Text that differs for any two settings that could give different answers, for keying caches. */
export function settingsKey(s: Settings): string {
  return settingNames.map((name) => (s[name] ?? SETTINGS[name].fallback ? SETTINGS[name].on : SETTINGS[name].off ?? '')).join('');
}

const showsWorking = (s: Settings): boolean => s.working ?? SETTINGS.working.fallback;

/** Whether 80 + 15% adds 15% of 80. */
export const percentOf = (s: Settings): boolean => s.percentOf ?? SETTINGS.percentOf.fallback;

export const percentOperand = (n: Node, s: Settings): Node | null =>
  percentOf(s) && n.k === 'post' && n.op === '%' ? n.a : null;

function percentNote(op: '+' | '-', a: unknown, b: unknown): string {
  const short = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && String(v).length <= 8;
  const of = short(a) && short(b) ? `${b}% of ${a}` : 'The percent of the number';
  return `${of} ${op === '+' ? 'added' : 'taken off'}`;
}

/** Compiled expression. `s` holds the values of local names (function params, x and y in graphs). */
export type Fn = ((s: Value[]) => Value) & {
  /** Fast real-number evaluator for 1-local expressions (returns NaN on domain errors or non-numbers). */
  num1?: (x: number) => number;
  /** Fast real-number evaluator for 2-local expressions (returns NaN on domain errors or non-numbers). */
  num2?: (x: number, y: number) => number;
  /** True when the fast path emits no Env notes, so solve/integral/sum/prod may also use it. */
  pureNotes?: boolean;
};

export interface FuncDef {
  name: string;
  params: string[];
  body: Node;
  compiled?: Fn;
}

interface VarDef {
  name: string;
  node?: Node;
  value?: Value;
  /** Works the value out where a line does more than evaluate node, as a regression does for its unknowns. node still says what it depends on. */
  compute?: () => Value;
  row: number;
  letter?: boolean;
  /** Table column list: skip exact hooks.improve on float reads; exact expressions still read node directly. */
  table?: boolean;
}

interface EnvHooks {
  /**
   * Works out row r if it hasn't been yet, before ans reads it. A definition can be asked for by an earlier row, and
   * its ans still means the row above its own.
   */
  reachRow: (r: number) => void;
  /**
   * The exact-math layer's better double for a variable, given its float value, or for a value the float path called
   * too large (v undefined). Undefined means keep the float result.
   */
  improve: (name: string, v: Value | undefined) => Value | undefined;
}

/** The row number of something that belongs to no row, like a user function's body. ans finds nothing before it. */
export const NO_ROW = -1;

export const RESERVED = new Set(['x', 'y', 'e', 'π', 'i', 'inf', 'ans']);

const DETACHED_HOOKS: EnvHooks = { improve: () => undefined, reachRow: () => {} };

export class Env {
  private emptyLines = new Set<string>();
  private vars = new Map<string, VarDef>();
  private funcs = new Map<string, FuncDef>();
  private checkedFuncs = new Map<string, number | FunctionCallError>();
  private cache = new Map<string, Value | CalcError>();
  private active = new Set<string>();
  private notes: string[] = [];
  private collectNotes = false;
  private varNotes = new Map<string, string[]>();
  private answers: ({ value: Value; node: Node } | undefined)[] = [];
  private callDepth = 0;

  constructor(public settings: Settings, private hooks: EnvHooks, private parent?: Env) {}

  /** A lightweight O(1) child scope that inherits definitions and cached values without mutating its parent. */
  child(hooks: EnvHooks = this.hooks): Env {
    return new Env(this.settings, hooks, this);
  }

  setHooks(hooks: EnvHooks): void {
    this.hooks = hooks;
  }

  /**
   * Clones this environment for an EvalSession before detaching the original for cached graph closures.
   * Strips compiled function closures so they lazily recompile against the clone instead of retaining the detached env.
   */
  cloneForSession(hooks: EnvHooks): Env {
    const copy = new Env(this.settings, hooks);
    copy.emptyLines = new Set(this.emptyLines);
    copy.vars = new Map(this.vars);
    for (const [name, fn] of this.funcs) {
      copy.funcs.set(name, { name: fn.name, params: fn.params, body: fn.body });
    }
    copy.checkedFuncs = new Map(this.checkedFuncs);
    copy.cache = new Map(this.cache);
    copy.varNotes = new Map(this.varNotes);
    copy.answers = this.answers.slice();
    return copy;
  }

  private rootEnv(): Env {
    let cur: Env = this;
    while (cur.parent) cur = cur.parent;
    return cur;
  }

  hasOwnName(name: string): boolean {
    return this.vars.has(name) || this.funcs.has(name);
  }

  note(msg: string): void {
    if (this.collectNotes && !this.notes.includes(msg)) this.notes.push(msg);
  }

  withNotes<T>(into: string[], fn: () => T): T {
    const run = () => {
      const savedCollect = this.collectNotes;
      const savedNotes = this.notes;
      this.collectNotes = true;
      this.notes = into;
      try {
        return fn();
      } finally {
        this.collectNotes = savedCollect;
        this.notes = savedNotes;
      }
    };
    return this.parent ? this.parent.withNotes(into, run) : run();
  }

  notesDuring(fn: () => void): string[] {
    const before = this.notes.length;
    fn();
    return this.notes.slice(before);
  }

  /** Runs one row's evaluation. Another row can be part way through (see reachRow), so its state is put back. */
  inRow<T>(notes: string[], fn: () => T): T {
    const root = this.rootEnv();
    const outerDepth = root.callDepth;
    root.callDepth = 0;
    try {
      return this.withNotes(notes, fn);
    } finally {
      root.callDepth = outerDepth;
    }
  }

  defineVar(def: VarDef): void {
    this.vars.set(def.name, def);
  }

  defineFunc(def: FuncDef): void {
    this.funcs.set(def.name, def);
  }

  markEmptyLine(letter: string): void {
    this.emptyLines.add(letter);
  }

  hasVar(name: string): boolean {
    return this.vars.has(name) || (this.parent?.hasVar(name) ?? false);
  }

  hasFunc(name: string): boolean {
    return this.funcs.has(name) || (this.parent?.hasFunc(name) ?? false);
  }

  varDef(name: string): VarDef | undefined {
    return this.vars.get(name) ?? this.parent?.varDef(name);
  }

  funcDef(name: string): FuncDef | undefined {
    return this.funcs.get(name) ?? this.parent?.funcDef(name);
  }

  isEmptyLine(name: string): boolean {
    return this.emptyLines.has(name) || (this.parent?.isEmptyLine(name) ?? false);
  }

  forEachNearby(row: number | undefined, visit: (name: string, isFn: boolean) => void): void {
    for (const name of this.funcs.keys()) visit(name, true);
    for (const v of this.vars.values()) if (v.row !== row) visit(v.name, false);
    if (this.parent) this.parent.forEachNearby(row, visit);
  }

  /**
   * Drops sheet-wide state (hooks, exact math, unrelated variables/tables, answers) after evaluation finishes so cached
   * graph closures retain only the variables and functions they can actually reach.
   */
  detach(keptVars: Set<string>, keptFuncs: Set<string>, keepAnswers: boolean): void {
    this.hooks = DETACHED_HOOKS;
    for (const name of this.cache.keys()) if (!keptVars.has(name)) this.cache.delete(name);
    for (const [name, def] of this.vars) {
      if (!keptVars.has(name)) this.vars.delete(name);
      else if (this.cache.has(name)) this.vars.set(name, { name: def.name, row: def.row });
      else if (def.value !== undefined) this.vars.set(name, { name: def.name, row: def.row, value: def.value });
    }
    for (const name of this.funcs.keys()) if (!keptFuncs.has(name)) this.funcs.delete(name);
    this.varNotes.clear();
    this.checkedFuncs.clear();
    this.emptyLines.clear();
    this.active.clear();
    this.notes = [];
    if (!keepAnswers) this.answers.length = 0;
  }

  getVar(name: string): Value {
    const hit = this.cache.get(name);
    if (hit !== undefined) {
      if (hit instanceof CalcError) throw hit;
      return hit;
    }
    const def = this.vars.get(name);
    if (!def) {
      if (this.parent) return this.parent.getVar(name);
      return fail(unknownNameText(name));
    }
    if (def.value !== undefined) return def.value;
    if (this.active.has(name)) fail(`"${name}" is defined in terms of itself`);
    this.active.add(name);
    const notes: string[] = [];
    try {
      // A graph can be first to ask for a variable. Its value and error message are kept, so compute them for real.
      return this.withNotes(notes, () => withFullErrors(() => this.workOut(name, def)));
    } finally {
      this.active.delete(name);
      this.varNotes.set(name, notes);
    }
  }

  private workOut(name: string, def: VarDef): Value {
    try {
      let v = def.compute ? def.compute() : compile(def.node!, this, [], def.row)([]);
      if (!def.table) v = orDouble(() => this.hooks.improve(name, v)) ?? v;
      this.cache.set(name, v);
      return v;
    } catch (e) {
      // Out of time is about the line that asked, not the variable: its own row, with a budget of its own, may finish.
      // So it isn't kept, and stays a BudgetError so solve and integrals stop instead of reading it as "no value here".
      if (e instanceof BudgetError) throw e;
      if (e instanceof OrderError) throw new OrderError(varErrorText(name, e.message));
      const err = e instanceof CalcError ? e : new CalcError(errorText(e));
      // 200! overflows a double but is exact as an integer, and a divisor that only doubles round to 0 isn't 0.
      let saved: Value | undefined;
      if (err instanceof OverflowError || err instanceof EdgeError) {
        try {
          saved = this.hooks.improve(name, undefined);
        } catch {
          // Exact math has no value for it either, so the double's error stands.
        }
      }
      if (saved !== undefined) {
        this.cache.set(name, saved);
        return saved;
      }
      const message = varErrorText(name, err.message);
      const wrapped = err instanceof OverflowError ? new OverflowError(message)
        : err instanceof FunctionCallError ? new FunctionCallError(message) : new CalcError(message);
      this.cache.set(name, wrapped);
      throw wrapped;
    }
  }

  notesOf(name: string): readonly string[] {
    return this.varNotes.get(name) ?? this.parent?.notesOf(name) ?? [];
  }

  remember(name: string, v: Value | CalcError): void {
    if (!this.cache.has(name)) this.cache.set(name, v);
  }

  known(name: string): boolean {
    return this.cache.has(name) || (this.parent?.known(name) ?? false);
  }

  /** These calls must run when the function runs. A conditional branch may provide recursion's stopping case. */
  private *eagerCalls(body: Node, locals: string[]): Generator<FuncDef> {
    const pending = [body];
    while (pending.length) {
      const node = pending.pop()!;
      if (node.k === 'piece') continue;
      if (node.k === 'rel') {
        pending.push(node.items[1], node.items[0]);
        continue;
      }
      if (node.k === 'call') {
        const use = resolveCall(node.name, node.args.length, this, locals);
        if (use.k === 'builtin' && use.b.lazy) continue;
        if (use.k === 'user' && !node.dot && use.def.params.length === node.args.length) yield use.def;
      }
      for (const child of children(node)) pending.push(child);
    }
  }

  checkCalls(body: Node, locals: string[]): void {
    for (const f of this.eagerCalls(body, locals)) this.checkFunc(f.name);
  }

  private lookupChecked(name: string): number | FunctionCallError | undefined {
    return this.checkedFuncs.get(name) ?? (this.funcs.has(name) ? undefined : this.parent?.lookupChecked(name));
  }

  checkFunc(name: string): void {
    if (!this.funcs.has(name) && this.parent) return this.parent.checkFunc(name);
    if (!this.checkedFuncs.has(name)) {
      const frameFor = (f: FuncDef) => ({ name: f.name, calls: this.eagerCalls(f.body, f.params), depth: 1 });
      const stack = [frameFor(this.funcDef(name)!)];
      const active = new Map([[name, 0]]);
      while (stack.length) {
        const frame = stack[stack.length - 1];
        const next = frame.calls.next();
        if (next.done) {
          this.checkedFuncs.set(frame.name, frame.depth);
          active.delete(frame.name);
          stack.pop();
          const parent = stack[stack.length - 1];
          if (parent) parent.depth = Math.max(parent.depth, frame.depth + 1);
          continue;
        }
        const callee = next.value;
        const start = active.get(callee.name);
        const checked = start === undefined ? this.lookupChecked(callee.name)
          : new FunctionCallError(functionCycleText([...stack.slice(start).map((entry) => entry.name), callee.name]));
        if (checked instanceof FunctionCallError) {
          for (const entry of stack) this.checkedFuncs.set(entry.name, checked);
          throw checked;
        }
        if (checked !== undefined) frame.depth = Math.max(frame.depth, checked + 1);
        else {
          active.set(callee.name, stack.length);
          stack.push(frameFor(callee));
        }
      }
    }
    const check = this.checkedFuncs.get(name)!;
    if (check instanceof FunctionCallError) throw check;
    if (check > MAX_CALL_DEPTH) throw new FunctionCallError(FUNCTION_DEPTH);
  }

  getFunc(name: string): Fn {
    const f = this.funcs.get(name);
    if (!f) return this.parent!.getFunc(name);
    if (!f.compiled) {
      this.checkFunc(name);
      f.compiled = compile(f.body, this, f.params, NO_ROW);
    }
    return f.compiled;
  }

  ans(row: number): Value {
    for (let r = row - 1; r >= 0; r--) {
      if (this.parent && r < this.parent.answers.length) return this.parent.ans(r + 1);
      this.hooks.reachRow(r);
      const a = this.answers[r];
      if (a) return a.value;
    }
    if (this.parent) return this.parent.ans(row);
    return fail('No earlier answer for ans');
  }

  finishRow(row: number, value: Value | undefined, node: Node | undefined): void {
    this.answers[row] = value !== undefined && node ? { value, node } : undefined;
  }

  answerBefore(row: number): { row: number; node: Node } | null {
    for (let r = row - 1; r >= 0; r--) {
      const a = this.answers[r];
      if (a) return { row: r, node: a.node };
    }
    return this.parent?.answerBefore(row) ?? null;
  }

  /** One user function call begins. Pair with leaveCall, in a finally. */
  enterCall(): void {
    charge();
    const root = this.rootEnv();
    if (++root.callDepth > MAX_CALL_DEPTH) {
      root.callDepth--;
      // A graph already treats an undefined sample as a gap.
      if (isDrawing()) fail(FUNCTION_DEPTH);
      throw new FunctionCallError(FUNCTION_DEPTH);
    }
  }

  leaveCall(): void {
    this.rootEnv().callDepth--;
  }

  /** Whether the sheet shows its working, for the built-ins, which can't import this module's functions. */
  get showsWorking(): boolean {
    return showsWorking(this.settings);
  }

  /** text only runs when the note will be kept: a graph samples these functions for every pixel. */
  workingNote(text: () => string): void {
    if (this.collectNotes && this.showsWorking) this.note(text());
  }

  conversionNote(text: () => string): void {
    if (this.notes.length === 0) this.workingNote(text);
  }

  private angleName = (): string => (this.settings.deg ? 'Degrees' : 'Radians');

  angleNote(): void {
    this.workingNote(this.angleName);
  }

  toRad(x: number): number {
    if (!this.settings.deg) return x;
    return (x % 360) * (Math.PI / 180);
  }

  fromRad(x: number): number {
    return this.settings.deg ? (x * 180) / Math.PI : x;
  }
}

function compileId(name: string, env: Env, locals: string[], row: number): Fn {
  const use = resolveId(name, env, locals);
  switch (use.k) {
    case 'local': {
      const idx = use.index;
      return (s) => s[idx];
    }
    case 'var': {
      // A variable's value is fixed for the life of the Env, so look it up once, not once per graph sample.
      let v: Value | undefined;
      return () => (v === undefined ? (v = env.getVar(name)) : v);
    }
    case 'ans': return () => env.ans(row);
    case 'i': {
      if (!env.settings.complex) fail('"i" needs Complex mode. Turn it on in the mode bar');
      const iv = complex(0, 1);
      return () => iv;
    }
    case 'constant': {
      const v = CONSTANTS[use.name ?? name];
      return () => v;
    }
    case 'zeroInput': return compileCall({ k: 'call', name, args: [], pos: 0 }, env, locals, row);
    case 'function': return fail(`${name} is a function. Call it like ${name}(x)`);
    case 'builtin': return fail(`${name} is a function. Call it like ${name}(…)`);
    case 'letters': {
      const fns = use.parts.map((p) => compileId(p, env, locals, row));
      return (s) => {
        let acc = fns[0](s);
        for (let k = 1; k < fns.length; k++) acc = mul(acc, fns[k](s));
        return acc;
      };
    }
    case 'unknown': {
      if (isGraphVar(name)) fail(`"${name}" only means something in a graph, like y = 2x + 1`);
      if (env.isEmptyLine(name)) fail(emptyLineText(name));
      const hint = suggestName(name, env, false, row);
      return fail(undefinedNameText(name, hint));
    }
  }
}

const edPrev = new Int32Array(136);
const edCur = new Int32Array(136);

function editDistance(a: string, b: string, max: number): number {
  const al = a.length, bl = b.length;
  if (Math.abs(al - bl) > max) return max + 1;
  let prev = edPrev, cur = edCur;
  for (let j = 0; j <= bl; j++) prev[j] = j;
  for (let i = 1; i <= al; i++) {
    cur[0] = i;
    let rowMin = i;
    const ac = a.charCodeAt(i - 1);
    for (let j = 1; j <= bl; j++) {
      const sub = prev[j - 1] + (ac === b.charCodeAt(j - 1) ? 0 : 1);
      const ins = cur[j - 1] + 1;
      const del = prev[j] + 1;
      const v = del < ins ? (del < sub ? del : sub) : (ins < sub ? ins : sub);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    const tmp = prev;
    prev = cur;
    cur = tmp;
  }
  return prev[bl];
}

function swapped(a: string, b: string): boolean {
  const n = a.length;
  if (n !== b.length) return false;
  let first = -1;
  let second = -1;
  for (let i = 0; i < n; i++) {
    if (a.charCodeAt(i) !== b.charCodeAt(i)) {
      if (first === -1) first = i;
      else if (second === -1) second = i;
      else return false;
    }
  }
  return second === first + 1 && a.charCodeAt(first) === b.charCodeAt(second) && a.charCodeAt(second) === b.charCodeAt(first);
}

function subsequence(a: string, b: string): boolean {
  let i = 0;
  const al = a.length;
  for (let j = 0; j < b.length && i < al; j++) if (b.charCodeAt(j) === a.charCodeAt(i)) i++;
  return i === al;
}

function suggestName(name: string, env: Env, asFunction: boolean, row?: number): string | null {
  // The same letters in another case (Sin, Ln, PI) are always that name, however short.
  const lower = name.toLowerCase();
  if (lower !== name) {
    if (canonicalName(lower) in CONSTANTS) return lower;
    if (lower in BUILTINS) return BUILTINS[lower].max !== 0 ? `${lower}(…)` : lower;
  }
  // Every one or two letters is an edit or two from dozens of names (mi → min), so a guess would mean nothing. Longer
  // names allow about one edit per four letters: "integrl" finds integral, but "binomial" never turns into binomvar.
  // Skip the quadratic spelling search for unusually long identifiers.
  if (name.length < 3 || name.length > 128) return null;
  const max = name.length <= 5 ? 1 : name.length <= 11 ? 2 : 3;
  let best: string | null = null;
  let bestD = max + 1;
  let bestIsFn = false;
  const consider = (cand: string, isFn: boolean) => {
    const cl = cand.length;
    if (cl === 0 || Math.abs(cl - lower.length) > max + 1 || cand === name) return;
    const c0 = cand.charCodeAt(0);
    if (!((c0 >= 65 && c0 <= 90) || (c0 >= 97 && c0 <= 122))) return;
    const c = cand.toLowerCase();
    const d = editDistance(lower, c, max);
    if (d > max) return;
    // Two or more edits only when they're letters left out or added (normcdf → normalcdf), never letters swapped
    // for others: binomial → binomvar is a different function, not a typo.
    if (d >= 2 && !subsequence(lower.length < c.length ? lower : c, lower.length < c.length ? c : lower) && !swapped(lower, c)) return;
    // A short name with one letter replaced is another word (tax isn't max): only letters added, dropped or swapped.
    if (lower.length <= 4 && d === 1 && lower.length === c.length && !swapped(lower, c)) return;
    if (d < bestD || (d === bestD && isFn === asFunction && bestIsFn !== asFunction)) {
      best = cand;
      bestD = d;
      bestIsFn = isFn;
    }
  };
  for (const n in BUILTINS) consider(n, BUILTINS[n].max !== 0);
  env.forEachNearby(row, consider);
  // TypeScript can't see the closure's assignments, so widen explicitly.
  const found = best as string | null;
  if (found === null) return null;
  return bestIsFn ? `${found}(…)` : found;
}

function mul(a: Value, b: Value): Value {
  return typeof a === 'number' && typeof b === 'number' ? a * b : arith('*', a, b);
}

function truthy(v: Value): boolean {
  return typeof v === 'number' && v !== 0 && !Number.isNaN(v);
}

function nearlyEqual(x: number, y: number): boolean {
  return x === y || (Number.isFinite(x) && Number.isFinite(y) && Math.abs(x - y) <= 1e-12 * Math.max(1, Math.abs(x), Math.abs(y)));
}

function compare(op: string, a: Value, b: Value): boolean {
  const x = num(a, 'Comparison side');
  const y = num(b, 'Comparison side');
  switch (op) {
    case '<': return x < y && !nearlyEqual(x, y);
    case '>': return x > y && !nearlyEqual(x, y);
    case '<=': return x < y || nearlyEqual(x, y);
    case '>=': return x > y || nearlyEqual(x, y);
    case '=': return nearlyEqual(x, y);
    case '!=': return !nearlyEqual(x, y);
    case '~': return fail('A regression stands alone on its line, like y1 ~ m x1 + b');
  }
  return false;
}

/**
 * A name after a dot with nothing after it (A.h, stats(L).mean, P.x): a record's field of that name when what it hangs
 * off is a record that has one, else the function of that name on it, as Desmos reads L.mean. A name that is neither
 * a function nor a field is an error when the line runs, since only then is it known what the dot hangs off.
 */
function compileField(n: Extract<Node, { k: 'call' }>, env: Env, locals: string[], row: number): Fn {
  const { name } = n;
  const base = compile(n.args[0], env, locals, row);
  const use = resolveCall(name, 1, env, locals);
  let call: ((v: Value) => Value) | null = null;
  if (use.k === 'user' && use.def.params.length === 1) {
    call = (v) => {
      const body = env.getFunc(name);
      env.enterCall();
      try {
        return body([v]);
      } finally {
        env.leaveCall();
      }
    };
  } else if (use.k === 'builtin' && !use.b.lazy && use.b.min <= 1 && use.b.max >= 1) {
    const fn = use.b.fn!;
    call = (v) => fn([v], env);
  }
  return (s) => {
    const v = base(s);
    if (typeof v === 'object' && v.t === 'record') {
      const f = recordField(v, name);
      if (f !== undefined) return f;
      if (!call) fail(`${v.title} has no ${name}`);
    }
    if (!call) fail(`A ${typeName(v)} has no ${name}`);
    return call(v);
  };
}

function compileCall(n: Extract<Node, { k: 'call' }>, env: Env, locals: string[], row: number): Fn {
  const { name } = n;
  // A lazy built-in after a dot (rare) keeps its own reading; every other one-input dot can read a field.
  if (n.dot && n.args.length === 1 && !(BUILTINS[name]?.lazy && !env.hasFunc(name))) return compileField(n, env, locals, row);
  const use = resolveCall(name, n.args.length, env, locals);
  if (use.k === 'value') {
    if (n.args.length !== 1) fail(`${name} is a value, not a function`);
    const a = compileId(name, env, locals, row);
    const b = compile(n.args[0], env, locals, row);
    return (s) => mul(a(s), b(s));
  }
  if (use.k === 'user') {
    const { def } = use;
    if (n.args.length !== def.params.length)
      fail(arityText(name, def.params.length, def.params.length, n.args.length));
    const args = n.args.map((a) => compile(a, env, locals, row));
    if (args.length === 1) {
      const a0 = args[0];
      let body: Fn | undefined;
      return (s) => {
        const value = a0(s);
        body ??= env.getFunc(name);
        env.enterCall();
        try {
          return body([value]);
        } finally {
          env.leaveCall();
        }
      };
    }
    let body: Fn | undefined;
    return (s) => {
      const values = args.map((a) => a(s));
      body ??= env.getFunc(name);
      env.enterCall();
      try {
        return body(values);
      } finally {
        env.leaveCall();
      }
    };
  }
  if (use.k === 'letters') {
    const a = compileId(name, env, locals, row);
    const arg = compile(n.args[0], env, locals, row);
    return (s) => mul(a(s), arg(s));
  }
  if (use.k === 'unknown') {
    const hint = suggestName(name, env, true, row);
    return fail(unknownFunctionText(name, hint));
  }
  const { b } = use;
  if (n.base) {
    if (n.args.length !== 1) fail('log_b(x) takes one input');
    const base = compile(n.base, env, locals, row);
    const arg = compile(n.args[0], env, locals, row);
    const log = BUILTINS.log.fn!;
    return (s) => log([base(s), arg(s)], env);
  }
  // A form with no name of its own (L[2], P.x) goes by a name that starts with _, which no line can type.
  if (n.args.length < b.min || n.args.length > b.max) fail(arityText(name.replace(/^_/, ''), b.min, b.max, n.args.length, b.usage));
  if (b.lazy) return b.lazy(n.args, locals, env, (node, loc) => compile(node, env, loc, row));
  const fn = b.fn!;
  const args = n.args.map((a) => compile(a, env, locals, row));
  switch (args.length) {
    case 0: return () => fn([], env);
    case 1: {
      const a0 = args[0];
      const fast = b.fast1;
      if (fast) return (s) => { const v = a0(s); return typeof v === 'number' ? fast(v, env) : fn([v], env); };
      return (s) => fn([a0(s)], env);
    }
    case 2: {
      const [a0, a1] = args;
      return (s) => fn([a0(s), a1(s)], env);
    }
    default:
      return (s) => fn(args.map((a) => a(s)), env);
  }
}

export function compile(n: Node, env: Env, locals: string[], row: number): Fn {
  const fn = compileGeneric(n, env, locals, row);
  if (!env.settings.complex) {
    if (locals.length === 1) {
      const state: NumState = { pureNotes: true, inlining: new Set(), depth: 0 };
      const fast = compileNum1(n, env, locals, row, state);
      if (fast) {
        fn.num1 = fast;
        fn.pureNotes = state.pureNotes;
      }
    } else if (locals.length === 2) {
      const state: NumState = { pureNotes: true, inlining: new Set(), depth: 0 };
      const fast = compileNum2(n, env, locals, row, state);
      if (fast) {
        fn.num2 = fast;
        fn.pureNotes = state.pureNotes;
      }
    }
  }
  return fn;
}

type Num1 = (x: number) => number;
type Num2 = (x: number, y: number) => number;

interface NumState {
  pureNotes: boolean;
  inlining: Set<string>;
  depth: number;
}

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const MAX_POLY_DEG = 12;

function snapTrigNum(r: number): number {
  const h = Math.round(r * 2) / 2;
  return Math.abs(r - h) < 1e-15 ? h : r;
}

function literalNum(n: Node): number | null {
  if (n.k === 'num') return n.v;
  if (n.k === 'un' && n.a.k === 'num') return -n.a.v;
  return null;
}

function isLocal0(n: Node, env: Env, locals: readonly string[]): boolean {
  if (n.k !== 'id') return false;
  const use = resolveId(n.name, env, locals);
  return use.k === 'local' && use.index === 0;
}

function trimPoly(c: number[]): number[] {
  let end = c.length - 1;
  while (end > 0 && c[end] === 0) end--;
  return end === c.length - 1 ? c : c.slice(0, end + 1);
}

function polyAdd(a: number[], b: number[], sign: 1 | -1): number[] {
  const len = Math.max(a.length, b.length);
  const out = new Array<number>(len);
  for (let i = 0; i < len; i++) out[i] = (a[i] ?? 0) + sign * (b[i] ?? 0);
  return trimPoly(out);
}

function polyMul(a: number[], b: number[]): number[] | null {
  const deg = a.length + b.length - 2;
  if (deg > MAX_POLY_DEG) return null;
  const out = new Array<number>(deg + 1).fill(0);
  for (let i = 0; i < a.length; i++) {
    const ai = a[i];
    if (ai === 0) continue;
    for (let j = 0; j < b.length; j++) out[i + j] += ai * b[j];
  }
  return trimPoly(out);
}

function polyPow(base: number[], exp: number): number[] | null {
  if (exp === 0) return [1];
  if (exp === 1) return base;
  if ((base.length - 1) * exp > MAX_POLY_DEG) return null;
  let res: number[] | null = [1];
  let b: number[] | null = base;
  let e = exp;
  while (e > 0) {
    if (e & 1) {
      res = polyMul(res!, b!);
      if (!res) return null;
    }
    e >>= 1;
    if (e > 0) {
      b = polyMul(b!, b!);
      if (!b) return null;
    }
  }
  return res;
}

function polyCompose(outer: number[], inner: number[]): number[] | null {
  if ((outer.length - 1) * (inner.length - 1) > MAX_POLY_DEG) return null;
  let acc: number[] | null = [outer[outer.length - 1]];
  for (let i = outer.length - 2; i >= 0; i--) {
    acc = polyMul(acc!, inner);
    if (!acc) return null;
    acc[0] += outer[i];
  }
  return trimPoly(acc!);
}

function isMonomial(p: number[]): boolean {
  let nonzero = 0;
  for (let i = 0; i < p.length; i++) if (p[i] !== 0 && ++nonzero > 1) return false;
  return true;
}

/**
 * Recognizes polynomials already in monomial sum form Σ c_i x^i (never algebraically expanding (x - a)^k or
 * multi-term products, which would lose cancellation accuracy near roots like (x - 1)^4 or (x - 0.1)^2).
 */
function tryPoly1(n: Node, env: Env, locals: string[], state: NumState): number[] | null {
  switch (n.k) {
    case 'num':
      return [n.v];
    case 'id': {
      const use = resolveId(n.name, env, locals);
      if (use.k === 'local' && use.index === 0) return [0, 1];
      if (use.k === 'constant') {
        const v = CONSTANTS[use.name ?? n.name];
        return typeof v === 'number' ? [v] : null;
      }
      if (use.k === 'letters') {
        let acc: number[] | null = [1];
        for (const p of use.parts) {
          const part = tryPoly1({ k: 'id', name: p, pos: n.pos }, env, locals, state);
          if (!part || !isMonomial(part)) return null;
          acc = polyMul(acc!, part);
          if (!acc) return null;
        }
        return acc;
      }
      return null;
    }
    case 'un': {
      const a = tryPoly1(n.a, env, locals, state);
      return a ? a.map((v) => -v) : null;
    }
    case 'bin': {
      if (n.op === '^') {
        const re = rewritePower(n.a, n.b, env, locals);
        if (re) return tryPoly1(re, env, locals, state);
        const exp = literalNum(n.b);
        if (exp === null || !Number.isInteger(exp) || exp < 0 || exp > MAX_POLY_DEG) return null;
        const base = tryPoly1(n.a, env, locals, state);
        return base && isMonomial(base) ? polyPow(base, exp) : null;
      }
      if ((n.op === '+' || n.op === '-') && percentOperand(n.b, env.settings)) return null;
      const a = tryPoly1(n.a, env, locals, state);
      if (!a) return null;
      const b = tryPoly1(n.b, env, locals, state);
      if (!b) return null;
      if (n.op === '+') return polyAdd(a, b, 1);
      if (n.op === '-') return polyAdd(a, b, -1);
      if (n.op === '*') return isMonomial(a) && isMonomial(b) ? polyMul(a, b) : null;
      if (n.op === '/' && b.length === 1 && b[0] !== 0) {
        const inv = 1 / b[0];
        return trimPoly(a.map((v) => v * inv));
      }
      return null;
    }
    case 'call': {
      if (n.dot || n.base || n.args.length !== 1) return null;
      const use = resolveCall(n.name, 1, env, locals);
      if (use.k === 'value' || use.k === 'letters') {
        const a = tryPoly1({ k: 'id', name: n.name, pos: n.pos }, env, locals, state);
        const b = tryPoly1(n.args[0], env, locals, state);
        return a && b && isMonomial(a) && isMonomial(b) ? polyMul(a, b) : null;
      }
      if (use.k === 'user' && use.def.params.length === 1 && !state.inlining.has(n.name) && state.depth < 16) {
        const arg = tryPoly1(n.args[0], env, locals, state);
        if (!arg || !isMonomial(arg)) return null;
        state.inlining.add(n.name);
        state.depth++;
        const body = tryPoly1(use.def.body, env, use.def.params, state);
        state.depth--;
        state.inlining.delete(n.name);
        return body ? polyCompose(body, arg) : null;
      }
      if (use.k === 'builtin' && n.name.toLowerCase() === 'sqr') {
        const a = tryPoly1(n.args[0], env, locals, state);
        return a && isMonomial(a) ? polyMul(a, a) : null;
      }
      return null;
    }
    default:
      return null;
  }
}

function compilePoly1(raw: number[]): Num1 {
  const c = trimPoly(raw);
  switch (c.length) {
    case 1: { const c0 = c[0]; return () => c0; }
    case 2: { const [c0, c1] = c; return (x) => c1 * x + c0; }
    case 3: { const [c0, c1, c2] = c; return (x) => (c2 * x + c1) * x + c0; }
    case 4: { const [c0, c1, c2, c3] = c; return (x) => ((c3 * x + c2) * x + c1) * x + c0; }
    case 5: { const [c0, c1, c2, c3, c4] = c; return (x) => (((c4 * x + c3) * x + c2) * x + c1) * x + c0; }
    case 6: { const [c0, c1, c2, c3, c4, c5] = c; return (x) => ((((c5 * x + c4) * x + c3) * x + c2) * x + c1) * x + c0; }
    default: {
      const top = c.length - 1;
      const lead = c[top];
      return (x) => {
        let acc = lead;
        for (let i = top - 1; i >= 0; i--) acc = acc * x + c[i];
        return acc;
      };
    }
  }
}

function compileRat1(numP: number[], denP: number[]): Num1 {
  const n = trimPoly(numP), d = trimPoly(denP);
  if (n.length === 3 && d.length === 3) {
    const [n0, n1, n2] = n, [d0, d1, d2] = d;
    return (x) => {
      const den = (d2 * x + d1) * x + d0;
      return den === 0 ? NaN : ((n2 * x + n1) * x + n0) / den;
    };
  }
  if (n.length === 2 && d.length === 2) {
    const [n0, n1] = n, [d0, d1] = d;
    return (x) => {
      const den = d1 * x + d0;
      return den === 0 ? NaN : (n1 * x + n0) / den;
    };
  }
  const fn = compilePoly1(n), fd = compilePoly1(d);
  return (x) => {
    const den = fd(x);
    return den === 0 ? NaN : fn(x) / den;
  };
}

function compileNum1Id(name: string, env: Env, locals: string[], row: number, state: NumState): Num1 | null {
  const use = resolveId(name, env, locals);
  switch (use.k) {
    case 'local':
      return use.index === 0 ? (x) => x : null;
    case 'var': {
      let resolved = false;
      let val = NaN;
      return () => {
        if (!resolved) {
          try {
            const v = env.getVar(name);
            val = typeof v === 'number' ? v : NaN;
            resolved = true;
          } catch (e) {
            if (e instanceof BudgetError || e instanceof FunctionCallError) throw e;
            val = NaN;
            resolved = true;
          }
        }
        return val;
      };
    }
    case 'constant': {
      const v = CONSTANTS[use.name ?? name];
      return typeof v === 'number' ? () => v : null;
    }
    case 'letters': {
      const fns: Num1[] = [];
      for (const p of use.parts) {
        const f = compileNum1Id(p, env, locals, row, state);
        if (!f) return null;
        fns.push(f);
      }
      if (fns.length === 2) {
        const [f0, f1] = fns;
        return (x) => f0(x) * f1(x);
      }
      return (x) => {
        let acc = fns[0](x);
        for (let k = 1; k < fns.length; k++) acc *= fns[k](x);
        return acc;
      };
    }
    default:
      return null;
  }
}

function compileNum1Builtin1(name: string, argNode: Node, env: Env, locals: string[], row: number, state: NumState): Num1 | null {
  const lower = name.toLowerCase();
  const deg = env.settings.deg;
  const directX = isLocal0(argNode, env, locals);
  if (directX) {
    switch (lower) {
      case 'abs': return Math.abs;
      case 'sqrt': return (x) => (x < 0 ? NaN : Math.sqrt(x));
      case 'cbrt':
      case 'cuberoot': return Math.cbrt;
      case 'exp': return Math.exp;
      case 'ln': return (x) => (x <= 0 ? NaN : Math.log(x));
      case 'floor': return Math.floor;
      case 'ceil':
      case 'ceiling': return Math.ceil;
      case 'sign':
      case 'sgn': return Math.sign;
      case 'sqr': return (x) => x * x;
      case 'ipart':
      case 'trunc': return Math.trunc;
      case 'sinh': return Math.sinh;
      case 'cosh': return Math.cosh;
      case 'tanh': return Math.tanh;
      case 'asinh':
      case 'arcsinh':
      case 'arsinh': return Math.asinh;
      case 'acosh':
      case 'arccosh':
      case 'arcosh': return (x) => (x < 1 ? NaN : Math.acosh(x));
      case 'atanh':
      case 'arctanh':
      case 'artanh': return (x) => (x > -1 && x < 1 ? Math.atanh(x) : NaN);
      case 'sin':
        state.pureNotes = false;
        return deg ? (x) => snapTrigNum(Math.sin((x % 360) * DEG_TO_RAD)) : (x) => snapTrigNum(Math.sin(x));
      case 'cos':
        state.pureNotes = false;
        return deg ? (x) => snapTrigNum(Math.cos((x % 360) * DEG_TO_RAD)) : (x) => snapTrigNum(Math.cos(x));
      case 'tan':
        state.pureNotes = false;
        return deg
          ? (x) => { const r = (x % 360) * DEG_TO_RAD; const c = Math.cos(r); return snapTrigNum(c) === 0 ? NaN : snapTrigNum(Math.sin(r) / c); }
          : (x) => { const c = Math.cos(x); return snapTrigNum(c) === 0 ? NaN : snapTrigNum(Math.sin(x) / c); };
    }
  }
  const a = compileNum1(argNode, env, locals, row, state);
  if (!a) return null;
  switch (lower) {
    case 'abs': return (x) => Math.abs(a(x));
    case 'sqrt': return (x) => { const v = a(x); return v < 0 ? NaN : Math.sqrt(v); };
    case 'cbrt':
    case 'cuberoot': return (x) => Math.cbrt(a(x));
    case 'exp': return (x) => Math.exp(a(x));
    case 'ln': return (x) => { const v = a(x); return v <= 0 ? NaN : Math.log(v); };
    case 'floor': return (x) => Math.floor(a(x));
    case 'ceil':
    case 'ceiling': return (x) => Math.ceil(a(x));
    case 'sign':
    case 'sgn': return (x) => Math.sign(a(x));
    case 'sqr': return (x) => { const v = a(x); return v * v; };
    case 'ipart':
    case 'trunc': return (x) => Math.trunc(a(x));
    case 'sinh': return (x) => Math.sinh(a(x));
    case 'cosh': return (x) => Math.cosh(a(x));
    case 'tanh': return (x) => Math.tanh(a(x));
    case 'asinh':
    case 'arcsinh':
    case 'arsinh': return (x) => Math.asinh(a(x));
    case 'acosh':
    case 'arccosh':
    case 'arcosh': return (x) => { const v = a(x); return v < 1 ? NaN : Math.acosh(v); };
    case 'atanh':
    case 'arctanh':
    case 'artanh': return (x) => { const v = a(x); return v > -1 && v < 1 ? Math.atanh(v) : NaN; };
    case 'sech': return (x) => 1 / Math.cosh(a(x));
    case 'csch': return (x) => { const v = a(x); return v === 0 ? NaN : 1 / Math.sinh(v); };
    case 'coth': return (x) => { const v = a(x); return v === 0 ? NaN : 1 / Math.tanh(v); };
    case 'sin':
      state.pureNotes = false;
      return deg ? (x) => snapTrigNum(Math.sin((a(x) % 360) * DEG_TO_RAD)) : (x) => snapTrigNum(Math.sin(a(x)));
    case 'cos':
      state.pureNotes = false;
      return deg ? (x) => snapTrigNum(Math.cos((a(x) % 360) * DEG_TO_RAD)) : (x) => snapTrigNum(Math.cos(a(x)));
    case 'tan':
      state.pureNotes = false;
      return deg
        ? (x) => { const r = (a(x) % 360) * DEG_TO_RAD; const c = Math.cos(r); return snapTrigNum(c) === 0 ? NaN : snapTrigNum(Math.sin(r) / c); }
        : (x) => { const r = a(x); const c = Math.cos(r); return snapTrigNum(c) === 0 ? NaN : snapTrigNum(Math.sin(r) / c); };
    case 'sec':
      state.pureNotes = false;
      return deg
        ? (x) => { const c = Math.cos((a(x) % 360) * DEG_TO_RAD); return snapTrigNum(c) === 0 ? NaN : snapTrigNum(1 / c); }
        : (x) => { const c = Math.cos(a(x)); return snapTrigNum(c) === 0 ? NaN : snapTrigNum(1 / c); };
    case 'csc':
      state.pureNotes = false;
      return deg
        ? (x) => { const s = Math.sin((a(x) % 360) * DEG_TO_RAD); return snapTrigNum(s) === 0 ? NaN : snapTrigNum(1 / s); }
        : (x) => { const s = Math.sin(a(x)); return snapTrigNum(s) === 0 ? NaN : snapTrigNum(1 / s); };
    case 'cot':
      state.pureNotes = false;
      return deg
        ? (x) => { const r = (a(x) % 360) * DEG_TO_RAD; const s = Math.sin(r); return snapTrigNum(s) === 0 ? NaN : snapTrigNum(Math.cos(r) / s); }
        : (x) => { const r = a(x); const s = Math.sin(r); return snapTrigNum(s) === 0 ? NaN : snapTrigNum(Math.cos(r) / s); };
    case 'sind': return (x) => snapTrigNum(Math.sin((a(x) % 360) * DEG_TO_RAD));
    case 'cosd': return (x) => snapTrigNum(Math.cos((a(x) % 360) * DEG_TO_RAD));
    case 'tand': return (x) => { const r = (a(x) % 360) * DEG_TO_RAD; return snapTrigNum(Math.cos(r)) === 0 ? NaN : snapTrigNum(Math.tan(r)); };
    case 'asin':
    case 'arcsin':
      state.pureNotes = false;
      return deg
        ? (x) => { const v = a(x); return v >= -1 && v <= 1 ? Math.asin(v) * RAD_TO_DEG : NaN; }
        : (x) => { const v = a(x); return v >= -1 && v <= 1 ? Math.asin(v) : NaN; };
    case 'acos':
    case 'arccos':
      state.pureNotes = false;
      return deg
        ? (x) => { const v = a(x); return v >= -1 && v <= 1 ? Math.acos(v) * RAD_TO_DEG : NaN; }
        : (x) => { const v = a(x); return v >= -1 && v <= 1 ? Math.acos(v) : NaN; };
    case 'atan':
    case 'arctan':
      state.pureNotes = false;
      return deg ? (x) => Math.atan(a(x)) * RAD_TO_DEG : (x) => Math.atan(a(x));
    default:
      return null;
  }
}

function compileNum1(n: Node, env: Env, locals: string[], row: number, state: NumState): Num1 | null {
  const poly = tryPoly1(n, env, locals, state);
  if (poly) return compilePoly1(poly);
  switch (n.k) {
    case 'num': {
      const v = n.v;
      return () => v;
    }
    case 'id':
      return compileNum1Id(n.name, env, locals, row, state);
    case 'un': {
      const a = compileNum1(n.a, env, locals, row, state);
      return a ? (x) => -a(x) : null;
    }
    case 'abs': {
      if (isLocal0(n.a, env, locals)) return Math.abs;
      const a = compileNum1(n.a, env, locals, row, state);
      return a ? (x) => Math.abs(a(x)) : null;
    }
    case 'post': {
      if (n.op === '%') {
        const a = compileNum1(n.a, env, locals, row, state);
        return a ? (x) => a(x) / 100 : null;
      }
      if (n.op === '°') {
        const a = compileNum1(n.a, env, locals, row, state);
        return a ? (env.settings.deg ? a : (x) => a(x) * DEG_TO_RAD) : null;
      }
      return null;
    }
    case 'call': {
      if (n.dot || n.base) return null;
      const { name } = n;
      const use = resolveCall(name, n.args.length, env, locals);
      if (use.k === 'value' || use.k === 'letters') {
        if (n.args.length !== 1) return null;
        const a = compileNum1Id(name, env, locals, row, state);
        const b = compileNum1(n.args[0], env, locals, row, state);
        return a && b ? (x) => a(x) * b(x) : null;
      }
      if (use.k === 'user') {
        const { def } = use;
        if (n.args.length !== def.params.length || (def.params.length !== 1 && def.params.length !== 2)) return null;
        if (state.inlining.has(name) || state.depth >= 16) return null;
        const compiledArgs: Num1[] = [];
        for (const arg of n.args) {
          const ca = compileNum1(arg, env, locals, row, state);
          if (!ca) return null;
          compiledArgs.push(ca);
        }
        state.inlining.add(name);
        state.depth++;
        let result: Num1 | null = null;
        if (def.params.length === 1) {
          const body = compileNum1(def.body, env, def.params, NO_ROW, state);
          if (body) {
            const a0 = compiledArgs[0];
            result = isLocal0(n.args[0], env, locals) ? body : (x) => body(a0(x));
          }
        } else {
          const body = compileNum2(def.body, env, def.params, NO_ROW, state);
          if (body) {
            const [a0, a1] = compiledArgs;
            result = (x) => body(a0(x), a1(x));
          }
        }
        state.depth--;
        state.inlining.delete(name);
        return result;
      }
      if (use.k === 'builtin' && !use.b.lazy) {
        if (n.args.length === 1) return compileNum1Builtin1(name, n.args[0], env, locals, row, state);
        if (n.args.length === 2) {
          const lower = name.toLowerCase();
          if (lower === 'min' || lower === 'max' || lower === 'hypot' || lower === 'pow') {
            const a0 = compileNum1(n.args[0], env, locals, row, state);
            const a1 = compileNum1(n.args[1], env, locals, row, state);
            if (!a0 || !a1) return null;
            if (lower === 'min') return (x) => Math.min(a0(x), a1(x));
            if (lower === 'max') return (x) => Math.max(a0(x), a1(x));
            if (lower === 'hypot') return (x) => Math.hypot(a0(x), a1(x));
            return (x) => {
              const base = a0(x), exp = a1(x);
              if (base === 0 && exp < 0) return NaN;
              const r = Math.pow(base, exp);
              return r !== r && base < 0 ? NaN : r;
            };
          }
        }
      }
      return null;
    }
    case 'bin': {
      if (n.op === '^') {
        const re = rewritePower(n.a, n.b, env, locals);
        if (re) return compileNum1(re, env, locals, row, state);
        if (isConstantE(n.a, env, locals)) {
          if (isLocal0(n.b, env, locals)) return Math.exp;
          const b = compileNum1(n.b, env, locals, row, state);
          return b ? (x) => Math.exp(b(x)) : null;
        }
        const a = compileNum1(n.a, env, locals, row, state);
        if (!a) return null;
        const exp = literalNum(n.b);
        if (exp !== null) {
          if (exp === 0) return (x) => { const v = a(x); return v === v ? 1 : NaN; };
          if (exp === 1) return a;
          if (exp === 2) return (x) => { const v = a(x); return v * v; };
          if (exp === 3) return (x) => { const v = a(x); return v * v * v; };
          if (exp === 4) return (x) => { const v = a(x), v2 = v * v; return v2 * v2; };
          if (exp === 5) return (x) => { const v = a(x), v2 = v * v; return v2 * v2 * v; };
          if (exp === -1) return (x) => { const v = a(x); return v === 0 ? NaN : 1 / v; };
          if (exp === -2) return (x) => { const v = a(x); return v === 0 ? NaN : 1 / (v * v); };
          if (exp === 0.5) return (x) => { const v = a(x); return v < 0 ? NaN : Math.sqrt(v); };
          if (Number.isInteger(exp)) {
            return exp < 0
              ? (x) => { const v = a(x); return v === 0 ? NaN : Math.pow(v, exp); }
              : (x) => Math.pow(a(x), exp);
          }
          const odd = oddRootOf(exp) !== null;
          return odd
            ? (x) => { const v = a(x); return v === 0 && exp < 0 ? NaN : v < 0 ? -Math.pow(-v, exp) : Math.pow(v, exp); }
            : (x) => { const v = a(x); return v < 0 || (v === 0 && exp < 0) ? NaN : Math.pow(v, exp); };
        }
        const b = compileNum1(n.b, env, locals, row, state);
        if (!b) return null;
        return (x) => {
          const base = a(x), e = b(x);
          if (base === 0 && e < 0) return NaN;
          if (base < 0 && !Number.isInteger(e)) return oddRootOf(e) !== null ? -Math.pow(-base, e) : NaN;
          return Math.pow(base, e);
        };
      }
      if ((n.op === '+' || n.op === '-') && percentOperand(n.b, env.settings)) return null;
      if (n.op === '/') {
        const pA = tryPoly1(n.a, env, locals, state);
        const pB = pA ? tryPoly1(n.b, env, locals, state) : null;
        if (pA && pB) return compileRat1(pA, pB);
      }
      const cA = literalNum(n.a), cB = literalNum(n.b);
      if (cA !== null && cB === null) {
        const b = compileNum1(n.b, env, locals, row, state);
        if (!b) return null;
        switch (n.op) {
          case '+': return (x) => cA + b(x);
          case '-': return (x) => cA - b(x);
          case '*': return (x) => cA * b(x);
          case '/': return (x) => { const d = b(x); return d === 0 ? NaN : cA / d; };
          default: return null;
        }
      }
      if (cB !== null && cA === null) {
        const a = compileNum1(n.a, env, locals, row, state);
        if (!a) return null;
        switch (n.op) {
          case '+': return (x) => a(x) + cB;
          case '-': return (x) => a(x) - cB;
          case '*': return (x) => a(x) * cB;
          case '/': return cB === 0 ? () => NaN : (x) => a(x) / cB;
          default: return null;
        }
      }
      const a = compileNum1(n.a, env, locals, row, state);
      const b = compileNum1(n.b, env, locals, row, state);
      if (!a || !b) return null;
      switch (n.op) {
        case '+': return (x) => a(x) + b(x);
        case '-': return (x) => a(x) - b(x);
        case '*': return (x) => a(x) * b(x);
        case '/': return (x) => { const d = b(x); return d === 0 ? NaN : a(x) / d; };
        default: return null;
      }
    }
    case 'rel': {
      if (n.ops.includes('~')) return null;
      const items: Num1[] = [];
      for (const it of n.items) {
        const c = compileNum1(it, env, locals, row, state);
        if (!c) return null;
        items.push(c);
      }
      const ops = n.ops;
      return (x) => {
        let left = items[0](x);
        if (left !== left) return NaN;
        for (let k = 0; k < ops.length; k++) {
          const right = items[k + 1](x);
          if (right !== right) return NaN;
          let ok = false;
          switch (ops[k]) {
            case '<': ok = left < right; break;
            case '>': ok = left > right; break;
            case '<=': ok = left <= right; break;
            case '>=': ok = left >= right; break;
            case '=': ok = left === right || (Number.isFinite(left) && Number.isFinite(right) && Math.abs(left - right) <= 1e-12 * Math.max(1, Math.abs(left), Math.abs(right))); break;
            case '!=': ok = !(left === right || (Number.isFinite(left) && Number.isFinite(right) && Math.abs(left - right) <= 1e-12 * Math.max(1, Math.abs(left), Math.abs(right)))); break;
          }
          if (!ok) return 0;
          left = right;
        }
        return 1;
      };
    }
    default:
      return null;
  }
}

function compileNum2Id(name: string, env: Env, locals: string[], row: number, state: NumState): Num2 | null {
  const use = resolveId(name, env, locals);
  switch (use.k) {
    case 'local': {
      if (use.index === 0) return (x) => x;
      if (use.index === 1) return (_x, y) => y;
      return null;
    }
    case 'var': {
      let resolved = false;
      let val = NaN;
      return () => {
        if (!resolved) {
          try {
            const v = env.getVar(name);
            val = typeof v === 'number' ? v : NaN;
            resolved = true;
          } catch (e) {
            if (e instanceof BudgetError || e instanceof FunctionCallError) throw e;
            val = NaN;
            resolved = true;
          }
        }
        return val;
      };
    }
    case 'constant': {
      const v = CONSTANTS[use.name ?? name];
      return typeof v === 'number' ? () => v : null;
    }
    case 'letters': {
      const fns: Num2[] = [];
      for (const p of use.parts) {
        const f = compileNum2Id(p, env, locals, row, state);
        if (!f) return null;
        fns.push(f);
      }
      if (fns.length === 2) {
        const [f0, f1] = fns;
        return (x, y) => f0(x, y) * f1(x, y);
      }
      return (x, y) => {
        let acc = fns[0](x, y);
        for (let k = 1; k < fns.length; k++) acc *= fns[k](x, y);
        return acc;
      };
    }
    default:
      return null;
  }
}

function compileNum2Builtin1(name: string, a: Num2, env: Env, state: NumState): Num2 | null {
  const lower = name.toLowerCase();
  const deg = env.settings.deg;
  switch (lower) {
    case 'abs': return (x, y) => Math.abs(a(x, y));
    case 'sqrt': return (x, y) => { const v = a(x, y); return v < 0 ? NaN : Math.sqrt(v); };
    case 'cbrt':
    case 'cuberoot': return (x, y) => Math.cbrt(a(x, y));
    case 'exp': return (x, y) => Math.exp(a(x, y));
    case 'ln': return (x, y) => { const v = a(x, y); return v <= 0 ? NaN : Math.log(v); };
    case 'floor': return (x, y) => Math.floor(a(x, y));
    case 'ceil':
    case 'ceiling': return (x, y) => Math.ceil(a(x, y));
    case 'sign':
    case 'sgn': return (x, y) => Math.sign(a(x, y));
    case 'sqr': return (x, y) => { const v = a(x, y); return v * v; };
    case 'ipart':
    case 'trunc': return (x, y) => Math.trunc(a(x, y));
    case 'sinh': return (x, y) => Math.sinh(a(x, y));
    case 'cosh': return (x, y) => Math.cosh(a(x, y));
    case 'tanh': return (x, y) => Math.tanh(a(x, y));
    case 'sin':
      state.pureNotes = false;
      return deg ? (x, y) => snapTrigNum(Math.sin((a(x, y) % 360) * DEG_TO_RAD)) : (x, y) => snapTrigNum(Math.sin(a(x, y)));
    case 'cos':
      state.pureNotes = false;
      return deg ? (x, y) => snapTrigNum(Math.cos((a(x, y) % 360) * DEG_TO_RAD)) : (x, y) => snapTrigNum(Math.cos(a(x, y)));
    case 'tan':
      state.pureNotes = false;
      return deg
        ? (x, y) => { const r = (a(x, y) % 360) * DEG_TO_RAD; const c = Math.cos(r); return snapTrigNum(c) === 0 ? NaN : snapTrigNum(Math.sin(r) / c); }
        : (x, y) => { const r = a(x, y); const c = Math.cos(r); return snapTrigNum(c) === 0 ? NaN : snapTrigNum(Math.sin(r) / c); };
    default:
      return null;
  }
}

function compileNum2(n: Node, env: Env, locals: string[], row: number, state: NumState): Num2 | null {
  switch (n.k) {
    case 'num': {
      const v = n.v;
      return () => v;
    }
    case 'id':
      return compileNum2Id(n.name, env, locals, row, state);
    case 'un': {
      const a = compileNum2(n.a, env, locals, row, state);
      return a ? (x, y) => -a(x, y) : null;
    }
    case 'abs': {
      const a = compileNum2(n.a, env, locals, row, state);
      return a ? (x, y) => Math.abs(a(x, y)) : null;
    }
    case 'call': {
      if (n.dot || n.base) return null;
      const { name } = n;
      const use = resolveCall(name, n.args.length, env, locals);
      if (use.k === 'value' || use.k === 'letters') {
        if (n.args.length !== 1) return null;
        const a = compileNum2Id(name, env, locals, row, state);
        const b = compileNum2(n.args[0], env, locals, row, state);
        return a && b ? (x, y) => a(x, y) * b(x, y) : null;
      }
      if (use.k === 'user') {
        const { def } = use;
        if (n.args.length !== def.params.length || (def.params.length !== 1 && def.params.length !== 2)) return null;
        if (state.inlining.has(name) || state.depth >= 16) return null;
        const compiledArgs: Num2[] = [];
        for (const arg of n.args) {
          const ca = compileNum2(arg, env, locals, row, state);
          if (!ca) return null;
          compiledArgs.push(ca);
        }
        state.inlining.add(name);
        state.depth++;
        let result: Num2 | null = null;
        if (def.params.length === 1) {
          const body = compileNum1(def.body, env, def.params, NO_ROW, state);
          if (body) {
            const a0 = compiledArgs[0];
            result = (x, y) => body(a0(x, y));
          }
        } else {
          const body = compileNum2(def.body, env, def.params, NO_ROW, state);
          if (body) {
            const [a0, a1] = compiledArgs;
            result = (x, y) => body(a0(x, y), a1(x, y));
          }
        }
        state.depth--;
        state.inlining.delete(name);
        return result;
      }
      if (use.k === 'builtin' && !use.b.lazy && n.args.length === 1) {
        const a0 = compileNum2(n.args[0], env, locals, row, state);
        return a0 ? compileNum2Builtin1(name, a0, env, state) : null;
      }
      return null;
    }
    case 'bin': {
      if (n.op === '^') {
        const re = rewritePower(n.a, n.b, env, locals);
        if (re) return compileNum2(re, env, locals, row, state);
        if (isConstantE(n.a, env, locals)) {
          const b = compileNum2(n.b, env, locals, row, state);
          return b ? (x, y) => Math.exp(b(x, y)) : null;
        }
        const a = compileNum2(n.a, env, locals, row, state);
        if (!a) return null;
        const exp = literalNum(n.b);
        if (exp !== null) {
          if (exp === 0) return (x, y) => { const v = a(x, y); return v === v ? 1 : NaN; };
          if (exp === 1) return a;
          if (exp === 2) return (x, y) => { const v = a(x, y); return v * v; };
          if (exp === 3) return (x, y) => { const v = a(x, y); return v * v * v; };
          if (exp === 4) return (x, y) => { const v = a(x, y), v2 = v * v; return v2 * v2; };
          if (exp === 0.5) return (x, y) => { const v = a(x, y); return v < 0 ? NaN : Math.sqrt(v); };
          if (Number.isInteger(exp)) {
            return exp < 0
              ? (x, y) => { const v = a(x, y); return v === 0 ? NaN : Math.pow(v, exp); }
              : (x, y) => Math.pow(a(x, y), exp);
          }
        }
        const b = compileNum2(n.b, env, locals, row, state);
        if (!b) return null;
        return (x, y) => {
          const base = a(x, y), e = b(x, y);
          if (base === 0 && e < 0) return NaN;
          if (base < 0 && !Number.isInteger(e)) return oddRootOf(e) !== null ? -Math.pow(-base, e) : NaN;
          return Math.pow(base, e);
        };
      }
      if ((n.op === '+' || n.op === '-') && percentOperand(n.b, env.settings)) return null;
      const cA = literalNum(n.a), cB = literalNum(n.b);
      if (cA !== null && cB === null) {
        const b = compileNum2(n.b, env, locals, row, state);
        if (!b) return null;
        switch (n.op) {
          case '+': return (x, y) => cA + b(x, y);
          case '-': return (x, y) => cA - b(x, y);
          case '*': return (x, y) => cA * b(x, y);
          case '/': return (x, y) => { const d = b(x, y); return d === 0 ? NaN : cA / d; };
          default: return null;
        }
      }
      if (cB !== null && cA === null) {
        const a = compileNum2(n.a, env, locals, row, state);
        if (!a) return null;
        switch (n.op) {
          case '+': return (x, y) => a(x, y) + cB;
          case '-': return (x, y) => a(x, y) - cB;
          case '*': return (x, y) => a(x, y) * cB;
          case '/': return cB === 0 ? () => NaN : (x, y) => a(x, y) / cB;
          default: return null;
        }
      }
      const a = compileNum2(n.a, env, locals, row, state);
      const b = compileNum2(n.b, env, locals, row, state);
      if (!a || !b) return null;
      switch (n.op) {
        case '+': return (x, y) => a(x, y) + b(x, y);
        case '-': return (x, y) => a(x, y) - b(x, y);
        case '*': return (x, y) => a(x, y) * b(x, y);
        case '/': return (x, y) => { const d = b(x, y); return d === 0 ? NaN : a(x, y) / d; };
        default: return null;
      }
    }
    case 'rel': {
      if (n.ops.includes('~')) return null;
      const items: Num2[] = [];
      for (const it of n.items) {
        const c = compileNum2(it, env, locals, row, state);
        if (!c) return null;
        items.push(c);
      }
      const ops = n.ops;
      return (x, y) => {
        let left = items[0](x, y);
        if (left !== left) return NaN;
        for (let k = 0; k < ops.length; k++) {
          const right = items[k + 1](x, y);
          if (right !== right) return NaN;
          let ok = false;
          switch (ops[k]) {
            case '<': ok = left < right; break;
            case '>': ok = left > right; break;
            case '<=': ok = left <= right; break;
            case '>=': ok = left >= right; break;
            case '=': ok = left === right || (Number.isFinite(left) && Number.isFinite(right) && Math.abs(left - right) <= 1e-12 * Math.max(1, Math.abs(left), Math.abs(right))); break;
            case '!=': ok = !(left === right || (Number.isFinite(left) && Number.isFinite(right) && Math.abs(left - right) <= 1e-12 * Math.max(1, Math.abs(left), Math.abs(right)))); break;
          }
          if (!ok) return 0;
          left = right;
        }
        return 1;
      };
    }
    default:
      return null;
  }
}

function compileGeneric(n: Node, env: Env, locals: string[], row: number): Fn {
  switch (n.k) {
    case 'num': {
      const v = n.v;
      return () => v;
    }
    case 'str': {
      const v = text(n.s);
      return () => v;
    }
    case 'id':
      return compileId(n.name, env, locals, row);
    case 'un': {
      const a = compile(n.a, env, locals, row);
      return (s) => {
        const v = a(s);
        return typeof v === 'number' ? -v : negate(v);
      };
    }
    case 'bin': {
      if (n.op === '^') {
        const re = rewritePower(n.a, n.b, env, locals);
        if (re) return compile(re, env, locals, row);
        // e^x through Math.exp: Math.pow(Math.E, x) starts from a rounded e, so e^100 lost its 15th digit.
        if (isConstantE(n.a, env, locals)) {
          const b = compile(n.b, env, locals, row);
          return (s) => { const y = b(s); return typeof y === 'number' ? Math.exp(y) : arith('^', Math.E, y); };
        }
      }
      const a = compile(n.a, env, locals, row);
      // a ± b% on the iPhone's terms: a ± (a·b)/100, in that order, so 80 + 15% is exactly 92.
      const pct = n.op === '+' || n.op === '-' ? percentOperand(n.b, env.settings) : null;
      if (pct) {
        const p = compile(pct, env, locals, row);
        const op = n.op as '+' | '-';
        return (s) => {
          const x = a(s), y = p(s);
          env.note(percentNote(op, x, y));
          if (typeof x === 'number' && typeof y === 'number') { const d = (x * y) / 100; return op === '+' ? x + d : x - d; }
          return arith(op, x, arith('/', arith('*', x, y), 100));
        };
      }
      const b = compile(n.b, env, locals, row);
      switch (n.op) {
        case '+': return (s) => { const x = a(s), y = b(s); return typeof x === 'number' && typeof y === 'number' ? x + y : arith('+', x, y); };
        case '-': return (s) => { const x = a(s), y = b(s); return typeof x === 'number' && typeof y === 'number' ? x - y : arith('-', x, y); };
        case '*': return (s) => { const x = a(s), y = b(s); return typeof x === 'number' && typeof y === 'number' ? x * y : arith('*', x, y); };
        case '/': return (s) => { const x = a(s), y = b(s); return typeof x === 'number' && typeof y === 'number' && y !== 0 ? x / y : arith('/', x, y); };
        case '^': return (s) => {
          const x = a(s), y = b(s);
          if (typeof x === 'number' && typeof y === 'number') {
            if (x < 0 && !Number.isInteger(y)) {
              if (oddRootOf(y) !== null) return -Math.pow(-x, y);
              if (env.settings.complex) return arith('^', { t: 'complex', re: x, im: 0 }, y);
            } else if (x !== 0 || y >= 0) {
              // Same as arith: a non-negative base or a whole exponent can't give a non-real result.
              return Math.pow(x, y);
            }
          }
          return arith('^', x, y);
        };
        case 'nCr': return (s) => nCr(num(a(s), 'n'), num(b(s), 'r'));
        case 'nPr': return (s) => nPr(num(a(s), 'n'), num(b(s), 'r'));
      }
      break;
    }
    case 'post': {
      const a = compile(n.a, env, locals, row);
      switch (n.op) {
        case '!': return (s) => mapNum(a(s), factorial, '!');
        case '%': return (s) => mapNum(a(s), (x) => x / 100, '%');
        case '°': return (s) => mapNum(a(s), (x) => (env.settings.deg ? x : (x * Math.PI) / 180), '°');
      }
      break;
    }
    case 'call':
      return compileCall(n, env, locals, row);
    case 'abs': {
      const a = compile(n.a, env, locals, row);
      const abs = BUILTINS.abs.fn!;
      return (s) => { const v = a(s); return typeof v === 'number' ? Math.abs(v) : abs([v], env); };
    }
    case 'point': {
      const items = n.items.map((it) => compile(it, env, locals, row));
      return (s) => point(items.map((f) => num(f(s), 'Point coordinate')));
    }
    case 'vec': {
      const items = n.items.map((it) => compile(it, env, locals, row));
      return (s) => vector(items.map((f) => num(f(s), 'Vector component')));
    }
    case 'list': {
      const items = n.items.map((it) => compile(it, env, locals, row));
      return (s) => list(items.map((f) => f(s)));
    }
    case 'bracket': {
      const items = n.items.map((it) => compile(it, env, locals, row));
      return (s) => bracketValue(items.map((f) => f(s)));
    }
    case 'piece': {
      const br = n.branches.map((b) => ({
        cond: b.cond ? compile(b.cond, env, locals, row) : null,
        val: b.val ? compile(b.val, env, locals, row) : null,
      }));
      return (s) => {
        for (const b of br) {
          if (!b.cond) return b.val!(s);
          if (truthy(b.cond(s))) return b.val ? b.val(s) : 1;
        }
        return NaN;
      };
    }
    case 'rel': {
      const items = n.items.map((it) => compile(it, env, locals, row));
      const ops = n.ops;
      return (s) => {
        let left = items[0](s);
        for (let k = 0; k < ops.length; k++) {
          const right = items[k + 1](s);
          if (!compare(ops[k], left, right)) return 0;
          left = right;
        }
        return 1;
      };
    }
  }
  return fail('Internal error: unknown expression');
}

function bracketValue(items: Value[]): Value {
  switch (bracketKind(items.map((v) => (typeof v === 'number' ? 'number' : v.t)))) {
    case 'empty': return fail('Empty brackets');
    case 'vector': return vector(items as number[]);
    case 'matrix': {
      const rows = (items as { c: number[] }[]).map((v) => v.c);
      const w = rows[0].length;
      if (rows.some((r) => r.length !== w)) fail('Every matrix row needs the same number of entries');
      return matrix(rows);
    }
    case 'points': return list(items);
    case 'mixed': return fail(`Can't put a ${typeName(items.find((v) => typeof v !== 'number')!)} inside [ ]. Use [[1,2],[3,4]] for matrices`);
  }
}
