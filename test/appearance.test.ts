import { describe, it, expect } from 'vitest';
import { appearanceOf, appearancePatch, interfaceStyle, themeOf } from '../src/ui/appearance';
import { paletteFor } from '../src/ui/palettes';
import { paletteCss } from '../src/ui/webtokens';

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

  it('keeps one unified surface ladder per theme, neutral OLED surfaces, and uncolored operator caps', () => {
    const css = paletteCss('modern');
    const required = ['--surface-ground', '--surface-dot', '--surface-rail', '--surface-card', '--surface-composer', '--surface-menu', '--surface-glass', '--surface-glass-tint', '--surface-glass-search'];
    for (const token of required) expect(css).toContain(`${token}:`);
    const oledBlock = css.slice(css.indexOf("[data-theme='oled'] {"));
    const oledBody = oledBlock.slice(0, oledBlock.indexOf('}'));
    expect(oledBody).toContain('--surface-ground: #000000;');
    for (const match of oledBody.matchAll(/--surface-(?:dot|rail|card|card-hover|composer|menu|glass|glass-tint|glass-search):\s*([^;]+);/g)) {
      const val = match[1].trim();
      const rgb = val.startsWith('#')
        ? [parseInt(val.slice(1, 3), 16), parseInt(val.slice(3, 5), 16), parseInt(val.slice(5, 7), 16)]
        : val.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/)?.slice(1, 4).map(Number);
      expect(rgb, `unparseable OLED surface ${val}`).toBeTruthy();
      expect(Math.abs(rgb![0] - rgb![2]), `OLED surface ${match[0]} should stay neutral, not blue-tinted`).toBeLessThanOrEqual(6);
    }
    for (const theme of ['paper', 'ink', 'oled', 'contrast', 'contrastLight'] as const) {
      const p = paletteFor('modern', theme);
      expect(p.caps.op.cap).toBe(p.caps.fn.cap);
      expect(p.caps.op.ink).not.toBe(p.caps.fn.ink);
    }
  });
});
