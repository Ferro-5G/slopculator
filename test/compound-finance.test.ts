import { describe, expect, it } from 'vitest';
import { cleanSettings, evaluateDocument } from '../src/engine/document';
import { plainValue } from '../src/engine/format';
import { nCr } from '../src/engine/numeric';

const line = (text: string) => evaluateDocument([{ id: 'math', kind: 'expr', text }], cleanSettings({}))[0];

describe('compound unit conversions', () => {
  it.each([
    ['convert(2,"kW * hr","kWh")', 2],
    ['convert(500,"CFM/ft²","fpm")', 500],
    ['convert(30,"psi * in^2","lbf")', 30],
    ['convert(12000,"BTU / hr","ton")', 1],
    ['convert(1,"ton","lb")', 2000],
    ['convert(6,"N * m","J")', 6],
    ['convert(24 * 5,"V * A","W")', 120],
    ['convert(5,"m/s * s","ft")', 5 / .3048],
    ['convert(10/5,"ft/ft","1")', 2],
    ['convert(2,"ft/m","1")', .6096],
    ['convert(3^2,"(ft)^2","m^2")', .83612736],
    ['sqrt(convert(9,"m^2","ft^2"))', 3 / .3048],
    ['convert(1,"ft*(m/s)^2 / m","ft/s^2 * m")', 1],
    ['convert(1,"mW","W")', .001],
    ['convert(1,"MW","W")', 1e6],
    ['1 m^2 to cm^2', 1e4],
    ['1 CFM/ft^2 to fpm', 1],
    ['convert(1,"USI","W/(m^2*dK)")', 1],
    ['convert(1,"ly^12 * ly^12 / ly^12 / ly^12","1")', 1],
  ])('evaluates %s', (expression, expected) => {
    const result = line(expression);
    expect(result.error).toBeUndefined();
    expect(result.value).toBeCloseTo(expected, 9);
  });

  it.each([
    ['70 F to C', (70 - 32) * 5 / 9],
    ['70 F to K', 273.15 + (70 - 32) * 5 / 9],
    ['0 C to F', 32],
    ['convert(70-60,"dF","dC")', 50 / 9],
    ['convert(-10,"dR","dK")', -50 / 9],
    ['convert(-459.67,"F","K")', 0],
    ['convert(9,"dF*hr","dC*hr")', 5],
  ])('keeps temperature offsets and differences distinct in %s', (expression, expected) => {
    expect(line(expression).value).toBeCloseTo(expected, 9);
  });

  it.each([
    ['convert(1,"F * s","dC * s")', /temperature differences/],
    ['convert(-1,"K","K")', /absolute zero/],
    ['convert(10,"dF","C")', /Can't convert/],
    ['convert(1,"J","N")', /Can't convert/],
    ['convert(1,"ft/**s","ft")', /Invalid compound unit/],
    ['convert(1,"ft^9999","ft")', /Invalid compound unit/],
  ])('reports a diagnostic for %s', (expression, message) => {
    expect(line(expression).error).toMatch(message);
  });
});

describe('combinatorics, finance and engineering boundaries', () => {
  it('keeps the float combination finite even when multiplying before dividing would overflow', () => {
    let expected = 1n;
    for (let k = 1n; k <= 512n; k++) expected = (expected * (512n + k)) / k;
    expect(nCr(1024, 512) / Number(expected)).toBeCloseTo(1, 13);
  });

  it('keeps exact factorials and their aliases on the same path', () => {
    const answer = [...Array(200).keys()].reduce((acc, n) => acc * BigInt(n + 1), 1n).toString();
    for (const expression of ['200!', 'fact(200)', 'perm(200,200)']) {
      const result = line(expression);
      expect(result.error).toBeUndefined();
      expect(plainValue(result.value!, { places: null, exact: false, percent: false }, false, result.precise)).toBe(answer);
    }
    expect(line('choose(52,5)').value).toBe(2598960);
    expect(line('nCr(10^1000,0)').value).toBe(1);
    expect(line('nPr(0,0)').value).toBe(1);
  });

  it.each([
    ['nCr(3,4)', /larger/], ['nPr(-1,0)', /≥ 0/], ['choose(4,1.5)', /whole/],
    ['perm(1e10000,1e9999)', /too large/], ['factorial(1e500)', /too large/],
    ['(-1)!', /whole number/], ['0.5!', /whole number/],
    ['pmt(0,0,0)', /periods must be positive/], ['pmt(inf,1,0)', /finite/],
    ['pmt(1e308,2,2)', /float range/], ['compound(1000,-24,12,.2)', /-100%/],
    ['pctchange(inf,inf)', /finite/], ['pctchange(0,0)', /undefined/],
  ])('diagnoses %s', (expression, message) => {
    expect(line(expression).error).toMatch(message);
  });

  it.each([
    ['pmt(0,12,1200)', 100], ['pmt(10^-320,12,1e-10)', 1e-10 / 12],
    ['compound(1000,1e-16,12,1e16)', 1000 * Math.E], ['compound(1000,-12,12,2)', 0],
    ['compound(100,-9e307,1e308,1e-308)', 10], ['pctchange(-1e308,1e308)', 200],
    ['compound(0,1,1,1024)', 0], ['continuous(0,1000,1)', 0],
    ['fvannuity(.5,10000,0)', 0], ['pvannuity(-.5,10000,0)', 0],
    ['altpressure(0,"SI")', 101.325], ['sensibleheat(100,10)', 1080],
    ['sensibleheat(100,10,"SI")', 1230], ['coptokwton(1)', 3.516853],
  ])('keeps %s finite and correct', (expression, expected) => {
    const result = line(expression);
    expect(result.error).toBeUndefined();
    if (expected === 0) expect(result.value).toBe(0);
    else expect(Number(result.value) / expected).toBeCloseTo(1, 10);
  });
});
