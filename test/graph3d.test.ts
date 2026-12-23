import { expect, it } from 'vitest';
import { cleanSettings, evaluateDocument, lineDefines, type RowInput, type SpatialItem } from '../src/engine/document';
import { buildScene, describeScene, plotChoices, sceneHint, sceneLabels, type PlotChoice } from '../src/ui/graph3d';
import { orbit, HOME_VIEW, projectScene, zoom } from '../src/ui/scene3d';
import { paintSurfaces } from '../src/ui/surfaceOrder';
import { defaultRanges, type SamplingRanges } from '../src/ui/viewer3d';

function sceneFor(items: SpatialItem[], ranges: SamplingRanges = defaultRanges(false)) {
  const choices: PlotChoice[] = items.map((item, i) => ({
    item, id: String(i), text: item.type, example: false, label: 'Line ' + i, color: i ? '#dc2812' : '#1647fc',
  }));
  return buildScene(choices, new Set(choices.map((choice) => choice.id)), ranges, false);
}

const run = (...lines: string[]) => evaluateDocument(lines.map((text, i): RowInput => ({ id: String(i), kind: 'expr', text })), cleanSettings({ deg: false }));

it('compiles independent surfaces with sheet parameters alongside the 2D graph', () => {
  const [a, b, , , line, scalar, answer] = run('z = ax + y^2', 'z = f(x,y)', 'a = 2', 'f(p,q) = p - q', 'y = x^2', 'z = 3', 'z + 4');
  expect(a.error).toBeUndefined();
  expect(a.spatial?.type).toBe('surface');
  expect(b.spatial?.type).toBe('surface');
  if (a.spatial?.type === 'surface') expect(a.spatial.f(2,3)).toBe(13);
  if (b.spatial?.type === 'surface') expect(b.spatial.f(2,3)).toBe(-1);
  expect(a.graph).toEqual([]);
  expect(line.graph[0].type).toBe('fx');
  expect(scalar.slider).toEqual({ name: 'z', value: 3 });
  expect(answer.value).toBe(7);
  expect(lineDefines('z = x + y')).toBeNull();
  expect(lineDefines('z = 3')).toBe('z');
});

it('respects local variables, undefined samples, and the existing meaning of z', () => {
  const [sum, root, plain] = run('z = sum(x, x, 1, 3)', 'z = sqrt(x-y)', 'z * 2');
  expect(sum.value).toBe(6);
  expect(plain.value).toBe(12);
  expect(root.spatial?.type).toBe('surface');
  if (root.spatial?.type === 'surface') {
    expect(root.spatial.f(5,1)).toBe(2);
    expect(root.spatial.f(0,1)).toBeNaN();
  }
  expect(run('z = 1', 'z = 2').every((r) => r.error)).toBe(true);
});

it('exposes parametric space curves, points and vectors without flattening them to the plane', () => {
  const [curve, at, vector, point, two] = run('r(t) = (cos(t), sin(t), t)', 'r(0)', '[1,2,3]', 'P = (3,4,5)', '(1,2)');
  expect(curve.spatial?.type).toBe('curve');
  if (curve.spatial?.type === 'curve') {
    const p = curve.spatial.f(Math.PI / 2);
    expect(p?.[0]).toBeCloseTo(0);
    expect(p?.[1]).toBeCloseTo(1);
    expect(p?.[2]).toBeCloseTo(Math.PI / 2);
  }
  expect(at.spatial).toEqual({ type: 'point', coords: [1,0,0] });
  expect(vector.spatial).toEqual({ type: 'vector', coords: [1,2,3] });
  expect(point.spatial).toEqual({ type: 'point', coords: [3,4,5] });
  expect(vector.graph).toEqual([]);
  expect(two.graph).toEqual([{ type: 'points', pts: [[1,2]] }]);
  expect(two.spatial).toBeUndefined();
});

it('samples finite patches, never connects across a pole and does no math while orbiting', () => {
  let calls = 0;
  const scene = sceneFor([{ type: 'surface', f: (x, y) => { calls++; return 1 / x + y / 8; } }]);
  const mesh = scene.layers[0];
  expect(mesh.faces.length).toBeGreaterThan(200);
  expect(mesh.faces.some(({ corners }) => corners.some((i) => mesh.vertices[i][0] < 0) && corners.some((i) => mesh.vertices[i][0] > 0))).toBe(false);
  const sampled = calls;
  const view = orbit(HOME_VIEW, 50, 15);
  const frame = projectScene(scene, view, 360, 280);
  expect(frame.faces.length).toBe(mesh.faces.length);
  expect(frame.faces.flatMap(({ points }) => points.flat()).every(Number.isFinite)).toBe(true);
  expect(frame.axes).not.toEqual(projectScene(scene, HOME_VIEW, 360, 280).axes);
  expect(calls).toBe(sampled);
  expect(calls).toBeLessThan(5000);
});

it('keeps every example drawable in both angle modes and handles empty domains', () => {
  for (const deg of [true, false]) {
    const choices = plotChoices([], [], cleanSettings({ deg }));
    expect(choices.map((choice) => choice.item.type)).toEqual(['surface', 'curve', 'vector', 'point']);
    for (const { item } of choices) {
      const plot = sceneFor([item], defaultRanges(deg));
      expect(plot.layers[0].vertices.length).toBeGreaterThan(0);
    }
  }
  expect(sceneFor([{ type: 'surface', f: () => NaN }]).layers[0].faces).toEqual([]);
});

it('preserves an existing curve name and uses the actual angle unit for the helix', () => {
  const rows: RowInput[] = [{ id: '1', kind: 'expr', text: 'r = 9' }];
  const settings = cleanSettings({ deg: true });
  const helix = plotChoices(rows, evaluateDocument(rows, settings), settings)[1];
  expect(helix.text.startsWith('r1(t)')).toBe(true);
  if (helix.item.type !== 'curve') throw new Error('missing helix');
  expect(helix.item.f(360)?.[2]).toBeCloseTo(3);
  expect(helix.item.f(0)?.[2]).toBeCloseTo(-3);
});

it('adding an example leaves parameters from existing regressions alone', () => {
  const rows: RowInput[] = ['x1 = {1,2,3}', 'y1 = {5,7,9}', 'y1 ~ r * x1 + b', 'r + b']
    .map((text, i) => ({ id: String(i), kind: 'expr', text }));
  const settings = cleanSettings({});
  const before = evaluateDocument(rows, settings);
  expect(before[3].value).toBeCloseTo(5);
  const helix = plotChoices(rows, before, settings).find((choice) => choice.label === 'Helix')!;
  const after = evaluateDocument([...rows, { kind: 'expr', id: 'helix', text: helix.text }], settings);
  expect(after[3].value).toBeCloseTo(5);
  expect(after[4].spatial?.type).toBe('curve');
  expect(helix.text.startsWith('r1(t)')).toBe(true);
});

it('splits space curves at undefined samples and keeps extreme coordinates finite', () => {
  const curve = sceneFor([{ type: 'curve', f: (t) => t >= 179 && t <= 181 ? null : [t - 180, 0, 1] }], defaultRanges(true)).layers[0];
  expect(curve.segments.length).toBeGreaterThan(200);
  expect(curve.segments.some(([a, b]) => curve.vertices[a][0] < 0 && curve.vertices[b][0] > 0)).toBe(false);
  const plane = sceneFor([{ type: 'surface', f: (x, y) => (x - y) * 1e307 }]);
  expect(plane.layers[0].faces.length).toBeGreaterThan(0);
  const view = zoom(orbit(HOME_VIEW, -10000, 10000), 1e12);
  expect(view.zoom).toBe(4);
  expect(zoom(view, 0).zoom).toBe(0.4);
  const projected = projectScene(plane, view, 375, 812);
  expect(projected.faces.every((patch) => patch.points.flat().every(Number.isFinite))).toBe(true);
  const vector = sceneFor([{ type: 'vector', coords: [0, 0, 0] }]);
  expect(projectScene(vector, view, 375, 812).paths[0].dot).toEqual([187.5, 406]);
});

it('shares one coordinate transform across two surfaces, a curve, a point and a vector', () => {
  const scene = sceneFor([
    { type: 'surface', f: (x, y) => x + y }, { type: 'surface', f: (x, y) => 2 * (x - y) },
    { type: 'curve', f: (t) => [t, t, 2 * t] }, { type: 'point', coords: [2, 2, 4] }, { type: 'vector', coords: [2, 2, 4] },
  ], { x: [-1, 2], y: [-2, 2], t: [-1, 2] });
  expect(scene.bounds).toEqual({ x: [-1, 2], y: [-2, 2], z: [-6, 8] });
  const [a, b, curve, point, vector] = scene.layers;
  const target = point.vertices[0];
  expect(a.vertices.at(-1)).toEqual(target);
  expect(curve.vertices.at(-1)).toEqual(target);
  expect(vector.vertices[1]).toEqual(target);
  expect(vector.vertices[0]).toEqual([2 / 3 - 1, 0, 6 / 7 - 1]);
  expect(a.faces[0].color).not.toEqual(b.faces[0].color);
  const view = orbit(HOME_VIEW, -54, 32);
  const frame = projectScene(scene, view, 777, 400);
  expect(frame.faces.length).toBeGreaterThan(a.faces.length + b.faces.length);
  expect(frame.faces.some((patch) => patch.wire)).toBe(true);
  expect(curve.segments).toHaveLength(240);
  expect(frame.paths[0].lines.length).toBeGreaterThan(100);
  expect(frame.paths.slice(1).map((p) => p.lines.length)).toEqual([0, 3]);
  expect(frame.paths[0].lines.at(-1)?.b).toEqual(frame.paths[1].dot);
  expect(frame.paths[2].dot).toEqual(frame.paths[1].dot);
  expect(frame.paths[2].lines[0].a).not.toEqual([777 / 2, 200]);
  const gpu = projectScene(scene, view, 777, 400, false);
  expect(gpu.faces).toHaveLength(0);
  expect(gpu.paths).toEqual(frame.paths);
  expect(gpu.axes).toEqual(frame.axes);
  expect(gpu.grid).toEqual(frame.grid);
});

it('fits all visible data without calling unrelated samplers or resampling for the camera', () => {
  let xCalls = 0, tCalls = 0;
  const surface: SpatialItem = { type: 'surface', f: (x) => { xCalls++; return x; } };
  const curve: SpatialItem = { type: 'curve', f: (t) => { tCalls++; return [t, 0, t]; } };
  const point: SpatialItem = { type: 'point', coords: [-20, 1, 200] };
  const ranges: SamplingRanges = { x: [10, 15], y: [1, 2], t: [0, 2] };
  const first = sceneFor([surface], ranges);
  expect(first.bounds).toEqual({ x: [10, 15], y: [1, 2], z: [10, 15] });
  expect(first.layers[0].vertices[0]).toEqual([-1, -1, -1]);
  expect(first.layers[0].vertices.at(-1)).toEqual([1, 1, 1]);
  expect(first.axes[2].a.slice(0, 2)).toEqual([-1, -1]);
  expect(tCalls).toBe(0);
  const sampled = xCalls;
  const all = sceneFor([surface, curve, point], ranges);
  expect(all.bounds).toEqual({ x: [-20, 15], y: [0, 2], z: [0, 200] });
  expect(all.layers[2].vertices[0]).toEqual([-1, 0, 1]);
  const tSampled = tCalls;
  expect(tSampled).toBeGreaterThan(0);
  expect(xCalls).toBe(sampled);
  const changed = sceneFor([surface, curve], { ...ranges, t: [-4, 1] });
  expect(changed.bounds.x).toEqual([-4, 15]);
  expect(tCalls).toBeGreaterThan(tSampled);
  expect(xCalls).toBe(sampled);
  const finalT = tCalls;
  const moved = sceneFor([surface, curve], { ...ranges, t: [-4, 1], y: [3, 7] });
  expect(xCalls).toBeGreaterThan(sampled);
  expect(tCalls).toBe(finalT);
  const finalX = xCalls;
  projectScene(moved, zoom(HOME_VIEW, 1.4), 1200, 1000);
  projectScene(moved, orbit(HOME_VIEW, -20, 15), 320, 240);
  expect([xCalls, tCalls]).toEqual([finalX, finalT]);
});

it('keeps example IDs and hues distinct from imported lines and never samples hidden rows', () => {
  const rows: RowInput[] = ['z=x+y', 'z=x-y'].map((text, i) => ({ id: i ? '2' : '3d:Saddle', text, kind: 'expr' }));
  const settings = cleanSettings({});
  const choices = plotChoices(rows, evaluateDocument(rows, settings), settings, undefined, '2');
  expect(choices[0].id).toBe('2');
  expect(new Set(choices.map((c) => c.id)).size).toBe(choices.length);
  expect(new Set(choices.map((c) => c.color)).size).toBe(choices.length);
  choices[1].item = { type: 'surface', f: () => { throw new Error('hidden plot sampled'); } };
  const ranges = defaultRanges(true);
  const empty = buildScene(choices, new Set(), ranges, true);
  expect(sceneHint(empty)).toBe('Choose a plot');
  expect(empty.layers).toEqual([]);
  const one = buildScene(choices, new Set(['2']), ranges, true);
  const two = buildScene(choices, new Set(['2', choices[2].id]), ranges, true);
  expect(two.layers[0].color).toBe(one.layers[0].color);
  expect(two.layers.map((l) => l.label)).toEqual(['Line 2', 'Saddle']);
});

it('serializes a complete scene without functions, invalid points or renderer state', () => {
  const choices = plotChoices([], [], cleanSettings({ deg: false }));
  const scene = buildScene(choices, new Set(choices.map((c) => c.id)), defaultRanges(false), false);
  const restored = JSON.parse(JSON.stringify(scene));
  expect(restored).toEqual(scene);
  expect(restored.version).toBe(1);
  expect(restored.angleUnit).toBe('rad');
  expect(sceneLabels(restored)).toEqual(['x ±5', 'y ±5', 'z ±5', 't 0…2π']);
  expect(describeScene(restored, sceneLabels(restored))).toBe('3D graph, Saddle surface, Helix curve, Vector, Point, x ±5, y ±5, z ±5, t 0…2π');
  expect(projectScene(restored, HOME_VIEW, 390, 280)).toEqual(projectScene(scene, HOME_VIEW, 390, 280));
  expect(scene.layers[0].vertices).toHaveLength(29 * 29);
  expect(scene.layers[0].faces).toHaveLength(28 * 28);
});

it('splits a curve at a pole between samples, even when a much larger coordinate sets the scale', () => {
  for (const pole of [180.75, 180.9]) {
    const [curve] = sceneFor([{ type: 'curve', f: (t) => [t - 180, 1 / (t - pole), 0] }], defaultRanges(true)).layers;
    expect(curve.segments.length).toBeGreaterThan(200);
    // The fitted y axis need not be centered at zero. Recover t from the known x span.
    const time = (i: number) => 180 * (curve.vertices[i][0] + 1);
    expect(curve.segments.some(([a, b]) => time(a) < pole && time(b) > pole)).toBe(false);
  }
});

it('keeps gaps at poles after shifting a plot far from the origin', () => {
  const ranges: SamplingRanges = { x: [-1, 1], y: [-1, 1], t: [-1, 1] };
  for (const [offset, pole, power] of [[0, 0.03, 1], [-10000, 0.03, 1], [1e9, 0.03, 1], [0, 0.58, 2], [1e5, 0.604168695, 2]]) {
    const f = (x: number) => offset + 1 / (x - pole) ** power;
    const [surface, curve] = sceneFor([{ type: 'surface', f }, { type: 'curve', f: (t) => [t, f(t), 0] }], ranges).layers;
    for (const layer of [surface, curve]) {
      expect(layer.vertices.length).toBeGreaterThan(180);
      const crosses = (ids: readonly number[]) => ids.some((i) => layer.vertices[i][0] < pole) && ids.some((i) => layer.vertices[i][0] > pole);
      expect(layer.faces.some((face) => crosses(face.corners))).toBe(false);
      expect(layer.segments.some(crosses)).toBe(false);
    }
  }
});

it('retains steep continuous endpoints in the requested domains', () => {
  const ranges: SamplingRanges = { x: [-1, 1], y: [-1, 1], t: [-1, 1] };
  for (const f of [(x: number) => x ** 50, (x: number) => Math.exp(20 * x)]) {
    const scene = sceneFor([{ type: 'surface', f }, { type: 'curve', f: (t) => [t, 0, f(t)] }], ranges);
    expect(scene.bounds.z[1]).toBe(f(1));
    expect(scene.layers[0].faces).toHaveLength(28 * 28);
    expect(scene.layers[1].segments).toHaveLength(240);
  }
});

it('leaves real geometry alone when another domain is empty and keeps extreme fits finite', () => {
  const bad: SpatialItem = { type: 'surface', f: () => NaN };
  const point: SpatialItem = { type: 'point', coords: [2, 3, 4] };
  expect(sceneHint(sceneFor([bad]))).toBe('No real values in this range. Open Ranges to widen it.');
  expect(sceneFor([bad, point]).bounds).toEqual(sceneFor([point]).bounds);
  const max = Number.MAX_VALUE;
  const scene = sceneFor([{ type: 'surface', f: (x) => x }, { type: 'curve', f: (t) => [0, 0, t] }],
    { x: [-max, max], y: [0, 10], t: [-max, max] });
  for (const layer of scene.layers) {
    expect(layer.vertices.length).toBeGreaterThan(200);
    expect(layer.vertices.flat().every((n) => Math.abs(n) <= 1)).toBe(true);
  }
  expect(sceneLabels(scene).join(' ')).not.toMatch(/Infinity|NaN/);
  expect(JSON.parse(JSON.stringify(scene))).toEqual(scene);
});

it('labels narrow translated domains and keeps angle units in the scene', () => {
  const choices = plotChoices([], [], cleanSettings({ deg: true }));
  const ids = new Set(choices.map((c) => c.id));
  const surface = buildScene(choices, new Set([choices[0].id]), { x: [10000, 10001], y: [20, 30], t: [0, 180] }, true);
  expect(sceneLabels(surface)[0]).toBe('x 10000…10001');
  expect(sceneLabels(buildScene(choices, ids, defaultRanges(true), true)).at(-1)).toBe('t 0…360°');
  const curve = sceneFor([{ type: 'curve', f: (t) => [0, 1, t] }], { ...defaultRanges(false), t: [-Math.PI / 2, Math.PI] });
  expect(sceneLabels(curve).at(-1)).toBe('t −π/2…π');
});

it('gives plots beyond the first palette distinct swatches in the same order on direct entry', () => {
  const rows: RowInput[] = Array.from({ length: 12 }, (_, i) => ({ id: 'id' + i, text: '(' + i + ',2,3)', kind: 'expr' }));
  const settings = cleanSettings({}), results = evaluateDocument(rows, settings);
  const choices = plotChoices(rows, results, settings);
  const colors = new Map(choices.map((c) => [c.id, c.color]));
  expect(new Set(colors.values()).size).toBe(16);
  const direct = plotChoices(rows, results, settings, undefined, 'id10');
  expect(direct[0].id).toBe('id10');
  expect(direct.every((c) => c.color === colors.get(c.id))).toBe(true);
});

it('dashes hidden segments and marks hidden points from either side of a surface, regardless of layer order', () => {
  const plane: SpatialItem = { type: 'surface', f: () => 0 };
  const items: SpatialItem[] = [
    { type: 'curve', f: (t) => [t - 2, 0, -1] },
    { type: 'point', coords: [0, 0, -1] },
    { type: 'point', coords: [0, 0, 1] },
    { type: 'point', coords: [0, 0, 0] },
    { type: 'vector', coords: [3, 0, -1] },
  ];
  const view = { yaw: 0, pitch: 1.38, zoom: 1 };
  const scene = sceneFor([...items, plane]);
  const front = projectScene(scene, view, 500, 500);
  const back = projectScene(scene, { ...view, pitch: -view.pitch }, 500, 500);
  expect(front.paths.map((p) => p.hollow)).toEqual([false, true, false, false, false]);
  expect(back.paths.map((p) => p.hollow)).toEqual([false, false, true, false, false]);
  expect(front.paths[0].lines.length).toBeLessThan(200);
  expect(back.paths[0].lines).toHaveLength(240);
  expect(front.paths[4].lines.length).toBeGreaterThan(3);
  expect(back.paths[4].lines).toHaveLength(3);
  const meshFirst = { ...scene, layers: [scene.layers[items.length], ...scene.layers.slice(0, -1)] };
  expect(projectScene(meshFirst, view, 500, 500, false).paths).toEqual(front.paths);
  expect(projectScene(scene, view, 340, 100).labels).toHaveLength(0);
  const hole = sceneFor([{ type: 'surface', f: (x) => Math.abs(x) < 1 ? NaN : 0 }, ...items]);
  expect(projectScene(hole, view, 500, 500).paths[1].hollow).toBe(false);
});

it('keeps both triangles when a twisted cell folds over itself in the software projection', () => {
  const scene = sceneFor([{ type: 'surface', f: (x, y) => Math.sin(x * x + y * y) }]);
  const frame = projectScene(scene, HOME_VIEW, 480, 360);
  // A single outline cancels the overlap if both outer corners project to the same side of diagonal 02.
  const folded = frame.faces.filter(({ points }) => {
    if (points.length !== 4) return false;
    const [[x, y], b, [x2, y2], d] = points;
    const side = ([px, py]: number[]) => (px - x) * (y2 - y) - (py - y) * (x2 - x);
    return side(b) * side(d) > 1e-8;
  });
  expect(folded.length).toBe(0);
  const triangles = frame.faces.filter(({ points }) => points.length === 3);
  expect(triangles.length).toBeGreaterThan(0);
  expect(triangles.every(({ wire }) => wire?.length === 2)).toBe(true);
  expect(frame.faces.length - triangles.length / 2).toBe(scene.layers[0].faces.length);
});

it('changes surface order inside a grid cell at the crossing itself, viewed from above and below', () => {
  for (const twisted of [false, true]) {
    const scene = sceneFor([
      { type: 'surface', f: (x, y) => twisted ? x * y : x },
      { type: 'surface', f: () => 0.227 },
    ], { x: [-1, 1], y: [-1, 1], t: [0, 1] });
    const saved = JSON.stringify(scene);
    const first = new Set(scene.layers[0].faces.map((f) => f.color));
    // On the y=1 grid edge both surfaces cross at x=.227, inside the same pair of grid squares.
    const topLayer = (x: number, side: number) => {
      let top = -1;
      paintSurfaces(scene, [0, 0, side], ({ points, color }) => {
        const edge = points.filter((p) => p[1] === 1).map((p) => p[0]);
        if (Math.min(...edge) < x && x < Math.max(...edge)) top = first.has(color) ? 0 : 1;
      });
      return top;
    };
    expect(topLayer(0.22699, 1)).toBe(1);
    expect(topLayer(0.22701, 1)).toBe(0);
    expect(topLayer(0.22699, -1)).toBe(0);
    expect(topLayer(0.22701, -1)).toBe(1);
    expect(JSON.stringify(scene)).toBe(saved);
  }
});
