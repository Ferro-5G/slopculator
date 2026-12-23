import { describe, expect, it } from 'vitest';
import { cleanSettings, evaluateDocument, type GraphItem, type RowResult } from '../src/engine/document';
import { isWarningNote } from '../src/engine/errors';
import { EXAMPLE_LINES, withoutExample, type CanvasRow } from '../src/ui/canvas';
import { wholeAwareRange } from '../src/ui/slider';
import { sheetNames } from '../src/ui/typeset';
import { CURVE_EXAMPLE, curveExample, EXAMPLES, STARTERS, starterRows, WELCOME, type Example, type Starter } from '../src/ui/starters';

const dist = { cdf: true, min: '0', max: '1' };
const shaded = (lines: string[]): Starter => ({ id: 'normal', title: 'A', lines, dist });

describe('starterRows', () => {
  it.each([[['a']], [['a', 'b']], [['a', 'b', 'c']], [['a', 'b', 'c', 'd']]])('keeps every line of %j and shades only the last', (lines) => {
    const rows = starterRows(shaded(lines));
    expect(rows.map((r) => r.text)).toEqual(lines);
    expect(rows.map((r) => !!r.dist)).toEqual(lines.map((_, i) => i === lines.length - 1));
  });
  it('leaves an unshaded starter plain', () => {
    expect(starterRows({ id: 'sliders', title: 'A', lines: ['a', 'b'] })).toEqual([{ text: 'a' }, { text: 'b' }]);
  });
  it('gives each load its own copy of the shading', () => {
    const ex = shaded(['a']);
    expect(starterRows(ex)[0].dist).not.toBe(ex.dist);
  });
  it('holds every shipped starter', () => {
    for (const ex of [WELCOME, ...EXAMPLES, ...STARTERS]) expect(starterRows(ex).map((r) => r.text)).toEqual(ex.lines);
  });
  it('gives a line the range set for its name', () => {
    const range = { min: 1, max: 12, step: 1 };
    expect(starterRows({ id: 'x', title: 'A', lines: ['people = 4', 'tip = 20%', 'people + 1'], ranges: { people: range } })).toEqual([{ text: 'people = 4', slider: range }, { text: 'tip = 20%' }, { text: 'people + 1' }]);
  });
});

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

  const answers = (ex: Example, edit: Record<string, string> = {}) =>
    evaluateDocument(ex.lines.map((text, i) => ({ id: String(i), kind: 'expr', text: edit[text] ?? text })), cleanSettings({})).map((r) => r.value ?? r.error);
  const example = (id: string) => EXAMPLES.find((ex) => ex.id === id)!;

  it('opens on a bill whose total and share follow the bill and the tip', () => {
    expect(answers(WELCOME)).toEqual([80, 0.2, 96, 24]);
    expect(answers(WELCOME, { 'bill = 80': 'bill = 120' })).toEqual([120, 0.2, 144, 36]);
    expect(answers(WELCOME, { 'tip = 20%': 'tip = 15%' })).toEqual([80, 0.15, 92, 23]);
  });
  it('works out every everyday example', () => {
    expect(answers(example('bill'))).toEqual([80, 0.2, 4, 96, 24]);
    const [loan, rate, years, payment, interest] = answers(example('loan')) as number[];
    expect([loan, rate, years]).toEqual([20000, 0.06, 5]);
    // The amortization formula: loan · i / (1 − (1 + i)^−n).
    const i = 0.06 / 12;
    expect(payment).toBeCloseTo((20000 * i) / (1 - (1 + i) ** -60), 8);
    expect(payment).toBeCloseTo(386.6560306, 6);
    expect(interest).toBeCloseTo(payment * 60 - 20000, 8);
    const [, , sale, , total] = answers(example('discount')) as number[];
    expect(sale).toBe(45);
    expect(total).toBeCloseTo(48.6, 10);
  });
  it('keeps every answer in an example at both ends of its sliders', () => {
    for (const ex of [WELCOME, ...EXAMPLES]) {
      for (const line of ex.lines) {
        const [, name, typed, percent] = /^([a-z]+) = ([\d.]+)(%?)$/.exec(line) ?? [];
        if (!name) continue;
        const { min, max } = wholeAwareRange(Number(typed), ex.ranges?.[name]);
        for (const end of [min, max]) for (const got of answers(ex, { [line]: `${name} = ${end}${percent}` })) expect(got, `${ex.title}: ${name} = ${end}`).not.toBeTypeOf('string');
      }
    }
  });
  it('offers everyday sheets first on an empty one, with a curve among them', () => {
    expect(EXAMPLES.slice(0, 4).map((ex) => ex.id)).toEqual(['bill', 'loan', 'sliders', 'normal']);
    expect(EXAMPLES).toContain(CURVE_EXAMPLE);
    expect(new Set(EXAMPLES.map((ex) => ex.id)).size).toBe(EXAMPLES.length);
    for (const { id } of STARTERS) expect(EXAMPLES.some((ex) => ex.id === id), id).toBe(true);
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
