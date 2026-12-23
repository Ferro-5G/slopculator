import type { Point3 } from '../engine/document';
import type { Scene3D, Segment } from './scene3d';

interface Patch {
  points: Point3[];
  color: string;
  /** After clipping, only original grid edges get strokes. */
  wire?: Segment[];
}

interface Node {
  normal: Point3;
  plane: Patch[];
  below?: Node;
  above?: Node;
}

type Cell = { x: number; y: number; tree: Node };
const cache = new WeakMap<Scene3D, Cell[]>();
export const dot3 = (a: Point3, b: Point3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const minus = (a: Point3, b: Point3): Point3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

function normal([a, b, c]: Point3[]): Point3 {
  const [x, y, z] = minus(b, a), [u, v, w] = minus(c, a);
  const n: Point3 = [y * w - z * v, z * u - x * w, x * v - y * u];
  const length = Math.hypot(...n) || 1;
  return [n[0] / length, n[1] / length, n[2] / length];
}

function fragment(points: Point3[], color: string): Patch {
  const wire: Segment[] = [];
  points.forEach((a, i) => {
    const j = (i + 1) % points.length, b = points[j];
    if (a[0] === b[0] || a[1] === b[1]) wire.push([i, j]);
  });
  return { points, color, wire };
}

// Split crossing faces once in world space. Both sides share the intersection vertices.
function partition(patches: Patch[]): Node {
  const pivot = patches[patches.length >> 1];
  const n = normal(pivot.points), origin = pivot.points[0];
  const below: Patch[] = [], above: Patch[] = [], plane: Patch[] = [];
  for (const patch of patches) {
    if (patch === pivot) { plane.push(patch); continue; }
    const { points, color } = patch;
    const distances = points.map((p) => {
      const d = dot3(n, minus(p, origin));
      return Math.abs(d) < 1e-9 ? 0 : d;
    });
    const low = Math.min(...distances) < 0, high = Math.max(...distances) > 0;
    if (!low || !high) {
      (low ? below : high ? above : plane).push(patch);
      continue;
    }
    const left: Point3[] = [], right: Point3[] = [];
    points.forEach((a, i) => {
      const j = (i + 1) % points.length, b = points[j], da = distances[i], db = distances[j];
      if (da <= 0) left.push(a);
      if (da >= 0) right.push(a);
      if (da * db >= 0) return;
      const t = da / (da - db);
      const cut: Point3 = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2])];
      left.push(cut);
      right.push(cut);
    });
    below.push(fragment(left, color));
    above.push(fragment(right, color));
  }
  return { normal: n, plane, below: below.length ? partition(below) : undefined, above: above.length ? partition(above) : undefined };
}

function prepare(scene: Scene3D): Cell[] {
  const groups = new Map<number, Patch[]>();
  for (const { vertices, faces } of scene.layers) for (const { corners, color, cell } of faces) {
    const list = groups.get(cell) ?? [];
    list.push({ points: corners.map((i) => vertices[i]), color });
    groups.set(cell, list);
  }
  const cells: Cell[] = [];
  for (const list of groups.values()) {
    const [x, y] = list[0].points[0];
    // Even a single twisted quad can fold over itself and leave a hole when filled as one path.
    // Split along the GPU's diagonal first so triangles on opposite sides cannot split each other.
    const twisted = list.some(({ points }) => Math.abs(dot3(normal(points), minus(points[3], points[0]))) >= 1e-9);
    if (!twisted) {
      const tree: Node = list.length === 1 ? { normal: [0, 0, 1], plane: list } : partition(list);
      cells.push({ x, y, tree });
      continue;
    }
    const diagonal = minus(list[0].points[2], list[0].points[0]);
    const above = list.map(({ points: [a, b, c], color }) => fragment([a, b, c], color));
    const below = list.map(({ points: [a, , c, d], color }) => fragment([a, c, d], color));
    cells.push({ x, y, tree: { normal: [diagonal[1], -diagonal[0], 0], plane: [], below: partition(below), above: partition(above) } });
  }
  return cells;
}

/** All surfaces share the x/y grid. A viewing ray crosses its cells in horizontal depth order.
 * Inside each cell, traverse a small binary space partition from the far side of each plane. */
export function paintSurfaces(scene: Scene3D, eye: Point3, draw: (patch: Patch) => void) {
  let cells = cache.get(scene);
  if (!cells) { cells = prepare(scene); cache.set(scene, cells); }
  function paint(node: Node) {
    const forward = dot3(node.normal, eye) >= 0;
    const far = forward ? node.below : node.above, near = forward ? node.above : node.below;
    if (far) paint(far);
    for (const patch of node.plane) draw(patch);
    if (near) paint(near);
  }
  const ordered = cells.slice().sort((a, b) => (a.x - b.x) * eye[0] + (a.y - b.y) * eye[1]);
  for (const cell of ordered) paint(cell.tree);
}
