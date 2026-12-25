// Math copied out of Desmos, a textbook page or a chat arrives as LaTeX: \frac{1}{2}, \sqrt{x}, \left( \right), x_{1}.
// This rewrites it as the plain text the lexer reads. It only runs for a line that holds a backslash.

import { CalcError, MAX_EXPR_DEPTH, TOO_BIG } from './errors';

/** Commands that are a symbol or an operator in plain text. */
const SYMBOLS: Record<string, string> = {
  cdot: '*', times: '*', ast: '*', div: '/',
  le: '<=', leq: '<=', leqslant: '<=', ge: '>=', geq: '>=', geqslant: '>=', lt: '<', gt: '>', ne: '≠', neq: '≠',
  sim: '~', to: '→', rightarrow: '→', pm: '±', infty: '∞', degree: '°',
  pi: 'π', mu: 'μ', sigma: 'σ', theta: 'θ', phi: 'φ', varphi: 'φ', alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ',
  epsilon: 'ε', varepsilon: 'ε', lambda: 'λ', tau: 'τ', rho: 'ρ', varrho: 'ρ', omega: 'ω', eta: 'η', kappa: 'κ', varkappa: 'κ',
  nu: 'ν', xi: 'ξ', chi: 'χ', psi: 'ψ', zeta: 'ζ', upsilon: 'υ', vartheta: 'θ', varpi: 'π', varsigma: 'σ',
  Sigma: 'Σ', Pi: 'Π', Delta: 'Δ', Omega: 'Ω', Theta: 'Θ', Phi: 'Φ', Lambda: 'Λ', Gamma: 'Γ', Xi: 'Ξ', Psi: 'Ψ', Upsilon: 'Υ',
  sum: ' sum', prod: ' prod', int: ' int',
  lfloor: ' floor(', rfloor: ')', lceil: ' ceil(', rceil: ')', langle: '⟨', rangle: '⟩', lvert: '|', rvert: '|', vert: '|', mid: '|',
  lbrace: '{', rbrace: '}', lbrack: '[', rbrack: ']',
};

/** Commands that only space or size what follows, and say nothing. */
const SILENT = new Set(['displaystyle', 'textstyle', 'quad', 'qquad', 'limits', 'nolimits', 'cdots', 'dots', 'ldots']);

/** Commands whose one group is plain text or a name: \operatorname{mean} is mean. */
const NAMING = new Set(['operatorname', 'mathrm', 'mathit', 'mathbf', 'mathsf', 'text', 'textrm', 'textbf', 'textit', 'mbox']);
const MATRIX = new Set(['matrix', 'pmatrix', 'bmatrix', 'Bmatrix', 'smallmatrix']);
const DELIMITER_SIZE = /^(?:left|right|[bB]ig(?:g)?[lr]?)$/;

class Reader {
  private i = 0;
  constructor(private src: string) {}

  /** The group at i, without its braces: {…} whole, or one command, or one character. */
  private group(depth: number): string {
    if (depth >= MAX_EXPR_DEPTH) throw new CalcError(TOO_BIG);
    while (/\s/.test(this.src[this.i] ?? '')) this.i++;
    if (this.src[this.i] !== '{') {
      if (this.src[this.i] === '\\') return this.command(depth);
      if (this.i >= this.src.length) throw new CalcError('LaTeX command needs an argument');
      return this.src[this.i++];
    }
    this.i++;
    return this.run(true, depth);
  }

  /** Consumes ^\circ or ^{\circ} starting at a '^' and returns true when matched. */
  private degreeSup(): boolean {
    const m = /^\^\s*(?:\\circ(?![A-Za-z])|\{\s*\\circ\s*\})/.exec(this.src.slice(this.i));
    if (!m) return false;
    this.i += m[0].length;
    return true;
  }

  /** Text up to the end, or inside a group up to the } that closes it. Read once, left to right. */
  private run(inGroup: boolean, depth: number): string {
    if (depth >= MAX_EXPR_DEPTH) throw new CalcError(TOO_BIG);
    let out = '';
    while (this.i < this.src.length) {
      const ch = this.src[this.i];
      if (ch === '^' && this.degreeSup()) out += '°';
      else if (ch === '\\') out += this.command(depth);
      else if (inGroup && ch === '}') {
        this.i++;
        return out;
      } else if (inGroup && ch === '{') {
        // Braces that are the math's own, a list or a piecewise, stay as they are.
        this.i++;
        out += `{${this.run(true, depth + 1)}}`;
      } else {
        out += ch;
        this.i++;
      }
    }
    if (inGroup) throw new CalcError('LaTeX group needs a closing brace');
    return out;
  }

  /** A [..] after a command, as in \\sqrt[3]{8}, or null. */
  private option(): string | null {
    while (/\s/.test(this.src[this.i] ?? '')) this.i++;
    if (this.src[this.i] !== '[') return null;
    const end = this.src.indexOf(']', this.i);
    // An index is a number or a letter, so a long way to the ] means this [ opens something else.
    if (end < 0 || end - this.i > 40) return null;
    const inner = this.src.slice(this.i + 1, end);
    this.i = end + 1;
    return new Reader(inner).all();
  }

  private environment(name: string, depth: number): string {
    if (depth >= MAX_EXPR_DEPTH) throw new CalcError(TOO_BIG);
    const rows: string[][] = [];
    let cells: string[] = [], cell = '';
    const endRow = () => {
      if (!cells.length && !cell.trim()) return;
      rows.push([...cells, cell.trim()]);
      cells = [];
      cell = '';
    };
    while (this.i < this.src.length) {
      const ch = this.src[this.i];
      if (this.src.startsWith('\\end', this.i) && /[\s{]/.test(this.src[this.i + 4] ?? '')) {
        this.i += 4;
        if (this.group(depth + 1).trim() !== name) throw new CalcError(`LaTeX ${name} has a mismatched end`);
        endRow();
        if (name === 'cases') {
          if (rows.some((row) => row.length > 2)) throw new CalcError('LaTeX cases take a value and a condition per row');
          return `{${rows.map(([value, condition = '']) => {
            const test = condition.replace(/^if\s+/, '');
            return !test || /^(otherwise|else)$/i.test(test) ? value : `${test}:${value}`;
          }).join(',')}}`;
        }
        if (rows.some((row) => row.length !== rows[0].length)) throw new CalcError('Every LaTeX matrix row needs the same number of entries');
        return `[${rows.map((row) => `[${row.join(',')}]`).join(',')}]`;
      }
      if (this.src.startsWith('\\\\', this.i)) {
        this.i += 2;
        this.option(); // Optional vertical space between rows.
        endRow();
      } else if (ch === '&') {
        cells.push(cell.trim());
        cell = '';
        this.i++;
      } else if (ch === '^' && this.degreeSup()) {
        cell += '°';
      } else if (ch === '\\') cell += this.command(depth);
      else if (ch === '{') cell += `{${this.group(depth + 1)}}`;
      else {
        cell += ch;
        this.i++;
      }
    }
    throw new CalcError(`LaTeX ${name} needs an end`);
  }

  /** The command whose backslash is at i. */
  private command(depth: number): string {
    this.i++;
    const ch = this.src[this.i];
    if (ch === undefined) return '';
    if (!/[A-Za-z]/.test(ch)) {
      this.i++;
      // \{ \} \% \| are the characters themselves; \, \; \! \: and "\ " are spaces.
      return '{}%|#&$_'.includes(ch) ? ch : ' ';
    }
    let j = this.i;
    while (j < this.src.length && /[A-Za-z]/.test(this.src[j])) j++;
    const name = this.src.slice(this.i, j);
    this.i = j;
    if (DELIMITER_SIZE.test(name)) {
      while (/\s/.test(this.src[this.i] ?? '')) this.i++;
      if (this.src[this.i] === '.') this.i++;
      return '';
    }
    if (SILENT.has(name)) return name.endsWith('dots') ? '...' : '';
    if (NAMING.has(name)) return ` ${this.group(depth + 1)}`;
    switch (name) {
      case 'begin': {
        const env = this.group(depth + 1).trim();
        return MATRIX.has(env) || env === 'cases' ? this.environment(env, depth + 1) : ` begin{${env}}`;
      }
      case 'frac': case 'dfrac': case 'tfrac': case 'cfrac': {
        const num = this.group(depth + 1), den = this.group(depth + 1);
        // \frac{d}{dx} is the derivative sign, which the parser reads as d/dx.
        if (num.trim() === 'd' && /^d\p{L}$/u.test(den.trim())) return ` d/${den.trim()} `;
        return `((${num})/(${den}))`;
      }
      case 'binom': case 'dbinom': case 'tbinom': {
        const n = this.group(depth + 1), k = this.group(depth + 1);
        // Wrap in parens because nCr is also an infix operator (so a nCr(4,2) would parse as a nCr (4,2)).
        return ` (nCr(${n},${k}))`;
      }
      case 'sqrt': {
        const index = this.option();
        const body = this.group(depth + 1);
        return index === null ? ` sqrt(${body})` : ` nthroot(${body},${index})`;
      }
    }
    if (Object.hasOwn(SYMBOLS, name)) return SYMBOLS[name];
    // \sin, \ln, \log and any other word are the word: the lexer and the function list decide what it means.
    return ` ${name}`;
  }

  all(): string {
    return this.run(false, 0);
  }
}

export function fromLatex(src: string): string {
  return new Reader(src).all();
}
