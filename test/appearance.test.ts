import { describe, it, expect } from 'vitest';
import { accentFill, appearanceOf, appearancePatch, contrast, contrastingInk, interfaceStyle, motionOf, SWATCHES, themeOf, themeOfChoice } from '../src/ui/appearance';
import { paletteFor } from '../src/ui/palettes';
import { ACCENT_SWATCHES, curveColor, blankWebDoc } from '../src/app/store';

describe('Appearance: the old theme preference read as Mode, Pure black and High contrast', () => {
  it('maps each old theme onto the new choices', () => {
    expect(appearanceOf({ theme: 'paper' })).toEqual({ mode: 'light', pureBlack: false, contrast: false });
    expect(appearanceOf({ theme: 'ink' })).toEqual({ mode: 'dark', pureBlack: false, contrast: false });
    expect(appearanceOf({ theme: 'oled' })).toEqual({ mode: 'dark', pureBlack: true, contrast: false });
    expect(appearanceOf({ theme: 'contrast' })).toEqual({ mode: 'system', pureBlack: false, contrast: true });
    expect(appearanceOf({ theme: 'system' })).toEqual({ mode: 'system', pureBlack: false, contrast: false });
    expect(appearanceOf({})).toEqual({ mode: 'dark', pureBlack: true, contrast: false });
  });

  it('gives every old theme back unchanged', () => {
    for (const theme of ['system', 'paper', 'ink', 'oled', 'contrast'] as const) expect(themeOf(appearanceOf({ theme }))).toBe(theme);
  });

  it('prefers the new fields once they are stored', () => {
    expect(appearanceOf({ theme: 'paper', mode: 'dark', pureBlack: true })).toEqual({ mode: 'dark', pureBlack: true, contrast: false });
  });

  it('combines partial legacy and current choices and resolves System against the live scheme', () => {
    const system = appearanceOf({ theme: 'system', pureBlack: true });
    expect(themeOfChoice(system, false)).toBe('paper');
    expect(themeOfChoice(system, true)).toBe('oled');
    const highContrast = appearanceOf({ theme: 'contrast', mode: 'system', pureBlack: true });
    expect(themeOfChoice(highContrast, false)).toBe('contrastLight');
    expect(themeOfChoice(highContrast, true)).toBe('contrast');
    expect(themeOfChoice(appearancePatch(highContrast, { contrast: false }), true)).toBe('oled');
  });

  it.each([
    [undefined, 'full', 'reduced'],
    ['full', 'full', 'reduced'],
    ['reduced', 'reduced', 'reduced'],
    ['off', 'off', 'off'],
  ] as const)('resolves stored motion %s before and after the system changes', (stored, ordinary, reduced) => {
    expect(motionOf(stored, false)).toBe(ordinary);
    expect(motionOf(stored, true)).toBe(reduced);
  });

  it('keeps the old value in step with a change', () => {
    expect(appearancePatch({ theme: 'ink' }, { pureBlack: true })).toEqual({ mode: 'dark', pureBlack: true, contrast: false, theme: 'oled' });
    expect(appearancePatch({ theme: 'oled' }, { mode: 'light' })).toEqual({ mode: 'light', pureBlack: true, contrast: false, theme: 'paper' });
    // High contrast wins over the mode, and turning it off goes back to the mode underneath.
    const on = appearancePatch({ theme: 'paper' }, { contrast: true });
    expect(on.theme).toBe('contrast');
    expect(appearancePatch(on, { contrast: false }).theme).toBe('paper');
    // System in pure black has no old value of its own; it stays system, and themeFor gets pureBlack.
    expect(appearancePatch({}, { pureBlack: true })).toEqual({ mode: 'dark', pureBlack: true, contrast: false, theme: 'oled' });
  });

  it('sets the interface style from the mode, High contrast included; System follows the phone', () => {
    expect(interfaceStyle({ mode: 'light', pureBlack: false, contrast: true })).toBe('light');
    expect(interfaceStyle({ mode: 'dark', pureBlack: false, contrast: true })).toBe('dark');
    expect(interfaceStyle({ mode: 'system', pureBlack: true, contrast: false })).toBe('unspecified');
    expect(interfaceStyle({ mode: 'light', pureBlack: false, contrast: false })).toBe('light');
  });

  it('keeps the operator caps uncolored', () => {
    for (const theme of ['paper', 'ink', 'oled', 'contrast', 'contrastLight'] as const) {
      const p = paletteFor('modern', theme);
      expect(p.caps.op.cap).toBe(p.caps.fn.cap);
      expect(p.caps.op.ink).not.toBe(p.caps.fn.ink);
    }
  });

  it('keeps web default OLED and curve colors in parity with shared palettes', () => {
    expect(blankWebDoc().ui.pureBlack).toBe(true);
    const dark = paletteFor('modern', 'oled').curves;
    const light = paletteFor('modern', 'paper').curves;
    for (let i = 0; i < dark.length; i++) {
      expect(curveColor(i, true)).toBe(dark[i]);
      expect(curveColor(i, false)).toBe(light[i]);
    }
  });

  it('keeps onAccent readable on accent across every theme and swatch', () => {
    for (const theme of ['paper', 'ink', 'oled', 'contrast', 'contrastLight'] as const) {
      for (const swatch of Object.keys(SWATCHES) as (keyof typeof SWATCHES)[]) {
        const p = paletteFor('modern', theme, swatch);
        expect(contrast(p.onAccent, p.accent)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('uses AA contrast for web text on every solid accent fill', () => {
    for (const { light, dark } of ACCENT_SWATCHES) {
      for (const fill of [light, dark]) expect(contrast(contrastingInk(fill), fill)).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrastingInk('#007aff')).toBe('#000000');
    expect(contrastingInk('#586069')).toBe('#ffffff');
  });

  it('writes white on a button in any accent that nearly carries it, and black on the pale ones', () => {
    for (const { light, dark } of ACCENT_SWATCHES) for (const accent of [light, dark]) {
      const { fill, ink } = accentFill(accent);
      expect(contrast(ink, fill)).toBeGreaterThanOrEqual(4.5);
      if (ink === '#000000') expect(fill).toBe(accent);
    }
    expect(accentFill('#007aff').ink).toBe('#ffffff');
    expect(accentFill('#30d158')).toEqual({ fill: '#30d158', ink: '#000000' });
  });
});
