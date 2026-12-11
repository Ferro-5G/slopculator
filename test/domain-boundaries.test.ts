import { describe, expect, it } from 'vitest';
import { run } from './sheet';

function value(expr: string) {
  const row = run([expr], { deg: false, complex: true }).results[0];
  expect(row.error).toBeUndefined();
  return row.value;
}

describe('pressure references', () => {
  it.each([
    ['convert(0,"psig","kPaa")', 101.325],
    ['convert(101.325,"kPa absolute","psig")', 0],
    ['convert(-3,"psig","psia")', 11.695948775514],
    ['convert(convert(1,"bar","psia"),"psia","kPag")', -1.325],
    ['convert(1,"psig","kPa")', 6.894757293168],
    ['convert(1,"kPag","psig")', 1 / 6.894757293168],
  ])('%s', (expr, expected) => expect(value(expr)).toBeCloseTo(expected, 10));
});

describe('representable tail and complex components', () => {
  it.each([
    ['tcdf(1e250,inf,1)', 3.183098861837907e-251],
    ['tpdf(1e200,0.5)', 1.603504877071139e-301],
    ['tcdf(1e155,inf,2)', 5e-311],
    ['tcdf(-inf,-1e250,1)', 3.183098861837907e-251],
    ['binomge(245,0.01,158)', 3.700600860195991e-249],
    ['re(ln(1+1e-20*i))', 5e-41],
    ['re(sqrt(-6e-305+1.5e-323*i))', 9.567540091381798e-172],
    ['im(exp(2586106941016647*i))', Math.sin(2586106941016647)],
  ])('%s', (expr, expected) => expect(Number(value(expr)) / expected).toBeCloseTo(1, 12));
});
