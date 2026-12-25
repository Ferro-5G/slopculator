// The canvas sheet, shared by every front end: which lines feed which (wires), the order a slider's pulse reaches them,
// where a new block goes on a wide canvas, the lanes wires take down a phone's gutter, what the composer's enter does,
// and the first run's example and hints. No DOM here; the platforms draw what these decide.
import { children, lettersOf, isGraphVar } from '../engine/ast';
import { BUILTINS, CONSTANTS } from '../engine/builtins';
import { lineDefines, type RowInput, type RowResult } from '../engine/document';
import { canonicalName, isIdentifier } from '../engine/lexer';
import { Lru } from '../engine/memo';
import { isHeading, parse, type Node } from '../engine/parser';
import { fitParams, portReads, rowPorts } from './ports';

/** The id the graph block goes by in wires, pulses and the phone's column. A row id never takes this form. */
export const GRAPH_BLOCK = '#graph';
/**
 * The example's own small graph, inside its frame. The example's curves draw there and never on the sheet's graph, so
 * the person's graph only ever holds their own lines.
 */
export const EXAMPLE_GRAPH = '#example-graph';

export interface Point { x: number; y: number }
export interface Size { w: number; h: number }
export interface Rect extends Point, Size {}

/**
 * A line feeding another: `from` defines `name` and `to` uses it. A line that draws feeds the graph block, with no name.
 * `fromPort`: the wire reads one of `from`'s results (src/ui/ports.ts), as A.h reads a state's enthalpy, and leaves
 * from that result's port.
 */
export interface Wire { from: string; to: string; name: string; fromPort?: string; toPin?: number }
export const wireKey = (w: Omit<Wire, 'name'>): string => `${w.from}${w.fromPort ? `.${w.fromPort}` : ''}>${w.to}${w.toPin === undefined ? '' : `@${w.toPin}`}`;

type Expr = Extract<RowInput, { kind: 'expr' }>;
/** A sheet's row as the canvas sees it: the engine's input, and whether it belongs to the first run's example. */
export type CanvasRow = RowInput & { example?: boolean };
const isExpr = (r: RowInput): r is Expr => r.kind === 'expr';
/** Blank lines and headings never take part: there's nothing to wire. */
const isBlank = (r: RowInput): boolean => r.kind === 'expr' && (!r.text.trim() || isHeading(r.text));

const parsedTreeCache = new Lru<string, Node | null>(2048);

function tree(text: string): Node | null {
  const hit = parsedTreeCache.get(text);
  if (hit !== undefined) return hit;
  let parsed: Node | null = null;
  try {
    parsed = parse(text);
  } catch {
    parsed = null;
  }
  parsedTreeCache.set(text, parsed);
  return parsed;
}

/** A function definition's inputs are its own: f(x) = x² doesn't use another line's x. */
export function localNames(n: Node): Set<string> {
  if (n.k === 'rel' && n.ops?.[0] === '=' && n.items[0]?.k === 'call') return new Set(n.items[0].args.flatMap((a) => (a.k === 'id' ? [a.name] : [])));
  return new Set();
}

/**
 * Which row defines each name on a sheet: variables, functions, sliders, table columns, and line letters when line
 * letters are on. A name defined twice has no source.
 */
export function sheetDefiners(rows: readonly CanvasRow[], results: readonly (RowResult | undefined)[], opts: { lineNames?: boolean } = {}): Map<string, string> {
  const definer = new Map<string, string>();
  const duplicates = new Set<string>();
  const define = (name: string, id: string) => {
    if (definer.has(name)) duplicates.add(name);
    else definer.set(name, id);
  };
  rows.forEach((row, k) => {
    if (row.kind === 'table') {
      for (const c of row.columns) {
        const header = canonicalName(c.header.trim());
        if (isIdentifier(header) && !isGraphVar(header)) define(header, row.id);
      }
      return;
    }
    const r = results[k];
    const name = r?.defines ?? r?.slider?.name ?? lineDefines(row.text);
    if (name) define(name, row.id);
    // A fit defines its unknowns: y1 ~ m x1 + b defines m and b.
    if (rowPorts(row, r)?.kind === 'fit' && r?.value && typeof r.value === 'object' && r.value.t === 'record') for (const p of fitParams(r.value)) if (!definer.has(p)) definer.set(p, row.id);
    if (opts.lineNames && r?.lineName && !definer.has(r.lineName)) definer.set(r.lineName, row.id);
  });
  for (const name of duplicates) definer.delete(name);
  return definer;
}

/**
 * The sheet's names a tree reads, the way the engine resolves them: a word that isn't a name reads as its letters when
 * each one is defined (kx is k·x). `ans` is kept as itself; x, y, constants, `locals` (a function's own inputs), and
 * variables bound inside sum/prod/integral/deriv/seq/for/with aren't sheet names.
 */
export function namesRead(n: Node, isDefined: (name: string) => boolean, locals: ReadonlySet<string> = new Set()): string[] {
  const out = new Set<string>();
  const record = (name: string, bound: ReadonlySet<string>) => {
    if (bound.has(name) || isGraphVar(name)) return;
    if (name === 'ans' || isDefined(name)) { out.add(name); return; }
    if (name in CONSTANTS) return;
    for (const ch of lettersOf(name, (c) => isGraphVar(c) || isDefined(c) || c in CONSTANTS) ?? []) {
      if (isDefined(ch) && !bound.has(ch)) out.add(ch);
    }
  };
  const walk = (node: Node, bound: ReadonlySet<string>): void => {
    if (node.k === 'id') {
      record(node.name, bound);
      return;
    }
    if (node.k === 'call') {
      record(node.name, bound);
      if (node.base) walk(node.base, bound);
      const b = !isDefined(node.name) && !bound.has(node.name) ? BUILTINS[node.name] : undefined;
      const binds = !!b?.binds && node.args.length >= 2 && node.args[1].k === 'id'
        && ((node.name !== 'sum' && node.name !== 'prod') || node.args.length === 4);
      if (binds) {
        const inner = new Set(bound);
        inner.add((node.args[1] as { name: string }).name);
        walk(node.args[0], inner);
        if (b.readsBound && node.args.length === 2) walk(node.args[1], bound);
        for (let i = 2; i < node.args.length; i++) walk(node.args[i], bound);
        return;
      }
      for (const a of node.args) walk(a, bound);
      return;
    }
    for (const c of children(node)) walk(c, bound);
  };
  walk(n, locals);
  return [...out];
}

/**
 * Every wire on a sheet. A line is wired from each line that defines a name it reads (see sheetDefiners and
 * namesRead). `ans` is wired from the last earlier answer. A line with something drawn, and not hidden, is wired to the
 * graph it draws on: the example's own graph for the example's lines, the sheet's graph block for every other line.
 */
export type PinInspector = (
  row: RowInput,
  result: RowResult | undefined,
) => { inputs: readonly { index: number; wiredFrom: { rowId: string; name: string; fromPort?: string } | null }[]; tree?: Node | null } | null;

export function sheetWires(rows: readonly CanvasRow[], results: readonly (RowResult | undefined)[], opts: { lineNames?: boolean; inspectPins?: PinInspector; definers?: ReadonlyMap<string, string> } = {}): Wire[] {
  const definer = opts.definers ?? sheetDefiners(rows, results, opts);
  const inspect = opts.inspectPins ?? null;
  const out: Wire[] = [];
  const seen = new Set<string>();
  const add = (from: string, to: string, name: string, fromPort?: string, toPin?: number) => {
    if (from === to) return;
    const key = wireKey({ from, to, fromPort, toPin });
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ from, to, name, ...(fromPort ? { fromPort } : {}), ...(toPin === undefined ? {} : { toPin }) });
  };
  const index = new Map(rows.map((r, k) => [r.id, k]));
  const definerOf = (name: string) => {
    const id = definer.get(name), k = id === undefined ? undefined : index.get(id);
    return k === undefined ? null : { row: rows[k], result: results[k] };
  };
  const fnCache = new Map<string, boolean>();
  const isFunction = (name: string) => {
    const hit = fnCache.get(name);
    if (hit !== undefined) return hit;
    const d = definerOf(name);
    let res = false;
    if (d && d.row.kind === 'expr') {
      const t = tree(d.row.text);
      res = !!t && t.k === 'rel' && t.items[0]?.k === 'call';
    }
    fnCache.set(name, res);
    return res;
  };
  let lastAnswer: string | undefined;
  rows.forEach((row, k) => {
    const above = lastAnswer;
    const result = results[k];
    if (!result?.error && result?.value !== undefined) lastAnswer = row.id;
    if (!isExpr(row) || isBlank(row)) return;
    const inspected = inspect?.(row, results[k]);
    for (const pin of inspected?.inputs ?? []) {
      const source = pin.wiredFrom;
      if (!source || source.rowId === row.id) continue;
      add(source.rowId, row.id, source.name, source.fromPort, pin.index);
      // Keep legacy dependencies that have no pin, such as the definition of a called function.
      seen.add(wireKey({ from: source.rowId, to: row.id, fromPort: source.fromPort }));
    }
    const n = inspected?.tree !== undefined ? inspected.tree : tree(row.text);
    if (n) {
      const own = results[k]?.defines ?? lineDefines(row.text);
      // Reads of one result (A.h, mean(data), a fit's m) wire from that result's port.
      const pr = portReads(n, definerOf, isFunction);
      for (const r of pr.reads) if (r.name !== own) add(definer.get(r.name)!, row.id, r.name, r.port);
      for (const name of namesRead(n, (m) => definer.has(m), localNames(n))) {
        if (name === own) continue;
        // Every mention goes through a port, or it's only a field after a dot: no wire from the block as a whole.
        if ((pr.consumed.get(name) ?? 0) > 0 && pr.consumed.get(name) === pr.mentions.get(name)) continue;
        if (pr.fields.has(name) && !pr.mentions.has(name)) continue;
        if (name === 'ans') {
          if (above) add(above, row.id, 'ans');
          continue;
        }
        add(definer.get(name)!, row.id, name);
      }
    }
    if ((results[k]?.graph.length ?? 0) > 0 && !row.hidden) add(row.id, graphOf(row), '');
  });
  for (const [k, row] of rows.entries()) if (row.kind === 'table' && (results[k]?.graph.length ?? 0) > 0 && !row.hidden) add(row.id, graphOf(row), '');
  return out;
}

/** Which graph a row draws on. */
export const graphOf = (row: { example?: boolean }): string => (isExampleRow(row) ? EXAMPLE_GRAPH : GRAPH_BLOCK);
/** Whether a row's curves belong on the sheet's graph (every front end's main graph), rather than the example's. */
export const onSheetGraph = (row: { example?: boolean }): boolean => !isExampleRow(row);

function wiresBy(wires: readonly Wire[], end: 'from' | 'to'): Map<string, Wire[]> {
  const groups = new Map<string, Wire[]>();
  for (const wire of wires) {
    const key = wire[end];
    const group = groups.get(key);
    if (group) group.push(wire);
    else groups.set(key, [wire]);
  }
  return groups;
}

/** The lines a change to `from` reaches, nearest first: hop 1 reads it directly, hop 2 reads one of those, and so on. */
export function pulseOrder(wires: readonly Wire[], from: string): { id: string; hop: number }[] {
  const out: { id: string; hop: number }[] = [];
  const seen = new Set([from]);
  const outgoing = wiresBy(wires, 'from');
  let frontier = [from];
  for (let hop = 1; frontier.length; hop++) {
    const next: string[] = [];
    for (const id of frontier) for (const w of outgoing.get(id) ?? []) {
      if (seen.has(w.to)) continue;
      seen.add(w.to);
      next.push(w.to);
      out.push({ id: w.to, hop });
    }
    frontier = next;
  }
  return out;
}
/** How long a pulse takes to cross one wire, in ms. */
export const PULSE_HOP_MS = 90;

const overlaps = (a: Rect, b: Rect, gap: number): boolean =>
  a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
const snap = (v: number, grid: number) => Math.round(v / grid) * grid;

/** Room kept between blocks on a wide canvas, and the grid they snap to. */
export const BLOCK_GAP = 24;
export const BLOCK_GRID = 8;

/**
 * Where a new block goes on a wide canvas: to the right of what it uses, else under it, else the first free spot in
 * view (down the first column, then the next), else under everything. It never overlaps a block and sits on the grid.
 */
export function placeBlock(existing: readonly Rect[], size: Size, uses: readonly Rect[], view: Rect, gap = BLOCK_GAP, grid = BLOCK_GRID): Point {
  const free = (p: Point) => !existing.some((b) => overlaps({ ...p, ...size }, b, gap - 1));
  const inView = (p: Point) => p.x >= view.x && p.y >= view.y && p.x + size.w <= view.x + view.w && p.y + size.h <= view.y + view.h;
  const at = (x: number, y: number): Point => ({ x: snap(x, grid), y: snap(y, grid) });
  const near: Point[] = [];
  if (uses.length) {
    const right = uses.reduce((a, b) => (b.x + b.w > a.x + a.w ? b : a));
    const low = uses.reduce((a, b) => (b.y + b.h > a.y + a.h ? b : a));
    near.push(at(right.x + right.w + gap * 2, right.y), at(low.x, low.y + low.h + gap));
    // Further down the column under what it uses, before giving up on being near it.
    for (let y = low.y + low.h + gap; y < low.y + low.h + 20 * (size.h + gap); y += grid) near.push(at(low.x, y));
  }
  let outside: Point | undefined;
  if (uses.length) {
    // Beside what it uses and in view first; beside it out of view only when nothing in view is free.
    const spot = near.find((p) => free(p) && inView(p));
    if (spot) return spot;
    outside = near.slice(0, 2).find(free);
  }
  const step = Math.max(grid, Math.round(Math.min(size.w, size.h) / 4 / grid) * grid);
  for (let x = view.x + gap; x + size.w <= view.x + view.w - gap; x += step) {
    for (let y = view.y + gap; y + size.h <= view.y + view.h - gap; y += step) {
      const p = at(x, y);
      if (free(p)) return p;
    }
  }
  if (outside) return outside;
  const bottom = existing.reduce((m, b) => Math.max(m, b.y + b.h), view.y);
  return at(view.x + gap, bottom + gap);
}

/** The least room settling leaves between two blocks that collided. */
export const SETTLE_GAP = 16;

/**
 * Moves blocks so none overlaps another. Units are taken in order: the first keeps its place, and each later one keeps
 * its place if nothing settled so far is within `gap` of it, else moves the shortest distance (on the grid, with up and
 * left counting extra) to where nothing is. A unit can be one block or a group, such as the example's frame, which moves as one. Returns each unit's
 * new top-left corner.
 */
export function settleBlocks(units: readonly { id: string; rect: Rect }[], gap = SETTLE_GAP, grid = BLOCK_GRID): Map<string, Point> {
  const out = new Map<string, Point>();
  if (units.length <= 1) {
    for (const { id, rect } of units) out.set(id, { x: rect.x, y: rect.y });
    return out;
  }
  // Fast sweep-line check: when no two blocks are within `gap`, every block keeps its place in O(N log N).
  const byX = units.map((u) => u.rect).sort((a, b) => a.x - b.x);
  let hasOverlap = false;
  outer: for (let i = 0; i < byX.length; i++) {
    const a = byX[i];
    const limitX = a.x + a.w + gap;
    for (let j = i + 1; j < byX.length; j++) {
      const b = byX[j];
      if (b.x >= limitX) break;
      if (a.y < b.y + b.h + gap && b.y < a.y + a.h + gap) { hasOverlap = true; break outer; }
    }
  }
  if (!hasOverlap) {
    for (const { id, rect } of units) out.set(id, { x: rect.x, y: rect.y });
    return out;
  }

  const settled: Rect[] = [];
  const CELL = 256;
  const gridCells = new Map<number, Rect[]>();
  const cellKey = (cx: number, cy: number) => cx * 131072 + cy;
  const insertSettled = (r: Rect) => {
    settled.push(r);
    const x0 = Math.floor((r.x - gap) / CELL), x1 = Math.floor((r.x + r.w + gap) / CELL);
    const y0 = Math.floor((r.y - gap) / CELL), y1 = Math.floor((r.y + r.h + gap) / CELL);
    for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
      const k = cellKey(cx, cy);
      let arr = gridCells.get(k);
      if (!arr) { arr = []; gridCells.set(k, arr); }
      arr.push(r);
    }
  };
  const up = (v: number) => Math.ceil(v / grid - 1e-9) * grid;
  const down = (v: number) => Math.floor(v / grid + 1e-9) * grid;
  for (const { id, rect: r } of units) {
    const clear = (dx: number, dy: number): boolean => {
      const rx = r.x + dx, ry = r.y + dy, rw = r.w, rh = r.h;
      const x0 = Math.floor(rx / CELL), x1 = Math.floor((rx + rw) / CELL);
      const y0 = Math.floor(ry / CELL), y1 = Math.floor((ry + rh) / CELL);
      for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
        const arr = gridCells.get(cellKey(cx, cy));
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) {
          const o = arr[i];
          if (rx < o.x + o.w + gap && o.x < rx + rw + gap && ry < o.y + o.h + gap && o.y < ry + rh + gap) return false;
        }
      }
      return true;
    };
    let best: Point = { x: 0, y: 0 };
    if (!clear(0, 0)) {
      // Every move worth trying lines one edge up with a settled block's edge, a gap away, in x, in y, or both.
      const dxs = new Set([0]), dys = new Set([0]);
      for (const o of settled) {
        dxs.add(up(o.x + o.w + gap - r.x)).add(down(o.x - gap - r.w - r.x));
        dys.add(up(o.y + o.h + gap - r.y)).add(down(o.y - gap - r.h - r.y));
      }
      let d = Infinity;
      for (const dy of dys) for (const dx of dxs) {
        // A move up or left costs more: it can take a block under the top bar or out of view, and down or right keeps
        // the order the sheet reads in.
        const dist = Math.hypot(dx < 0 ? dx * 1.5 : dx, dy < 0 ? dy * 1.5 : dy);
        if (dist < d && clear(dx, dy)) { d = dist; best = { x: dx, y: dy }; }
      }
    }
    const at = { x: r.x + best.x, y: r.y + best.y, w: r.w, h: r.h };
    insertSettled(at);
    out.set(id, { x: at.x, y: at.y });
  }
  return out;
}

/** The example's frame round its blocks: `pad` at the sides and foot, `top` above for its Clear example band. */
export function exampleFrameRect(members: readonly Rect[], pad: number, top: number): Rect | null {
  const b = boundsOf(members);
  return b && { x: b.x - pad, y: b.y - top, w: b.w + 2 * pad, h: b.h + top + pad };
}
/** The example's own graph on a wide canvas, and how far under its lowest block it sits. */
export const EXAMPLE_GRAPH_SIZE: Size = { w: 330, h: 196 };
export const EXAMPLE_GRAPH_GAP = 24;

/**
 * What a block is, for the wide canvas's layout: the mockup's columns. Sliders and the lines that draw go down the
 * left with figure blocks (src/ui/figures.ts) among them, each under the slider it reads, as the mockup puts the unit
 * circle; the graph sits in the middle, and values go down the right. The example (a slider, its curve and its own graph, framed) is one unit at the top of the lines column.
 */
export type FlowKind = 'slider' | 'line' | 'value' | 'example' | 'figure';
export interface FlowBlock {
  id: string;
  kind: FlowKind;
  size: Size;
  /** Where the person dragged it: it stays. */
  pinned?: Point;
  /** Room kept under it, left-aligned, BELOW_GAP down: a line's open steps. It never moves the block itself. */
  below?: Size;
}
/** Between a block and the room kept under it. */
export const BELOW_GAP = 26;
/** The key of the room kept under a block, in flowLayout's result. */
export const belowKey = (id: string): string => `${id}#below`;
export interface FlowOptions {
  /** Top-left of the first column. */
  origin: Point;
  /** Between columns, and between blocks in a column. */
  colGap: number;
  rowGap: number;
  /** The sheet's graph, if it shows: its own column between the lines and the values, unless it was dragged. */
  graph?: { id: string; size: Size; pinned?: Point } | null;
  /** The lowest a block may reach in a column spanning x to x + w (the composer and the keys are below it). */
  bottom?: (x: number, w: number) => number;
  /** Extra room above a block that the block over it feeds, so the wire between them is long enough for its tag. */
  wireGap?: number;
  /**
   * The graph may sit at the foot of the last lines column, where there's room for it, instead of a column of its
   * own: a crowded sheet then wraps into the height beside the composer rather than one long row.
   */
  graphUnder?: boolean;
  /** Values start under the graph (or, with no graph, under the last lines column) instead of in a column past it. */
  valuesUnder?: boolean;
  /** The lowest the graph and values may reach, when it differs from the lines' (a crowded sheet on a tall screen). */
  bottomRest?: (x: number, w: number) => number;
  /**
   * How far a block steps right in its column for each level it sits below what it reads there (stepDepths), up to
   * `maxDepth` levels: Cascade's "right means depends on", as the phone's column has it (src/ui/cascade.ts).
   */
  step?: number;
  maxDepth?: number;
}
/** Columns sit a little apart, so a wire's tag usually fits on the run into a block, while a usual sheet still fits a laptop at 100%. */
export const FLOW: Pick<FlowOptions, 'origin' | 'colGap' | 'rowGap' | 'wireGap' | 'step' | 'maxDepth'> = { origin: { x: 56, y: 104 }, colGap: 64, rowGap: 18, wireGap: 40, step: 40, maxDepth: 3 };

/**
 * How deep each block sits in a column: 0 for a block that reads no block above it there, else one more than the
 * deepest block above it that it reads. A wire up the column doesn't count, so lines that read each other can't loop.
 */
export function stepDepths(ids: readonly string[], wires: readonly Wire[]): Map<string, number> {
  const incoming = wiresBy(wires, 'to');
  const at = new Map(ids.map((id, i) => [id, i]));
  const out = new Map<string, number>();
  for (const id of ids) {
    let d = 0;
    for (const w of incoming.get(id) ?? []) {
      const depth = out.get(w.from);
      if (depth !== undefined && at.get(w.from)! < at.get(id)!) d = Math.max(d, depth + 1);
    }
    out.set(id, d);
  }
  return out;
}

export interface PreparedFlow {
  free: readonly FlowBlock[];
  pinned: readonly Rect[];
  pinnedOut: readonly (readonly [string, Rect])[];
  example: readonly FlowBlock[];
  lines: readonly FlowBlock[];
  values: readonly FlowBlock[];
  outgoing: ReadonlyMap<string, Wire[]>;
  lineDepths: ReadonlyMap<string, number> | null;
  valueDepths: ReadonlyMap<string, number> | null;
  hasPinned: boolean;
}

/** Precompute flow groupings and column step-depths once across repeated scale trials. */
export function prepareFlow(blocks: readonly FlowBlock[], wires: readonly Wire[], opts: Pick<FlowOptions, 'graph' | 'step'>): PreparedFlow {
  const pinned: Rect[] = [];
  const pinnedOut: (readonly [string, Rect])[] = [];
  const free: FlowBlock[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.pinned) {
      const r = { ...b.pinned, ...b.size };
      pinnedOut.push([b.id, r]);
      pinned.push(r);
      if (b.below) {
        const rb = { x: b.pinned.x, y: b.pinned.y + b.size.h + BELOW_GAP, ...b.below };
        pinnedOut.push([belowKey(b.id), rb]);
        pinned.push(rb);
      }
    } else free.push(b);
  }
  const g = opts.graph;
  if (g?.pinned) {
    const gr = { ...g.pinned, ...g.size };
    pinnedOut.push([g.id, gr]);
    pinned.push(gr);
  }
  const byId = new Map<string, FlowBlock>();
  const order = new Map<string, number>();
  for (let k = 0; k < free.length; k++) {
    byId.set(free[k].id, free[k]);
    order.set(free[k].id, k);
  }
  const outgoing = wiresBy(wires, 'from');
  const slidersBefore = new Map<string, FlowBlock[]>();
  const attached = new Set<FlowBlock>();
  for (let i = 0; i < free.length; i++) {
    const b = free[i];
    if (b.kind !== 'slider') continue;
    const ws = outgoing.get(b.id);
    if (!ws) continue;
    const uses: string[] = [];
    const leftUses: string[] = [];
    for (let j = 0; j < ws.length; j++) {
      const target = byId.get(ws[j].to);
      if (!target || target.kind === 'example' || target.kind === 'slider') continue;
      uses.push(target.id);
      if (target.kind === 'line' || target.kind === 'figure') leftUses.push(target.id);
    }
    const pick = leftUses.length ? leftUses : uses;
    if (pick.length) {
      if (pick.length > 1) pick.sort((p, q) => order.get(p)! - order.get(q)!);
      attached.add(b);
      const sliders = slidersBefore.get(pick[0]);
      if (sliders) sliders.push(b);
      else slidersBefore.set(pick[0], [b]);
    }
  }
  const example: FlowBlock[] = [], lines: FlowBlock[] = [], values: FlowBlock[] = [];
  for (let i = 0; i < free.length; i++) {
    const b = free[i];
    if (b.kind === 'example') { example.push(b); continue; }
    if (b.kind === 'slider') { if (!attached.has(b)) lines.push(b); continue; }
    const col = b.kind === 'line' || b.kind === 'figure' ? lines : values;
    const before = slidersBefore.get(b.id);
    if (before) for (let j = 0; j < before.length; j++) col.push(before[j]);
    col.push(b);
  }
  const leftCol = example.length ? [...example, ...lines] : lines;
  const lineDepths = opts.step && leftCol.length ? stepDepths(leftCol.map((b) => b.id), wires) : null;
  const valueDepths = opts.step && values.length ? stepDepths(values.map((b) => b.id), wires) : null;
  return { free, pinned, pinnedOut, example, lines: leftCol, values, outgoing, lineDepths, valueDepths, hasPinned: pinned.length > 0 };
}

/**
 * Where each block goes on a wide canvas, by kind, as the mockup lays a sheet out: a column of sliders and lines that
 * draw and figure blocks (the example on top, then each slider just above the first line it feeds), the graph, then a
 * column of values in the order sent (a slider that feeds only values goes above the first of them). Blocks the person
 * dragged keep their place and the rest flow around them; a column too tall for the room continues in another
 * beside it. Returns each block's rect, the graph's included (its height can shrink to the room there is).
 */
export function flowLayout(blocks: readonly FlowBlock[], wires: readonly Wire[], opts: FlowOptions, prepared?: PreparedFlow): Map<string, Rect> {
  const prep = prepared ?? prepareFlow(blocks, wires, opts);
  const out = new Map<string, Rect>();
  const pinned: Rect[] = prep.hasPinned ? [...prep.pinned] : [];
  for (let i = 0; i < prep.pinnedOut.length; i++) out.set(prep.pinnedOut[i][0], prep.pinnedOut[i][1]);
  const g = opts.graph;
  const { outgoing } = prep;
  const { origin, colGap, rowGap } = opts;
  const lowest = opts.bottom ?? (() => Infinity);
  const bottom = opts.bottomRest ?? lowest;
  const maxDepth = opts.maxDepth ?? 3;
  const step = opts.step ?? 0;
  let x = origin.x;
  /** The last column stacked: where it is, and where the next block in it would go. */
  let last: { x: number; w: number; y: number } | null = null;
  const clear = (r: Rect) => {
    for (let i = 0; i < pinned.length; i++) if (overlaps(r, pinned[i], rowGap - 1)) return false;
    return true;
  };
  /** Stacks a column from the top, past dragged blocks, continuing in a new column when it runs out of room. */
  /** `past`: where a column started under another block continues when it runs out of room (past that block). */
  const stack = (col: readonly FlowBlock[], depths: ReadonlyMap<string, number> | null, top = origin.y, past?: number, bottomFn = lowest) => {
    if (!col.length) return;
    let w = 0;
    const indents = new Int32Array(col.length);
    for (let i = 0; i < col.length; i++) {
      const b = col[i];
      const dx = step && depths && b.kind !== 'figure' && b.kind !== 'example' ? Math.min(depths.get(b.id) ?? 0, maxDepth) * step : 0;
      indents[i] = dx;
      const bw = dx + (b.below && b.below.w > b.size.w ? b.below.w : b.size.w);
      if (bw > w) w = bw;
    }
    let y = top;
    let prev: FlowBlock | null = null;
    /** The widest block in the column so far: a column that runs out of room continues just past it. */
    let colW = 0;
    // Only obstacles reaching past x can overlap this column; empty when no pinned blocks lie ahead.
    let activeObstacles: Rect[] = [];
    const refreshActive = () => {
      activeObstacles = [];
      for (let i = 0; i < pinned.length; i++) {
        const o = pinned[i];
        if (o.x + o.w + rowGap - 1 > x) activeObstacles.push(o);
      }
    };
    if (pinned.length) refreshActive();
    for (let idx = 0; idx < col.length; idx++) {
      const b = col[idx];
      // A wire straight down from the block above needs room for its tag.
      if (prev && opts.wireGap) {
        const ws = outgoing.get(prev.id);
        if (ws) {
          for (let j = 0; j < ws.length; j++) if (ws[j].to === b.id && ws[j].name) { y += opts.wireGap; break; }
        }
      }
      const dx = indents[idx];
      const bw = b.below && b.below.w > b.size.w ? b.below.w : b.size.w;
      const bh = b.below ? b.size.h + BELOW_GAP + b.below.h : b.size.h;
      for (let tries = 0; tries < 200; tries++) {
        if ((y > top || top > origin.y) && y + b.size.h > bottomFn(x, w)) {
          x = past ?? x + (colW || w) + colGap; past = undefined; y = top = origin.y; colW = 0;
          if (pinned.length) refreshActive();
          continue;
        }
        if (!activeObstacles.length) break;
        const rx = x + dx;
        let hit: Rect | undefined;
        for (let i = 0; i < activeObstacles.length; i++) {
          const o = activeObstacles[i];
          if (rx < o.x + o.w + rowGap - 1 && o.x < rx + bw + rowGap - 1 && y < o.y + o.h + rowGap - 1 && o.y < y + bh + rowGap - 1) { hit = o; break; }
        }
        if (!hit) break;
        y = hit.y + hit.h + rowGap;
      }
      out.set(b.id, { x: x + dx, y, w: b.size.w, h: b.size.h });
      if (dx + bw > colW) colW = dx + bw;
      if (prep.hasPinned) pinned.push({ x: x + dx, y, w: bw, h: bh });
      if (b.below) out.set(belowKey(b.id), { x: x + dx, y: y + b.size.h + BELOW_GAP, w: b.below.w, h: b.below.h });
      y = y + bh + rowGap;
      prev = b;
    }
    last = { x, w: colW, y };
    x += colW + colGap;
  };
  stack(prep.lines, prep.lineDepths, origin.y, undefined, lowest);
  const foot = last as { x: number; w: number; y: number } | null;
  if (g && !g.pinned && opts.graphUnder && foot) {
    // At the foot of the last lines column, at its full height or nearly, when nothing is in the way.
    const h = Math.min(g.size.h, bottom(foot.x, Math.max(foot.w, g.size.w)) - foot.y);
    const r = { x: foot.x, y: foot.y, w: g.size.w, h };
    if (h >= Math.min(g.size.h, 320) && (!prep.hasPinned || clear(r))) {
      out.set(g.id, r);
      if (prep.hasPinned) pinned.push(r);
      x = Math.max(x, foot.x + g.size.w + colGap);
      if (opts.valuesUnder) { const past = x; x = foot.x; stack(prep.values, prep.valueDepths, r.y + r.h + rowGap, past, bottom); }
      else stack(prep.values, prep.valueDepths, origin.y, undefined, bottom);
      return out;
    }
  }
  if (g && !g.pinned) {
    let y = origin.y;
    const h = Math.max(200, Math.min(g.size.h, bottom(x, g.size.w) - y));
    if (prep.hasPinned) {
      for (let tries = 0; tries < 200 && !clear({ x, y, w: g.size.w, h }); tries++) {
        const hit = pinned.find((o) => overlaps({ x, y, w: g.size.w, h }, o, rowGap - 1))!;
        if (hit.y + hit.h + rowGap + h <= bottom(x, g.size.w)) y = hit.y + hit.h + rowGap;
        else { x = hit.x + hit.w + colGap; y = origin.y; }
      }
    }
    out.set(g.id, { x, y, w: g.size.w, h });
    if (prep.hasPinned) pinned.push({ x, y, w: g.size.w, h });
    if (opts.valuesUnder) { stack(prep.values, prep.valueDepths, y + h + rowGap, x + g.size.w + colGap, bottom); return out; }
    x += g.size.w + colGap;
  } else if (opts.valuesUnder && foot && (!g || g.pinned)) {
    // No graph in the flow: the values continue under the last lines column.
    const past = x;
    x = foot.x;
    stack(prep.values, prep.valueDepths, foot.y, past, bottom);
    return out;
  }
  stack(prep.values, prep.valueDepths, origin.y, undefined, bottom);
  return out;
}

/** Spatial index over obstacle rectangles for fast orthogonal segment hit queries in routeWire. */
export interface ObstacleIndex {
  byY: readonly Rect[];
  prefMaxY: Float64Array;
  byX: readonly Rect[];
  prefMaxX: Float64Array;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export function buildObstacleIndex(obstacles: readonly Rect[]): ObstacleIndex {
  const n = obstacles.length;
  const byY = [...obstacles].sort((a, b) => a.y - b.y);
  const prefMaxY = new Float64Array(n);
  let maxEndY = -Infinity, minY = Infinity;
  for (let i = 0; i < n; i++) {
    const r = byY[i];
    if (r.y < minY) minY = r.y;
    const end = r.y + r.h;
    if (end > maxEndY) maxEndY = end;
    prefMaxY[i] = maxEndY;
  }
  const byX = [...obstacles].sort((a, b) => a.x - b.x);
  const prefMaxX = new Float64Array(n);
  let maxEndX = -Infinity, minX = Infinity;
  for (let i = 0; i < n; i++) {
    const r = byX[i];
    if (r.x < minX) minX = r.x;
    const end = r.x + r.w;
    if (end > maxEndX) maxEndX = end;
    prefMaxX[i] = maxEndX;
  }
  return { byY, prefMaxY, byX, prefMaxX, minX, maxX: maxEndX, minY, maxY: maxEndY };
}

function queryLocalObstacles(idx: ObstacleIndex, x0: number, y0: number, x1: number, y1: number, skip?: (r: Rect) => boolean): Rect[] {
  const { byY, prefMaxY } = idx;
  let lo = 0, hi = byY.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (byY[mid].y < y1) lo = mid + 1;
    else hi = mid;
  }
  const out: Rect[] = [];
  for (let i = lo - 1; i >= 0; i--) {
    if (prefMaxY[i] <= y0) break;
    const r = byY[i];
    if (r.y + r.h > y0 && r.x < x1 && r.x + r.w > x0 && (!skip || !skip(r))) out.push(r);
  }
  return out;
}

function capNearest(values: Iterable<number>, target: number, limit: number, keep: readonly number[]): number[] {
  const uniq = [...new Set(values)];
  if (uniq.length <= limit) return uniq;
  const must = new Set(keep);
  const rest = uniq.filter((v) => !must.has(v));
  rest.sort((p, q) => Math.abs(p - target) - Math.abs(q - target));
  return [...must, ...rest.slice(0, Math.max(0, limit - must.size))];
}

/**
 * A wire's path on a wide canvas: square corners (drawn rounded), leaving `a` from its right edge or foot and
 * entering `b` at its left edge or top, around every block in `obstacles`. Tries the shapes a few lanes allow and
 * keeps the shortest that crosses nothing, counting each bend; if every shape crosses something, the one that
 * crosses least. `inY` puts the end on `b`'s left edge at that height (several wires into the graph spread out), `inX`
 * spreads ends along its top the same way, and
 * `lane` nudges the lane a wire takes so wires side by side don't draw as one. `minRun` (across) and `minDrop` (down)
 * prefer routes whose run into `b` is that long, so a tag fits on it.
 */
export function routeWire(
  a: Rect,
  b: Rect,
  obstacles: readonly Rect[],
  opts: {
    inY?: number; spreadY?: number; inX?: number; lane?: number; gap?: number; minRun?: number; minDrop?: number; outY?: number;
    index?: ObstacleIndex; skip?: (r: Rect) => boolean; extra?: readonly Rect[];
  } = {},
): Point[] {
  const gap = opts.gap ?? 14, lane = opts.lane ?? 0, minRun = opts.minRun ?? 0, minDrop = opts.minDrop ?? minRun;
  const midY = (r: Rect) => r.y + Math.min(r.h / 2, 26);
  // A wire from a readout's port (outY) leaves from the port, on the block's right edge, and nowhere else.
  const port = opts.outY !== undefined;
  const inputPort = opts.inY !== undefined;
  const outR = { x: a.x + a.w, y: opts.outY ?? midY(a) }, outB = { x: a.x + 28, y: a.y + a.h }, outT = { x: a.x + 28, y: a.y };
  const inL = { x: b.x, y: opts.inY ?? opts.spreadY ?? midY(b) }, inT = { x: opts.inX ?? b.x + 28, y: b.y }, inB = { x: opts.inX ?? b.x + 28, y: b.y + b.h };
  const right = a.x + a.w, left = b.x;

  const idx = opts.index ?? (obstacles.length > 24 ? buildObstacleIndex(obstacles) : null);
  const skip = opts.skip;
  const extra = opts.extra;

  let minObsX = Math.min(a.x, b.x);
  if (idx) {
    if (idx.minX < minObsX) minObsX = idx.minX;
  } else {
    for (let i = 0; i < obstacles.length; i++) if (obstacles[i].x < minObsX) minObsX = obstacles[i].x;
  }
  if (extra) for (let i = 0; i < extra.length; i++) if (extra[i].x < minObsX) minObsX = extra[i].x;
  // Nothing runs further left than a lane just past the leftmost block: the home view keeps only that much room
  // (WIRE_MARGIN) left of the sheet, and a wire beyond it would leave the screen.
  const floorX = minObsX - WIRE_ROOM;

  const segHitsRect = (p: Point, q: Point, r: Rect, pad: number) => {
    const x0 = p.x < q.x ? p.x : q.x, x1 = p.x < q.x ? q.x : p.x;
    const y0 = p.y < q.y ? p.y : q.y, y1 = p.y < q.y ? q.y : p.y;
    return x0 < r.x + r.w + pad && x1 > r.x - pad && y0 < r.y + r.h + pad && y1 > r.y - pad;
  };

  const countHits = (p: Point, q: Point, currentHits: number, bestHits: number): number => {
    let hits = currentHits;
    if (idx) {
      if (p.y === q.y) {
        const y = p.y, x0 = p.x < q.x ? p.x : q.x, x1 = p.x < q.x ? q.x : p.x;
        const { byY, prefMaxY } = idx;
        let lo = 0, hi = byY.length;
        const yMax = y + 4, yMin = y - 4;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (byY[mid].y < yMax) lo = mid + 1;
          else hi = mid;
        }
        for (let i = lo - 1; i >= 0; i--) {
          if (prefMaxY[i] <= yMin) break;
          const o = byY[i];
          if (o.y + o.h > yMin && x0 < o.x + o.w + 4 && x1 > o.x - 4 && (!skip || !skip(o))) {
            hits++;
            if (hits > bestHits) return hits;
          }
        }
      } else if (p.x === q.x) {
        const x = p.x, y0 = p.y < q.y ? p.y : q.y, y1 = p.y < q.y ? q.y : p.y;
        const { byX, prefMaxX } = idx;
        let lo = 0, hi = byX.length;
        const xMax = x + 4, xMin = x - 4;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (byX[mid].x < xMax) lo = mid + 1;
          else hi = mid;
        }
        for (let i = lo - 1; i >= 0; i--) {
          if (prefMaxX[i] <= xMin) break;
          const o = byX[i];
          if (o.x + o.w > xMin && y0 < o.y + o.h + 4 && y1 > o.y - 4 && (!skip || !skip(o))) {
            hits++;
            if (hits > bestHits) return hits;
          }
        }
      } else {
        for (let i = 0; i < idx.byY.length; i++) {
          const o = idx.byY[i];
          if ((!skip || !skip(o)) && segHitsRect(p, q, o, 4)) {
            hits++;
            if (hits > bestHits) return hits;
          }
        }
      }
    } else {
      for (let i = 0; i < obstacles.length; i++) {
        const o = obstacles[i];
        if ((!skip || !skip(o)) && segHitsRect(p, q, o, 4)) {
          hits++;
          if (hits > bestHits) return hits;
        }
      }
    }
    if (extra) {
      for (let i = 0; i < extra.length; i++) {
        if (segHitsRect(p, q, extra[i], 4)) {
          hits++;
          if (hits > bestHits) return hits;
        }
      }
    }
    return hits;
  };

  let best: Point[] = [outR, inL];
  let bestHits = Infinity, bestShort = 1, bestCost = Infinity;

  const evaluate = (pts: Point[]) => {
    let len = 0;
    let outLeft = false;
    for (let i = 0; i < pts.length; i++) {
      if (pts[i].x < floorX) outLeft = true;
      if (i > 0) len += Math.abs(pts[i].x - pts[i - 1].x) + Math.abs(pts[i].y - pts[i - 1].y);
    }
    const cost = len + 30 * (pts.length - 2);
    // Cheap O(1) prune when we already have a clean, tag-fitting route with lower cost.
    if (bestHits === 0 && bestShort === 0 && (outLeft || cost >= bestCost)) return;
    let hits = outLeft ? 1 : 0;
    if (hits > bestHits) return;
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1], q = pts[i];
      // Never back through its own ends: only the first segment may touch a, and only the last b.
      if (i > 1 && segHitsRect(p, q, a, -1)) { hits++; if (hits > bestHits) return; }
      if (i < pts.length - 1 && segHitsRect(p, q, b, -1)) { hits++; if (hits > bestHits) return; }
      hits = countHits(p, q, hits, bestHits);
      if (hits > bestHits) return;
    }
    // The run into b, after points that don't turn are dropped, is too short for a tag.
    const t = straight(pts), p = t[t.length - 2], q = t[t.length - 1];
    const lastRun = Math.abs(q.x - p.x) + Math.abs(q.y - p.y), need = p.x === q.x ? minDrop : minRun;
    const short = need && lastRun < need ? 1 : 0;
    if (hits < bestHits || (hits === bestHits && (short < bestShort || (short === bestShort && cost < bestCost)))) {
      best = pts;
      bestHits = hits;
      bestShort = short;
      bestCost = cost;
    }
  };

  // Fast Tier 0: try the direct straight, L, and midpoint-Z routes before scanning local obstacles.
  if (b.y > a.y + a.h && !port) {
    if (!inputPort) {
      const sx = Math.max(a.x, b.x) + 28 + lane;
      if (sx <= Math.min(a.x + a.w, b.x + b.w) - 28) evaluate([{ x: sx, y: a.y + a.h }, { x: sx, y: b.y }]);
      const midY0 = Math.round((a.y + a.h + b.y) / 2) + lane;
      evaluate([outB, { x: outB.x, y: midY0 }, { x: inT.x, y: midY0 }, inT]);
    }
    if (inL.x > outB.x) evaluate([outB, { x: outB.x, y: inL.y }, inL]);
  }
  if (!inputPort && a.y > b.y + b.h) {
    if (inB.x > outR.x) evaluate([outR, { x: inB.x, y: outR.y }, inB]);
    if (!port) {
      const sx = Math.max(a.x, b.x) + 28 + lane;
      if (sx <= Math.min(a.x + a.w, b.x + b.w) - 28) evaluate([{ x: sx, y: a.y }, { x: sx, y: b.y + b.h }]);
      const midY0 = Math.round((b.y + b.h + a.y) / 2) + lane;
      evaluate([outT, { x: outT.x, y: midY0 }, { x: inB.x, y: midY0 }, inB]);
    }
  }
  if (left > right) {
    const midX0 = Math.round((right + left) / 2) + lane;
    evaluate([outR, { x: midX0, y: outR.y }, { x: midX0, y: inL.y }, inL]);
    if (minRun && left - minRun - gap > right && left - minRun - gap < left) {
      const tagX = left - minRun - gap;
      evaluate([outR, { x: tagX, y: outR.y }, { x: tagX, y: inL.y }, inL]);
    }
    if (!inputPort && inT.y > outR.y) evaluate([outR, { x: inT.x, y: outR.y }, inT]);
  }
  if (bestHits === 0 && bestShort === 0) return straight(best);

  // Local obstacles near the (a, b) corridor, plus any extra obstacles (e.g. example frame).
  const padCorridor = Math.max(minRun, 160) + gap;
  const cx0 = Math.min(a.x, b.x) - padCorridor, cx1 = Math.max(a.x + a.w, b.x + b.w) + padCorridor;
  const cy0 = Math.min(a.y, b.y) - padCorridor, cy1 = Math.max(a.y + a.h, b.y + b.h) + padCorridor;
  const localObs = idx ? queryLocalObstacles(idx, cx0, cy0, cx1, cy1, skip) : (skip ? obstacles.filter((o) => !skip(o)) : obstacles);
  const allLocal = extra?.length ? [...localObs, ...extra] : localObs;

  const ys = new Set<number>([a.y - gap, a.y + a.h + gap, b.y - gap, b.y + b.h + gap]);
  const xs = new Set<number>([right + gap, left - gap, Math.min(a.x, b.x) - gap - 8]);
  // Lanes far enough out for the run into b to carry a tag, unless that's far out past both ends.
  if (minRun && left - minRun - gap >= Math.min(a.x, b.x) - 40) xs.add(left - minRun - gap);
  for (let i = 0; i < allLocal.length; i++) {
    const o = allLocal[i];
    ys.add(o.y - gap).add(o.y + o.h + gap);
    xs.add(o.x - gap).add(o.x + o.w + gap);
  }
  if (idx && idx.byY.length > 0) {
    ys.add(idx.minY - gap).add(idx.maxY + gap);
    xs.add(idx.minX - gap).add(idx.maxX + gap);
  }

  // Tier 1: Remaining corridor Z-lanes around local obstacles.
  if (b.y > a.y + a.h && !port && !inputPort) {
    for (const ly of ys) if (ly > a.y + a.h && ly < b.y) evaluate([outB, { x: outB.x, y: ly }, { x: inT.x, y: ly }, inT]);
  }
  if (!inputPort && a.y > b.y + b.h && !port) {
    for (const ly of ys) if (ly > b.y + b.h && ly < a.y) evaluate([outT, { x: outT.x, y: ly }, { x: inB.x, y: ly }, inB]);
  }
  if (left > right) {
    const mids = new Set<number>();
    for (const x of xs) if (x > right && x < left) mids.add(x);
    for (let i = 0; i < allLocal.length; i++) {
      const o = allLocal[i];
      if (o.x + o.w > right && o.x + o.w < left && left - (o.x + o.w) >= 10) mids.add(Math.round((o.x + o.w + left) / 2));
    }
    for (const lx of mids) evaluate([outR, { x: lx, y: outR.y }, { x: lx, y: inL.y }, inL]);
  }

  // Immediate early exit when a clean direct/L/Z route was found.
  if (bestHits === 0 && bestShort === 0) return straight(best);

  // Tier 2: Bounded detour lanes (local corridors + outer envelope instead of all O(N^2) pairs).
  const midTargetY = (a.y + b.y) / 2;
  const mustYs = [a.y - gap, a.y + a.h + gap, b.y - gap, b.y + b.h + gap];
  if (idx && idx.byY.length > 0) mustYs.push(idx.minY - gap, idx.maxY + gap);
  const detourYs = capNearest(ys, midTargetY, 24, mustYs);

  // Round the outside: out of the right edge, along a lane above or below, down the left of b into its left edge.
  const runs = minRun ? [gap, minRun + gap] : [gap];
  const x1 = right + gap + lane;
  for (let i = 0; i < detourYs.length; i++) {
    const ly = detourYs[i];
    for (let j = 0; j < runs.length; j++) {
      const run = runs[j];
      const x2 = (left > x1 + run - gap ? left : Math.min(left, a.x)) - run - Math.abs(lane);
      evaluate([outR, { x: x1, y: outR.y }, { x: x1, y: ly }, { x: x2, y: ly }, { x: x2, y: inL.y }, inL]);
    }
  }

  if (!port) {
    const minLeft = Math.min(a.x, left);
    const leftXs: number[] = [];
    for (const lx of xs) if (lx < minLeft) leftXs.push(lx);
    const mustLeft = [Math.min(a.x, b.x) - gap - 8];
    if (minRun && left - minRun - gap >= Math.min(a.x, b.x) - 40) mustLeft.push(left - minRun - gap);
    const boundedLeft = capNearest(leftXs, minLeft, 16, mustLeft.filter((x) => x < minLeft));
    const ay = midY(a);
    for (let i = 0; i < boundedLeft.length; i++) {
      const lx = boundedLeft[i];
      evaluate([{ x: a.x, y: ay }, { x: lx, y: ay }, { x: lx, y: inL.y }, inL]);
    }
  }

  // Round the right and down into b's top, near its right end (a wire from straight above takes the left end).
  if (!inputPort) {
    const inTR = { x: b.x + b.w - 28 - (opts.inX === undefined ? 0 : opts.inX - (b.x + 28)), y: b.y };
    const midYsAll: number[] = [];
    for (const ly of ys) if (ly < b.y && ly > a.y + a.h) midYsAll.push(ly);
    if (midYsAll.length) {
      const mustMidY = [a.y + a.h + gap, b.y - gap].filter((y) => y < b.y && y > a.y + a.h);
      const boundedMidY = capNearest(midYsAll, (a.y + a.h + b.y) / 2, 12, mustMidY);
      const outerAll: number[] = [right + gap + lane, Math.max(right, b.x + b.w) + gap + lane];
      for (const x of xs) if (x > right) outerAll.push(x);
      const mustOuter = [right + gap + lane, Math.max(right, b.x + b.w) + gap + lane];
      if (idx && idx.byY.length > 0 && idx.maxX + gap > right) mustOuter.push(idx.maxX + gap);
      const boundedOuter = capNearest(outerAll, Math.max(right, b.x + b.w) + gap, 10, mustOuter);
      for (let i = 0; i < boundedMidY.length; i++) {
        const ly = boundedMidY[i];
        for (let j = 0; j < boundedOuter.length; j++) {
          const ox = boundedOuter[j];
          evaluate([outR, { x: ox, y: outR.y }, { x: ox, y: ly }, { x: inTR.x, y: ly }, inTR]);
        }
      }
    }
  }

  return straight(best);
}

/** How far left of the leftmost block a wire may run: inside the room the home view keeps there (WIRE_MARGIN). */
const WIRE_ROOM = 30;

/** An orthogonal path without the points where it doesn't turn. */
function straight(pts: readonly Point[]): Point[] {
  return pts.filter((p, i) => i === 0 || i === pts.length - 1 || !((pts[i - 1].x === p.x && p.x === pts[i + 1].x) || (pts[i - 1].y === p.y && p.y === pts[i + 1].y)));
}

/** An orthogonal path as SVG, its corners rounded. */
export function roundedPath(pts: readonly Point[], radius = 8): string {
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i - 1], c = pts[i], n = pts[i + 1];
    const r = Math.min(radius, Math.hypot(c.x - p.x, c.y - p.y) / 2, Math.hypot(n.x - c.x, n.y - c.y) / 2);
    const ux = Math.sign(c.x - p.x), uy = Math.sign(c.y - p.y), vx = Math.sign(n.x - c.x), vy = Math.sign(n.y - c.y);
    d += ` L${c.x - ux * r},${c.y - uy * r} Q${c.x},${c.y} ${c.x + vx * r},${c.y + vy * r}`;
  }
  const last = pts[pts.length - 1];
  return `${d} L${last.x},${last.y}`;
}

/** Whether every block fits on screen at 100% with no view change: inside `area` and clear of `avoid` (the keys). */
export function fitsAsIs(rects: readonly Rect[], area: Rect, avoid: readonly Rect[] = []): boolean {
  return rects.every((r) => r.x >= area.x && r.y >= area.y && r.x + r.w <= area.x + area.w && r.y + r.h <= area.y + area.h && !avoid.some((o) => overlaps(r, o, 0)));
}

/** How a wide canvas maps onto the screen: screen = world × scale + offset. */
export interface CanvasView { scale: number; dx: number; dy: number }
export const MIN_SCALE = 0.25;
export const MAX_SCALE = 2;

export function boundsOf(rects: readonly Rect[]): Rect | null {
  const n = rects.length;
  if (!n) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    const r = rects[i];
    if (r.x < x0) x0 = r.x;
    if (r.y < y0) y0 = r.y;
    const rx = r.x + r.w, ry = r.y + r.h;
    if (rx > x1) x1 = rx;
    if (ry > y1) y1 = ry;
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** The view that shows every block with `pad` around them, never zoomed in past 100%. `area` is the free part of the screen. */
export function fitAll(rects: readonly Rect[], area: Rect, pad = 48): CanvasView {
  const b = boundsOf(rects);
  if (!b) return { scale: 1, dx: area.x + pad, dy: area.y + pad };
  const scale = Math.max(MIN_SCALE, Math.min(1, (area.w - 2 * pad) / Math.max(1, b.w), (area.h - 2 * pad) / Math.max(1, b.h)));
  return { scale, dx: area.x + (area.w - b.w * scale) / 2 - b.x * scale, dy: area.y + (area.h - b.h * scale) / 2 - b.y * scale };
}

/** Zoom by `factor` about a screen point, kept between MIN_SCALE and MAX_SCALE. */
export function zoomAbout(v: CanvasView, factor: number, at: Point): CanvasView {
  const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, v.scale * factor));
  const k = scale / v.scale;
  return { scale, dx: at.x - (at.x - v.dx) * k, dy: at.y - (at.y - v.dy) * k };
}

/**
 * A phone's column: the sheet's lines in order, with each graph after the last line that draws on it (the example's
 * small graph after the example's curve, the sheet's graph after the person's last curve). Blank lines (the composer's
 * own) and lines being edited in the composer are left to the caller.
 */
export function columnOrder(rows: readonly RowInput[], wires: readonly Wire[]): string[] {
  let ids = rows.filter((r) => !isBlank(r) || isHeading(r.kind === 'expr' ? r.text : '')).map((r) => r.id);
  for (const g of [EXAMPLE_GRAPH, GRAPH_BLOCK]) {
    const drawn = new Set(wires.filter((w) => w.to === g).map((w) => w.from));
    if (!drawn.size) continue;
    let last = -1;
    ids.forEach((id, k) => { if (drawn.has(id)) last = k; });
    ids = [...ids.slice(0, last + 1), g, ...ids.slice(last + 1)];
  }
  return ids;
}

/**
 * The lane each wire takes down a phone's left gutter, lane 0 nearest the blocks. Wires whose spans in the column don't
 * overlap share a lane; nested spans take outer lanes, so wires never cross. Wires to or from a block not in `order`
 * get none.
 */
export function gutterLanes(wires: readonly Wire[], order: readonly string[]): Map<string, number> {
  const out = new Map<string, number>();
  const m = order.length;
  if (!m || !wires.length) return out;
  const pos = new Map<string, number>();
  for (let k = 0; k < m; k++) pos.set(order[k], k);
  const spans: { key: string; lo: number; hi: number }[] = [];
  for (let i = 0; i < wires.length; i++) {
    const w = wires[i];
    const a = pos.get(w.from), b = pos.get(w.to);
    if (a === undefined || b === undefined) continue;
    spans.push({ key: wireKey(w), lo: a < b ? a : b, hi: a < b ? b : a });
  }
  if (!spans.length) return out;
  // Shorter spans first: they take the inner lanes, and anything that spans them goes outside.
  spans.sort((p, q) => p.hi - p.lo - (q.hi - q.lo) || p.lo - q.lo);

  // Segment tree over `lo` storing (maxLane, minHi) for O(log M) branch-and-bound enclosed-span queries.
  let segSize = 1;
  while (segSize < m) segSize <<= 1;
  const treeMaxLane = new Int32Array(segSize * 2).fill(-1);
  const treeMinHi = new Int32Array(segSize * 2).fill(0x7fffffff);
  const atLo: ({ hi: number; lane: number }[] | undefined)[] = new Array(m);

  const maxContained = (node: number, nl: number, nr: number, qLo: number, qHi: number, best: number): number => {
    if (nr < qLo || nl > qHi || treeMaxLane[node] <= best || treeMinHi[node] > qHi) return best;
    if (nl === nr) {
      const list = atLo[nl];
      if (list) {
        // Monotone frontier: hi and lane are both strictly increasing, so scan backwards for the first hi <= qHi.
        for (let i = list.length - 1; i >= 0; i--) {
          if (list[i].hi <= qHi) return list[i].lane > best ? list[i].lane : best;
        }
      }
      return best;
    }
    const mid = (nl + nr) >> 1;
    const left = node << 1, right = left | 1;
    if (treeMaxLane[left] >= treeMaxLane[right]) {
      best = maxContained(left, nl, mid, qLo, qHi, best);
      best = maxContained(right, mid + 1, nr, qLo, qHi, best);
    } else {
      best = maxContained(right, mid + 1, nr, qLo, qHi, best);
      best = maxContained(left, nl, mid, qLo, qHi, best);
    }
    return best;
  };

  const insertContained = (lo: number, hi: number, lane: number) => {
    let list = atLo[lo];
    if (!list) {
      list = [{ hi, lane }];
      atLo[lo] = list;
    } else {
      const last = list[list.length - 1];
      if (hi === last.hi) {
        if (lane > last.lane) last.lane = lane;
      } else if (lane > last.lane) {
        list.push({ hi, lane });
      }
    }
    let idx = segSize + lo;
    if (lane > treeMaxLane[idx]) treeMaxLane[idx] = lane;
    if (hi < treeMinHi[idx]) treeMinHi[idx] = hi;
    for (idx >>= 1; idx >= 1; idx >>= 1) {
      const l = idx << 1, r = l | 1;
      const ml = treeMaxLane[l] > treeMaxLane[r] ? treeMaxLane[l] : treeMaxLane[r];
      const mh = treeMinHi[l] < treeMinHi[r] ? treeMinHi[l] : treeMinHi[r];
      if (treeMaxLane[idx] === ml && treeMinHi[idx] === mh) break;
      treeMaxLane[idx] = ml;
      treeMinHi[idx] = mh;
    }
  };

  // Disjoint intervals per lane kept sorted by (lo, hi) for O(log K) overlap tests.
  const taken: { lo: number; hi: number }[][] = [];
  const laneClashes = (arr: { lo: number; hi: number }[], lo: number, hi: number): boolean => {
    // First index with arr[k].hi > lo.
    let l = 0, r = arr.length;
    while (l < r) {
      const mid = (l + r) >>> 1;
      if (arr[mid].hi <= lo) l = mid + 1;
      else r = mid;
    }
    return l < arr.length && arr[l].lo < hi;
  };
  const insertLane = (arr: { lo: number; hi: number }[], item: { lo: number; hi: number }) => {
    let l = 0, r = arr.length;
    while (l < r) {
      const mid = (l + r) >>> 1;
      const cur = arr[mid];
      if (cur.lo < item.lo || (cur.lo === item.lo && cur.hi <= item.hi)) l = mid + 1;
      else r = mid;
    }
    arr.splice(l, 0, item);
  };

  for (let i = 0; i < spans.length; i++) {
    const s = spans[i];
    // A span outside others takes a lane past every lane used inside it, so wires never cross.
    let lane = maxContained(1, 0, segSize - 1, s.lo, s.hi, -1) + 1;
    // Spans may share a lane end to end (one ends on the block where the next starts), never overlap.
    while (taken[lane] && laneClashes(taken[lane], s.lo, s.hi)) lane++;
    const arr = (taken[lane] ??= []);
    insertLane(arr, s);
    insertContained(s.lo, s.hi, lane);
    out.set(s.key, lane);
  }
  return out;
}

/** What the composer's enter does with what's typed. */
export type ComposerIntent =
  | { kind: 'new' }
  | { kind: 'edit'; id: string }
  /** It defines a name another line already defines: offer to change that line instead of defining the name twice. */
  | { kind: 'update'; id: string; name: string };

/**
 * @param draftId the row the composer is typing a new line into, when the sheet keeps it as one of its rows (it's
 * never "another line that defines the name": that's the line itself).
 */
export function composerIntent(text: string, rows: readonly RowInput[], editingId: string | null, draftId: string | null = null): ComposerIntent {
  if (editingId) return { kind: 'edit', id: editingId };
  const name = lineDefines(text);
  if (name) {
    const other = rows.find((r) => r.kind === 'expr' && r.id !== draftId && lineDefines(r.text) === name);
    if (other) return { kind: 'update', id: other.id, name };
  }
  return { kind: 'new' };
}

/**
 * The rows the sheet is worked out from while the composer's draft would update another line: the change in place
 * and the draft left out, so the name isn't defined twice and the lines that read it show the new value as it's typed.
 * Unchanged rows otherwise. Web and phones both evaluate through this.
 */
export function updatePreviewRows<T extends RowInput>(rows: readonly T[], draftId: string | null, editingId: string | null): readonly T[] {
  if (editingId || !draftId) return rows;
  const draft = rows.find((r) => r.id === draftId);
  if (draft?.kind !== 'expr' || !draft.text.trim()) return rows;
  const intent = composerIntent(draft.text, rows, null, draftId);
  if (intent.kind !== 'update') return rows;
  return rows.map((r) => (r.id === intent.id && r.kind === 'expr' ? { ...r, text: draft.text } : r.id === draftId && r.kind === 'expr' ? { ...r, text: '' } : r));
}

/**
 * Whether the composer's line shows its slider. A new line has no block yet, so the composer shows it; a block being
 * changed keeps showing its slider on the canvas, so the composer doesn't show a second. (The web moves the block's own
 * view into the composer, which comes to the same thing: one slider.)
 */
export const composerShowsSlider = (editingBlock: boolean): boolean => !editingBlock;

/**
 * The first run's example: a slider wired to a curve, wired to the graph. Its rows carry `example: true`. The web app
 * opens on an everyday sheet instead (WELCOME in src/ui/starters.ts).
 */
export const EXAMPLE_LINES: readonly { text: string; slider?: { min: number; max: number; step: number } }[] = [
  { text: 'k = 45', slider: { min: 0, max: 90, step: 1 } },
  { text: 'y = 2sin(kx)' },
];
/** First-run example lines with `k` renamed to the first unused letter when the sheet already defines `k`. */
export function exampleLinesFor(taken: (name: string) => boolean): readonly { text: string; slider?: { min: number; max: number; step: number } }[] {
  if (!taken('k')) return EXAMPLE_LINES;
  let name = [...'kmnpqrstuvwabc'].find((c) => !taken(c));
  for (let n = 1; name === undefined; n++) if (!taken(`k${n}`)) name = `k${n}`;
  const free = name;
  return EXAMPLE_LINES.map((line) => ({
    ...line,
    text: line.text.replace(/\bk\b/g, free).replace(/\(kx\)/g, free.length > 1 ? `(${free}*x)` : `(${free}x)`),
  }));
}
/** The example frame's name for screen readers; the frame shows no title. */
export const EXAMPLE_TITLE = 'Example';
export const CLEAR_EXAMPLE = 'Clear example';
/** The first run's example, listed first under Examples while it's off the sheet so it can come back. */
export const WELCOME_EXAMPLE = { title: 'Welcome example' } as const;
export const EXAMPLE_CLEARED = 'Example cleared';
export const isExampleRow = (r: { example?: boolean }): boolean => r.example === true;

/** The lines that the person's own tables read, in a cell or a column's formula. The canvas draws no wires into a table. */
function tableReads(rows: readonly CanvasRow[], results: readonly (RowResult | undefined)[], opts: { lineNames?: boolean }): Set<string> {
  const out = new Set<string>();
  if (!rows.some((r) => r.kind === 'table')) return out;
  const definer = sheetDefiners(rows, results, opts);
  let lastAnswer: string | undefined;
  rows.forEach((row, k) => {
    if (row.kind !== 'table') {
      if (!results[k]?.error && results[k]?.value !== undefined) lastAnswer = row.id;
      return;
    }
    if (isExampleRow(row)) return;
    for (const text of row.columns.flatMap((c) => [c.header, ...c.cells])) {
      const n = tree(text);
      for (const name of n ? namesRead(n, (m) => definer.has(m)) : []) {
        const id = name === 'ans' ? lastAnswer : definer.get(name);
        if (id !== undefined) out.add(id);
      }
    }
  });
  return out;
}

/** The sheet without its example. Lines of it that the person's own lines read, directly or through another, stay as theirs. */
export function withoutExample<T extends CanvasRow>(rows: readonly T[], results: readonly (RowResult | undefined)[], opts: { lineNames?: boolean } = {}): T[] {
  const wires = sheetWires(rows, results, opts);
  const kept = new Set(rows.filter((r) => !isExampleRow(r)).map((r) => r.id));
  for (const id of tableReads(rows, results, opts)) kept.add(id);
  // A Set also visits what is added on the way, so this follows each wire back to where it starts.
  for (const id of kept) for (const w of wires) if (w.to === id) kept.add(w.from);
  return rows.filter((r) => kept.has(r.id)).map((r) => (isExampleRow(r) ? { ...r, example: undefined } : r));
}

/** What the composer says before anything is typed on a sheet with no lines of the person's own: the one blank-state cue. */
export const FIRST_PLACEHOLDER = '12 × 7, or r = 4';
export const PLACEHOLDER = '';

/** The composer's placeholder: the first-run cue until the sheet holds a line of the person's own. */
export function composerPlaceholder(rows: readonly CanvasRow[]): string {
  return rows.some((r) => !isExampleRow(r) && !isBlank(r)) ? PLACEHOLDER : FIRST_PLACEHOLDER;
}

/** The composer's live answer for a line that draws, in place of a number. */
export const GRAPH_PREVIEW_LABEL = 'Draws on the graph';
