import { describe, expect, it } from 'vitest';
import { run } from './sheet';

const last = (input: string | string[]) => run(typeof input === 'string' ? [input] : input).results.at(-1)!;

describe('specialized calculator domains', () => {
  it.each(['.', '+.', '-.', '_ . _', '0x.', '0b.', '0o.'])('requires a base digit in "%s"', (digits) => {
    expect(last(`dec("${digits}")`).error).toMatch(/has no digits/);
  });

  it('accepts fractional digits and a trailing radix point', () => {
    expect(last('dec(".1", 16)').value).toBe(1 / 16);
    expect(last('dec("A.", 16)').value).toBe(10);
  });

  it('preserves power when an intermediate product underflows or overflows', () => {
    expect(Number(last('elecpower(5.37e-269,8.55e286,1e-200,3)').value) / 1e-185)
      .toBeCloseTo(7.952451475331365, 12);
    expect(Number(last('elecpower(1e-300,1e297,1e-24)').value) / 1e-30).toBeCloseTo(1, 12);
    expect(Number(last('elecpower(1e308,1e-8,1,3)').value) / 1e297).toBeCloseTo(Math.sqrt(3), 12);
    expect(last('elecpower(1e308,1e308,0,3)').value).toBe(0);
  });

  it('retains small differences when computing phase voltage imbalance', () => {
    const result = Number(last('voltimbalance(99.999999999966,99.999999999987,99.999999999993)').value);
    expect(result / 1e-11).toBeCloseTo(1.600142240932034, 12);
  });

  it('retains the low bits through a row reference and signed shift', () => {
    expect(last(['maskval = 0xFFFFFFFFFFFFFFFF', 'floor((maskval - 2^64)/2^63)']).precise).toMatchObject({ n: -1n, d: 1n });
    expect(last(['maskval = 0xFFFFFFFFFFFFFFFF', 'mod(maskval*2^4, 2^64)']).precise).toMatchObject({ n: 18446744073709551600n, d: 1n });
  });

  it('computes the balance of a negative-rate loan midway through its term', () => {
    const lines = ['pay = pmt(-.125,3,169)', 'bal = pmt(-.125,2,1)', 'pay/bal'];
    expect(last(lines).value).toBeCloseTo(105, 11);
  });
});
