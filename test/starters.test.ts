import { describe, expect, it } from 'vitest';
import { cleanSettings, evaluateDocument, type GraphItem, type RowResult } from '../src/engine/document';
import { isWarningNote } from '../src/engine/errors';
import { EXAMPLE_LINES, withoutExample, type CanvasRow } from '../src/ui/canvas';
import { sheetNames } from '../src/ui/typeset';
import { CURVE_EXAMPLE, curveExample, EXAMPLES, starterRows, WELCOME } from '../src/ui/starters';

describe('shipped sheets', () => {
  const templates = [
    { title: 'Welcome example', rows: EXAMPLE_LINES, graph: 'fx' },
    ...[WELCOME, ...EXAMPLES].map((ex) => ({
      title: ex.title,
      rows: starterRows(ex),
      graph: ex.id === 'normal' ? 'normal' : ex.id === 'sliders' ? 'fx' : undefined,
    })),
  ];

  it.each(templates)('evaluates every line in $title', ({ rows, graph }) => {
    const results = evaluateDocument(rows.map((row, i) => ({ ...row, id: String(i), kind: 'expr' })), cleanSettings({}));
    for (const [i, row] of results.entries()) {
      const text = rows[i].text;
      expect(row.error, text).toBeUndefined();
      expect(row.distError, text).toBeUndefined();
      expect(row.warnings ?? [], text).toEqual([]);
      expect(row.notes.filter(isWarningNote), text).toEqual([]);
      if (row.value !== undefined) {
        // JSON replaces NaN and infinities with null. None of these templates returns a nullable value.
        expect(JSON.stringify(row.value), text).not.toContain('null');
      } else expect(row.graph.length, text).toBeGreaterThan(0);
    }
    const items: GraphItem[] = results.flatMap((row) => row.graph);
    expect(items.map((item) => item.type)).toEqual(graph ? [graph] : []);
    for (const item of items) {
      if (item.type === 'fx') expect(Number.isFinite(item.f(2))).toBe(true);
    }
    if (graph === 'normal') expect(results.at(-1)?.distProb).toBeCloseTo(0.8185946141, 9);
  });
});

describe('taking the example off a sheet with lines of its own', () => {
  const sheet = (...own: string[]) => {
    const rows = [...starterRows(WELCOME).map((r) => ({ ...r, example: true })), ...own.map((text) => ({ text }))]
      .map((r, i) => ({ ...r, id: String(i), kind: 'expr' as const }));
    return { rows, results: evaluateDocument(rows, cleanSettings({})) };
  };
  const left = (...own: string[]) => { const { rows, results } = sheet(...own); return withoutExample(rows, results); };
  it('takes all of it when nothing reads it', () => {
    expect(left()).toEqual([]);
    expect(left('2 + 2').map((r) => r.text)).toEqual(['2 + 2']);
  });
  it('leaves the lines that one of theirs reads, however far back, as their own', () => {
    expect(left('bill * 2').map((r) => r.text)).toEqual(['bill = 80', 'bill * 2']);
    const rows = left('half = total / 2');
    expect(rows.map((r) => r.text)).toEqual(['bill = 80', 'tip = 20%', 'total = bill + bill * tip', 'half = total / 2']);
    expect(rows.some((r) => 'example' in r && r.example)).toBe(false);
  });
  it('leaves the lines that a table of theirs reads, in a cell or a formula', () => {
    const table = (columns: { header: string; cells: string[] }[]) => {
      const { rows: example } = sheet();
      const rows: CanvasRow[] = [...example, { id: 'mine', kind: 'table', columns }];
      const results = evaluateDocument(rows, cleanSettings({}));
      const after = withoutExample(rows, results);
      const values = (r: RowResult) => r.table?.columns.map((c) => c.values);
      expect(values(evaluateDocument(after, cleanSettings({})).at(-1)!)).toEqual(values(results.at(-1)!));
      return after.flatMap((r) => (r.kind === 'expr' ? [r.text] : []));
    };
    expect(table([{ header: 'n', cells: ['1', '2'] }, { header: 'cost', cells: ['3', '4'] }])).toEqual([]);
    expect(table([{ header: 'n', cells: ['1', 'bill / 2'] }, { header: 'cost', cells: ['3', '4'] }])).toEqual(['bill = 80']);
    expect(table([{ header: 'n', cells: ['1', '2'] }, { header: 'n * tip', cells: [] }])).toEqual(['tip = 20%']);
    expect(table([{ header: 'n', cells: ['ans'] }, { header: 'cost', cells: ['3'] }])).toEqual(WELCOME.lines);
  });
  it('plots a curve whose slider is a name the sheet has free', () => {
    const own = ['a = 7', 'a * 2', 'b(t) = t + 1'];
    const kept = left(...own);
    const lines = [...curveExample(sheetNames(kept)).lines, ...kept.map((r) => r.text)];
    expect(lines).toEqual(['c = 1', 'y = c(x - 1)^2 - 3', ...own]);
    const results = evaluateDocument(lines.map((text, i) => ({ id: String(i), kind: 'expr', text })), cleanSettings({}));
    expect(results.map((r) => r.error)).toEqual(lines.map(() => undefined));
    expect(curveExample(sheetNames([])).lines).toEqual(CURVE_EXAMPLE.lines);
  });
  it('still finds a free name when the sheet uses every letter', () => {
    const own = [...[...'abckmnpqrstuvw'].map((c) => `${c} = 2`), 'a1 = 3'];
    const lines = [...curveExample(sheetNames(own.map((text, i) => ({ id: String(i), kind: 'expr', text })))).lines, ...own];
    expect(lines.slice(0, 2)).toEqual(['a2 = 1', 'y = a2(x - 1)^2 - 3']);
    const results = evaluateDocument(lines.map((text, i) => ({ id: String(i), kind: 'expr', text })), cleanSettings({}));
    expect(results.map((r) => r.error)).toEqual(lines.map(() => undefined));
    expect(results[1].graph.map((g) => g.type)).toEqual(['fx']);
  });
});
