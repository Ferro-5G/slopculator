import { describe, expect, it } from 'vitest';
import { cleanSettings, evaluateDocument } from '../src/engine/document';
import { compile, Env, NO_ROW } from '../src/engine/evaluator';
import { parse } from '../src/engine/parser';
import { BUILTINS, listSummary } from '../src/engine/builtins';
import { arith, list, vector, type Value } from '../src/engine/values';
import {
  binomPdf, binomQuantile, binomRange, chi2Between, invT, normCdf, poissonCdf, polyRoots, tBetween,
} from '../src/engine/numeric';

const RAD = cleanSettings({ deg: false, complex: false, sample: false, lineNames: false });
const DEG = cleanSettings({ deg: true, complex: false, sample: false, lineNames: false });
const CX = cleanSettings({ deg: false, complex: true, sample: false, lineNames: false });

function makeEnv(settings = RAD) {
  return new Env(settings, { reachRow: () => {}, improve: () => undefined });
}

function mulberry32(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function polyMaxResidual(coeffs: number[], roots: [number, number][]): number {
  let maxRel = 0;
  for (const [re, im] of roots) {
    let pr = coeffs[0], pi = 0;
    const r = Math.hypot(re, im);
    let scale = Math.abs(coeffs[0]);
    for (let i = 1; i < coeffs.length; i++) {
      const nr = pr * re - pi * im + coeffs[i];
      const ni = pr * im + pi * re;
      pr = nr;
      pi = ni;
      scale = scale * r + Math.abs(coeffs[i]);
    }
    const rel = Math.hypot(pr, pi) / (scale || 1);
    if (rel > maxRel) maxRel = rel;
  }
  return maxRel;
}

describe('polyRoots & eigen accuracy and convergence', () => {
  it('converges accurately on degree 3, 50, 100, 200 and x^400 - 1', () => {
    for (const [deg, seed, tol] of [[3, 101, 1e-14], [50, 102, 1e-13], [100, 103, 1e-13], [200, 104, 1e-12]] as const) {
      const rng = mulberry32(seed);
      const c = [1];
      for (let i = 1; i <= deg; i++) c.push((rng() - 0.5) * 4);
      const roots = polyRoots(c);
      expect(roots).toHaveLength(deg);
      expect(polyMaxResidual(c, roots)).toBeLessThanOrEqual(tol);
    }
    const p400 = new Array<number>(401).fill(0);
    p400[0] = 1;
    p400[400] = -1;
    const roots400 = polyRoots(p400);
    expect(roots400).toHaveLength(400);
    expect(polyMaxResidual(p400, roots400)).toBeLessThanOrEqual(1e-12);
    for (const [re, im] of roots400) {
      expect(Math.hypot(re, im)).toBeCloseTo(1, 12);
    }
  });

  it('preserves multiple roots, tiny roots, and 3x3 eigenvalues', () => {
    // (x - 1)^3 * (x - 2) = x^4 - 5x^3 + 9x^2 - 7x + 2: multiple root beside a simple root
    const mixed = polyRoots([1, -5, 9, -7, 2]).map(([re, im]) => ({ re, im })).sort((a, b) => a.re - b.re);
    expect(mixed).toHaveLength(4);
    for (let i = 0; i < 3; i++) {
      expect(Math.abs(mixed[i].re - 1)).toBeLessThan(1e-12);
      expect(mixed[i].im).toBe(0);
    }
    expect(Math.abs(mixed[3].re - 2)).toBeLessThan(1e-12);
    expect(mixed[3].im).toBe(0);

    // (x - 1)^2 * (x^200 - 1): degree 202 (> 170!) with a 3-fold root at 1 and 199 dense unit-circle simple roots
    const p202 = new Array<number>(203).fill(0);
    p202[0] = 1; p202[1] = -2; p202[2] = 1;
    p202[200] = -1; p202[201] = 2; p202[202] = -1;
    const roots202 = polyRoots(p202);
    expect(roots202).toHaveLength(202);
    expect(polyMaxResidual(p202, roots202)).toBeLessThanOrEqual(1e-12);
    let ones = 0;
    for (const [re, im] of roots202) {
      expect(Number.isFinite(re) && Number.isFinite(im)).toBe(true);
      expect(Math.hypot(re, im)).toBeCloseTo(1, 11);
      if (Math.hypot(re - 1, im) < 1e-10) ones++;
    }
    expect(ones).toBe(3);

    // (x - 2)^4 = x^4 - 8x^3 + 24x^2 - 32x + 16
    const mult = polyRoots([1, -8, 24, -32, 16]);
    expect(mult).toHaveLength(4);
    for (const [re, im] of mult) {
      expect(Math.abs(re - 2)).toBeLessThan(1e-12);
      expect(im).toBe(0);
    }
    // Tiny roots x^2 - 1e-36
    const tiny = polyRoots([1, 0, -1e-36]).map(([re]) => re).sort((a, b) => a - b);
    expect(tiny[0]).toBeCloseTo(-1e-18, 30);
    expect(tiny[1]).toBeCloseTo(1e-18, 30);

    // Symmetric 3x3 matrix eigenvalues satisfy trace and determinant
    const env = makeEnv(RAD);
    const mat = { t: 'matrix' as const, m: [[4, 1, 2], [1, 3, -1], [2, -1, 5]] };
    const eig = BUILTINS.eigen.fn!([mat], env);
    expect(typeof eig === 'object' && eig.t === 'list').toBe(true);
    const vals = (eig as { items: number[] }).items;
    expect(vals).toHaveLength(3);
    expect(vals[0] + vals[1] + vals[2]).toBeCloseTo(12, 12);
    expect(vals[0] * vals[1] * vals[2]).toBeCloseTo(35, 12);
  });
});

describe('large-df distributions accuracy', () => {
  it('tcdf Hill 395 is continuous across boundaries and matches normal limit', () => {
    // Continuous across nu = 100 cutoff
    for (const t of [0.5, 1.96, 2.5, 3.0]) {
      const below = tBetween(-Infinity, t, 99.9999);
      const above = tBetween(-Infinity, t, 100);
      expect(Math.abs(above - below)).toBeLessThan(1e-7);
    }
    // Continuous across t^2 = 0.1 * nu cutoff at nu = 100 (t = sqrt(10) ~ 3.16227766)
    const cut = Math.sqrt(10);
    const left = tBetween(cut - 1e-9, Infinity, 100);
    const right = tBetween(cut + 1e-9, Infinity, 100);
    expect(Math.abs(left - right) / left).toBeLessThan(1e-7);
    // Large df approaches standard normal
    for (const t of [-3, -1.96, 0, 1.96, 3]) {
      expect(Math.abs(tBetween(-Infinity, t, 50000) - normCdf(t))).toBeLessThan(1e-4);
    }
    // Exact symmetry
    for (const nu of [100, 19998, 50000]) {
      for (const t of [0.25, 1.5, 3.5, 8]) {
        const lower = tBetween(-Infinity, -t, nu);
        const upper = tBetween(t, Infinity, nu);
        expect(Math.abs(lower - upper)).toBeLessThan(1e-15);
      }
    }
  });

  it('invT round-trips tcdf across small, medium, and huge df', () => {
    expect(invT(0, 10)).toBe(-Infinity);
    expect(invT(1, 10)).toBe(Infinity);
    expect(invT(0.5, 10)).toBe(0);
    for (const nu of [1, 2, 3, 5, 10, 100, 50000]) {
      for (const p of [1e-6, 1e-4, 0.01, 0.05, 0.25, 0.75, 0.95, 0.99, 1 - 1e-4, 1 - 1e-6]) {
        const t = invT(p, nu);
        expect(Number.isFinite(t)).toBe(true);
        const got = p < 0.5 ? tBetween(-Infinity, t, nu) : tBetween(t, Infinity, nu);
        const target = p < 0.5 ? p : 1 - p;
        expect(Math.abs(got - target) / target).toBeLessThan(1e-12);
      }
    }
  });

  it('chi2cdf and poissonCdf Temme asymptotic are accurate and continuous at a = 1000 and huge df', () => {
    // Continuity across a = 1000 (chi2 df = 2000)
    const below = chi2Between(0, 2050, 1999.999999);
    const above = chi2Between(0, 2050, 2000);
    expect(Math.abs(above - below)).toBeLessThan(1e-8);

    // P + Q = 1 and monotonicity for df = 200,000
    let prev = 0;
    for (const x of [196000, 198000, 199500, 200000, 200500, 202000, 204000]) {
      const p = chi2Between(0, x, 200000);
      const q = chi2Between(x, Infinity, 200000);
      expect(p + q).toBeCloseTo(1, 14);
      expect(p).toBeGreaterThan(prev);
      prev = p;
    }
    // Known Ramanujan half-point for Poisson(lambda = 1e5)
    const lam = 1e5;
    const expected = 0.5 + 2 / (3 * Math.sqrt(2 * Math.PI * lam));
    expect(Math.abs(poissonCdf(lam, lam) - expected)).toBeLessThan(1e-7);
  });

  it('binomQuantile satisfies exact discrete quantile inequalities for small, skewed, and huge n', () => {
    for (const [n, p] of [[20, 0.3], [200, 0.01], [500, 0.95], [10000, 0.5]] as const) {
      for (const q of [1e-4, 0.05, 0.25, 0.5, 0.75, 0.95, 1 - 1e-4]) {
        const k = binomQuantile(n, p, q);
        expect(Number.isInteger(k) && k >= 0 && k <= n).toBe(true);
        const cdfK = binomRange(n, p, 0, k);
        expect(cdfK).toBeGreaterThanOrEqual(q - 1e-11);
        if (k > 0) {
          const cdfPrev = binomRange(n, p, 0, k - 1);
          expect(cdfPrev).toBeLessThan(q + 1e-11);
        }
      }
    }
    // Huge n = 1e9, p = 0.5: median is 5e8, symmetry k(1-q) + k(q) ≈ n
    expect(binomQuantile(1e9, 0.5, 0.5)).toBe(5e8);
    const kLo = binomQuantile(1e9, 0.5, 0.025);
    const kHi = binomQuantile(1e9, 0.5, 0.975);
    const expectedZ = 1.95996398454 * Math.sqrt(1e9 * 0.25);
    expect(Math.abs(kHi - (5e8 + expectedZ))).toBeLessThan(5);
    expect(Math.abs((kLo + kHi) - 1e9)).toBeLessThanOrEqual(1);
  });
});

describe('randBin BTPE and BINV distribution moments & goodness-of-fit', () => {
  it('matches theoretical mean and variance across BINV, symmetric BTPE, flipped BTPE, and large n', () => {
    const cases: [number, number, number][] = [
      [20, 0.2, 20000],     // np = 4 < 10 (BINV)
      [100, 0.5, 20000],    // np = 50 (BTPE)
      [500, 0.92, 10000],   // p > 0.5 flipped BTPE, n(1-p) = 40
      [10000, 1e-4, 1000],  // extreme small p, np = 1 (BINV)
      [100000, 0.5, 100],   // huge n (BTPE), stays within 1e7 draw-flip guard
    ];
    for (const [n, p, count] of cases) {
      const env = makeEnv(RAD);
      const res = BUILTINS.randBin.fn!([n, p, count], env) as { t: 'list'; items: number[] };
      expect(res.t).toBe('list');
      expect(res.items).toHaveLength(count);
      let sum = 0, sumSq = 0, valid = true;
      for (const k of res.items) {
        if (!Number.isInteger(k) || k < 0 || k > n) valid = false;
        sum += k;
      }
      expect(valid).toBe(true);
      const mean = sum / count;
      const expectedMean = n * p;
      const expectedVar = n * p * (1 - p);
      for (const k of res.items) sumSq += (k - mean) ** 2;
      const variance = sumSq / (count - 1);
      const seMean = Math.sqrt(expectedVar / count);
      expect(Math.abs(mean - expectedMean)).toBeLessThan(5 * seMean);
      // Sample variance relative tolerance (5 * sqrt(2 / count))
      expect(Math.abs(variance - expectedVar) / expectedVar).toBeLessThan(Math.max(0.15, 6 * Math.sqrt(2 / count)));
    }
  });

  it('passes Pearson chi-squared goodness-of-fit for both BINV and BTPE regimes', () => {
    for (const [n, p] of [[20, 0.25], [40, 0.35], [40, 0.72]] as const) {
      const count = 20000;
      const env = makeEnv(RAD);
      const res = BUILTINS.randBin.fn!([n, p, count], env) as { items: number[] };
      const obs = new Int32Array(n + 1);
      for (const k of res.items) obs[k]++;
      // Pool tails so every bin has expected count >= 10
      let chi2 = 0, bins = 0;
      let oAcc = 0, eAcc = 0;
      for (let k = 0; k <= n; k++) {
        oAcc += obs[k];
        eAcc += count * binomPdf(n, p, k);
        if (eAcc >= 10) {
          chi2 += ((oAcc - eAcc) ** 2) / eAcc;
          bins++;
          oAcc = 0;
          eAcc = 0;
        }
      }
      if (eAcc > 0 && bins > 0) {
        chi2 += ((oAcc - eAcc) ** 2) / Math.max(1, eAcc);
      }
      const df = Math.max(1, bins - 1);
      // Upper 1e-4 critical bound: df + 5 * sqrt(2 * df)
      expect(chi2).toBeLessThan(df + 5 * Math.sqrt(2 * df));
    }
  });
});

describe('Quickselect stats, quadreg, flat list broadcasting, and cross', () => {
  it('median, percentile, quantile, quartile, fivenum, quartiles, and listSummary match sorted reference exactly', () => {
    const env = makeEnv(RAD);
    const rng = mulberry32(4242);
    const datasets: number[][] = [
      [7],
      [2, 1],
      [5, 5, 5, 5, 5, 5, 5],
      Array.from({ length: 100 }, (_, i) => i),
      Array.from({ length: 101 }, (_, i) => 100 - i),
      Array.from({ length: 500 }, () => Math.floor(rng() * 5)),
      Array.from({ length: 1000 }, () => rng() * 1e6 - 5e5),
      Array.from({ length: 1001 }, () => rng() * 1e6 - 5e5),
    ];
    const refMedian = (s: number[]) => (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2);
    for (const xs of datasets) {
      const sorted = xs.slice().sort((a, b) => a - b);
      const L = list(xs);
      expect(BUILTINS.median.fn!([L], env)).toBe(refMedian(sorted));
      for (const p of [0, 10, 25, 37.5, 50, 75, 99, 100]) {
        const rank = (p / 100) * (sorted.length - 1);
        const lo = Math.floor(rank), hi = Math.min(lo + 1, sorted.length - 1);
        const want = sorted[lo] + (rank - lo) * (sorted[hi] - sorted[lo]);
        expect(BUILTINS.percentile.fn!([L, p], env)).toBeCloseTo(want, 12);
        expect(BUILTINS.quantile.fn!([L, p / 100], env)).toBeCloseTo(want, 12);
      }
      const lower = sorted.slice(0, Math.floor(sorted.length / 2));
      const upper = sorted.slice(Math.ceil(sorted.length / 2));
      const refQ1 = lower.length ? refMedian(lower) : sorted[0];
      const refQ3 = upper.length ? refMedian(upper) : sorted[sorted.length - 1];
      const summary = listSummary(xs);
      expect(summary.min).toBe(sorted[0]);
      expect(summary.max).toBe(sorted[sorted.length - 1]);
      expect(summary.median).toBe(refMedian(sorted));
      expect(summary.q1).toBe(refQ1);
      expect(summary.q3).toBe(refQ3);
      expect(BUILTINS.quartile.fn!([L, 1], env)).toBe(refQ1);
      expect(BUILTINS.quartile.fn!([L, 3], env)).toBe(refQ3);
    }
  });

  it('quadreg recovers exact and large noisy quadratics accurately', () => {
    const env = makeEnv(RAD);
    const xsShift = [2020, 2021, 2022, 2023, 2024, 2025];
    const ysShift = xsShift.map((x) => 3 * (x - 2020) ** 2 - 2 * (x - 2020) + 5);
    const rec = BUILTINS.quadreg.fn!([list(xsShift), list(ysShift)], env) as { rows: { label: string; value: number }[] };
    const map = Object.fromEntries(rec.rows.map((r) => [r.label, r.value]));
    expect(map.a).toBeCloseTo(3, 10);
    expect(map.b).toBeCloseTo(-12122, 6);
    expect(map['R²']).toBeCloseTo(1, 12);

    const rng = mulberry32(777);
    const xs = Array.from({ length: 2000 }, () => rng() * 20 - 10);
    const ys = xs.map((x) => -1.5 * x * x + 4.25 * x - 7.5 + (rng() - 0.5) * 1e-4);
    const rec2 = BUILTINS.quadreg.fn!([list(xs), list(ys)], env) as { rows: { label: string; value: number }[] };
    const m2 = Object.fromEntries(rec2.rows.map((r) => [r.label, r.value]));
    expect(m2.a).toBeCloseTo(-1.5, 6);
    expect(m2.b).toBeCloseTo(4.25, 5);
    expect(m2.c).toBeCloseTo(-7.5, 5);
  });

  it('flat list broadcasting and cross match generic semantics including errors and nested lists', () => {
    const L = list([1, 2, 3, 4]);
    const M = list([10, 20, 30, 40]);
    expect(arith('+', arith('*', L, 2), M)).toEqual(list([12, 24, 36, 48]));
    expect(arith('-', 10, L)).toEqual(list([9, 8, 7, 6]));
    expect(arith('^', L, 2)).toEqual(list([1, 4, 9, 16]));
    expect(() => arith('/', L, 0)).toThrow(/Division by zero/);
    expect(() => arith('/', 1, list([1, 0, 2]))).toThrow(/Division by zero/);
    // Mixed nested list falls back gracefully
    const nested = list([list([1, 2]), 3]);
    expect(arith('*', nested, 2)).toEqual(list([list([2, 4]), 6]));

    // Cross product standard and overflow-safe
    const env = makeEnv(RAD);
    expect(BUILTINS.cross.fn!([vector([1, 2, 3]), vector([4, 5, 6])], env)).toEqual(vector([-3, 6, -3]));
    expect(BUILTINS.cross.fn!([vector([1e200, 1e200, 1e200]), vector([1e200, 1e200, 1e200])], env)).toEqual(vector([0, 0, 0]));
  });
});

describe('evaluator numeric fast-path edge cases', () => {
  const graphFn = (lines: string[], settings = RAD) => {
    const res = evaluateDocument(lines.map((text, i) => ({ id: String(i), kind: 'expr', text })), settings);
    return res.at(-1)!.graph[0] as { f: (x: number, y?: number) => number };
  };

  it('returns NaN on domain errors and zero division in real mode', () => {
    const fInv = graphFn(['y = 1 / x']).f;
    expect(Number.isNaN(fInv(0))).toBe(true);
    expect(fInv(2)).toBe(0.5);

    const fSqrt = graphFn(['y = abs(x) + sqrt(x)']).f;
    expect(Number.isNaN(fSqrt(-4))).toBe(true);
    expect(fSqrt(4)).toBe(6);

    const fLn = graphFn(['y = ln(x)']).f;
    expect(Number.isNaN(fLn(0))).toBe(true);
    expect(Number.isNaN(fLn(-2))).toBe(true);
    expect(fLn(Math.E)).toBeCloseTo(1, 14);

    // sqrt(x)^0 at x = -1 must propagate NaN domain error, not evaluate to 1
    const fZeroPow = graphFn(['y = sqrt(x)^0']).f;
    expect(Number.isNaN(fZeroPow(-1))).toBe(true);
    expect(fZeroPow(4)).toBe(1);
  });

  it('bypasses scalar fast path in complex mode so intermediate complex values stay exact', () => {
    const f = graphFn(['y = sqrt(x)^2'], CX).f;
    expect(f(-4)).toBeCloseTo(-4, 12);
    expect(f(4)).toBeCloseTo(4, 12);
  });

  it('matches generic evaluation for nested user functions and Deg/Rad trig', () => {
    for (const settings of [RAD, DEG]) {
      const f = graphFn(['g(x) = x^2 + 1', 'y = g(g(x)) + sin(x)'], settings).f;
      const env = makeEnv(settings);
      env.defineFunc({ name: 'g', params: ['x'], body: parse('x^2 + 1') });
      const generic = compile(parse('g(g(x)) + sin(x)'), env, ['x'], NO_ROW);
      for (const x of [-3, -1.5, 0, 1.5, 30, 90]) {
        expect(f(x)).toBeCloseTo(generic([x]) as number, 14);
      }
    }
  });

  it('preserves exact errors and list fallback in fast sum/prod loops', () => {
    const runDoc = (lines: string[], settings = RAD) =>
      evaluateDocument(lines.map((text, i) => ({ id: String(i), kind: 'expr', text })), settings);

    expect(runDoc(['f(k) = k^2 + 1', 'sum(f(k), k, 1, 100)'])[1].value).toBe(338450);
    expect(runDoc(['prod(k, k, 1, 6)'])[0].value).toBe(720);
    expect(runDoc(['sum(k, k, 5, 1)'])[0].value).toBe(0);
    expect(runDoc(['prod(k, k, 5, 1)'])[0].value).toBe(1);

    // Domain error inside sum must throw exact CalcError (not return NaN)
    expect(runDoc(['sum(1 / (k - 3), k, 1, 5)'])[0].error).toMatch(/Division by zero/);
    expect(runDoc(['sum(sqrt(k - 2), k, 1, 4)'])[0].error).toMatch(/isn't real/);

    // List variable inside sum falls back to generic list addition
    const listSum = runDoc(['L = {1, 2}', 'sum(L + k, k, 1, 3)'])[1].value as Value;
    expect(listSum).toEqual(list([9, 12]));
  });
});
