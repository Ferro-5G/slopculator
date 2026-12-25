// The caches that keep a keystroke cheap must never change an answer.
import { describe, it, expect, vi } from 'vitest';
import { evaluateDocument, sameGraphItem, type RowInput, type GraphItem } from '../src/engine/document';
import { leastSquares } from '../src/engine/fit';
import { tidy } from '../src/engine/values';
import { Lru } from '../src/engine/memo';
import type { Settings } from '../src/engine/evaluator';

const DEG: Settings = { deg: true, complex: false, sample: false };

const rows = (lines: string[]): RowInput[] => lines.map((text, i) => ({ id: String(i), kind: 'expr', text }));
const fOf = (g: GraphItem) => (g as { f: unknown }).f;

describe('graph functions are reused while nothing they depend on changes', () => {
  const sheet = ['a = 2', 'f(x) = x^2 + a', 'y = a sin(x)', 'x^2 + y^2 = 25', 'y > f(x)', 'f(x) - 1', '3 + 4'];

  it('keeps the same function objects when another line changes', () => {
    const first = evaluateDocument(rows(sheet), DEG);
    const second = evaluateDocument(rows([...sheet.slice(0, -1), '3 + 5']), DEG);
    for (const k of [1, 2, 3, 4, 5]) {
      expect(first[k].graph.length).toBe(1);
      expect(fOf(second[k].graph[0])).toBe(fOf(first[k].graph[0]));
    }
  });

  it('builds new ones when a definition they reach changes', () => {
    const first = evaluateDocument(rows(sheet), DEG);
    const second = evaluateDocument(rows(['a = 3', ...sheet.slice(1)]), DEG);
    for (const k of [1, 2, 4, 5]) expect(fOf(second[k].graph[0])).not.toBe(fOf(first[k].graph[0]));
    // The circle doesn't use a.
    expect(fOf(second[3].graph[0])).toBe(fOf(first[3].graph[0]));
    expect((second[2].graph[0] as { f: (x: number) => number }).f(90)).toBe(3);
  });

  it('follows functions defined later in the sheet and letter splitting', () => {
    const a = evaluateDocument(rows(['y = g(x)', 'g(x) = 2x']), DEG);
    const b = evaluateDocument(rows(['y = g(x)', 'g(x) = 3x']), DEG);
    expect((b[0].graph[0] as { f: (x: number) => number }).f(1)).toBe(3);
    expect(fOf(b[0].graph[0])).not.toBe(fOf(a[0].graph[0]));
    const c = evaluateDocument(rows(['y = kx', 'k = 2']), DEG);
    const d = evaluateDocument(rows(['y = kx', 'k = 5']), DEG);
    expect((d[0].graph[0] as { f: (x: number) => number }).f(1)).toBe(5);
    expect(fOf(d[0].graph[0])).not.toBe(fOf(c[0].graph[0]));
  });

  it('compares items by function or by data', () => {
    const f = (x: number) => x;
    expect(sameGraphItem({ type: 'fx', f }, { type: 'fx', f })).toBe(true);
    expect(sameGraphItem({ type: 'fx', f }, { type: 'fx', f, ineq: '<' })).toBe(false);
    expect(sameGraphItem({ type: 'fx', f }, { type: 'fx', f: (x: number) => x })).toBe(false);
    expect(sameGraphItem({ type: 'points', pts: [[1, 2]] }, { type: 'points', pts: [[1, 2]] })).toBe(true);
    expect(sameGraphItem({ type: 'points', pts: [[1, 2]] }, { type: 'points', pts: [[1, 3]] })).toBe(false);
    expect(sameGraphItem({ type: 'normal', mu: 0, sigma: 1, shade: [0, 1] }, { type: 'normal', mu: 0, sigma: 1, shade: [0, 2] })).toBe(false);
  });

  it('keeps spatial surfaces and curves stable across unrelated edits and invalidates on dependency changes', () => {
    const base = ['a = 2', 'k = 1', 'z = a * x + y^2', 'r(t) = (cos(t), sin(t), a * t)'];
    const first = evaluateDocument(rows(base), DEG);
    const unrelated = evaluateDocument(rows(['a = 2', 'k = 9', 'z = a * x + y^2', 'r(t) = (cos(t), sin(t), a * t)']), DEG);
    expect(unrelated[2].spatial).toBe(first[2].spatial);
    expect(unrelated[3].spatial).toBe(first[3].spatial);
    const changed = evaluateDocument(rows(['a = 5', 'k = 9', 'z = a * x + y^2', 'r(t) = (cos(t), sin(t), a * t)']), DEG);
    expect(changed[2].spatial).not.toBe(first[2].spatial);
    expect(changed[3].spatial).not.toBe(first[3].spatial);
    if (changed[2].spatial?.type === 'surface') expect(changed[2].spatial.f(2, 3)).toBe(19);
    if (changed[3].spatial?.type === 'curve') expect(changed[3].spatial.f(0)?.[2]).toBe(0);
  });
});

describe('graph sampling', () => {
  it('turns errors into gaps without losing values computed on the way', () => {
    const [ln] = evaluateDocument(rows(['y = ln(x)']), DEG);
    const f = (ln.graph[0] as { f: (x: number) => number }).f;
    expect(f(-1)).toBeNaN();
    expect(f(Math.E)).toBe(1);
    // A is first computed inside the graph. 200! overflows a double, and exact math still has to rescue it there.
    const r = evaluateDocument(rows(['200!/199!', 'y = A x']), { ...DEG, lineNames: true });
    expect((r[1].graph[0] as { f: (x: number) => number }).f(1)).toBe(200);
  });
});

describe('tidy', () => {
  // The original: try 1 to 13 significant digits and take the first within a few ulps.
  function reference(x: number, snap: boolean): number {
    if (!Number.isFinite(x) || x === 0) return x;
    if (snap && Math.abs(x) < 1e-14) return 0;
    const tol = Math.abs(x) * Number.EPSILON * 4;
    for (let p = 1; p <= 13; p++) {
      const r = Number(x.toPrecision(p));
      if (Math.abs(r - x) <= tol) return r;
    }
    return x;
  }

  it('matches the digit-by-digit search', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
    const f64 = new Float64Array(1), u64 = new BigUint64Array(f64.buffer);
    const nudge = (x: number, k: number) => {
      f64[0] = x;
      u64[0] = BigInt.asUintN(64, u64[0] + BigInt(k));
      return f64[0];
    };
    const xs = [0.1 + 0.2, 1 / 3, 2 ** 53, 1e13, 1e13 + 1, 123456789012.5, -0.30000000000000004, 1e-14, 5e-15, Infinity, NaN, -0];
    for (let i = 0; i < 40; i++) {
      const digits = 1 + Math.floor(rnd() * 15);
      const x = Number(`${Math.floor(rnd() * 10 ** digits)}e${Math.floor(rnd() * 40) - 20}`);
      for (let k = -3; k <= 3; k++) xs.push(nudge(x, k), -nudge(x, k));
      xs.push(rnd() * 10 ** (Math.floor(rnd() * 30) - 15), nudge(2 ** (Math.floor(rnd() * 100) - 50), Math.floor(rnd() * 7) - 3));
    }
    expect(xs.filter((x) => !Object.is(tidy(x), reference(x, false)))).toEqual([]);
    // With inputs of size 1 or more, it still snaps exactly what the fixed 1e-14 did.
    expect(xs.filter((x) => !Object.is(tidy(x, 1), reference(x, true)))).toEqual([]);
    expect(xs.filter((x) => !Object.is(tidy(x, 1e6), reference(x, true)))).toEqual([]);
  });
});

describe('Lru', () => {
  it('keeps entries in use and forgets the rest', () => {
    const c = new Lru<number, number>(4);
    c.set(1, 1);
    for (let k = 2; k < 40; k++) {
      c.set(k, k);
      expect(c.get(1)).toBe(1);
    }
    expect(c.get(2)).toBeUndefined();
    expect(c.get(39)).toBe(39);
  });

  it('evicts the least recently used entry on overflow', () => {
    const c = new Lru<number, number>(3);
    c.set(1, 10);
    c.set(2, 20);
    c.set(3, 30);
    expect(c.get(1)).toBe(10); // refreshes 1; 2 is now LRU
    c.set(4, 40);
    expect(c.get(2)).toBeUndefined();
    expect(c.get(1)).toBe(10);
    expect(c.get(3)).toBe(30);
    expect(c.get(4)).toBe(40);
  });
});

describe('long ans chains stay linear and accurate', () => {
  it('evaluates a 500-row ans chain without hitting TOO_BIG at row 401', () => {
    const lines = Array.from({ length: 500 }, (_, i) => (i === 0 ? '1' : 'ans + 1'));
    const res = evaluateDocument(rows(lines), DEG);
    expect(res[401].error).toBeUndefined();
    expect(res[401].value).toBe(402);
    expect(res[499].error).toBeUndefined();
    expect(res[499].value).toBe(500);
  });

  it('evaluates a 25-row ans + ans chain without exponential blowup', () => {
    const lines = Array.from({ length: 25 }, (_, i) => (i === 0 ? '1' : 'ans + ans'));
    const res = evaluateDocument(rows(lines), DEG);
    expect(res[24].error).toBeUndefined();
    expect(res[24].value).toBe(2 ** 24);
  });
});

describe('regression memoization and budget enforcement', () => {
  it('reuses a nonlinear fit across unrelated edits and invalidates when data, model, or settings change', () => {
    const base = ['x1 = [0, 1, 2, 3, 4]', 'y1 = [2.5, 3.25, 4.22, 5.49, 7.14]', 'y1 ~ a b^x1'];
    const first = evaluateDocument(rows([...base, 'k = 1']), DEG);
    const second = evaluateDocument(rows([...base, 'k = 2']), DEG);
    // Same cached value object and graph curve across unrelated slider edit.
    expect(second[2].value).toBe(first[2].value);
    expect(fOf(second[2].graph[0])).toBe(fOf(first[2].graph[0]));
    // Changing data invalidates the cache.
    const changedData = evaluateDocument(rows(['x1 = [0, 1, 2, 3, 4]', 'y1 = [3, 6, 12, 24, 48]', 'y1 ~ a b^x1', 'k = 2']), DEG);
    expect(changedData[2].value).not.toBe(first[2].value);
    // Changing deg/rad invalidates a trig fit.
    const trig = ['x1 = [0, 1, 2, 3, 4]', 'y1 = [0, 0.84, 0.91, 0.14, -0.76]', 'y1 ~ a sin(b x1 + c) + d'];
    const radFit = evaluateDocument(rows(trig), { ...DEG, deg: false });
    const degFit = evaluateDocument(rows(trig), { ...DEG, deg: true });
    expect(degFit[2].value).not.toBe(radFit[2].value);
  });

  it('bypasses regression and graph caches when random-dependent data shifts from an earlier random row', () => {
    const tail = ['x1 = {1, 2, 3, 4, 5}', 'y1 = {2, 4, 6, 8, 10} + random(5)', 'y1 ~ m x1 + b'];
    const first = evaluateDocument(rows(['r = random(5)', ...tail]), DEG);
    const shifted = evaluateDocument(rows(['r = random(6)', ...tail]), DEG);
    expect(shifted[3].value).not.toEqual(first[3].value);
    expect(fOf(shifted[3].graph[0])).not.toBe(fOf(first[3].graph[0]));
    // Unrelated edits below an unchanged random sheet keep the exact same draw sequence and fit result.
    const unchanged = evaluateDocument(rows(['r = random(5)', ...tail, 'k = 1']), DEG);
    expect(unchanged[3].value).toEqual(first[3].value);
  });

  it('keeps nonzero fitted parameters when zeroing a parameter produces nonfinite piecewise residuals', () => {
    const res = evaluateDocument(rows(['x1 = [1, 2, 3, 4]', 'y1 = [2, 4, 6, 8]', 'y1 ~ {a > 0: a * x1}']), DEG);
    expect(res[2].error).toBeUndefined();
    const record = res[2].value as { rows: { label: string; value: number }[] };
    expect(record.rows.find((r) => r.label === 'a')?.value).toBeCloseTo(2, 9);
  });

  it('probes configured multi-starts when residuals are undefined at 0 and 1, and escapes high-R² local minima', () => {
    // Undefined at 0 and 1 (positive), valid at negative starts (e.g. -1) in STARTS.
    const negFit = leastSquares((th) => (th[0] >= 0 ? null : [1, 2, 3].map((x) => -2 * x - th[0] * x)), 1);
    expect(negFit.params[0]).toBeCloseTo(-2, 9);
    expect(negFit.rss).toBeLessThan(1e-18);

    // Local minimum at a = 1.05 has rss/sst < 1e-3, while global exact fit is at a = -1.
    const xs = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const ys = xs.map((x) => 10 * x);
    const mean = ys.reduce((s, y) => s + y, 0) / ys.length;
    const sst = ys.reduce((s, y) => s + (y - mean) ** 2, 0);
    const fill = (th: ArrayLike<number>, out: Float64Array): boolean => {
      const a = th[0];
      const h = ((a - 1.05) * (a - 1.05) + 0.01) * (1 - Math.exp(-10 * (a + 1) * (a + 1)));
      for (let i = 0; i < xs.length; i++) out[i] = ys[i] * h;
      return true;
    };
    const escaped = leastSquares(() => null, 1, [], { n: xs.length, fill, sst });
    expect(escaped.params[0]).toBeCloseTo(-1, 9);
    expect(escaped.rss).toBeLessThan(1e-20);
  });

  it('enforces the line budget inside large nonlinear regressions', () => {
    const xs = Array.from({ length: 400 }, (_, i) => (i * 0.025).toFixed(4));
    const ys = xs.map((x) => (3 * Math.sin(1.2 * Number(x) + 0.5) + 1).toFixed(4));
    let calls = 0;
    const now = vi.spyOn(Date, 'now').mockImplementation(() => (++calls <= 3 ? 0 : 10_000));
    try {
      const sheet: RowInput[] = [
        { id: 't', kind: 'table', columns: [{ header: 'x1', cells: xs }, { header: 'y1', cells: ys }] },
        { id: 'f', kind: 'expr', text: 'y1 ~ a sin(b x1 + c) + d' },
      ];
      const res = evaluateDocument(sheet, { ...DEG, deg: false });
      expect(res[1].error).toMatch(/takes more than \d seconds/);
    } finally {
      now.mockRestore();
    }
  });
});
