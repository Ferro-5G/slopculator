import { withQuietSampling } from '../engine/errors';

export type MarkKind = 'zero' | 'max' | 'min' | 'y-int' | 'intersection';
export interface Mark { x: number; y: number; kind: MarkKind; rowId?: string }
export interface MarkCurve { f: (x: number) => number; rowId?: string }

export function findMarks(
  curves: MarkCurve[],
  xs: number[],
  yr: number,
  yInt: boolean,
  yRange?: readonly [number, number],
  maxMarks?: number,
): Mark[] {
  return markFinder(xs, yr, yInt, yRange, maxMarks)(curves);
}

const GR = (Math.sqrt(5) - 1) / 2;

/** Cache samples, extrema and intersections while the graph's sampling grid is unchanged. */
export function markFinder(
  xs: number[],
  yr: number,
  yInt: boolean,
  yRange?: readonly [number, number],
  maxMarks?: number,
): (curves: MarkCurve[]) => Mark[] {
  if (xs.length < 3) return () => [];
  type CurveFn = MarkCurve['f'];
  type CurveSample = { y: Float64Array; minY: number; maxY: number; marks: Mark[]; pairs: WeakMap<CurveFn, Mark[]> };
  const sampled = new WeakMap<CurveFn, CurveSample>();
  const n = xs.length;
  const xr = xs[n - 1] - xs[0];
  const hasYRange = yRange !== undefined;
  const ymin = hasYRange ? yRange[0] : -Infinity;
  const ymax = hasYRange ? yRange[1] : Infinity;
  const yPad = hasYRange ? yr * 0.05 : 0;
  const yLo = ymin - yPad;
  const yHi = ymax + yPad;
  const bisectEps = xr * 1e-12;
  const goldenEps = xr * 1e-9;

  const bisect = (g: (x: number) => number, a: number, b: number, ga: number): number => {
    const eps = Math.max(bisectEps, 1e-15 * Math.max(Math.abs(a), Math.abs(b)));
    for (let k = 0; k < 38 && b - a > eps; k++) {
      const m = (a + b) / 2, gm = g(m);
      if (gm === 0) return m;
      if ((gm < 0) === (ga < 0)) { a = m; ga = gm; } else b = m;
    }
    return (a + b) / 2;
  };

  const clean = (v: number, span: number) => (Math.abs(v) < span * 1e-12 ? 0 : Number(v.toPrecision(12)));

  const forCurve = (f: CurveFn): CurveSample => {
    const cached = sampled.get(f);
    if (cached) return cached;
    const y = new Float64Array(n);
    let minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < n; i++) {
      const v = f(xs[i]);
      y[i] = v;
      if (Number.isFinite(v)) {
        if (v < minY) minY = v;
        if (v > maxY) maxY = v;
      }
    }
    const marks: Mark[] = [];
    // Zeros: skip entirely when y = 0 is outside the viewport or the curve never crosses zero.
    if ((!hasYRange || (0 >= yLo && 0 <= yHi)) && minY <= 0 && maxY >= 0) {
      let prev = y[0];
      for (let k = 1; k < n; k++) {
        const cur = y[k];
        if (Number.isFinite(prev) && Number.isFinite(cur)) {
          // A sample that lands on 0 is a root only on its own: inside a flat run (max(0, x), or two curves that
          // overlap) every sample is 0, and each one used to get a marker.
          if (cur === 0) {
            if (prev !== 0 && (k + 1 >= n || y[k + 1] !== 0)) marks.push({ x: clean(xs[k], xr), y: 0, kind: 'zero' });
          } else if (prev !== 0 && (prev < 0) !== (cur < 0)) {
            const r = bisect(f, xs[k - 1], xs[k], prev);
            // Reject sign flips across a pole.
            const residual = Math.abs(f(r));
            const tolerance = 1e-6 * Math.min(Math.abs(prev), Math.abs(cur));
            if (residual === 0 || residual < tolerance) marks.push({ x: clean(r, xr), y: 0, kind: 'zero' });
          }
        }
        prev = cur;
      }
    }
    if (yInt && xs[0] < 0 && xs[n - 1] > 0) {
      const y0 = f(0);
      if (Number.isFinite(y0) && (!hasYRange || (y0 >= ymin && y0 <= ymax))) {
        marks.push({ x: 0, y: clean(y0, yr), kind: 'y-int' });
      }
    }
    // Extrema: the slope changes sign between samples; refined with single-eval golden-section search.
    if (!hasYRange || (maxY >= yLo && minY <= yHi)) {
      for (let k = 1; k < n - 1; k++) {
        // Equal samples in a row: a peak can fall exactly between two, but a longer flat run is a step or a constant
        // (floor(x) used to get a "max" at every step), not an extremum.
        let j = k + 1;
        while (j < n && y[j] === y[k]) j++;
        if (j - k > 2) {
          k = j - 2;
          continue;
        }
        if (j >= n) break;
        const a = y[k - 1], b = y[k], d = y[j];
        if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(d)) continue;
        const isMax = b > a && b > d, isMin = b < a && b < d;
        if (!isMax && !isMin) continue;
        if (hasYRange) {
          if (isMax && (b < yLo || (a > yHi && d > yHi))) continue;
          if (isMin && (b > yHi || (a < yLo && d < yLo))) continue;
        }
        let lo = xs[k - 1], hi = xs[j];
        const sgn = isMax ? -1 : 1;
        const eps = Math.max(goldenEps, 1e-14 * Math.max(Math.abs(lo), Math.abs(hi)));
        let m1 = hi - GR * (hi - lo), m2 = lo + GR * (hi - lo);
        let f1 = sgn * f(m1), f2 = sgn * f(m2);
        for (let it = 0; it < 32 && hi - lo > eps; it++) {
          if (f1 < f2) {
            hi = m2; m2 = m1; f2 = f1;
            m1 = hi - GR * (hi - lo); f1 = sgn * f(m1);
          } else {
            lo = m1; m1 = m2; f1 = f2;
            m2 = lo + GR * (hi - lo); f2 = sgn * f(m2);
          }
        }
        const x = (lo + hi) / 2, v = f(x);
        if (Number.isFinite(v) && Math.abs(v - b) < yr && (!hasYRange || (v >= ymin && v <= ymax))) {
          marks.push({ x: clean(x, xr), y: clean(v, yr), kind: isMax ? 'max' : 'min' });
        }
      }
    }
    const sample: CurveSample = { y, minY, maxY, marks, pairs: new WeakMap<CurveFn, Mark[]>() };
    sampled.set(f, sample);
    return sample;
  };

  const pairIntersections = (f: CurveFn, fs: CurveSample, g: CurveFn, gs: CurveSample): Mark[] => {
    let intersections = fs.pairs.get(g);
    if (intersections !== undefined) return intersections;
    intersections = [];
    // Skip disjoint y-ranges or pairs wholly outside the viewport in O(1).
    if (fs.maxY >= gs.minY && gs.maxY >= fs.minY && (!hasYRange || (Math.min(fs.maxY, gs.maxY) >= yLo && Math.max(fs.minY, gs.minY) <= yHi))) {
      const fy = fs.y, gy = gs.y;
      const diff = (x: number) => f(x) - g(x);
      let prev = fy[0] - gy[0];
      for (let k = 1; k < n; k++) {
        const cur = fy[k] - gy[k];
        if (Number.isFinite(prev) && Number.isFinite(cur)) {
          if (cur === 0) {
            const next = k + 1 < n ? fy[k + 1] - gy[k + 1] : NaN;
            if (prev !== 0 && next !== 0) {
              const yv = fy[k];
              if (!hasYRange || (yv >= ymin && yv <= ymax)) {
                intersections.push({ x: clean(xs[k], xr), y: clean(yv, yr), kind: 'intersection' });
              }
            }
          } else if (prev !== 0 && (prev < 0) !== (cur < 0)) {
            if (hasYRange) {
              const fy0 = fy[k - 1], fy1 = fy[k], gy0 = gy[k - 1], gy1 = gy[k];
              const segHi = Math.max(fy0, fy1, gy0, gy1);
              const segLo = Math.min(fy0, fy1, gy0, gy1);
              if (segHi < yLo || segLo > yHi) { prev = cur; continue; }
            }
            const r = bisect(diff, xs[k - 1], xs[k], prev);
            const fr = f(r), gr = g(r);
            const residual = Math.abs(fr - gr);
            const tolerance = Math.max(1e-6 * Math.min(Math.abs(prev), Math.abs(cur)), 8 * Number.EPSILON * Math.max(Math.abs(fr), Math.abs(gr)));
            if ((residual === 0 || residual < tolerance) && (!hasYRange || (fr >= ymin && fr <= ymax))) {
              intersections.push({ x: clean(r, xr), y: clean(fr, yr), kind: 'intersection' });
            }
          }
        }
        prev = cur;
      }
    }
    fs.pairs.set(g, intersections);
    return intersections;
  };

  return (curves) => withQuietSampling(() => {
    const out: Mark[] = [];
    if (maxMarks !== undefined) {
      const samples = curves.map(({ f }) => forCurve(f));
      for (let i = 0; i < curves.length && out.length < maxMarks; i++) {
        const rowId = curves[i].rowId;
        for (const m of samples[i].marks) {
          out.push({ ...m, rowId });
          if (out.length >= maxMarks) break;
        }
      }
      for (let i = 0; i < curves.length && out.length < maxMarks; i++) {
        const fs = samples[i];
        if (hasYRange && (fs.maxY < yLo || fs.minY > yHi)) continue;
        const rowId = curves[i].rowId;
        for (let j = i + 1; j < curves.length && out.length < maxMarks; j++) {
          const gs = samples[j];
          if (hasYRange && (gs.maxY < yLo || gs.minY > yHi)) continue;
          for (const m of pairIntersections(curves[i].f, fs, curves[j].f, gs)) {
            out.push({ ...m, rowId });
            if (out.length >= maxMarks) break;
          }
        }
      }
      return out;
    }
    curves.forEach(({ f, rowId }, idx) => {
      const fs = forCurve(f);
      const add = (m: Mark) => out.push({ ...m, rowId });
      fs.marks.forEach(add);
      for (let m = idx + 1; m < curves.length; m++) {
        const g = curves[m].f;
        pairIntersections(f, fs, g, forCurve(g)).forEach(add);
      }
    });
    return out;
  });
}

export function markText(m: Mark, num: (v: number) => string): string {
  return `${m.kind} (${num(m.x)}, ${num(m.y)})`;
}

type TracePoint = readonly [px: number, py: number];

export interface TraceCurve {
  rowId: string;
  runs: readonly (readonly TracePoint[])[];
  /** Packed polyline runs as x0, y0, x1, y1, … in CSS pixels. */
  polylines?: readonly Float32Array[];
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
  for (const { rowId, runs, polylines = [], segments = [] } of curves) {
    for (const run of runs) {
      if (run.length === 1) testSegment(rowId, ...run[0], ...run[0]);
      for (let i = 1; i < run.length; i++) testSegment(rowId, ...run[i - 1], ...run[i]);
    }
    for (const poly of polylines) {
      if (poly.length === 2) testSegment(rowId, poly[0], poly[1], poly[0], poly[1]);
      for (let i = 2; i + 1 < poly.length; i += 2) testSegment(rowId, poly[i - 2], poly[i - 1], poly[i], poly[i + 1]);
    }
    for (const segs of segments) {
      for (let i = 0; i + 3 < segs.length; i += 4) testSegment(rowId, segs[i], segs[i + 1], segs[i + 2], segs[i + 3]);
    }
  }
  return hit;
}
