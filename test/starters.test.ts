import { describe, expect, it } from 'vitest';
import { cleanSettings, evaluateDocument, type GraphItem } from '../src/engine/document';
import { isWarningNote } from '../src/engine/errors';
import { EXAMPLE_LINES } from '../src/ui/canvas';
import { STARTERS, starterRows, type Starter } from '../src/ui/starters';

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
    for (const ex of STARTERS) expect(starterRows(ex).map((r) => r.text)).toEqual(ex.lines);
  });
});

describe('shipped sheets', () => {
  const templates = [
    { title: 'Welcome example', rows: EXAMPLE_LINES, graph: 'fx' },
    ...STARTERS.map((ex) => ({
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
