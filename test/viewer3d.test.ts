import { expect, it } from 'vitest';
import { defaultRanges, startViewer, updateViewer, type ViewerAction, type ViewerState } from '../src/ui/viewer3d';

const change = (state: ViewerState, ...actions: ViewerAction[]) => actions.reduce(updateViewer, state);
const edit = { type: 'edit' } as const;
const apply = { type: 'apply' } as const;

it('toggles visibility independently and allows an empty view', () => {
  const initial = startViewer('point', false);
  const both = change(initial, { type: 'toggle', id: 'vector' });
  const none = change(both, { type: 'toggle', id: 'point' }, { type: 'toggle', id: 'vector' });
  expect([...initial.visible]).toEqual(['point']);
  expect([...both.visible]).toEqual(['point', 'vector']);
  expect(none.visible.size).toBe(0);
  expect(none.ranges).toBe(initial.ranges);
});

it('commits all sampling ranges at once and restores the correct angle defaults', () => {
  for (const deg of [true, false]) {
    const initial = startViewer('surface', deg);
    const draft = change(initial, edit,
      { type: 'field', axis: 'x', end: 'min', value: ' −1.75e2 ' },
      { type: 'field', axis: 'y', end: 'max', value: '1/2' },
      { type: 'field', axis: 't', end: 'min', value: '-pi/2' },
      { type: 'field', axis: 't', end: 'max', value: '4π' });
    expect(draft.ranges).toBe(initial.ranges);
    expect(change(draft, { type: 'cancel' })).toEqual(initial);
    const done = change(draft, apply);
    expect(done.fields).toBeUndefined();
    expect(done.ranges).toEqual({ x: [-175, 5], y: [-5, 0.5], t: [-Math.PI / 2, 4 * Math.PI] });
    expect(change(done, edit).fields?.t).toEqual({ min: '-π/2', max: '4π' });
    expect(change(done, edit, apply)).toEqual(done);
    expect(done.visible).toBe(initial.visible);
    const reset = change(done, edit, { type: 'defaults', deg });
    expect(reset.ranges).toBe(done.ranges);
    expect(reset.fields?.t.max).toBe(deg ? '360' : '2π');
    expect(change(reset, apply).ranges).toEqual(defaultRanges(deg));
    expect(initial.ranges.t[1]).toBe(deg ? 360 : 2 * Math.PI);
  }
});

it('leaves the old scene and the draft intact when an endpoint is invalid', () => {
  const initial = startViewer('helix', false);
  for (const value of ['', '  ', '-', '1e', '1e400', '1e-400', '1/0', 'NaN', '0x10', 'z=4', 'sin(90)', '4abc', '5', '6',
    '1.23.4', '1.2.3 * 4', '-2 3', '1 / 2.3.4', '.2.3']) {
    const result = change(initial, edit,
      { type: 'field', axis: 'x', end: 'max', value: '8' },
      { type: 'field', axis: 'y', end: 'min', value }, apply);
    expect(result.problem?.axis, value).toBe('y');
    expect(result.fields?.y.min).toBe(value);
    expect(result.ranges).toBe(initial.ranges);
    const corrected = change(result, { type: 'field', axis: 'y', end: 'min', value: '-.5' }, apply);
    expect(corrected.problem).toBeUndefined();
    expect(corrected.ranges).toMatchObject({ x: [-5, 8], y: [-0.5, 5] });
  }
});

it('allows wider than double domains but rejects a step that rounds away', () => {
  const initial = startViewer('surface', true);
  const interval = (lo: number, hi: number) => change(initial, edit,
    { type: 'field', axis: 'x', end: 'min', value: String(lo) },
    { type: 'field', axis: 'x', end: 'max', value: String(hi) }, apply);
  expect(interval(1, 1 + Number.EPSILON).problem?.axis).toBe('x');
  expect(interval(1, 1 + 30 * Number.EPSILON).problem?.axis).toBe('x');
  expect(interval(1, 1 + 80 * Number.EPSILON).problem).toBeUndefined();
  expect(interval(0, Number.MIN_VALUE).problem?.axis).toBe('x');
  expect(interval(-Number.MAX_VALUE, Number.MAX_VALUE).ranges.x).toEqual([-Number.MAX_VALUE, Number.MAX_VALUE]);
});

it('never changes a numeric endpoint by substituting a nearby π multiple on reopening', () => {
  for (const value of [String(11 * Math.PI), '11pi', '-4 + 13pi/6', '2.75e-8', '1.7976931348623157e308']) {
    const done = change(startViewer('a', false), edit, { type: 'field', axis: 't', end: 'max', value }, apply);
    expect(done.problem).toBeUndefined();
    expect(change(done, edit, apply).ranges).toEqual(done.ranges);
  }
});
