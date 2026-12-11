import { describe, expect, it } from 'vitest';
import { cleanSettings, evaluateDocument } from '../src/engine/document';
import { readError } from '../src/engine/errors';
import { asymptoteAcross } from '../src/ui/plotmodel';
import { findMarks } from '../src/ui/pois';

const line = (text: string) => evaluateDocument([{ id: 'a', kind: 'expr', text }], cleanSettings({}))[0];

describe('pasted numeric literals', () => {
  it.each([2, 16])('reads the whole base-%i literal after an operator', (radix) => {
    const n = (1n << 300n) + 17n;
    const prefix = radix === 2 ? '0B' : '0X';
    expect(line(`1 + ${prefix}${n.toString(radix)} - ${n}`).value).toBe(1);
  });

  it('checks the significant bits before constructing a hexadecimal integer', () => {
    expect(readError(line('0x' + 'f'.repeat(16_400)).error!).k).toBe('tooBig');
    expect(line('0x' + '0'.repeat(16_400) + 'f').value).toBe(15);
  });

  it.each([
    ['1,234 ft to m', 376.1232],
    ['1\u00a0234 ft to m', 376.1232],
    ['1\u202f234.123\u2009456 m to cm', 123412.3456],
    ['convert −1.2ᴇ−3 m into mm', -1.2],
    ['1,234E-2 ft in m', 3.761232],
    ['1.25e2ft to m', 38.1],
  ])('converts %s', (expr, expected) => {
    expect(line(String(expr)).value).toBe(expected);
  });

  it.each(['1,25 m to cm', '12,34,567 m to cm', '1 2 ft to m'])('rejects ambiguous grouping in %s', (expr) => {
    expect(line(expr).error).toBeTruthy();
  });
});

describe('roots and graph discontinuities', () => {
  it.each(['1/x', '1/(x-.37)'])('rejects a guessed root of %s as the iterates escape to infinity', (f) => {
    expect(line(`solve(${f},x,1)`).error).toMatch(/No solution/);
  });

  it.each([
    ['solve(x,x,-1e308,1e308)', 0],
    ['solve(5e-322*(x-0.123)=0,x,-1,1)', 0.123],
    ['solve((x-0.123)*(-5e-322),x,-1,1)', 0.123],
    ['solve(0=(x-0.123)/1e308,x,-1,1)', 0.123],
    ['solve(x-1.253456e308,x,1e308,1.5e308)', 1.253456e308],
  ])('scans and bisects finite limits in %s', (expr, expected) => {
    expect(line(String(expr)).value).toBe(expected);
  });

  it('returns both roots in a narrow scan window', () => {
    expect(line('solve((x-1e-10)*(x-2e-10),x,0,3e-10)').value).toEqual({ t: 'list', items: [1e-10, 2e-10] });
  });

  it('preserves the x coordinate of a zero on a tall vertical scale', () => {
    const marks = findMarks([{ f: (x) => 1e100 * (x - 2) }], [0, 1, 2, 3], 1e101, false);
    expect(marks).toContainEqual(expect.objectContaining({ kind: 'zero', x: 2 }));
  });

  it('rejects a small jump across zero and the corresponding false intersection', () => {
    const f = (x: number) => x < 0.31 ? -1e-200 : 1e-200;
    expect(findMarks([{ f }, { f: () => 0 }], [-1, 0, 1], 1e-199, false)).toEqual([]);
  });

  it('finds a pole when multiplying the samples would underflow', () => {
    const f = (x: number) => 1e-200 / (x - 0.37);
    expect(asymptoteAcross(f, 0, f(0), 1, f(1))).toBeCloseTo(0.37, 12);
  });
});

describe('finite finance and statistics results', () => {
  it.each([
    ['fvannuity(1,1100,1e-100)', 1.358298529049386e231],
    ['pvannuity(-.5,1024,1e-10)', 3.595386269724632e298],
    ['pmt(-.5,1100,1e100)', 3.681075914511431e-232],
    ['simple(1e-200,1e200,1e200)', 1e200],
    ['fvannuity(5e-324,1.5,1e200)', 1.5e200],
    ['pvannuity(-5e-324,1.5,1e200)', 1.5e200],
    ['pmt(5e-324,1.5,1e200)', 1e200 / 1.5],
  ])('preserves the finite answer to %s', (expr, expected) => {
    expect(Number(line(String(expr)).value) / Number(expected)).toBeCloseTo(1, 12);
  });

  it('keeps small terms in a graphed mean when large terms cancel', () => {
    const graph = line('y=mean({x,123,-x})').graph[0];
    expect(graph.type === 'fx' && graph.f(1e80)).toBe(41);
  });
});
