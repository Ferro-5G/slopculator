// Cascade, the column layout every front end shares on a narrow screen: a block is a pill only as wide as its line,
// a block that reads another steps right by how deep it sits, and wires drop straight down through the open canvas
// beside the stepped blocks, each in a lane of its own, taking the left margin only when no open lane exists. Pure
// data in and out; the platforms measure the blocks, then draw what this decides. No DOM here.
import { boundsOf, gutterLanes, stepDepths, wireKey, type Point, type Rect, type Wire } from './canvas';

/** The one corner radius blocks, the graph and the composer share. */
export const CASCADE_RADIUS = 22;

export interface CascadeOptions {
  /** Room left of the column for wires in the margin; the column's blocks start here. */
  margin: number;
  /** The column's width, from the margin to its right edge. */
  width: number;
  /** How far one step of depth moves a block right. Kept modest, so a line's text is never squeezed. */
  step: number;
  /** The deepest a block steps: deeper ones line up with it. */
  maxDepth: number;
  /** The narrowest a pill gets. */
  minW: number;
  /**
   * The widest a slider gets, as a share of the column: its track gives way, never its label, so every slider leaves
   * open canvas on its right for wires to fall through.
   */
  sliderMax?: number;
  /** Between two blocks. */
  gap: number;
  /** Above a block a tagged wire feeds, so the tag rides on that wire in open canvas while a slider is held. */
  tagGap: number;
  /** Between two wires side by side. */
  laneGap: number;
  /** How far a wire's end keeps in from a block's sides (its rounded ends). */
  inset: number;
  /** How far a wire passing a block keeps from it. */
  clear: number;
  /** How far apart the margin's lanes are, lane 0 nearest the blocks. */
  marginStep: number;
}

/** A phone's column. `width` is the platform's: its column, less the margin and the room on the right. */
export const CASCADE_PHONE: Omit<CascadeOptions, 'width'> = {
  margin: 18, step: 24, maxDepth: 2, minW: 132, sliderMax: 0.7, gap: 12, tagGap: 34, laneGap: 10, inset: 16, clear: 8, marginStep: 5,
};

/**
 * The desktop's sheet. Its cards run to the sheet's right edge, so a wire keeps to the space a stepped card leaves at its
 * left and turns into the card's side, where the phone's narrower pills let it drop straight down.
 */
export const CASCADE_SHEET = { step: 24, maxDepth: 3, inset: 12, turn: 8 };

/** A block in the column, in the column's order. `w`: as wide as its line would be with room to spare. */
export interface CascadeBlock {
  id: string;
  w: number;
  /** A graph, figure, chart, table or open line's steps: it spans the column and never steps. */
  span?: boolean;
  /** A slider: no wider than `sliderMax` of the column, unless its label needs more (`least`). */
  slider?: boolean;
  /** The narrowest it can be without squeezing its label: a slider's line with the least track. */
  least?: number;
}

/** How deep each block sits in the column (stepDepths): what it reads above it, plus one. */
export const cascadeDepths = stepDepths;

/**
 * Each block's place across the column: its width (its line's, between `minW` and the column's width; a spanning
 * block takes the whole width) and its left edge, `step` right for each level of depth up to `maxDepth`. A block too
 * wide for its step steps less, so the text keeps its room. `keep`: while a slider is held, the left edges blocks had
 * when it was pressed, so an answer changing width never moves a block sideways under the finger (a block runs no
 * further right than the column's edge).
 */
export function cascadeColumn(blocks: readonly CascadeBlock[], wires: readonly Wire[], opts: CascadeOptions, keep?: ReadonlyMap<string, number> | null): Map<string, { x: number; w: number; depth: number }> {
  const depths = cascadeDepths(blocks.filter((b) => !b.span).map((b) => b.id), wires);
  const out = new Map<string, { x: number; w: number; depth: number }>();
  for (const b of blocks) {
    if (b.span) { out.set(b.id, { x: opts.margin, w: opts.width, depth: 0 }); continue; }
    const cap = b.slider && opts.sliderMax ? Math.max(opts.sliderMax * opts.width, b.least ?? 0) : opts.width;
    const w = Math.round(Math.min(opts.width, cap, Math.max(opts.minW, b.w)));
    const depth = Math.min(depths.get(b.id) ?? 0, opts.maxDepth);
    const kept = keep?.get(b.id);
    if (kept !== undefined) out.set(b.id, { x: kept, w: Math.min(w, opts.margin + opts.width - kept), depth });
    else out.set(b.id, { x: opts.margin + Math.min(depth * opts.step, opts.width - w), w, depth });
  }
  return out;
}

/**
 * The room above each block in the column's order: `tagGap` above a block a tagged wire from anywhere feeds, so the
 * wire's last run is long enough to carry its tag, else `gap`; none above the first. `tagged` says which wires carry
 * a tag (by default every wire with a name).
 */
export function cascadeGaps(ids: readonly string[], wires: readonly Wire[], opts: Pick<CascadeOptions, 'gap' | 'tagGap'>, tagged: (w: Wire) => boolean = (w) => !!w.name): Map<string, number> {
  const inCol = new Set(ids);
  const fed = new Set(wires.filter((w) => w.from !== w.to && inCol.has(w.from) && inCol.has(w.to) && tagged(w)).map((w) => w.to));
  return new Map(ids.map((id, k) => [id, k === 0 ? 0 : fed.has(id) ? opts.tagGap : opts.gap]));
}

/** Stacks the column from `top`: each block's top edge, with its gap above it (cascadeGaps). */
export function cascadeStack(blocks: readonly { id: string; h: number }[], gaps: ReadonlyMap<string, number>, top = 0): Map<string, number> {
  const out = new Map<string, number>();
  let y = top;
  for (const b of blocks) {
    y += gaps.get(b.id) ?? 0;
    out.set(b.id, y);
    y += b.h;
  }
  return out;
}

/** A wire's way down the column: square points from its source to the block it feeds. */
export interface CascadeRoute {
  points: Point[];
  /**
   * `open`: down through open canvas from the source's foot, beside the blocks it passes, straight into the target's
   * top or across the gap above it first. `right`: out of the source's right end, down the open canvas on the right and
   * into the target from above. `margin`: by the left margin, the last resort, in lane `lane` (0 nearest the blocks).
   */
  kind: 'open' | 'right' | 'margin';
  lane?: number;
}

export interface CascadeWireOptions extends Pick<CascadeOptions, 'margin' | 'laneGap' | 'inset' | 'clear' | 'marginStep'> {
  /** The column's width: routes on the right stay inside it. */
  width?: number;
  /** Blocks whose wires leave and enter at their left edge (a state drawn inside the chart's block). */
  side?: ReadonlySet<string>;
  /** Where a wire leaves its block's left edge, when not halfway down its first line (a readout's port). */
  outY?: (w: Wire) => number | undefined;
  /** More that wires go round: an open line's steps. */
  obstacles?: readonly Rect[];
}

/** Where a wire meets a block's left edge: halfway down its first line. */
const sideY = (r: Rect): number => r.y + Math.min(r.h / 2, 24);

/**
 * Every wire's route down the column, from where the blocks are (`rects`, in the column's coordinates), shortest
 * first. A wire drops straight down from the upper block's foot to the lower one's top through a lane open between
 * them, keeping `clear` from every block it passes: on their right, or on the left of a stepped block no margin wire
 * meets. Else it goes by the open canvas on the right: out of the source's right end, down a lane just right of the
 * widest block it passes, into the target from above inside its span. Lanes keep `laneGap` apart wherever they run
 * side by side, shorter spans nearest the blocks, and no route crosses one placed before it. Only a wire with neither,
 * from a readout's port, or to or from a `side` block goes by the left margin, in a lane of its own there
 * (gutterLanes): nested spans take outer lanes, so margin wires don't cross either.
 */
export function cascadeWires(rects: ReadonlyMap<string, Rect>, wires: readonly Wire[], opts: CascadeWireOptions): Map<string, CascadeRoute> {
  // A lane may pass a block on its left only when no margin wire meets that block: the margin's run into it would
  // cross the lane. Which blocks those are depends on the lanes, so route until it settles.
  const shut = new Set<string>(opts.side ?? []);
  for (let round = 0; ; round++) {
    const { routes, ends, passedLeft } = routeOnce(rects, wires, opts, shut);
    const grow = [...ends].filter((id) => !shut.has(id) && passedLeft.has(id));
    if (!grow.length || round >= 6) return routes;
    for (const id of grow) shut.add(id);
  }
}

type Lanes = { x: number; y0: number; y1: number }[];
/** Where a wire can go when no straight lane is open: the open canvas on the right, left of stepped blocks, or the margin. */
type Page = 'R' | 'M' | 'L';

interface VSeg { x: number; y0: number; y1: number; end0x: number; end0y: number; end1x: number; end1y: number }
interface HSeg { y: number; x0: number; x1: number; p0x: number; p0y: number; end0x: number; end0y: number; end1x: number; end1y: number }

const BUCKET_H = 128;

interface SpatialIndex {
  clash: (x: number, y0: number, y1: number) => boolean;
  conflicts: (pts: readonly Point[]) => boolean;
  addLane: (l: { x: number; y0: number; y1: number }) => void;
  addRoute: (pts: readonly Point[]) => void;
  laneXs: Set<number>;
  placedXs: Set<number>;
}

function createSpatialIndex(laneGap: number): SpatialIndex {
  const laneBuckets = new Map<number, { x: number; y0: number; y1: number }[]>();
  const vSegBuckets = new Map<number, VSeg[]>();
  const hSegBuckets = new Map<number, HSeg[]>();
  const laneXs = new Set<number>();
  const placedXs = new Set<number>();

  const addLane = (l: { x: number; y0: number; y1: number }) => {
    laneXs.add(l.x + laneGap);
    const b0 = Math.floor(l.y0 / BUCKET_H), b1 = Math.floor(l.y1 / BUCKET_H);
    for (let b = b0; b <= b1; b++) {
      let arr = laneBuckets.get(b);
      if (!arr) { arr = []; laneBuckets.set(b, arr); }
      arr.push(l);
    }
  };

  const clash = (x: number, y0: number, y1: number): boolean => {
    const b0 = Math.floor(y0 / BUCKET_H), b1 = Math.floor(y1 / BUCKET_H);
    for (let b = b0; b <= b1; b++) {
      const arr = laneBuckets.get(b);
      if (!arr) continue;
      for (let i = 0; i < arr.length; i++) {
        const l = arr[i];
        if (l.y0 < y1 && y0 < l.y1 && Math.abs(l.x - x) < laneGap) return true;
      }
    }
    return false;
  };

  const addRoute = (pts: readonly Point[]) => {
    if (pts.length < 2) return;
    const end0 = pts[0], end1 = pts[pts.length - 1];
    for (let i = 0; i < pts.length; i++) placedXs.add(pts[i].x);
    for (let i = 1; i < pts.length; i++) {
      const p0 = pts[i - 1], p1 = pts[i];
      if (p0.x === p1.x) {
        const y0 = Math.min(p0.y, p1.y), y1 = Math.max(p0.y, p1.y);
        const seg: VSeg = { x: p0.x, y0, y1, end0x: end0.x, end0y: end0.y, end1x: end1.x, end1y: end1.y };
        const b0 = Math.floor(y0 / BUCKET_H), b1 = Math.floor(y1 / BUCKET_H);
        for (let b = b0; b <= b1; b++) {
          let arr = vSegBuckets.get(b);
          if (!arr) { arr = []; vSegBuckets.set(b, arr); }
          arr.push(seg);
        }
      } else if (p0.y === p1.y) {
        const x0 = Math.min(p0.x, p1.x), x1 = Math.max(p0.x, p1.x);
        const seg: HSeg = { y: p0.y, x0, x1, p0x: p0.x, p0y: p0.y, end0x: end0.x, end0y: end0.y, end1x: end1.x, end1y: end1.y };
        const b = Math.floor(p0.y / BUCKET_H);
        let arr = hSegBuckets.get(b);
        if (!arr) { arr = []; hSegBuckets.set(b, arr); }
        arr.push(seg);
      }
    }
  };

  const conflicts = (pts: readonly Point[]): boolean => {
    if (pts.length < 2) return false;
    const end0 = pts[0], end1 = pts[pts.length - 1];
    const sharedPts = (x: number, y: number) => (x === end0.x && y === end0.y) || (x === end1.x && y === end1.y);
    for (let i = 1; i < pts.length; i++) {
      const p0 = pts[i - 1], p1 = pts[i];
      if (p0.x === p1.x) {
        const x = p0.x, y0 = Math.min(p0.y, p1.y), y1 = Math.max(p0.y, p1.y);
        const b0 = Math.floor(y0 / BUCKET_H), b1 = Math.floor(y1 / BUCKET_H);
        for (let b = b0; b <= b1; b++) {
          const arr = hSegBuckets.get(b);
          if (!arr) continue;
          for (let j = 0; j < arr.length; j++) {
            const h = arr[j];
            if (h.y > y0 && h.y < y1 && x > h.x0 && x < h.x1) {
              const sharedO = (x === h.end0x && h.y === h.end0y) || (x === h.end1x && h.y === h.end1y);
              if (!sharedO || !sharedPts(x, h.y)) return true;
            }
          }
        }
      } else if (p0.y === p1.y) {
        const y = p0.y, x0 = Math.min(p0.x, p1.x), x1 = Math.max(p0.x, p1.x);
        const vb = vSegBuckets.get(Math.floor(y / BUCKET_H));
        if (vb) {
          for (let j = 0; j < vb.length; j++) {
            const v = vb[j];
            if (y > v.y0 && y < v.y1 && v.x > x0 && v.x < x1) {
              const sharedO = (v.x === v.end0x && y === v.end0y) || (v.x === v.end1x && y === v.end1y);
              if (!sharedO || !sharedPts(v.x, y)) return true;
            }
          }
        }
        const hb0 = Math.floor((y - 3) / BUCKET_H), hb1 = Math.floor((y + 3) / BUCKET_H);
        for (let b = hb0; b <= hb1; b++) {
          const arr = hSegBuckets.get(b);
          if (!arr) continue;
          for (let j = 0; j < arr.length; j++) {
            const h = arr[j];
            if (Math.abs(y - h.y) >= 3) continue;
            const shared = p0.x === h.p0x && p0.y === h.p0y;
            if (!shared && x0 < h.x1 - 1 && h.x0 < x1 - 1) return true;
          }
        }
      }
    }
    return false;
  };

  return { clash, conflicts, addLane, addRoute, laneXs, placedXs };
}

interface BlockIndex {
  byY: readonly (readonly [string, Rect])[];
  prefMaxY: Float64Array;
  byEnd: readonly (readonly [string, Rect])[];
}

function buildBlockIndex(entries: readonly (readonly [string, Rect])[]): BlockIndex {
  const byY = [...entries].sort((p, q) => p[1].y - q[1].y);
  const prefMaxY = new Float64Array(byY.length);
  let maxEnd = -Infinity;
  for (let i = 0; i < byY.length; i++) {
    const end = byY[i][1].y + byY[i][1].h;
    if (end > maxEnd) maxEnd = end;
    prefMaxY[i] = maxEnd;
  }
  const byEnd = [...entries].sort((p, q) => (p[1].y + p[1].h) - (q[1].y + q[1].h));
  return { byY, prefMaxY, byEnd };
}

function queryBlocks(idx: BlockIndex, y0: number, y1: number, skipA: string, skipB: string): (readonly [string, Rect])[] {
  const { byY, prefMaxY } = idx;
  let lo = 0, hi = byY.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (byY[mid][1].y < y1) lo = mid + 1;
    else hi = mid;
  }
  const out: (readonly [string, Rect])[] = [];
  for (let i = lo - 1; i >= 0; i--) {
    if (prefMaxY[i] <= y0) break;
    const e = byY[i];
    if (e[1].y + e[1].h > y0 && e[0] !== skipA && e[0] !== skipB) out.push(e);
  }
  return out;
}

function fastGapTop(a: Rect, b: Rect, idx: BlockIndex, skipA: string, skipB: string): number {
  const { byEnd } = idx;
  let lo = 0, hi = byEnd.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (byEnd[mid][1].y + byEnd[mid][1].h <= b.y) lo = mid + 1;
    else hi = mid;
  }
  let top = a.y + a.h;
  for (let i = lo - 1; i >= 0; i--) {
    const e = byEnd[i];
    const end = e[1].y + e[1].h;
    if (end <= top) break;
    if (e[0] !== skipA && e[0] !== skipB) { top = end; break; }
  }
  return top;
}

function routeOnce(rects: ReadonlyMap<string, Rect>, wires: readonly Wire[], opts: CascadeWireOptions, shut: ReadonlySet<string>): { routes: Map<string, CascadeRoute>; ends: Set<string>; passedLeft: Set<string> } {
  const out = new Map<string, CascadeRoute>();
  const spatial = createSpatialIndex(opts.laneGap);
  const ends = new Set<string>(), passedLeft = new Set<string>();
  const allEntries: (readonly [string, Rect])[] = [...rects.entries(), ...(opts.obstacles ?? []).map((r) => ['', r] as const)];
  const blockIdx = buildBlockIndex(allEntries);
  const right = opts.width === undefined ? Infinity : opts.margin + opts.width;
  const live = wires.filter((w) => w.from !== w.to && rects.has(w.from) && rects.has(w.to));
  // Each block's place down the column, for which wires' spans nest and which interleave.
  const ranked = [...rects.entries()].sort((p, q) => p[1].y - q[1].y || p[1].x - q[1].x).map(([id]) => id);
  const rank = new Map(ranked.map((id, k) => [id, k]));
  const spanOf = (w: Wire) => { const i = rank.get(w.from)!, j = rank.get(w.to)!; return { lo: Math.min(i, j), hi: Math.max(i, j) }; };
  const gapOf = (w: Wire) => {
    const a = rects.get(w.from)!, b = rects.get(w.to)!;
    return Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h);
  };
  // The shortest drops first: wires between neighbours take the lanes they must have before longer ones pick theirs,
  // and the lanes nearest the blocks.
  const sorted = live.map((w, k) => ({ w, k })).sort((p, q) => gapOf(p.w) - gapOf(q.w) || p.k - q.k).map((e) => e.w);
  /** Wires with no straight lane, and the pages each can take. */
  const rest: { w: Wire; key: string; can: Set<Page> }[] = [];
  /** Straight wires that pass a block, and the page they pass it on. */
  const passers: { span: { lo: number; hi: number }; page: Page }[] = [];

  // 1. Straight down, foot to top, through a lane open between them. It keeps `clear` from every block it passes: on
  // their right, or on the left of a stepped block no margin wire meets.
  for (const w of sorted) {
    const key = wireKey(w);
    const a = rects.get(w.from)!, b = rects.get(w.to)!;
    const down = a.y <= b.y;
    const up = down ? a : b, low = down ? b : a;
    const y0 = up.y + up.h, y1 = low.y;
    if (opts.outY?.(w) !== undefined || w.fromPort || opts.side?.has(w.from) || opts.side?.has(w.to) || y1 <= y0) { rest.push({ w, key, can: new Set(['L']) }); continue; }
    const lo = Math.max(up.x, low.x) + opts.inset;
    const hi = Math.min(up.x + up.w, low.x + low.w) - opts.inset;
    const beside = queryBlocks(blockIdx, y0, y1, w.from, w.to);
    const blocked = beside.map(([id, r]) => ({ x0: id && shut.has(id) ? -Infinity : r.x - opts.clear, x1: r.x + r.w + opts.clear }));
    const ok = (x: number) => x >= lo && x <= hi && !blocked.some((k) => x > k.x0 && x < k.x1) && !spatial.clash(x, y0, y1)
      && !spatial.conflicts([{ x, y: y0 }, { x, y: y1 }]);
    const xs: number[] = [lo];
    for (let i = 0; i < blocked.length; i++) if (blocked[i].x1 >= lo && blocked[i].x1 <= hi) xs.push(blocked[i].x1);
    for (const lx of spatial.laneXs) if (lx >= lo && lx <= hi) xs.push(lx);
    xs.sort((p, q) => p - q);
    let x: number | undefined;
    for (let i = 0; i < xs.length; i++) {
      if (i > 0 && xs[i] === xs[i - 1]) continue;
      if (ok(xs[i])) { x = xs[i]; break; }
    }
    if (x === undefined) {
      const can = new Set<Page>(['L']);
      if (down && rightBaseFast(a, b, blockIdx, w.from, w.to, opts) <= right) can.add('R');
      if (down && innerRangeFast(a, b, blockIdx, w.from, w.to, opts)) can.add('M');
      rest.push({ w, key, can });
      continue;
    }
    const lx = Math.round(x);
    let left = false, onRight = false;
    for (const [id, r] of beside) {
      if (lx < r.x) { left = true; if (id) passedLeft.add(id); } else onRight = true;
    }
    if (left || onRight) passers.push({ span: spanOf(w), page: left ? 'M' : 'R' });
    spatial.addLane({ x: lx, y0, y1 });
    const top = { x: lx, y: y0 }, foot = { x: lx, y: y1 };
    const pts = down ? [top, foot] : [foot, top];
    spatial.addRoute(pts);
    out.set(key, { kind: 'open', points: pts });
  }

  // 2. Each of the rest takes a page. Two wires on one page whose spans interleave cross, and a wire left of the
  // stepped blocks crosses a margin wire into a block it passes; the pages are chosen for the fewest such meetings,
  // then the right before the open canvas on the left, and the margin last (every choice tried when few wires need
  // one, else one at a time).
  const R = rest.length;
  const pages: Page[] = ['R', 'M', 'L'];
  const PAGE_ID: Record<Page, number> = { R: 0, M: 1, L: 2 };
  const PAGE_COST_ARR = [0, 1, 3];
  const sLo = new Int32Array(R), sHi = new Int32Array(R);
  const e0 = new Int32Array(R), e1 = new Int32Array(R);
  const canMask = new Uint8Array(R);
  for (let i = 0; i < R; i++) {
    const sp = spanOf(rest[i].w);
    sLo[i] = sp.lo; sHi[i] = sp.hi;
    e0[i] = rank.get(rest[i].w.from)!;
    e1[i] = rank.get(rest[i].w.to)!;
    let mask = 0;
    if (rest[i].can.has('R')) mask |= 1;
    if (rest[i].can.has('M')) mask |= 2;
    if (rest[i].can.has('L')) mask |= 4;
    canMask[i] = mask;
  }
  const P = passers.length;
  const pLo = new Int32Array(P), pHi = new Int32Array(P), pPage = new Uint8Array(P);
  for (let i = 0; i < P; i++) {
    pLo[i] = passers[i].span.lo;
    pHi[i] = passers[i].span.hi;
    pPage[i] = PAGE_ID[passers[i].page];
  }
  let bestIds = new Uint8Array(R);
  for (let i = 0; i < R; i++) bestIds[i] = (canMask[i] & 1) ? 0 : (canMask[i] & 2) ? 1 : 2;

  if (R <= 9) {
    const cost = (pick: Uint8Array) => {
      let c = 0;
      for (let i = 0; i < R; i++) {
        const pi = pick[i];
        c += PAGE_COST_ARR[pi];
        const ilo = sLo[i], ihi = sHi[i], ie0 = e0[i], ie1 = e1[i];
        for (let k = 0; k < P; k++) {
          const pp = pPage[k], plo = pLo[k], phi = pHi[k];
          if (pp === pi && ((ilo < plo && plo < ihi && ihi < phi) || (plo < ilo && ilo < phi && phi < ihi))) c += 100;
          if (pp === 1 && pi === 2 && ((plo < ie0 && ie0 < phi) || (plo < ie1 && ie1 < phi))) c += 100;
        }
        for (let j = 0; j < i; j++) {
          const pj = pick[j], jlo = sLo[j], jhi = sHi[j];
          if (pi === pj && ((ilo < jlo && jlo < ihi && ihi < jhi) || (jlo < ilo && ilo < jhi && jhi < ihi))) c += 100;
          if (pi === 1 && pj === 2 && ((ilo < e0[j] && e0[j] < ihi) || (ilo < e1[j] && e1[j] < ihi))) c += 100;
          if (pj === 1 && pi === 2 && ((jlo < ie0 && ie0 < jhi) || (jlo < ie1 && ie1 < jhi))) c += 100;
        }
      }
      return c;
    };
    let bestCost = cost(bestIds);
    const pick = new Uint8Array(R);
    const walk = (i: number) => {
      if (i === R) { const c = cost(pick); if (c < bestCost) { bestCost = c; bestIds = new Uint8Array(pick); } return; }
      const mask = canMask[i];
      for (let p = 0; p < 3; p++) if (mask & (1 << p)) { pick[i] = p; walk(i + 1); }
    };
    walk(0);
  } else {
    // Incremental O(R + P) per wire x page: changing bestIds[i] only changes terms involving i.
    const termCost = (i: number, pi: number): number => {
      let c = PAGE_COST_ARR[pi];
      const ilo = sLo[i], ihi = sHi[i], ie0 = e0[i], ie1 = e1[i];
      for (let k = 0; k < P; k++) {
        const pp = pPage[k], plo = pLo[k], phi = pHi[k];
        if (pp === pi && ((ilo < plo && plo < ihi && ihi < phi) || (plo < ilo && ilo < phi && phi < ihi))) c += 100;
        if (pp === 1 && pi === 2 && ((plo < ie0 && ie0 < phi) || (plo < ie1 && ie1 < phi))) c += 100;
      }
      for (let j = 0; j < R; j++) {
        if (j === i) continue;
        const pj = bestIds[j], jlo = sLo[j], jhi = sHi[j];
        if (pi === pj && ((ilo < jlo && jlo < ihi && ihi < jhi) || (jlo < ilo && ilo < jhi && jhi < ihi))) c += 100;
        if (pi === 1 && pj === 2 && ((ilo < e0[j] && e0[j] < ihi) || (ilo < e1[j] && e1[j] < ihi))) c += 100;
        if (pj === 1 && pi === 2 && ((jlo < ie0 && ie0 < jhi) || (jlo < ie1 && ie1 < jhi))) c += 100;
      }
      return c;
    };
    for (let i = 0; i < R; i++) {
      const mask = canMask[i];
      let bestP = bestIds[i];
      let bestC = termCost(i, bestP);
      for (let p = 0; p < 3; p++) {
        if (!(mask & (1 << p)) || p === bestP) continue;
        const tc = termCost(i, p);
        if (tc < bestC) { bestC = tc; bestP = p; }
      }
      bestIds[i] = bestP;
    }
  }
  const page = new Map(rest.map((r, i) => [r.key, pages[bestIds[i]]]));

  // 3. The open canvas, shortest first: on the right (nearest the blocks first), then left of the stepped blocks
  // (nearest them first). A wire with no way there clear of the routes before it takes the way that crosses least.
  const margin: { key: string; a: Rect; b: Rect; fy: number; ty: number }[] = [];
  // Every wire gets its assigned way first; only then do the ones left over try the other open way, before the margin.
  const done = new Set<string>();
  const left: typeof rest = [];
  const take = (r: (typeof rest)[number], got: 'R' | 'M'): boolean => {
    const a = rects.get(r.w.from)!, b = rects.get(r.w.to)!;
    const route = got === 'R'
      ? rightRoute(a, b, blockIdx, r.w.from, r.w.to, opts, right, spatial, true) ?? rightRoute(a, b, blockIdx, r.w.from, r.w.to, opts, right, spatial, false)
      : innerRoute(a, b, blockIdx, r.w.from, r.w.to, opts, spatial, true) ?? innerRoute(a, b, blockIdx, r.w.from, r.w.to, opts, spatial, false);
    if (!route) return false;
    page.set(r.key, got);
    for (const seg of route.lanes) spatial.addLane(seg);
    spatial.addRoute(route.points);
    if (got === 'M') for (const [id] of queryBlocks(blockIdx, a.y + a.h, b.y, r.w.from, r.w.to)) if (id) passedLeft.add(id);
    out.set(r.key, { kind: got === 'R' ? 'right' : 'open', points: route.points });
    done.add(r.key);
    return true;
  };
  for (const which of ['R', 'M'] as const) for (const r of rest) {
    if (page.get(r.key) !== which || done.has(r.key)) continue;
    if (!take(r, which)) left.push(r);
  }
  for (const r of left) {
    const other = page.get(r.key) === 'R' ? 'M' : 'R';
    if (!(r.can.has(other) && take(r, other))) page.set(r.key, 'L');
  }
  // 4. The left margin, the last resort: lanes by the wires' spans down it, as a phone's gutter always took them.
  for (const r of rest) {
    if (page.get(r.key) !== 'L') continue;
    const a = rects.get(r.w.from)!, b = rects.get(r.w.to)!;
    margin.push({ key: r.key, a, b, fy: opts.outY?.(r.w) ?? sideY(a), ty: sideY(b) });
    ends.add(r.w.from).add(r.w.to);
  }
  const order = [...new Set(margin.flatMap((m) => [m.fy, m.ty]))].sort((p, q) => p - q).map(String);
  const laneOf = gutterLanes(margin.map((m) => ({ from: String(m.fy), to: String(m.ty), name: m.key })), order);
  for (const m of margin) {
    const lane = laneOf.get(wireKey({ from: String(m.fy), to: String(m.ty) })) ?? 0;
    const lx = Math.max(2, opts.margin - Math.min(10, Math.round(opts.margin * 0.45)) - lane * opts.marginStep);
    out.set(m.key, { kind: 'margin', lane, points: [{ x: m.a.x, y: m.fy }, { x: lx, y: m.fy }, { x: lx, y: m.ty }, { x: m.b.x, y: m.ty }] });
  }
  return { routes: out, ends, passedLeft };
}

/** The nearest a right lane from `a` down to `b` can be: just right of `a` and the widest block it passes. */
function rightBaseFast(a: Rect, b: Rect, idx: BlockIndex, skipA: string, skipB: string, opts: CascadeWireOptions): number {
  const fy = sideY(a);
  let maxR = a.x + a.w;
  const passing = queryBlocks(idx, fy, b.y, skipA, skipB);
  for (let i = 0; i < passing.length; i++) {
    const r = passing[i][1];
    if (r.x + r.w > maxR) maxR = r.x + r.w;
  }
  return maxR + opts.clear;
}

/** Where a lane out of `a`'s foot can run left of every block it passes on the way to `b`, or null for nowhere. */
function innerRangeFast(a: Rect, b: Rect, idx: BlockIndex, skipA: string, skipB: string, opts: CascadeWireOptions): { lo: number; hi: number } | null {
  const y0 = a.y + a.h;
  const passing = queryBlocks(idx, y0, b.y, skipA, skipB);
  if (!passing.length) return null;
  const lo = a.x + opts.inset;
  let hi = a.x + a.w - opts.inset;
  for (let i = 0; i < passing.length; i++) {
    const left = passing[i][1].x - opts.clear;
    if (left < hi) hi = left;
  }
  return hi >= lo ? { lo, hi } : null;
}

/**
 * Into `b` from above: straight down when the lane is over it, else down to the gap above it, across, and in. The
 * points from where the lane starts, or null when every way runs into a lane (or, `strict`, a route) already placed.
 */
function enterFromAbove(start: Point[], lx: number, b: Rect, top: number, opts: CascadeWireOptions,
  spatial: SpatialIndex, strict: boolean): { points: Point[]; lanes: Lanes } | null {
  const y0 = start[start.length - 1].y;
  if (lx >= b.x + opts.inset && lx <= b.x + b.w - opts.inset) {
    if (spatial.clash(lx, y0, b.y)) return null;
    const pts = [...start, { x: lx, y: b.y }];
    return !strict || !spatial.conflicts(pts) ? { points: pts, lanes: [{ x: lx, y0, y1: b.y }] } : null;
  }
  // Across from the lane's side: the nearest point inside b first.
  const fromLeft = lx < b.x + opts.inset;
  const txs: number[] = [];
  for (let k = 0; k < 6; k++) {
    const tx = fromLeft ? b.x + opts.inset + k * opts.laneGap : b.x + b.w - opts.inset - k * opts.laneGap;
    if (tx >= b.x + opts.inset && tx <= b.x + b.w - opts.inset) txs.push(Math.round(tx));
  }
  for (let jy = Math.round(b.y - Math.min(8, (b.y - top) / 2)); jy > top + 3; jy -= 5) {
    if (spatial.clash(lx, y0, jy)) continue;
    for (const tx of txs) {
      if (spatial.clash(tx, jy, b.y)) continue;
      const pts = [...start, { x: lx, y: jy }, { x: tx, y: jy }, { x: tx, y: b.y }];
      if (!strict || !spatial.conflicts(pts)) return { points: pts, lanes: [{ x: lx, y0, y1: jy }, { x: tx, y0: jy, y1: b.y }] };
    }
  }
  return null;
}

/**
 * A wire's way down the open canvas on the right, from `a` above to `b` below: out of `a`'s right end, down a lane
 * just right of the widest block it passes, inside the column (`right`), and into `b` from above.
 */
function rightRoute(a: Rect, b: Rect, idx: BlockIndex, skipA: string, skipB: string, opts: CascadeWireOptions, right: number,
  spatial: SpatialIndex, strict: boolean): { points: Point[]; lanes: Lanes } | null {
  const fy = Math.round(sideY(a));
  const base = rightBaseFast(a, b, idx, skipA, skipB, opts);
  const top = fastGapTop(a, b, idx, skipA, skipB);
  const xs: number[] = [];
  if (base <= right) xs.push(base);
  for (const px of spatial.placedXs) {
    const cand = px + opts.laneGap;
    if (cand >= base && cand <= right) xs.push(cand);
  }
  xs.sort((p, q) => p - q);
  for (let i = 0; i < xs.length; i++) {
    if (i > 0 && xs[i] === xs[i - 1]) continue;
    const lx = Math.round(xs[i]);
    const r = enterFromAbove([{ x: a.x + a.w, y: fy }, { x: lx, y: fy }], lx, b, top, opts, spatial, strict);
    if (r) return r;
  }
  return null;
}

/**
 * A wire's way down the open canvas left of the stepped blocks it passes: out of `a`'s foot, down a lane that keeps
 * `clear` of each, nearest them first, and into `b` from above.
 */
function innerRoute(a: Rect, b: Rect, idx: BlockIndex, skipA: string, skipB: string, opts: CascadeWireOptions,
  spatial: SpatialIndex, strict: boolean): { points: Point[]; lanes: Lanes } | null {
  const range = innerRangeFast(a, b, idx, skipA, skipB, opts);
  if (!range) return null;
  const y0 = a.y + a.h;
  const top = fastGapTop(a, b, idx, skipA, skipB);
  const xs: number[] = [range.hi];
  for (const px of spatial.placedXs) {
    const cand = px - opts.laneGap;
    if (cand >= range.lo && cand <= range.hi) xs.push(cand);
  }
  xs.sort((p, q) => q - p);
  for (let i = 0; i < xs.length; i++) {
    if (i > 0 && xs[i] === xs[i - 1]) continue;
    const lx = Math.round(xs[i]);
    const r = enterFromAbove([{ x: lx, y: y0 }], lx, b, top, opts, spatial, strict);
    if (r) return r;
  }
  return null;
}

export interface CascadeLayout {
  rects: Map<string, Rect>;
  depth: Map<string, number>;
  gaps: Map<string, number>;
  routes: Map<string, CascadeRoute>;
  /** The column's height, from `top` to the foot of its last block. */
  height: number;
}

/**
 * The whole column at once, for a platform that places blocks itself: widths and steps (cascadeColumn), the gaps and
 * the stack, then the wires. `h` is each block's height at the width cascadeColumn gives it.
 */
export function cascadeLayout(blocks: readonly (CascadeBlock & { h: number })[], wires: readonly Wire[], opts: CascadeOptions, extra: { top?: number; tagged?: (w: Wire) => boolean } & Pick<CascadeWireOptions, 'side' | 'outY' | 'obstacles'> = {}): CascadeLayout {
  const across = cascadeColumn(blocks, wires, opts);
  const gaps = cascadeGaps(blocks.map((b) => b.id), wires, opts, extra.tagged);
  const ys = cascadeStack(blocks, gaps, extra.top ?? 0);
  const rects = new Map(blocks.map((b) => {
    const c = across.get(b.id)!;
    return [b.id, { x: c.x, y: ys.get(b.id)!, w: c.w, h: b.h }] as const;
  }));
  const routes = cascadeWires(rects, wires, { ...opts, side: extra.side, outY: extra.outY, obstacles: extra.obstacles });
  const b = boundsOf([...rects.values()]);
  return { rects, depth: new Map([...across].map(([id, c]) => [id, c.depth])), gaps, routes, height: b ? b.y + b.h - (extra.top ?? 0) : 0 };
}

/** A tag to place on its wire: its size, and its wire's points from source to block. */
export interface CascadeTag { key: string; points: readonly Point[]; w: number; h: number }

/**
 * Where each tag's centre goes while a slider is held: on its own wire, in open canvas, as near the block it feeds as
 * it can be without covering a block, another tag or either end of its wire. Inside `bounds` (the screen's column): a
 * tag on a margin wire too wide for the margin slides right off the wire as little as it must, into the open room the
 * gap above its block keeps (cascadeGaps). Tags are placed in order; a later one keeps clear of the earlier ones.
 */
export function cascadeTagSpots(tags: readonly CascadeTag[], blocks: readonly Rect[], bounds: Rect, gap = 4): Map<string, Point> {
  const out = new Map<string, Point>();
  if (!tags.length) return out;
  // Sort blocks by y with prefix max bottom so each sample only checks overlapping y-intervals.
  const sortedBlocks = [...blocks].sort((a, b) => a.y - b.y);
  const prefMaxY = new Float64Array(sortedBlocks.length);
  let maxBottom = -Infinity;
  for (let i = 0; i < sortedBlocks.length; i++) {
    const end = sortedBlocks[i].y + sortedBlocks[i].h;
    if (end > maxBottom) maxBottom = end;
    prefMaxY[i] = maxBottom;
  }
  const TAG_BUCKET = 64;
  const placedBuckets = new Map<number, Rect[]>();
  let maxPlacedH = 0;

  for (const t of tags) {
    const pts = t.points;
    if (pts.length < 2) continue;
    const end0 = pts[0], end1 = pts[pts.length - 1];
    const halfW = t.w / 2, halfH = t.h / 2;
    const minX = bounds.x + halfW, maxX = bounds.x + bounds.w - halfW;
    const minY = bounds.y + halfH, maxY = bounds.y + bounds.h - halfH;
    let bestX = 0, bestY = 0, bestScore = Infinity;
    // Walk back from the block's end, a few px at a time.
    let along = 0;
    walk: for (let i = pts.length - 1; i > 0; i--) {
      const p = pts[i - 1], q = pts[i];
      const len = Math.abs(q.x - p.x) + Math.abs(q.y - p.y);
      const dx = p.x - q.x, dy = p.y - q.y;
      for (let s = 0; s <= len; s += 3) {
        const alongPen = (along + s) * 0.2;
        // Distance penalty is strictly non-decreasing and cover >= 0, so no later sample can beat bestScore.
        if (alongPen >= bestScore) break walk;
        const f = len ? s / len : 0;
        const cx = q.x + dx * f, cy = q.y + dy * f;
        const x = Math.min(Math.max(cx, minX), maxX);
        const y = Math.min(Math.max(cy, minY), maxY);
        const basePen = alongPen + Math.hypot(x - cx, y - cy) * 3;
        if (basePen >= bestScore) continue;
        let cover = 0;
        // Neither end of its wire: a tag over a port hides where the wire meets its block.
        if (Math.abs(end0.x - x) < halfW + 4 && Math.abs(end0.y - y) < halfH + 4) cover += t.w * 4;
        if (Math.abs(end1.x - x) < halfW + 4 && Math.abs(end1.y - y) < halfH + 4) cover += t.w * 4;
        if (basePen + cover * 100 >= bestScore) continue;

        const bx0 = x - halfW, by0 = y - halfH, bx1 = bx0 + t.w, by1 = by0 + t.h;
        // Binary search sortedBlocks for first r.y >= by1, then scan backwards while prefMaxY > by0.
        let lo = 0, hi = sortedBlocks.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (sortedBlocks[mid].y < by1) lo = mid + 1;
          else hi = mid;
        }
        let pruned = false;
        for (let j = lo - 1; j >= 0; j--) {
          if (prefMaxY[j] <= by0) break;
          const r = sortedBlocks[j];
          const oy = Math.min(by1, r.y + r.h) - Math.max(by0, r.y);
          if (oy <= 0) continue;
          const ox = Math.min(bx1, r.x + r.w) - Math.max(bx0, r.x);
          if (ox > 0) {
            cover += ox * oy;
            if (basePen + cover * 100 >= bestScore) { pruned = true; break; }
          }
        }
        if (pruned) continue;

        if (maxPlacedH > 0) {
          const pb0 = Math.floor((by0 - gap - maxPlacedH) / TAG_BUCKET);
          const pb1 = Math.floor((by1 + gap) / TAG_BUCKET);
          for (let b = pb0; b <= pb1; b++) {
            const arr = placedBuckets.get(b);
            if (!arr) continue;
            for (let j = 0; j < arr.length; j++) {
              const r = arr[j];
              const oy = Math.min(by1, r.y + r.h) + gap - Math.max(by0, r.y);
              if (oy <= 0) continue;
              const ox = Math.min(bx1, r.x + r.w) + gap - Math.max(bx0, r.x);
              if (ox > 0) {
                cover += ox * oy;
                if (basePen + cover * 100 >= bestScore) { pruned = true; break; }
              }
            }
            if (pruned) break;
          }
          if (pruned) continue;
        }

        const score = basePen + cover * 100;
        if (score < bestScore) { bestScore = score; bestX = Math.round(x); bestY = Math.round(y); }
      }
      along += len;
    }
    if (bestScore === Infinity) continue;
    out.set(t.key, { x: bestX, y: bestY });
    const placedRect: Rect = { x: bestX - halfW, y: bestY - halfH, w: t.w, h: t.h };
    if (t.h > maxPlacedH) maxPlacedH = t.h;
    const pb = Math.floor(placedRect.y / TAG_BUCKET);
    let bucket = placedBuckets.get(pb);
    if (!bucket) { bucket = []; placedBuckets.set(pb, bucket); }
    bucket.push(placedRect);
  }
  return out;
}

/**
 * Whether two routes cross: a run of one passes through a run of the other, other than where they meet at a shared
 * end (two wires out of one port, or into one). For checks: Cascade's wires never cross.
 */
export function routesCross(a: readonly Point[], b: readonly Point[]): boolean {
  const shared = (p: Point) => [b[0], b[b.length - 1]].some((q) => q.x === p.x && q.y === p.y);
  for (let i = 1; i < a.length; i++) for (let j = 1; j < b.length; j++) {
    const p0 = a[i - 1], p1 = a[i], q0 = b[j - 1], q1 = b[j];
    const pv = p0.x === p1.x, qv = q0.x === q1.x;
    if (pv === qv) continue;
    const [v0, v1, h0, h1] = pv ? [p0, p1, q0, q1] : [q0, q1, p0, p1];
    const x = v0.x, y = h0.y;
    const inV = y > Math.min(v0.y, v1.y) && y < Math.max(v0.y, v1.y);
    const inH = x > Math.min(h0.x, h1.x) && x < Math.max(h0.x, h1.x);
    if (inV && inH && !shared({ x, y })) return true;
  }
  return false;
}

/** What a held slider lights: itself and every block its change reaches (the graph among them, by GRAPH_BLOCK). */
export function heldLit(drag: { source: string; hops: ReadonlyMap<string, number> } | null): Set<string> {
  return drag ? new Set([drag.source, ...drag.hops.keys()]) : new Set();
}

/** The blocks lit while the slider is still held: none once it's let go, though its tags and traces may linger. */
export function heldLitNow(drag: { source: string; hops: ReadonlyMap<string, number>; releasedAt: number | null } | null): Set<string> {
  return drag && drag.releasedAt === null ? heldLit(drag) : new Set();
}

/**
 * The curves a held slider moves, each traced faintly, dotted, where it was when the drag began: the lines its change
 * reaches (and the slider's own line) that draw on `graph`.
 */
export function heldTraces(drag: { source: string; hops: ReadonlyMap<string, number> } | null, wires: readonly Wire[], graph: string): string[] {
  if (!drag) return [];
  const moved = heldLit(drag);
  return wires.filter((w) => w.to === graph && moved.has(w.from)).map((w) => w.from);
}
