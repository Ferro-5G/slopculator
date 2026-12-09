import { describe, expect, it } from 'vitest';
import { evaluateDocument } from '../src/engine/document';
import type { Settings } from '../src/engine/evaluator';
import { toSig } from '../src/engine/exact';
import { formatValue, plainValue, type DisplayOpts } from '../src/engine/format';
import { BUILTINS, HILBERT_SIZE_ERROR, SOLVE_SINGULAR } from '../src/engine/builtins';
import { INVERSE_SINGULAR } from '../src/engine/values';

const DEG: Settings = { deg: true, complex: false, sample: false };
const RAD: Settings = { ...DEG, deg: false };
const COMPLEX: Settings = { ...DEG, complex: true };
const EXACT: DisplayOpts = { places: null, exact: true, percent: false };

function result(expr: string, settings = DEG) {
  return evaluateDocument([{ id: '0', kind: 'expr', text: expr }], settings)[0];
}

function shown(expr: string, settings = DEG): string {
  const r = result(expr, settings);
  expect(r.error).toBeUndefined();
  expect(r.precise).toBeDefined();
  return formatValue(r.value!, EXACT, r.prob, r.precise);
}

function sig30(expr: string, settings = DEG): string {
  const r = result(expr, settings);
  expect(r.error).toBeUndefined();
  if (!r.precise || !('k' in r.precise)) throw new Error(`${expr} has no precise scalar result`);
  const { digits, neg, exp } = toSig(r.precise, 30);
  expect(digits).toHaveLength(30);
  return `${neg ? '-' : ''}${digits[0]}.${digits.slice(1)}e${exp}`;
}

function hilbertLiteral(n: number): string {
  const indices = Array.from({ length: n }, (_, i) => i);
  return `[${indices.map((i) => `[${indices.map((j) => `1/${i + j + 1}`).join(', ')}]`).join(', ')}]`;
}

// Fraction elimination and mpmath reference values for the 13 accuracy probes.
const H6_INVERSE = [
  [36, -630, 3360, -7560, 7560, -2772],
  [-630, 14700, -88200, 211680, -220500, 83160],
  [3360, -88200, 564480, -1411200, 1512000, -582120],
  [-7560, 211680, -1411200, 3628800, -3969000, 1552320],
  [7560, -220500, 1512000, -3969000, 4410000, -1746360],
  [-2772, 83160, -582120, 1552320, -1746360, 698544],
];
const H10_DEN = 46206893947914691316295628839036278726983680000000000n;

describe('the 13 accuracy probes', () => {
  it.each([
    ['hilbert-inverse', 'inv(hilbert(6))'],
    ['hilbert-inverse-literal', `inv(${hilbertLiteral(6)})`],
  ])('%s', (_name, expr) => {
    expect(shown(expr)).toBe(JSON.stringify(H6_INVERSE).replaceAll(',', ', ').replaceAll('-', '−'));
    expect(result(expr).value).toEqual({ t: 'matrix', m: H6_INVERSE });
  });

  it.each([
    ['hilbert-solve', 'linsolve(hilbert(6), {1, 1, 1, 1, 1, 1})'],
    ['hilbert-solve-literal', `linsolve(${hilbertLiteral(6)}, {1, 1, 1, 1, 1, 1})`],
  ])('%s', (_name, expr) => {
    expect(shown(expr)).toBe('⟨−6, 210, −1680, 5040, −6300, 2772⟩');
    expect(result(expr).value).toEqual({ t: 'vector', c: [-6, 210, -1680, 5040, -6300, 2772] });
  });

  it.each([
    ['hilbert-determinant', 'det(hilbert(10))'],
    ['hilbert-determinant-literal', `det(${hilbertLiteral(10)})`],
  ])('%s', (_name, expr) => {
    expect(shown(expr)).toBe(`1/${H10_DEN}`);
    expect(result(expr).precise).toEqual({ k: 'q', n: 1n, d: H10_DEN });
    expect(sig30(expr)).toBe('2.16417922643149186906059498365e-53');
  });

  it.each([
    ['normal-left-tail', 'normleft(-30)', DEG, '4.90671392714818705953380925658e-198'],
    ['tiny-sinh', 'sinh(1e-30)', DEG, '1.00000000000000000000000000000e-30'],
    ['huge-angle', 'sin(10^50)', RAD, '-7.89672493429310082710289539917e-1'],
    ['cube-root', 'cbrt(2)', DEG, '1.25992104989487316476721060728e0'],
  ] as const)('%s', (_name, expr, settings, digits) => {
    expect(sig30(expr, settings)).toBe(digits);
  });

  it('asin-degrees', () => {
    expect(shown('asin(1/2)')).toBe('30');
    expect(sig30('asin(1/2)')).toBe('3.00000000000000000000000000000e1');
  });

  it('asin-radians', () => {
    expect(shown('asin(1/2)', RAD)).toBe('π/6');
    expect(sig30('asin(1/2)', RAD)).toBe('5.23598775598298873077107230547e-1');
  });

  it('complex-rational', () => {
    const expr = '(1/3 + 2/5*i)^4';
    expect(shown(expr, COMPLEX)).toBe('−3479/50625 − 88/3375i');
    const r = result(expr, COMPLEX);
    expect(plainValue(r.value!, EXACT, false, r.precise)).toBe('-3479/50625-(88/3375)*i');
  });
});

describe('accuracy edge cases', () => {
  it.each(['0', '25', '2.5', '2 + 1e-20'])('rejects hilbert(%s)', (size) => {
    expect(result(`hilbert(${size})`).error).toBe(HILBERT_SIZE_ERROR);
  });

  it('constructs numeric and exact Hilbert matrices at the size limits', () => {
    const env = { settings: DEG } as Parameters<NonNullable<typeof BUILTINS.hilbert.fn>>[1];
    expect(BUILTINS.hilbert.fn!([1], env)).toEqual({ t: 'matrix', m: [[1]] });
    const numeric = BUILTINS.hilbert.fn!([20], env);
    expect(numeric).toMatchObject({ t: 'matrix' });
    if (typeof numeric !== 'object' || numeric.t !== 'matrix') throw new Error('Expected a numeric matrix');
    expect(numeric.m).toHaveLength(20);
    expect(numeric.m[19]).toHaveLength(20);
    expect(numeric.m[19][19]).toBe(1 / 39);
    expect(shown('hilbert(2)')).toBe('[[1, 1/2], [1/2, 1/3]]');
  });

  it('solves a vector and a matrix right-hand side', () => {
    expect(shown('linsolve(hilbert(2), [1, 0])')).toBe('⟨4, −6⟩');
    expect(shown('linsolve(hilbert(6), [1, 0, 0, 0, 0, 0])')).toBe('⟨36, −630, 3360, −7560, 7560, −2772⟩');
    expect(shown('linsolve(hilbert(2), [[1, 0], [0, 1]])')).toBe('[[4, −6], [−6, 12]]');
  });

  it('distinguishes exact singularity from a lost double pivot', () => {
    expect(result('linsolve([[1, 3/10], [1, 1/10 + 2/10]], [1, 1])').error).toBe(SOLVE_SINGULAR);
    expect(shown('linsolve([[1, 1], [1, 1 + 1e-20]], [1, 1])')).toBe('⟨1, 0⟩');
  });

  it('inverts through a power as it does through inv', () => {
    expect(shown('hilbert(6)^-1')).toBe(shown('inv(hilbert(6))'));
    // Doubles lose hilbert(20)'s pivots and call it singular.
    expect(shown('hilbert(20)^-1')).toBe(shown('inv(hilbert(20))'));
    expect(result('[[1, 3/10], [1, 1/10 + 2/10]]^-1').error).toBe(INVERSE_SINGULAR);
  });

  it('reduces a rank-deficient rectangular matrix with a skipped pivot column', () => {
    expect(shown('rref([[0, 1/3, 1/7], [0, 2/3, 2/7]])')).toBe('[[0, 1, 3/7], [0, 0, 0]]');
    expect(shown('rref(hilbert(10))')).toBe(JSON.stringify(
      Array.from({ length: 10 }, (_, i) => Array.from({ length: 10 }, (_, j) => Number(i === j))),
    ).replaceAll(',', ', '));
  });

  it('uses the determinant for the actual matrix size', () => {
    expect(shown('det(hilbert(6))')).toBe('1/186313420339200000');
    expect(sig30('det(hilbert(6))')).toBe('5.36729988735868773278883035392e-18');
  });

  it.each([
    ['(1/3 + 2/5*i) / (1 + i)', '11/30 + 1/30i'],
    ['conjugate(1/3 + 2/5*i)', '1/3 − 2/5i'],
    ['(1 + i)^(-2)', '−1/2i'],
    ['(1/3 + 2/5*i) - (1/3 + 2/5*i)', '0'],
    ['conj(1/3 + 2/5*i) * (1/3 + 2/5*i)', '61/225'],
  ])('evaluates %s exactly', (expr, expected) => {
    expect(shown(expr, COMPLEX)).toBe(expected);
  });

  it('keeps whole complex powers exact up to the size limit', () => {
    expect(result('(1 + i)^4096', COMPLEX).precise).toEqual({ k: 'q', n: 2n ** 2048n, d: 1n });
    expect(result('(1 + i)^(-4096)', COMPLEX).precise).toEqual({ k: 'q', n: 1n, d: 2n ** 2048n });
    expect(shown('(1 + 2i)^-3', COMPLEX)).toBe('−11/125 + 2/125i');
    expect(shown('(3/4 - i/7)^0', COMPLEX)).toBe('1');
  });

  it('leaves a complex power too large to reduce quickly to doubles', () => {
    // Nine-digit parts to the 4096th power once held a keystroke for seconds.
    const start = performance.now();
    const r = result('(0.123456789 + 0.987654321i)^4096', COMPLEX);
    expect(performance.now() - start).toBeLessThan(1000);
    expect(r.error).toBeUndefined();
    expect(r.precise).toBeUndefined();
  });

  it.each([
    ['normright(30)', '4.90671392714818705953380925658e-198'],
    ['normright(62, 2, 2)', '4.90671392714818705953380925658e-198'],
    ['normalcdf(-1, 1)', '6.82689492137085897170465091264e-1'],
    ['normaldist(2, 2).cdf(-58)', '4.90671392714818705953380925658e-198'],
    ['erf(1)', '8.42700792949714869341220635083e-1'],
    ['erfc(10)', '2.08848758376254475700078629496e-45'],
  ])('proves 30 significant digits for %s', (expr, expected) => {
    expect(sig30(expr)).toBe(expected);
  });

  it('refines beyond 2000 bits when cancellation hides a result', () => {
    expect(sig30('exp(1500) + 1 - exp(1500)')).toBe('1.00000000000000000000000000000e0');
  });

  it('preserves the double fallback for exp arguments beyond the ball range', () => {
    expect(result('exp(1e12)').value).toBe(Infinity);
    expect(result('exp(-1e12)').value).toBe(0);
  });
});
