export type MarkKind = 'zero' | 'max' | 'min' | 'y-int' | 'intersection';
export interface Mark { x: number; y: number; kind: MarkKind; rowId?: string }
export interface MarkCurve { f: (x: number) => number; rowId?: string }

export function findMarks(curves: MarkCurve[], xs: number[], yr: number, yInt: boolean): Mark[] {
  return markFinder(xs, yr, yInt)(curves);
}

/** Cache samples, extrema and intersections while the graph's sampling grid is unchanged. */
export function markFinder(xs: number[], yr: number, yInt: boolean): (curves: MarkCurve[]) => Mark[] {
  if (xs.length < 3) return () => [];
  type CurveFn = MarkCurve['f'];
  const sampled = new WeakMap<CurveFn, { y: number[]; marks: Mark[]; pairs: WeakMap<CurveFn, Mark[]> }>();
  const bisect = (g: (x: number) => number, a: number, b: number): number => {
    let ga = g(a);
    for (let k = 0; k < 60; k++) {
      const m = (a + b) / 2, gm = g(m);
      if (gm === 0) return m;
      if (Math.sign(gm) === Math.sign(ga)) { a = m; ga = gm; } else b = m;
    }
    return (a + b) / 2;
  };
  const roots = (g: (x: number) => number, scale: (x: number) => number, gs: number[]): number[] => {
    const rs: number[] = [];
    let prev = gs[0];
    for (let k = 1; k < xs.length; k++) {
      const cur = gs[k];
      if (Number.isFinite(prev) && Number.isFinite(cur)) {
        // A sample that lands on 0 is a root only on its own: inside a flat run (max(0, x), or two curves that
        // overlap) every sample is 0, and each one used to get a marker.
        if (cur === 0) {
          if (prev !== 0 && gs[k + 1] !== 0) rs.push(xs[k]);
        } else if (prev !== 0 && Math.sign(prev) !== Math.sign(cur)) {
          const r = bisect(g, xs[k - 1], xs[k]);
          // Reject sign flips across a pole.
          const residual = Math.abs(g(r));
          const tolerance = Math.max(1e-6 * Math.min(Math.abs(prev), Math.abs(cur)), 8 * Number.EPSILON * scale(r));
          if (residual === 0 || residual < tolerance) rs.push(r);
        }
      }
      prev = cur;
    }
    return rs;
  };
  const clean = (v: number, span: number) => (Math.abs(v) < span * 1e-12 ? 0 : Number(v.toPrecision(12)));
  const xr = xs[xs.length - 1] - xs[0];
  const forCurve = (f: CurveFn) => {
    const cached = sampled.get(f);
    if (cached) return cached;
    const y = xs.map(f);
    const marks: Mark[] = [];
    for (const r of roots(f, () => 0, y)) marks.push({ x: clean(r, xr), y: 0, kind: 'zero' });
    if (yInt && xs[0] < 0 && xs[xs.length - 1] > 0) {
      const y0 = f(0);
      if (Number.isFinite(y0)) marks.push({ x: 0, y: clean(y0, yr), kind: 'y-int' });
    }
    // Extrema: the slope changes sign between samples; refined with a golden-section search.
    for (let k = 1; k < xs.length - 1; k++) {
      // Equal samples in a row: a peak can fall exactly between two, but a longer flat run is a step or a constant
      // (floor(x) used to get a "max" at every step), not an extremum.
      let j = k + 1;
      while (j < xs.length && y[j] === y[k]) j++;
      if (j - k > 2) {
        k = j - 2;
        continue;
      }
      const a = y[k - 1], b = y[k], d = y[j];
      if (![a, b, d].every(Number.isFinite)) continue;
      const isMax = b > a && b > d, isMin = b < a && b < d;
      if (!isMax && !isMin) continue;
      let lo = xs[k - 1], hi = xs[j];
      const sgn = isMax ? -1 : 1, gr = (Math.sqrt(5) - 1) / 2;
      for (let it = 0; it < 60; it++) {
        const m1 = hi - gr * (hi - lo), m2 = lo + gr * (hi - lo);
        if (sgn * f(m1) < sgn * f(m2)) hi = m2; else lo = m1;
      }
      const x = (lo + hi) / 2, v = f(x);
      if (Number.isFinite(v) && Math.abs(v - b) < yr) marks.push({ x: clean(x, xr), y: clean(v, yr), kind: isMax ? 'max' : 'min' });
    }
    const sample = { y, marks, pairs: new WeakMap<CurveFn, Mark[]>() };
    sampled.set(f, sample);
    return sample;
  };
  return (curves) => {
    const out: Mark[] = [];
    curves.forEach(({ f, rowId }, n) => {
      const { y, marks, pairs } = forCurve(f);
      const add = (m: Mark) => out.push({ ...m, rowId });
      marks.forEach(add);
      for (let m = n + 1; m < curves.length; m++) {
        const g = curves[m].f;
        let intersections = pairs.get(g);
        if (intersections === undefined) {
          const gy = forCurve(g).y;
          const diff = (x: number) => f(x) - g(x);
          intersections = roots(diff, (x) => Math.max(Math.abs(f(x)), Math.abs(g(x))), y.map((v, k) => v - gy[k]))
            .map((r) => ({ x: clean(r, xr), y: clean(f(r), yr), kind: 'intersection' }));
          pairs.set(g, intersections);
        }
        intersections.forEach(add);
      }
    });
    return out;
  };
}

export function markText(m: Mark, num: (v: number) => string): string {
  return `${m.kind} (${num(m.x)}, ${num(m.y)})`;
}

type TracePoint = readonly [px: number, py: number];

export interface TraceCurve {
  rowId: string;
  runs: readonly (readonly TracePoint[])[];
  /** Independent contour segments packed as x0, y0, x1, y1, in CSS pixels. */
  segments?: readonly Float32Array[];
}

export interface TraceTarget {
  px: number;
  py: number;
  rowId?: string;
  mark?: Mark;
}

/** Prefer an exact mark within markRadius (default 14px), then the nearest point on a plotted run within curveRadius (default 16px). */
export function findTraceTarget(
  px: number,
  py: number,
  marks: readonly Mark[],
  curves: readonly TraceCurve[],
  project: (x: number, y: number) => TracePoint,
  radii?: { mark?: number; curve?: number },
): TraceTarget | null {
  const markRadius = radii?.mark ?? 14;
  const curveRadius = radii?.curve ?? 16;
  let hit: TraceTarget | null = null;
  let distance = markRadius ** 2;
  for (const mark of marks) {
    const [mx, my] = project(mark.x, mark.y);
    const d = (mx - px) ** 2 + (my - py) ** 2;
    if (d <= distance && (!hit || d < distance)) {
      hit = { px: mx, py: my, rowId: mark.rowId, mark };
      distance = d;
    }
  }
  if (hit) return hit;

  distance = curveRadius ** 2;
  const testSegment = (rowId: string, ax: number, ay: number, bx: number, by: number) => {
    if (Math.max(ax, bx) < px - curveRadius || Math.min(ax, bx) > px + curveRadius || Math.max(ay, by) < py - curveRadius || Math.min(ay, by) > py + curveRadius) return;
    const dx = bx - ax, dy = by - ay;
    const lengthSq = dx * dx + dy * dy;
    const t = lengthSq ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSq)) : 0;
    const x = ax + t * dx, y = ay + t * dy;
    const d = (x - px) ** 2 + (y - py) ** 2;
    if (d <= distance && (!hit || d < distance)) {
      hit = { px: x, py: y, rowId };
      distance = d;
    }
  };
  for (const { rowId, runs, segments = [] } of curves) {
    for (const run of runs) {
      if (run.length === 1) testSegment(rowId, ...run[0], ...run[0]);
      for (let i = 1; i < run.length; i++) testSegment(rowId, ...run[i - 1], ...run[i]);
    }
    for (const segs of segments) {
      for (let i = 0; i + 3 < segs.length; i += 4) testSegment(rowId, segs[i], segs[i + 1], segs[i + 2], segs[i + 3]);
    }
  }
  return hit;
}
