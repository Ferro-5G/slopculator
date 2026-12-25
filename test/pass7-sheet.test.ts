import { expect, it, vi } from 'vitest';
import { cleanSettings, evaluateDocument, type RowInput } from '../src/engine/document';
import { withQuietSampling } from '../src/engine/errors';
import { findMarks, markFinder } from '../src/ui/pois';

const settings = cleanSettings({});

it('reuses parsed table cells and resolves them again after a dependency or cell edit', () => {
  const cells = ['a+1', '2', '', 'bad'];
  const table = { id: 't', kind: 'table' as const, columns: [{ header: 'q', cells }, { header: 'q^2', cells: [] }] };
  const rows = (text: string): RowInput[] => [
    { id: 'a', kind: 'expr', text }, table, { id: 's', kind: 'expr', text: 'mean(q)' },
  ];
  const values = (text: string) => evaluateDocument(rows(text), settings)[1].table!.columns.map((c) => c.values);
  expect(values('a=2')).toEqual([[3, 2, null, null], [9, 4, null, null]]);
  expect(values('a=4')).toEqual([[5, 2, null, null], [25, 4, null, null]]);
  cells[1] = '-3';
  expect(values('a=4')).toEqual([[5, -3, null, null], [25, 9, null, null]]);
});

it('reuses graph samples and unchanged intersections while retaining mark order and row IDs', () => {
  const xs = Array.from({ length: 201 }, (_, k) => -10 + k / 10);
  const plot = markFinder(xs, 20, true);
  const f = vi.fn((x: number) => x * x - 3);
  const g = vi.fn((x: number) => -x + 0.5);
  const curves = [{ f, rowId: 'a' }, { f: g, rowId: 'b' }];
  const original = plot(curves);
  expect(original).toEqual(findMarks(curves, xs, 20, true));
  expect(original.some((m) => m.kind === 'intersection')).toBe(true);
  f.mockClear();
  g.mockClear();
  expect(plot(curves)).toEqual(original);
  expect(f).not.toHaveBeenCalled();
  expect(g).not.toHaveBeenCalled();

  const updated = [{ f: (x: number) => x + 10, rowId: 'c' }, { f, rowId: 'changed' }, { f: g, rowId: 'b' }];
  const updatedMarks = plot(updated);
  expect(f.mock.calls.length).toBeLessThan(xs.length);
  expect(g.mock.calls.length).toBeLessThan(xs.length);
  expect(updatedMarks).toEqual(findMarks(updated, xs, 20, true));
  expect(updatedMarks.filter((m) => m.rowId === 'changed').length).toBeGreaterThan(0);
});

it('viewport-clips offscreen POIs before refining and supports batched quiet sampling', () => {
  const xs = Array.from({ length: 201 }, (_, k) => -10 + k / 10);
  const offscreen = vi.fn((x: number) => Math.sin(x) + 100);
  const onscreen = vi.fn((x: number) => Math.sin(x));
  const marks = findMarks([{ f: offscreen, rowId: 'off' }, { f: onscreen, rowId: 'on' }], xs, 14, true, [-7, 7], 200);
  // Offscreen curve was sampled on the grid but never refined for extrema or pairwise intersections.
  expect(offscreen.mock.calls.length).toBe(xs.length + 1);
  expect(marks.every((m) => m.rowId === 'on')).toBe(true);
  expect(marks.some((m) => m.kind === 'zero')).toBe(true);
  expect(marks.some((m) => m.kind === 'max')).toBe(true);

  const errCtor = Error as { stackTraceLimit?: number };
  const before = errCtor.stackTraceLimit;
  const res = evaluateDocument([{ id: 'a', kind: 'expr', text: 'y = ln(x)' }], settings)[0];
  const fn = (res.graph[0] as { f: (x: number) => number }).f;
  const out = withQuietSampling(() => withQuietSampling(() => [fn(-1), fn(Math.E)]));
  expect(Number.isNaN(out[0])).toBe(true);
  expect(out[1]).toBeCloseTo(1, 12);
  expect(errCtor.stackTraceLimit).toBe(before);
});
