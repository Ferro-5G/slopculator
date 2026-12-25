// Least squares for a regression line like y1 ~ m x1 + b: the values of the unknowns that make the sum of squared
// differences smallest. A model that is linear in its unknowns (m x + b, a x^2 + b x + c, a sin(x) + b) is solved
// directly. Any other (a b^x, a/(x + b)) is walked downhill from a few starting points.
import { chargeWork, fail } from './errors';

/** The differences at each data point for some values of the unknowns, or null where the model has no value. */
export type Residuals = (theta: number[]) => number[] | null;

/** Buffer-filling residual evaluator: writes finite residuals into `out` and returns false if undefined/non-finite. */
export type FillResiduals = (theta: ArrayLike<number>, out: Float64Array) => boolean;

export interface FastFitOptions {
  n: number;
  fill: FillResiduals;
  /** Total sum of squares of the response, when known, to judge convergence quality across multi-starts. */
  sst?: number;
}

export interface Fit {
  params: number[];
  /** Sum of squared differences at the answer. */
  rss: number;
}

const sumSq = (r: ArrayLike<number>, len = r.length): number => {
  let s = 0;
  for (let i = 0; i < len; i++) {
    const x = r[i];
    s += x * x;
  }
  return s;
};

/** Solves the least-squares problem min |A t + b| by Householder QR. Null when the columns of A aren't independent. */
function solveLinear(A: Float64Array[], b: Float64Array, n: number, out?: Float64Array): number[] | null {
  const k = A.length;
  const a = A.map((col) => col.slice(0, n));
  const rhs = new Float64Array(n);
  for (let i = 0; i < n; i++) rhs[i] = -b[i];
  const diag = new Float64Array(k);
  let scale = 0;
  for (let c = 0; c < k; c++) scale = Math.max(scale, Math.sqrt(sumSq(a[c], n)));
  for (let j = 0; j < k; j++) {
    const col = a[j];
    let norm = 0;
    for (let i = j; i < n; i++) norm += col[i] * col[i];
    norm = Math.sqrt(norm);
    if (!(norm > 1e-10 * scale)) return null;
    const alpha = col[j] > 0 ? -norm : norm;
    const v0 = col[j] - alpha;
    col[j] = v0;
    let vv = v0 * v0;
    for (let i = j + 1; i < n; i++) vv += col[i] * col[i];
    if (vv > 0) {
      const inv = 2 / vv;
      for (let c = j + 1; c < k; c++) {
        const target = a[c];
        let dot = 0;
        for (let i = j; i < n; i++) dot += col[i] * target[i];
        const f = dot * inv;
        for (let i = j; i < n; i++) target[i] -= f * col[i];
      }
      let dot = 0;
      for (let i = j; i < n; i++) dot += col[i] * rhs[i];
      const f = dot * inv;
      for (let i = j; i < n; i++) rhs[i] -= f * col[i];
    }
    diag[j] = alpha;
  }
  const t = new Array<number>(k).fill(0);
  for (let j = k - 1; j >= 0; j--) {
    let s = rhs[j];
    for (let c = j + 1; c < k; c++) s -= a[c][j] * t[c];
    const v = s / diag[j];
    t[j] = v;
    if (out) out[j] = v;
  }
  return t;
}

/**
 * solveLinear on columns it can tell apart. Data far from zero, x from 1,000,000,000 to 1,000,000,002, makes the x
 * column nearly a multiple of an intercept's column of ones, and the difference between them is lost in rounding. So
 * with a constant column there, every other column is measured from its own mean first, which changes only what
 * the constant's unknown has to be. Each column is also scaled to length 1, so no unknown's size hides another.
 */
function solveColumns(cols: Float64Array[], b: Float64Array, n: number): number[] | null {
  const k = cols.length;
  let flat = -1;
  for (let j = 0; j < k; j++) {
    const c = cols[j];
    const c0 = c[0];
    if (c0 === 0) continue;
    const tol = 1e-12 * Math.abs(c0);
    let ok = true;
    for (let i = 1; i < n; i++) {
      if (Math.abs(c[i] - c0) > tol) { ok = false; break; }
    }
    if (ok) { flat = j; break; }
  }
  const shift = new Float64Array(k);
  const scaled: Float64Array[] = new Array(k);
  const size = new Float64Array(k);
  const flatCol = flat >= 0 ? cols[flat] : null;
  for (let j = 0; j < k; j++) {
    const c = cols[j];
    let work = c;
    if (flatCol && j !== flat) {
      let mean = 0;
      for (let i = 0; i < n; i++) mean += c[i];
      const sh = mean / n / flatCol[0];
      shift[j] = sh;
      if (sh !== 0) {
        work = new Float64Array(n);
        for (let i = 0; i < n; i++) work[i] = c[i] - sh * flatCol[i];
      }
    }
    const sz = Math.sqrt(sumSq(work, n));
    if (!(sz > 0)) return null;
    size[j] = sz;
    const unit = new Float64Array(n);
    const inv = 1 / sz;
    for (let i = 0; i < n; i++) unit[i] = work[i] * inv;
    scaled[j] = unit;
  }
  const t = solveLinear(scaled, b, n);
  if (!t) return null;
  const out = t.map((x, j) => x / size[j]);
  if (flat >= 0) for (let j = 0; j < k; j++) if (j !== flat) out[flat] -= shift[j] * out[j];
  return out;
}

/** The model is linear in its unknowns when a third point lands where the first k + 1 say it should. */
function linearParts(fill: FillResiduals, n: number, k: number): { r0: Float64Array; cols: Float64Array[] } | null {
  const zero = new Float64Array(k);
  const r0 = new Float64Array(n);
  if (!fill(zero, r0)) return null;
  const cols: Float64Array[] = new Array(k);
  const e = new Float64Array(k);
  for (let j = 0; j < k; j++) {
    e[j] = 1;
    const col = new Float64Array(n);
    if (!fill(e, col)) return null;
    e[j] = 0;
    for (let i = 0; i < n; i++) col[i] -= r0[i];
    cols[j] = col;
  }
  const probe = new Float64Array(k);
  for (let j = 0; j < k; j++) probe[j] = 0.37 + 1.61 * j * (j % 2 ? -1 : 1);
  const got = new Float64Array(n);
  if (!fill(probe, got)) return null;
  for (let i = 0; i < n; i++) {
    let want = r0[i], size = Math.abs(r0[i]);
    for (let j = 0; j < k; j++) {
      const term = probe[j] * cols[j][i];
      want += term;
      size += Math.abs(term);
    }
    if (Math.abs(got[i] - want) > 1e-9 * Math.max(1, size)) return null;
  }
  return { r0, cols };
}

interface LmScratch {
  r: Float64Array;
  rn: Float64Array;
  ru: Float64Array;
  rd: Float64Array;
  J: Float64Array[];
  theta: Float64Array;
  next: Float64Array;
  trial: Float64Array;
  jtj: Float64Array;
  jtr: Float64Array;
  diag: Float64Array;
  L: Float64Array;
  delta: Float64Array;
  qrCols?: Float64Array[];
  qrRhs?: Float64Array;
}

function makeScratch(n: number, k: number): LmScratch {
  return {
    r: new Float64Array(n),
    rn: new Float64Array(n),
    ru: new Float64Array(n),
    rd: new Float64Array(n),
    J: Array.from({ length: k }, () => new Float64Array(n)),
    theta: new Float64Array(k),
    next: new Float64Array(k),
    trial: new Float64Array(k),
    jtj: new Float64Array(k * k),
    jtr: new Float64Array(k),
    diag: new Float64Array(k),
    L: new Float64Array(k * k),
    delta: new Float64Array(k),
  };
}

/**
 * Solves (JᵀJ + λ·diag²) δ = −Jᵀr in scaled coordinates via Cholesky. Returns false when the
 * normal matrix is ill-conditioned so the caller can fall back to damped Householder QR.
 */
function solveNormalCholesky(
  jtj: Float64Array, jtr: Float64Array, diag: Float64Array, lambda: number, k: number,
  L: Float64Array, delta: Float64Array,
): boolean {
  for (let i = 0; i < k; i++) {
    const si = diag[i];
    const row = i * k;
    for (let j = 0; j <= i; j++) {
      let sum = jtj[row + j] / (si * diag[j]);
      if (i === j) sum += lambda;
      const jRow = j * k;
      for (let p = 0; p < j; p++) sum -= L[row + p] * L[jRow + p];
      if (i === j) {
        if (!(sum > 1e-14)) return false;
        L[row + j] = Math.sqrt(sum);
      } else {
        L[row + j] = sum / L[jRow + j];
      }
    }
  }
  for (let i = 0; i < k; i++) {
    const row = i * k;
    let sum = -jtr[i] / diag[i];
    for (let p = 0; p < i; p++) sum -= L[row + p] * delta[p];
    delta[i] = sum / L[row + i];
  }
  for (let i = k - 1; i >= 0; i--) {
    let sum = delta[i];
    for (let p = i + 1; p < k; p++) sum -= L[p * k + i] * delta[p];
    delta[i] = sum / L[i * k + i];
  }
  for (let i = 0; i < k; i++) {
    const v = delta[i] / diag[i];
    if (!Number.isFinite(v)) return false;
    delta[i] = v;
  }
  return true;
}

/** Safe Householder QR fallback for (JᵀJ + λ·diag²) δ = −Jᵀr in unit-scaled coordinates when normal equations are ill-conditioned. */
function solveDampedQR(
  J: Float64Array[], r: Float64Array, diag: Float64Array, lambda: number, n: number, k: number, s: LmScratch,
): boolean {
  const m = n + k;
  const qrCols = (s.qrCols ??= Array.from({ length: k }, () => new Float64Array(m)));
  const qrRhs = (s.qrRhs ??= new Float64Array(m));
  const sqLam = Math.sqrt(lambda);
  for (let j = 0; j < k; j++) {
    const col = qrCols[j];
    const src = J[j];
    const inv = 1 / diag[j];
    for (let i = 0; i < n; i++) col[i] = src[i] * inv;
    col.fill(0, n, m);
    col[n + j] = sqLam;
  }
  qrRhs.set(r, 0);
  qrRhs.fill(0, n, m);
  if (!solveLinear(qrCols, qrRhs, m, s.delta)) return false;
  for (let j = 0; j < k; j++) {
    const v = s.delta[j] / diag[j];
    if (!Number.isFinite(v)) return false;
    s.delta[j] = v;
  }
  return true;
}

interface DescendResult extends Fit {
  converged: boolean;
}

/** Levenberg–Marquardt from one starting point. */
function descend(
  fill: FillResiduals, start: Float64Array, n: number, k: number, s: LmScratch, bestRss: number,
): DescendResult | null {
  const { J, theta, next, trial, jtj, jtr, diag, L, delta } = s;
  let r = s.r, rn = s.rn;
  const ru = s.ru, rd = s.rd;
  theta.set(start);
  if (!fill(theta, r)) return null;
  let rss = sumSq(r, n);
  let lambda = 1e-3;
  for (let iter = 0; iter < 200; iter++) {
    chargeWork(n * (k + 1) * 32);
    trial.set(theta);
    for (let j = 0; j < k; j++) {
      const tj = theta[j];
      let h = 1e-6 * Math.max(1, Math.abs(tj));
      trial[j] = tj + h;
      let okU = fill(trial, ru);
      trial[j] = tj - h;
      let okD = fill(trial, rd);
      if (!okU && !okD && tj !== 0) {
        h = Math.max(1e-30, 1e-7 * Math.abs(tj));
        trial[j] = tj + h;
        okU = fill(trial, ru);
        trial[j] = tj - h;
        okD = fill(trial, rd);
      }
      trial[j] = tj;
      const col = J[j];
      if (okU && okD) {
        const inv = 0.5 / h;
        for (let i = 0; i < n; i++) col[i] = (ru[i] - rd[i]) * inv;
      } else if (okU) {
        const inv = 1 / h;
        for (let i = 0; i < n; i++) col[i] = (ru[i] - r[i]) * inv;
      } else if (okD) {
        const inv = 1 / h;
        for (let i = 0; i < n; i++) col[i] = (r[i] - rd[i]) * inv;
      } else {
        return { params: Array.from(theta), rss, converged: false };
      }
    }
    // Build normal equations JᵀJ and Jᵀr once per outer iteration; scale columns to unit norm so parameters of
    // wildly different magnitudes (e.g. a ≈ 1e-15, b ≈ 1.02) stay well-conditioned.
    for (let i = 0; i < k; i++) {
      const ci = J[i];
      let gr = 0;
      for (let p = 0; p < n; p++) gr += ci[p] * r[p];
      jtr[i] = gr;
      for (let j = 0; j <= i; j++) {
        const cj = J[j];
        let dot = 0;
        for (let p = 0; p < n; p++) dot += ci[p] * cj[p];
        jtj[i * k + j] = dot;
        jtj[j * k + i] = dot;
      }
      diag[i] = Math.max(Math.sqrt(jtj[i * k + i]), 1e-30);
    }
    let stepped = false;
    for (let tries = 0; tries < 30; tries++) {
      const solved = solveNormalCholesky(jtj, jtr, diag, lambda, k, L, delta)
        || solveDampedQR(J, r, diag, lambda, n, k, s);
      if (solved) {
        for (let j = 0; j < k; j++) next[j] = theta[j] + delta[j];
        if (fill(next, rn)) {
          const nextRss = sumSq(rn, n);
          if (nextRss <= rss) {
            const gain = rss - nextRss;
            let moved = 0;
            for (let j = 0; j < k; j++) {
              const m = Math.abs(delta[j]) / Math.max(1e-30, Math.abs(theta[j]));
              if (m > moved) moved = m;
            }
            theta.set(next);
            const tmp = r; r = rn; rn = tmp;
            rss = nextRss;
            lambda = Math.max(lambda / 5, 1e-12);
            stepped = true;
            if (gain <= 1e-15 * rss || moved < 1e-13) {
              return { params: Array.from(theta), rss, converged: true };
            }
            // Bail early on a secondary start stuck far above an existing fit with negligible progress.
            if (iter >= 25 && rss > bestRss * 1e6 && gain < 1e-4 * rss) {
              return { params: Array.from(theta), rss, converged: false };
            }
            break;
          }
        }
      }
      lambda *= 4;
      if (lambda > 1e12) break;
    }
    if (!stepped) break;
  }
  return { params: Array.from(theta), rss, converged: false };
}

/**
 * A walk stops a few parts in a billion short of a round answer: 1.9999999998 for 2. A value that close to a decimal
 * of six digits or fewer steps onto it, when that doesn't make the fit worse.
 */
function settle(fill: FillResiduals, fit: Fit, n: number): Fit {
  const params = fit.params.slice();
  const trial = new Float64Array(params);
  const r = new Float64Array(n);
  let rss = fit.rss;
  for (let j = 0; j < params.length; j++) {
    const short = Number(params[j].toPrecision(6));
    if (short === params[j] || Math.abs(short - params[j]) > 1e-8 * Math.abs(params[j])) continue;
    trial[j] = short;
    if (fill(trial, r)) {
      const nextRss = sumSq(r, n);
      if (nextRss <= rss * (1 + 1e-9) + 1e-300) {
        params[j] = short;
        rss = Math.min(rss, nextRss);
        continue;
      }
    }
    trial[j] = params[j];
  }
  return { params, rss };
}

/** Where a walk starts: every unknown at 1 as Desmos has it, then other sizes and signs. */
const STARTS = [1, 0.5, 2, -1, 0.1, 10, -0.5, 0.01, 100, -10];

const positives = (ps: number[]): number => ps.reduce((n, p) => n + (p > 0 ? 1 : 0), 0);

/** Whether `got` improves on `best`: strictly lower RSS, or tied within floating-point noise with more positive params. */
function isBetterFit(got: Fit, best: Fit | null): boolean {
  if (!best) return true;
  const tol = 1e-9 * Math.max(best.rss, 1e-30);
  if (got.rss < best.rss - tol) return true;
  if (Math.abs(got.rss - best.rss) <= tol) {
    const gp = positives(got.params), bp = positives(best.params);
    if (gp !== bp) return gp > bp;
    return got.rss < best.rss;
  }
  return false;
}

const startPoint = (s: number, k: number): number[] =>
  Array.from({ length: k }, (_, j) => STARTS[(s + (s > 0 ? j : 0)) % STARTS.length]);

const finiteResidual = (r: number[] | null): r is number[] => r !== null && r.every(Number.isFinite);

export function leastSquares(resid: Residuals, k: number, extraStarts: number[][] = [], fast?: FastFitOptions): Fit {
  const starts: number[][] = [];
  const seenStart = new Set<string>();
  const addStart = (pt: number[]): void => {
    if (pt.length !== k || !pt.every(Number.isFinite)) return;
    const key = pt.join(',');
    if (seenStart.has(key)) return;
    seenStart.add(key);
    starts.push(pt);
  };
  for (const s of extraStarts) addStart(s);
  for (let s = 0; s < STARTS.length; s++) addStart(startPoint(s, k));

  let n: number;
  let fill: FillResiduals;
  const sst = fast?.sst;
  if (fast) {
    n = fast.n;
    fill = fast.fill;
  } else {
    let probe: number[] | null = null;
    const zeroProbe = resid(new Array<number>(k).fill(0));
    if (finiteResidual(zeroProbe)) probe = zeroProbe;
    else {
      for (const start of starts) {
        const r = resid(start);
        if (finiteResidual(r)) { probe = r; break; }
      }
    }
    if (!probe) return fail('The model has no value at the data for any start that was tried. Check it against the data, such as a log or a root of a negative number');
    n = probe.length;
    fill = (theta, out) => {
      const arr = Array.from(theta);
      const r = resid(arr);
      if (!r || r.length !== n) return false;
      for (let i = 0; i < n; i++) {
        const v = r[i];
        if (!Number.isFinite(v)) return false;
        out[i] = v;
      }
      return true;
    };
  }

  const lin = linearParts(fill, n, k);
  if (lin) {
    const t = solveColumns(lin.cols, lin.r0, n);
    if (!t) return fail('The data can\'t tell these unknowns apart. Use fewer of them, or more different data');
    const r = new Float64Array(n);
    if (!fill(t, r)) return { params: t, rss: NaN };
    const rss = sumSq(r, n);
    // One round of refinement against the model's own differences: an intercept measured back from x's mean picks up
    // the slope's last digits times that mean, 0.999999997 for 1 over x from 1 to 200,000.
    const fix = solveColumns(lin.cols, r, n);
    if (fix) {
      const better = t.map((x, j) => x + fix[j]);
      const rb = new Float64Array(n);
      if (fill(better, rb)) {
        const rssB = sumSq(rb, n);
        if (rssB <= rss) return { params: better, rss: rssB };
      }
    }
    return { params: t, rss };
  }
  const scratch = makeScratch(n, k);
  const startBuf = new Float64Array(k);
  const exactTol = 1e-24 * Math.max(1, sst ?? 1);
  let best: Fit | null = null;
  let bestHits = 0;
  for (let idx = 0; idx < starts.length; idx++) {
    const start = starts[idx];
    for (let j = 0; j < k; j++) startBuf[j] = start[j];
    const got = descend(fill, startBuf, n, k, scratch, best ? best.rss : Infinity);
    if (got && Number.isFinite(got.rss)) {
      if (!best || got.rss < best.rss * (1 - 1e-6) - 1e-24) {
        best = got;
        bestHits = got.converged ? 1 : 0;
      } else if (Math.abs(got.rss - best.rss) <= 1e-6 * Math.max(best.rss, 1e-24)) {
        if (isBetterFit(got, best)) best = got;
        if (got.converged) bestHits++;
      }
    }
    if (best) {
      if (best.rss <= exactTol && positives(best.params) === k) break;
      // Require consensus across independent starts (including at least 4 distinct starts) before stopping early.
      if (idx >= 3 && bestHits >= 2 && sst !== undefined && sst > 0 && best.rss <= 0.05 * sst) break;
      if (idx >= 3 && bestHits >= 3) break;
    }
  }
  if (!best) return fail('The model has no value at the data for any start that was tried. Check it against the data, such as a log or a root of a negative number');
  return settle(fill, best, n);
}
