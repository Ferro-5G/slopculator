import { describe, expect, it } from 'vitest';
import { evaluateDocument } from '../src/engine/document';
import { formatValue, recordCell, type DisplayOpts } from '../src/engine/format';
import type { Settings } from '../src/engine/evaluator';
import type { RecordV } from '../src/engine/values';

const DEG: Settings = { deg: true, complex: false, sample: false };
const RAD: Settings = { ...DEG, deg: false };
const OFF: Settings = { ...DEG, working: false };
const O: DisplayOpts = { places: null, exact: false, percent: false };

const last = (text: string, s: Settings = DEG) => evaluateDocument([{ id: 'a', kind: 'expr', text }], s)[0];
const shown = (text: string, s: Settings = DEG) => {
  const r = last(text, s);
  if (r.error) throw new Error(r.error);
  return formatValue(r.value!, O);
};

describe('solve over a range', () => {
  it('lists every solution, which the plain search misses in degrees', () => {
    expect(shown('solve(sin(x) = 0.5, x)')).toBe('30');
    expect(shown('solve(sin(x) = 0.5, x, 0, 360)')).toBe('{30, 150}');
  });
  it('finds roots the curve only touches', () => {
    expect(shown('solve(sin(x) = 1, x, 0, 360)')).toBe('90');
    expect(shown('solve(cos(x) = 1, x, 0, 720)')).toBe('{0, 360, 720}');
    expect(last('solve(sin(x) = 1, x, 0, 2π)', RAD).value as number).toBeCloseTo(Math.PI / 2, 8);
    expect(shown('solve((x - 1.25)^2 = 0, x, 0, 3)')).toBe('1.25');
  });
  it('does not report a pole as a root', () => {
    expect(shown('solve(tan(x) = 0, x, 0, 360)')).toBe('{0, 180, 360}');
    expect(last('solve(1/x = 0, x, -1, 1)').error).toMatch(/No solution/);
  });
  it('turns away a backwards range and a curve that never reaches the value', () => {
    expect(last('solve(x = 1, x, 5, 0)').error).toMatch(/low end comes first/);
    expect(last('solve(sin(x) = 2, x, 0, 360)').error).toMatch(/No solution found for x from 0° to 360°/);
  });
});

describe('Working', () => {
  const lines = ['sin(30)', 'arclen(10, 90)', 'torad(180)'];
  it('never changes an answer', () => {
    for (const text of lines) for (const deg of [true, false]) {
      expect(last(text, { ...DEG, deg }).value).toEqual(last(text, { ...DEG, deg, working: false }).value);
    }
  });
  it('flips its notes with Working, plotted points included', () => {
    expect([DEG, OFF, DEG].map((s) => last('(sin(30), 1)', s).notes.length)).toEqual([1, 0, 1]);
    expect([DEG, OFF, DEG].map((s) => last('sin(30)', s).notes.length)).toEqual([1, 0, 1]);
  });
});

describe('unit circle and tangent', () => {
  it('shows exact beside decimal, with a figure', () => {
    const v = last('unitcircle(60)').value as RecordV;
    expect(v.figure).toMatchObject({ kind: 'unit-circle', cos: 0.5 });
    expect(recordCell(v, v.rows[2].value, O)).toMatch(/^√3\/2 ≈ 0\.866/);
    expect(recordCell(v, v.rows[1].value, O)).toBe('1/2 ≈ 0.5');
    expect(recordCell(v, v.rows[0].value, O)).toBe('(1/2, √3/2)');
  });
  it('is the plain table with Working off', () => {
    const v = last('unitcircle(60)', OFF).value as RecordV;
    expect(v.figure).toBeUndefined();
    expect(recordCell(v, v.rows[1].value, O)).toBe('0.5');
  });
  it('tanform uses the tangent period and its asymptote', () => {
    const rows = (s: Settings) => (last('tanform(1, 2, 0, 0)', s).value as RecordV).rows.map((r) => r.value);
    expect(rows(DEG).slice(0, 2)).toEqual([1, 90]);
    expect(rows(DEG)[4]).toBe(45);
    expect(rows(RAD)[1]).toBeCloseTo(Math.PI / 2, 12);
  });
});
