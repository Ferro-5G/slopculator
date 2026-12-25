import { charge, divisionByZeroText, fail, failEdge, failLazy, logDomainText, notRealText, warningNote } from './errors';
import { TRIG, type Node } from './parser';
import { children, lettersOf } from './ast';
import type { Env, Fn } from './evaluator';
import type { Builtin, Compile } from './builtin-types';
import { coordsOf, mat, numberFn, one, points2D } from './args';
import { exactForm, formatNumber } from './format';
import {
  type Value, num, nums, list, point, vector, matrix, record, complex, complexSqrt, expComplex, logMagnitude, mapNum, typeName,
  determinant, matInverse, matRref, matSolve, identity, dotProduct, finiteLinear, tidy, arith, pos, prob, whole, weightedTotal, INVERSE_SINGULAR,
} from './values';
import {
  factorial, nCr, nPr, normCdf, normalDensity, normBetween, invNormStd, binomPdf, binomRange, isWhole, ridders, integrate,
  maxOf, minOf, hypotOf, roundTo, gcdOf, centeredData, unscaleProduct, scaledDifference, scaledProductSum, timesPowerOfTwo,
} from './numeric';
import { registerMore } from './more';
import { registerHvac } from './hvac';
import { registerCompat } from './compat';

export const CONSTANTS: Record<string, Value> = Object.assign(Object.create(null) as Record<string, Value>, {
  π: Math.PI,
  e: Math.E,
  inf: Infinity,
  τ: 2 * Math.PI,
});

const B: Record<string, Builtin> = Object.create(null);

function def(names: string | string[], b: Builtin): void {
  for (const n of Array.isArray(names) ? names : [names]) {
    if (n in B) throw new Error(`The built-in "${n}" is defined twice`);
    B[n] = b;
  }
}

const isNum = (v: Value): v is number => typeof v === 'number';

function snapTrig(r: number): number {
  const h = Math.round(r * 2) / 2;
  return Math.abs(r - h) < 1e-15 ? h : r;
}


// ---------- arithmetic ----------
function sqrtNum(v: number, env: Env): Value {
  if (v < 0) {
    if (env.settings.complex) return complexSqrt(v);
    failEdge(() => notRealText('√', v, true));
  }
  return Math.sqrt(v);
}
function sqrtValue(v: Value, env: Env): Value {
  if (isNum(v)) return sqrtNum(v, env);
  if (v.t === 'complex') return arith('^', v, 0.5);
  // In Complex mode a list's items each take their own root, which may be complex: sqrt({-1, -4}) is {i, 2i}.
  if (v.t === 'list' && env.settings.complex) return list(v.items.map((x) => sqrtValue(x, env)));
  return mapNum(v, (x) => { if (x < 0) failLazy(() => notRealText('√', x)); return Math.sqrt(x); }, '√');
}
def('sqrt', {
  min: 1, max: 1, fast1: sqrtNum, fn: (a, env) => sqrtValue(a[0], env),
});
def('cbrt', one(Math.cbrt, '∛'));
def(['nthroot', 'root'], {
  min: 2, max: 2, usage: 'nthroot(x, n)', fn: (a) => {
    const n = num(a[1], 'Root index');
    return mapNum(a[0], (x) => {
      if (n === 0) fail('The 0th root is undefined');
      if (x === 0 && n < 0) failEdge(divisionByZeroText(' (0 to a negative power)'));
      if (x < 0) {
        if (Number.isInteger(n) && Math.abs(n) % 2 === 1) return -Math.pow(-x, 1 / n);
        failLazy(() => notRealText('Even root', x));
      }
      return Math.pow(x, 1 / n);
    }, 'nthroot');
  },
});
def('abs', {
  min: 1, max: 1, fast1: Math.abs, fn: (a) => {
    const v = a[0];
    if (isNum(v)) return Math.abs(v);
    if (v.t === 'complex') return finiteLinear(Math.hypot(v.re, v.im), 'The complex magnitude');
    if (v.t === 'vector') return hypotOf(v.c);
    if (v.t === 'matrix') return determinant(v.m);
    return mapNum(v, Math.abs, '|x|');
  },
});
def('floor', one(Math.floor, 'floor'));
def('ceil', one(Math.ceil, 'ceil'));
def('sign', one(Math.sign, 'sign'));
def('round', {
  min: 1, max: 2, usage: 'round(x) or round(x, places)', fn: (a) => {
    const places = a.length > 1 ? whole(num(a[1], 'places'), 'places') : 0;
    return mapNum(a[0], (x) => roundTo(x, places), 'round');
  },
});
def('mod', {
  min: 2, max: 2, usage: 'mod(a, b)', fn: (a) => {
    const m = num(a[1], 'Divisor');
    if (m === 0) fail('mod by zero');
    return mapNum(a[0], (x) => tidy(((x % m) + m) % m, Math.abs(x)), 'mod');
  },
});
function expValue(v: Value, env: Env): Value {
  if (env.settings.complex && typeof v === 'object') {
    if (v.t === 'complex') return expComplex(v.re, v.im);
    if (v.t === 'list') return list(v.items.map((x) => expValue(x, env)));
  }
  return mapNum(v, Math.exp, 'exp');
}
def('exp', { min: 1, max: 1, fast1: Math.exp, fn: (a, env) => expValue(a[0], env) });
function lnReal(x: number, env: Env): Value {
  if (x < 0 && env.settings.complex) return complex(Math.log(-x), Math.PI);
  if (x <= 0) failEdge(() => logDomainText('ln', x));
  return Math.log(x);
}

function lnValue(v: Value, env: Env): Value {
  if (isNum(v)) return lnReal(v, env);
  if (env.settings.complex && v.t === 'complex') {
    return complex(logMagnitude(v.re, v.im), Math.atan2(v.im, v.re));
  }
  if (env.settings.complex && v.t === 'list') return list(v.items.map((x) => lnValue(x, env)));
  return mapNum(v, (x) => {
    if (x <= 0) failEdge(() => logDomainText('ln', x));
    return Math.log(x);
  }, 'ln');
}

def('ln', { min: 1, max: 1, fast1: lnReal, fn: (a, env) => lnValue(a[0], env) });
def('log', {
  min: 1, max: 2, usage: 'log(x), log(b, x), or log_b(x)', fn: (a) => {
    if (a.length === 1) return mapNum(a[0], (x) => {
      if (x <= 0) failEdge(() => logDomainText('log', x));
      return tidy(Math.log10(x));
    }, 'log');
    const b = num(a[0], 'Log base');
    if (b <= 0 || b === 1) fail(`Log base must be positive and not 1, got ${b}`);
    return mapNum(a[1], (x) => {
      if (x <= 0) failEdge(() => logDomainText('log', x));
      return tidy(Math.log(x) / Math.log(b));
    }, 'log');
  },
});
def('gcd', {
  min: 1, max: Infinity, fn: (a) => {
    const xs = a.flatMap((v) => nums(v)).map((x) => Math.abs(whole(x, 'gcd input')));
    if (xs.length === 0) fail('gcd needs at least one number');
    return xs.reduce((p, q) => gcdOf(p, q));
  },
});
def('lcm', {
  min: 1, max: Infinity, fn: (a) => {
    const xs = a.flatMap((v) => nums(v)).map((x) => Math.abs(whole(x, 'lcm input')));
    if (xs.length === 0) fail('lcm needs at least one number');
    return xs.reduce((p, q) => (p === 0 || q === 0 ? 0 : (p / gcdOf(p, q)) * q));
  },
});

// ---------- combinatorics ----------
def(['factorial', 'fact'], one(factorial, 'factorial'));
def(['nCr', 'C', 'choose'], { min: 2, max: 2, usage: 'nCr(n, r)', fn: (a) => nCr(num(a[0], 'n'), num(a[1], 'r')) });
def(['nPr', 'perm'], { min: 2, max: 2, usage: 'nPr(n, r)', fn: (a) => nPr(num(a[0], 'n'), num(a[1], 'r')) });
def('count', {
  min: 1, max: Infinity, usage: 'count(a, b, c) multiplies choices: Fundamental Counting Principle',
  fn: (a) => a.flatMap((v) => nums(v)).reduce((p, q) => p * q, 1),
});

// ---------- lists & descriptive stats ----------
function data(a: Value[], fn: string): number[] {
  const xs = a.length === 1 ? nums(a[0]) : a.flatMap((v) => nums(v));
  if (xs.length === 0) fail(`${fn} needs at least one number`);
  return xs;
}
function mean(xs: readonly number[]): number {
  const sum = dotProduct(xs.length, (i) => xs[i], () => 1, false);
  if (Number.isFinite(sum)) return tidy(sum / xs.length);
  if (xs.some((x) => !Number.isFinite(x))) fail('Statistics need finite data');
  const { mantissa, exponent } = scaledProductSum(xs.map((x) => [x]));
  return tidy(timesPowerOfTwo(mantissa / xs.length, exponent));
}
/** Interpolate without adding like-signed extremes or subtracting opposite-signed extremes. */
function interpolate(lo: number, hi: number, t: number): number {
  if (t === 0 || lo === hi) return lo;
  return lo < 0 && hi > 0 ? lo * (1 - t) + hi * t : lo + t * (hi - lo);
}

function meanSquare(xs: readonly number[], sample: boolean): number {
  return xs.reduce((sum, x) => sum + x * x, 0) / (sample ? xs.length - 1 : xs.length);
}

function deviationOf(xs: readonly number[], sample: boolean): number {
  const { centered, scale } = centeredData(xs);
  return Math.sqrt(meanSquare(centered, sample)) * scale;
}

function spread(xs: number[], sample: boolean, deviation = false): number {
  if (sample && xs.length < 2) fail('Sample variance needs at least 2 values');
  let value: number;
  if (deviation) value = deviationOf(xs, sample);
  else {
    const { centered, scale } = centeredData(xs);
    value = unscaleProduct(meanSquare(centered, sample), scale, scale);
  }
  if (!Number.isFinite(value)) fail(deviation ? 'Standard deviation is too large' : 'Variance is too large');
  return tidy(value);
}
const tidySum = (xs: number[]) => {
  let s = 0, size = 0;
  for (const x of xs) { s += x; size += Math.abs(x); }
  return tidy(s, size);
};
const sorted = (xs: number[]) => xs.slice().sort((p, q) => p - q);

/** In-place median-of-3 Hoare Quickselect: places the k-th smallest element of a[lo..hi] at a[k]. */
function quickselect(a: number[], k: number, lo = 0, hi = a.length - 1): number {
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const x = a[lo], y = a[mid], z = a[hi];
    const pivot = x < y ? (y < z ? y : x < z ? z : x) : (x < z ? x : y < z ? z : y);
    let i = lo, j = hi;
    while (i <= j) {
      while (a[i] < pivot) i++;
      while (a[j] > pivot) j--;
      if (i <= j) {
        const tmp = a[i];
        a[i] = a[j];
        a[j] = tmp;
        i++;
        j--;
      }
    }
    if (k <= j) hi = j;
    else if (k >= i) lo = i;
    else return a[k];
  }
  return a[lo];
}

function maxInRange(a: number[], lo: number, hi: number): number {
  let m = a[lo];
  for (let i = lo + 1; i <= hi; i++) if (a[i] > m) m = a[i];
  return m;
}

function minInRange(a: number[], lo: number, hi: number): number {
  let m = a[lo];
  for (let i = lo + 1; i <= hi; i++) if (a[i] < m) m = a[i];
  return m;
}

/** Median of a[lo..hi] using O(n) in-place selection; leaves a[lo..hi] partitioned around the middle. */
function medianInRange(a: number[], lo: number, hi: number): number {
  const len = hi - lo + 1;
  const mid = lo + (len >>> 1);
  const hiVal = quickselect(a, mid, lo, hi);
  if (len & 1) return hiVal;
  return interpolate(maxInRange(a, lo, mid - 1), hiVal, 0.5);
}

/** Five-number summary in O(n) via partial selection on a mutable copy of the data. */
function fiveNumberSummary(a: number[]): { min: number; q1: number; med: number; q3: number; max: number; iqr: number } {
  const n = a.length;
  if (n === 1) return { min: a[0], q1: a[0], med: a[0], q3: a[0], max: a[0], iqr: 0 };
  const half = n >>> 1;
  const upperStart = (n + 1) >>> 1;
  const midHi = quickselect(a, half, 0, n - 1);
  const med = (n & 1) ? midHi : interpolate(maxInRange(a, 0, half - 1), midHi, 0.5);
  const q1 = medianInRange(a, 0, half - 1);
  const q3 = medianInRange(a, upperStart, n - 1);
  const min = minInRange(a, 0, half >>> 1);
  const max = maxInRange(a, upperStart + ((n - upperStart) >>> 1), n - 1);
  return { min, q1, med, q3, max, iqr: tidy(q3 - q1, Math.max(Math.abs(q1), Math.abs(q3))) };
}

/** A list summed up the way mean, stdev, median and quartiles work it out: what a stats block shows. */
export interface ListSummary { n: number; mean: number; s: number | null; median: number; q1: number; q3: number; min: number; max: number }
export function listSummary(xs: readonly number[]): ListSummary {
  if (!xs.length) fail('A summary needs at least one number');
  const { min, q1, med, q3, max } = fiveNumberSummary(xs.slice());
  const sd = xs.length > 1 ? deviationOf(xs, true) : NaN;
  return { n: xs.length, mean: mean(xs), s: Number.isFinite(sd) ? tidy(sd) : null, median: med, q1, q3, min, max };
}

def(['mean', 'avg', 'average'], { min: 1, max: Infinity, fn: (a) => mean(data(a, 'mean')) });
def('median', {
  min: 1, max: Infinity, fn: (a) => {
    const xs = data(a, 'median');
    return medianInRange(xs, 0, xs.length - 1);
  },
});
def('mode', {
  min: 1, max: Infinity, fn: (a) => {
    const xs = data(a, 'mode');
    const counts = new Map<number, number>();
    for (const x of xs) counts.set(x, (counts.get(x) ?? 0) + 1);
    const top = maxOf([...counts.values()]);
    if (top === 1 && xs.length > 1) fail('No mode: every value appears once');
    const modes = [...counts].filter(([, c]) => c === top).map(([v]) => v).sort((p, q) => p - q);
    if (modes.length === counts.size && counts.size > 1) fail('No mode: every value appears equally often');
    return modes.length === 1 ? modes[0] : list(modes);
  },
});
def('range', { min: 1, max: Infinity, fn: (a) => { const xs = data(a, 'range'); const hi = maxOf(xs), lo = minOf(xs); return tidy(hi - lo, Math.max(Math.abs(hi), Math.abs(lo))); } });
def('min', { min: 1, max: Infinity, fn: (a) => minOf(data(a, 'min')) });
def('max', { min: 1, max: Infinity, fn: (a) => maxOf(data(a, 'max')) });
def(['len', 'length'], { min: 1, max: 1, fn: (a) => nums(a[0]).length });
def('sort', { min: 1, max: 1, fn: (a) => list(sorted(nums(a[0]))) });
def(['varp', 'var_p'], { min: 1, max: Infinity, fn: (a) => spread(data(a, 'varp'), false) });
def(['vars', 'var_s'], { min: 1, max: Infinity, fn: (a) => spread(data(a, 'vars'), true) });
def(['sdp', 'sd_p', 'stdevp'], { min: 1, max: Infinity, fn: (a) => spread(data(a, 'sdp'), false, true) });
def(['sds', 'sd_s', 'stdev'], { min: 1, max: Infinity, fn: (a) => spread(data(a, 'sds'), true, true) });
def('var', {
  min: 1, max: Infinity, fn: (a, env) => {
    env.note(env.settings.sample ? 'Sample variance (÷ n−1)' : 'Population variance (÷ n)');
    return spread(data(a, 'var'), env.settings.sample);
  },
});
def('sd', {
  min: 1, max: Infinity, fn: (a, env) => {
    env.note(env.settings.sample ? 'Sample SD (÷ n−1)' : 'Population SD (÷ n)');
    return spread(data(a, 'sd'), env.settings.sample, true);
  },
});
def('fivenum', {
  min: 1, max: Infinity, fn: (a) => {
    const { min, q1, med, q3, max, iqr } = fiveNumberSummary(data(a, 'fivenum'));
    if (!Number.isFinite(iqr)) fail('Interquartile range is too large');
    return record('Five-number summary', [
      { label: 'min', value: min },
      { label: 'Q1', value: q1 },
      { label: 'median', value: med },
      { label: 'Q3', value: q3 },
      { label: 'max', value: max },
      { label: 'IQR', value: iqr },
    ]);
  },
});
def('stats', {
  min: 1, max: Infinity, fn: (a) => {
    const xs = data(a, 'stats');
    return record('Summary', [
      { label: 'n', value: xs.length },
      { label: 'mean', value: mean(xs) },
      { label: 'σ (population)', value: spread(xs, false, true), key: 'σ' },
      ...(xs.length > 1 ? [{ label: 's (sample)', value: spread(xs, true, true), key: 's' }] : []),
      { label: 'Σx', value: tidySum(xs) },
    ]);
  },
});

def('percentile', {
  min: 2, max: 2, usage: 'percentile(list, p) with p from 0 to 100, interpolating between values', fn: (a) => {
    const xs = data([a[0]], 'percentile');
    const p = num(a[1], 'p');
    if (!(p >= 0 && p <= 100)) fail(`p must be a percent from 0 to 100, got ${p}`);
    const n = xs.length;
    if (p === 0) return tidy(minOf(xs));
    if (p === 100) return tidy(maxOf(xs));
    const rank = (p / 100) * (n - 1);
    const lo = Math.floor(rank);
    const hi = Math.min(lo + 1, n - 1);
    const loVal = quickselect(xs, lo, 0, n - 1);
    if (lo === hi) return tidy(loVal);
    const hiVal = minInRange(xs, lo + 1, n - 1);
    return tidy(interpolate(loVal, hiVal, rank - lo));
  },
});
def('quartiles', {
  min: 1, max: Infinity, usage: 'quartiles(list): Q1, median, Q3 (same method as fivenum)', fn: (a) => {
    const { q1, med, q3, iqr } = fiveNumberSummary(data(a, 'quartiles'));
    if (!Number.isFinite(iqr)) fail('Interquartile range is too large');
    return record('Quartiles', [
      { label: 'Q1', value: q1 },
      { label: 'Q2 (median)', value: med, key: 'Q2' },
      { label: 'Q3', value: q3 },
      { label: 'IQR', value: iqr },
    ]);
  },
});
def(['gmean', 'geomean'], {
  min: 1, max: Infinity, usage: 'gmean(list): geometric mean of positive numbers', fn: (a) => {
    const xs = data(a, 'gmean');
    if (xs.some((x) => x <= 0)) fail('gmean needs every value to be positive');
    return tidy(Math.exp(xs.reduce((s, x) => s + Math.log(x), 0) / xs.length));
  },
});
def(['hmean', 'harmean'], {
  min: 1, max: Infinity, usage: 'hmean(list): harmonic mean of positive numbers', fn: (a) => {
    const xs = data(a, 'hmean');
    if (xs.some((x) => x <= 0)) fail('hmean needs every value to be positive');
    const least = minOf(xs);
    if (least === Infinity) return Infinity;
    // Each term is at most one, even when a reciprocal would overflow.
    return tidy(least / (xs.reduce((sum, x) => sum + least / x, 0) / xs.length));
  },
});
def('wmean', {
  min: 2, max: 2, usage: 'wmean(values, weights)', fn: (a) => {
    const xs = nums(a[0], 'values'), ws = nums(a[1], 'weights');
    if (xs.length !== ws.length) fail(`${xs.length} values but ${ws.length} weights`);
    let total = 0, lo = Infinity, hi = -Infinity;
    for (let i = 0; i < ws.length; i++) {
      const w = ws[i];
      if (w < 0) fail("Weights can't be negative");
      if (!Number.isFinite(w)) fail('Weights must be finite');
      if (w === 0) continue;
      total += w;
      lo = Math.min(lo, xs[i]);
      hi = Math.max(hi, xs[i]);
    }
    if (total === 0) fail('The weights add to 0');
    if (lo === hi) return lo;
    const sum = dotProduct(xs.length, (i) => ws[i] === 0 ? 0 : xs[i], (i) => ws[i], false);
    let average = sum / total;
    if (Number.isFinite(lo) && Number.isFinite(hi)
      && (!Number.isFinite(total) || !Number.isFinite(sum) || Math.abs(sum) < 2 ** -1022)) {
      // Divide mantissas before restoring their relative scale: either sum may be outside the float range.
      const numerator = scaledProductSum(xs.map((x, i) => [x, ws[i]]));
      const denominator = scaledProductSum(ws.map((w) => [w]));
      average = timesPowerOfTwo(numerator.mantissa / denominator.mantissa, numerator.exponent - denominator.exponent);
    }
    return Math.max(lo, Math.min(hi, tidy(average)));
  },
});
def('mad', {
  min: 1, max: Infinity, usage: 'mad(list): mean absolute deviation from the mean', fn: (a) => {
    const { centered, scale } = centeredData(data(a, 'mad'));
    return tidy((centered.reduce((sum, x) => sum + Math.abs(x), 0) / centered.length) * scale);
  },
});
def('zscores', {
  min: 1, max: 1, usage: 'zscores(list): each value as (x − mean)/σ, population SD', fn: (a) => {
    const xs = data(a, 'zscores');
    const { centered, mean } = centeredData(xs);
    const sd = Math.sqrt(meanSquare(centered, false));
    if (sd === 0) fail('Every value is the same (SD is 0), so z-scores are undefined');
    return list(centered.map((x) => tidy(x / sd, (Math.abs(x + mean) + Math.abs(mean)) / sd)));
  },
});
def('cumsum', {
  min: 1, max: 1, usage: 'cumsum(list): running totals', fn: (a) => {
    let s = 0, size = 0;
    return list(nums(a[0]).map((x) => { size += Math.abs(x); return tidy((s += x), size); }));
  },
});
def(['dedupe', 'unique'], {
  min: 1, max: 1, usage: 'dedupe(list): drop repeats, keeping the first of each', fn: (a) => {
    const v = typeof a[0] === 'object' && a[0].t === 'vector' ? list(a[0].c) : a[0];
    if (typeof v !== 'object' || v.t !== 'list') return fail(`dedupe needs a list like {1, 2, 2}, got a ${typeName(v)}`);
    const seen = new Set<string>();
    return list(v.items.filter((x) => {
      const key = JSON.stringify(x);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }));
  },
});

// ---------- normal distribution ----------
function sigma(x: Value): number {
  return pos(finiteStatArg(x, 'σ'), 'σ');
}
function finiteStatArg(v: Value, label: string): number {
  const x = num(v, label);
  if (!Number.isFinite(x)) fail(`${label} must be finite`);
  return x;
}
function orderedBounds(a: Value[], loIndex = 0): [number, number] {
  const lo = num(a[loIndex], 'Lower bound'), hi = num(a[loIndex + 1], 'Upper bound');
  if (Number.isNaN(lo) || Number.isNaN(hi)) fail('A bound is undefined');
  if (lo > hi) fail(`Lower bound ${lo} is above upper bound ${hi}`);
  return [lo, hi];
}
def('zscore', {
  min: 3, max: 3, usage: 'zscore(x, μ, σ)', fn: (a) => {
    const s = sigma(a[2]), m = finiteStatArg(a[1], 'μ');
    return mapNum(a[0], (x) => {
      const z = scaledDifference(x, m, s);
      if (!Number.isFinite(z)) fail('z-score is too large or undefined');
      return tidy(z, (Math.abs(x) + Math.abs(m)) / s);
    }, 'zscore');
  },
});
def(['x_from_z', 'xfromz'], { min: 3, max: 3, usage: 'x_from_z(z, μ, σ)', fn: (a) => { const s = sigma(a[2]); const m = finiteStatArg(a[1], 'μ'); return mapNum(a[0], (z) => tidy(m + z * s, Math.abs(m) + Math.abs(z * s)), 'x_from_z'); } });
def('normalpdf', {
  min: 1, max: 3, usage: 'normalpdf(x) or normalpdf(x, μ, σ)', fn: (a) => {
    const m = a.length === 3 ? finiteStatArg(a[1], 'μ') : 0;
    const s = a.length === 3 ? sigma(a[2]) : 1;
    if (a.length === 2) fail('normalpdf takes (x) or (x, μ, σ)');
    return mapNum(a[0], (x) => normalDensity(x, m, s), 'normalpdf');
  },
});
def('normalcdf', {
  min: 1, max: 4, prob: true, usage: 'normalcdf(z), normalcdf(a, b), or normalcdf(a, b, μ, σ)', fn: (a) => {
    if (a.length === 1) return mapNum(a[0], normCdf, 'normalcdf');
    if (a.length === 3) fail('Use normleft(x, μ, σ) for one bound or normalcdf(a, b, μ, σ) for two');
    const [lo, hi] = orderedBounds(a);
    const m = a.length === 4 ? finiteStatArg(a[2], 'μ') : 0;
    const s = a.length === 4 ? sigma(a[3]) : 1;
    return normBetween(scaledDifference(lo, m, s), scaledDifference(hi, m, s));
  },
});
function normArgs(a: Value[], k: number): [number, number] {
  return [a.length > k ? finiteStatArg(a[k], 'μ') : 0, a.length > k + 1 ? sigma(a[k + 1]) : 1];
}
def('normleft', { min: 1, max: 3, prob: true, usage: 'normleft(x, μ, σ) = P(X < x)', fn: (a) => { const [m, s] = normArgs(a, 1); return normCdf(scaledDifference(num(a[0], 'x'), m, s)); } });
def('normright', { min: 1, max: 3, prob: true, usage: 'normright(x, μ, σ) = P(X > x)', fn: (a) => { const [m, s] = normArgs(a, 1); return normCdf(-scaledDifference(num(a[0], 'x'), m, s)); } });
def('normbetween', { min: 2, max: 4, prob: true, usage: 'normbetween(a, b, μ, σ)', fn: (a) => { const [m, s] = normArgs(a, 2); const [lo, hi] = orderedBounds(a); return normBetween(scaledDifference(lo, m, s), scaledDifference(hi, m, s)); } });
def('normoutside', {
  min: 2, max: 4, prob: true, usage: 'normoutside(a, b, μ, σ) = P(X < a or X > b)', fn: (a) => {
    const [m, s] = normArgs(a, 2);
    const [x0, x1] = orderedBounds(a);
    const lo = scaledDifference(x0, m, s), hi = scaledDifference(x1, m, s);
    return normCdf(lo) + normCdf(-hi);
  },
});
def(['invNorm', 'invnorm'], {
  min: 1, max: 3, usage: 'invNorm(p) or invNorm(p, μ, σ)', fn: (a) => {
    if (a.length === 2) fail('invNorm takes (p) or (p, μ, σ)');
    const [m, s] = normArgs(a, 1);
    return mapNum(a[0], (p) => { const d = s * invNormStd(prob(p, 'Area')); return tidy(m + d, Math.abs(m) + Math.abs(d)); }, 'invNorm');
  },
});
def('zcrit', {
  min: 1, max: 1, usage: 'zcrit(0.95) → 1.96, the z that leaves the middle 95%', fn: (a) => {
    let c = num(a[0], 'Confidence');
    if (c > 1 && c < 100) c /= 100;
    return invNormStd((1 + prob(c, 'Confidence')) / 2);
  },
});
def('normaldist', {
  min: 0, max: 2, usage: 'normaldist(μ, σ)', fn: (a) => {
    const mu = a.length > 0 ? finiteStatArg(a[0], 'μ') : 0;
    const s = a.length > 1 ? sigma(a[1]) : 1;
    return { t: 'normal', mu, sigma: s };
  },
});

const EMPIRICAL_SLICES = [0.15, 2.35, 13.5, 34, 34, 13.5, 2.35, 0.15];
def('empirical', {
  min: 2, max: 4, prob: true, usage: 'empirical(μ, σ) or empirical(μ, σ, a, b)', fn: (a) => {
    const m = finiteStatArg(a[0], 'μ');
    const s = sigma(a[1]);
    if (a.length === 2) {
      const rows = [-3, -2, -1, 0, 1, 2, 3].map((k) => ({
        label: k === 0 ? 'μ' : `μ ${k < 0 ? '−' : '+'} ${Math.abs(k) === 1 ? '' : Math.abs(k)}σ`,
        value: tidy(m + k * s, Math.abs(m) + Math.abs(k * s)) as Value,
      }));
      return record('Empirical rule (68–95–99.7)', [
        ...rows,
        { label: 'within 1σ', value: 0.68 },
        { label: 'within 2σ', value: 0.95 },
        { label: 'within 3σ', value: 0.997 },
        { label: 'slices, left to right (%)', value: list(EMPIRICAL_SLICES) },
      ]);
    }
    if (a.length === 3) fail('empirical takes (μ, σ) or (μ, σ, a, b)');
    const cut = (x: number, what: string): number => {
      if (x === -Infinity) return -4;
      if (x === Infinity) return 4;
      const k = (x - m) / s;
      const r = Math.round(k);
      if (Math.abs(k - r) > 1e-9 || Math.abs(r) > 3)
        fail(`${what} = ${x} is not on a cut point (μ ± 0, 1, 2, or 3σ). Use normalcdf for other values`);
      return r;
    };
    const lo = cut(num(a[2], 'a'), 'a'), hi = cut(num(a[3], 'b'), 'b');
    if (lo > hi) fail('a must be below b');
    let pct = 0;
    for (let k = Math.max(lo, -4); k < Math.min(hi, 4); k++) pct += EMPIRICAL_SLICES[k + 4];
    return tidy(pct / 100);
  },
});

// ---------- binomial ----------
function binArgs(a: Value[]): [number, number] {
  const n = num(a[0], 'n');
  if (!isWhole(n) || n < 0) fail(`n must be a whole number ≥ 0, got ${n}`);
  if (n > Number.MAX_SAFE_INTEGER) fail(`n must be at most 2^53 − 1 (9007199254740991), got ${n}`);
  return [n, prob(num(a[1], 'p'))];
}
/** The list forms hold one entry per k. A million-entry list took seconds and gigabytes; a homework n is far smaller. */
function binList(fn: string, n: number): void {
  if (n > 100_000) fail(`${fn}(n, p) lists every k, which works up to n = 100000. Ask for one k with ${fn}(n, p, k)`);
}
def('binompdf', {
  min: 2, max: 3, prob: true, usage: 'binompdf(n, p, k)', fn: (a) => {
    const [n, p] = binArgs(a);
    if (a.length === 2) {
      binList('binompdf', n);
      return list(Array.from({ length: n + 1 }, (_, k) => binomPdf(n, p, k)));
    }
    return mapNum(a[2], (k) => binomPdf(n, p, whole(k, 'k')), 'binompdf');
  },
});
def(['binomcdf', 'binomle'], {
  min: 2, max: 3, prob: true, usage: 'binomcdf(n, p, k) = P(X ≤ k)', fn: (a) => {
    const [n, p] = binArgs(a);
    if (a.length === 2) {
      binList('binomcdf', n);
      let s = 0;
      return list(Array.from({ length: n + 1 }, (_, k) => k === n ? 1 : (s = Math.min(1, s + binomPdf(n, p, k)))));
    }
    return mapNum(a[2], (k) => binomRange(n, p, 0, k), 'binomcdf');
  },
});
def('binomlt', { min: 3, max: 3, prob: true, usage: 'binomlt(n, p, k) = P(X < k)', fn: (a) => { const [n, p] = binArgs(a); return binomRange(n, p, 0, Math.ceil(num(a[2], 'k')) - 1); } });
def('binomge', { min: 3, max: 3, prob: true, usage: 'binomge(n, p, k) = P(X ≥ k)', fn: (a) => { const [n, p] = binArgs(a); return binomRange(n, p, num(a[2], 'k'), n); } });
def('binomgt', { min: 3, max: 3, prob: true, usage: 'binomgt(n, p, k) = P(X > k)', fn: (a) => { const [n, p] = binArgs(a); return binomRange(n, p, Math.floor(num(a[2], 'k')) + 1, n); } });
def('binombetween', { min: 4, max: 4, prob: true, usage: 'binombetween(n, p, a, b) = P(a ≤ X ≤ b)', fn: (a) => { const [n, p] = binArgs(a); return binomRange(n, p, ...orderedBounds(a, 2)); } });
def('binommean', { min: 2, max: 2, usage: 'binommean(n, p) = np', fn: (a) => { const [n, p] = binArgs(a); return tidy(n * p); } });
def('binomvar', { min: 2, max: 2, usage: 'binomvar(n, p) = np(1−p)', fn: (a) => { const [n, p] = binArgs(a); return tidy(n * p * (1 - p)); } });
def('binomsd', { min: 2, max: 2, usage: 'binomsd(n, p) = √(np(1−p))', fn: (a) => { const [n, p] = binArgs(a); return tidy(Math.sqrt(n * p * (1 - p))); } });
def('binomstats', {
  min: 2, max: 2, usage: 'binomstats(n, p)', fn: (a) => {
    const [n, p] = binArgs(a);
    return record(`Binomial n = ${n}, p = ${p}`, [
      { label: 'mean np', value: tidy(n * p) },
      { label: 'variance np(1−p)', value: tidy(n * p * (1 - p)) },
      { label: 'SD √(np(1−p))', value: tidy(Math.sqrt(n * p * (1 - p))) },
    ]);
  },
});
def('binomdist', { min: 2, max: 2, usage: 'binomdist(n, p)', fn: (a) => { const [n, p] = binArgs(a); return { t: 'binom', n, p }; } });

// ---------- expected value, margin of error, proportions ----------
function evParts(a: Value[], env: Env): number {
  const xs = nums(a[0], 'values');
  const ps = nums(a[1], 'probabilities');
  if (xs.length !== ps.length) fail(`${xs.length} values but ${ps.length} probabilities`);
  ps.forEach((p) => prob(p, 'Each probability'));
  const total = tidy(ps.reduce((p, q) => p + q, 0));
  if (Math.abs(total - 1) > 1e-9) env.note(warningNote(`probabilities add to ${total}, not 1`));
  return weightedTotal(xs, ps);
}
def(['EV', 'ev', 'expected'], { min: 2, max: 2, usage: 'EV({values}, {probabilities})', fn: (a, env) => evParts(a, env) });
def('netgain', { min: 3, max: 3, usage: 'netgain({values}, {probs}, cost) = EV − cost', fn: (a, env) => { const ev = evParts(a, env), cost = num(a[2], 'cost'); return tidy(ev - cost, Math.abs(ev) + Math.abs(cost)); } });
def('moe', {
  min: 1, max: 2, usage: 'moe(n) = 1/√n, or moe(z, n) = z/√n', fn: (a) => {
    const n = pos(num(a[a.length - 1], 'n'), 'n');
    const z = a.length === 2 ? num(a[0], 'z') : 1;
    return z / Math.sqrt(n);
  },
});
def('moep', {
  min: 3, max: 3, usage: 'moep(p̂, n, z) = z·√(p̂(1−p̂)/n)', fn: (a) => {
    const p = prob(num(a[0], 'p̂'), 'p̂');
    const n = pos(num(a[1], 'n'), 'n');
    return num(a[2], 'z') * Math.sqrt((p * (1 - p)) / n);
  },
});
def(['phat', 'p_hat'], {
  min: 2, max: 2, prob: true, usage: 'phat(x, n) = x/n', fn: (a) => {
    const x = num(a[0], 'x'), n = pos(num(a[1], 'n'), 'n');
    if (x < 0 || x > n) fail(`phat(x, n) is x successes out of n, so x must be from 0 to n. Got x = ${x}, n = ${n}`);
    return tidy(x / n);
  },
});
def(['sep', 'se_p'], {
  min: 2, max: 2, usage: 'sep(p, n) = √(p(1−p)/n)', fn: (a) => {
    const p = prob(num(a[0], 'p'));
    return Math.sqrt((p * (1 - p)) / pos(num(a[1], 'n'), 'n'));
  },
});

// ---------- algebra helpers ----------
function financeGrowth(principal: number, exponent: number): number {
  const factor = Math.exp(exponent);
  const balance = Number.isFinite(factor) && factor >= 2 ** -1022
    ? principal * factor
    : Math.sign(principal) * Math.exp(Math.log(Math.abs(principal)) + exponent);
  return finiteLinear(balance, 'The balance');
}

def('compound', {
  min: 4, max: 4, usage: 'compound(P, r, n, t) = P(1 + r/n)^(nt)', fn: (a) => {
    const [P, r, n, t] = a.map((v, k) => num(v, ['P', 'r', 'n', 't'][k]));
    if (![P, r, n, t].every(Number.isFinite)) fail('Compound interest needs finite inputs');
    pos(n, 'n (compounds per year)');
    const rate = r / n;
    if (rate < -1) fail('The rate per compounding period must be at least -100%');
    if (P === 0 || t === 0 || r === 0) return P;
    const logRate = rate === Infinity ? Math.log(r) - Math.log(n) : Math.log1p(rate);
    const periods = n * t;
    const growth = rate === 0 ? r * t
      : Number.isFinite(periods) && periods !== 0 ? periods * logRate
      : (n * logRate) * t;
    return financeGrowth(P, growth);
  },
});
def('continuous', {
  min: 3, max: 3, usage: 'continuous(P, r, t) = Pe^(rt)', fn: (a) => {
    const [P, r, t] = a.map((v, k) => num(v, ['P', 'r', 't'][k]));
    if (![P, r, t].every(Number.isFinite)) fail('Continuous interest needs finite inputs');
    return P === 0 ? P : financeGrowth(P, r * t);
  },
});
def('quad', {
  min: 3, max: 3, usage: 'quad(a, b, c) solves ax² + bx + c = 0', fn: (a, env) => {
    const [qa, qb, qc] = a.map((v, k) => num(v, ['a', 'b', 'c'][k]));
    if (![qa, qb, qc].every(Number.isFinite)) fail('Every coefficient must be a finite number');
    if (qa === 0) {
      if (qb === 0) fail('Not an equation in x (a and b are both 0)');
      return tidy(-qc / qb);
    }
    // In units of the larger discriminant term, even when squaring b or multiplying a and c would overflow.
    const productRoot = Math.sqrt(Math.abs(qa)) * Math.sqrt(Math.abs(qc));
    const scale = Math.max(Math.abs(qb), productRoot);
    if (scale === 0) return 0;
    const h = (qb / scale) / 2;
    const g = productRoot / scale;
    const opposite = (qa < 0) !== (qc < 0);
    const halfSquare = (qb / 2) ** 2, ac = qa * qc;
    const raw = halfSquare - ac;
    const rawSafe = Number.isFinite(raw) && Math.abs(raw) >= 2 ** -1022;
    const d = opposite ? h * h + g * g : (Math.abs(h) - g) * (Math.abs(h) + g);
    // On ordinary inputs direct subtraction avoids the rounding introduced by the square roots of a and c.
    const exactZero = halfSquare === ac && halfSquare >= 2 ** -1022 && Number.isFinite(halfSquare);
    const mid = Math.abs(qb) >= 2 ** -1021 ? (-qb / 2) / qa : (-qb / qa) / 2;
    if (exactZero || (!rawSafe && d === 0)) return tidy(mid);
    const negative = rawSafe ? raw < 0 : d < 0;
    const sd = rawSafe ? Math.sqrt(Math.abs(raw)) / scale : Math.sqrt(Math.abs(d));
    if (negative) {
      if (!env.settings.complex) {
        const shown = rawSafe && Number.isFinite(4 * raw) ? ` ${tidy(4 * raw)}` : '';
        fail(`No real roots (discriminant${shown} < 0). Turn on Complex mode for complex roots`);
      }
      const re = tidy(mid), im = tidy((scale * sd) / Math.abs(qa));
      return list([complex(re, -im), complex(re, im)]);
    }
    // Use c/q for the small root to avoid subtracting two nearly equal terms.
    const factor = -(h + Math.sign(qb || 1) * sd);
    const q = scale * factor;
    const r1 = Number.isFinite(q) && Math.abs(q) >= 2 ** -1022 ? q / qa : (scale / qa) * factor;
    const r2 = Number.isFinite(q) && Math.abs(q) >= 2 ** -1022 ? qc / q : (qc / scale) / factor;
    return list([tidy(Math.min(r1, r2)), tidy(Math.max(r1, r2))]);
  },
});

/**
 * solve(t^2 = 9) solves for the equation's one unknown name, as solve(3x = 12) does for x; with none or several, x.
 * A name a sum or integral binds isn't unknown, and with a = 2 the unknown in at = 8 is t, as at reads a·t.
 */
export function soleUnknown(eq: Node, known: (name: string) => boolean): string {
  const unknown = new Set<string>();
  const isKnown = (n: string, bound: ReadonlySet<string>) => bound.has(n) || known(n) || n in B || n in CONSTANTS;
  const visit = (n: Node, bound: ReadonlySet<string>): void => {
    if (n.k === 'id' && !isKnown(n.name, bound)) {
      // Split only when one letter is left unknown: price stays a name though e is a constant.
      const rest = new Set(lettersOf(n.name)?.filter((l) => !isKnown(l, bound)));
      unknown.add(rest.size === 1 ? [...rest][0] : n.name);
    }
    if (n.k === 'call' && B[n.name]?.binds && n.args[1]?.k === 'id') {
      visit(n.args[0], new Set([...bound, n.args[1].name]));
      n.args.slice(2).forEach((a) => visit(a, bound));
      return;
    }
    children(n).forEach((c) => visit(c, bound));
  };
  visit(eq, new Set());
  return unknown.size === 1 ? [...unknown][0] : 'x';
}

function boundVar(args: Node[], fallback: string): string {
  const n = args[1];
  if (!n) return fallback;
  if (n.k !== 'id') fail('The variable must be a plain name, like x or n');
  return n.name;
}

function equationNode(n: Node): Node {
  if (n.k === 'rel') {
    if (n.ops.length !== 1 || n.ops[0] !== '=') fail('solve needs an equation like 2^x = 10, or an expression equal to 0');
    const [lhs, rhs] = n.items;
    if (rhs.k === 'num' && rhs.v === 0) n = lhs;
    else if (lhs.k === 'num' && lhs.v === 0) n = rhs;
    else return { k: 'bin', op: '-', a: lhs, b: rhs };
  }
  // Nonzero constant factors cannot change a root, but can flatten a neighborhood to zero in doubles.
  const nonzero = (m: Node) => {
    const literal = m.k === 'un' ? m.a : m;
    return literal.k === 'num' && Number.isFinite(literal.v) && literal.v !== 0;
  };
  while (n.k === 'bin') {
    if (n.op === '*' && nonzero(n.a)) n = n.b;
    else if ((n.op === '*' || n.op === '/') && nonzero(n.b)) n = n.a;
    else break;
  }
  return n;
}

def('solve', {
  min: 1, max: 4, binds: true, usage: 'solve(equation, x) or solve(equation, x, guess) or solve(equation, x, low, high)',
  lazy: (args, locals, env, compile) => {
    const v = boundVar(args, args[1] ? 'x' : soleUnknown(args[0], (n) => locals.includes(n) || env.hasVar(n) || env.hasFunc(n)));
    const f = compile(equationNode(args[0]), [...locals, v]);
    const guessFn = args.length === 3 ? compile(args[2], locals) : null;
    const lowFn = args.length === 4 ? compile(args[2], locals) : null;
    const highFn = args.length === 4 ? compile(args[3], locals) : null;
    const hasTrig = usesTrig(args[0]);
    return (s) => {
      const F = numberFn(f, s);
      if (lowFn && highFn) {
        const lo = num(lowFn(s), 'The low end'), hi = num(highFn(s), 'The high end');
        if (!Number.isFinite(lo) || !Number.isFinite(hi)) fail(`Both ends of the range have to be numbers: solve(…, ${v}, low, high)`);
        if (lo >= hi) fail(`The low end comes first: solve(…, ${v}, low, high)`);
        const roots = scanRoots(F, lo, hi, true);
        const unit = hasTrig && env.settings.deg ? '°' : '';
        const range = `${v} from ${angleText(lo)}${unit} to ${angleText(hi)}${unit}`;
        if (roots.length === 0) fail(`No solution found for ${range}`);
        env.note(`Scanned ${range}, ends included: ${roots.length} solution${roots.length === 1 ? '' : 's'}`);
        // The scan takes SCAN_STEPS steps and finds at most one crossing in each, so a curve that crosses this often
        // has crossings it stepped over: sin(10000x) = 0 from 0° to 360° has 20,001 and the scan saw a sixth of them.
        if (roots.length > SCAN_STEPS / 10) env.note(warningNote('These are packed too closely for the scan to find them all. Narrow the range to be sure of every one'));
        return roots.length === 1 ? roots[0] : list(roots);
      }
      if (guessFn) {
        const g = num(guessFn(s), 'Guess');
        const r = secant(F, g);
        if (r !== null) {
          env.note(`Started from ${v} = ${shortNumber(g)}, so this is one solution near it`);
          return tidy(r);
        }
      }
      const roots = scanRoots(F, -100, 100, true);
      if (roots.length === 0)
        fail(`No solution found for ${v} between −100 and 100. Add a starting guess: solve(…, ${v}, guess)`);
      env.note(`Searched ${v} from −100 to 100${hasTrig ? `. Trig repeats, so there may be more: solve(…, ${v}, ${env.settings.deg ? '0, 360' : '0, 2π'}) lists a range` : ''}`);
      return roots.length === 1 ? roots[0] : list(roots);
    };
  },
});

function secant(F: (x: number) => number, x0: number): number | null {
  let a = x0, b = x0 + 1e-4 * Math.max(1, Math.abs(x0));
  let fa = F(a), fb = F(b);
  const residual = Math.max(Math.abs(fa), Math.abs(fb));
  if (fa === 0) return a;
  for (let k = 0; k < 100; k++) {
    if (!Number.isFinite(fa) || !Number.isFinite(fb)) return null;
    if (fb === 0) return b;
    const d = fb - fa;
    if (d === 0) break;
    const c = b - (fb / d) * (b - a);
    a = b; fa = fb; b = c; fb = F(b);
    if (Math.abs(b - a) < 1e-14 * Math.max(1, Math.abs(b))) {
      return Number.isFinite(fb) && Math.abs(fb) <= 1e-12 * residual ? b : null;
    }
  }
  // A reciprocal's residual shrinks indefinitely while the iterates run away.
  return null;
}

function bisect(F: (x: number) => number, lo: number, hi: number, flo = F(lo)): number {
  for (let k = 0; k < 200; k++) {
    const mid = lo + (hi - lo) / 2;
    const fm = F(mid);
    if (fm === 0 || mid === lo || mid === hi) return mid;
    if (Math.sign(fm) === Math.sign(flo)) { lo = mid; flo = fm; } else hi = mid;
  }
  return lo + (hi - lo) / 2;
}

/**
 * The x where a curve touches zero between three samples without crossing it (sin x = 1 at 90°), or null. A touch has no
 * sign change, so it's found as the zero of the slope, good to about 10 digits.
 */
function touchRoot(F: (x: number) => number, a: number, m: number, b: number, fa: number, fm: number, fb: number): number | null {
  if (!(Number.isFinite(fa) && Number.isFinite(fm) && Number.isFinite(fb))
    || fm === 0 || Math.sign(fa) !== Math.sign(fm) || Math.sign(fm) !== Math.sign(fb)) return null;
  const A = Math.abs(fa), M = Math.abs(fm), B = Math.abs(fb);
  const bend = A - 2 * M + B;
  if (M > A || M >= B || bend <= 0) return null;
  if (M - (A - B) ** 2 / (8 * bend) > 0.1 * Math.max(A, B)) return null;
  const d = Math.min(1e-5 * Math.max(1, Math.abs(m)), (b - a) / 8);
  const slope = (x: number) => F(x + d) - F(x - d);
  const sa = slope(a);
  const sb = slope(b);
  if (!sa || !sb || Math.sign(sa) === Math.sign(sb)) return null;
  const x = bisect(slope, a, b, sa);
  const close = 1e-10 * Math.max(A, B);
  const rounded = Number(x.toPrecision(10));
  if (Math.abs(F(rounded)) <= close) return rounded;
  return Math.abs(F(x)) <= close ? x : null;
}

const SCAN_STEPS = 4000;
function scanRoots(F: (x: number) => number, lo: number, hi: number, touching = false): number[] {
  const steps = SCAN_STEPS;
  const out: number[] = [];
  const width = hi - lo;
  const h = Number.isFinite(width) ? width / steps : hi / steps - lo / steps;
  let x0 = lo, f0 = F(lo), before = NaN, previousX = lo;
  for (let k = 1; k <= steps; k++) {
    const x1 = k === steps ? hi : Number.isFinite(width) ? lo + k * h : (1 - k / steps) * lo + (k / steps) * hi;
    const f1 = F(x1);
    if (f0 === 0) out.push(x0);
    else if (Number.isFinite(f0) && Number.isFinite(f1) && f1 !== 0 && Math.sign(f0) !== Math.sign(f1)) {
      const r = bisect(F, x0, x1, f0);
      // A sign change across a pole (like 1/x at 0) is not a root.
      if (Math.abs(F(r)) / Math.max(Math.abs(f0), Math.abs(f1)) < 1e-6) out.push(r);
    }
    if (touching && k >= 2) {
      const r = touchRoot(F, previousX, x0, x1, before, f0, f1);
      if (r !== null) out.push(r);
    }
    before = f0;
    previousX = x0;
    x0 = x1; f0 = f1;
  }
  if (f0 === 0) out.push(x0);
  const roots = [...new Set(out.map((r) => Number(r.toPrecision(13))))];
  if (!touching) return roots;
  return roots.sort((a, b) => a - b).filter((r, k, all) => k === 0 || r - all[k - 1] > Math.max(h * 1e-9, 8 * Number.EPSILON * Math.abs(r)));
}

// ---------- calculus ----------
const usesTrig = (n: Node): boolean => ((n.k === 'id' || n.k === 'call') && TRIG.has(n.name)) || children(n).some(usesTrig);
const DEG_CALCULUS_NOTE = 'Deg mode is on, so trig inside uses degrees. Switch to Rad for the usual calculus results';

function derivative(order: 1 | 2): Builtin {
  const name = order === 1 ? 'deriv' : 'deriv2';
  return {
    min: 2, max: 3, binds: true, readsBound: true, usage: `${name}(expression, x, a) at x = a, or ${name}(expression, x) at the current x`,
    lazy: (args, locals, env, compile) => {
      const v = boundVar(args, 'x');
      if (args.length === 2 && !locals.includes(v) && !env.hasVar(v))
        fail(`${name}(expression, ${v}) needs a point to work at: ${name}(expression, ${v}, 2). In a graph, y = ${name}(x^3, x) works`);
      const body = compile(args[0], [...locals, v]);
      const at = compile(args[2] ?? args[1], locals);
      const degNote = env.settings.deg && usesTrig(args[0]);
      return (s) => {
        if (degNote) env.note(DEG_CALCULUS_NOTE);
        const a = num(at(s), 'The point');
        const F = numberFn(body, s);
        const fa = F(a);
        if (!Number.isFinite(fa)) fail(`The expression isn't defined at ${v} = ${a}`);
        const { value, err } = ridders(F, a, order);
        const scale = Math.max(1, Math.abs(value));
        if (!Number.isFinite(value) || err > (order === 1 ? 1e-6 : 1e-4) * scale)
          fail(`The ${order === 1 ? '' : 'second '}derivative at ${v} = ${a} doesn't settle. The curve may have a corner, cusp, jump, or vertical tangent there`);
        if (order === 1) {
          // A corner like |x| at 0 has matching central differences but different one-sided slopes.
          const gap = (h: number) => Math.abs((F(a + h) - fa) / h - (fa - F(a - h)) / h);
          const h = 1e-5 * Math.max(1, Math.abs(a));
          const g1 = gap(h), g2 = gap(h / 10);
          if (g1 > 1e-4 * Math.max(scale, Math.abs(fa)) && g2 > 0.5 * g1)
            fail(`The slope from the left and right differ at ${v} = ${a}, so there's no derivative there (a corner)`);
        }
        // The estimate's own error, or rounding in the function's values, is where a small answer turns into noise.
        return tidy(value, Math.abs(fa) + err * 1e14);
      };
    },
  };
}
def('deriv', derivative(1));
def('deriv2', derivative(2));
/** Give the quadrature a sample interval next to a literal shift, where a narrow peak can hide. */
function integralBreaks(node: Node, variable: string): number[] {
  const found = new Set<number>();
  const visit = (n: Node): void => {
    if (found.size >= 8) return;
    if (n.k === 'bin' && (n.op === '-' || n.op === '+') && n.a.k === 'id' && n.a.name === variable) {
      const shift = n.b.k === 'num' ? n.b.v : n.b.k === 'un' && n.b.a.k === 'num' ? -n.b.a.v : NaN;
      if (Number.isFinite(shift)) found.add(n.op === '-' ? shift : -shift);
    }
    children(n).forEach(visit);
  };
  visit(node);
  return [...found];
}

def('integral', {
  min: 4, max: 4, binds: true, usage: 'integral(expression, x, a, b), with -inf or inf allowed as bounds',
  lazy: (args, locals, env, compile) => {
    const v = boundVar(args, 'x');
    const body = compile(args[0], [...locals, v]);
    const lo = compile(args[2], locals);
    const hi = compile(args[3], locals);
    const breaks = integralBreaks(args[0], v);
    const degNote = env.settings.deg && usesTrig(args[0]);
    return (s) => {
      if (degNote) env.note(DEG_CALCULUS_NOTE);
      const F = numberFn(body, s), a = num(lo(s), 'Lower bound'), b = num(hi(s), 'Upper bound');
      let big = 0;
      const { value, err } = integrate((x) => { const y = F(x); big = Math.max(big, Math.abs(y)); return y; }, a, b, breaks);
      const rel = err / Math.max(1e-300, Math.abs(value));
      if (rel > 1e-9) env.note(`Accurate to about ${Math.max(1, Math.floor(-Math.log10(rel)))} significant digits`);
      return tidy(value, big * (Number.isFinite(b - a) ? Math.abs(b - a) : 1));
    };
  },
});

/**
 * A function named by its first input, as a function of one number: f for f(x) = …, or a one-input built-in like sin.
 * tangent and riemann take it this way, as Desmos's own calls do: tangent(f, 2), never tangent(f(x), 2).
 */
export function namedFunction(arg: Node, fn: string, locals: string[], env: Env, compile: Compile): Fn {
  const like = `${fn}(f, ${fn === 'tangent' ? '2' : '0, 2, 4'}) for f(x) = x^2`;
  if (arg.k !== 'id') fail(`${fn} takes a function's name first, like ${like}`);
  const name = arg.name;
  const b = B[name];
  if (!env.hasFunc(name) && !(b && b.min <= 1 && b.max >= 1 && !b.lazy)) fail(`${name} isn't a function. Define it first, like ${like}`);
  return compile({ k: 'call', name, args: [{ k: 'id', name: 'x', pos: 0 }], pos: 0 }, [...locals, 'x']);
}

/** How a line is written as text: y = 2.07x − 4.394, y = 3, y = −x. */
function lineText(m: number, b: number): string {
  const n = (v: number) => formatNumber(v, { places: null, exact: false, percent: false }).replace(/^-/, '−');
  const slope = m === 0 ? '' : m === 1 ? 'x' : m === -1 ? '−x' : `${n(m)}x`;
  if (!slope) return `y = ${n(b)}`;
  return b === 0 ? `y = ${slope}` : `y = ${slope} ${b < 0 ? '−' : '+'} ${n(Math.abs(b))}`;
}

def('tangent', {
  min: 2, max: 2, usage: 'tangent(f, p): the line touching f at x = p, with slope f′(p)',
  lazy: (args, locals, env, compile) => {
    const body = namedFunction(args[0], 'tangent', locals, env, compile);
    const at = compile(args[1], locals);
    const name = (args[0] as { name: string }).name;
    return (s) => {
      const F = numberFn(body, s), p = num(at(s), 'The point');
      const y = F(p);
      if (!Number.isFinite(y)) fail(`${name} isn't defined at x = ${p}`);
      const { value, err } = ridders(F, p, 1);
      if (!Number.isFinite(value) || err > 1e-6 * Math.max(1, Math.abs(value)))
        fail(`The slope of ${name} at x = ${p} doesn't settle. It may have a corner, cusp, jump, or vertical tangent there`);
      // A corner like |x| at 0 has matching central differences but different one-sided slopes.
      const gap = (h: number) => Math.abs((F(p + h) - y) / h - (y - F(p - h)) / h), dh = 1e-5 * Math.max(1, Math.abs(p));
      const g1 = gap(dh);
      if (g1 > 1e-4 * Math.max(1, Math.abs(value), Math.abs(y)) && gap(dh / 10) > 0.5 * g1)
        fail(`The slope of ${name} from the left and right differ at x = ${p}, so it has no tangent there (a corner)`);
      const m = tidy(value, Math.abs(y) + err * 1e14);
      const b = tidy(y - m * p, Math.abs(y) + Math.abs(m * p));
      return record(lineText(m, b), [
        { label: `slope ${name}′(p)`, value: m },
        { label: 'point', value: point([p, y]) },
        { label: 'y-intercept', value: b },
      ]);
    };
  },
});

/** Where in each strip a Riemann sum samples: its left end, its middle, or its right end. */
export const RIEMANN_RULES = { left: 0, mid: 0.5, right: 1 } as const;
export type RiemannRule = keyof typeof RIEMANN_RULES;
const RULE_NAMES: Record<string, RiemannRule> = { left: 'left', mid: 'mid', middle: 'mid', midpoint: 'mid', right: 'right' };
/** The rule a riemann call's fifth input names, or null when it names none. */
export function riemannRule(s: string): RiemannRule | null {
  const name = s.trim().toLowerCase();
  return Object.hasOwn(RULE_NAMES, name) ? RULE_NAMES[name] : null;
}

def('riemann', {
  min: 4, max: 5, usage: 'riemann(f, a, b, n), or with "left", "right" or "mid" (the default) last',
  lazy: (args, locals, env, compile) => {
    const body = namedFunction(args[0], 'riemann', locals, env, compile);
    const [lo, hi, count] = args.slice(1, 4).map((a) => compile(a, locals));
    const how = args[4] ? compile(args[4], locals) : null;
    const name = (args[0] as { name: string }).name;
    return (s) => {
      const F = numberFn(body, s), a = num(lo(s), 'Lower bound'), b = num(hi(s), 'Upper bound');
      const n = whole(num(count(s), 'The number of strips'), 'The number of strips');
      if (n < 1) fail('The number of strips must be at least 1');
      if (n > 1e6) fail('That is more than a million strips');
      let rule: RiemannRule = 'mid';
      if (how) {
        const v = how(s);
        const r = typeof v === 'object' && v.t === 'text' ? riemannRule(v.s) : null;
        if (!r) fail('The last input of riemann is "left", "right" or "mid"');
        rule = r;
      }
      const h = (b - a) / n, off = RIEMANN_RULES[rule];
      let sum = 0, big = 0;
      for (let k = 0; k < n; k++) {
        const x = a + (k + off) * h, y = F(x);
        if (!Number.isFinite(y)) fail(`${name} isn't defined at x = ${x}`);
        sum += y;
        big = Math.max(big, Math.abs(y));
      }
      return tidy(sum * h, big * Math.abs(b - a));
    };
  },
});

function seriesArgs(args: Node[], locals: string[], compile: Compile, fn: string) {
  if (args.length !== 4) fail(`${fn} takes (list) or (expression, n, start, end)`);
  const v = boundVar(args, 'n');
  const body = compile(args[0], [...locals, v]);
  const from = compile(args[2], locals);
  const to = compile(args[3], locals);
  return { body, from, to };
}

function seriesLoop(s: Value[], body: Fn, from: Fn, to: Fn, each: (v: Value) => void): void {
  const a = num(from(s), 'Start'), b = num(to(s), 'End');
  if (!isWhole(a) || !isWhole(b)) fail('Start and end must be whole numbers');
  const count = b - a + 1;
  if (count > 1e6) fail('That is more than a million terms');
  if (count > 1 && (!Number.isSafeInteger(a) || !Number.isSafeInteger(b))) fail('Start and end must be within the safe integer range');
  const sc = s.slice();
  const slot = s.length;
  for (let i = 0; i < count; i++) {
    sc[slot] = a + i;
    const v = body(sc);
    charge(typeof v === 'object' && v.t === 'list' ? v.items.length : 0);
    each(v);
  }
}

/** sum(1, 2, 3): numbers to add, not a series. A series names its variable second. */
const plainTerms = (args: Node[]): boolean => args.length !== 4 || args[1].k !== 'id';

def(['sum', 'Σ'], {
  min: 1, max: Infinity, binds: true, usage: 'sum(list) or sum(expression, n, start, end)',
  lazy: (args, locals, _env, compile) => {
    if (args.length === 1) {
      const a = compile(args[0], locals);
      return (s) => tidySum(nums(a(s)));
    }
    if (plainTerms(args)) {
      const terms = args.map((a) => compile(a, locals));
      return (s) => tidySum(terms.flatMap((t) => nums(t(s))));
    }
    const { body, from, to } = seriesArgs(args, locals, compile, 'sum');
    return (s) => {
      if (s.length === 0 && body.num1 && body.pureNotes) {
        const a = num(from(s), 'Start'), b = num(to(s), 'End');
        if (!isWhole(a) || !isWhole(b)) fail('Start and end must be whole numbers');
        const count = b - a + 1;
        if (count > 1e6) fail('That is more than a million terms');
        if (count > 1 && (!Number.isSafeInteger(a) || !Number.isSafeInteger(b))) fail('Start and end must be within the safe integer range');
        if (count <= 0) return 0;
        const fast = body.num1;
        let acc = 0, size = 0, i = 0;
        for (; i < count; i++) {
          charge();
          const v = fast(a + i);
          if (v !== v) break;
          acc += v;
          size += Math.abs(v);
        }
        if (i === count) return tidy(acc, size);
        let val: Value = acc;
        const sc: Value[] = [0];
        for (; i < count; i++) {
          sc[0] = a + i;
          const v = body(sc);
          charge(typeof v === 'object' && v.t === 'list' ? v.items.length : 0);
          if (typeof v === 'number') size += Math.abs(v);
          val = typeof val === 'number' && typeof v === 'number' ? val + v : arith('+', val, v);
        }
        return typeof val === 'number' ? tidy(val, size) : val;
      }
      let acc: Value = 0, size = 0;
      seriesLoop(s, body, from, to, (v) => {
        if (typeof v === 'number') size += Math.abs(v);
        acc = typeof acc === 'number' && typeof v === 'number' ? acc + v : arith('+', acc, v);
      });
      return typeof acc === 'number' ? tidy(acc, size) : acc;
    };
  },
});
def(['prod', 'Π'], {
  min: 1, max: Infinity, binds: true, usage: 'prod(list) or prod(expression, n, start, end)',
  lazy: (args, locals, _env, compile) => {
    if (args.length === 1) {
      const a = compile(args[0], locals);
      return (s) => nums(a(s)).reduce((p, q) => p * q, 1);
    }
    if (plainTerms(args)) {
      const terms = args.map((a) => compile(a, locals));
      return (s) => terms.flatMap((t) => nums(t(s))).reduce((p, q) => p * q, 1);
    }
    const { body, from, to } = seriesArgs(args, locals, compile, 'prod');
    return (s) => {
      if (s.length === 0 && body.num1 && body.pureNotes) {
        const a = num(from(s), 'Start'), b = num(to(s), 'End');
        if (!isWhole(a) || !isWhole(b)) fail('Start and end must be whole numbers');
        const count = b - a + 1;
        if (count > 1e6) fail('That is more than a million terms');
        if (count > 1 && (!Number.isSafeInteger(a) || !Number.isSafeInteger(b))) fail('Start and end must be within the safe integer range');
        if (count <= 0) return 1;
        const fast = body.num1;
        let acc = 1, i = 0;
        for (; i < count; i++) {
          charge();
          const v = fast(a + i);
          if (v !== v) break;
          acc *= v;
        }
        if (i === count) return acc;
        const sc: Value[] = [0];
        for (; i < count; i++) {
          sc[0] = a + i;
          const v = body(sc);
          charge(typeof v === 'object' && v.t === 'list' ? v.items.length : 0);
          acc *= num(v, 'Each term');
        }
        return acc;
      }
      let acc = 1;
      seriesLoop(s, body, from, to, (v) => { acc *= num(v, 'Each term'); });
      return acc;
    };
  },
});
def('seq', {
  min: 4, max: 4, binds: true, usage: 'seq(expression, n, start, end)',
  lazy: (args, locals, _env, compile) => {
    const { body, from, to } = seriesArgs(args, locals, compile, 'seq');
    return (s) => {
      const out: Value[] = [];
      seriesLoop(s, body, from, to, (v) => out.push(v));
      return list(out);
    };
  },
});

// ---------- matrices & vectors ----------
const vec = (v: Value, what = 'Input'): number[] => coordsOf(v, what, 'vector like ⟨3, 4⟩ or [3, 4]');

export const SOLVE_SINGULAR = 'A is singular (determinant 0): no unique solution';
export const HILBERT_SIZE_ERROR = 'Hilbert matrix size must be an integer between 1 and 20';

def('hilbert', {
  min: 1, max: 1, usage: 'hilbert(n)', fn: (a) => {
    const n = num(a[0], 'Size');
    if (!Number.isInteger(n) || n < 1 || n > 20) failEdge(HILBERT_SIZE_ERROR);
    return matrix(Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => 1 / (i + j + 1))));
  },
});
def('det', { min: 1, max: 1, fn: (a) => determinant(mat(a[0])) });
def(['inv', 'inverse'], {
  min: 1, max: 1, fn: (a) => {
    const m = mat(a[0]);
    const r = matInverse(m);
    if (!r) failEdge(INVERSE_SINGULAR);
    return matrix(r);
  },
});
def(['transpose', 'trans'], { min: 1, max: 1, fn: (a) => { const m = mat(a[0]); return matrix(m[0].map((_, j) => m.map((r) => r[j]))); } });
def('identity', {
  min: 1, max: 1, usage: 'identity(n)', fn: (a) => {
    const n = whole(num(a[0], 'Size'), 'Size');
    if (n < 1 || n > 20) fail('Size must be between 1 and 20');
    return matrix(identity(n));
  },
});
def('rref', { min: 1, max: 1, fn: (a) => matrix(matRref(mat(a[0]))) });
def('linsolve', {
  min: 2, max: 2, usage: 'linsolve(A, B) solves AX = B', fn: (a) => {
    const A = mat(a[0], 'A');
    if (A.some((r) => r.length !== A.length)) fail('linsolve needs a square matrix for A');
    const b = a[1];
    const isColumn = typeof b === 'object' && (b.t === 'vector' || b.t === 'list');
    const B = isColumn ? vec(b).map((x) => [x]) : mat(b, 'B');
    if (B.length !== A.length) fail(`B needs one row for each of A's ${A.length} rows, got ${B.length}`);
    const solution = matSolve(A, B);
    if (!solution) failEdge(SOLVE_SINGULAR);
    return isColumn ? vector(solution.map((r) => r[0])) : matrix(solution);
  },
});
def('vec', { min: 2, max: 3, usage: 'vec(x, y) or vec(x, y, z)', fn: (a) => vector(a.map((v) => num(v, 'Component'))) });
def('dot', {
  min: 2, max: 2, fn: (a) => {
    const u = vec(a[0], 'u'), v = vec(a[1], 'v');
    if (u.length !== v.length) fail(`Vectors have different sizes (${u.length} and ${v.length})`);
    return finiteLinear(dotProduct(u.length, (i) => u[i], (i) => v[i]), 'The dot product');
  },
});
function crossMinor(p: number, q: number, r: number, t: number): number {
  const pq = p * q;
  const rt = -r * t;
  const minNormal = 2 ** -1022;
  if (
    Number.isFinite(pq) && Number.isFinite(rt)
    && !(Math.abs(pq) < minNormal && p !== 0 && q !== 0)
    && !(Math.abs(rt) < minNormal && r !== 0 && t !== 0)
  ) {
    const sum = pq + rt;
    if (Number.isFinite(sum)) {
      const corr = Math.abs(pq) >= Math.abs(rt) ? (pq - sum) + rt : (rt - sum) + pq;
      const total = sum + corr;
      if (Number.isFinite(total)) {
        const size = sum === 0 && corr === 0 ? 0 : Math.abs(pq) + Math.abs(rt);
        return finiteLinear(tidy(total, Math.abs(corr) >= Math.abs(sum) ? 0 : size), 'A cross product component');
      }
    }
  }
  return finiteLinear(dotProduct(2, (i) => i === 0 ? p : -r, (i) => i === 0 ? q : t), 'A cross product component');
}

def('cross', {
  min: 2, max: 2, fn: (a) => {
    const u = vec(a[0], 'u'), v = vec(a[1], 'v');
    if (u.length !== 3 || v.length !== 3) fail('cross needs two 3D vectors');
    return vector([crossMinor(u[1], v[2], u[2], v[1]), crossMinor(u[2], v[0], u[0], v[2]), crossMinor(u[0], v[1], u[1], v[0])]);
  },
});
def('mag', { min: 1, max: 1, fn: (a) => tidy(finiteLinear(hypotOf(vec(a[0])), 'The vector magnitude')) });
def('unit', {
  min: 1, max: 1, fn: (a) => {
    const u = vec(a[0]);
    const scale = maxOf(u.map(Math.abs));
    if (scale === 0) fail('The zero vector has no direction');
    if (!Number.isFinite(scale)) fail('A unit vector needs finite components');
    const scaled = u.map((x) => x / scale);
    const length = hypotOf(scaled);
    return vector(scaled.map((x) => tidy(x / length)));
  },
});
def('angle', {
  min: 2, max: 2, usage: 'angle(u, v): angle between two vectors', fn: (a, env) => {
    const u = vec(a[0], 'u'), v = vec(a[1], 'v');
    if (u.length !== v.length) fail(`angle needs two vectors of the same size, got ${u.length} and ${v.length} entries`);
    const normalized = (xs: number[]) => {
      const scale = maxOf(xs.map(Math.abs));
      if (scale === 0) fail('A zero vector has no direction, so it makes no angle');
      if (!Number.isFinite(scale)) fail('An angle needs finite vector components');
      const scaled = xs.map((x) => x / scale);
      const length = hypotOf(scaled);
      return scaled.map((x) => x / length);
    };
    // Kahan's 2·atan2(|û − v̂|, |û + v̂|) on the unit vectors. Scale first so their lengths fit in a double.
    const hu = normalized(u), hv = normalized(v);
    const r = 2 * Math.atan2(hypotOf(hu.map((x, k) => x - hv[k])), hypotOf(hu.map((x, k) => x + hv[k])));
    return tidy(env.fromRad(r));
  },
});

// Transformations (2×2 matrices).
def('rotation', {
  min: 1, max: 1, usage: 'rotation(θ): counterclockwise', fn: (a, env) => {
    const t = env.toRad(num(a[0], 'θ'));
    const c = snapTrig(Math.cos(t)), s = snapTrig(Math.sin(t));
    return matrix([[c, -s], [s, c]]);
  },
});
def('reflectx', { min: 0, max: 0, usage: 'reflection over the x-axis', fn: () => matrix([[1, 0], [0, -1]]) });
def('reflecty', { min: 0, max: 0, usage: 'reflection over the y-axis', fn: () => matrix([[-1, 0], [0, 1]]) });
def('reflectyx', { min: 0, max: 0, usage: 'reflection over y = x', fn: () => matrix([[0, 1], [1, 0]]) });
def('dilation', { min: 1, max: 1, usage: 'dilation(k)', fn: (a) => { const k = num(a[0], 'k'); return matrix([[k, 0], [0, k]]); } });
def('apply', { min: 2, max: 2, usage: 'apply(M, points)', fn: (a) => arith('*', a[0], a[1]) });
def('polygon', {
  min: 1, max: Infinity, usage: 'polygon((0,0), (1,0), (0,1)) or polygon(list of points)', fn: (a) => {
    const pts = points2D(a, 'polygon needs 2D points like (1, 2)');
    if (pts.length < 2) fail('polygon needs at least 2 points');
    return { t: 'polygon', pts };
  },
});
def('vertices', {
  min: 1, max: 1, fn: (a) => {
    const v = a[0];
    if (typeof v === 'object' && v.t === 'polygon') return list(v.pts.map((p) => point(p)));
    return fail('vertices needs a polygon');
  },
});

// ---------- trig ----------
function trig(
  f: (r: number) => number,
  name: string,
  undefinedWhen?: (r: number) => boolean,
  complexFn?: (re: number, im: number) => Value,
): Builtin {
  const real = one((x, env) => {
    const r = env.toRad(x);
    env.angleNote();
    if (undefinedWhen && undefinedWhen(r)) fail(`${name}(${x}${env.settings.deg ? '°' : ''}) is undefined`);
    return snapTrig(f(r));
  }, name);
  if (!complexFn) return real;
  const value = (v: Value, env: Env): Value => {
    if (env.settings.complex && typeof v === 'object') {
      if (v.t === 'complex') {
        env.angleNote();
        return complexFn(env.toRad(v.re), env.settings.deg ? v.im * (Math.PI / 180) : v.im);
      }
      if (v.t === 'list') return list(v.items.map((x) => value(x, env)));
    }
    return real.fn!([v], env);
  };
  return { ...real, fn: (a, env) => value(a[0], env) };
}
const cosZero = (r: number) => Math.abs(snapTrig(Math.cos(r))) === 0;
const sinZero = (r: number) => Math.abs(snapTrig(Math.sin(r))) === 0;
// For large imaginary parts, a small multiplier can keep the product finite after cosh or sinh overflows.
function trigHyperbolic(factor: number, x: number, odd: boolean): number {
  if (factor === 0) return 0;
  if (Math.abs(x) < 710) return factor * (odd ? Math.sinh(x) : Math.cosh(x));
  const magnitude = Math.exp(Math.log(Math.abs(factor)) + Math.abs(x) - Math.LN2);
  return magnitude * Math.sign(factor) * (odd ? Math.sign(x) : 1);
}
def('sin', trig(Math.sin, 'sin', undefined, (a, b) =>
  complex(trigHyperbolic(Math.sin(a), b, false), trigHyperbolic(Math.cos(a), b, true))));
def('cos', trig(Math.cos, 'cos', undefined, (a, b) =>
  complex(trigHyperbolic(Math.cos(a), b, false), trigHyperbolic(-Math.sin(a), b, true))));
def('tan', trig((r) => Math.sin(r) / Math.cos(r), 'tan', cosZero, (a, b) => {
  const sin = Math.sin(a), cos = Math.cos(a);
  if (Math.abs(b) > 20) return complex(4 * sin * cos * Math.exp(-2 * Math.abs(b)), Math.sign(b));
  const sh = Math.sinh(b);
  const scale = Math.max(Math.abs(cos), Math.abs(sh));
  const c = cos / scale, h = sh / scale;
  const d = c * c + h * h;
  return complex((sin * c / d) / scale, (Math.cosh(b) * h / d) / scale);
}));
def('sec', trig((r) => 1 / Math.cos(r), 'sec', cosZero));
def('csc', trig((r) => 1 / Math.sin(r), 'csc', sinZero));
def('cot', trig((r) => Math.cos(r) / Math.sin(r), 'cot', sinZero));

function invTrig(f: (x: number) => number, name: string, range: [string, string], domain?: (x: number) => boolean, needs = 'between −1 and 1'): Builtin {
  return one((x, env) => {
    if (domain && !domain(x)) failLazy(() => `${name}(${x}) is undefined: input must be ${needs}`);
    env.note(`${name} gives angles in ${env.settings.deg ? range[0] : range[1]}`);
    return tidy(env.fromRad(f(x)));
  }, name);
}
const unitDomain = (x: number) => x >= -1 && x <= 1;
const outsideDomain = (x: number) => x <= -1 || x >= 1;
const OUTSIDE_TEXT = '−1 or less, or 1 or more';
def(['asin', 'arcsin'], invTrig(Math.asin, 'asin', ['[−90°, 90°]', '[−π/2, π/2]'], unitDomain));
def(['acos', 'arccos'], invTrig(Math.acos, 'acos', ['[0°, 180°]', '[0, π]'], unitDomain));
def(['atan', 'arctan'], invTrig(Math.atan, 'atan', ['(−90°, 90°)', '(−π/2, π/2)']));
def('acsc', invTrig((x) => Math.asin(1 / x), 'acsc', ['[−90°, 90°], not 0', '[−π/2, π/2], not 0'], outsideDomain, OUTSIDE_TEXT));
def('asec', invTrig((x) => Math.acos(1 / x), 'asec', ['[0°, 180°], not 90°', '[0, π], not π/2'], outsideDomain, OUTSIDE_TEXT));
def('acot', invTrig((x) => (x === 0 ? Math.PI / 2 : Math.atan(1 / x) + (x < 0 ? Math.PI : 0)), 'acot', ['(0°, 180°)', '(0, π)']));
def('atan2', {
  min: 2, max: 2, usage: 'atan2(y, x)', fn: (a, env) => {
    const y = num(a[0], 'y'), x = num(a[1], 'x');
    if (x === 0 && y === 0) fail('atan2(0, 0) is undefined');
    env.angleNote();
    return tidy(env.fromRad(Math.atan2(y, x)));
  },
});
def('sinh', one(Math.sinh, 'sinh'));
def('cosh', one(Math.cosh, 'cosh'));
def('tanh', one(Math.tanh, 'tanh'));
function shortNumber(x: number): string {
  return String(Number(x.toPrecision(6))).replace('-', '−');
}
function angleText(x: number): string {
  const e = exactForm(x);
  return e && e.includes('π') ? e : shortNumber(x);
}
def(['torad', 'rad'], one((x, env) => {
  const r = (x * Math.PI) / 180;
  env.conversionNote(() => `${shortNumber(x)}° = ${angleText(r)} rad`);
  return r;
}, 'torad'));
def(['todeg', 'deg'], one((x, env) => {
  const d = tidy((x * 180) / Math.PI);
  env.conversionNote(() => `${angleText(x)} rad = ${shortNumber(d)}°`);
  return d;
}, 'todeg'));
function radians(x: number, env: Env, formula: (theta: string) => string): number {
  const rad = env.settings.deg ? (x * Math.PI) / 180 : x;
  if (env.showsWorking) {
    env.workingNote(() => {
      const t = angleText(rad);
      return `${env.settings.deg ? `θ = ${shortNumber(x)}° = ${t} rad, so ` : ''}${formula(t)}`;
    });
  } else if (env.settings.deg) env.note('θ converted from degrees to radians');
  return rad;
}
def(['arclen', 'arclength'], { min: 2, max: 2, usage: 'arclen(r, θ) = rθ', fn: (a, env) => {
  const r = num(a[0], 'r');
  return tidy(r * radians(num(a[1], 'θ'), env, (t) => `s = rθ = ${shortNumber(r)} × ${t}`));
} });
def(['sector', 'sectorarea'], { min: 2, max: 2, usage: 'sector(r, θ) = ½r²θ', fn: (a, env) => {
  const r = num(a[0], 'r');
  return tidy(0.5 * r * r * radians(num(a[1], 'θ'), env, (t) => `A = ½r²θ = ½ × ${shortNumber(r)}² × ${t}`));
} });
def('period', {
  min: 1, max: 1, usage: 'period(b) for a·sin(b(x−c))+d', fn: (a, env) => {
    const b = num(a[0], 'b');
    if (b === 0) fail('b = 0 has no period');
    env.note(env.settings.deg ? '360/|b| (degrees). Tangent repeats every 180/|b|' : '2π/|b| (radians). Tangent repeats every π/|b|');
    return tidy((env.settings.deg ? 360 : 2 * Math.PI) / Math.abs(b));
  },
});
def('trigform', {
  min: 4, max: 4, usage: 'trigform(a, b, c, d) for a·sin(b(x − c)) + d', fn: (a, env) => {
    const [A, b, c, d] = a.map((v, k) => num(v, ['a', 'b', 'c', 'd'][k]));
    if (b === 0) fail('b = 0 has no period');
    const full = env.settings.deg ? 360 : 2 * Math.PI;
    return record('a·sin(b(x − c)) + d', [
      { label: 'amplitude |a|', value: Math.abs(A) },
      { label: `period ${env.settings.deg ? '360' : '2π'}/|b|`, value: tidy(full / Math.abs(b)) },
      { label: 'phase shift c', value: c },
      { label: 'midline y = d', value: d },
      { label: 'max', value: tidy(d + Math.abs(A), Math.abs(d) + Math.abs(A)) },
      { label: 'min', value: tidy(d - Math.abs(A), Math.abs(d) + Math.abs(A)) },
    ]);
  },
});
def('tanform', {
  min: 4, max: 4, usage: 'tanform(a, b, c, d) for a·tan(b(x − c)) + d', fn: (a, env) => {
    const [A, b, c, d] = a.map((v, k) => num(v, ['a', 'b', 'c', 'd'][k]));
    if (b === 0) fail('b = 0 has no period');
    const full = env.settings.deg ? 180 : Math.PI;
    const period = tidy(full / Math.abs(b));
    return record('a·tan(b(x − c)) + d', [
      { label: 'vertical stretch |a|', value: Math.abs(A) },
      { label: `period ${env.settings.deg ? '180' : 'π'}/|b|`, value: period },
      { label: 'phase shift c', value: c },
      { label: 'midline y = d', value: d },
      { label: 'asymptote x = c + period/2', value: tidy(c + full / (2 * Math.abs(b)), Math.abs(c) + full) },
      { label: 'asymptotes repeat every', value: period },
    ]);
  },
});
def('unitcircle', {
  min: 1, max: 1, usage: 'unitcircle(θ)', fn: (a, env) => {
    const t = num(a[0], 'θ');
    const r = env.toRad(t);
    const c = snapTrig(Math.cos(r)), s = snapTrig(Math.sin(r));
    const table = record(`Unit circle at ${angleText(t)}${env.settings.deg ? '°' : ' rad'}`, [
      { label: 'point (cos θ, sin θ)', value: point([c, s]) },
      { label: 'cos θ', value: c },
      { label: 'sin θ', value: s },
      { label: 'tan θ', value: c === 0 ? NaN : snapTrig(s / c) },
      { label: 'sin²θ + cos²θ', value: tidy(s * s + c * c) },
    ]);
    return env.showsWorking ? { ...table, alongside: true, figure: { kind: 'unit-circle' as const, cos: c, sin: s, angle: r } } : table;
  },
});

registerMore(def);
registerHvac(def);
registerCompat(def, B);

export const BUILTINS = B;

export const readsAsValue = (name: string): boolean => B[name]?.min === 0;

export const BUILTIN_NAMES = Object.keys(B);
