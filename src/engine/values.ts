import { charge, chargeWork, divisionByZeroText, fail, failEdge, failLazy, failOverflow, MAX_EXPR_DEPTH, TOO_BIG } from './errors';
import { binaryExponent, isWhole, scaledProductSum, timesPowerOfTwo } from './numeric';

interface Complex { t: 'complex'; re: number; im: number }
interface ListV { t: 'list'; items: Value[] }
interface PointV { t: 'point'; c: number[] }
interface VectorV { t: 'vector'; c: number[] }
interface MatrixV { t: 'matrix'; m: number[][] }
export interface NormalDist { t: 'normal'; mu: number; sigma: number }
export interface BinomDist { t: 'binom'; n: number; p: number }
interface PolygonV { t: 'polygon'; pts: number[][] }
/** `key`: the name a dot reads the row by (A.h), when its label isn't one a line can type. */
export interface RecordRow { label: string; value: Value; key?: string }
/** A drawing to show beside a table, where the platform can draw one. Angle in radians. */
export interface UnitCircleFigure { kind: 'unit-circle'; cos: number; sin: number; angle: number }
/**
 * decimal: the rows are physical readings, so Exact mode doesn't turn them into fractions.
 * alongside: each number shows its exact form and its decimal together, whichever the Exact switch says.
 */
/** `kind`: what the record describes, for a front end that draws it: 'air' is a moist-air state (psych and the like). */
export interface RecordV { t: 'record'; title: string; rows: RecordRow[]; decimal?: boolean; alongside?: boolean; figure?: UnitCircleFigure; kind?: 'air' }
interface TextV { t: 'text'; s: string }

export type Value = number | Complex | ListV | PointV | VectorV | MatrixV | NormalDist | BinomDist | PolygonV | RecordV | TextV;

export const isDist = (v: Value): v is NormalDist | BinomDist => typeof v === 'object' && (v.t === 'normal' || v.t === 'binom');

const listShapes = new WeakMap<ListV, { size: number; depth: number }>();

/** Fast constructor for a flat list known to contain only plain numbers (no sublists to scan). */
export function flatList(items: number[]): ListV {
  const size = items.length;
  if (size > 1e6) fail('That list contains more than a million items');
  const value: ListV = { t: 'list', items };
  listShapes.set(value, { size, depth: 1 });
  return value;
}

/** Count repeated sublists as often as they would appear in a formatted answer. */
export function list(items: Value[]): ListV {
  let size = items.length, depth = 1;
  if (size > 1e6) fail('That list contains more than a million items');
  for (const item of items) {
    if (typeof item !== 'object' || item.t !== 'list') continue;
    const child = listShapes.get(item);
    if (!child) continue;
    size += child.size;
    depth = Math.max(depth, child.depth + 1);
    if (size > 1e6) fail('That list contains more than a million items');
    if (depth > MAX_EXPR_DEPTH) fail(TOO_BIG);
  }
  const value: ListV = { t: 'list', items };
  listShapes.set(value, { size, depth });
  return value;
}
export const point = (c: number[]): PointV => ({ t: 'point', c });
export const vector = (c: number[]): VectorV => ({ t: 'vector', c });
export const matrix = (m: number[][]): MatrixV => ({ t: 'matrix', m });
export function complex(re: number, im: number): Value {
  if (Number.isNaN(re) || Number.isNaN(im)) failOverflow('A complex calculation exceeded the 64-bit float range');
  return im === 0 ? re || 0 : { t: 'complex', re: re || 0, im };
}
export const record = (title: string, rows: RecordRow[]): RecordV => ({ t: 'record', title, rows });
export const text = (s: string): TextV => ({ t: 'text', s });

/**
 * The row a dot reads off a record (A.h, stats(L).mean): by its key, then by its label as typed, then by its key in
 * any case (A.tdp). Undefined when the record has no such row.
 */
export function recordField(v: RecordV, name: string): Value | undefined {
  const row = v.rows.find((r) => r.key === name) ?? v.rows.find((r) => r.label === name)
    ?? v.rows.find((r) => r.key !== undefined && r.key.toLowerCase() === name.toLowerCase());
  return row?.value;
}

export function typeName(v: Value): string {
  if (typeof v === 'number') return 'number';
  switch (v.t) {
    case 'complex': return 'complex number';
    case 'list': return 'list';
    case 'point': return 'point';
    case 'vector': return 'vector';
    case 'matrix': return `${v.m.length}×${v.m[0]?.length ?? 0} matrix`;
    case 'normal': return 'normal distribution';
    case 'binom': return 'binomial distribution';
    case 'polygon': return 'polygon';
    case 'record': return 'result table';
    case 'text': return 'text string';
  }
}

export function pos(x: number, what: string): number {
  if (!(x > 0)) fail(`${what} must be positive, got ${x}`);
  return x;
}

export function prob(x: number, what = 'p'): number {
  if (!(x >= 0 && x <= 1)) fail(`${what} must be between 0 and 1, got ${x}`);
  return x;
}

export function whole(x: number, what: string): number {
  if (!isWhole(x)) fail(`${what} must be a whole number, got ${x}`);
  return x;
}

export function num(v: Value, what = 'value'): number {
  if (typeof v === 'number') return v;
  if (v.t === 'complex') fail(`${what} must be real, got a complex number`);
  return fail(`${what} must be a number, got a ${typeName(v)}`);
}

export function nums(v: Value, what = 'list'): number[] {
  if (typeof v === 'number') return [v];
  if (v.t === 'list') {
    const items = v.items;
    const n = items.length;
    const out = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      const x = items[i];
      out[i] = typeof x === 'number' ? x : num(x, `each ${what} item`);
    }
    return out;
  }
  if (v.t === 'vector') return v.c.slice();
  return fail(`${what} must be a list like {1, 2, 3}, got a ${typeName(v)}`);
}

function cx(v: Value): { re: number; im: number } | null {
  if (typeof v === 'number') return { re: v, im: 0 };
  if (v.t === 'complex') return v;
  return null;
}

function cPow(a: { re: number; im: number }, b: { re: number; im: number }): Value {
  if (a.re === 0 && a.im === 0) {
    if (b.re > 0) return 0;
    if (b.re === 0 && b.im === 0) return 1;
    // 0^z is |0|^Re z times a turn, so Re z ≤ 0 has no value: 0^(−1 + i) divides by 0.
    if (b.re < 0) fail(divisionByZeroText(' (0 to a negative power)'));
    fail('0 to an imaginary power is undefined');
  }
  if (b.im === 0 && b.re === 0.5) return rootComplex(a.re, a.im);
  // Invert before squaring for negative powers. The positive power can overflow even when its reciprocal fits.
  if (b.im === 0 && Number.isInteger(b.re) && Math.abs(b.re) <= 64) {
    let n = Math.abs(b.re);
    let result = { re: 1, im: 0 };
    let base = b.re < 0 ? cx(cDiv({ re: 1, im: 0 }, a))! : a;
    while (n > 0) {
      if (n & 1) result = cMul(result, base);
      n >>= 1;
      if (n > 0) base = cMul(base, base);
    }
    return complex(finiteLinear(result.re, 'A complex power component'), finiteLinear(result.im, 'A complex power component'));
  }
  const lnr = logMagnitude(a.re, a.im);
  const th = Math.atan2(a.im, a.re);
  return expComplex(b.re * lnr - b.im * th, b.im * lnr + b.re * th);
}

export function logMagnitude(re: number, im: number): number {
  const major = Math.max(Math.abs(re), Math.abs(im)), minor = Math.min(Math.abs(re), Math.abs(im));
  if (major >= 0.5 && major <= 1.25) {
    // Near unit magnitude, forming hypot first rounds away the small real part of ln(z).
    return 0.5 * Math.log1p((major - 1) * (major + 1) + minor * minor);
  }
  const length = Math.hypot(re, im);
  if (Number.isFinite(length) && length >= 2 ** -1022) return Math.log(length);
  const scale = Math.max(Math.abs(re), Math.abs(im));
  if (scale === 0 || scale === Infinity) return Math.log(scale);
  return Math.log(scale) + Math.log(Math.hypot(re / scale, im / scale));
}

function rootComplex(re: number, im: number): Value {
  if (im === 0) return complexSqrt(re);
  const scale = Math.max(Math.abs(re), Math.abs(im));
  if (!Number.isFinite(scale)) failOverflow('A complex square root needs finite components');
  const root = Math.sqrt(scale) * Math.sqrt((Math.hypot(re / scale, im / scale) + Math.abs(re) / scale) / 2);
  const minor = im / (2 * root);
  return re >= 0 ? complex(root, minor) : complex(Math.abs(minor), Math.sign(im) * root);
}

export function expComplex(re: number, im: number): Value {
  const quarter = Math.PI / 2;
  const quadrant = im / quarter;
  let cos = Math.cos(im), sin = Math.sin(im);
  // Preserve familiar exact quarter turns. At large angles division can round an arbitrary phase to an integer.
  if (Number.isSafeInteger(quadrant) && quadrant * quarter === im) {
    if (quadrant % 2 === 0 && Math.abs(sin) <= 4 * Number.EPSILON) sin = 0;
    if (quadrant % 2 !== 0 && Math.abs(cos) <= 4 * Number.EPSILON) cos = 0;
  }
  const magnitude = Math.exp(re);
  const component = (factor: number) => {
    if (factor === 0) return 0;
    const x = magnitude >= 2 ** -1022 && Number.isFinite(magnitude)
      ? magnitude * factor : Math.sign(factor) * Math.exp(re + Math.log(Math.abs(factor)));
    return finiteLinear(x, 'A complex exponential component');
  };
  return complex(component(cos), component(sin));
}

function cMul(a: { re: number; im: number }, b: { re: number; im: number }) {
  return { re: dot2(a.re, b.re, -a.im, b.im), im: dot2(a.re, b.im, a.im, b.re) };
}

const CDIV_HI = 2 ** 1020; // well under MAX_VALUE / 2 so x + y·r can't overflow
const CDIV_LO = 2 ** -960; // above subnormals so b·r doesn't underflow away precision
const CDIV_UP = 2 ** 128;

/** a/b by Smith's method with power-of-2 prescaling so parts near 1e308 or 1e-308 can't overflow or lose digits. */
function cDiv(a: { re: number; im: number }, b: { re: number; im: number }): Value {
  if (b.re === 0 && b.im === 0) fail(divisionByZeroText());
  let ar = a.re, ai = a.im, br = b.re, bi = b.im, shift = 0;
  const sa = Math.max(Math.abs(ar), Math.abs(ai));
  const sb = Math.max(Math.abs(br), Math.abs(bi));
  if (sa > CDIV_HI) { ar *= 0.25; ai *= 0.25; shift += 2; }
  else if (sa > 0 && sa < CDIV_LO) { ar *= CDIV_UP; ai *= CDIV_UP; shift -= 128; }
  if (sb > CDIV_HI) { br *= 0.25; bi *= 0.25; shift -= 2; }
  else if (sb < CDIV_LO) { br *= CDIV_UP; bi *= CDIV_UP; shift += 128; }
  let qr: number, qi: number;
  if (Math.abs(br) >= Math.abs(bi)) {
    const d = br + ratioProduct(bi, bi, br);
    qr = (ar + ratioProduct(ai, bi, br)) / d;
    qi = (ai - ratioProduct(ar, bi, br)) / d;
  } else {
    const d = ratioProduct(br, br, bi) + bi;
    qr = (ratioProduct(ar, br, bi) + ai) / d;
    qi = (ratioProduct(ai, br, bi) - ar) / d;
  }
  if (shift !== 0) {
    const s = Math.pow(2, shift);
    qr *= s;
    qi *= s;
  }
  return complex(finiteLinear(qr, 'A complex quotient component'), finiteLinear(qi, 'A complex quotient component'));
}

export function complexSqrt(x: number): Value {
  return x >= 0 ? Math.sqrt(x) : complex(0, Math.sqrt(-x));
}

function complexOp(op: string, a: { re: number; im: number }, b: { re: number; im: number }): Value {
  switch (op) {
    case '+': return complex(finiteLinear(a.re + b.re, 'A complex sum component'), finiteLinear(a.im + b.im, 'A complex sum component'));
    case '-': return complex(finiteLinear(a.re - b.re, 'A complex difference component'), finiteLinear(a.im - b.im, 'A complex difference component'));
    case '*': {
      const { re, im } = cMul(a, b);
      return complex(finiteLinear(re, 'A complex product component'), finiteLinear(im, 'A complex product component'));
    }
    case '/': return cDiv(a, b);
    case '^': return cPow(a, b);
  }
  return fail(`Can't use ${op} with complex numbers`);
}

/** Small pivots count when their entries did not cancel, regardless of the rest of the matrix's scale. */
const PIVOT_TOL = 8 * Number.EPSILON;

export function finiteLinear(x: number, what: string): number {
  if (!Number.isFinite(x)) failOverflow(`${what} is outside the 64-bit float range`);
  return x === 0 ? 0 : x;
}

const MIN_NORMAL = 2 ** -1022;

function dot2(a0: number, b0: number, a1: number, b1: number): number {
  const p0 = a0 * b0;
  const p1 = a1 * b1;
  const total = p0 + p1;
  if (
    Number.isFinite(total) &&
    !(Math.abs(p0) < MIN_NORMAL && a0 !== 0 && b0 !== 0) &&
    !(Math.abs(p1) < MIN_NORMAL && a1 !== 0 && b1 !== 0)
  ) {
    return total === 0 ? 0 : total;
  }
  if (!Number.isFinite(a0) || !Number.isFinite(b0) || !Number.isFinite(a1) || !Number.isFinite(b1)) return total;
  const { mantissa, exponent } = scaledProductSum([[a0, b0], [a1, b1]]);
  return timesPowerOfTwo(mantissa, exponent);
}

export function dotProduct(n: number, left: (i: number) => number, right: (i: number) => number, clean = true): number {
  let sum = 0, correction = 0, size = 0;
  let subnormal = false;
  for (let i = 0; i < n; i++) {
    const a = left(i), b = right(i);
    const product = a * b;
    if (Math.abs(product) < MIN_NORMAL && a !== 0 && b !== 0) subnormal = true;
    const next = sum + product;
    // Recover a term rounded away by the running sum, such as 1 in 1e20 + 1 - 1e20.
    if (Number.isFinite(next)) {
      correction += Math.abs(sum) >= Math.abs(product) ? (sum - next) + product : (product - next) + sum;
    }
    sum = next;
    size = sum === 0 && correction === 0 ? 0 : size + Math.abs(product);
  }
  const total = sum + correction;
  if (Number.isFinite(total) && !subnormal) {
    return clean ? tidy(total, Math.abs(correction) >= Math.abs(sum) ? 0 : size) : total;
  }
  const terms = Array.from({ length: n }, (_, i) => [left(i), right(i)]);
  if (terms.some((factors) => !factors.every(Number.isFinite))) return total;
  const { mantissa, exponent } = scaledProductSum(terms);
  return timesPowerOfTwo(mantissa, exponent);
}

export function matMulTidy(a: number[][], b: number[][]): number[][] {
  const n = a.length, m = b[0].length, k = b.length;
  if (a[0].length !== k) fail(`Can't multiply ${n}×${a[0].length} by ${k}×${m}: inner sizes must match`);
  const bCols = new Array<Float64Array>(m);
  for (let j = 0; j < m; j++) {
    const col = new Float64Array(k);
    for (let t = 0; t < k; t++) col[t] = b[t][j];
    bCols[j] = col;
  }
  const out = new Array<number[]>(n);
  for (let i = 0; i < n; i++) {
    chargeWork(m * k);
    const row = a[i];
    const resRow = new Array<number>(m);
    for (let j = 0; j < m; j++) {
      const col = bCols[j];
      let sum = 0, correction = 0, size = 0;
      let subnormal = false;
      for (let t = 0; t < k; t++) {
        const av = row[t], bv = col[t];
        const product = av * bv;
        const ap = product < 0 ? -product : product;
        if (ap < MIN_NORMAL && av !== 0 && bv !== 0) subnormal = true;
        const next = sum + product;
        correction += (sum < 0 ? -sum : sum) >= ap ? (sum - next) + product : (product - next) + sum;
        sum = next;
        size = sum === 0 && correction === 0 ? 0 : size + ap;
      }
      const total = sum + correction;
      let entry: number;
      if (Number.isFinite(total) && !subnormal) {
        entry = tidy(total, Math.abs(correction) >= Math.abs(sum) ? 0 : size);
      } else {
        const terms: number[][] = new Array(k);
        let finite = true;
        for (let t = 0; t < k; t++) {
          const av = row[t], bv = col[t];
          if (!Number.isFinite(av) || !Number.isFinite(bv)) { finite = false; break; }
          terms[t] = [av, bv];
        }
        if (!finite) entry = total;
        else {
          const { mantissa, exponent } = scaledProductSum(terms);
          entry = timesPowerOfTwo(mantissa, exponent);
        }
      }
      resRow[j] = finiteLinear(entry, 'A matrix product entry');
    }
    out[i] = resRow;
  }
  return out;
}

export function identity(n: number): number[][] {
  return Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
}

export const INVERSE_SINGULAR = 'Matrix is singular (determinant 0), so it has no inverse';

export function ratioProduct(x: number, numerator: number, denominator: number): number {
  if (x === 0 || numerator === 0) return 0;
  const ratio = numerator / denominator;
  if (Math.abs(ratio) >= 2 ** -1022 && Number.isFinite(ratio)) return x * ratio;
  const ne = binaryExponent(numerator), de = binaryExponent(denominator);
  const xe = binaryExponent(x);
  const mantissa = (x / 2 ** xe) * (numerator / 2 ** ne) / (denominator / 2 ** de);
  return timesPowerOfTwo(mantissa, xe + ne - de);
}

/** Forward elimination with partial pivoting. Track cancellation in each entry independently. */
function echelon(m: number[][], cols: number) {
  let largest = 0;
  const size = m.map((r) => r.map((x) => {
    const v = Math.abs(finiteLinear(x, 'A matrix entry'));
    largest = Math.max(largest, v);
    return v;
  }));
  // Partial pivoting bounds each multiplier by one, so each pivot can at most double the largest entry.
  const mayOverflow = largest > Number.MAX_VALUE / 2 ** Math.min(cols, m.length);
  const pivots: number[] = [];
  let sign = 1, scaleExponent = 0;
  for (let c = 0; c < cols && pivots.length < m.length; c++) {
    const row = pivots.length;
    let p = -1;
    for (let r = row; r < m.length; r++) {
      const v = Math.abs(m[r][c]);
      if (v <= PIVOT_TOL * size[r][c]) m[r][c] = 0;
      else if (p < 0 || v > Math.abs(m[p][c])) p = r;
    }
    if (p < 0) continue;
    if (p !== row) {
      [m[row], m[p]] = [m[p], m[row]];
      [size[row], size[p]] = [size[p], size[row]];
      sign = -sign;
    }
    pivots.push(c);
    const width = m[0].length;
    chargeWork((m.length - row) * (width - c));
    const pivotRow = m[row], pivot = pivotRow[c];
    for (let r = row + 1; r < m.length; r++) {
      const mr = m[r];
      const factor = mr[c];
      mr[c] = 0;
      if (factor === 0) continue;
      const ratio = factor / pivot;
      const normal = Math.abs(ratio) >= MIN_NORMAL;
      const sr = size[r];
      if (normal && !mayOverflow) {
        for (let j = c + 1; j < width; j++) {
          const term = pivotRow[j] * ratio;
          mr[j] -= term;
          const at = term < 0 ? -term : term;
          if (at > sr[j]) sr[j] = at;
        }
        continue;
      }
      const update = (j: number) => normal ? pivotRow[j] * ratio : ratioProduct(pivotRow[j], factor, pivot);
      // Scaling this row by a power of two leaves its equations unchanged and keeps the subtraction finite.
      const exceedsRange = mayOverflow && mr.some((x, j) => j > c && !Number.isFinite(x - update(j)));
      const scale = exceedsRange ? 0.5 : 1;
      if (exceedsRange) scaleExponent++;
      for (let j = c + 1; j < width; j++) {
        const term = update(j) * scale;
        const original = mr[j] * scale;
        if (original === 0 && mr[j] !== 0) failOverflow('Matrix elimination needs more precision for these entries');
        mr[j] = original - term;
        sr[j] = Math.max(sr[j] * scale, Math.abs(term));
      }
    }
  }
  return { pivots, sign, scaleExponent };
}

function reduceRows(m: number[][], cols: number, requiredRank = 0): boolean {
  const { pivots } = echelon(m, cols);
  if (pivots.length < requiredRank) return false;
  // Finish from the bottom so a tiny pivot need not divide coefficients of other pivot columns.
  for (let r = pivots.length - 1; r >= 0; r--) {
    const c = pivots[r];
    const pivot = m[r][c];
    m[r][c] = 1;
    for (let j = c + 1; j < m[r].length; j++) {
      m[r][j] = finiteLinear(m[r][j] / pivot, 'A reduced matrix entry');
    }
    chargeWork((r + 1) * (m[0].length - c));
    const rRow = m[r];
    const len = rRow.length;
    for (let k = 0; k < r; k++) {
      const kRow = m[k];
      const factor = kRow[c];
      kRow[c] = 0;
      if (factor === 0) continue;
      const negFactor = -factor;
      for (let j = c + 1; j < len; j++) {
        const a = kRow[j], b = rRow[j];
        const p1 = negFactor * b;
        const total = a + p1;
        if (
          Number.isFinite(total) &&
          (a === 0 || (a < 0 ? -a : a) >= MIN_NORMAL) &&
          (b === 0 || (p1 < 0 ? -p1 : p1) >= MIN_NORMAL)
        ) {
          kRow[j] = total === 0 ? 0 : total;
        } else {
          kRow[j] = finiteLinear(dot2(a, 1, negFactor, b), 'A matrix elimination entry');
        }
      }
    }
  }
  return true;
}

export function matRref(a: number[][]): number[][] {
  const m = a.map((r) => r.slice());
  reduceRows(m, m[0].length);
  return m;
}

export function matRank(a: number[][]): number {
  return echelon(a.map((r) => r.slice()), a[0].length).pivots.length;
}

/** Solve AX=B directly so the entries of A⁻¹ need not fit in a float. */
export function matSolve(a: number[][], b: number[][]): number[][] | null {
  const n = a.length;
  const m = a.map((r, i) => [...r, ...b[i]]);
  if (!reduceRows(m, n, n)) return null;
  return m.map((r) => r.slice(n).map((x) => tidy(x)));
}

export function matInverse(a: number[][]): number[][] | null {
  const n = a.length;
  if (a.some((r) => r.length !== n)) fail(`Inverse needs a square matrix. This one is ${n}×${a[0].length}`);
  return matSolve(a, identity(n));
}

export function determinant(a: number[][]): number {
  const n = a.length;
  if (a.some((r) => r.length !== n)) fail(`Determinant needs a square matrix. This one is ${n}×${a[0].length}`);
  if (n === 1) return finiteLinear(a[0][0], 'The determinant');
  if (n === 2) return finiteLinear(dot2(a[0][0], a[1][1], a[0][1], -a[1][0]), 'The determinant');
  const m = a.map((r) => r.slice());
  const { pivots, sign, scaleExponent } = echelon(m, n);
  if (pivots.length < n) return 0;
  const { mantissa, exponent } = scaledProductSum([[sign, ...m.map((r, i) => r[i])]]);
  return finiteLinear(tidy(timesPowerOfTwo(mantissa, exponent + scaleExponent)), 'The determinant');
}

/** Exact IEEE-754 powers of 10 from 10^0 through 10^22. */
const POW10 = Array.from({ length: 23 }, (_, k) => 10 ** k);

/**
 * Snap float noise like 0.30000000000000004 → 0.3 when a short decimal sits within a few ulps.
 * scale is the size of the inputs that were added or cancelled to make x. Under 1e-14 of it, and under 1e-14 outright, x is
 * cancellation noise and becomes 0. The outright limit keeps a correct 1 from range(1e15, 1e15 + 1). No scale, no snapping.
 */
export function tidy(x: number, scale = 0): number {
  if (!Number.isFinite(x) || x === 0) return x;
  const ax = Math.abs(x);
  if (ax < 1e-14 * Math.min(1, scale)) return 0;
  // A whole number under 13 digits is already its shortest form: any shorter rounding is at least 1 away.
  if (ax < 1e13 && Number.isInteger(x)) return x;
  const tol = ax * Number.EPSILON * 4;
  // Because adjacent 13-digit decimals are ≥ 1e-13·|x| apart while tol < 1e-15·|x|, at most one 13-digit decimal can lie
  // within tol of x, so the 13-digit candidate is always identical to any shorter-digit hit.
  // For 1e-10 ≤ |x| < 1e35, both the 13-digit integer and 10^|s| (|s| ≤ 22) are exact float64s, so a single exact
  // division or multiply matches Number(x.toPrecision(13)) bit-for-bit without allocating a string.
  if (ax >= 1e-10 && ax < 1e35) {
    let s = 12 - Math.floor(Math.log10(ax));
    if (s >= 0 && s <= 22) {
      let scale10 = POW10[s];
      let scaled = x * scale10;
      const absScaled = scaled < 0 ? -scaled : scaled;
      if (absScaled < 1e12 && s < 22) { scale10 = POW10[++s]; scaled = x * scale10; }
      else if (absScaled >= 1e13 && s > 0) { scale10 = POW10[--s]; scaled = x * scale10; }
      const d = Math.round(scaled);
      if (Math.abs(scaled - d) > 1e-2) return x;
      const r = d / scale10;
      return Math.abs(r - x) <= tol ? r : x;
    }
    if (s < 0 && s >= -22) {
      let k = -s;
      let scale10 = POW10[k];
      let scaled = x / scale10;
      const absScaled = scaled < 0 ? -scaled : scaled;
      if (absScaled < 1e12 && k > 1) { scale10 = POW10[--k]; scaled = x / scale10; }
      else if (absScaled >= 1e13 && k < 22) { scale10 = POW10[++k]; scaled = x / scale10; }
      const d = Math.round(scaled);
      if (Math.abs(scaled - d) > 1e-2) return x;
      const r = d * scale10;
      return Math.abs(r - x) <= tol ? r : x;
    }
  }
  const r13 = Number(x.toPrecision(13));
  return Math.abs(r13 - x) <= tol ? r13 : x;
}

export function weightedTotal(xs: readonly number[], ps: readonly number[]): number {
  let s = 0, size = 0;
  for (let k = 0; k < xs.length; k++) { s += xs[k] * ps[k]; size += Math.abs(xs[k] * ps[k]); }
  return tidy(s, size);
}

function sameDims(a: number[][], b: number[][], op: string): void {
  if (a.length !== b.length || a[0].length !== b[0].length)
    fail(`Can't ${op} a ${a.length}×${a[0].length} and a ${b.length}×${b[0].length} matrix: sizes must match`);
}

function vecOp(op: string, a: number[], b: number[], kind: string): number[] {
  if (a.length !== b.length) fail(`Can't ${op === '+' ? 'add' : 'subtract'} ${kind}s of different sizes (${a.length} and ${b.length})`);
  return a.map((x, i) => (op === '+' ? x + b[i] : x - b[i]));
}

function arithListScalar(op: '+' | '-' | '*' | '/' | '^', items: Value[], b: number): Value {
  const n = items.length;
  const out = new Array<number>(n);
  let i = 0;
  switch (op) {
    case '+':
      for (; i < n; i++) {
        const x = items[i];
        if (typeof x !== 'number') break;
        out[i] = x + b;
      }
      break;
    case '-':
      for (; i < n; i++) {
        const x = items[i];
        if (typeof x !== 'number') break;
        out[i] = x - b;
      }
      break;
    case '*':
      for (; i < n; i++) {
        const x = items[i];
        if (typeof x !== 'number') break;
        out[i] = x * b;
      }
      break;
    case '/':
      if (b !== 0) {
        for (; i < n; i++) {
          const x = items[i];
          if (typeof x !== 'number') break;
          out[i] = x / b;
        }
      }
      break;
    case '^':
      for (; i < n; i++) {
        const x = items[i];
        if (typeof x !== 'number' || (x === 0 && b < 0)) break;
        const r = Math.pow(x, b);
        if (Number.isNaN(r) && x < 0) break;
        out[i] = r;
      }
      break;
  }
  if (i === n) return flatList(out);
  const mixed: Value[] = out;
  for (; i < n; i++) mixed[i] = arith(op, items[i], b);
  return list(mixed);
}

function arithScalarList(op: '+' | '-' | '*' | '/' | '^', a: number, items: Value[]): Value {
  const n = items.length;
  const out = new Array<number>(n);
  let i = 0;
  switch (op) {
    case '+':
      for (; i < n; i++) {
        const y = items[i];
        if (typeof y !== 'number') break;
        out[i] = a + y;
      }
      break;
    case '-':
      for (; i < n; i++) {
        const y = items[i];
        if (typeof y !== 'number') break;
        out[i] = a - y;
      }
      break;
    case '*':
      for (; i < n; i++) {
        const y = items[i];
        if (typeof y !== 'number') break;
        out[i] = a * y;
      }
      break;
    case '/':
      for (; i < n; i++) {
        const y = items[i];
        if (typeof y !== 'number' || y === 0) break;
        out[i] = a / y;
      }
      break;
    case '^':
      for (; i < n; i++) {
        const y = items[i];
        if (typeof y !== 'number' || (a === 0 && y < 0)) break;
        const r = Math.pow(a, y);
        if (Number.isNaN(r) && a < 0) break;
        out[i] = r;
      }
      break;
  }
  if (i === n) return flatList(out);
  const mixed: Value[] = out;
  for (; i < n; i++) mixed[i] = arith(op, a, items[i]);
  return list(mixed);
}

function arithListList(op: '+' | '-' | '*' | '/' | '^', xs: Value[], ys: Value[]): Value {
  const n = xs.length;
  const out = new Array<number>(n);
  let i = 0;
  switch (op) {
    case '+':
      for (; i < n; i++) {
        const x = xs[i], y = ys[i];
        if (typeof x !== 'number' || typeof y !== 'number') break;
        out[i] = x + y;
      }
      break;
    case '-':
      for (; i < n; i++) {
        const x = xs[i], y = ys[i];
        if (typeof x !== 'number' || typeof y !== 'number') break;
        out[i] = x - y;
      }
      break;
    case '*':
      for (; i < n; i++) {
        const x = xs[i], y = ys[i];
        if (typeof x !== 'number' || typeof y !== 'number') break;
        out[i] = x * y;
      }
      break;
    case '/':
      for (; i < n; i++) {
        const x = xs[i], y = ys[i];
        if (typeof x !== 'number' || typeof y !== 'number' || y === 0) break;
        out[i] = x / y;
      }
      break;
    case '^':
      for (; i < n; i++) {
        const x = xs[i], y = ys[i];
        if (typeof x !== 'number' || typeof y !== 'number' || (x === 0 && y < 0)) break;
        const r = Math.pow(x, y);
        if (Number.isNaN(r) && x < 0) break;
        out[i] = r;
      }
      break;
  }
  if (i === n) return flatList(out);
  const mixed: Value[] = out;
  for (; i < n; i++) mixed[i] = arith(op, xs[i], ys[i]);
  return list(mixed);
}

export function arith(op: '+' | '-' | '*' | '/' | '^', a: Value, b: Value): Value {
  if (typeof a === 'number' && typeof b === 'number') {
    switch (op) {
      case '+': return a + b;
      case '-': return a - b;
      case '*': return a * b;
      case '/':
        if (b === 0) failEdge(divisionByZeroText());
        return a / b;
      case '^': {
        if (a === 0 && b < 0) fail(divisionByZeroText(' (0 to a negative power)'));
        const r = Math.pow(a, b);
        if (Number.isNaN(r) && a < 0) failLazy(() => `${a}^${b} is not a real number`);
        return r;
      }
    }
  }
  if (typeof a === 'object' && a.t === 'list') {
    if (typeof b === 'number') return arithListScalar(op, a.items, b);
    if (typeof b === 'object' && b.t === 'list') {
      if (a.items.length !== b.items.length) fail(`Lists have different lengths (${a.items.length} and ${b.items.length})`);
      return arithListList(op, a.items, b.items);
    }
    if (typeof b === 'object' && b.t === 'matrix') fail(`Can't combine a list and a matrix with ${op}`);
    return list(a.items.map((x) => arith(op, x, b)));
  }
  if (typeof b === 'object' && b.t === 'list') {
    if (typeof a === 'number') return arithScalarList(op, a, b.items);
    if (typeof a === 'object' && a.t === 'matrix' && op === '*') {
      return list(b.items.map((x) => arith('*', a, x)));
    }
    return list(b.items.map((x) => arith(op, a, x)));
  }
  const ca = cx(a), cb = cx(b);
  if (ca && cb) return complexOp(op, ca, cb);

  const A = a as Exclude<Value, number>;
  const B = b as Exclude<Value, number>;
  if (typeof a === 'number' || typeof b === 'number') {
    const s = (typeof a === 'number' ? a : b) as number;
    const o = (typeof a === 'number' ? B : A);
    const scalarFirst = typeof a === 'number';
    const f = (x: number) => {
      switch (op) {
        case '*': return x * s;
        case '/':
          if (scalarFirst) fail(`Can't divide a number by a ${typeName(o)}`);
          if (s === 0) failEdge(divisionByZeroText());
          return x / s;
        default: return fail(`Can't use ${op} between a number and a ${typeName(o)}`);
      }
    };
    // A [ ] of numbers is a list as well as a vector: [1, 2, 3] + 1 and [1, 2, 3]^2 work on each number, as Desmos has it.
    if (o.t === 'vector' && op !== '*' && op !== '/') {
      return vector(o.c.map((x) => num(arith(op, scalarFirst ? s : x, scalarFirst ? x : s), 'Each number')));
    }
    if (o.t === 'matrix') {
      if (op === '^' && !scalarFirst) return matPow(o.m, s);
      return matrix(o.m.map((r) => r.map((x) => finiteLinear(f(x), 'A matrix entry'))));
    }
    if (o.t === 'vector') return vector(o.c.map(f));
    if (o.t === 'point') return point(o.c.map(f));
    if (o.t === 'polygon') return { t: 'polygon', pts: o.pts.map((p) => p.map(f)) };
    return fail(`Can't use ${op} between a number and a ${typeName(o)}`);
  }
  if (A.t === 'matrix' && B.t === 'matrix') {
    if (op === '+' || op === '-') {
      sameDims(A.m, B.m, op === '+' ? 'add' : 'subtract');
      return matrix(A.m.map((r, i) => r.map((x, j) => finiteLinear(op === '+' ? x + B.m[i][j] : x - B.m[i][j], 'A matrix sum entry'))));
    }
    if (op === '*') return matrix(matMulTidy(A.m, B.m));
    if (op === '/') fail('Matrices don\'t divide. Use A*inv(B) or inv(A)*B');
  }
  if (A.t === 'matrix' && (B.t === 'vector' || B.t === 'point') && op === '*') {
    const col = matMulTidy(A.m, B.c.map((x) => [x])).map((r) => r[0]);
    return B.t === 'vector' ? vector(col) : point(col);
  }
  if (A.t === 'matrix' && B.t === 'polygon' && op === '*') {
    return { t: 'polygon', pts: B.pts.map((p) => matMulTidy(A.m, p.map((x) => [x])).map((r) => r[0])) };
  }
  if ((A.t === 'vector' || A.t === 'point') && (B.t === 'vector' || B.t === 'point')) {
    if (op === '+' || op === '-') {
      const kind = A.t === 'point' || B.t === 'point' ? 'point' : 'vector';
      const c = vecOp(op, A.c, B.c, kind);
      if (A.t === 'point' && B.t === 'point' && op === '-') return vector(c);
      return kind === 'point' ? point(c) : vector(c);
    }
    if (op === '*') fail('Vectors don\'t multiply directly. Use dot(u, v) or cross(u, v)');
  }
  if (A.t === 'polygon' && (B.t === 'point' || B.t === 'vector') && (op === '+' || op === '-')) {
    return { t: 'polygon', pts: A.pts.map((p) => vecOp(op, p, B.c, 'point')) };
  }
  return fail(`Can't use ${op} between a ${typeName(a)} and a ${typeName(b)}`);
}

function matPow(m: number[][], p: number): Value {
  if (m.length !== m[0].length) fail('Only square matrices have powers');
  if (!Number.isInteger(p)) fail('Matrix powers must be whole numbers (use -1 for the inverse)');
  let base = m;
  if (p < 0) {
    const inv = matInverse(m);
    if (!inv) failEdge(INVERSE_SINGULAR);
    base = inv;
    p = -p;
  }
  let res = identity(m.length);
  // Arithmetic, not & and >>=: those work on 32 bits, so A^(2^32) came out as the identity.
  while (p > 0) {
    if (p % 2 === 1) res = matMulTidy(res, base);
    p = Math.floor(p / 2);
    if (p > 0) base = matMulTidy(base, base);
  }
  return matrix(res);
}

export function negate(v: Value): Value {
  if (typeof v === 'number') return -v;
  return arith('*', -1, v);
}

export function mapNum(v: Value, f: (x: number) => number, what: string): Value {
  charge(1);
  if (typeof v === 'number') return f(v);
  if (v.t === 'list') {
    const items = v.items;
    const n = items.length;
    const out = new Array<number>(n);
    let i = 0;
    for (; i < n; i++) {
      const x = items[i];
      if (typeof x !== 'number') break;
      charge(1);
      out[i] = f(x);
    }
    if (i === n) return flatList(out);
    const mixed: Value[] = out;
    for (; i < n; i++) mixed[i] = mapNum(items[i], f, what);
    return list(mixed);
  }
  if (v.t === 'vector') return vector(v.c.map((x) => { charge(1); return f(x); }));
  if (v.t === 'complex') return fail(`${what} needs a real number, got a complex number`);
  return fail(`${what} needs a number, got a ${typeName(v)}`);
}
