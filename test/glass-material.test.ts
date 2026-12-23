import { expect, it } from 'vitest';
import type { Material } from '@moerat/liquid-glass';
import { paneMaterial, panelShare } from '../src/app/glass/material';

const base = { frost: 1, tint: null, dim: 0 } as unknown as Material;
const pane = (width: number, height: number, more = {}) =>
  paneMaterial(base, { kind: 'regular', appearance: 'dark', width, height, ...more });

it('draws no outline, no colour fringe and no sheen on any pane', () => {
  for (const appearance of ['light', 'dark'] as const) for (const kind of ['regular', 'clear'] as const) for (const floating of [false, true]) {
    const m = pane(420, 90, { appearance, kind, floating });
    expect(m).toMatchObject({ dispersion: 0, sheen: 0, sharp: 0 });
    expect(m.hairline).toBeLessThanOrEqual(0.05);
  }
});

it('dissolves what is behind a panel and leaves a control clearer', () => {
  const card = pane(420, 90), control = pane(120, 34), menu = pane(260, 400, { floating: true });
  expect(card.frost).toBeGreaterThan(control.frost);
  expect(menu.frost).toBeGreaterThan(card.frost);
  expect(control.pull).toBeGreaterThan(card.pull);
  expect(pane(34, 34, { kind: 'clear' }).frost).toBeLessThan(control.frost);
});

it('goes from control to panel without a jump, so a pane can grow', () => {
  let last = panelShare(400, 30);
  expect(last).toBe(0);
  for (let h = 31; h <= 80; h++) {
    const next = panelShare(400, h);
    expect(next).toBeGreaterThanOrEqual(last);
    expect(next - last).toBeLessThan(0.1);
    last = next;
  }
  expect(last).toBe(1);
});

it("keeps what the library decided about a pane's tint", () => {
  expect(paneMaterial({ ...base, dim: 0.25 }, { kind: 'regular', appearance: 'light', width: 90, height: 90 }).dim).toBe(0.25);
});
