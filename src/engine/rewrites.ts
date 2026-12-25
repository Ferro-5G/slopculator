// Lines that give an answer, but likely not the one meant: a note under the line, and the line rewritten to mean the
// other reading. The answer itself never changes. The front ends offer the rewrite as a button (lineFixes in
// src/ui/errortext.ts).
import { BUILTINS } from './builtins';
import { nodeSpan } from './diagnostics';
import { warningNote } from './errors';
import { tokenize, withoutThousands } from './lexer';
import { Lru } from './memo';
import { inParens, isMixed, parseSpanned, type Node, type Spanned } from './parser';

export interface Rewrite {
  note: string;
  /** The whole line, rewritten. */
  text: string;
}

/** What a name is defined as, or undefined when the sheet has no such variable. */
type Definition = (name: string) => Node | undefined;
/** What part of the line works out to, or undefined when it has no answer by itself, as in a function's own inputs. */
type Worth = (part: Node) => unknown;

/** The percent a variable holds, with its sign: 18% for tip = 18%, or for t = tip. Null when it isn't one. */
function percentIn(n: Node | undefined, defined: Definition, seen: readonly string[] = []): { of: Node; minus: boolean } | null {
  if (!n) return null;
  if (n.k === 'post' && n.op === '%') return { of: n.a, minus: false };
  if (n.k === 'un') {
    const p = percentIn(n.a, defined, seen);
    return p && { of: p.of, minus: !p.minus };
  }
  return n.k === 'id' && !seen.includes(n.name) ? percentIn(defined(n.name), defined, [...seen, n.name]) : null;
}

/** 1, a percent, or a sum of those, where adding a rate is what was meant: 1 + tip, state + city. */
function isRate(n: Node, defined: Definition): boolean {
  if (n.k === 'num') return n.v === 1;
  if (n.k === 'bin' && !isMixed(n)) return (n.op === '+' || n.op === '-') && isRate(n.a, defined) && isRate(n.b, defined);
  return percentIn(n, defined) !== null || (n.k === 'un' && isRate(n.a, defined));
}

type Sum = Extract<Node, { k: 'bin' }>;
type Name = Extract<Node, { k: 'id' }>;

/** A share of something, like p = 0.52 with a margin of error of 3%: adding the percent as a number is what was meant. */
function isShare(value: unknown): boolean {
  return typeof value === 'number' && Math.abs(value) <= 1;
}

/** Every a + tip and a − tip in a line where tip is a percent, the innermost first. A bound name isn't the sheet's. */
function percentSums(n: Node, defined: Definition, worth: Worth, bound: readonly string[], out: { sum: Sum; name: Name }[] = []): { sum: Sum; name: Name }[] {
  const visit = (c: Node, names = bound) => percentSums(c, defined, worth, names, out);
  switch (n.k) {
    case 'un': case 'post': case 'abs':
      visit(n.a);
      break;
    case 'bin':
      visit(n.a);
      visit(n.b);
      if ((n.op === '+' || n.op === '-') && n.b.k === 'id' && !bound.includes(n.b.name) && percentIn(n.b, defined) && !isRate(n.a, defined) && !isShare(worth(n.a))) out.push({ sum: n, name: n.b });
      break;
    case 'call': {
      const local = n.args[1];
      const names = local?.k === 'id' && (n.name === '_with' || BUILTINS[n.name]?.binds) ? [...bound, local.name] : bound;
      for (const a of n.args) visit(a, names);
      break;
    }
    case 'point': case 'vec': case 'bracket': case 'list': case 'rel':
      for (const c of n.items) visit(c);
      break;
    case 'piece':
      for (const b of n.branches) for (const c of [b.cond, b.val]) if (c) visit(c);
      break;
  }
  return out;
}

const spannedCache = new Lru<string, Spanned>(256);

/**
 * bill + tip, with tip = 18%: 84.50 + 18% adds 18% of 84.50, but a name holds the number 0.18, so this adds 0.18. The
 * rewrite is bill * (1 + tip).
 * @param ast the line's tree, which says quickly that most lines have nothing to rewrite
 * @param params the line's own inputs, when it defines a function
 */
export function percentRewrite(ast: Node, text: string, defined: Definition, worth: Worth, params: readonly string[] = []): Rewrite | null {
  if (!percentSums(ast, defined, worth, params).length) return null;
  let read = spannedCache.get(text);
  if (!read) {
    try {
      // A bracket may go round part of the line, where 1,200 would be a point.
      read = parseSpanned(withoutThousands(text));
    } catch {
      return null;
    }
    spannedCache.set(text, read);
  }
  const sums = percentSums(read.tree, defined, worth, params);
  const rewritten = new Set<Node>(sums.map((s) => s.sum));
  const edits: { from: number; to: number; put: string }[] = [];
  for (const { sum, name } of sums) {
    const left = nodeSpan(read, sum.a), right = nodeSpan(read, name);
    if (!left || !right) return null;
    // A sum on the left is taken whole, as 100 + 5 + 18% takes 18% of 105. One rewritten here is a product by now.
    const wrap = sum.a.k === 'bin' && (sum.a.op === '+' || sum.a.op === '-') && !isMixed(sum.a) && !inParens(sum.a) && !rewritten.has(sum.a);
    if (wrap) edits.push({ from: left[0], to: left[0], put: '(' });
    edits.push({ from: left[1], to: right[1], put: `${wrap ? ')' : ''} * (1 ${sum.op} ${name.name})` });
  }
  let out = read.text;
  for (const e of edits.sort((a, b) => b.from - a.from)) out = out.slice(0, e.from) + e.put + out.slice(e.to);

  const { sum, name } = sums[0];
  const held = percentIn(name, defined)!;
  const sign = held.minus ? '-' : '';
  const amount = held.of.k === 'num' && String(held.of.v).length <= 8 ? held.of.v : null;
  const does = sum.op === '+' ? 'adds' : 'takes off', to = sum.op === '+' ? 'add' : 'take off';
  const number = amount === null ? 'its value as a plain number' : `${sign}${Number((amount / 100).toPrecision(12))}`;
  const percent = amount === null ? 'the percent' : `${sign}${amount}%`;
  return { note: warningNote(`${name.name} ${does} ${number}, not ${amount === null ? 'a percent' : percent} of the amount. Multiply by (1 ${sum.op} ${name.name}) to ${to} ${percent}`), text: out };
}

/**
 * 5 x 3, with x typed for a times sign: x is a variable, so the line draws a graph. The rewrite is 5 * 3. Only when
 * every x stands between two plain numbers with a space on each side, so 5x, 2 x + 3 and x = 5 are left alone.
 */
export function timesRewrite(text: string): Rewrite | null {
  if (!/\d\s+x\s+[\d.$]/.test(text) || text.includes('\\')) return null;
  let toks;
  try {
    toks = tokenize(text);
  } catch {
    return null;
  }
  let out = '';
  let from = 0;
  for (let k = 0; k < toks.length; k++) {
    const t = toks[k];
    if (t.type !== 'ident' || (t.value !== 'x' && t.value !== 'y')) continue;
    const between = t.value === 'x' && toks[k - 1]?.type === 'num' && toks[k + 1].type === 'num' && /\s/.test(text[t.pos - 1]) && /\s/.test(text[t.pos + 1]);
    if (!between) return null;
    out += `${text.slice(from, t.pos)}*`;
    from = t.pos + 1;
  }
  return from ? { note: warningNote('x is a variable here, so this draws a graph. Use × or * to multiply'), text: out + text.slice(from) } : null;
}
