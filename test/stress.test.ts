import { describe, expect, it } from 'vitest';
import { cleanSettings, evaluateDocument, MAX_EXPR_LENGTH, type RowInput } from '../src/engine/document';
import { run } from './sheet';

const settings = cleanSettings({ lineNames: false });

describe('large sheets', () => {
  it('resolves 60 dependent definitions and catches cycles and long expressions', () => {
    const definitions = Array.from({ length: 60 }, (_, i) => `a_${i + 1} = a_${i} + 1`);
    const sheet = run(['a_0 = 1', ...definitions, 'a_60 + 1'], { letters: false });
    expect(sheet.lines.at(-1)?.value).toBe(62);
    for (const lines of [['a=a+1'], ['a=b+1', 'b=a+1'], ['f(x)=g(x)', 'g(x)=f(x)', 'f(1)']]) {
      expect(run(lines, { letters: false }).lines.at(-1)?.error).toBeTruthy();
    }
    expect(run(['sin(t)=t+7', 'sin(2)']).lines[1].value).toBe(9);
    expect(run(['1+'.repeat(MAX_EXPR_LENGTH / 2 - 1) + '1']).lines[0].error).toBeTruthy();
  });

  it('keeps a 54-row formula column aligned through blank, erroneous and nonfinite cells', () => {
    const counts = Array.from({ length: 54 }, (_, i) => String(i));
    counts[4] = '';
    counts[5] = '1/0';
    counts[6] = '1e999';
    const input: RowInput = {
      id: 'table',
      kind: 'table',
      columns: [{ header: 'u_1', cells: counts }, { header: '1/u_1', cells: [] }],
    };
    const result = evaluateDocument([input], settings)[0];
    expect(result.table?.columns[0].values.slice(0, 8)).toEqual([0, 1, 2, 3, null, null, null, 7]);
    expect(result.table?.columns[1].values.slice(0, 8)).toEqual([null, 1, 0.5, 1 / 3, null, null, null, 1 / 7]);
    expect(result.table?.columns[1].values).toHaveLength(54);
    expect(result.graph[0]).toMatchObject({ type: 'points' });
    expect(result.graph[0].type === 'points' && result.graph[0].pts.flat().every(Number.isFinite)).toBe(true);
  });

  it('evaluates a 54-point regression, a long range and a 40×40 determinant', () => {
    const xs = Array.from({ length: 54 }, (_, i) => i);
    const ys = xs.map(x => x * 3 + 2);
    const identity = xs.slice(0, 40).map(i => '[' + xs.slice(0, 40).map(j => Number(i === j)).join(',') + ']').join(',');
    const result = run([`u_1 = {${xs}}`, `v_1 = {${ys}}`, 'v_1 ~ m u_1 + b', 'm', 'b', 'sum([1...9000])', `det([${identity}])`]);
    expect(result.lines.slice(-4).map(r => r.value)).toEqual([3, 2, 40504500, 1]);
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

  it('handles temperature offsets, absolute zero and dimension errors', () => {
    const { lines } = run(['convert(0,"°C","°F")', 'convert(-459.67,"°F","K")', 'convert(-1,"K","°C")', 'convert(1,"m","kg")', 'convert(1,"xyz","m")']);
    expect(lines.slice(0, 2).map(r => r.value)).toEqual([32, 0]);
    expect(lines.slice(2).every(r => r.error)).toBe(true);
  });
});
