import { describe, expect, it } from 'vitest';
import { findTraceTarget, type Mark, type TraceCurve } from '../src/ui/pois';
import { stepSliderAnimation } from '../src/ui/slider';

describe('slider animation', () => {
  const range = { min: 0, max: 4, step: 0.1 };

  it('reverses at both bounds and reflects the overshoot', () => {
    expect(stepSliderAnimation(3.95, range, 1, 0.05)).toEqual({ position: 4, value: 4, dir: -1, done: false });
    expect(stepSliderAnimation(3.97, range, 1, 0.05).position).toBeCloseTo(3.98);
    expect(stepSliderAnimation(0.02, range, -1, 0.05)).toMatchObject({ dir: 1, done: false });
    expect(stepSliderAnimation(0.02, range, -1, 0.05).position).toBeCloseTo(0.03);
  });

  it('stops on a range with no span', () => {
    expect(stepSliderAnimation(2, { min: 2, max: 2, step: 0.1 }, 1, 0.05)).toEqual({ position: 2, value: 2, dir: 1, done: true });
    expect(stepSliderAnimation(2, { min: NaN, max: 4, step: 0.1 }, 1, 0.05).done).toBe(true);
  });

  it('keeps its place in the cycle at any speed', () => {
    expect(stepSliderAnimation(1, range, 1, 0.05, 160)).toMatchObject({ position: 1, dir: 1 });
    expect(stepSliderAnimation(1, range, -1, 0.05, 80)).toMatchObject({ position: 3, dir: 1 });
  });

  it('caps a delayed frame at 50 ms and ignores backwards time', () => {
    expect(stepSliderAnimation(1, range, 1, 60)).toEqual(stepSliderAnimation(1, range, 1, 0.05));
    expect(stepSliderAnimation(1, range, 1, -1).position).toBe(1);
  });

  it('keeps fractional progress between stops and writes clean, min-relative decimals', () => {
    const offsetRange = { min: 0.03, max: 4.03, step: 0.1 };
    const first = stepSliderAnimation(1.53, offsetRange, 1, 0.03);
    expect(first.value).toBe(1.53);
    expect(stepSliderAnimation(first.position, offsetRange, first.dir, 0.03).value).toBe(1.63);
    expect(String(stepSliderAnimation(1.55, range, 1, 0.05).value)).toBe('1.6');
  });

  it('rounds scientific-notation steps and keeps wide ranges finite', () => {
    const tiny = { min: 0, max: 4e-150, step: 1e-151 };
    const huge = { min: 0, max: 4e101, step: 1e100 };
    expect(stepSliderAnimation(1.55e-150, tiny, 1, 0.05).value).toBe(1.6e-150);
    expect(stepSliderAnimation(2.9e100, huge, 1, 0.01).value).toBe(3e100);
    expect(stepSliderAnimation(0, { min: -1.7e308, max: 1.7e308, step: 1e307 }, 1, 0.05, 2).value).toBe(1e307);
  });
});

describe('graph trace snapping', () => {
  const project = (x: number, y: number): [number, number] => [x * 10, 100 - y * 10];
  const marks: Mark[] = [
    { x: 3, y: 5, kind: 'zero', rowId: 'red' },
    { x: 4, y: 5, kind: 'intersection', rowId: 'teal' },
  ];
  const curves: TraceCurve[] = [
    { rowId: 'red', runs: [[[20, 50], [60, 50]]] },
    { rowId: 'teal', runs: [[[20, 55], [60, 55]]] },
  ];

  it('prefers the nearest mark within 14 CSS pixels, with its original coordinates and owner', () => {
    expect(findTraceTarget(39, 57, marks, curves, project)).toEqual({ mark: marks[1], rowId: 'teal', px: 40, py: 50 });
    expect(findTraceTarget(30, 64, marks, curves, project)).toEqual({ mark: marks[0], rowId: 'red', px: 30, py: 50 });
    expect(findTraceTarget(30, 64.01, marks, curves, project)).toEqual({ rowId: 'teal', px: 30, py: 55 });
  });

  it('snaps to the nearest plotted segment within 16 CSS pixels', () => {
    expect(findTraceTarget(50, 71, [], curves, project)).toEqual({ rowId: 'teal', px: 50, py: 55 });
    expect(findTraceTarget(50, 71.01, [], curves, project)).toBeNull();
    expect(findTraceTarget(44, 49, [], curves, project)).toEqual({ rowId: 'red', px: 44, py: 50 });
  });

  it('does not connect separate runs across a gap', () => {
    const split: TraceCurve[] = [{ rowId: 'red', runs: [[[0, 50], [20, 50]], [[60, 50], [80, 50]]] }];
    expect(findTraceTarget(40, 50, [], split, project)).toBeNull();
    expect(findTraceTarget(9, 51, [], split, project)).toEqual({ rowId: 'red', px: 9, py: 50 });
  });

  it('handles isolated samples and implicit contour segments', () => {
    const implicit: TraceCurve[] = [{
      rowId: 'teal',
      runs: [[[88, 88]]],
      segments: [new Float32Array([10, 10, 10, 20, 10, 70, 10, 80])],
    }];
    expect(findTraceTarget(12, 15, [], implicit, project)).toEqual({ rowId: 'teal', px: 10, py: 15 });
    expect(findTraceTarget(85, 90, [], implicit, project)).toEqual({ rowId: 'teal', px: 88, py: 88 });
    expect(findTraceTarget(10, 45, [], implicit, project)).toBeNull();
  });

  it('traces packed Float32Array polylines alongside segments', () => {
    const packed: TraceCurve[] = [{
      rowId: 'blue',
      runs: [],
      polylines: [new Float32Array([0, 50, 20, 50, 40, 70]), new Float32Array([90, 90])],
    }];
    expect(findTraceTarget(10, 52, [], packed, project)).toEqual({ rowId: 'blue', px: 10, py: 50 });
    expect(findTraceTarget(88, 91, [], packed, project)).toEqual({ rowId: 'blue', px: 90, py: 90 });
    expect(findTraceTarget(65, 20, [], packed, project)).toBeNull();
  });
});
