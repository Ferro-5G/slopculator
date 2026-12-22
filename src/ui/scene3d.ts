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

// A sparse depth test for mixed scenes. Look up only the projected faces near a path or point,
// using the same two triangles as the hardware mesh. No pixel readback or resolution-sized buffer.
function depthTest(width: number, height: number, scale: number) {
  type Face = { points: XY[]; z: number[] };
  const bins: Face[][] = [];
  // The unit cube projects within sqrt(3) of its center on either axis.
  const binX = (x: number) => Math.floor(6 * (x - width / 2) / scale) + 12;
  const binY = (y: number) => Math.floor(6 * (y - height / 2) / scale) + 12;
  function add(points: XY[], z: number[]) {
    const [a, b, c, d] = points;
    const x0 = binX(Math.min(a[0], b[0], c[0], d[0])), x1 = binX(Math.max(a[0], b[0], c[0], d[0]));
    const y0 = binY(Math.min(a[1], b[1], c[1], d[1])), y1 = binY(Math.max(a[1], b[1], c[1], d[1]));
    const face = { points, z };
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) (bins[y * 24 + x] ??= []).push(face);
  }
  function behind(x: number, y: number, depth: number) {
    const faces = bins[binY(y) * 24 + binX(x)];
    if (!faces) return false;
    for (const { points, z } of faces) {
      const [ax, ay] = points[0], dx = x - ax, dy = y - ay;
      for (let i = 1; i <= 2; i++) {
        const ux = points[i][0] - ax, uy = points[i][1] - ay;
        const vx = points[i + 1][0] - ax, vy = points[i + 1][1] - ay;
        const det = ux * vy - vx * uy;
        if (Math.abs(det) < 1e-8) continue;
        const u = (dx * vy - dy * vx) / det, v = (ux * dy - uy * dx) / det;
        if (u < -1e-8 || v < -1e-8 || u + v > 1 + 1e-8) continue;
        if (depth + 1e-5 < z[0] * (1 - u - v) + z[i] * u + z[i + 1] * v) return true;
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
  for (const [i, j] of layer.segments) {
    const a = points[i], b = points[j];
    if (!depth) { lines.push({ a, b }); continue; }
    const dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy);
    const start = dot3(layer.vertices[i], eye), end = dot3(layer.vertices[j], eye);
    const count = clamp(Math.ceil(length / 2), 1, 512);
    const at = (k: number): XY => [a[0] + dx * k / count, a[1] + dy * k / count];
    let from = 0;
    for (let k = 0; k < count; k++) {
      const t = (k + 0.5) / count;
      if ((distance + t * length) % 13 < 6 || !depth.behind(a[0] + t * dx, a[1] + t * dy, start + t * (end - start))) continue;
      if (from < k) lines.push({ a: from ? at(from) : a, b: at(k) });
      from = k + 1;
    }
    if (from < count) lines.push({ a: from ? at(from) : a, b });
    distance += length;
  }
  return lines;
}

/** Project each vertex once. Software renderers sort all surfaces together. A depth buffer can do that work instead. */
export function projectScene(scene: Scene3D, view: OrbitView, width: number, height: number, projectFaces = true): ProjectedScene {
  const { right, up, eye, scale } = cameraFrame(view, width, height);
  const project = (p: Point3): XY => [width / 2 + scale * dot3(p, right), height / 2 - scale * dot3(p, up)];
  const grid = scene.grid.map(({ a, b }) => ({ a: project(a), b: project(b) }));
  const axes = scene.axes.map(({ name, a, b, label }) => ({ name, a: project(a), b: project(b), label: project(label) }));
  // Do not put the axis letters across the graph when a phone keyboard shrinks the preview.
  const labels = Math.min(width, height) < 136 ? [] : axes.filter(({ label: [x, y] }) => x > 10 && y > 10 && x < width - 10 && y < height - 10);
  const faces: ProjectedScene['faces'] = [], paths: ProjectedScene['paths'] = [];
  const mixed = scale > 0 && scene.layers.some((l) => l.faces.length) && scene.layers.some((l) => l.type !== 'surface' && l.vertices.length);
  const depth = mixed ? depthTest(width, height, scale) : undefined;
  const mesh = new Map<Point3, XY>();
  const meshPoint = (p: Point3) => {
    let xy = mesh.get(p);
    if (!xy) { xy = project(p); mesh.set(p, xy); }
    return xy;
  };
  if (depth) for (const layer of scene.layers) {
    if (!layer.faces.length) continue;
    const points = layer.vertices.map(projectFaces ? meshPoint : project);
    const depths = layer.vertices.map((p) => dot3(p, eye));
    for (const { corners } of layer.faces) depth.add(corners.map((i) => points[i]), corners.map((i) => depths[i]));
  }
  if (projectFaces) paintSurfaces(scene, eye, ({ points, color, wire }) => faces.push({ points: points.map(meshPoint), color, wire }));
  for (const layer of scene.layers) {
    if (layer.type === 'surface') continue;
    const points = layer.vertices.map(project);
    const lines = pathLines(layer, points, eye, depth);
    const tip = layer.type === 'curve' ? undefined : points.at(-1);
    if (layer.type === 'vector' && tip) {
      const head = vectorArrow(...points[0], ...tip);
      if (head) lines.push({ a: tip, b: head.left }, { a: tip, b: head.right });
    }
    const hollow = layer.type === 'point' && !!tip && !!depth?.behind(...tip, dot3(layer.vertices[0], eye));
    paths.push({ lines, color: layer.color, dot: tip, radius: layer.type === 'point' ? 6 : 2, hollow });
  }
  return { grid, axes, labels, faces, paths };
}
