import { cleanSettings, evaluateDocument, type Point3, type RowInput, type RowResult, type SpatialItem } from '../engine/document';
import type { Settings } from '../engine/evaluator';
import { rangeStep } from '../engine/numeric';
import { contrastingInk, mix } from './appearance';
import { freeSuffix } from './editors';
import { sheetProtectedNames } from './links';
import { paletteCurve, paletteFor, type Palette } from './palettes';
import { jumpAcross } from './plotmodel';
import type { Quad, Scene3D, SceneLayer, Segment } from './scene3d';
import { sliderFraction, sliderPosition } from './slider';
import { CURVE_STEPS, piBound, SURFACE_STEPS, type Interval, type SamplingRanges } from './viewer3d';

export interface PlotChoice {
  id: string;
  text: string;
  label: string;
  color: string;
  example: boolean;
  item: SpatialItem;
}

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

// Built-in examples only depend on deg; keep stable SpatialItem references so sampled WeakMap hits across edits.
const exampleCache: { deg?: SpatialItem[]; rad?: SpatialItem[] } = {};
function exampleItems(deg: boolean): SpatialItem[] {
  const key = deg ? 'deg' : 'rad';
  let cached = exampleCache[key];
  if (!cached) {
    const inputs: RowInput[] = [
      { id: 'ex:0', kind: 'expr', text: 'z = (x^2 - y^2) / 5' },
      { id: 'ex:1', kind: 'expr', text: 'r(t) = (2cos(2t), 2sin(2t), ' + (deg ? 't/60-3' : 't-π') + ')' },
      { id: 'ex:2', kind: 'expr', text: '[3, -2, 4]' },
      { id: 'ex:3', kind: 'expr', text: '(2, 3, 4)' },
    ];
    cached = evaluateDocument(inputs, cleanSettings({ deg })).map((r) => r.spatial!);
    exampleCache[key] = cached;
  }
  return cached;
}

/** The examples are real calculator expressions. Previewing one never mutates a sheet. */
export function plotChoices(rows: readonly RowInput[], results: readonly RowResult[], settings: Settings,
  palette: Pick<Palette, 'curves'> = paletteFor(undefined, 'ink'), initialId?: string): PlotChoice[] {
  const choices: PlotChoice[] = [];
  const color = () => {
    const index = choices.length, cycle = Math.floor(index / palette.curves.length);
    const base = paletteCurve(palette, index);
    // Keep the theme's first eight colors. Blend in a neighbor before reusing a hue on long sheets.
    return cycle ? mix(base, paletteCurve(palette, index + cycle), 0.4) : base;
  };
  const used = sheetProtectedNames(rows, settings.lineNames, results);
  rows.forEach((row, i) => {
    const spatial = results[i]?.spatial;
    if (row.kind === 'expr' && spatial) choices.push({ id: row.id, text: row.text, item: spatial, color: color(), example: false, label: 'Line ' + (i + 1) });
  });
  const r = used.has('r') ? 'r' + freeSuffix(used, ['r']) : 'r';
  const examples: [string, string][] = [
    ['Saddle', 'z = (x^2 - y^2) / 5'],
    ['Helix', r + '(t) = (2cos(2t), 2sin(2t), ' + (settings.deg ? 't/60-3' : 't-π') + ')'],
    ['Vector', '[3, -2, 4]'],
    ['Point', '(2, 3, 4)'],
  ];
  // Imported row IDs can include an example's prefix. Keep each visibility switch independent.
  const ids = new Set(rows.map((row) => row.id));
  const items = exampleItems(!!settings.deg);
  for (let i = 0; i < examples.length; i++) {
    const [label, text] = examples[i];
    let id = '3d:' + label;
    while (ids.has(id)) id += ':';
    choices.push({ id, text, label, item: items[i], color: color(), example: true });
  }
  // Show the requested line at the top of long sheets, without changing any colors.
  const first = choices.findIndex((item) => item.id === initialId);
  if (first > 0) choices.unshift(...choices.splice(first, 1));
  return choices;
}

interface Samples {
  vertices: Point3[];
  faces: { corners: Quad; cell: number }[];
  segments: Segment[];
}

// The middle of the data sets the threshold for closer inspection, never a cutoff. A large constant offset
// must not hide a pole, and a steep but continuous curve should reach the end of its domain.
function variation(values: number[]) {
  if (!values.length) return { step: 0, peak: 0, median: 0 };
  values.sort((a, b) => a - b);
  const trim = Math.floor(values.length * 0.1);
  const median = values[Math.floor(values.length / 2)];
  const step = Math.max(rangeStep(values[trim], values[values.length - trim - 1], 4), Math.abs(median) * Number.EPSILON * 4);
  return { step, peak: 8 * step, median };
}

function gap(f: (t: number) => number, a: number, ya: number, b: number, yb: number, scale: ReturnType<typeof variation>): boolean {
  if (jumpAcross(f, a, ya, b, yb, scale.step)) return true;
  // At an even-order pole both sides can have the same height. On extreme spans only, bisect
  // towards the larger end and check for an interior spike much taller than both endpoints.
  let left = Math.abs(ya - scale.median), right = Math.abs(yb - scale.median);
  const peak = Math.max(left, right);
  if (peak <= scale.peak) return false;
  for (let i = 0; i < 13; i++) {
    const mid = a + (b - a) / 2;
    if (mid === a || mid === b) break;
    const height = Math.abs(f(mid) - scale.median);
    if (!Number.isFinite(height) || height > 16 * peak) return true;
    if (left > right) { b = mid; right = height; }
    else { a = mid; left = height; }
  }
  return false;
}

function sampleSurface(f: (x: number, y: number) => number, ranges: SamplingRanges): Samples {
  const n = SURFACE_STEPS;
  const x = (i: number) => sliderPosition(i / n, ...ranges.x);
  const y = (j: number) => sliderPosition(j / n, ...ranges.y);
  const grid: Point3[] = [];
  const zs: number[] = [];
  for (let j = 0; j <= n; j++) {
    const yv = y(j);
    for (let i = 0; i <= n; i++) {
      const xv = x(i);
      const zv = f(xv, yv);
      grid.push([xv, yv, zv]);
      if (Number.isFinite(zv)) zs.push(zv);
    }
  }
  const scale = variation(zs);
  const { step, peak, median } = scale;
  const vertices: Point3[] = [], faces: Samples['faces'] = [];
  // Only index vertices used by a complete face. Isolated values must not change another plot's scale.
  const indices: number[] = [];
  const index = (i: number) => indices[i] ??= vertices.push(grid[i]) - 1;
  const checkCorner = (p: Point3, cx: number, cy: number, center: number, mc: number) => {
    const z = p[2];
    if (!(Math.abs(center - z) > step) && Math.max(Math.abs(z - median), mc) <= peak) return false;
    const px = p[0], py = p[1], dx = cx - px, dy = cy - py;
    return gap((s) => f(px + s * dx, py + s * dy), 0, z, 1, center, scale);
  };
  for (let j = 0; j < n; j++) {
    const cy = y(j + 0.5);
    const row = j * (n + 1);
    for (let i = 0; i < n; i++) {
      const a = row + i, b = a + 1, c = b + n + 1, d = c - 1;
      const pa = grid[a], pb = grid[b], pc = grid[c], pd = grid[d];
      if (!Number.isFinite(pa[2]) || !Number.isFinite(pb[2]) || !Number.isFinite(pc[2]) || !Number.isFinite(pd[2])) continue;
      const cx = x(i + 0.5), center = f(cx, cy);
      if (!Number.isFinite(center)) continue;
      const mc = Math.abs(center - median);
      if (checkCorner(pa, cx, cy, center, mc) || checkCorner(pb, cx, cy, center, mc)
        || checkCorner(pc, cx, cy, center, mc) || checkCorner(pd, cx, cy, center, mc)) continue;
      faces.push({ cell: j * n + i, corners: [index(a), index(b), index(c), index(d)] });
    }
  }
  return { vertices, faces, segments: [] };
}

function sampleCurve(f: (t: number) => Point3 | null, range: Interval): Samples {
  const at = (i: number) => sliderPosition(i / CURVE_STEPS, ...range);
  const samples = Array.from({ length: CURVE_STEPS + 1 }, (_, i) => f(at(i)));
  const finite = (p: Point3 | null): p is Point3 => !!p && p.every(Number.isFinite);
  const valid = samples.filter(finite);
  const scales = [0, 1, 2].map((k) => variation(valid.map((p) => p[k])));
  const vertices: Point3[] = [], segments: Segment[] = [];
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1], b = samples[i];
    if (!finite(a) || !finite(b)) continue;
    const tMid = at(i - 0.5), mid = f(tMid);
    if (!finite(mid)) continue;
    // A pole can lie on either side of a finite midpoint, even if the two endpoints are close.
    let split = false;
    for (let k = 0; k < 3; k++) {
      const s = scales[k], v = mid[k], ak = a[k], bk = b[k];
      const mv = Math.abs(v - s.median);
      const leftCheck = Math.abs(v - ak) > s.step || Math.max(Math.abs(ak - s.median), mv) > s.peak;
      const rightCheck = Math.abs(bk - v) > s.step || Math.max(mv, Math.abs(bk - s.median)) > s.peak;
      if (!leftCheck && !rightCheck) continue;
      const value = (t: number) => f(t)?.[k] ?? NaN;
      if ((leftCheck && gap(value, at(i - 1), ak, tMid, v, s)) || (rightCheck && gap(value, tMid, v, at(i), bk, s))) {
        split = true;
        break;
      }
    }
    if (split) continue;
    if (vertices.at(-1) !== a) vertices.push(a);
    vertices.push(b);
    segments.push([vertices.length - 2, vertices.length - 1]);
  }
  return { vertices, faces: [], segments };
}

// A visible item holds at most its most recent sample. Camera, style and unrelated domain edits reuse it.
const sampled = new WeakMap<SpatialItem, { ranges: SamplingRanges; data: Samples }>();
const same = (a: Interval, b: Interval) => a[0] === b[0] && a[1] === b[1];

function sample(item: SpatialItem, ranges: SamplingRanges): Samples {
  const cached = sampled.get(item);
  if (cached && (item.type === 'surface' ? same(cached.ranges.x, ranges.x) && same(cached.ranges.y, ranges.y)
    : item.type !== 'curve' || same(cached.ranges.t, ranges.t))) return cached.data;
  let data: Samples;
  if (item.type === 'surface') data = sampleSurface(item.f, ranges);
  else if (item.type === 'curve') data = sampleCurve(item.f, ranges.t);
  else {
    const vector = item.type === 'vector';
    data = { vertices: vector ? [[0, 0, 0], item.coords] : [item.coords], segments: vector ? [[0, 1]] : [], faces: [] };
  }
  sampled.set(item, { ranges, data });
  return data;
}

type SampledPlot = { choice: PlotChoice; data: Samples };
function fit(plots: SampledPlot[], ranges: SamplingRanges): Scene3D['bounds'] {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  let surface = false, curve = false;
  for (const { choice, data } of plots) {
    if (!data.vertices.length) continue;
    surface ||= choice.item.type === 'surface';
    curve ||= choice.item.type === 'curve';
    for (const p of data.vertices) for (let k = 0; k < 3; k++) {
      if (p[k] < lo[k]) lo[k] = p[k];
      if (p[k] > hi[k]) hi[k] = p[k];
    }
  }
  if (!Number.isFinite(lo[0])) return { x: [-1, 1], y: [-1, 1], z: [-1, 1] };
  if (surface) {
    // Keep holes in the domain visible, and include points outside it without resampling the surface.
    const axis = (k: number, domain: Interval): Interval => [Math.min(lo[k], domain[0]), Math.max(hi[k], domain[1])];
    const h = Math.max(1, Math.abs(lo[2]));
    return { x: axis(0, ranges.x), y: axis(1, ranges.y), z: lo[2] < hi[2] ? [lo[2], hi[2]] : [-h, h] };
  }
  // Preserve equal units for space curves and vectors. A translated curve can be far from the origin.
  const radius = Math.max(...lo.map((v, k) => rangeStep(v, hi[k], 2)));
  const extent = Math.max(1, ...lo.map(Math.abs), ...hi.map(Math.abs));
  const axis = (k: number): Interval => {
    if (!curve || !radius) return [-extent, extent];
    const mid = sliderPosition(0.5, lo[k], hi[k]);
    const min = Math.max(-Number.MAX_VALUE, Math.min(lo[k], mid - radius));
    const max = Math.min(Number.MAX_VALUE, Math.max(hi[k], mid + radius));
    return min < max ? [min, max] : [-extent, extent];
  };
  return { x: axis(0), y: axis(1), z: axis(2) };
}

/** Fit world coordinates once, then hand renderers a self-contained, serializable scene. */
export function buildScene(choices: readonly PlotChoice[], visible: ReadonlySet<string>, ranges: SamplingRanges, deg: boolean): Scene3D {
  const plots: SampledPlot[] = [];
  for (let i = 0; i < choices.length; i++) {
    const choice = choices[i];
    if (visible.has(choice.id)) plots.push({ choice, data: sample(choice.item, ranges) });
  }
  const bounds = fit(plots, ranges);
  const bx = bounds.x, by = bounds.y, bz = bounds.z;
  const unit = (n: number, axis: Interval) => 2 * sliderFraction(n, axis[0], axis[1]) - 1;
  const layers = plots.map(({ choice: { id, item, color, label, text }, data }): SceneLayer => {
    const srcVerts = data.vertices;
    const vertices: Point3[] = new Array(srcVerts.length);
    for (let i = 0; i < srcVerts.length; i++) {
      const p = srcVerts[i];
      vertices[i] = [unit(p[0], bx), unit(p[1], by), unit(p[2], bz)];
    }
    const srcFaces = data.faces;
    const faces: SceneLayer['faces'] = new Array(srcFaces.length);
    if (srcFaces.length) {
      const base = parseInt(color.slice(1, 7), 16);
      const br = (base >> 16) & 255, bg = (base >> 8) & 255, bb = base & 255;
      for (let i = 0; i < srcFaces.length; i++) {
        const { corners, cell } = srcFaces[i];
        const z = (vertices[corners[0]][2] + vertices[corners[1]][2] + vertices[corners[2]][2] + vertices[corners[3]][2]) * 0.25;
        let r: number, g: number, b: number;
        if (z < 0) {
          const t = -0.53 * z;
          r = Math.round(br + (11 - br) * t);
          g = Math.round(bg + (21 - bg) * t);
          b = Math.round(bb + (55 - bb) * t);
        } else {
          const t = 0.28 * z;
          r = Math.round(br + (255 - br) * t);
          g = Math.round(bg + (255 - bg) * t);
          b = Math.round(bb + (255 - bb) * t);
        }
        faces[i] = { cell, corners, color: '#' + HEX[r] + HEX[g] + HEX[b] };
      }
    }
    return { id, label, text, color, type: item.type, vertices, faces, segments: data.segments };
  });
  const grid: Scene3D['grid'] = [];
  for (let i = -5; i <= 5; i++) {
    grid.push({ a: [-1, i / 5, -1], b: [1, i / 5, -1] }, { a: [i / 5, -1, -1], b: [i / 5, 1, -1] });
  }
  // Pin an off-screen zero to the nearest edge, rather than labelling the center of a translated domain as zero.
  const x = unit(0, bx), y = unit(0, by), z = unit(0, bz);
  const axes = ['x', 'y', 'z'].map((name, i) => {
    const axis = (v: number): Point3 => [i === 0 ? v : x, i === 1 ? v : y, i === 2 ? v : z];
    return { name, a: axis(-1.06), b: axis(1.06), label: axis(1.19) };
  });
  return { version: 1, angleUnit: deg ? 'deg' : 'rad', bounds, ranges, layers, grid, axes };
}

export function sceneLabels(scene: Scene3D): string[] {
  const deg = scene.angleUnit === 'deg';
  const brief = (n: number) => {
    const rounded = Number(n.toPrecision(4));
    return String(Number.isFinite(rounded) ? rounded : n).replace('-', '−');
  };
  const label = (name: string, [lo, hi]: Interval) => {
    const format = (n: number) => name === 't' && !deg ? piBound(n) ?? brief(n) : brief(n);
    const start = format(lo), end = format(hi);
    // Rounding a small interval far from zero can make both ends read as the same number.
    if (start === end) return name + ' ' + (lo + '…' + hi).replace(/-/g, '−');
    return name + ' ' + (lo === -hi ? '±' + end : start + '…' + end);
  };
  const { x, y, z } = scene.bounds;
  const labels = [label('x', x), label('y', y), label('z', z)];
  if (scene.layers.some((l) => l.type === 'curve')) labels.push(label('t', scene.ranges.t) + (deg ? '°' : ''));
  return labels;
}

export function sceneHint(scene: Scene3D): string {
  if (!scene.layers.length) return 'Choose a plot';
  return scene.layers.some((l) => l.vertices.length) ? 'Drag to rotate' : 'No real values in this range. Open Ranges to widen it.';
}

export function describeScene(scene: Scene3D, labels: string[]): string {
  const names = scene.layers.map(({ label, type }) => label.toLowerCase() === type ? label : label + ' ' + type);
  return ['3D graph', ...names, ...labels].join(', ');
}

export function legendRows(choices: readonly PlotChoice[], scene: Scene3D) {
  const visible = new Map(scene.layers.map((l) => [l.id, l]));
  return choices.map(({ id, label, item, example, text, color }, i) => {
    const layer = visible.get(id);
    const type = label.toLowerCase() === item.type ? '' : item.type;
    return {
      id, label, text, color, ink: contrastingInk(color), checked: !!layer,
      detail: layer && !layer.vertices.length ? 'No real values' : type,
      firstExample: example && !choices[i - 1]?.example,
      addLabel: example ? 'Add ' + label + ' to sheet' : undefined,
    };
  });
}
