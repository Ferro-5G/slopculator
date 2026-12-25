import { describe, expect, it } from 'vitest';
import { cleanSettings, evaluateDocument, type RowInput } from '../src/engine/document';
import { run } from './sheet';

const settings = cleanSettings({ lineNames: false });

describe('large sheets', () => {
  it('keeps a formula column aligned through blank, erroneous and nonfinite cells', () => {
    const counts = Array.from({ length: 8 }, (_, i) => String(i));
    counts[4] = '';
    counts[5] = '1/0';
    counts[6] = '1e999';
    const input: RowInput = {
      id: 'table',
      kind: 'table',
      columns: [{ header: 'u_1', cells: counts }, { header: '1/u_1', cells: [] }],
    };
    const result = evaluateDocument([input], settings)[0];
    expect(result.table?.columns[0].values).toEqual([0, 1, 2, 3, null, null, null, 7]);
    expect(result.table?.columns[1].values).toEqual([null, 1, 0.5, 1 / 3, null, null, null, 1 / 7]);
    expect(result.graph[0]).toMatchObject({ type: 'points' });
    expect(result.graph[0].type === 'points' && result.graph[0].pts.flat().every(Number.isFinite)).toBe(true);
  });
});

describe('distribution graph bounds', () => {
  it.each(['normaldist(0,1)', 'binomdist(50,.5)'])('rejects invalid shading on %s and accepts open bounds', text => {
    const shade = (min: string, max: string) =>
      evaluateDocument([{ id: 'dist', kind: 'expr', text, dist: { cdf: true, min, max } }], settings)[0];
    for (const [min, max] of [['2', '-2'], ['1e999 - 1e999', '1']]) {
      const r = shade(min, max);
      expect(r.distError).toBeTruthy();
      expect(r.distProb).toBeUndefined();
      expect(r.graph[0]).not.toHaveProperty('shade');
    }
    expect(shade('-1e999', '1e999').distProb).toBe(1);
  });

  it('rejects a normal distribution with nonfinite parameters', () => {
    const result = run(['normaldist(1e999,1)', 'normaldist(0,1e999)']);
    expect(result.lines.every(r => r.error)).toBe(true);
  });

  it('gets the whole area of a large binomial without summing its terms', () => {
    const result = evaluateDocument([{
      id: 'big', kind: 'expr', text: 'binomdist(1e15,0.5)', dist: { cdf: true, min: '', max: '' },
    }], settings)[0];
    expect(result.distProb).toBe(1);
  });
});

describe('extreme conversions', () => {
  it('converts without overflowing or underflowing on the base-unit step', () => {
    const { lines } = run(['convert(1e308,"atm","bar")', 'convert(1e-320,"in","cm")', 'convert(5e-324,"mm","cm")']);
    expect(lines.map(r => r.value)).toEqual([1.01325e308, 2.54e-320, 0]);
  });
});
