import { CalcError, MAX_EXACT_BITS, MAX_EXPR_LENGTH, TOO_BIG } from './errors';
import { fromLatex } from './latex';

type TokType = 'num' | 'ident' | 'op' | 'str' | 'eof';

export interface Token {
  type: TokType;
  value: string;
  num?: number;
  pos: number;
  /** On a [: nothing but the bracket separates it from what came before, as in L[2]. */
  glued?: boolean;
  /** On the whole part of a mixed number, 2 1/4: the next three tokens are its fraction. */
  mixed?: boolean;
  /** On a number typed with thousands commas, 3,400. Its value has none. */
  commas?: boolean;
  /** On the bracket a one-character fraction like ½ opens. */
  vulgar?: boolean;
}

const NAME_ALIASES: Record<string, string> = {
  pi: 'π',
  mu: 'μ',
  sigma: 'σ',
  theta: 'θ',
  phi: 'φ',
  alpha: 'α',
  beta: 'β',
  lambda: 'λ',
  tau: 'τ',
  infinity: 'inf',
  Infinity: 'inf',
  infty: 'inf',
  // A TI's Ans key. One name everywhere, so whatever asks whether a line reads the answer above sees that it does.
  Ans: 'ans',
  ANS: 'ans',
  '∞': 'inf',
};

const CHAR_MAP: Record<string, string> = {
  '−': '-',
  '–': '-',
  '×': '*',
  '·': '*',
  '⋅': '*',
  '∙': '*',
  '•': '*',
  '∗': '*',
  '÷': '/',
  '⁄': '/',
  '∕': '/',
  '≤': '<=',
  '≥': '>=',
  '≠': '!=',
  '→': '->',
  '∼': '~',
  '′': "'",
  '’': "'",
  '…': '...',
  'ᵀ': 'ᵀ',
};

/** The big operators, by the function each one is. */
const BIG_OPS: Record<string, string> = { '∑': 'sum', '∏': 'prod', '∫': 'int' };

/** One-character fractions, as [numerator, denominator]. */
const VULGAR: Record<string, [number, number]> = {
  '½': [1, 2], '⅓': [1, 3], '⅔': [2, 3], '¼': [1, 4], '¾': [3, 4], '⅕': [1, 5], '⅖': [2, 5], '⅗': [3, 5], '⅘': [4, 5],
  '⅙': [1, 6], '⅚': [5, 6], '⅐': [1, 7], '⅛': [1, 8], '⅜': [3, 8], '⅝': [5, 8], '⅞': [7, 8], '⅑': [1, 9], '⅒': [1, 10],
};
export const VULGAR_FRACTIONS = Object.keys(VULGAR).join('');

/**
 * Functions that take one input without brackets: "sin 30" is sin(30), and so is "sin30". The parser reads the bare
 * input; the lexer needs the names to split "sin30" into sin and 30.
 */
export const PREFIX_FUNCS = new Set([
  'sin', 'cos', 'tan', 'csc', 'sec', 'cot',
  'asin', 'acos', 'atan', 'acsc', 'asec', 'acot',
  'arcsin', 'arccos', 'arctan',
  'sinh', 'cosh', 'tanh',
  'ln', 'log', 'exp',
  'sqrt', 'cbrt', 'abs', 'floor', 'ceil', 'round', 'sign',
]);

const SUBSCRIPT_DIGITS = '₀₁₂₃₄₅₆₇₈₉';

/** Spaces that group digits: 1 000 000, also with the no-break and thin spaces that copied numbers carry. */
const GROUP_SPACES = new Set([' ', '\u00a0', '\u2009', '\u202f']);
/** Everything that groups digits, for a character class. */
export const GROUPING = `,${[...GROUP_SPACES].join('')}`;
const GROUPING_MARKS = new RegExp(`[${GROUPING}]`, 'g');
/** A typed number without what groups its digits: 1,250 is 1250. */
export const ungrouped = (number: string): string => number.replace(GROUPING_MARKS, '');

/** The end of a run of space-separated three-digit groups starting at i (i itself when there's none). */
function digitGroups(src: string, i: number): number {
  while (GROUP_SPACES.has(src[i]) && /^\d{3}(?!\d)/.test(src.slice(i + 1, i + 5))) i += 4;
  return i;
}

/**
 * The end of the thousands commas after the one to three digits from start to i (i itself when there are none). 0,500
 * is left alone, since only a decimal comma writes that, and so are a mix of separators like 1,200 300 and a number
 * right after a comma, which is part of a run already refused.
 */
export function commaGroups(src: string, start: number, i: number): number {
  if (src[i] !== ',' || src[start] === '0' || src[start - 1] === ',' || continuesName(src, start - 1)) return i;
  let j = i;
  while (src[j] === ',' && /^\d{3}(?!\d)/.test(src.slice(j + 1, j + 5))) j += 4;
  return (src[j] === ',' && isDigit(src.charCodeAt(j + 1))) || digitGroups(src, j) > j ? i : j;
}

const MULTI_OPS = ['<=', '>=', '**', '==', '->', '..', ':=', '<>', '=<', '=>'];
/** Other spellings of an operator. */
const SAME_OP: Record<string, string> = { '**': '^', '==': '=', '..': '...', ':=': '=', '<>': '!=', '=<': '<=', '=>': '>=' };
const SINGLE_OPS = new Set('+-*/^!%°,()[]{}|=<>:⟨⟩√∛~\'ᵀ'.split(''));

const SUPERSCRIPTS: Record<string, string> = {
  '²': '2',
  '³': '3',
  '⁻': '-',
  '¹': '1',
  '⁰': '0',
  '⁴': '4',
  '⁵': '5',
  '⁶': '6',
  '⁷': '7',
  '⁸': '8',
  '⁹': '9',
};

const TO_SUPERSCRIPT: Record<string, string> = {};
for (const [sup, plain] of Object.entries(SUPERSCRIPTS)) TO_SUPERSCRIPT[plain] = sup;

export function superscript(s: string): string {
  return [...s].map((c) => TO_SUPERSCRIPT[c] ?? c).join('');
}

function isIdentStart(ch: string): boolean {
  return /\p{L}/u.test(ch) && ch !== '√' && ch !== '∛';
}

export const isIdentifier = (s: string): boolean => /^(?:[\p{L}][\p{L}\p{N}_]*|__proto__)$/u.test(s);

function isIdentPart(ch: string): boolean {
  return /[\p{L}\p{N}_]/u.test(ch) && !(ch in SUPERSCRIPTS);
}

export function canonicalName(name: string): string {
  return Object.hasOwn(NAME_ALIASES, name) ? NAME_ALIASES[name] : name;
}

const isDigit = (c: number) => c >= 48 && c <= 57;
const isAsciiLetter = (c: number) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
const isGreek = (c: number) => c >= 0x370 && c <= 0x3ff;

function isSpace(src: string, i: number, c: number): boolean {
  if (c === 32 || (c >= 9 && c <= 13)) return true;
  return c > 127 && /\s/.test(src[i]);
}

function continuesName(src: string, i: number): boolean {
  if (i < 0 || i >= src.length) return false;
  const c = src.charCodeAt(i);
  if (c < 128) return isAsciiLetter(c) || isDigit(c) || c === 95;
  return !isGreek(c) && isIdentPart(src[i]);
}

const continuesSubscript = (src: string, i: number): boolean =>
  continuesName(src, i) || (src[i - 1] === '_' && isGreek(src.charCodeAt(i)) && isIdentPart(src[i]));

/** For each { in the text, the index of the } that closes it. One pass, whatever the nesting. */
function matchBraces(src: string): Map<number, number> {
  const out = new Map<number, number>();
  const open: number[] = [];
  for (let j = 0; j < src.length; j++) {
    if (src[j] === '{') open.push(j);
    else if (src[j] === '}' && open.length) out.set(open.pop()!, j);
  }
  return out;
}

/** The text the lexer reads for a line: a line that holds a backslash is LaTeX, read as its plain rewrite. */
export function lexedText(src: string): string {
  if (src.length > MAX_EXPR_LENGTH) throw new CalcError(TOO_BIG);
  if (!src.includes('\\')) return src;
  const plain = fromLatex(src);
  if (plain.length > MAX_EXPR_LENGTH) throw new CalcError(TOO_BIG);
  return plain;
}

const basedLiteral = /0(?:[xX]([0-9a-fA-F]+)|[bB]([01]+))(?![\p{L}\p{N}_.])/uy;

export function tokenize(src: string): Token[] {
  return tokenizeText(lexedText(src));
}

/** Tokenizes text that has already passed through `lexedText`. */
export function tokenizeText(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  const n = src.length;
  let braces: Map<number, number> | undefined;
  // A comma separates inside any bracket, and between the names after with, so it groups digits only outside them.
  let depth = 0;
  let separates = false;
  while (i < n) {
    const c = src.charCodeAt(i);
    // $ is money's sign or LaTeX's wrapper, and neither changes the math: $5 + $3, $x^2$.
    if (isSpace(src, i, c) || c === 36) {
      i++;
      continue;
    }
    const ch = src[i];
    if (c === 34 || ch === '“' || ch === '”') {
      const start = i;
      let j = i + 1;
      while (j < n && src[j] !== '"' && src[j] !== '”' && src[j] !== '“') j++;
      if (j >= n) throw new CalcError('Text needs a closing quote, like "km"', start);
      out.push({ type: 'str', value: src.slice(i + 1, j), pos: start });
      i = j + 1;
      continue;
    }
    if (c > 127) {
      if (ch in CHAR_MAP) {
        out.push({ type: 'op', value: CHAR_MAP[ch], pos: i });
        i++;
        continue;
      }
      if (ch === '∞') {
        out.push({ type: 'ident', value: 'inf', pos: i });
        i++;
        continue;
      }
      if (ch in BIG_OPS) {
        out.push({ type: 'ident', value: BIG_OPS[ch], pos: i });
        i++;
        if (src[i] === '_') {
          out.push({ type: 'op', value: '_', pos: i });
          i++;
        }
        continue;
      }
      if (ch in VULGAR) {
        const [top, bottom] = VULGAR[ch];
        const op = (value: string): Token => ({ type: 'op', value, pos: i });
        const numTok = (v: number): Token => ({ type: 'num', value: String(v), num: v, pos: i });
        out.push({ ...op('('), vulgar: true }, numTok(top), op('/'), numTok(bottom), op(')'));
        i++;
        continue;
      }
      if (ch in SUPERSCRIPTS) {
        let j = i;
        let exp = '';
        while (j < n && src[j] in SUPERSCRIPTS) {
          exp += SUPERSCRIPTS[src[j]];
          j++;
        }
        // ⁻5 is negative five on a TI, whose negative sign sits high.
        if (exp === '-' && j < n && (isDigit(src.charCodeAt(j)) || src[j] === '.')) {
          out.push({ type: 'op', value: '-', pos: i });
          i = j;
          continue;
        }
        // ³√8 is a cube root: the raised number is the root's index.
        if (src[j] === '√' && /^\d+$/.test(exp)) {
          out.push({ type: 'op', value: '√', num: Number(exp), pos: i });
          i = j + 1;
          continue;
        }
        out.push({ type: 'op', value: '^', pos: i });
        if (exp.startsWith('-')) {
          out.push({ type: 'op', value: '-', pos: i });
          exp = exp.slice(1);
        }
        if (exp === '') throw new CalcError('Superscript minus needs a number after it', i);
        out.push({ type: 'num', value: exp, num: Number(exp), pos: i });
        i = j;
        continue;
      }
    }
    if (c === 46) {
      // 1...5 and 1..5 are ranges, and so is the … character.
      if (src[i + 1] === '.') {
        const len = src[i + 2] === '.' ? 3 : 2;
        out.push({ type: 'op', value: '...', pos: i });
        i += len;
        continue;
      }
      // P.x and normaldist(0, 1).cdf(1): a dot between a value and a name reads a part of it.
      const before = out[out.length - 1];
      const afterValue = i > 0 && !isSpace(src, i - 1, src.charCodeAt(i - 1)) && before !== undefined && (before.type === 'ident' || (before.type === 'op' && (before.value === ')' || before.value === ']' || before.value === '}')));
      if (afterValue && i + 1 < n && isIdentStart(src[i + 1])) {
        out.push({ type: 'op', value: '.', pos: i });
        i++;
        continue;
      }
    }
    // 0x1F and 0b101, as code writes sixteen's and two's digits.
    if (c === 48) {
      basedLiteral.lastIndex = i;
      const based = basedLiteral.exec(src);
      if (based) {
        // The token's text is the exact whole number, so exact math reads 0x20000000000001 past the double's 2^53.
        const digits = (based[1] ?? based[2]).replace(/^0+/, '') || '0';
        if (digits.length * (based[1] ? 4 : 1) > MAX_EXACT_BITS) throw new CalcError(TOO_BIG, i);
        const v = BigInt((based[1] ? '0x' : '0b') + digits);
        out.push({ type: 'num', value: v.toString(), num: Number(v), pos: i });
        i += based[0].length;
        continue;
      }
    }
    if (isDigit(c) || c === 46) {
      const start = i;
      let dot = false;
      while (i < n) {
        const d = src.charCodeAt(i);
        if (d === 46) {
          if (dot || src[i + 1] === '.') break;
          dot = true;
        } else if (!isDigit(d)) break;
        i++;
      }
      // 1 000 000 is a million: a space before each group of exactly three digits groups them. 12 3 still multiplies.
      // 1,000,000 is one too, wherever a comma has nothing to separate.
      let commas = false;
      if (!dot && i - start <= 3) {
        const byComma = depth === 0 && !separates ? commaGroups(src, start, i) : i;
        commas = byComma > i;
        const grouped = commas ? byComma : digitGroups(src, i);
        if (grouped > i) {
          i = grouped;
          if (src.charCodeAt(i) === 46) {
            dot = true;
            i++;
            while (i < n && isDigit(src.charCodeAt(i))) i++;
          }
        }
      }
      // Copied decimals group digits to the right of the point in threes, with a shorter final group.
      // Keep an ordinary space after the decimal available for implicit multiplication.
      if (dot && i - start >= 4 && src[i - 4] === '.') {
        while (src[i] !== ' ' && GROUP_SPACES.has(src[i])) {
          const group = /^\d{1,3}(?!\d)/.exec(src.slice(i + 1, i + 5));
          if (!group) break;
          i += 1 + group[0].length;
          if (group[0].length < 3) break;
        }
      }
      let s = ungrouped(src.slice(start, i));
      if (s === '.') throw new CalcError('A lone "." is not a number', start);
      const e = src.charCodeAt(i);
      // 3ᴇ5 is how a TI prints 3 × 10⁵.
      if (e === 101 || e === 69 || src[i] === 'ᴇ') {
        let j = i + 1;
        const sign = src[j];
        const negative = sign === '-' || sign === '−' || sign === '⁻' || sign === '–';
        if (negative || sign === '+') j++;
        const digits = j;
        if (isDigit(src.charCodeAt(j))) {
          while (j < n && isDigit(src.charCodeAt(j))) j++;
          s += 'e' + (negative ? '-' : src.slice(i + 1, digits)) + src.slice(digits, j);
          i = j;
        }
      }
      out.push({ type: 'num', value: s, num: Number(s), pos: start, ...(commas && { commas }) });
      // 5C2 and 5P2, as calculators print them: nCr and nPr between two whole numbers.
      const cp = src[i];
      if ((cp === 'C' || cp === 'P') && /^\d+$/.test(s) && isDigit(src.charCodeAt(i + 1))) {
        out.push({ type: 'ident', value: cp === 'C' ? 'nCr' : 'nPr', pos: i });
        i++;
      }
      continue;
    }
    // χ²cdf( is how a TI names the chi-square functions.
    if ((ch === 'χ' || ch === 'X') && src[i + 1] === '²') {
      const kind = /^(cdf|pdf)/.exec(src.slice(i + 2, i + 5));
      if (kind) {
        out.push({ type: 'ident', value: `chi2${kind[1]}`, pos: i });
        i += 5;
        continue;
      }
    }
    // unit circle(θ) is unitcircle(θ): the two words before a bracket name the one function.
    if (ch === 'u' && src.startsWith('unit', i) && !continuesName(src, i + 4) && (i === 0 || !continuesName(src, i - 1))) {
      const m = /^unit[ \t]+circle(?=\s*\()/.exec(src.slice(i, i + 40));
      if (m) {
        out.push({ type: 'ident', value: 'unitcircle', pos: i });
        i += m[0].length;
        continue;
      }
    }
    // This name has leading underscores. A single underscore still introduces a subscript or bound.
    if (ch === '_' && src.startsWith('__proto__', i) && !continuesName(src, i + 9)) {
      out.push({ type: 'ident', value: '__proto__', pos: i });
      i += 9;
      continue;
    }
    if (c < 128 ? isAsciiLetter(c) : isIdentStart(ch)) {
      const start = i;
      i++;
      if (!isGreek(c) || src[i] === '_') while (continuesSubscript(src, i)) i++;
      let name = src.slice(start, i);
      // A one-input function typed against its number, or against x, reads as the spaced form: sin30 is sin 30, sqrt16
      // is sqrt 16, sinx is sin x. Digits right before a bracket stay in the name (atan2(y, x)), except after log:
      // log2(8) is log base 2, as log_2(8) is.
      const glued = /^([a-z]+)(?:\d|x$)/.exec(name);
      if (glued && PREFIX_FUNCS.has(glued[1])) {
        const fn = glued[1];
        let j = start + fn.length;
        while (isDigit(src.charCodeAt(j))) j++;
        let k = i;
        while (src[k] === ' ') k++;
        const call = j === i && src[k] === '(';
        if (call && fn === 'log') name = `log_${src.slice(start + fn.length, i)}`;
        else if (!call) {
          name = fn;
          i = start + fn.length;
        }
      }
      const sub = /^log([₀-₉]+)$/.exec(name);
      if (sub) name = `log_${[...sub[1]].map((d) => SUBSCRIPT_DIGITS.indexOf(d)).join('')}`;
      // log_0.5(4): the base can be a decimal.
      if (/^log_\d+$/.test(name) && src[i] === '.' && isDigit(src.charCodeAt(i + 1))) {
        const from = i;
        i++;
        while (isDigit(src.charCodeAt(i))) i++;
        name += src.slice(from, i);
      }
      // x_{1} is x_1 and a_{max} is a_max, as LaTeX writes a subscript. A subscript that isn't a plain name or number
      // belongs to a big operator, sum_{n=1}^{10}: the name ends before it, and the parser reads the bounds.
      let bound = false;
      while (name.endsWith('_') && (src[i] === '{' || src[i] === '(')) {
        const close = src[i] === '{' ? (braces ??= matchBraces(src)).get(i) ?? -1 : -1;
        const inner = close < 0 ? '' : src.slice(i + 1, close).trim();
        const subName = /^[\p{L}\p{N}]+(?:_\{?[\p{L}\p{N}]+|\})*$/u.test(inner);
        if (subName || (name === 'log_' && /^\d+\.\d+$/.test(inner))) {
          name += inner.replace(/[{}]/g, '');
          i = close + 1;
          if (src[i] === '_') {
            const next = i++;
            while (continuesSubscript(src, i)) i++;
            name += src.slice(next, i);
          }
        } else {
          name = name.slice(0, -1);
          bound = name.length > 0;
          break;
        }
      }
      if (name) out.push({ type: 'ident', value: canonicalName(name), pos: start });
      if (name === 'with' || name === 'where') separates = true;
      if (bound) out.push({ type: 'op', value: '_', pos: i - 1 });
      continue;
    }
    // 1 != 2 is "not equal". Against its number, 5!=120 is still five factorial, equal to 120.
    if (ch === '!' && src[i + 1] === '=' && src[i + 2] !== '=' && i > 0 && isSpace(src, i - 1, src.charCodeAt(i - 1))) {
      out.push({ type: 'op', value: '!=', pos: i });
      i += 2;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (MULTI_OPS.includes(two)) {
      out.push({ type: 'op', value: SAME_OP[two] ?? two, pos: i });
      i += 2;
      continue;
    }
    if (SINGLE_OPS.has(ch)) {
      const tok: Token = { type: 'op', value: ch, pos: i };
      if (ch === '[' && i > 0 && !isSpace(src, i - 1, src.charCodeAt(i - 1))) tok.glued = true;
      out.push(tok);
      if ('([{⟨'.includes(ch)) depth++;
      else if (')]}⟩'.includes(ch)) depth--;
      i++;
      continue;
    }
    const cp = src.codePointAt(i)!;
    const glyph = String.fromCodePoint(cp);
    const character = /\p{C}/u.test(glyph) ? `U+${cp.toString(16).toUpperCase().padStart(4, '0')}` : JSON.stringify(glyph);
    throw new CalcError(`Unexpected character ${character}`, i);
  }
  out.push({ type: 'eof', value: '', pos: n });
  groupExponents(out);
  return mixedNumbers(src, out);
}

/** The text with the commas out of its numbers: 3,400 + 1 is 3400 + 1. For putting a line inside a bracket, where a comma separates. */
export function withoutThousands(text: string): string {
  if (!/\d,\d{3}/.test(text)) return text;
  const src = lexedText(text);
  const toks = tokenize(src);
  let out = '';
  let from = 0;
  toks.forEach((t, k) => {
    if (!t.commas) return;
    const end = toks[k + 1].pos;
    out += src.slice(from, t.pos) + src.slice(t.pos, end).replaceAll(',', '');
    from = end;
  });
  return from ? out + src.slice(from) : text;
}

/**
 * Finds the mixed numbers, 2 1/4: a whole number, a space, then a fraction of two whole numbers typed together. Marks
 * each one's whole part, so the parser reads the four tokens as the one number 2 + 1/4. 1½ and 1 ½ are the same.
 *
 * Only where nothing else has a claim on either end, so the rest stays the product it always was:
 * - 3 1 1/2, 2^3 1/2, √2 1/4 and x2 1/4, where the whole part belongs to what is before it.
 * - 2 1/4^2, 2 1/4x and 2 3/4/5, where the 4 belongs to what is after it.
 */
function mixedNumbers(src: string, toks: Token[]): Token[] {
  if (!toks.some((t, k) => t.type === 'num' && (toks[k + 1].type === 'num' || toks[k + 1].vulgar))) return toks;
  const out: Token[] = [];
  let bars = 0;
  for (let k = 0; k < toks.length; k++) {
    const whole = toks[k], next = toks[k + 1];
    if (whole.type === 'op' && whole.value === '|') bars++;
    if (whole.type !== 'num' || !(next.type === 'num' || next.vulgar) || !startsMixed(src, toks, k, bars % 2 === 1)) {
      out.push(whole);
      continue;
    }
    out.push({ ...whole, mixed: true });
    // The two brackets that ½ carries go: the fraction is part of the number.
    if (next.vulgar) {
      out.push(...toks.slice(k + 2, k + 5));
      k += 5;
    }
  }
  return out;
}

/** Whether the number at token k and the fraction after it are one number. `inBars`: an open | is waiting for its close. */
function startsMixed(src: string, toks: Token[], k: number, inBars: boolean): boolean {
  const whole = toks[k], next = toks[k + 1];
  const gap = src.slice(whole.pos, next.pos);
  // 1½, with no space, is one and a half whatever is around it.
  if (next.vulgar && !/\s$/.test(gap)) return /^\d+$/.test(whole.value);
  if (!/^\d+(?:[ ,\u00a0\u2009\u202f]\d{3})*\s+$/.test(gap)) return false;
  const end = next.vulgar ? next.pos + 1 : fractionEnd(src, toks, k + 1);
  return end > 0 && startsNumber(src, toks, k) && endsNumber(toks[k + (next.vulgar ? 6 : 4)], end, inBars);
}

/** Where the fraction 1/4 at token k ends, or -1 when it isn't two whole numbers either side of a slash with no spaces. */
function fractionEnd(src: string, toks: Token[], k: number): number {
  const slash = toks[k + 1], below = toks[k + 2];
  if (slash.type !== 'op' || slash.value !== '/' || src[slash.pos] === '÷' || below.type !== 'num') return -1;
  if (!/^\d+$/.test(src.slice(toks[k].pos, slash.pos)) || below.pos !== slash.pos + 1) return -1;
  const digits = /^\d+/.exec(src.slice(below.pos, below.pos + below.value.length + 1))?.[0];
  return digits === below.value ? below.pos + digits.length : -1;
}

/** Whether the number at token k stands apart from what is before it. */
function startsNumber(src: string, toks: Token[], k: number): boolean {
  const before = toks[k - 1];
  if (!before) return true;
  const at = toks[k].pos;
  if (before.type === 'num' || (before.type === 'ident' && (before.value === 'nCr' || before.value === 'nPr' || before.value === 'choose'))) return false;
  if (/[\p{L}\p{N}_.)\]}⟩/⁄∕]/u.test(src[at - 1] ?? '')) return false;
  if (before.type !== 'op') return true;
  const power = before.value === '-' && toks[k - 2]?.type === 'op' ? toks[k - 2] : before;
  return !['^', '_', '√', '∛'].includes(power.value);
}

/** Whether a fraction that ends at `end` stands apart from the token after it. */
function endsNumber(after: Token, end: number, inBars: boolean): boolean {
  if (after.type === 'num' || after.vulgar) return false;
  if (after.type === 'op' && (after.value === '^' || after.value === '!')) return false;
  if (after.pos > end) return true;
  // The | right after it closes |2 1/4|, or opens the |x| in 2 1/4|x|.
  if (after.value === '|') return inBars;
  return after.type === 'eof' || (after.type === 'op' && !'([{⟨√∛/._\''.includes(after.value));
}

/** 2^{10} is 2^(10): braces right after ^ group the exponent, as LaTeX writes it. One pass, whatever the nesting. */
function groupExponents(toks: Token[]): void {
  const open: { at: number; exponent: boolean }[] = [];
  for (let k = 0; k < toks.length; k++) {
    const t = toks[k];
    if (t.type !== 'op') continue;
    if (t.value === '{') open.push({ at: k, exponent: k > 0 && toks[k - 1].type === 'op' && toks[k - 1].value === '^' });
    else if (t.value === '}') {
      const o = open.pop();
      if (o?.exponent) {
        toks[o.at] = { ...toks[o.at], value: '(' };
        toks[k] = { ...t, value: ')' };
      }
    }
  }
}
