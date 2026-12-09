import { expect, it, vi } from 'vitest';
import { cleanSettings, evaluateDocument, type RowInput } from '../src/engine/document';
import { sheetAsText } from '../src/ui/document';
import { findMarks, markFinder } from '../src/ui/pois';

const settings = cleanSettings({});
const display = { places: null, exact: false, percent: false };

it('copies a table as tab-separated raw and computed cells, including interior blanks', () => {
  const rows: RowInput[] = [
    { id: 't', kind: 'table', columns: [
      { header: 'q', cells: ['1+1', '', '4', ''] },
      { header: '1/q', cells: [] },
      { header: 'p', cells: ['0.5', '', '0.5', ''] },
    ] },
    { id: 'a', kind: 'expr', text: '2+3' },
  ];
  expect(sheetAsText(rows, evaluateDocument(rows, settings), display))
    .toBe('1. [table] E(X) = 3\nq\t1/q\tp\n1+1\t0.5\t0.5\n\t\t\n4\t0.25\t0.5\n2. 2+3  -> 5');
});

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
