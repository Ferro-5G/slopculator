import type { Point3, SpatialItem } from '../engine/document';
import type { Interval, SamplingRanges } from './viewer3d';
import { vectorArrow } from './plotmodel';
import { dot3, paintSurfaces } from './surfaceOrder';

export type Quad = readonly [number, number, number, number];
export type Segment = readonly [number, number];
type Edge<T> = { a: T; b: T };
type Axis<T> = Edge<T> & { name: string; label: T };

export interface SceneLayer {
  id: string;
  label: string;
  text: string;
  type: SpatialItem['type'];
  color: string;
  vertices: Point3[];
  faces: { cell: number; corners: Quad; color: string }[];
  segments: Segment[];
}

/** JSON data only. All vertices, guides and axes use one z-up box, with -1 and +1 at the bounds.
 * Face and segment indices are local to each layer. A vector points from vertex 0 to vertex 1. */
export interface Scene3D {
  version: 1;
  angleUnit: 'deg' | 'rad';
  ranges: SamplingRanges;
  bounds: { x: Interval; y: Interval; z: Interval };
  layers: SceneLayer[];
  grid: Edge<Point3>[];
  axes: Axis<Point3>[];
}

export const HOME_VIEW = { yaw: -0.65, pitch: 0.55, zoom: 1 };
export type OrbitView = typeof HOME_VIEW;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

export function orbit(view: OrbitView, dx: number, dy: number): OrbitView {
  return { ...view, yaw: view.yaw + dx / 110, pitch: clamp(view.pitch + dy / 120, -1.48, 1.48) };
}
export function zoom(view: OrbitView, by: number): OrbitView {
  return { ...view, zoom: clamp(view.zoom * by, 0.4, 4) };
}

export function cameraFrame(view: OrbitView, width: number, height: number) {
  const c = Math.cos(view.yaw), s = Math.sin(view.yaw), cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
  return {
    right: [c, -s, 0] as Point3,
    up: [s * sp, c * sp, cp] as Point3,
    eye: [-s * cp, -c * cp, sp] as Point3,
    scale: Math.min(width, height) * 0.28 * view.zoom,
  };
}

type XY = [number, number];
export interface ProjectedScene {
  faces: { points: XY[]; color: string; wire?: Segment[] }[];
  paths: { lines: Edge<XY>[]; color: string; dot?: XY; radius: number; hollow: boolean }[];
  grid: Edge<XY>[];
  axes: Axis<XY>[];
  labels: Axis<XY>[];
}

const DEPTH_BINS = 48;
const DEPTH_STRIDE = 17;

// A sparse depth test for mixed scenes. Uses flat typed arrays with AABB + max-depth early reject so
// software fallback and unit tests test only faces overlapping the path point in front of it.
function depthTest(width: number, height: number, scale: number, faceCount: number) {
  const bins: (number[] | undefined)[] = new Array(DEPTH_BINS * DEPTH_BINS);
  const data = new Float64Array(faceCount * DEPTH_STRIDE);
  let cursor = 0;
  const hw = width * 0.5, hh = height * 0.5;
  const invBin = 12 / scale;
  const binX = (x: number) => clamp(Math.floor((x - hw) * invBin) + 24, 0, DEPTH_BINS - 1);
  const binY = (y: number) => clamp(Math.floor((y - hh) * invBin) + 24, 0, DEPTH_BINS - 1);

  function add(
    x0: number, y0: number, z0: number,
    x1: number, y1: number, z1: number,
    x2: number, y2: number, z2: number,
    x3: number, y3: number, z3: number,
  ) {
    const minX = Math.min(x0, x1, x2, x3), maxX = Math.max(x0, x1, x2, x3);
    const minY = Math.min(y0, y1, y2, y3), maxY = Math.max(y0, y1, y2, y3);
    const maxZ = Math.max(z0, z1, z2, z3);
    const off = cursor;
    cursor += DEPTH_STRIDE;
    data[off] = minX - 1e-6; data[off + 1] = maxX + 1e-6;
    data[off + 2] = minY - 1e-6; data[off + 3] = maxY + 1e-6;
    data[off + 4] = maxZ;
    data[off + 5] = x0; data[off + 6] = y0; data[off + 7] = z0;
    data[off + 8] = x1; data[off + 9] = y1; data[off + 10] = z1;
    data[off + 11] = x2; data[off + 12] = y2; data[off + 13] = z2;
    data[off + 14] = x3; data[off + 15] = y3; data[off + 16] = z3;
    const bx0 = binX(minX), bx1 = binX(maxX);
    const by0 = binY(minY), by1 = binY(maxY);
    for (let y = by0; y <= by1; y++) {
      const row = y * DEPTH_BINS;
      for (let x = bx0; x <= bx1; x++) {
        const idx = row + x;
        let list = bins[idx];
        if (!list) { list = []; bins[idx] = list; }
        list.push(off);
      }
    }
  }

  function behind(x: number, y: number, depth: number) {
    const faces = bins[binY(y) * DEPTH_BINS + binX(x)];
    if (!faces) return false;
    const target = depth + 1e-5;
    for (let f = 0; f < faces.length; f++) {
      const o = faces[f];
      if (target >= data[o + 4]) continue;
      if (x < data[o] || x > data[o + 1] || y < data[o + 2] || y > data[o + 3]) continue;
      const ax = data[o + 5], ay = data[o + 6], az = data[o + 7];
      const dx = x - ax, dy = y - ay;
      // Triangle 1: (0, 1, 2)
      const u1x = data[o + 8] - ax, u1y = data[o + 9] - ay;
      const v1x = data[o + 11] - ax, v1y = data[o + 12] - ay;
      const det1 = u1x * v1y - v1x * u1y;
      if (Math.abs(det1) >= 1e-8) {
        const u = (dx * v1y - dy * v1x) / det1, v = (u1x * dy - u1y * dx) / det1;
        if (u >= -1e-8 && v >= -1e-8 && u + v <= 1 + 1e-8) {
          if (target < az * (1 - u - v) + data[o + 10] * u + data[o + 13] * v) return true;
        }
      }
      // Triangle 2: (0, 2, 3)
      const v2x = data[o + 14] - ax, v2y = data[o + 15] - ay;
      const det2 = v1x * v2y - v2x * v1y;
      if (Math.abs(det2) >= 1e-8) {
        const u = (dx * v2y - dy * v2x) / det2, v = (v1x * dy - v1y * dx) / det2;
        if (u >= -1e-8 && v >= -1e-8 && u + v <= 1 + 1e-8) {
          if (target < az * (1 - u - v) + data[o + 13] * u + data[o + 16] * v) return true;
        }
      }
    }
    return false;
  }
  return { add, behind };
}

/** Keep the hidden parts of a comparison visible as dashes. Carry the phase through adjacent segments. */
function pathLines(layer: SceneLayer, points: XY[], eye: Point3, depth?: ReturnType<typeof depthTest>) {
  const lines: Edge<XY>[] = [];
  let distance = 0;
  const ex = eye[0], ey = eye[1], ez = eye[2];
  for (let s = 0; s < layer.segments.length; s++) {
    const [i, j] = layer.segments[s];
    const a = points[i], b = points[j];
    if (!depth) { lines.push({ a, b }); continue; }
    const dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy);
    const vi = layer.vertices[i], vj = layer.vertices[j];
    const start = vi[0] * ex + vi[1] * ey + vi[2] * ez;
    const end = vj[0] * ex + vj[1] * ey + vj[2] * ez;
    const count = clamp(Math.ceil(length / 2), 1, 512);
    const invCount = 1 / count;
    const dDepth = end - start;
    let from = 0;
    for (let k = 0; k < count; k++) {
      const t = (k + 0.5) * invCount;
      if ((distance + t * length) % 13 < 6 || !depth.behind(a[0] + t * dx, a[1] + t * dy, start + t * dDepth)) continue;
      if (from < k) {
        const fa = from ? [a[0] + dx * from * invCount, a[1] + dy * from * invCount] as XY : a;
        lines.push({ a: fa, b: [a[0] + dx * k * invCount, a[1] + dy * k * invCount] });
      }
      from = k + 1;
    }
    if (from < count) {
      const fa = from ? [a[0] + dx * from * invCount, a[1] + dy * from * invCount] as XY : a;
      lines.push({ a: fa, b });
    }
    distance += length;
  }
  return lines;
}

/** Project each vertex once. Software renderers sort all surfaces together. A depth buffer can do that work instead. */
export function projectScene(
  scene: Scene3D,
  view: OrbitView,
  width: number,
  height: number,
  projectFaces = true,
  projectPaths = true,
): ProjectedScene {
  const { right, up, eye, scale } = cameraFrame(view, width, height);
  const hw = width * 0.5, hh = height * 0.5;
  const rx = right[0] * scale, ry = right[1] * scale;
  const ux = up[0] * scale, uy = up[1] * scale, uz = up[2] * scale;
  const ex = eye[0], ey = eye[1], ez = eye[2];
  const project = (p: Point3): XY => [hw + rx * p[0] + ry * p[1], hh - (ux * p[0] + uy * p[1] + uz * p[2])];

  const grid: Edge<XY>[] = new Array(scene.grid.length);
  for (let i = 0; i < scene.grid.length; i++) {
    const g = scene.grid[i];
    grid[i] = { a: project(g.a), b: project(g.b) };
  }
  const axes: Axis<XY>[] = new Array(scene.axes.length);
  for (let i = 0; i < scene.axes.length; i++) {
    const ax = scene.axes[i];
    axes[i] = { name: ax.name, a: project(ax.a), b: project(ax.b), label: project(ax.label) };
  }
  // Do not put the axis letters across the graph when a phone keyboard shrinks the preview.
  const labels = Math.min(width, height) < 136 ? [] : axes.filter(({ label: [x, y] }) => x > 10 && y > 10 && x < width - 10 && y < height - 10);
  const faces: ProjectedScene['faces'] = [], paths: ProjectedScene['paths'] = [];

  if (projectPaths) {
    let totalFaces = 0;
    let hasNonSurface = false;
    for (let l = 0; l < scene.layers.length; l++) {
      const layer = scene.layers[l];
      if (layer.faces.length) totalFaces += layer.faces.length;
      else if (layer.type !== 'surface' && layer.vertices.length) hasNonSurface = true;
    }
    const depth = scale > 0 && totalFaces > 0 && hasNonSurface ? depthTest(width, height, scale, totalFaces) : undefined;
    if (depth) {
      let scratch = new Float64Array(0);
      for (let l = 0; l < scene.layers.length; l++) {
        const layer = scene.layers[l];
        if (!layer.faces.length) continue;
        const vLen = layer.vertices.length;
        if (vLen * 3 > scratch.length) scratch = new Float64Array(vLen * 3);
        for (let i = 0; i < vLen; i++) {
          const p = layer.vertices[i];
          const o = i * 3;
          scratch[o] = hw + rx * p[0] + ry * p[1];
          scratch[o + 1] = hh - (ux * p[0] + uy * p[1] + uz * p[2]);
          scratch[o + 2] = ex * p[0] + ey * p[1] + ez * p[2];
        }
        for (let f = 0; f < layer.faces.length; f++) {
          const [c0, c1, c2, c3] = layer.faces[f].corners;
          const o0 = c0 * 3, o1 = c1 * 3, o2 = c2 * 3, o3 = c3 * 3;
          depth.add(
            scratch[o0], scratch[o0 + 1], scratch[o0 + 2],
            scratch[o1], scratch[o1 + 1], scratch[o1 + 2],
            scratch[o2], scratch[o2 + 1], scratch[o2 + 2],
            scratch[o3], scratch[o3 + 1], scratch[o3 + 2],
          );
        }
      }
    }
    for (let l = 0; l < scene.layers.length; l++) {
      const layer = scene.layers[l];
      if (layer.type === 'surface') continue;
      const points: XY[] = new Array(layer.vertices.length);
      for (let i = 0; i < layer.vertices.length; i++) points[i] = project(layer.vertices[i]);
      const lines = pathLines(layer, points, eye, depth);
      const tip = layer.type === 'curve' ? undefined : points.at(-1);
      if (layer.type === 'vector' && tip) {
        const head = vectorArrow(points[0][0], points[0][1], tip[0], tip[1]);
        if (head) lines.push({ a: tip, b: head.left }, { a: tip, b: head.right });
      }
      const hollow = layer.type === 'point' && !!tip && !!depth?.behind(tip[0], tip[1], dot3(layer.vertices[0], eye));
      paths.push({ lines, color: layer.color, dot: tip, radius: layer.type === 'point' ? 6 : 2, hollow });
    }
  }

  if (projectFaces) {
    paintSurfaces(scene, eye, ({ points, color, wire }) => {
      const out: XY[] = new Array(points.length);
      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        out[i] = [hw + rx * p[0] + ry * p[1], hh - (ux * p[0] + uy * p[1] + uz * p[2])];
      }
      faces.push({ points: out, color, wire });
    });
  }

  return { grid, axes, labels, faces, paths };
}
