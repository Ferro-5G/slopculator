import type { Point3 } from '../engine/document';
import type { Scene3D, Segment } from './scene3d';
import { SURFACE_STEPS } from './viewer3d';

export interface Patch {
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

type Cell =
  | { kind: 'one'; x: number; y: number; patch: Patch }
  | { kind: 'pair'; x: number; y: number; nx: number; ny: number; below: Patch; above: Patch }
  | { kind: 'bsp'; x: number; y: number; tree: Node };

interface Prepared {
  grid: (Cell | undefined)[] | null;
  cells: Cell[];
}

const cache = new WeakMap<Scene3D, Prepared>();
export const dot3 = (a: Point3, b: Point3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const minus = (a: Point3, b: Point3): Point3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

function normal([a, b, c]: Point3[]): Point3 {
  const x = b[0] - a[0], y = b[1] - a[1], z = b[2] - a[2];
  const u = c[0] - a[0], v = c[1] - a[1], w = c[2] - a[2];
  const nx = y * w - z * v, ny = z * u - x * w, nz = x * v - y * u;
  const length = Math.hypot(nx, ny, nz) || 1;
  return [nx / length, ny / length, nz / length];
}

function fragment(points: Point3[], color: string): Patch {
  const wire: Segment[] = [];
  const len = points.length;
  for (let i = 0; i < len; i++) {
    const j = i + 1 === len ? 0 : i + 1;
    const a = points[i], b = points[j];
    if (a[0] === b[0] || a[1] === b[1]) wire.push([i, j]);
  }
  return { points, color, wire };
}

// Split crossing faces once in world space. Both sides share the intersection vertices.
function partition(patches: Patch[]): Node {
  const pivot = patches[patches.length >> 1];
  const n = normal(pivot.points), origin = pivot.points[0];
  const nx = n[0], ny = n[1], nz = n[2];
  const ox = origin[0], oy = origin[1], oz = origin[2];
  const below: Patch[] = [], above: Patch[] = [], plane: Patch[] = [];
  for (let pIdx = 0; pIdx < patches.length; pIdx++) {
    const patch = patches[pIdx];
    if (patch === pivot) { plane.push(patch); continue; }
    const { points, color } = patch;
    const len = points.length;
    const distances = new Array<number>(len);
    let low = false, high = false;
    for (let i = 0; i < len; i++) {
      const p = points[i];
      const raw = nx * (p[0] - ox) + ny * (p[1] - oy) + nz * (p[2] - oz);
      const d = Math.abs(raw) < 1e-9 ? 0 : raw;
      distances[i] = d;
      if (d < 0) low = true;
      else if (d > 0) high = true;
    }
    if (!low || !high) {
      (low ? below : high ? above : plane).push(patch);
      continue;
    }
    const left: Point3[] = [], right: Point3[] = [];
    for (let i = 0; i < len; i++) {
      const j = i + 1 === len ? 0 : i + 1;
      const a = points[i], b = points[j], da = distances[i], db = distances[j];
      if (da <= 0) left.push(a);
      if (da >= 0) right.push(a);
      if (da * db >= 0) continue;
      const t = da / (da - db);
      const cut: Point3 = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2])];
      left.push(cut);
      right.push(cut);
    }
    below.push(fragment(left, color));
    above.push(fragment(right, color));
  }
  return { normal: n, plane, below: below.length ? partition(below) : undefined, above: above.length ? partition(above) : undefined };
}

function buildCell(list: Patch[]): Cell {
  const first = list[0].points;
  const x = first[0][0], y = first[0][1];
  if (list.length === 1) {
    const [a, b, c, d] = first;
    const twisted = Math.abs(dot3(normal(first), minus(d, a))) >= 1e-9;
    if (!twisted) return { kind: 'one', x, y, patch: list[0] };
    // Single twisted quad: skip BSP recursion and order the two triangles with one 2D dot product.
    const color = list[0].color;
    return {
      kind: 'pair',
      x,
      y,
      nx: c[1] - a[1],
      ny: -(c[0] - a[0]),
      below: fragment([a, c, d], color),
      above: fragment([a, b, c], color),
    };
  }
  // Even a single twisted quad can fold over itself and leave a hole when filled as one path.
  // Split along the GPU's diagonal first so triangles on opposite sides cannot split each other.
  let twisted = false;
  for (let i = 0; i < list.length; i++) {
    const pts = list[i].points;
    if (Math.abs(dot3(normal(pts), minus(pts[3], pts[0]))) >= 1e-9) { twisted = true; break; }
  }
  if (!twisted) return { kind: 'bsp', x, y, tree: partition(list) };
  const diagonal = minus(first[2], first[0]);
  const above: Patch[] = new Array(list.length);
  const below: Patch[] = new Array(list.length);
  for (let i = 0; i < list.length; i++) {
    const { points: [a, b, c, d], color } = list[i];
    above[i] = fragment([a, b, c], color);
    below[i] = fragment([a, c, d], color);
  }
  return {
    kind: 'bsp',
    x,
    y,
    tree: { normal: [diagonal[1], -diagonal[0], 0], plane: [], below: partition(below), above: partition(above) },
  };
}

function prepare(scene: Scene3D): Prepared {
  const n = SURFACE_STEPS;
  const size = n * n;
  let regular = true;
  const gridGroups: (Patch[] | undefined)[] = new Array(size);
  let extraGroups: Map<number, Patch[]> | null = null;
  for (let l = 0; l < scene.layers.length; l++) {
    const { vertices, faces } = scene.layers[l];
    for (let f = 0; f < faces.length; f++) {
      const { corners, color, cell } = faces[f];
      const patch: Patch = {
        points: [vertices[corners[0]], vertices[corners[1]], vertices[corners[2]], vertices[corners[3]]],
        color,
      };
      if (regular && cell >= 0 && cell < size && (cell | 0) === cell) {
        let list = gridGroups[cell];
        if (!list) { list = []; gridGroups[cell] = list; }
        list.push(patch);
      } else {
        if (regular) {
          regular = false;
          extraGroups = new Map();
          for (let k = 0; k < size; k++) if (gridGroups[k]) extraGroups.set(k, gridGroups[k]!);
        }
        let list = extraGroups!.get(cell);
        if (!list) { list = []; extraGroups!.set(cell, list); }
        list.push(patch);
      }
    }
  }
  const cells: Cell[] = [];
  if (regular) {
    const grid: (Cell | undefined)[] = new Array(size);
    for (let k = 0; k < size; k++) {
      const list = gridGroups[k];
      if (!list) continue;
      const cell = buildCell(list);
      grid[k] = cell;
      cells.push(cell);
    }
    return { grid, cells };
  }
  for (const list of extraGroups!.values()) cells.push(buildCell(list));
  return { grid: null, cells };
}

/** All surfaces share the x/y grid. A viewing ray crosses its cells in horizontal depth order.
 * Inside each cell, traverse a small binary space partition from the far side of each plane. */
export function paintSurfaces(scene: Scene3D, eye: Point3, draw: (patch: Patch) => void) {
  let prepared = cache.get(scene);
  if (!prepared) { prepared = prepare(scene); cache.set(scene, prepared); }
  const ex = eye[0], ey = eye[1], ez = eye[2];
  function paintNode(node: Node) {
    const n = node.normal;
    const forward = n[0] * ex + n[1] * ey + n[2] * ez >= 0;
    const far = forward ? node.below : node.above;
    const near = forward ? node.above : node.below;
    if (far) paintNode(far);
    for (let i = 0; i < node.plane.length; i++) draw(node.plane[i]);
    if (near) paintNode(near);
  }
  const emit = (cell: Cell) => {
    if (cell.kind === 'one') draw(cell.patch);
    else if (cell.kind === 'pair') {
      if (cell.nx * ex + cell.ny * ey >= 0) { draw(cell.below); draw(cell.above); }
      else { draw(cell.above); draw(cell.below); }
    } else paintNode(cell.tree);
  };
  if (prepared.grid) {
    // O(N) zero-allocation painter's traversal along the viewing ray's horizontal signs.
    const n = SURFACE_STEPS;
    const grid = prepared.grid;
    const jStart = ey >= 0 ? 0 : n - 1, jEnd = ey >= 0 ? n : -1, jStep = ey >= 0 ? 1 : -1;
    const iStart = ex >= 0 ? 0 : n - 1, iEnd = ex >= 0 ? n : -1, iStep = ex >= 0 ? 1 : -1;
    for (let j = jStart; j !== jEnd; j += jStep) {
      const row = j * n;
      for (let i = iStart; i !== iEnd; i += iStep) {
        const cell = grid[row + i];
        if (cell) emit(cell);
      }
    }
    return;
  }
  const ordered = prepared.cells.slice().sort((a, b) => (a.x - b.x) * ex + (a.y - b.y) * ey);
  for (let i = 0; i < ordered.length; i++) emit(ordered[i]);
}
