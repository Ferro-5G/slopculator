import { expect, it } from 'vitest';
import { cleanSettings, evaluateDocument, MAX_EXPR_LENGTH, type RowInput, type TableColumn } from '../src/engine/document';
import { importTable, pasteCells, spreadsheetPaste, tableFit, type TableEdit } from '../src/ui/tableData';
import { tableAsCsv } from '../src/ui/document';

const expr = (text: string): RowInput => ({ id: text, kind: 'expr', text });
const table = (columns: TableColumn[]): Extract<RowInput, { kind: 'table' }> => ({ id: 'A', kind: 'table', columns });
const parsed = (edit: TableEdit) => {
  if ('message' in edit) throw new Error(edit.message);
  return edit.columns;
};
const read = (s: string, rows: RowInput[] = []) => parsed(importTable(s, rows));

it('detects spreadsheet rows while leaving pasted math as math', () => {
  expect(spreadsheetPaste('1\t2')).toBe(true);
  expect(spreadsheetPaste('1\n-2.1e-4\n3')).toBe(true);
  expect(spreadsheetPaste('1,2\n3,4')).toBe(true);
  expect(spreadsheetPaste('max(2,\n3)')).toBe(false);
  expect(spreadsheetPaste('1,234.56')).toBe(false);
  expect(spreadsheetPaste('2\n')).toBe(false);
});

it('imports Excel text, preserves empty cells, and keeps data from the first line', () => {
  expect(read('\uFEFF1\t0\t4\r\n2\t-3\t\r\n', [expr('x1 = 5'), expr('c3 = 6')])).toEqual([
    { header: 'x2', cells: ['1', '2'] }, { header: 'y2', cells: ['0', '-3'] }, { header: 'c4', cells: ['4', ''] },
  ]);
  expect(read('0\n2\n3')[0].cells).toEqual(['0', '2', '3']);
  expect(read('1+2,"max(2,3)"\n4,5')[1].cells).toEqual(['max(2,3)', '5']);
  expect(read('sin(1),cos(2)\n4,5')[0].cells).toEqual(['sin(1)', '4']);
  expect(read('1\t2\n3')[1].cells).toEqual(['2', '']);
});

it('reserves names when importing a header and makes both x and y usable', () => {
  const rows = [expr('x1 = 5'), expr('distance = 10')];
  const columns = read('x,y,distance,distance,Time (s)\n1,2,3,4,5', rows);
  expect(columns.map((c) => c.header)).toEqual(['x2', 'y2', 'distance1', 'distance2', 'Time_s']);
  const results = evaluateDocument([...rows, table(columns), expr('mean(x2) + mean(distance2) + distance')], cleanSettings({}));
  expect(results.at(-1)?.value).toBe(15);
});

it('protects line letters, fitted parameters and implicit products when naming columns', () => {
  const rows = ['10', 'A + 1', 'x1 = {1,2,3}', 'y1 = {5,7,9}', 'y1 ~ r * x1 + b', 'rb + 1', 'xy = 1'].map(expr);
  const settings = cleanSettings({ lineNames: true });
  const before = evaluateDocument(rows, settings);
  expect(before[1].value).toBe(11);
  expect(before[5].value).toBeCloseTo(7);
  const columns = parsed(importTable('A,r,rb,xy\n8,9,10,11', rows, before));
  expect(columns.map((c) => c.header)).toEqual(['A1', 'r1', 'rb1', 'xy1']);
  const after = evaluateDocument([...rows, table(columns)], settings);
  expect(after[1].value).toBe(11);
  expect(after[5].value).toBeCloseTo(7);
  expect(after[6].graph).toHaveLength(1);
});

it('distinguishes probability labels from price, power and pressure', () => {
  const evaluate = (source: string) => evaluateDocument([table(read(source))], cleanSettings({}))[0].table!;
  const prices = evaluate('time,price\n1,5\n2,7\n3,9\n4,11');
  expect(prices.columns[1].sum).toBe(32);
  expect(prices.ev).toBeUndefined();
  const fields = evaluate('time,power,pressure\n1,0.1,0.4\n2,0.2,0.7');
  expect(fields.ev).toBeUndefined();
  expect(fields.columns.every((c) => c.probWarning === undefined)).toBe(true);
  for (const label of ['P', 'p1', 'P_2', 'P(x)', 'Prob', 'Probability', 'probabilities']) {
    expect(evaluate('outcome,' + label + '\n2,0.25\n4,0.75').ev, label).toBe(3.5);
    expect(evaluate('outcome,' + label + '\n2,0.2\n4,0.6').columns[1].probWarning, label).toBeDefined();
  }
});

it('reads quoted commas, tabs, line endings and doubled quotes in exported expressions', () => {
  const original = table([{ header: 'input', cells: ['max(1,2)', '3'] }, { header: 'result', cells: ['"a"\tb', '1 +\n2'] }]);
  expect(read(tableAsCsv(original, undefined))).toEqual(original.columns);
  expect(read('mass,"rate, per year"\r1,3\r')[1]).toEqual({ header: 'rate_per_year', cells: ['3'] });
});

it('finds the header after blank lines without dropping empty cells or moving a pasted range', () => {
  expect(read('\uFEFF\r\n  \r\ntime\tprice\r\n1\t5\r\n2\t7\r\n')).toEqual([
    { header: 'time', cells: ['1', '2'] }, { header: 'price', cells: ['5', '7'] },
  ]);
  expect(read('\n"rate, per year",cost\n1,5\n2,7')[0]).toEqual({ header: 'rate_per_year', cells: ['1', '2'] });
  expect(read('\ttime\n\t5\n\t7')[0].cells).toEqual(['', '']);
  expect(read('1\n2\t3\n4\t5')[1].cells).toEqual(['', '3', '5']);
  expect(read('"\t",2\n3,4')[0].cells).toEqual(['\t', '3']);
  expect(parsed(pasteCells('\n1\t2\n3\t4', [], read('9,8\n7,6'), 0, 0)).map(c => c.cells))
    .toEqual([['', '1', '3'], ['', '2', '4']]);
});

it('imports computed CSV values as data and keeps Greek names readable', () => {
  const original = table([{ header: 'x1', cells: ['2', '4'] }, { header: 'x1^2', cells: [] }]);
  const [result] = evaluateDocument([original], cleanSettings({}));
  const imported = read(tableAsCsv(original, result), [original]);
  expect(imported[1].cells).toEqual(['4', '16']);
  expect(read('α,α\n1,2').map((c) => c.header)).toEqual(['α', 'α_1']);
});

it('rejects malformed, empty and oversized paste before changing the table', () => {
  for (const data of ['','  \n',',\n,','"unfinished,1','"1"oops,2', '"0"\0', '1,'.repeat(32) + '2', '1\n'.repeat(1001),
    '1,2,3,4,5,6\n'.repeat(834), '1'.repeat(MAX_EXPR_LENGTH + 1)]) {
    expect(importTable(data, [])).toHaveProperty('message');
  }
  expect(read('data\n' + '1\n'.repeat(1000))[0].cells).toHaveLength(1000);
});

it('pastes a rectangle from a selected cell, grows in both directions, and protects formulas', () => {
  const before = read('1,2\n3,4\n5,6');
  const after = parsed(pasteCells('8\t9\n10\t11', [table(before)], before, 1, 2));
  expect(after).toEqual([
    { header: 'x1', cells: ['1', '3', '5', ''] }, { header: 'y1', cells: ['2', '4', '8', '10'] },
    { header: 'c3', cells: ['', '', '9', '11'] },
  ]);
  expect(before[1].cells).toEqual(['2', '4', '6']);
  expect(pasteCells('1\t2', [], [before[0], { header: 'x1^2', cells: [] }], 0, 0)).toHaveProperty('message');
  expect(pasteCells('1\n2', [], before, 1, 999)).toHaveProperty('message');
});

it('makes editable regressions and keeps parameters independent across fits', () => {
  const data = table(read('time,price\n1,5\n2,7\n3,9\n4,11'));
  const rows = [expr('m = 4'), data];
  for (const model of ['linear', 'quadratic', 'exponential'] as const) {
    const fit = tableFit(rows, data.columns, model);
    if ('message' in fit) throw new Error(fit.message);
    rows.push(expr(fit.text));
  }
  expect(rows[2]).toMatchObject({ text: 'price ~ m1 * time + b' });
  const results = evaluateDocument(rows, cleanSettings({}));
  for (const result of results.slice(2)) {
    expect(result.error).toBeUndefined();
    expect(result.value).toMatchObject({ t: 'record' });
  }
  expect(evaluateDocument([...rows, expr('m1 + b')], cleanSettings({})).at(-1)?.value).toBeCloseTo(5);
  expect(tableFit([], [], 'linear')).toHaveProperty('message');
  expect(tableFit([], read('1,2\n2,3'), 'quadratic')).toHaveProperty('message');
  expect(tableFit([], read('1,2\n2,\n3,6'), 'linear')).toEqual({ message: 'Fill both cells in row 2 before fitting.' });
});
