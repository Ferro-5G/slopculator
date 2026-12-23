import { describe, it, expect } from 'vitest';
import { cleanSettings, evaluateDocument } from '../src/engine/document';
import { draggablePoints } from '../src/ui/plotmodel';
import { movesPercent, niceCeil, plainSteps, sliderFraction, sliderKey, sliderLine, sliderPosition, sliderStop, wholeAwareRange, withPercentSliders } from '../src/ui/slider';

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
  it('runs any other positive value from 0, and a negative one either side of zero', () => {
    expect(wholeAwareRange(24.99)).toEqual({ min: 0, max: 50, step: 0.01 });
    expect(wholeAwareRange(84.5)).toEqual({ min: 0, max: 200, step: 0.1 });
    expect(wholeAwareRange(3.5)).toEqual({ min: 0, max: 10, step: 0.01 });
    expect(wholeAwareRange(-24.99)).toEqual({ min: -50, max: 50, step: 0.01 });
  });
  it('starts every positive value at 0, however small or large', () => {
    for (const v of [1e-300, 5e-13, 5e-5, 0.1, 1, 6.5, 84.5, 1e6 + 0.5, 2 ** 60, 1.7e308]) {
      const r = wholeAwareRange(v);
      expect(r.min, `${v}`).toBe(0);
      expect(v <= r.max && r.step > 0, `${v}: ${JSON.stringify(r)}`).toBe(true);
    }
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

describe('percent sliders', () => {
  const sheet = (...lines: string[]) => {
    const rows = lines.map((text, k) => ({ id: String(k), kind: 'expr' as const, text, color: 0 }));
    const results = evaluateDocument(rows, cleanSettings({}));
    return { rows, results, shown: withPercentSliders(rows, results) };
  };
  it('moves the number as it was typed, over a range that starts at 0', () => {
    const { results, shown } = sheet('r = 6.5%', 'tip = 20 %', 'drop = -4%');
    expect(shown.map((r) => r.slider?.value)).toEqual([6.5, 20, -4]);
    expect(shown.every((r) => movesPercent(r.slider))).toBe(true);
    expect(shown.map((r) => r.value)).toEqual(results.map((r) => r.value));
    expect(wholeAwareRange(6.5)).toEqual({ min: 0, max: 20, step: 0.01 });
  });
  it('gives none to a percent that is worked out, or to a line with an error', () => {
    const { shown } = sheet('a = 5% + 1%', '20%', 'b = (3+4)%', 'y = 5%', 'c = 5%%', 'd = 7');
    expect(shown.map((r) => movesPercent(r.slider))).toEqual([false, false, false, false, false, false]);
    expect(shown[5].slider).toEqual({ name: 'd', value: 7 });
  });
  it('writes a percent back as one, and a number as a number', () => {
    expect(sliderLine('r = 6.5%', 'r', 7.250000001, 6)).toBe('r = 7.25%');
    expect(sliderLine('tip=20 %', 'tip', 18, 6)).toBe('tip = 18%');
    expect(sliderLine('bill = 80', 'bill', 84.5, 6)).toBe('bill = 84.5');
    expect(sliderLine('bill = 80', 'bill', -0, 6)).toBe('bill = 0');
  });
  it('leaves the point a percent places on the graph alone, since a drag would write the value', () => {
    const { rows, shown } = sheet('a = 50%', 'b = 2', '(a, b)', '(b, b)');
    expect(draggablePoints(rows, shown).map((p) => [p.x, p.y])).not.toContainEqual([0.5, 2]);
  });
});

describe('sliderKey', () => {
  const small = wholeAwareRange(0.00005);
  it('steps a value written with an exponent by its own step', () => {
    expect(plainSteps(small)).toBe(false);
    expect(sliderKey('ArrowRight', false, 0.00005, small)).toBe(0.0000501);
    expect(sliderKey('ArrowLeft', false, 0.00005, small)).toBe(0.0000499);
  });
  it('stays on the stops of a range that starts off its step', () => {
    const range = { min: 0.25, max: 10.25, step: 1 };
    expect(plainSteps(range)).toBe(false);
    expect(sliderKey('ArrowUp', false, 1.25, range)).toBe(2.25);
    expect(sliderKey('PageUp', false, 1.25, range)).toBe(10.25);
  });
  it('takes ten steps with Shift and Page keys, and the ends with Home and End', () => {
    const range = { min: 0, max: 50, step: 1 };
    expect(plainSteps(range)).toBe(true);
    expect(sliderKey('ArrowRight', true, 5, range)).toBe(15);
    expect(sliderKey('PageDown', false, 5, range)).toBe(0);
    expect(sliderKey('Home', false, 5, range)).toBe(0);
    expect(sliderKey('End', false, 5, range)).toBe(50);
    expect(sliderKey('a', false, 5, range)).toBeNull();
  });
  it('gives a range with no step a hundredth of its span', () => {
    expect(sliderKey('ArrowRight', false, 0, { min: 0, max: 10, step: 0 })).toBe(0.1);
  });
});
