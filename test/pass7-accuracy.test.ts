import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { run, type Options } from './sheet';

const RAD = { deg: false, letters: false };
const CX = { ...RAD, complex: true };
const line = (expr: string, options: Options = RAD) => run([expr], options).lines[0];
const value = (expr: string, options: Options = RAD) => {
  const result = line(expr, options);
  expect(result.error, expr).toBeUndefined();
  return result.value;
};
const close = (actual: unknown, expected: number, tolerance = 1e-10) => {
  expect(typeof actual).toBe('number');
  expect(Math.abs((actual as number) / expected - 1)).toBeLessThanOrEqual(tolerance);
};
const fit = (expr: string) => {
  const { rows } = value(expr) as { rows: { label: string; value: unknown; key?: string }[] };
  return Object.fromEntries(rows.map((row) => [row.key ?? row.label, row.value]));
};
const complex = (re: number, im: number) => ({ t: 'complex', re, im });

describe('calculus at the limits of float evaluation', () => {
  it('handles improper, endpoint-singular and reversed integrals', () => {
    close(value('integral(exp(-x^2),x,-inf,inf)'), Math.sqrt(Math.PI));
    close(value('integral(1/sqrt(1-x),x,0,1)'), 2);
    close(value('integral(sin(500*x),x,1,0)'), (Math.cos(500) - 1) / 500);
    expect(line('integral(1/(x-0.1),x,-1,1)').error).toBeTruthy();
  });
  it('samples around literal-shifted narrow peaks', () => {
    close(value('integral(exp(-((x-0.1234567)/1e-5)^2),x,0,1)'), 1e-5 * Math.sqrt(Math.PI));
    close(value('integral(1e-6/((x-0.1234567)^2+1e-12),x,0,1)'),
      Math.atan((1 - 0.1234567) / 1e-6) + Math.atan(0.1234567 / 1e-6));
  });
  it('integrates over a width larger than the largest or equal to the smallest positive double', () => {
    expect(value('integral(1e-308,x,-1e308,1e308)')).toBe(2);
    expect(value('integral(1,x,0,5e-324)')).toBe(Number.MIN_VALUE);
  });
  it('checks derivatives against polynomial identities', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 9 }), fc.integer({ min: 1, max: 8 }), (a, x) => {
      close(value(`deriv(${a}*x^3,x,${x})`), 3 * a * x * x);
      close(value(`deriv2(${a}*x^3,x,${x})`), 6 * a * x);
    }), { seed: 120701, numRuns: 30 });
    expect(line('deriv(abs(x),x,0)').error).toContain('corner');
    expect(line('deriv2(abs(x),x,0)').error).toContain('settle');
  });
  it('keeps Riemann orientation and tangent slope', () => {
    const { lines } = run(['f(x)=x^2', 'riemann(f,2,0,4)', 'tangent(f,2)'], RAD);
    expect(lines[1].value).toBe(-2.625);
    const tangent = lines[2].value as { rows: { value: unknown }[] };
    close(tangent.rows[0].value, 4);
    expect(tangent.rows[1].value).toEqual({ t: 'point', c: [2, 4] });
    close(tangent.rows[2].value, -4);
  });
});

describe('equations and polynomial scaling', () => {
  it('keeps tiny roots and detects crossings of a tiny residual', () => {
    expect(value('solve(x=1e-18,x,0)')).toBe(1e-18);
    expect(value('solve(1e-200*(x^2-4)=0,x,-7,7)')).toEqual({ t: 'list', items: [-2, 2] });
  });
  it('finds a touching root without accepting a nearby nonzero minimum', () => {
    expect(value('solve((x-1)^4=0,x,0,3)')).toBe(1);
    expect(line('solve((x-1)^2+1e-12=0,x,0.12,1.8)').error).toContain('No solution');
    expect(line('solve(x^2=-1,x,-5,5)').error).toContain('No solution');
    expect(value('solve(x^2=9,x,2)')).toBe(3);
  });
  it('checks quadratic roots against their factors over a wide coefficient range', () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 99 }), fc.integer({ min: 1, max: 99 }),
      fc.constantFrom(-250, -200, -100, -3, 0, 3, 100, 200, 250),
      (m, n, e) => {
        const { items } = value(`quad(1e${e},${m - n}e${e},-${m * n}e${e})`) as { items: number[] };
        close(items[0], -m);
        close(items[1], n);
      },
    ), { seed: 120702, numRuns: 70 });
    expect(value('quad(1,1e12,1)')).toEqual({ t: 'list', items: [-1e12, -1e-12] });
    expect(value('quad(0,3,12)')).toBe(-4);
    expect(value('quad(1e200,1e200,-2e200)')).toEqual({ t: 'list', items: [-2, 1] });
    expect(value('quad(1e-200,1e-200,-2e-200)')).toEqual({ t: 'list', items: [-2, 1] });
    expect(value('quad(1,0,1)', CX)).toEqual({ t: 'list', items: [complex(0, -1), complex(0, 1)] });
  });
  it('checks high-degree roots against roots of unity at high and low scales', () => {
    expect(value('roots({0,1,-3,3,-1})')).toBe(1);
    expect(value('roots(1,0,0,0,0,-1e300)')).toBe(1e60);
    expect(value('roots(1,0,0,0,0,-1e-300)')).toBe(1e-60);
    expect(value(`roots(1,${'0,'.repeat(19)}-1e300)`)).toEqual({ t: 'list', items: [-1e15, 1e15] });
    const result = value('roots(1,0,0,0,0,-1e300)', CX) as { items: (number | { re: number; im: number })[] };
    expect(result.items).toHaveLength(5);
    for (const z of result.items) {
      const [re, im] = typeof z === 'number' ? [z, 0] : [z.re, z.im];
      close(Math.hypot(re, im), 1e60);
      expect(Math.abs(Math.sin(5 * Math.atan2(im, re)))).toBeLessThan(1e-12);
      expect(Math.cos(5 * Math.atan2(im, re))).toBeCloseTo(1, 12);
    }
  });
});

describe('probability and fits', () => {
  it('checks both normal tails, quantile round trips and t at small and large df', () => {
    for (const expr of ['normalcdf(-8)', 'normalcdf(8,inf)']) close(value(expr), 6.220960574271784e-16, 1e-12);
    close(value('invNorm(1e-12)'), -7.034483825301132);
    close(value('invNorm(0.999999999999)'), 7.0344869100478356);
    close(value('normalcdf(invNorm(1e-12))'), 1e-12);
    close(value('invT(1e-12,1)'), -1 / Math.tan(Math.PI * 1e-12));
    close(value('tcdf(-1e12,1)'), Math.atan(1e-12) / Math.PI);
    close(value('invT(1e-12,1e12)'), -7.034483825301132, 2e-11);
    close(value('chi2cdf(37,inf,2)'), Math.exp(-37 / 2));
  });
  it('checks large discrete probabilities against symmetry, recurrence and a mode estimate', () => {
    const p = value('binompdf(1000000,0.5,500000)') as number;
    close(p, Math.sqrt(2 / (Math.PI * 1e6)) * (1 - 1 / (4e6)), 1e-11);
    close(value('binomcdf(1000000,0.5,500000)'), (1 + p) / 2, 1e-9);
    const poisson = value('poissonpdf(1e6,1e6)') as number;
    close(poisson, (1 - 1 / (12e6)) / Math.sqrt(2 * Math.PI * 1e6), 1e-11);
    close(value('poissoncdf(1e6,1e6)-poissoncdf(1e6,999999)'), poisson, 1e-9);
  });
  it('keeps regression scale and handles constant or invalid data explicitly', () => {
    expect(line('linreg({1,1},{1,2})').error).toContain('All x values are the same');
    expect(fit('linreg({1,2},{3,3})')).toEqual({ a: 0, b: 3 });
    expect(fit('linreg({1e16,1e16+2,1e16+4},{1,3,5})')).toMatchObject({ a: 1, r2: 1 });
    expect(fit('linreg({1e300,2e300,3e300},{1e300,2e300,3e300})')).toEqual({ a: 1, b: 0, r: 1, r2: 1 });
    expect(fit('quadreg({1e10,1e10+1,1e10+2,1e10+3},{1,2,5,10})')).toMatchObject({ a: 1, R2: 1 });
    expect(line('expreg({1,2},{1,-1})').error).toContain('positive');
    expect(fit('expreg({1,2,3},{4,4,4})')).toMatchObject({ a: 4, b: 1 });
  });
  it('agrees on percentile interpolation, quartiles and the five-number summary', () => {
    expect(value('percentile({9,1,7,3},25)')).toBe(2.5);
    expect(fit('quartiles({9,1,7,3})')).toMatchObject({ Q1: 2, Q2: 5, Q3: 8, IQR: 6 });
    expect(fit('fivenum({9,1,7,3})')).toMatchObject({ min: 1, Q1: 2, median: 5, Q3: 8, max: 9 });
  });
});

describe('matrix, vector and complex boundaries', () => {
  it('matches elimination identities and signals singular systems', () => {
    expect(value('det([[1,2],[2,4]])')).toBe(0);
    expect(line('inv([[1,2],[2,4]])').error).toContain('singular');
    expect(line('linsolve([[1,2],[2,4]],{3,6})').error).toContain('no unique solution');
    expect(value('rref([[1,2],[2,4]])')).toEqual({ t: 'matrix', m: [[1, 2], [0, 0]] });
    expect(value('det([[1,1],[1,1.00000000000001]])')).toBe(1e-14);
    expect(value('linsolve([[1,1],[1,1+1e-20]],{1,1})')).toEqual({ t: 'vector', c: [1, 0] });
  });
  it.each([
    ['[[0]]', [0]], ['[[7]]', [7]], ['[[0,-1],[1,0]]', [complex(0, -1), complex(0, 1)]],
    ['[[2,1,0],[1,2,0],[0,0,4]]', [1, 3, 4]], ['[[1,1,0],[0,1,1],[0,0,1]]', [1, 1, 1]],
    ['[[0,1e200,0],[1e200,0,0],[0,0,1]]', [-1e200, 1, 1e200]],
    ['[[0,1.7976931348623157e308],[1.7976931348623157e308,0]]', [-Number.MAX_VALUE, Number.MAX_VALUE]],
  ])('finds eigenvalues of %s', (matrix, items) => {
    expect(value(`eigen(${matrix})`, CX)).toEqual({ t: 'list', items });
  });
  it('finds vector angles without overflowing their lengths', () => {
    expect(value('angle(⟨1,2⟩,⟨2,4⟩)')).toBe(0);
    expect(value('angle(⟨1,2⟩,⟨-2,-4⟩)')).toBe(Math.PI);
    expect(line('angle(⟨0,0⟩,⟨1,0⟩)').error).toContain('zero vector');
    expect(value('angle(⟨1.7e308,1.7e308⟩,⟨1.7e308,-1.7e308⟩)')).toBe(Math.PI / 2);
  });
  it('works out complex log and trig and preserves the real-mode domain', () => {
    expect(value('sqrt(-1)', CX)).toEqual(complex(0, 1));
    expect(value('arg(-1+i)', CX)).toBe(3 * Math.PI / 4);
    expect(value('ln(-1)', CX)).toEqual(complex(0, Math.PI));
    expect(value('ln(i)', CX)).toEqual(complex(0, Math.PI / 2));
    expect(value('ln(3+4i)', CX)).toEqual(complex(Math.log(5), Math.atan2(4, 3)));
    expect(line('ln(-1)').error).toContain('positive numbers');
    const rad = value('sin(1+i)', CX) as { re: number; im: number };
    close(rad.re, Math.sin(1) * Math.cosh(1));
    close(rad.im, Math.cos(1) * Math.sinh(1));
    const deg = value('sin((180/pi)*(1+i))', { ...CX, deg: true }) as { re: number; im: number };
    close(deg.re, rad.re);
    close(deg.im, rad.im);
    expect(value('tan(1000i)', CX)).toEqual(complex(0, 1));
    expect(value('sin(1000i)', CX)).toEqual({ t: 'complex', re: 0, im: 'Infinity' });
    expect(value('cos(1000i)', CX)).toBe('Infinity');
    const mixed = value('sin(1e-300+1000i)', CX) as { re: number; im: string };
    close(mixed.re, Math.exp(1000 - 300 * Math.LN10 - Math.LN2));
    expect(mixed.im).toBe('Infinity');
  });
  it('checks extremes on both sides of the exact BigInt cutoff', () => {
    expect(value('5e-324')).toBe(Number.MIN_VALUE);
    expect(value('1e-10000*1e10000')).toBe(1);
    expect(value('2^65471/2^65470')).toBe(2);
    expect(value('2^65536/2^65535')).toBe(2);
  });
});
