import { describe, expect, it } from 'vitest';
import { cleanSettings, evaluateDocument } from '../src/engine/document';
import { asymptoteAcross, contourCrossings, createImplicitScratch, jumpAcross, solveImplicitGrid, type PlotView } from '../src/ui/plotmodel';
import { findMarks } from '../src/ui/pois';

const RAD = cleanSettings({ deg: false });
const VIEW: PlotView = { xmin: -10, xmax: 10, ymin: -6.25, ymax: 6.25 };
const W = 720;
const H = 450;

function implicitFn(text: string): (x: number, y: number) => number {
  const item = evaluateDocument([{ id: '0', kind: 'expr', text }], RAD)[0].graph[0];
  if (item.type !== 'implicit') throw new Error(`Expected implicit item for ${text}`);
  return item.f;
}

function bruteForceSegments(f: (x: number, y: number) => number, view: PlotView, w: number, h: number, cell = 4): Float32Array {
  const cols = Math.ceil(w / cell) + 1;
  const rows = Math.ceil(h / cell) + 1;
  const toX = (px: number) => view.xmin + (px / w) * (view.xmax - view.xmin);
  const toY = (py: number) => view.ymin + ((h - py) / h) * (view.ymax - view.ymin);
  const v = new Float64Array(cols * rows);
  for (let j = 0; j < rows; j++) {
    const y = toY(j * cell);
    for (let i = 0; i < cols; i++) v[j * cols + i] = f(toX(i * cell), y);
  }
  const out: number[] = [];
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      const a = v[j * cols + i], b = v[j * cols + i + 1], c = v[(j + 1) * cols + i + 1], d = v[(j + 1) * cols + i];
      if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c) || !Number.isFinite(d)) continue;
      const x0 = i * cell, y0 = j * cell;
      const pts = contourCrossings(a, b, c, d).map(([u, q]): [number, number] => [x0 + u * cell, y0 + q * cell]);
      if (pts.length >= 2) {
        const scale = Math.max(Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(d));
        const mid = f(toX(x0 + cell / 2), toY(y0 + cell / 2));
        if (Math.abs(mid) > scale) continue;
        out.push(pts[0][0], pts[0][1], pts[1][0], pts[1][1]);
        if (pts.length === 4) out.push(pts[2][0], pts[2][1], pts[3][0], pts[3][1]);
      }
    }
  }
  return Float32Array.from(out);
}

function canonicalSegments(segs: Float32Array): string[] {
  const keys: string[] = [];
  for (let k = 0; k < segs.length; k += 4) {
    keys.push(`${segs[k].toFixed(3)},${segs[k + 1].toFixed(3)},${segs[k + 2].toFixed(3)},${segs[k + 3].toFixed(3)}`);
  }
  return keys.sort();
}

function rectContains(rects: Float32Array, px: number, py: number): boolean {
  for (let k = 0; k < rects.length; k += 4) {
    const x = rects[k], y = rects[k + 1], rw = rects[k + 2], rh = rects[k + 3];
    if (px >= x && px < x + rw && py >= y && py < y + rh) return true;
  }
  return false;
}

describe('adaptive 2-level marching squares (solveImplicitGrid)', () => {
  const scratch = createImplicitScratch();

  it.each([
    'x^2 + y^2 = 25',
    '(x - 0.3)^2 + (y - 0.3)^2 = 0.01',
    '(x - 0.37)^2 + (y - 0.37)^2 = 0.0025',
    '(x^2 + y^2 - 1)^2 = 0',
    'x*y = 0.01',
    'sin(x*y) = cos(x-y)',
    '(x^2 + y^2)^3 = 4*x^2*y^2',
    '(x^2 + y^2)^2 = 16*(x^2 - y^2)',
    'tan(x*y) = 1',
    'sin(10*x) + sin(10*y) = 0',
    'x^2 + y^2 = -1',
  ])('matches brute-force 4px marching squares 100.00%% on %s', (expr) => {
    const f = implicitFn(expr);
    const expected = bruteForceSegments(f, VIEW, W, H, 4);
    const actual = solveImplicitGrid(f, VIEW, W, H, 4, undefined, scratch).segs;
    expect(actual.length).toBe(expected.length);
    expect(canonicalSegments(actual)).toEqual(canonicalSegments(expected));
  });

  it('captures tiny isolated loops at every sub-block offset inside a 16px coarse cell', () => {
    const dxStep = (VIEW.xmax - VIEW.xmin) / W;
    const dyStep = (VIEW.ymax - VIEW.ymin) / H;
    for (let oy = 0; oy < 16; oy += 4) {
      for (let ox = 0; ox < 16; ox += 4) {
        const cx = 1.2 + ox * dxStep;
        const cy = 0.8 + oy * dyStep;
        const f = (x: number, y: number) => (x - cx) * (x - cx) + (y - cy) * (y - cy) - 0.01;
        const expected = bruteForceSegments(f, VIEW, W, H, 4);
        const actual = solveImplicitGrid(f, VIEW, W, H, 4, undefined, scratch).segs;
        expect(actual.length).toBeGreaterThan(0);
        expect(canonicalSegments(actual)).toEqual(canonicalSegments(expected));
      }
    }
  });

  it('shares one grid for implicit inequality boundary and fill rects', () => {
    const circle = implicitFn('x^2 + y^2 < 25');
    const solved = solveImplicitGrid(circle, VIEW, W, H, 4, '<', scratch);
    const expectedSegs = bruteForceSegments(circle, VIEW, W, H, 4);
    expect(canonicalSegments(solved.segs)).toEqual(canonicalSegments(expectedSegs));
    expect(solved.rects).toBeDefined();
    // Origin (0, 0) is inside x^2 + y^2 < 25; (8, 0) is outside.
    expect(rectContains(solved.rects!, W / 2, H / 2)).toBe(true);
    expect(rectContains(solved.rects!, W * 0.9, H / 2)).toBe(false);

    const trig = implicitFn('sin(x*y) < cos(x-y)');
    const solvedTrig = solveImplicitGrid(trig, VIEW, W, H, 4, '<', scratch);
    expect(canonicalSegments(solvedTrig.segs)).toEqual(canonicalSegments(bruteForceSegments(trig, VIEW, W, H, 4)));
    // At (0, 0): sin(0) = 0 < cos(0) = 1 -> f(0, 0) = -1 < 0 -> shaded.
    expect(rectContains(solvedTrig.rects!, W / 2, H / 2)).toBe(true);
    // At (pi, 0): sin(0) = 0, cos(pi) = -1 -> f(pi, 0) = +1 -> not shaded.
    const pxPi = ((Math.PI - VIEW.xmin) / (VIEW.xmax - VIEW.xmin)) * W;
    expect(rectContains(solvedTrig.rects!, pxPi, H / 2)).toBe(false);
  });
});

describe('asymptotes, discontinuities, and viewport-clipped POIs', () => {
  it('detects poles and step jumps without breaking steep smooth curves', () => {
    expect(asymptoteAcross((x) => 1 / x, -0.05, -20, 0.05, 20)).toBeCloseTo(0, 6);
    expect(asymptoteAcross(Math.tan, Math.PI / 2 - 0.05, Math.tan(Math.PI / 2 - 0.05), Math.PI / 2 + 0.05, Math.tan(Math.PI / 2 + 0.05))).toBeCloseTo(Math.PI / 2, 5);
    expect(jumpAcross(Math.floor, 0.99, 0, 1.01, 1, 0.02)).toBe(true);
    expect(jumpAcross((x) => Math.abs(x) / x, -0.01, -1, 0.01, 1, 0.02)).toBe(true);
    expect(jumpAcross((x) => 20 * x, 0.0, 0, 0.02, 0.4, 0.02)).toBe(false);
  });

  it('viewport-clipped findMarks matches unclipped marks inside [ymin, ymax]', () => {
    const xs = Array.from({ length: 401 }, (_, i) => -10 + (20 * i) / 400);
    const curves = [
      { f: (x: number) => Math.sin(x), rowId: 'a' },
      { f: (x: number) => 0.1 * x * x - 2, rowId: 'b' },
      { f: (x: number) => Math.cos(x) + 50, rowId: 'off' },
    ];
    const unclipped = findMarks(curves, xs, 12.5, true)
      .filter((m) => m.y >= -6.25 && m.y <= 6.25)
      .sort((a, b) => a.x - b.x || a.y - b.y || a.kind.localeCompare(b.kind));
    const clipped = findMarks(curves, xs, 12.5, true, [-6.25, 6.25], 200)
      .sort((a, b) => a.x - b.x || a.y - b.y || a.kind.localeCompare(b.kind));
    expect(clipped).toEqual(unclipped);
  });
});
