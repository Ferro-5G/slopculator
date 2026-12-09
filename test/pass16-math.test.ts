import { describe, expect, it } from 'vitest';
import { parse } from '../src/engine/parser';
import { binomPeakAtMean, fitBounds, fitCurves, goodPlotView, homeView } from '../src/ui/plotmodel';
import { typeset } from '../src/ui/typeset';
import { run } from './sheet';

const answer = (source: string) => run([source]).lines[0].value;
const recordFields = (source: string) => {
  const { value } = run([source]).results[0];
  if (typeof value !== 'object' || value.t !== 'record') throw new Error(source);
  return Object.fromEntries(value.rows.map((r) => [r.key ?? r.label, r.value]));
};

describe('pasted LaTeX', () => {
  it.each([
    ['1/(1+1/(1+1/2))', String.raw`\frac{1}{1+\frac{1}{1+\frac{1}{2}}}`],
    ['sqrt(1+sqrt(2+sqrt(3)))', String.raw`\sqrt{1+\sqrt{2+\sqrt{3}}}`],
    ['nthroot(8,3)+nthroot(16,2+2)', String.raw`\sqrt[3]{8}+\sqrt[2+2]{16}`],
    ['[[1/2,2],[3,4]]', String.raw`\begin{bmatrix}\frac{1}{2}&2\\3&4\end{bmatrix}`],
    ['{2>0:1/2,0}', String.raw`\begin{cases}\frac{1}{2}&\text{if }2>0\\[2pt]0&\text{otherwise}\end{cases}`],
    ['{2<0:1/2,0}', String.raw`\left\{2<0:\frac{1}{2},0\right\}`],
    ['e^(2^3)', String.raw`e^{2^{3}}`],
    ['(2^3)^4', String.raw`\left(2^{3}\right)^{4}`],
    ['2^3^4', String.raw`2^{3^{4}}`],
    ['sum(n^2,n,1,3)', String.raw`\sum_{n=1}^{3}n^2`],
    ['integral(t^2,t,0,1)', String.raw`\int_{0}^{1}t^{2}\,\mathrm{d}t`],
    ['sin(π/2)+τ', String.raw`\sin\left(\frac{\pi}{2}\right)+\tau`],
  ])('preserves the meaning of %s', (plain, latex) => {
    const expected = answer(plain);
    expect(expected).toBeDefined();
    expect(answer(latex)).toEqual(expected);
  });

  it.each([
    ['x_1^2', String.raw`x_{1}^{2}`],
    ['x_i_1^2', String.raw`x_{i_{1}}^{2}`],
    ['x_i_1^2', String.raw`x_{i}_{1}^{2}`],
    ['θ_max^2', String.raw`\theta_{max}^{2}`],
    ['θ_μ^2', String.raw`\vartheta_{\mu}^{2}`],
  ])('keeps the identifier in %s', (plain, latex) => {
    expect(typeset(latex)).toEqual(typeset(plain));
    expect(parse(latex)).toMatchObject({ k: 'bin', op: '^', a: { k: 'id', name: plain.split('^')[0] } });
  });

  it('stacks readable nested fractions and draws tall fences around scripts', () => {
    expect(typeset('1 / (1 + 1 / (1 + 1/x))')).toMatchObject([
      { t: 'frac', den: [{ s: '1' }, { s: '+' }, { t: 'frac', den: [{ s: '1' }, { s: '+' }, { t: 'frac' }] }] },
    ]);
    expect(typeset('abs(x^(2^3))')).toMatchObject([{ t: 'fence', tall: true }]);
  });

  it('reads the derivative sign and its operand', () => {
    expect(typeset(String.raw`\frac{d}{dx}x^2`)).toEqual(typeset('d/dx x^2'));
  });

  it('reports malformed matrix and fraction groups', () => {
    expect(run([String.raw`\begin{bmatrix}1&2\end{cases}`]).lines[0].error).toMatch(/mismatched end/);
    expect(run([String.raw`\frac{1}{2`]).lines[0].error).toMatch(/closing brace/);
  });
});

describe('statistics and regression extremes', () => {
  it.each([
    ['stdev([])', /Empty brackets/],
    ['stdev([5])', /at least 2/],
    ['corr([4,4],[1,2])', /r is undefined/],
    ['corr([1,2],[4,4])', /r is undefined/],
    ['linreg([4,4],[1,2])', /All x values are the same/],
    ['quadreg([4,4,5],[1,2,3])', /3 different x values/],
    ['expreg([1],[4])', /at least 2 points/],
    ['powreg([0,2],[1,2])', /positive/],
    ['lnreg([0,2],[1,2])', /positive/],
    ['zscore(4,4,0)', /positive/],
    ['zscore(inf,0,1)', /too large/],
    ['quantile([1,2],-0.01)', /between 0 and 1/],
    ['quantile([1,2],1.01)', /between 0 and 1/],
    ['normaldist(0,0)', /positive/],
    ['normaldist(0,1e-310).pdf(0)', /too large/],
    ['normalcdf(1,-1)', /above/],
    ['normbetween(1,-1)', /above/],
    ['binombetween(3,.5,2,1)', /above/],
    ['varp([-1e200,1e200])', /too large/i],
  ])('reports a readable diagnostic for %s', (source, message) => {
    expect(run([source]).lines[0].error).toMatch(message);
  });

  it('keeps constant fits and omits undefined fit metrics', () => {
    expect(recordFields('linreg([1,2],[4,4])')).toEqual({ a: 0, b: 4 });
    expect(recordFields('quadreg([1,2,3],[4,4,4])')).toEqual({ a: 0, b: 0, c: 4 });
    expect(recordFields('expreg([1,2],[4,4])')).toEqual({ a: 4, b: 1 });
    expect(recordFields('lnreg([1,2],[4,4])')).toEqual({ a: 4, b: 0 });
    expect(recordFields('powreg([1,2],[4,4])')).toEqual({ a: 4, b: 0 });
    expect(recordFields('quadreg([1,2,3],[3,5,7])')).toEqual({ a: 0, b: 2, c: 1, R2: 1 });
  });

  it('centers finite data before computing its spread', () => {
    const xs = '[1e9+1,1e9+2,1e9+3]';
    expect(answer(`varp(${xs})`)).toBeCloseTo(2/3, 14);
    expect(answer(`stdev(${xs})`)).toBe(1);
    expect(answer(`cov(${xs},${xs})`)).toBeCloseTo(2/3, 14);
    expect(answer(`corr(${xs},${xs})`)).toBe(1);
    expect(recordFields(`linreg(${xs},[3,5,7])`)).toMatchObject({ a: 2, b: -1999999999, r: 1 });
    expect(answer('varp([5])')).toBe(0);
    expect(answer('covp([5],[2])')).toBe(0);
    expect(answer('varp([1e308,1e308])')).toBe(0);
    expect(answer('stdevp([-1e200,1e200])')).toBe(1e200);
    expect(answer('covp([-1e200,1e200],[-1e-200,1e-200])')).toBe(1);
    expect(answer('stdevp([1e16,1e16+2])')).toBe(1);
    expect(answer('zscores([1e16,1e16+2])')).toEqual({ t: 'list', items: [-1, 1] });
    expect(answer('zscore(1e308,-1e308,1e308)')).toBe(2);
  });

  it('interpolates across extreme values and preserves quantile endpoints', () => {
    expect(answer('quantile([5,-3,0],0)')).toBe(-3);
    expect(answer('quantile([5,-3,0],1)')).toBe(5);
    expect(answer('quantile([1e308,-1e308],0)')).toBe(-1e308);
    expect(answer('quantile([1e308,-1e308],.25)')).toBe(-5e307);
    expect(answer('quantile([1e308,-1e308],.5)')).toBe(0);
    expect(answer('median([1e308,1e308])')).toBe(1e308);
    expect(recordFields('quartiles([5,-3,0])')).toEqual({ Q1: -3, Q2: 0, Q3: 5, IQR: 8 });
  });

  it('retains finite tails and handles degenerate distributions', () => {
    expect(answer('invnorm(5e-324)')).toBeCloseTo(-38.467405617, 7);
    expect(answer('invnorm(0)')).toBe('-Infinity');
    expect(answer('invnorm(1)')).toBe('Infinity');
    expect((answer('normalcdf(37,38)') as number) / 5.725571222524e-300).toBeCloseTo(1, 11);
    expect(answer('normaldist(-1e308,1e308).cdf(1e308)')).toBeCloseTo(0.977249868051821, 14);
    expect(answer('binomdist(0,0).cdf(0)')).toBe(1);
    expect(answer('binompdf(5,0,0)')).toBe(1);
    expect(answer('binompdf(5,1,4)')).toBe(0);
    expect(answer('binomcdf(5,1,4)')).toBe(0);
    expect(answer('binomcdf(100000,.5)[100001]')).toBe(1);
    expect(answer('poissoncdf(0,0)')).toBe(1);
    expect(answer('poissoncdf(3,inf)')).toBe(1);
    expect((answer('geompdf(1e-50,1e50)') as number) / 1e-50).toBeCloseTo(Math.exp(-1), 14);
    expect(answer('uniformcdf(0,-1e308,1e308)')).toBe(0.5);
    expect(answer('Fcdf(1e308,40,40)')).toBe(1);
    expect(answer('Fpdf(1e308,40,40)')).toBe(0);
  });
});

describe('plot Fit extremes', () => {
  it('frames singleton and outlier points, flat curves and degenerate distributions', () => {
    const inputs = ['(1e100,4)', '{(3,4),(3,4),(3,4)}', '{(1,4),(2,4),(1e100,-1e100)}', 'binomdist(0,0)', 'binomdist(5,1)', 'normaldist(1e100,1e87)'];
    for (const source of inputs) {
      const [result] = run([source]).results;
      const { view } = fitBounds(result.graph, 390, 844, binomPeakAtMean)!;
      expect(goodPlotView(view), source).toBe(true);
      const item = result.graph[0];
      const pts = item.type === 'points' ? item.pts : item.type === 'normal' ? [[item.mu, 0]] : item.type === 'binom' ? [[item.n * item.p, 1]] : [];
      for (const [x, y] of pts) {
        expect(x, source).toBeGreaterThan(view.xmin);
        expect(x, source).toBeLessThan(view.xmax);
        expect(y, source).toBeGreaterThan(view.ymin);
        expect(y, source).toBeLessThan(view.ymax);
      }
    }
    const view = fitCurves([() => 1e200], homeView(390, 844))!;
    expect(goodPlotView(view)).toBe(true);
    expect(view.ymin).toBeLessThan(1e200);
    expect(view.ymax).toBeGreaterThan(1e200);
  });
});
