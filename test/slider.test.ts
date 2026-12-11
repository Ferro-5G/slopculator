import { describe, it, expect } from 'vitest';
import { niceCeil, sliderFraction, sliderPosition, sliderStop, wholeAwareRange } from '../src/ui/slider';

const lands = (value: number, r: { min: number; step: number }) => {
  const k = (value - r.min) / r.step;
  return Math.abs(k - Math.round(k)) < 1e-6;
};

describe('niceCeil', () => {
  it('rounds up the 1, 2, 5 ladder', () => {
    expect(niceCeil(49.98)).toBe(50);
    expect(niceCeil(50)).toBe(50);
    expect(niceCeil(22)).toBe(50);
    expect(niceCeil(120)).toBe(200);
    expect(niceCeil(1.0001)).toBe(2);
    expect(niceCeil(6)).toBe(10);
    expect(niceCeil(0.03)).toBe(0.05);
    expect(niceCeil(0.3)).toBe(0.5);
  });
});

describe('wholeAwareRange', () => {
  it('runs a whole number from 0 to a clean number at least twice it, in steps of 1', () => {
    expect(wholeAwareRange(10)).toEqual({ min: 0, max: 20, step: 1 });
    expect(wholeAwareRange(3)).toEqual({ min: 0, max: 10, step: 1 });
    expect(wholeAwareRange(30)).toEqual({ min: 0, max: 100, step: 1 });
    expect(wholeAwareRange(250)).toEqual({ min: 0, max: 500, step: 1 });
    expect(wholeAwareRange(-10)).toEqual({ min: -20, max: 0, step: 1 });
  });
  it('centres zero', () => {
    expect(wholeAwareRange(0)).toEqual({ min: -10, max: 10, step: 1 });
  });
  it('runs any other value either side of zero, ending on a clean number', () => {
    expect(wholeAwareRange(24.99)).toEqual({ min: -50, max: 50, step: 0.01 });
    expect(wholeAwareRange(-24.99)).toEqual({ min: -50, max: 50, step: 0.01 });
    expect(wholeAwareRange(3.5)).toEqual({ min: -10, max: 10, step: 0.01 });
  });
  it('uses a finer step when the usual one can\'t land on the value', () => {
    expect(wholeAwareRange(0.25).step).toBe(0.001);
    expect(wholeAwareRange(1.125).step).toBe(0.001);
    expect(wholeAwareRange(1234.5).step).toBe(0.1);
    for (const v of [24.99, 0.25, 1.125, 12.345, -7.5, 1e6 + 3, 99.99]) {
      const r = wholeAwareRange(v);
      expect(lands(v, r), `${v} on ${JSON.stringify(r)}`).toBe(true);
      expect(v >= r.min && v <= r.max).toBe(true);
    }
  });
  it('gives up on refining a value with too many places', () => {
    expect(wholeAwareRange(Math.PI).step).toBe(0.01);
  });
  it('stays finite for huge values, in its ends, its width and a drag across it', () => {
    expect(wholeAwareRange(1e300)).toEqual({ min: 0, max: 2e300, step: 1e298 });
    for (const v of [1.7e308, -1.7e308, 3e307, 1e300, -1e300, 2 ** 60]) {
      const r = wholeAwareRange(v);
      expect(Number.isFinite(r.max - r.min), `${v}: ${JSON.stringify(r)}`).toBe(true);
      expect(Number.isFinite((r.max - r.min) / r.step), `${v}: ${JSON.stringify(r)}`).toBe(true);
      expect(v >= r.min && v <= r.max).toBe(true);
    }
  });
  it('falls back to −10 to 10 for a value that isn\'t finite', () => {
    expect(wholeAwareRange(Infinity)).toEqual({ min: -10, max: 10, step: 0.1 });
    expect(wholeAwareRange(NaN)).toEqual({ min: -10, max: 10, step: 0.1 });
  });
  it('keeps a range the user set', () => {
    const own = { min: 1, max: 4, step: 0.5 };
    expect(wholeAwareRange(24.99, own)).toBe(own);
  });
});

describe('slider touch and accessibility input', () => {
  const min = -1.7e308, max = 1.7e308;
  it.each([[0, min], [0.25, -8.5e307], [0.5, 0], [0.75, 8.5e307], [1, max]])(
    'maps a fraction of %s back to its position on a wide track', (fraction, value) => {
      expect(sliderFraction(value, min, max)).toBeCloseTo(fraction, 15);
      const position = sliderPosition(fraction, min, max);
      if (value === 0) expect(position).toBe(0);
      else expect(position / value).toBeCloseTo(1, 15);
    },
  );
  it('clamps a drag outside either end and reaches an off-grid endpoint', () => {
    const r = { min: 1, max: 2, step: 0.3 };
    expect(sliderStop(sliderPosition(-0.5, r.min, r.max), r)).toBe(1);
    expect(sliderStop(sliderPosition(1.5, r.min, r.max), r)).toBe(2);
    expect(sliderStop(2.3, r)).toBe(2);
    expect(sliderStop(1.31, r)).toBe(1.3);
  });
  it('keeps single-step changes beyond ten digits', () => {
    const r = { min: 10_000_000_000, max: 10_000_000_020, step: 1 };
    expect(sliderStop(r.min + 1, r)).toBe(r.min + 1);
    expect(sliderStop(r.max - 1, r)).toBe(r.max - 1);
  });
});
