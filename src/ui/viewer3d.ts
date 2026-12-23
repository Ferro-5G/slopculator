import { cleanSettings, evaluateParts } from '../engine/document';
import { parse } from '../engine/parser';
import { piLabel } from './graphlabels';
import { sliderPosition } from './slider';

export const INPUT_AXES = ['x', 'y', 't'] as const;
export const ENDS = ['min', 'max'] as const;
export const SURFACE_STEPS = 28;
export const CURVE_STEPS = 240;
type Axis = typeof INPUT_AXES[number];
type End = typeof ENDS[number];
export type Interval = readonly [number, number];
export type SamplingRanges = Record<Axis, Interval>;
type Fields = Record<Axis, Record<End, string>>;
type Problem = { axis: Axis; end: End; message: string };

export function defaultRanges(deg: boolean): SamplingRanges {
  return { x: [-5, 5], y: [-5, 5], t: [0, deg ? 360 : 2 * Math.PI] };
}

/** A short π fraction for the graph labels. The editor also checks the engine's exact rounding. */
export function piBound(n: number): string | undefined {
  if (!n || Math.abs(n) > 100 * Math.PI) return;
  for (const den of [1, 2, 3, 4, 6, 8, 12]) {
    const num = Math.round(n * den / Math.PI);
    if (Math.abs(num * Math.PI / den - n) <= Number.EPSILON * Math.abs(n)) return piLabel(num, 1, den);
  }
}

function fieldsFor(ranges: SamplingRanges): Fields {
  const format = (n: number) => {
    const symbolic = piBound(n)?.replace('−', '-');
    return symbolic && bound(symbolic) === n ? symbolic : String(n);
  };
  const pair = ([min, max]: Interval) => ({ min: format(min), max: format(max) });
  return { x: pair(ranges.x), y: pair(ranges.y), t: pair(ranges.t) };
}

// Keep pasted signs, scientific notation and π expressions usable without evaluating sheet lines or functions.
function bound(input: string): number {
  const text = input.trim().replace(/−/g, '-').replace(/pi/gi, 'π');
  if (!text || text.length > 64) return NaN;
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) {
    const value = Number(text);
    return !value && /[1-9]/.test(text.split(/e/i)[0]) ? NaN : value;
  }
  // The calculator permits implicit multiplication. In a range field, "1.2.3" or "2 3" is a typo.
  if (!/^[\d.+\-*/×÷π^()\s]+$/.test(text) || /\d\s+[\d.]|\.\d*\./.test(text)) return NaN;
  try {
    const [answer] = evaluateParts([], cleanSettings({}), 0, [parse(text)]);
    return 'value' in answer && typeof answer.value === 'number' ? answer.value : NaN;
  } catch { return NaN; }
}

function readFields(fields: Fields): SamplingRanges | Problem {
  const ranges = {} as SamplingRanges;
  for (const axis of INPUT_AXES) {
    const min = bound(fields[axis].min), max = bound(fields[axis].max);
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      const end = Number.isFinite(min) ? 'max' : 'min';
      return { axis, end, message: 'Enter a finite number for ' + axis + ' ' + end + '.' };
    }
    if (min >= max) return { axis, end: 'max', message: axis + ' max must be greater than ' + axis + ' min.' };
    // Adjacent samples and their midpoints must stay distinct even far from zero.
    const count = 2 * (axis === 't' ? CURVE_STEPS : SURFACE_STEPS);
    let previous = min;
    for (let i = 1; i <= count; i++) {
      const next = sliderPosition(i / count, min, max);
      if (!(next > previous)) return { axis, end: 'max', message: 'Widen the ' + axis + ' range.' };
      previous = next;
    }
    ranges[axis] = [min, max];
  }
  return ranges;
}

export interface ViewerState {
  visible: ReadonlySet<string>;
  ranges: SamplingRanges;
  fields?: Fields;
  problem?: Problem;
}

export function startViewer(firstId: string, deg: boolean): ViewerState {
  return { visible: new Set([firstId]), ranges: defaultRanges(deg) };
}

export type ViewerAction =
  | { type: 'toggle'; id: string }
  | { type: 'edit' | 'cancel' | 'apply' }
  | { type: 'defaults'; deg: boolean }
  | { type: 'field'; axis: Axis; end: End; value: string };

/** Editing never resamples a plot. Apply commits all three ranges together, or keeps the last good scene. */
export function updateViewer(state: ViewerState, action: ViewerAction): ViewerState {
  switch (action.type) {
    case 'toggle': {
      const visible = new Set(state.visible);
      if (visible.has(action.id)) visible.delete(action.id);
      else visible.add(action.id);
      return { ...state, visible };
    }
    case 'edit': return { ...state, fields: fieldsFor(state.ranges), problem: undefined };
    case 'cancel': return { visible: state.visible, ranges: state.ranges };
    case 'defaults': return { ...state, fields: fieldsFor(defaultRanges(action.deg)), problem: undefined };
    case 'field': {
      if (!state.fields) return state;
      const { axis, end, value } = action;
      const fields = { ...state.fields, [axis]: { ...state.fields[axis], [end]: value } };
      return { ...state, fields, problem: undefined };
    }
    case 'apply': {
      if (!state.fields) return state;
      const ranges = readFields(state.fields);
      return 'message' in ranges ? { ...state, problem: ranges } : { visible: state.visible, ranges };
    }
  }
}
