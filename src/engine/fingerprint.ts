import { inParens, type Node } from './parser';
import { type Env } from './evaluator';
import { lettersOf, namesIn } from './ast';
import { Lru } from './memo';
import { CalcError, TOO_BIG } from './errors';
import { MAX_CALL_DEPTH } from './resolve';

/** Built-ins that pull from the sheet's sequential PRNG stream, whose draws change if an earlier random line changes. */
const RANDOM_NAMES = new Set(['random', 'rand', 'randint', 'randnorm', 'randbin', 'shuffle']);

/**
 * key is equal for two evaluations exactly when the expression and every definition it can reach are the same.
 * reachesAns is set when it reaches ans, whose meaning depends on how far the sheet has been evaluated, not only on
 * text: such a key is only good for this moment. reachesRandom is set when it reaches a random built-in, whose
 * draws shift when an earlier random row on the sheet changes.
 */
export interface Fingerprint {
  key: string;
  reachesAns: boolean;
  reachesRandom: boolean;
}

export class Fingerprints {
  private sigs = new Map<string, Fingerprint>();

  /**
   * Names whose signature is being worked out, or is worked out but belongs to a cycle that isn't closed yet, by visit
   * order (Tarjan's strongly connected components). A name reached again while open reads as a placeholder, and a
   * signature that read one is only partial: kept as it is, g in f(x) = …g(x−1)…, g(x) = …f(x−1)… would never see
   * f's body change. So nothing in a cycle is kept until the cycle's first name finishes, and then every member gets
   * that name's signature, which covers every member's body.
   */
  private visiting = new Map<string, { index: number; sig?: Fingerprint }>();
  private visitOrder: string[] = [];
  private visitSeq = 0;
  /** Earliest open name the signature being worked out has reached. */
  private reached = Infinity;
  private depth = 0;

  constructor(private env: Env, private parent?: Fingerprints) {}

  private cachedSig(name: string): Fingerprint | undefined {
    return this.sigs.get(name) ?? (this.env.hasOwnName(name) ? undefined : this.parent?.cachedSig(name));
  }

  of(node: Node, _row: number): Fingerprint {
    const d = this.depends(node);
    const uncacheable = d.reachesAns || d.reachesRandom;
    return { key: uncacheable ? '' : `${sig(node)}{${d.key}}`, reachesAns: d.reachesAns, reachesRandom: d.reachesRandom };
  }

  ofFunc(name: string): Fingerprint {
    return this.nameSig(name);
  }

  private depends(node: Node): Fingerprint {
    const parts: string[] = [];
    let reachesAns = false;
    let reachesRandom = false;
    for (const name of namesIn(node)) {
      const d = this.nameSig(name);
      if (d.key) parts.push(d.key);
      reachesAns ||= d.reachesAns;
      reachesRandom ||= d.reachesRandom;
    }
    return { key: reachesAns || reachesRandom ? '' : parts.join(';'), reachesAns, reachesRandom };
  }

  private nameSig(name: string): Fingerprint {
    const hit = this.cachedSig(name);
    if (hit !== undefined) return hit;
    const open = this.visiting.get(name);
    if (open) {
      this.reached = Math.min(this.reached, open.index);
      // The placeholder for ans counts as ans itself: tan can reach a = ans by letter splitting while ans is still being
      // worked out, and that view must not be kept either.
      return open.sig ?? (name === 'ans'
        ? { key: '', reachesAns: true, reachesRandom: false }
        : { key: `${name}:cycle`, reachesAns: false, reachesRandom: false });
    }
    // The signature also visits conditional branches. Bound its recursion even when the graph may never take them.
    if (this.depth >= 2 * MAX_CALL_DEPTH) throw new CalcError(TOO_BIG);
    const me: { index: number; sig?: Fingerprint } = { index: ++this.visitSeq };
    this.visiting.set(name, me);
    this.visitOrder.push(name);
    const outer = this.reached;
    this.reached = me.index;
    let out: Fingerprint;
    this.depth++;
    try {
      out = this.signatureOf(name);
    } catch (e) {
      // The outermost frame owns the unfinished component. Keep only the completed signatures.
      if (this.depth === 1) {
        this.visiting.clear();
        this.visitOrder.length = 0;
        this.reached = Infinity;
      }
      throw e;
    } finally {
      this.depth--;
    }
    const low = this.reached;
    this.reached = Math.min(outer, low);
    me.sig = out;
    if (low < me.index) return out;
    const members: string[] = [];
    let k: string;
    do {
      k = this.visitOrder.pop()!;
      this.visiting.delete(k);
      members.push(k);
    } while (k !== name);
    // Keep within-pass results even when reachesAns/reachesRandom is true so chains stay O(N); cross-sheet caches
    // still check print.reachesAns || print.reachesRandom and refuse to store them.
    this.sigs.set(name, out);
    const uncacheable = out.reachesAns || out.reachesRandom;
    for (const m of members) {
      if (m !== name) this.sigs.set(m, uncacheable ? out : { key: intern(`${m}@${out.key}`), reachesAns: false, reachesRandom: false });
    }
    return out;
  }

  private signatureOf(name: string): Fingerprint {
    const env = this.env;
    const def = env.varDef(name);
    const fn = env.funcDef(name);
    let text = '';
    let reachesAns = false;
    let reachesRandom = !fn && RANDOM_NAMES.has(name.toLowerCase());
    const withDeps = (head: string, node: Node): string => {
      const d = this.depends(node);
      reachesAns ||= d.reachesAns;
      reachesRandom ||= d.reachesRandom;
      return reachesAns || reachesRandom ? '' : `${head}${sig(node)}{${d.key}}`;
    };
    // A variable holding a ready value has no text to compare, so its key never repeats.
    if (def) text = def.node ? withDeps(`${name}=`, def.node) : `${name}=?${++uncached}`;
    else if (fn) text = withDeps(`${name}(${fn.params.join(',')})=`, fn.body);
    else if (name === 'ans') return { key: '', reachesAns: true, reachesRandom: false };
    else if (!reachesRandom) {
      const letters = (lettersOf(name) ?? []).map((ch) => this.nameSig(ch));
      reachesAns = letters.some((l) => l.reachesAns);
      reachesRandom = letters.some((l) => l.reachesRandom);
      text = reachesAns || reachesRandom ? '' : letters.map((l) => l.key).filter(Boolean).join(',');
    }
    return { key: reachesAns || reachesRandom ? '' : intern(text), reachesAns, reachesRandom };
  }
}

/**
 * Signatures by content, as short ids. Each one used to spell out every dependency's signature in full, so a diamond
 * of definitions (a₂ = a₁ + b₁, b₂ = a₁ − b₁, …) doubled the text at every level: 56 one-line definitions ran out of
 * memory. Equal text still gets an equal id, and ids are never reused, so forgetting one only costs cache hits.
 */
const interned = new Lru<string, string>(8_000);
let internSeq = 0;
function intern(signature: string): string {
  if (!signature) return signature;
  let id = interned.get(signature);
  if (id === undefined) {
    id = `#${(++internSeq).toString(36)}`;
    interned.set(signature, id);
  }
  return id;
}

let uncached = 0;

const sigs = new WeakMap<Node, string>();

/** A compact, unambiguous text form of a syntax tree. Parsed trees are shared and immutable, so it's computed once per tree. */
function sig(n: Node): string {
  let s = sigs.get(n);
  if (s === undefined) {
    // Grouping changes a power's meaning ((ab)^2 against ab^2), so it is part of the key.
    s = inParens(n) ? `g(${sigOf(n)})` : sigOf(n);
    sigs.set(n, s);
  }
  return s;
}

function sigOf(n: Node): string {
  switch (n.k) {
    case 'num': return n.s ?? String(n.v);
    case 'str': return JSON.stringify(n.s);
    case 'id': return `$${n.name}`;
    case 'un': return `(-${sig(n.a)})`;
    case 'bin': return `(${sig(n.a)}${n.op}${sig(n.b)})`;
    case 'post': return `(${sig(n.a)}${n.op})`;
    case 'abs': return `|${sig(n.a)}|`;
    case 'call': return `${n.dot ? '.' : ''}${n.name}${n.base ? `_${sig(n.base)}` : ''}(${n.args.map(sig).join(',')})`;
    case 'point': case 'vec': case 'bracket': case 'list': return `${n.k}[${n.items.map(sig).join(',')}]`;
    case 'piece': return `piece[${n.branches.map((b) => `${b.cond ? sig(b.cond) : ''}:${b.val ? sig(b.val) : ''}`).join(',')}]`;
    case 'rel': return `rel[${n.items.map(sig).join(',')}|${n.ops.join(',')}]`;
  }
}
