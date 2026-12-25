// Nodes are views of sheet expressions. Pin edits produce row text for the normal document evaluator.
import { children, isGraphVar, lettersOf, namesIn } from '../engine/ast';
import { BUILTINS, CONSTANTS } from '../engine/builtins';
import { lineDefines, parseLine, parseLineSpanned, type RowInput, type RowResult } from '../engine/document';
import { RESERVED, type Settings } from '../engine/evaluator';
import { canonicalName, lexedText, withoutThousands } from '../engine/lexer';
import { Lru } from '../engine/memo';
import { inParens, isHeading, isMixed, type Node, type Spanned } from '../engine/parser';
import { isFitNode } from '../engine/regress';
import { anyCase } from '../engine/resolve';
import { unitPhrase } from '../engine/units';
import { sheetDefiners, sheetWires, type CanvasRow, type Point, type Wire } from './canvas';
import { LIST_FNS, portExpr, portReads, rowPorts, type Definer } from './ports';

export type NodeCategory = 'input' | 'arithmetic' | 'functions' | 'trig' | 'stats' | 'output';

export interface NodeTemplate {
  id: string;
  title: string;
  symbol: string;
  category: NodeCategory;
  summary: string;
  inputs: { label: string; defaultValue: string }[];
  build: (name: string | null, args: string[]) => string;
}

type PinSpec = NodeTemplate['inputs'][number];
const input = (label: string, defaultValue = '0'): PinSpec => ({ label, defaultValue });
const pair = (a: string, b = a): PinSpec[] => [input('A', a), input('B', b)];
const assign = (name: string | null, rhs: string): string => name ? `${name} = ${rhs}` : rhs;

function operation(
  id: string, title: string, symbol: string, category: NodeCategory, summary: string, inputs: PinSpec[],
  rhs: (args: string[]) => string,
): NodeTemplate {
  return { id, title, symbol, category, summary, inputs, build: (name, args) => assign(name, rhs(args)) };
}

function binary(id: string, title: string, op: string, symbol: string, summary: string, defaultValue: string): NodeTemplate {
  return operation(id, title, symbol, 'arithmetic', summary, pair(defaultValue), ([a, b]) => `${a} ${op} ${b}`);
}

function call(id: string, title: string, summary: string, inputs = [input('x')], category: NodeCategory = 'functions'): NodeTemplate {
  return operation(id, title, id, category, summary, inputs, (args) => `${id}(${args.join(', ')})`);
}

const binaryTemplates = {
  '+': binary('add', 'Add', '+', '+', 'Add two values', '0'),
  '-': binary('sub', 'Subtract', '-', '−', 'Subtract B from A', '0'),
  '*': binary('mul', 'Multiply', '*', '×', 'Multiply two values', '1'),
  '/': binary('div', 'Divide', '/', '÷', 'Divide A by B', '1'),
  '^': binary('pow', 'Power', '^', '^', 'Raise A to the power B', '2'),
};

const numberTemplate = operation('number', 'Number / Slider', '123', 'input', 'Set a number with a slider', [], () => '5');
const listTemplate = operation('list', 'Data List', '{}', 'input', 'Store a list of numbers', [], () => '{1, 2, 3, 4}');
const negTemplate = operation('neg', 'Negate', '−x', 'arithmetic', 'Reverse the sign of a value', [input('x')], ([x]) => `-(${x})`);
const pointTemplate = operation('point', 'Point', '(x, y)', 'output', 'Plot a 2D point', [input('x'), input('y')], ([x, y]) => `(${x}, ${y})`);
const plotTemplate: NodeTemplate = {
  id: 'plot', title: 'Scaled Line', symbol: 'kx', category: 'output', summary: 'Plot a line through the origin',
  inputs: [input('k', '1')], build: (_name, [k]) => `y = ${k} * x`,
};
const quadTemplate: NodeTemplate = {
  id: 'quadplot', title: 'Parabola', symbol: 'ax² + b', category: 'output', summary: 'Plot a quadratic curve',
  inputs: [input('a', '1'), input('b')], build: (_name, [a, b]) => `y = ${a} * x^2 + ${b}`,
};
const templates = [
  numberTemplate, listTemplate, ...Object.values(binaryTemplates),
  call('mod', 'Modulo', 'Remainder after division', pair('0', '1'), 'arithmetic'),
  negTemplate,
  call('sqrt', 'Square Root', 'Take the square root'),
  call('abs', 'Absolute Value', 'Take the magnitude'),
  call('ln', 'Natural Log', 'Logarithm with base e', [input('x', '1')]),
  call('log', 'Common Log', 'Logarithm with base 10', [input('x', '1')]),
  call('exp', 'Exponent', 'Raise e to a power'),
  call('round', 'Round', 'Round to a number of decimal places', [input('x'), input('d')]),
  call('min', 'Minimum', 'Return the smaller value', pair('0')),
  call('max', 'Maximum', 'Return the larger value', pair('0')),
  call('floor', 'Floor', 'Round down to an integer'),
  call('ceil', 'Ceiling', 'Round up to an integer'),
  call('gcd', 'Greatest Common Divisor', 'Find the largest shared divisor', pair('1')),
  call('lcm', 'Least Common Multiple', 'Find the smallest shared multiple', pair('1')),
  call('sin', 'Sine', 'Sine of an angle', [input('x')], 'trig'),
  call('cos', 'Cosine', 'Cosine of an angle', [input('x')], 'trig'),
  call('tan', 'Tangent', 'Tangent of an angle', [input('x')], 'trig'),
  call('mean', 'Mean', 'Average a data list or several numbers', [input('data', '{1, 2, 3, 4}')], 'stats'),
  call('zscore', 'Z-Score', 'Distance from the mean in standard deviations', [input('x'), input('mu'), input('sigma', '1')], 'stats'),
  call('normalcdf', 'Normal CDF', 'Probability between two bounds under a normal distribution',
    [input('a', '-1'), input('b', '1'), input('mu'), input('sigma', '1')], 'stats'),
  pointTemplate, plotTemplate, quadTemplate,
];
const byId = new Map(templates.map((t) => [t.id, t]));

export function searchNodeTemplates(query: string, opts: { hasInput?: boolean } = {}): NodeTemplate[] {
  const words = query.trim().toLowerCase().split(/\s+/);
  return templates.filter((t) => {
    const fields = [t.title, t.id, t.symbol, t.category, t.summary];
    for (const [op, template] of Object.entries(binaryTemplates)) if (template === t) fields.push(op);
    return (!opts.hasInput || t.inputs.length > 0) && words.every((word) => fields.some((field) => field.toLowerCase().includes(word)));
  });
}

const CATEGORY_LABELS: Record<NodeCategory, string> = {
  input: 'Inputs', arithmetic: 'Arithmetic', functions: 'Functions', trig: 'Trigonometry', stats: 'Statistics', output: 'Graph outputs',
};

/** The templates a search finds, in the add-node menu's sections and order. */
export function groupNodeTemplates(query: string, opts: { hasInput?: boolean } = {}): { category: NodeCategory; label: string; templates: NodeTemplate[] }[] {
  const found = searchNodeTemplates(query, opts);
  return (Object.keys(CATEGORY_LABELS) as NodeCategory[]).flatMap((category) => {
    const group = found.filter((t) => t.category === category);
    return group.length ? [{ category, label: CATEGORY_LABELS[category], templates: group }] : [];
  });
}

type Span = readonly [number, number];

export interface InputPin extends PinSpec {
  index: number;
  text: string;
  spans: readonly Span[];
  wiredFrom: { rowId: string; name: string; fromPort?: string } | null;
  editable: boolean;
}

export interface NodeModel {
  rowId: string;
  name: string | null;
  templateId: string | null;
  title: string;
  symbol: string;
  category: NodeCategory;
  inputs: readonly InputPin[];
  isNodeCard: boolean;
  canOutput: boolean;
}

interface PinPart { node: Node; span: Span }
interface NodeInspection { model: NodeModel; tree: Node; parts: PinPart[][] }
type NodeOptions = { lineNames?: boolean };

const parsedValueCache = new Lru<string, Node | null>(2048);
const spannedCache = new Lru<string, Spanned | null>(2048);
const rawSpanCache = new WeakMap<Spanned, Map<Node, Span | null>>();
const pinReplaceableCache = new Lru<string, boolean>(2048);

function isSafePinBoundary(ch: string | undefined, before: boolean): boolean {
  if (ch === undefined) return true;
  if (ch === ' ' || ch === '\t' || ch === ',' || ch === '+' || ch === '-' || ch === '−' || ch === '*' || ch === '×' || ch === '·' || ch === '/' || ch === '÷' || ch === '^') return true;
  return before ? (ch === '(' || ch === '=') : ch === ')';
}

function parseValue(text: string): Node | null {
  const hit = parsedValueCache.get(text);
  if (hit !== undefined) return hit;
  let tree: Node | null = null;
  try {
    tree = parseLine(text);
  } catch {
    tree = null;
  }
  parsedValueCache.set(text, tree);
  return tree;
}

function parseSpannedCached(text: string): Spanned | null {
  const hit = spannedCache.get(text);
  if (hit !== undefined) return hit;
  let parsed: Spanned | null = null;
  if (!text.includes('\\') && unitPhrase(text) === null) {
    try {
      parsed = parseLineSpanned(text);
    } catch {
      // Leave partially typed text without editable spans.
      parsed = null;
    }
  }
  spannedCache.set(text, parsed);
  return parsed;
}

function sameTree(a: Node | null, b: Node | null, replacements?: ReadonlyMap<Node, Node>): boolean {
  const rb = b && replacements ? (replacements.get(b) ?? b) : b;
  if (a === rb) return true;
  if (!a || !rb || a.k !== rb.k) return false;
  switch (a.k) {
    case 'num': {
      const nb = rb as Extract<Node, { k: 'num' }>;
      return (a.v === nb.v || (Number.isNaN(a.v) && Number.isNaN(nb.v))) && a.s === nb.s;
    }
    case 'str': return a.s === (rb as Extract<Node, { k: 'str' }>).s;
    case 'id': return a.name === (rb as Extract<Node, { k: 'id' }>).name;
    case 'un': {
      const ub = rb as Extract<Node, { k: 'un' }>;
      return a.op === ub.op && sameTree(a.a, ub.a, replacements);
    }
    case 'post': {
      const pb = rb as Extract<Node, { k: 'post' }>;
      return a.op === pb.op && sameTree(a.a, pb.a, replacements);
    }
    case 'abs': return sameTree(a.a, (rb as Extract<Node, { k: 'abs' }>).a, replacements);
    case 'bin': {
      const bb = rb as Extract<Node, { k: 'bin' }>;
      return a.op === bb.op && sameTree(a.a, bb.a, replacements) && sameTree(a.b, bb.b, replacements);
    }
    case 'list': case 'point': case 'vec': case 'bracket': {
      const lb = rb as Extract<Node, { k: 'list' }>;
      if (a.items.length !== lb.items.length) return false;
      for (let i = 0; i < a.items.length; i++) if (!sameTree(a.items[i], lb.items[i], replacements)) return false;
      return true;
    }
    case 'rel': {
      const rl = rb as Extract<Node, { k: 'rel' }>;
      if (a.ops.length !== rl.ops.length || a.items.length !== rl.items.length) return false;
      for (let i = 0; i < a.ops.length; i++) if (a.ops[i] !== rl.ops[i]) return false;
      for (let i = 0; i < a.items.length; i++) if (!sameTree(a.items[i], rl.items[i], replacements)) return false;
      return true;
    }
    case 'piece': {
      const pc = rb as Extract<Node, { k: 'piece' }>;
      if (a.branches.length !== pc.branches.length) return false;
      for (let i = 0; i < a.branches.length; i++) {
        if (!sameTree(a.branches[i].cond ?? null, pc.branches[i].cond ?? null, replacements)) return false;
        if (!sameTree(a.branches[i].val ?? null, pc.branches[i].val ?? null, replacements)) return false;
      }
      return true;
    }
    case 'call': {
      const cb = rb as Extract<Node, { k: 'call' }>;
      if (a.name !== cb.name || !!a.dot !== !!cb.dot || a.args.length !== cb.args.length) return false;
      if (!sameTree(a.base ?? null, cb.base ?? null, replacements)) return false;
      for (let i = 0; i < a.args.length; i++) if (!sameTree(a.args[i], cb.args[i], replacements)) return false;
      return true;
    }
  }
}

function assignment(n: Node): n is Extract<Node, { k: 'rel' }> {
  return n.k === 'rel' && n.ops.length === 1 && n.ops[0] === '=';
}

function functionHead(n: Node): n is Extract<Node, { k: 'call' }> {
  return n.k === 'call' && !n.dot && !n.base && n.args.length > 0 && n.args.every((arg) => arg.k === 'id');
}

function makeInspector(rows: readonly CanvasRow[], results: readonly (RowResult | undefined)[], opts: NodeOptions, sharedDefiners?: Map<string, string>) {
  const definers = sharedDefiners ?? sheetDefiners(rows, results, opts);
  const byRow = new Map(rows.map((row, i) => [row.id, { row, result: results[i], i }]));
  const definer = (name: string): Definer | null => byRow.get(definers.get(name) ?? '') ?? null;
  const functionHeads = new Map<string, Extract<Node, { k: 'call' }> | null>();
  const sheetFunction = (name: string) => {
    if (!functionHeads.has(name)) {
      const src = definer(name)?.row;
      const tree = src?.kind === 'expr' ? parseValue(src.text) : null;
      const head = tree && assignment(tree) ? tree.items[0] : null;
      functionHeads.set(name, head && functionHead(head) && head.name === name ? head : null);
    }
    return functionHeads.get(name) ?? null;
  };

  return (row: RowInput, result: RowResult | undefined): NodeInspection | null => {
    if (row.kind !== 'expr' || !row.text.trim() || isHeading(row.text)) return null;
    const { text } = row;
    const parsed = parseSpannedCached(text);
    const tree = parsed?.tree ?? parseValue(text);
    const model: NodeModel = {
      rowId: row.id, name: result?.defines ?? lineDefines(text), templateId: null, title: 'Expression',
      symbol: '', category: 'functions', inputs: [], isNodeCard: false, canOutput: !!tree,
    };
    if (!tree) return null;

    const [lhs, assigned] = assignment(tree) ? tree.items : [];
    if (lhs && functionHead(lhs) && model.name === lhs.name) {
      model.canOutput = false;
      model.title = lhs.name;
      return { model, tree, parts: [] };
    }
    const curve = (lhs?.k === 'id' && (isGraphVar(lhs.name) || !!lettersOf(lhs.name, isGraphVar)))
      || (result?.value === undefined && !!result?.graph.some((g) => g.type === 'fx' || g.type === 'fy' || g.type === 'implicit' || g.type === 'region'))
      || (!lhs && !isFitNode(tree) && namesIn(tree).some(isGraphVar) && result?.value === undefined);
    if (curve || (tree.k === 'rel' && !model.name && !isFitNode(tree))) model.canOutput = false;
    const rhs = lhs?.k === 'id' ? assigned : tree;
    const pins: InputPin[] = [];
    const parts: PinPart[][] = [];
    model.inputs = pins;

    let spanCache = parsed ? rawSpanCache.get(parsed) : undefined;
    if (parsed && !spanCache) {
      spanCache = new Map<Node, Span | null>();
      rawSpanCache.set(parsed, spanCache);
    }

    const rawSpan = (node: Node): Span | undefined => {
      if (!parsed) return undefined;
      if (spanCache!.has(node)) return spanCache!.get(node) ?? undefined;
      const span = parsed.spanOf(node);
      if (!span || span[0] < 0 || span[0] >= span[1] || span[1] > text.length) {
        spanCache!.set(node, null);
        return undefined;
      }
      const end = span[0] + text.slice(...span).trimEnd().length;
      if (end <= span[0] || !sameTree(parseValue(text.slice(span[0], end)), node)) {
        spanCache!.set(node, null);
        return undefined;
      }
      const res: Span = [span[0], end];
      spanCache!.set(node, res);
      return res;
    };

    const wire = (node: Node): InputPin['wiredFrom'] => {
      if (node.k !== 'id' && !(node.k === 'call' && !node.base && node.args.length === 1 && node.args[0].k === 'id')) return null;
      const read = portReads(node, definer, (name) => !!sheetFunction(name)).reads[0];
      const name = read?.name ?? (node.k === 'id' ? node.name : null);
      if (!name || isGraphVar(name)) return null;
      let id: string | undefined;
      if (name === 'ans') {
        const i = byRow.get(row.id)?.i ?? 0;
        for (let j = i - 1; j >= 0; j--) {
          const r = rows[j];
          if (r.kind === 'table' || (r.text.trim() && !isHeading(r.text))) { id = r.id; break; }
        }
      } else id = definers.get(name);
      return id && id !== row.id ? { rowId: id, name, ...(read ? { fromPort: read.port } : {}) } : null;
    };

    const add = (spec: PinSpec, nodes: Node[], wiredFrom = wire(nodes[0]), editable = true) => {
      const pinParts = nodes.flatMap((node) => {
        const span = rawSpan(node);
        return span ? [{ node, span }] : [];
      });
      parts.push(pinParts);
      const spans = pinParts.map(({ span }) => span);
      pins.push({
        ...spec, index: pins.length, text: spans[0] ? text.slice(...spans[0]) : spec.label, spans,
        wiredFrom, editable: editable && spans.length === nodes.length,
      });
    };

    const describe = (template: NodeTemplate, isNodeCard = false) => {
      Object.assign(model, { templateId: template.id, title: template.title, symbol: template.symbol, category: template.category, isNodeCard });
    };

    const compound = () => {
      const refs = new Map<string, { source: NonNullable<InputPin['wiredFrom']>; nodes: Node[]; editable: boolean }>();
      const remember = (source: NonNullable<InputPin['wiredFrom']>, node: Node, editable: boolean) => {
        const key = JSON.stringify(source);
        const found = refs.get(key);
        if (!found) refs.set(key, { source, nodes: [node], editable });
        else {
          found.nodes.push(node);
          found.editable &&= editable;
        }
      };
      const visit = (node: Node) => {
        const source = wire(node);
        if (source) {
          remember(source, node, true);
          return;
        }
        // Compact products share one token. Their dependencies can be shown, but that token is not an editable variable span.
        if (node.k === 'id' && !(node.name in CONSTANTS) && !definers.has(node.name)) {
          for (const name of new Set(lettersOf(node.name, (c) => isGraphVar(c) || c in CONSTANTS || definers.has(c)) ?? [])) {
            const id = definers.get(name);
            if (id && id !== row.id) remember({ rowId: id, name }, node, false);
          }
        }
        if (node.k === 'call' && !node.dot && definers.has(node.name) && !sheetFunction(node.name)) {
          const id = definers.get(node.name)!;
          if (id !== row.id) remember({ rowId: id, name: node.name }, node, false);
        }
        // These calls introduce local bindings. Leave the legacy dependency path in charge of their wires.
        if (node.k === 'call' && (scopedCalls.has(node.name) || BUILTINS[node.name]?.binds)) return;
        children(node).forEach(visit);
      };
      visit(rhs);
      for (const { source, nodes, editable } of refs.values()) add(input(source.fromPort ?? source.name), nodes, source, editable);
    };

    if (curve) {
      model.category = 'output';
      model.title = 'Curve';
      const powerOfX = (n: Node) => n.k === 'bin' && n.op === '^' && n.a.k === 'id' && n.a.name === 'x' && n.b.k === 'num' && n.b.v === 2;
      const coefficient = (n: Node) => !namesIn(n).some(isGraphVar)
        && (wire(n) !== null || !namesIn(n).some((name) => definers.has(name)));
      if (lhs?.k === 'id' && lhs.name === 'y' && rhs.k === 'bin') {
        if (rhs.op === '*' && rhs.b.k === 'id' && rhs.b.name === 'x' && coefficient(rhs.a)) {
          describe(plotTemplate);
          if (parsed) add(plotTemplate.inputs[0], [rhs.a]);
          return { model, tree, parts };
        }
        if (rhs.op === '+' && rhs.a.k === 'bin' && rhs.a.op === '*' && powerOfX(rhs.a.b) && [rhs.a.a, rhs.b].every(coefficient)) {
          describe(quadTemplate);
          if (parsed) {
            add(quadTemplate.inputs[0], [rhs.a.a]);
            add(quadTemplate.inputs[1], [rhs.b]);
          }
          return { model, tree, parts };
        }
      }
    } else if (rhs.k === 'num' || isMixed(rhs) || (rhs.k === 'un' && (rhs.a.k === 'num' || isMixed(rhs.a)) && model.name && !inParens(rhs.a))) {
      describe(numberTemplate);
      return { model, tree, parts };
    } else if (rhs.k === 'list' || result && rowPorts(row, result)?.kind === 'list' && rhs.k === 'bracket') {
      describe(listTemplate);
    }

    const structured = (template: NodeTemplate, nodes: Node[], specs = template.inputs) => {
      if (parsed) {
        describe(template, true);
        nodes.forEach((node, i) => add(specs[i] ?? input(`Input ${i + 1}`), [node]));
      } else describe(template);
      return { model, tree, parts };
    };

    if (!curve) {
      if (rhs.k === 'bin' && rhs.op !== 'nCr' && rhs.op !== 'nPr') {
        // A flat operation has one socket per operand. Ungrouped subexpressions with dependencies expose their reads.
        const nested = [rhs.a, rhs.b].some((n) => n.k === 'bin' && !inParens(n) && namesIn(n).some((name) => definers.has(name)));
        if (!nested) return structured(binaryTemplates[rhs.op], [rhs.a, rhs.b]);
      }
      if (rhs.k === 'un') return structured(negTemplate, [rhs.a]);
      if (rhs.k === 'point' && rhs.items.length === 2) return structured(pointTemplate, rhs.items);
      if (rhs.k === 'abs') return structured(byId.get('abs')!, [rhs.a]);
      if (rhs.k === 'call' && !rhs.dot && rhs.args.length >= 1 && rhs.args.length <= 4) {
        const head = sheetFunction(rhs.name);
        const builtin = anyCase(rhs.name);
        if (head || (builtin && !definers.has(rhs.name))) {
          const knownTemplate = byId.get(rhs.name.toLowerCase());
          const template = knownTemplate ?? call(rhs.name, rhs.name, '', rhs.args.map((_, i) => input(rhs.args.length === 1 ? 'x' : `Input ${i + 1}`)));
          // A list readout is replaceable as a whole, so plugging another readout in does not nest mean calls.
          if (wire(rhs)?.fromPort) return structured(template, [rhs], [input('data')]);
          const specs = head ? head.args.map((n) => input(n.k === 'id' ? n.name : 'x')) : callInputs(rhs, template.inputs);
          return structured(template, rhs.args, specs);
        }
      }
    }
    if (parsed) compound();
    return { model, tree, parts };
  };
}

// These parsings include engine-managed locals or rewrite their arguments.
const scopedCalls = new Set(['_with', '_each']);

function callInputs(n: Extract<Node, { k: 'call' }>, specs: PinSpec[]): PinSpec[] {
  switch (n.name.toLowerCase()) {
    case 'log': return n.args.length === 2 ? [input('base', '10'), input('x', '1')] : specs;
    case 'normalcdf': return n.args.length === 1 ? [input('z')] : specs;
    case 'mean': return n.args.length === 1 ? specs : [];
    case 'min': case 'max': return n.args.length === 1 ? [input('data', '{0, 1}')] : specs;
    default: return specs;
  }
}

/** Reuse the sheet's definition index when inspecting several rows in one pass. */
export function createNodeInspector(rows: readonly CanvasRow[], results: readonly (RowResult | undefined)[], opts: NodeOptions = {}): (row: RowInput, result: RowResult | undefined) => NodeModel | null {
  const inspect = makeInspector(rows, results, opts);
  return (row, result) => inspect(row, result)?.model ?? null;
}

/** Dependency wires with per-pin targets for every wired input socket on the sheet. */
export function nodeSheetWires(rows: readonly CanvasRow[], results: readonly (RowResult | undefined)[], opts: NodeOptions = {}): Wire[] {
  const definers = sheetDefiners(rows, results, opts);
  const inspect = makeInspector(rows, results, opts, definers);
  return sheetWires(rows, results, {
    ...opts,
    definers,
    inspectPins: (row, result) => {
      const res = inspect(row, result);
      return res ? { inputs: res.model.inputs, tree: res.tree } : null;
    },
  });
}

/** Plain-data reachability and pin-eligibility matrix for O(1) connection checks (also safe on UI-thread worklets). */
export interface ConnectionMatrix {
  nodeIdx: Record<string, number>;
  reachBits: number[];
  words: number;
  badOut: Record<string, true>;
  badIn: Record<string, true>;
}

/** Shared single-pass sheet inspection: models, per-pin wires, and O(1) connection eligibility queries. */
export interface NodeSheetData {
  models: Map<string, NodeModel | null>;
  wires: Wire[];
  canConnectPin: (fromId: string, toId: string, toPin: number) => boolean;
  connectionMatrix: () => ConnectionMatrix;
}

/**
 * Compute bitset transitive reachability over `wires` via iterative Tarjan SCC + reverse-topological OR propagation.
 * Bit `(reachBits[u * words + (v >>> 5)] & (1 << (v & 31))) !== 0` iff `v` is reachable from `u` (including `u === v`).
 */
function buildReachability(rowIds: readonly string[], wires: readonly Wire[]): { nodeIdx: Record<string, number>; reachBits: number[]; words: number } {
  const nodeIdx: Record<string, number> = Object.create(null);
  let count = 0;
  const intern = (id: string): number => {
    const existing = nodeIdx[id];
    if (existing !== undefined) return existing;
    const idx = count++;
    nodeIdx[id] = idx;
    return idx;
  };
  for (const id of rowIds) intern(id);
  for (const w of wires) { intern(w.from); intern(w.to); }

  const adj: number[][] = Array.from({ length: count }, () => []);
  for (const w of wires) {
    const u = nodeIdx[w.from], v = nodeIdx[w.to];
    if (u !== v) adj[u].push(v);
  }

  // Iterative Tarjan SCC emits SCCs in reverse topological order (sinks first).
  const index = new Int32Array(count).fill(-1);
  const lowlink = new Int32Array(count);
  const onStack = new Uint8Array(count);
  const stack: number[] = [];
  const sccId = new Int32Array(count).fill(-1);
  const sccMembers: number[][] = [];
  let nextIndex = 0;

  const callU: number[] = [];
  const callEdge: number[] = [];
  for (let start = 0; start < count; start++) {
    if (index[start] !== -1) continue;
    index[start] = lowlink[start] = nextIndex++;
    stack.push(start);
    onStack[start] = 1;
    callU.push(start);
    callEdge.push(0);
    while (callU.length > 0) {
      const depth = callU.length - 1;
      const u = callU[depth];
      const ei = callEdge[depth];
      const edges = adj[u];
      if (ei < edges.length) {
        callEdge[depth] = ei + 1;
        const v = edges[ei];
        if (index[v] === -1) {
          index[v] = lowlink[v] = nextIndex++;
          stack.push(v);
          onStack[v] = 1;
          callU.push(v);
          callEdge.push(0);
        } else if (onStack[v]) {
          if (index[v] < lowlink[u]) lowlink[u] = index[v];
        }
      } else {
        callU.pop();
        callEdge.pop();
        if (lowlink[u] === index[u]) {
          const cid = sccMembers.length;
          const members: number[] = [];
          for (;;) {
            const w = stack.pop()!;
            onStack[w] = 0;
            sccId[w] = cid;
            members.push(w);
            if (w === u) break;
          }
          sccMembers.push(members);
        }
        if (callU.length > 0) {
          const parent = callU[callU.length - 1];
          if (lowlink[u] < lowlink[parent]) lowlink[parent] = lowlink[u];
        }
      }
    }
  }

  const words = Math.max(1, (count + 31) >>> 5);
  const sccCount = sccMembers.length;
  const sccBits = new Int32Array(sccCount * words);
  for (let c = 0; c < sccCount; c++) {
    const base = c * words;
    const members = sccMembers[c];
    for (let m = 0; m < members.length; m++) {
      const u = members[m];
      sccBits[base + (u >>> 5)] |= 1 << (u & 31);
    }
    for (let m = 0; m < members.length; m++) {
      const edges = adj[members[m]];
      for (let e = 0; e < edges.length; e++) {
        const dc = sccId[edges[e]];
        if (dc === c) continue;
        const dBase = dc * words;
        for (let w = 0; w < words; w++) sccBits[base + w] |= sccBits[dBase + w];
      }
    }
  }

  const reachBits = new Array<number>(count * words);
  for (let u = 0; u < count; u++) {
    const dst = u * words;
    const src = sccId[u] * words;
    for (let w = 0; w < words; w++) reachBits[dst + w] = sccBits[src + w];
  }
  return { nodeIdx, reachBits, words };
}

/**
 * Inspect every row once to produce `models`, per-pin `wires`, and a lazily built O(1) connection matrix.
 * Avoids running `makeInspector` twice and replaces O(N * P) full `canConnect` scans with O(N + E) preprocessing.
 */
export function inspectNodeSheet(rows: readonly CanvasRow[], results: readonly (RowResult | undefined)[], settings: Pick<Settings, 'lineNames'>): NodeSheetData {
  const opts: NodeOptions = { lineNames: settings.lineNames };
  const definers = sheetDefiners(rows, results, opts);
  const inspect = makeInspector(rows, results, opts, definers);
  const inspections = new Map<string, NodeInspection | null>();
  const models = new Map<string, NodeModel | null>();
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const res = inspect(row, results[i]);
    inspections.set(row.id, res);
    models.set(row.id, res?.model ?? null);
  }
  const wires = sheetWires(rows, results, {
    ...opts,
    definers,
    inspectPins: (row) => {
      const res = inspections.get(row.id);
      return res ? { inputs: res.model.inputs, tree: res.tree } : null;
    },
  });

  let matrix: ConnectionMatrix | null = null;
  const getMatrix = (): ConnectionMatrix => {
    if (matrix) return matrix;
    const { nodeIdx, reachBits, words } = buildReachability(rows.map((r) => r.id), wires);
    const badOut: Record<string, true> = Object.create(null);
    const badIn: Record<string, true> = Object.create(null);
    let cachedAutoName: string | null = null;
    const autoName = () => (cachedAutoName ??= nextNodeName(rows, results));

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (row.kind !== 'expr') { badOut[row.id] = true; continue; }
      const info = inspections.get(row.id);
      if (!info) { badOut[row.id] = true; continue; }
      const { model, tree } = info;
      if (!model.canOutput) {
        badOut[row.id] = true;
      } else {
        const owns = (name: string | null | undefined): name is string => !!name && definers.get(name) === row.id;
        if (model.name && !owns(model.name)) {
          badOut[row.id] = true;
        } else {
          const lineName = settings.lineNames ? results[i]?.lineName : undefined;
          const base = model.name ?? (owns(lineName) ? lineName : '');
          if (!base) {
            if (tree.k === 'rel') {
              badOut[row.id] = true;
            } else {
              const text = assign(autoName(), (unitPhrase(row.text) ?? lexedText(row.text)).trim());
              const parsed = parseValue(text);
              if (!parsed || !assignment(parsed) || !sameTree(parsed.items[1], tree)) badOut[row.id] = true;
            }
          }
        }
      }
      for (const pin of model.inputs) {
        if (!pin.editable) continue;
        // Fast path: a single validated operand span bounded by expression delimiters always accepts an identifier.
        if (pin.spans.length === 1) {
          const [s0, s1] = pin.spans[0];
          if (isSafePinBoundary(row.text[s0 - 1], true) && isSafePinBoundary(row.text[s1], false)) continue;
        }
        const cacheKey = `${row.text.length}:${row.text}:${pin.spans.map(([a, b]) => `${a},${b}`).join(';')}`;
        let ok = pinReplaceableCache.get(cacheKey);
        if (ok === undefined) {
          ok = replacePins(row.text, info, pin.index, 'n_1') !== null;
          pinReplaceableCache.set(cacheKey, ok);
        }
        if (!ok) badIn[`${row.id}:${pin.index}`] = true;
      }
    }
    matrix = { nodeIdx, reachBits, words, badOut, badIn };
    return matrix;
  };

  const canConnectPin = (fromId: string, toId: string, toPin: number): boolean => {
    if (fromId === toId) return false;
    const toInfo = inspections.get(toId);
    if (!toInfo?.model.inputs[toPin]?.editable) return false;
    const m = getMatrix();
    if (m.badOut[fromId] || m.badIn[`${toId}:${toPin}`]) return false;
    const fi = m.nodeIdx[fromId], ti = m.nodeIdx[toId];
    if (fi !== undefined && ti !== undefined && (m.reachBits[ti * m.words + (fi >>> 5)] & (1 << (fi & 31))) !== 0) return false;
    return true;
  };

  return { models, wires, canConnectPin, connectionMatrix: getMatrix };
}

export function inspectNode(row: RowInput, result: RowResult | undefined, rows: readonly CanvasRow[], results: readonly (RowResult | undefined)[], opts: NodeOptions = {}): NodeModel | null {
  return createNodeInspector(rows, results, opts)(row, result);
}

export function nextNodeName(rows: readonly CanvasRow[], results: readonly (RowResult | undefined)[], prefix = 'n'): string {
  const defined = sheetDefiners(rows, results, { lineNames: true });
  const used = new Set(defined.keys());
  for (const row of rows) {
    const tree = row.kind === 'expr' && row.text.trim() && !isHeading(row.text) ? parseValue(row.text) : null;
    if (tree) for (const name of namesIn(tree)) used.add(name);
  }
  const safePrefix = /^[a-z][a-z0-9_]*$/i.test(prefix) ? prefix : 'n';
  const available = (candidate: string) => {
    const name = canonicalName(candidate);
    return !used.has(name) && !RESERVED.has(name) && !(name in CONSTANTS) && !(name in BUILTINS) && lineDefines(`${candidate} = 0`) === name;
  };
  if (prefix === 'a') {
    for (const letter of 'abcdefghijklmnopqrstuvwxyz') if (available(letter)) return letter;
  }
  for (let i = 1; ; i++) {
    const candidate = `${safePrefix}${i}`;
    if (available(candidate)) return candidate;
  }
}

export function wouldCreateCycle(wires: readonly Wire[], fromId: string, toId: string): boolean {
  const next = new Map<string, string[]>();
  for (const { from, to } of wires) {
    const targets = next.get(from);
    if (targets) targets.push(to);
    else next.set(from, [to]);
  }
  const seen = new Set<string>();
  const pending = [toId];
  while (pending.length > 0) {
    const id = pending.pop()!;
    if (id === fromId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const target of next.get(id) ?? []) pending.push(target);
  }
  return false;
}

type Connection = { fromId: string; fromPort?: string; toId: string; toPin: number };
export type NodeChange = { rowId: string; text: string };
type Rejection = { ok: false; reason: 'self' | 'cycle' | 'invalid' };
export type NodeMutationResult = { ok: true; changes: NodeChange[] } | Rejection;

export const nodeRejectionText = (reason: Rejection['reason']): string => reason === 'cycle' ? 'That would make a loop' : "Can't connect these";

const invalid: Rejection = { ok: false, reason: 'invalid' };

type ExprRow = Extract<RowInput, { kind: 'expr' }>;
const exprRow = (rows: readonly CanvasRow[], id: string): ExprRow | undefined =>
  rows.find((r): r is ExprRow => r.id === id && r.kind === 'expr');

// Compare syntax around the edit using the parser's own binding rules, including implicit multiplication and power.
function replacePins(text: string, inspection: NodeInspection, index: number, value: string): string | null {
  const replacement = parseValue(value);
  if (!replacement || replacement.k === 'rel' || !inspection.model.inputs[index]?.editable) return null;
  const expression = unitPhrase(value) ?? withoutThousands(lexedText(value));
  const parts = [...inspection.parts[index]].sort((a, b) => b.span[0] - a.span[0]);
  const expected = new Map<Node, Node>();
  let edited = text;
  for (const { node, span: [start, end] } of parts) {
    expected.set(node, replacement);
    const matches = (candidate: string) => sameTree(parseValue(candidate), inspection.tree, expected);
    const splice = (value: string) => edited.slice(0, start) + value + edited.slice(end);
    const bare = splice(expression);
    // `a - -1` and `--3` parse, but read as typos.
    const signs = /^[-−]/.test(expression) && /[-−+]\s*$/.test(edited.slice(0, start));
    if (!signs && matches(bare)) edited = bare;
    else {
      const grouped = splice(`(${expression})`);
      if (!matches(grouped)) return null;
      edited = grouped;
    }
  }
  return edited;
}

export function connectPin(rows: readonly CanvasRow[], results: readonly (RowResult | undefined)[], settings: Settings, req: Connection): NodeMutationResult {
  if (req.fromId === req.toId) return { ok: false, reason: 'self' };
  const source = exprRow(rows, req.fromId);
  const target = exprRow(rows, req.toId);
  if (!source || !target) return invalid;
  const inspect = makeInspector(rows, results, settings);
  const resultOf = (id: string) => results[rows.findIndex((r) => r.id === id)];
  const result = resultOf(source.id);
  const from = inspect(source, result);
  const to = inspect(target, resultOf(target.id));
  if (!from || !to?.model.inputs[req.toPin]?.editable) return invalid;
  const port = req.fromPort === undefined ? null : rowPorts(source, result);
  if (req.fromPort === undefined ? !from.model.canOutput : !port?.ports.includes(req.fromPort)) return invalid;
  if (wouldCreateCycle(sheetWires(rows, results, settings), source.id, target.id)) return { ok: false, reason: 'cycle' };

  const changes: NodeChange[] = [];
  const definers = sheetDefiners(rows, results, settings);
  const owns = (name: string | null | undefined): name is string => !!name && definers.get(name) === source.id;
  if (from.model.name && !owns(from.model.name)) return invalid;
  // A fit's parameters are names of their own. Every other output is read through its row's name, given one if it has none.
  let base = '';
  if (port?.kind !== 'fit') {
    const lineName = settings.lineNames ? result?.lineName : undefined;
    base = from.model.name ?? (owns(lineName) ? lineName : '');
    if (!base) {
      if (from.tree.k === 'rel') return invalid;
      base = nextNodeName(rows, results);
      const text = assign(base, (unitPhrase(source.text) ?? lexedText(source.text)).trim());
      const parsed = parseValue(text);
      if (!parsed || !assignment(parsed) || !sameTree(parsed.items[1], from.tree)) return invalid;
      changes.push({ rowId: source.id, text });
    }
  }
  let name = port ? portExpr(base, port.kind, req.fromPort!) : base;
  if (port?.kind === 'list') {
    const call = parseValue(name);
    if (call?.k === 'call' && definers.has(call.name)) {
      const alias = Object.keys(LIST_FNS).find((fn) => LIST_FNS[fn] === req.fromPort && !definers.has(fn));
      name = alias ? `${alias}(${base})` : '';
    }
  }
  if (!name) return invalid;

  const text = replacePins(target.text, to, req.toPin, name);
  if (text === null) return invalid;
  changes.push({ rowId: target.id, text });
  return { ok: true, changes };
}

export function canConnect(rows: readonly CanvasRow[], results: readonly (RowResult | undefined)[], settings: Settings, req: Connection): { ok: true } | Rejection {
  const result = connectPin(rows, results, settings, req);
  return result.ok ? { ok: true } : result;
}

function editPin(rows: readonly CanvasRow[], results: readonly (RowResult | undefined)[], settings: Settings, rowId: string, pinIndex: number, value?: string): NodeMutationResult {
  const row = exprRow(rows, rowId);
  if (!row) return invalid;
  const inspection = makeInspector(rows, results, settings)(row, results[rows.findIndex((r) => r.id === rowId)]);
  const pin = inspection?.model.inputs[pinIndex];
  if (!inspection || !pin?.editable) return invalid;
  const text = replacePins(row.text, inspection, pinIndex, value === undefined ? pin.defaultValue : value.trim());
  return text === null ? invalid : { ok: true, changes: [{ rowId, text }] };
}

export function disconnectPin(rows: readonly CanvasRow[], results: readonly (RowResult | undefined)[], settings: Settings, req: { rowId: string; pinIndex: number }): NodeMutationResult {
  return editPin(rows, results, settings, req.rowId, req.pinIndex);
}

export function setPinValue(rows: readonly CanvasRow[], results: readonly (RowResult | undefined)[], settings: Settings, req: { rowId: string; pinIndex: number; value: string }): NodeMutationResult {
  return editPin(rows, results, settings, req.rowId, req.pinIndex, req.value);
}

/** The new row's text, plus any existing rows to change in the same edit. */
export interface SpawnPlan { text: string; changes: NodeChange[] }

export function planSpawnNode(rows: readonly CanvasRow[], results: readonly (RowResult | undefined)[], settings: Settings, req: {
  templateId: string; connectFrom?: { rowId: string; fromPort?: string }; toPin?: number;
}): SpawnPlan | null {
  const template = byId.get(req.templateId);
  if (!template) return null;
  const name = template === plotTemplate || template === quadTemplate ? null : nextNodeName(rows, results, template === numberTemplate ? 'a' : 'n');
  const text = template.build(name, template.inputs.map((pin) => pin.defaultValue));
  if (!req.connectFrom) return { text, changes: [] };
  // This row lives only for validation. The front end assigns the real id when applying the plan.
  let id = '#new-node';
  while (rows.some((r) => r.id === id)) id += '#';
  const toPin = req.toPin ?? 0;
  const attached = connectPin([...rows, { id, kind: 'expr', text }], results, settings, {
    fromId: req.connectFrom.rowId, fromPort: req.connectFrom.fromPort, toId: id, toPin,
  });
  if (!attached.ok) return null;
  const changes = attached.changes.filter((change) => change.rowId !== id);
  return { text: attached.changes.find((change) => change.rowId === id)!.text, changes };
}

/** A cubic with horizontal tangents at the source and destination sockets. */
export function bezierWirePath(from: Point, to: Point): string {
  const reach = Math.max(24, Math.abs(to.x - from.x) * 0.5, Math.abs(to.y - from.y) * 0.25);
  return `M${from.x},${from.y} C${from.x + reach},${from.y} ${to.x - reach},${to.y} ${to.x},${to.y}`;
}
