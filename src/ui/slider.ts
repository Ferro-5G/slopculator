import type { RowInput, RowResult, SliderRange } from '../engine/document';
import { parse, type Node } from '../engine/parser';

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
 * A positive value runs from 0 to a clean number at least twice it: a price, a rate or a count has nothing to do below
 * zero. A whole number steps by 1, and any other value by a step fine enough to land on it. A negative whole number
 * mirrors that, and any other negative value runs either side of zero. Past the safe integers a step of 1 means nothing,
 * and ±far can be wider than a double can say, so those run from 0 by about a hundredth of the value.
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
  const min = value > 0 ? 0 : -far;
  // At this scale a step that reaches the value cannot move the thumb across a range several units wide.
  if (magnitude < 1e-12) return { min: value > 0 ? 0 : -10 * magnitude, max: 10 * magnitude, step: stepAt(exp) };
  if (Math.abs(value) > Number.MAX_SAFE_INTEGER) return value > 0 ? { min: 0, max: far, step: stepAt(exp) } : { min: -far, max: 0, step: stepAt(exp) };
  const lowest = Math.min(exp, -1);
  for (let e = lowest; e >= lowest - 4; e--) if (reaches(value, min, stepAt(e))) return { min, max: far, step: stepAt(e) };
  return { min, max: far, step: stepAt(lowest) };
}

/** The number typed before the % in a line like `r = 6.5%`, or null for any other line. */
function typedPercent(text: string): number | null {
  if (!text.includes('%')) return null;
  let line: Node;
  try { line = parse(text); } catch { return null; }
  if (line.k !== 'rel' || line.items.length !== 2 || line.ops[0] !== '=' || line.items[0].k !== 'id') return null;
  const typed = line.items[1];
  const body = typed.k === 'un' ? typed.a : typed;
  if (body.k !== 'post' || body.op !== '%' || body.a.k !== 'num') return null;
  return typed.k === 'un' ? -body.a.v : body.a.v;
}

/**
 * Results with a slider on every line that sets a name to a percent. It moves the number as typed, so `r = 6.5%` runs
 * from 0 to 20 and stays a percent (sliderLine). The line's value is a hundredth of the slider's.
 */
export function withPercentSliders(rows: readonly RowInput[], results: RowResult[]): RowResult[] {
  let out: RowResult[] | null = null;
  for (let k = 0; k < results.length; k++) {
    const result = results[k];
    const row = rows[k];
    if (row?.kind !== 'expr' || result.error || result.slider || !result.defines) continue;
    const value = typedPercent(row.text);
    if (value === null) continue;
    out ??= results.slice();
    out[k] = { ...result, slider: { name: result.defines, value, percent: true } };
  }
  return out ?? results;
}

/** Whether a slider moves a percent. A figure or a point that writes the value itself leaves those lines alone. */
export const movesPercent = (slider: RowResult['slider']): boolean => !!slider?.percent;

/** The line a slider writes over `was`, optionally rounded to `digits`. A percent stays one. */
export function sliderLine(was: string, name: string, value: number, digits?: number): string {
  const rounded = digits === undefined ? value : Number(value.toPrecision(digits));
  return `${name} = ${Object.is(rounded, -0) ? 0 : rounded}${typedPercent(was) === null ? '' : '%'}`;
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

/**
 * Whether counting a step's decimal places is enough to land on this range's stops, as slider controls do. It isn't for a
 * step written with an exponent (1e-7), or for a range that starts finer than its step (0.25 by 1).
 */
export function plainSteps({ min, step }: SliderRange): boolean {
  return !/e/i.test(`${min}${step}`) && decimalParts(min).exponent >= Math.min(0, decimalParts(step).exponent);
}

/** Where a key takes a slider, or null for a key it doesn't use. Page Up, Page Down and Shift take ten steps. */
export function sliderKey(key: string, shift: boolean, value: number, range: SliderRange): number | null {
  const by = range.step > 0 ? range.step : (range.max - range.min) / 100;
  const steps = shift ? 10 : 1;
  switch (key) {
    case 'ArrowRight': case 'ArrowUp': return sliderStop(value + steps * by, range);
    case 'ArrowLeft': case 'ArrowDown': return sliderStop(value - steps * by, range);
    case 'PageUp': return sliderStop(value + 10 * by, range);
    case 'PageDown': return sliderStop(value - 10 * by, range);
    case 'Home': return range.min;
    case 'End': return range.max;
    default: return null;
  }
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
