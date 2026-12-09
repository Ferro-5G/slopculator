import { describe, expect, it } from 'vitest';
import { readError } from '../src/engine/errors';
import { compile, Env, NO_ROW } from '../src/engine/evaluator';
import { plainValue, valueExpression } from '../src/engine/format';
import { parse } from '../src/engine/parser';
import { run, settingsOf, type Options } from './sheet';

const RAD = { deg: false, letters: false };
const CX = { ...RAD, complex: true };
const floats = (expr: string, options: Options = RAD) => {
  const env = new Env(settingsOf(options), { reachRow: () => {}, improve: () => undefined });
  return compile(parse(expr), env, [], NO_ROW)([]);
};
const matrix = (m: number[][]) => ({ t: 'matrix', m });
const vector = (...c: number[]) => ({ t: 'vector', c });
const complex = (re: number, im: number) => ({ t: 'complex', re, im });
const near = (x: number, wanted: number) => expect(x / wanted).toBeCloseTo(1, 12);

describe('linear algebra without exact arithmetic', () => {
  it.each([
    ['det([[1,2],[2,4]])', 0],
    ['rref([[1,2],[2,4]])', matrix([[1, 2], [0, 0]])],
    ['rank([[1,2],[2,4]])', 1],
    ['inv([[4]])', matrix([[0.25]])],
    ['rref([[0]])', matrix([[0]])],
    ['rank([[0,0],[0,0]])', 0],
    ['transpose([[1,2,3],[4,5,6]])', matrix([[1, 4], [2, 5], [3, 6]])],
    ['augment([[1],[2]], [3,4])', matrix([[1, 3], [2, 4]])],
    ['reflectx()*[2,3]', vector(2, -3)],
    ['[[0,0],[0,0]]^0', matrix([[1, 0], [0, 1]])],
    ['[[0,1],[1,0]]^-1', matrix([[0, 1], [1, 0]])],
    ['[[1e-200,0],[0,1]]^1', matrix([[1e-200, 0], [0, 1]])],
    ['[[1,1],[0,1]]^3', matrix([[1, 3], [0, 1]])],
    ['2*([[1,2],[3,4]]+identity(2))-[[1,2],[3,4]]', matrix([[3, 2], [3, 6]])],
    ['[[1,2],[3,4]]/2', matrix([[0.5, 1], [1.5, 2]])],
  ])('evaluates %s', (expr, value) => {
    expect(floats(expr)).toEqual(value);
  });

  it('pivots across mixed scales, agrees on rank, and solves against the right-hand side directly', () => {
    const m = '[[1e-200,1e200],[0,1e200]]';
    expect(floats(`rank(${m})`)).toBe(2);
    expect(floats(`rref(${m})`)).toEqual(matrix([[1, 0], [0, 1]]));
    expect(floats('linsolve([[1e-309]], [[1e-309]])')).toEqual(matrix([[1]]));
    expect(floats('linsolve([[1e-25,1],[1,1]],[2,3])')).toEqual(vector(1, 2));
    expect(floats('rref(hilbert(8))')).toEqual(floats('identity(8)'));
    expect(floats('rref([[1e308,1e308],[1e308,-1e308]])')).toEqual(floats('identity(2)'));
    expect(floats('rank([[1,1],[1,1+1e-13]])')).toBe(2);
    const inverse = floats('inv([[1,1],[1,1+1e-13]])') as ReturnType<typeof matrix>;
    expect(inverse.m[1][1] * (1 + 1e-13 - 1)).toBeCloseTo(1, 12);
  });

  it('keeps finite determinants, traces and products after large terms cancel', () => {
    expect(floats('det([[1e200,1e200],[1e200,1e200]])')).toBe(0);
    near(floats('det([[1e200,0,0,0],[0,1e200,0,0],[0,0,1e-200,0],[0,0,0,1e-200]])') as number, 1);
    near(floats('trace([[1e308,0,0],[0,1e308,0],[0,0,-1e308]])') as number, 1e308);
    expect(floats('dot([1e200,1e200,1],[1e200,-1e200,1])')).toBe(1);
    expect(floats('dot([1e20,1,1e20],[1,1,-1])')).toBe(1);
    expect(floats('dot([1e20,1e20,1e-200],[1,-1,1])')).toBe(1e-200);
    expect(floats('cross([1e200,1e200,1e200],[1e200,1e200,1e200])')).toEqual(vector(0, 0, 0));
    expect(floats('[[1e200,1e200]]*[[1e200],[-1e200]]')).toEqual(matrix([[0]]));
    expect(floats('mag([3,4])')).toBe(5);
    const direction = floats('unit([1.7e308,1.7e308])') as ReturnType<typeof vector>;
    direction.c.forEach((x) => near(x, Math.SQRT1_2));
  });

  it('keeps the characteristic polynomial of a badly scaled three-cycle', () => {
    const cycle = 'eig([[0,1e200,0],[0,0,1e200],[1e-200,0,0]])';
    const roots = floats(cycle, CX);
    if (typeof roots !== 'object' || roots.t !== 'list') throw new Error('Expected three eigenvalues');
    const [real, lower, upper] = roots.items;
    if (typeof real !== 'number' || typeof lower !== 'object' || lower.t !== 'complex'
      || typeof upper !== 'object' || upper.t !== 'complex') throw new Error('Expected one real root and a complex pair');
    const root = Math.cbrt(1e200);
    near(real, root);
    near(lower.re, -root / 2);
    near(lower.im, -root * Math.sqrt(3) / 2);
    near(upper.im, root * Math.sqrt(3) / 2);
    expect(() => floats(cycle)).toThrow(/Complex mode/);
    expect(floats('eig([[0]])')).toEqual({ t: 'list', items: [0] });
  });

  it.each([
    ['inv([[1,2],[2,4]])', /singular/],
    ['linsolve([[1,2],[2,4]], [3,6])', /no unique solution/],
    ['[[0]]^-1', /singular/],
    ['det([[1,2]])', /square matrix/],
    ['trace([[1,2]])', /square matrix/],
    ['[[1,2]]^0', /square matrices/],
    ['[[1]]^0.5', /whole numbers/],
    ['[[1,2]]*[[1]]', /inner sizes/],
    ['[[1,2]]+[[1]]', /sizes must match/],
    ['linsolve([[1,2]], [3])', /square matrix/],
    ['linsolve(identity(2), [[3]])', /one row for each/],
    ['dot([1,2],[1,2,3])', /different sizes/],
    ['cross([1,2],[1,2])', /3D vectors/],
    ['unit([0,0])', /no direction/],
    ['[[1e200]]^2', /float range/],
    ['eig([[1e308,1e308],[1e308,1e308]])', /float range/],
  ])('diagnoses %s', (expr, reason) => {
    expect(() => floats(expr, CX)).toThrow(reason);
  });
});

describe('complex values at float and sheet precision', () => {
  it('keeps both components of extreme roots and the logarithm of an oversized modulus', () => {
    const root = floats('sqrt(1.7e308+1.7e308i)', CX) as ReturnType<typeof complex>;
    near(root.re / Math.sqrt(1.7e308), Math.sqrt((Math.SQRT2 + 1) / 2));
    near(root.im / Math.sqrt(1.7e308), Math.sqrt((Math.SQRT2 - 1) / 2));
    const small = floats('sqrt(1e200+1i)', CX) as ReturnType<typeof complex>;
    near(small.re, 1e100);
    near(small.im, 5e-101);
    const left = floats('(-1e200+i)^0.5', CX) as ReturnType<typeof complex>;
    near(left.re, 5e-101);
    near(left.im, 1e100);
    const log = floats('ln(1.7e308+1.7e308i)', CX) as ReturnType<typeof complex>;
    near(log.re, Math.log(1.7e308) + Math.LN2 / 2);
    near(log.im, Math.PI / 4);
  });

  it('divides with Smith scaling and inverts before taking a negative integer power', () => {
    expect(floats('(1e308+1e308i)/(1e308-1e308i)', CX)).toEqual(complex(0, 1));
    expect(floats('(1e-308-1e-308i)/(1e-308+1e-308i)', CX)).toEqual(complex(0, -1));
    near(floats('(1e160+i)^-2', CX) as number, 1e-320);
    expect(floats('(2+i)*(2-i)', CX)).toBe(5);
    expect(floats('conj(2-i)-2i', CX)).toEqual(complex(2, -1));
    expect(floats('re(3-4i)+im(3-4i)', CX)).toBe(-1);
    expect(floats('abs(3+4i)', CX)).toBe(5);
  });

  it('keeps exponential components finite and does not wrap imaginary degrees', () => {
    const exp = floats('exp(710+i*pi/4)', CX) as ReturnType<typeof complex>;
    near(exp.re, Math.exp(710 - Math.LN2 / 2));
    near(exp.im, exp.re);
    expect(floats('exp(pi*i)', CX)).toBe(-1);
    const sine = floats('sin(360i)', { ...CX, deg: true }) as ReturnType<typeof complex>;
    near(sine.im, Math.sinh(2 * Math.PI));
    expect(floats('tan(1000i)', CX)).toEqual(complex(0, 1));
    expect(() => floats('asin(i)', CX)).toThrow(/real number/);
  });

  it('round-trips polar values and both forms of copyable complex output', () => {
    const polar = floats('polar(3+4i)', { ...CX, deg: true }) as { rows: { value: number }[] };
    const [r, theta] = polar.rows.map((part) => part.value);
    expect(r).toBe(5);
    const z = floats(`${r}*(cos(${theta}) + i*sin(${theta}))`, { ...CX, deg: true }) as ReturnType<typeof complex>;
    near(z.re, 3);
    near(z.im, 4);
    expect(floats('arg(-1+i)', CX)).toBeCloseTo(3 * Math.PI / 4, 14);

    const { value, precise } = run(['1/3 - (2/7)*i'], CX).results[0];
    expect(value).toEqual(complex(1 / 3, -2 / 7));
    const exact = plainValue(value!, { exact: true, places: null, percent: false }, false, precise);
    expect(floats(exact, CX)).toEqual(value);
    expect(floats(valueExpression(value!, precise)!, CX)).toEqual(value);
  });

  it('reports division, units and out-of-range math without a NaN value', () => {
    const { results } = run(['(1+i)/0', 'convert(1+i, "m", "ft")', 'arg(0)', 'sqrt(1e308+1e308i)'], CX);
    expect(readError(results[0].error!)).toEqual({ k: 'divZero' });
    expect(results[1].error).toMatch(/real number.*complex/);
    expect(results[2].error).toMatch(/undefined/);
    expect(results[3].value).toMatchObject({ t: 'complex' });
    expect(() => floats('(1e200+1e200i)^2', CX)).toThrow(/float range/);
  });
});
