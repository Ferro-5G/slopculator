import { expect, it } from 'vitest';
import { cleanSettings, evaluateDocument, type RowInput } from '../src/engine/document';
import { copyTableColumns, newTableColumns, nextTableColumn } from '../src/ui/tables';

const settings = cleanSettings({});
const table: Extract<RowInput, { kind: 'table' }> = {
  id: 'a', kind: 'table', columns: [
    { header: 'x1', cells: ['1', '2'] }, { header: 'y1', cells: ['2', '4'] },
    { header: 'x1^2 + x10', cells: [] },
  ],
};
const expr = (text: string): RowInput => ({ id: text, kind: 'expr', text });

it('allocates pairs around existing columns, variables and functions', () => {
  const rows = [table, expr('y2 = 7'), expr('x3(t) = t'), expr('c4 = 1')];
  expect(newTableColumns(rows).map((c) => c.header)).toEqual(['x4', 'y4']);
  expect(nextTableColumn(rows, table.columns, 2)).toEqual({ header: 'c5', cells: ['', ''] });
  expect(newTableColumns([expr('data ~ x1 * sample + b')])[0].header).toBe('x2');
});

it('keeps formula columns local to the copy without changing a longer name', () => {
  const rows = [table, expr('x10 = 3'), expr('mean(x1)')];
  const columns = copyTableColumns(rows, table.columns);
  columns[0].cells[0] = '7';
  expect(columns.map((c) => c.header)).toEqual(['x2', 'y2', 'x2^2 + x10']);
  const results = evaluateDocument([...rows, { id: 'b', kind: 'table', columns }], settings);
  expect(results[0].table?.columns[2].values).toEqual([4, 7]);
  expect(results[2].value).toBe(1.5);
  expect(results[3].table?.columns[2].values).toEqual([52, 7]);
});

it('replaces the source span of a subscript, including its braces, on each use', () => {
  const data: Extract<RowInput, { kind: 'table' }> = { id: 'a', kind: 'table', columns: [
    { header: 'x_1', cells: ['1', '2'] }, { header: 'x_{1}^2 + x_1', cells: [] },
    { header: 'x_{1} + x_{10}', cells: [] }, { header: 'max(x_{1}, 0)', cells: [] },
  ] };
  const rows = [expr('x_10 = 4'), data];
  const columns = copyTableColumns(rows, data.columns);
  expect(columns.map((c) => c.header)).toEqual(['x_2', 'x_2^2 + x_2', 'x_2 + x_{10}', 'max(x_2, 0)']);
  columns[0].cells[1] = '7';
  const result = evaluateDocument([...rows, { id: 'b', kind: 'table', columns }], settings);
  expect(result[1].table?.columns[1].values).toEqual([2, 6]);
  expect(result[2].table?.columns[1].values).toEqual([2, 56]);
});

it('generates a single readable name for Greek letters and reserves a subscripted pair together', () => {
  const data: Extract<RowInput, { kind: 'table' }> = { id: 'a', kind: 'table', columns: [
    { header: 'α', cells: ['1', '2'] }, { header: 'α + 1', cells: [] },
    { header: '2αx1', cells: [] },
  ] };
  const rows = [expr('α_1 = 9'), expr('x1 = 2'), data];
  const columns = copyTableColumns(rows, data.columns);
  expect(columns[0].header).toBe('α_2');
  expect(columns[1].header).toBe('α_2 + 1');
  columns[0].cells[1] = '7';
  const result = evaluateDocument([...rows, { id: 'b', kind: 'table', columns }], settings);
  expect(result[3].table?.columns[1].values).toEqual([2, 8]);
  expect(result[3].table?.columns[2].values).toEqual([4, 28]);
  const pair = { ...data, columns: ['x_1', 'y_1'].map((header) => ({ header, cells: ['0'] })) };
  expect(copyTableColumns([pair, expr('y_2 = 5')], pair.columns).map((c) => c.header)).toEqual(['x_3', 'y_3']);
});

it('does not turn a local variable in a formula into the input of the copied table', () => {
  const data: Extract<RowInput, { kind: 'table' }> = { id: 'a', kind: 'table', columns: [
    { header: 'x1', cells: ['1', '5'] }, { header: 'y1', cells: ['6', '2'] },
    { header: 'x1 + (x1 with x2 = 3)', cells: [] },
    { header: 'sum(x1 + x3, x3, 1, 2)', cells: [] },
  ] };
  const columns = copyTableColumns([data], data.columns);
  const result = evaluateDocument([data, { id: 'b', kind: 'table', columns }], settings);
  const values = (index: number) => result[index].table?.columns.slice(2).map((c) => c.values);
  expect(values(0)).toEqual([[2, 10], [5, 13]]);
  expect(values(1)).toEqual(values(0));
  expect(columns.slice(0, 2).map((c) => c.header)).toEqual(['x4', 'y4']);
});

it.each(['~', '∼', '\\sim'])('keeps fitted parameters free when the regression uses %s', (op) => {
  const columns = newTableColumns([]);
  const data: Extract<RowInput, { kind: 'table' }> = { id: 'a', kind: 'table', columns };
  const fit = expr('y1 ' + op + ' c3 * x1 + b');
  const original = evaluateDocument([data, fit, expr('c3')], settings)[2].value;
  expect(original).toBeCloseTo(2.03);
  const added = nextTableColumn([data, fit], columns, 4);
  expect(added.header).toBe('c4');
  const copy = { ...data, columns: [...columns, added] };
  expect(evaluateDocument([copy, fit, expr('c3')], settings)[2].value).toBe(original);
});
