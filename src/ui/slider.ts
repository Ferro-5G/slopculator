import type { SliderRange } from '../engine/document';

export type { SliderRange };

export function niceCeil(x: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(x)));
  for (const m of [1, 2, 5, 10]) {
    // Powers of ten below 1 aren't exact in binary, so compare with a little give and rebuild the result from text.
    const v = Number((m * p).toPrecision(12));
    if (v >= x * (1 - 1e-12)) return v;
  }
  return 10 * p;
}

function reaches(value: number, min: number, step: number): boolean {
  const k = (value - min) / step;
  return Math.abs(k - Math.round(k)) < 1e-6;
}

/**
 * A whole number steps by 1 from 0 to a clean number at least twice it. Any other value runs either side of zero, with
 * a step fine enough to land on it. Past the safe integers a step of 1 means nothing, and ±far can be wider than a
 * double can say, so those run from 0 by about a hundredth of the value.
 */
export function wholeAwareRange(value: number, custom?: SliderRange | null): SliderRange {
  if (custom) return custom;
  if (!Number.isFinite(value)) return { min: -10, max: 10, step: 0.1 };
  // Doubling past 1.8e308 is Infinity, and a drag across an infinite range writes Infinity or NaN into the line.
  const twice = Math.max(2 * Math.abs(value), 10);
  const far = Number.isFinite(twice) ? Math.min(niceCeil(twice), Number.MAX_VALUE) : Number.MAX_VALUE;
  if (Number.isSafeInteger(value)) return value === 0 ? { min: -10, max: 10, step: 1 } : value > 0 ? { min: 0, max: far, step: 1 } : { min: -far, max: 0, step: 1 };
  // Steps are built from text ("1e-2"), so 0.01 is the double nearest 0.01 rather than 10 ** -2's rounding.
  const stepAt = (e: number) => Math.max(Number.MIN_VALUE, Number(`1e${e}`));
  const magnitude = Math.abs(value);
  const exp = Math.floor(Math.log10(magnitude)) - 2;
  // At this scale a step that reaches the value cannot move the thumb across a range several units wide.
  if (magnitude < 1e-12) return { min: -10 * magnitude, max: 10 * magnitude, step: stepAt(exp) };
  if (Math.abs(value) > Number.MAX_SAFE_INTEGER) return value > 0 ? { min: 0, max: far, step: stepAt(exp) } : { min: -far, max: 0, step: stepAt(exp) };
  const lowest = Math.min(exp, -1);
  for (let e = lowest; e >= lowest - 4; e--) if (reaches(value, -far, stepAt(e))) return { min: -far, max: far, step: stepAt(e) };
  return { min: -far, max: far, step: stepAt(lowest) };
}

export type SliderDirection = -1 | 1;

export interface SliderAnimationFrame {
  /** Keep this unrounded position for the next frame, even when the sheet value hasn't moved. */
  position: number;
  value: number;
  dir: SliderDirection;
  /** The range has no span to sweep. */
  done: boolean;
}

function decimalParts(value: number): { digits: bigint; exponent: number } {
  const [mantissa, exponent = '0'] = String(value).split('e');
  const places = mantissa.split('.')[1]?.length ?? 0;
  return { digits: BigInt(mantissa.replace('.', '')), exponent: Number(exponent) - places };
}

export function sliderStop(position: number, { min, max, step }: SliderRange): number {
  if (position <= min) return min;
  if (position >= max) return max;
  if (!(step > 0) || !Number.isFinite(step)) return position;
  const offset = position - min;
  const index = Math.round(Number.isFinite(offset) ? offset / step : (position / 2 - min / 2) / (step / 2));
  if (!Number.isSafeInteger(index)) return position;
  // Add min + index × step in decimal so both offset grids and scientific notation produce clean sheet text.
  const base = decimalParts(min), stride = decimalParts(step);
  const exponent = Math.min(base.exponent, stride.exponent);
  const digits = base.digits * 10n ** BigInt(base.exponent - exponent)
    + BigInt(index) * stride.digits * 10n ** BigInt(stride.exponent - exponent);
  return Math.max(min, Math.min(max, Number(`${digits}e${exponent}`)));
}

/** The thumb's fraction along a finite range, including ranges wider than a double. */
export function sliderFraction(value: number, min: number, max: number): number {
  if (value <= min || max <= min) return 0;
  if (value >= max) return 1;
  const span = max - min;
  return Number.isFinite(span) ? (value - min) / span : (value / 2 - min / 2) / (max / 2 - min / 2);
}

export function sliderPosition(fraction: number, min: number, max: number): number {
  if (fraction <= 0 || max <= min) return min;
  if (fraction >= 1) return max;
  const span = max - min;
  return Number.isFinite(span) ? min + fraction * span : min * (1 - fraction) + max * fraction;
}

/** Sweeps between the ends and turns round at each. A 1× sweep takes four seconds. Limit each frame to 50 ms after a stall. */
export function stepSliderAnimation(position: number, range: SliderRange, dir: SliderDirection, dtSec: number, speed = 1): SliderAnimationFrame {
  const { min, max } = range;
  if (!Number.isFinite(min) || !Number.isFinite(max) || min >= max) return { position, value: position, dir, done: true };
  const start = Number.isFinite(position) ? Math.max(min, Math.min(max, position)) : min;
  const elapsed = Number.isFinite(dtSec) ? Math.max(0, Math.min(dtSec, 0.05)) : 0;
  const travel = Number.isFinite(speed) && speed > 0 ? (elapsed / 4) * speed : 0;
  if (!travel) return { position: start, value: sliderStop(start, range), dir, done: false };

  const unit = sliderFraction(start, min, max);
  // There and back is a cycle of 2. Reduce the distance first, so even a large speed keeps its place in the cycle.
  let next = (unit + dir * (travel % 2)) % 2;
  if (next < 0) next += 2;
  if (next > 1) {
    next = 2 - next;
    dir = dir === 1 ? -1 : 1;
  } else if (next === 1) dir = -1;
  else if (next === 0) dir = 1;
  const advanced = sliderPosition(next, min, max);
  return { position: advanced, value: sliderStop(advanced, range), dir, done: false };
}
