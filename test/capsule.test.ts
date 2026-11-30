import { describe, it, expect } from 'vitest';
import { ROUND_END, capsulePadding, roundEndPadding } from '../src/ui/capsule';

describe('roundEndPadding', () => {
  it('gives back r(1 − π/4) for a full capsule', () => {
    expect(roundEndPadding(32)).toBeCloseTo(16 * (1 - Math.PI / 4), 10);
    expect(roundEndPadding(33)).toBeCloseTo(33 * ROUND_END, 10);
  });

  it('shrinks with the radius and is zero for square ends', () => {
    expect(roundEndPadding(24, 7)).toBeCloseTo((49 * (1 - Math.PI / 4)) / 12, 10);
    expect(roundEndPadding(24, 7)).toBeLessThan(1);
    expect(roundEndPadding(24, 0)).toBe(0);
  });

  it('treats a radius past half the height as a full capsule', () => {
    expect(roundEndPadding(24, 999)).toBeCloseTo(roundEndPadding(24), 10);
  });

  it('is zero for an empty box', () => {
    expect(roundEndPadding(0)).toBe(0);
    expect(roundEndPadding(Number.NaN)).toBe(0);
  });
});

describe('capsulePadding', () => {
  it('adds the correction to the padding the capsule should look like it has', () => {
    expect(capsulePadding(24, 10)).toBeCloseTo(10 + 24 * ROUND_END, 10);
  });
});

describe('phoneHeaderLayout', () => {
  it('shows Find as a word from 402 pt and a magnifier below', async () => {
    const { phoneHeaderLayout } = await import('../src/ui/phoneheader');
    expect(phoneHeaderLayout(402).findIcon).toBe(false);
    expect(phoneHeaderLayout(401).findIcon).toBe(true);
  });

  it('pads the words for their round ends, and tightens at 375 and drops to plain 6 pt under it', async () => {
    const { phoneHeaderLayout, PHONE_HEADER } = await import('../src/ui/phoneheader');
    expect(phoneHeaderLayout(390).wordPad).toBeCloseTo(capsulePadding(PHONE_HEADER.wordH, PHONE_HEADER.wordPad), 10);
    expect(phoneHeaderLayout(375)).toEqual({ findIcon: true, side: 8, wordPad: capsulePadding(33, 8) });
    expect(phoneHeaderLayout(374)).toEqual({ findIcon: true, side: 8, wordPad: 6 });
  });
});
