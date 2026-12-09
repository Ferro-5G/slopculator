import { atLeast, swatchOver, type ColorPref, type LookPref, type SwatchBase, type WebTheme } from './appearance.ts';

export type { LookPref } from './appearance.ts';

export interface CapColors {
  cap: string;
  top: string;
  ink: string;
  edge?: string;
}

export interface Palette {
  look: LookPref;
  shape: { key: number; chip: number; field: number; frame: number; frameBorder: number };
  tractor: boolean;
  dark: boolean;
  bg: string;
  plate: string;
  surface: string;
  surfaceHigh: string;
  formBg: string;
  formCard: string;
  ink: string;
  ink2: string;
  ink3: string;
  rule: string;
  rule2: string;
  accent: string;
  accent2: string;
  onAccent: string;
  accentSoft: string;
  well: string;
  error: string;
  warn: string;
  led: string;
  ledOff: string;
  lcd: string;
  lcdInk: string;
  lcdInk2: string;
  lcdGhost: string;
  bezel: string;
  tape: string;
  tapeBar: string;
  tapeActive: string;
  tapeHole: string;
  tapeEdge: string;
  capEdge: string;
  capLip: string;
  capShine: string;
  keyBed: string;
  /** A cap's rim, in points, all round (0: Retro's hairline, or none in Modern), and Modern's extra lip under it. */
  capRim: number;
  capLipW: number;
  capRimColor?: string;
  /** The line being typed: the width of Modern's accent bar down its left edge (Retro has its print head: 0). */
  activeBar: number;
  caret?: string;
  hc?: boolean;
  caps: { num: CapColors; fn: CapColors; op: CapColors; act: CapColors; hero: CapColors; red: CapColors };
  graphBg: string;
  grid: string;
  gridMajor: string;
  axis: string;
  hatch: boolean;
  glow: boolean;
  curves: string[];
}

/**
 * High contrast on Dark or Light: black or white, the other for ink and 2 pt rims, the accent raised to 7:1 and enter
 * filled with it. No translucency, gradients, glow, holes or unlit segments.
 */
function contrastOf(base: Palette, light: boolean, accent: string): Palette {
  const ground = light ? '#ffffff' : '#000000';
  const ink = light ? '#000000' : '#ffffff';
  const flat = (c: string, inkC: string, edge?: string): CapColors => ({ cap: c, top: c, ink: inkC, ...(edge ? { edge } : {}) });
  return {
    ...base,
    hc: true,
    dark: !light,
    bg: ground,
    plate: ground,
    well: ground,
    surface: ground,
    surfaceHigh: ground,
    formBg: light ? '#ebebeb' : '#000000',
    formCard: light ? '#ffffff' : '#141414',
    ink,
    ink2: ink,
    ink3: light ? '#262626' : '#d6d6d6',
    rule: light ? '#595959' : '#9a9a9a',
    rule2: ink,
    accent,
    accent2: accent,
    onAccent: light ? '#ffffff' : '#000000',
    accentSoft: light ? '#dfe7ff' : '#1a2233',
    error: light ? '#a10000' : '#ff7b7b',
    warn: light ? '#6b3a00' : '#ffc46b',
    led: accent,
    ledOff: light ? '#9a9a9a' : '#555555',
    lcd: ground,
    lcdInk: ink,
    lcdInk2: ink,
    lcdGhost: 'transparent',
    bezel: ink,
    tape: ground,
    tapeBar: ground,
    tapeActive: light ? '#f2f2f2' : '#262626',
    tapeHole: ground,
    tapeEdge: light ? '#595959' : '#9a9a9a',
    capEdge: ink,
    capRimColor: undefined,
    capLip: 'transparent',
    capShine: 'transparent',
    keyBed: ground,
    capRim: 2,
    capLipW: 0,
    activeBar: 3,
    caps: {
      num: flat(ground, ink),
      fn: flat(ground, ink),
      op: flat(ground, accent),
      act: flat(ground, ink),
      hero: flat(accent, light ? '#ffffff' : '#000000', ink),
      red: flat(ground, light ? '#a10000' : '#ff7b7b'),
    },
    graphBg: ground,
    grid: light ? '#e0e0e0' : '#1f1f1f',
    gridMajor: light ? '#9a9a9a' : '#555555',
    axis: ink,
    curves: base.curves.map((color) => atLeast(color, ground, 7)),
    glow: false,
  };
}

/** Accent under High contrast, at 7:1 or more on white and on black. */
const HC_ACCENT = { light: '#0039b3', dark: '#8ab8ff' };

/** A white sheet, neutral wells and key tray, and one cobalt accent. */
const M_LIGHT: Palette = {
  look: 'modern',
  shape: { key: 12, chip: 8, field: 10, frame: 0, frameBorder: 0 },
  tractor: false,
  dark: false,
  bg: '#ffffff',
  plate: '#ffffff',
  well: '#f2f3f6',
  surface: '#ffffff',
  surfaceHigh: '#f2f3f6',
  formBg: '#f2f3f6',
  formCard: '#ffffff',
  ink: '#18181b',
  ink2: '#4b4b54',
  ink3: '#63636e',
  rule: 'rgba(24,24,27,0.14)',
  rule2: 'rgba(24,24,27,0.24)',
  accent: '#2563eb',
  accent2: '#2563eb',
  onAccent: '#ffffff',
  accentSoft: '#ebf1fe',
  error: '#c81e1e',
  warn: '#b45309',
  led: '#2563eb',
  ledOff: 'transparent',
  lcd: '#ffffff',
  lcdInk: '#18181b',
  lcdInk2: '#63636e',
  lcdGhost: 'transparent',
  bezel: 'transparent',
  tape: '#ffffff',
  tapeBar: '#ffffff',
  tapeActive: '#f2f3f6',
  tapeHole: 'transparent',
  tapeEdge: 'transparent',
  // A light 1 pt lip, about 14% black over the bed: the fills carry the hierarchy, the lip only sets a key down.
  capEdge: '#c3c4c8',
  capLip: 'transparent',
  capShine: 'transparent',
  keyBed: '#e5e6eb',
  capRim: 0,
  capLipW: 1,
  activeBar: 3,
  caps: {
    num: { cap: '#ffffff', top: '#ffffff', ink: '#18181b' },
    fn: { cap: '#d5d7de', top: '#d5d7de', ink: '#18181b' },
    op: { cap: '#d5d7de', top: '#d5d7de', ink: '#1a44c2' },
    act: { cap: '#d5d7de', top: '#d5d7de', ink: '#4b4b54' },
    hero: { cap: '#2563eb', top: '#2563eb', ink: '#ffffff', edge: '#1d4fc4' },
    red: { cap: '#d5d7de', top: '#d5d7de', ink: '#a61b12' },
  },
  graphBg: '#ffffff',
  grid: '#f1f2f5',
  gridMajor: '#e2e4ea',
  axis: '#71717a',
  hatch: false,
  glow: false,
  curves: ['#2563eb', '#bf2346', '#08764a', '#7c3aed', '#006f83', '#935600', '#ad2d83', '#18181b'],
};

/** Neutral graphite: the same sheet with the lights off. */
const M_DARK: Palette = {
  ...M_LIGHT,
  shape: { ...M_LIGHT.shape, key: 10 },
  dark: true,
  bg: '#111113',
  plate: '#111113',
  well: '#1c1c21',
  surface: '#1c1c21',
  surfaceHigh: '#2c2c32',
  formBg: '#111113',
  formCard: '#1c1c21',
  ink: '#fafafa',
  ink2: '#c0c0c9',
  ink3: '#94949f',
  rule: 'rgba(255,255,255,0.12)',
  rule2: 'rgba(255,255,255,0.22)',
  accent: '#6ea8fe',
  accent2: '#6ea8fe',
  onAccent: '#091124',
  accentSoft: '#1d2a42',
  error: '#ff7a70',
  warn: '#fbbf24',
  led: '#6ea8fe',
  lcd: '#111113',
  lcdInk: '#fafafa',
  lcdInk2: '#94949f',
  tape: '#111113',
  tapeBar: '#111113',
  tapeActive: '#1c1c21',
  // No outline round the keys: caps a step lighter than their tray, a 1 px darker lip under each, and digits told
  // from the other keys by their larger legend more than by their fill.
  capEdge: '#0b0b0d',
  keyBed: '#18181c',
  capRim: 0,
  capLipW: 1,
  caps: {
    num: { cap: '#44444b', top: '#44444b', ink: '#fafafa' },
    fn: { cap: '#2c2c32', top: '#2c2c32', ink: '#fafafa' },
    op: { cap: '#2c2c32', top: '#2c2c32', ink: '#8fbcff' },
    act: { cap: '#2c2c32', top: '#2c2c32', ink: '#c0c0c9' },
    hero: { cap: '#2563eb', top: '#2563eb', ink: '#ffffff', edge: '#1d4fc4' },
    red: { cap: '#2c2c32', top: '#2c2c32', ink: '#ff8f87' },
  },
  graphBg: '#141418',
  grid: '#1c1c22',
  gridMajor: '#2a2a32',
  axis: '#8a8a96',
  curves: ['#6ea8fe', '#fb7185', '#34d399', '#a78bfa', '#22d3ee', '#fbbf24', '#f3a4d7', '#fafafa'],
};

/** Dark on true black: only the page and bed go black; the keys keep dark fills, and enter stays filled. */
const M_OLED: Palette = {
  ...M_DARK,
  bg: '#000000',
  plate: '#000000',
  well: '#000000',
  surface: '#000000',
  surfaceHigh: '#141416',
  formBg: '#000000',
  formCard: '#141416',
  ink3: '#9898a3',
  rule: 'rgba(255,255,255,0.16)',
  rule2: 'rgba(255,255,255,0.22)',
  accent: '#7cb0ff',
  accent2: '#7cb0ff',
  led: '#7cb0ff',
  accentSoft: '#17243b',
  lcd: '#000000',
  lcdInk2: '#9898a3',
  tape: '#000000',
  tapeBar: '#000000',
  tapeActive: '#141416',
  keyBed: '#000000',
  capLipW: 0,
  caps: {
    // No outlines here either: dark fills on the black, the digits a step lighter so they stay first.
    num: { cap: '#2e2e34', top: '#2e2e34', ink: '#fafafa' },
    fn: { cap: '#1c1c20', top: '#1c1c20', ink: '#fafafa' },
    op: { cap: '#1c1c20', top: '#1c1c20', ink: '#9dc4ff' },
    act: { cap: '#1c1c20', top: '#1c1c20', ink: '#b4b4bc' },
    hero: { cap: '#2563eb', top: '#2563eb', ink: '#ffffff', edge: '#1d4fc4' },
    red: { cap: '#1c1c20', top: '#1c1c20', ink: '#ff8178' },
  },
  graphBg: '#000000',
  grid: '#141418',
  gridMajor: '#24242b',
  axis: '#92929e',
};

const M_CONTRAST = contrastOf(M_OLED, false, HC_ACCENT.dark);
const M_CONTRAST_LIGHT = contrastOf(M_LIGHT, true, HC_ACCENT.light);

const MODERN: Record<WebTheme, Palette> = { paper: M_LIGHT, ink: M_DARK, oled: M_OLED, contrast: M_CONTRAST, contrastLight: M_CONTRAST_LIGHT };

export function swatchBase(p: Palette): SwatchBase {
  return { look: p.look, dark: p.dark, hc: !!p.hc, page: p.bg, active: p.tapeActive, accent: p.accent, opCap: p.caps.op.cap, opInk: p.caps.op.ink, hero: p.caps.hero };
}

function colorize(p: Palette, color: Exclude<ColorPref, 'default'>): Palette {
  const s = swatchOver(swatchBase(p), color);
  return {
    ...p,
    accent: s.accent,
    accent2: s.accent2,
    led: s.led,
    ...(s.onAccent ? { onAccent: s.onAccent } : {}),
    ...(s.accentSoft ? { accentSoft: s.accentSoft } : {}),
    caret: p.hc ? p.caret : undefined,
    caps: { ...p.caps, op: { ...p.caps.op, ink: s.opInk }, hero: s.hero },
  };
}

const built = new Map<string, Palette>();

/** Kept once built, so a palette stays the same object between renders. */
export function paletteFor(_look: LookPref | undefined, theme: WebTheme, color: ColorPref = 'default'): Palette {
  const key = `${theme}/${color}`;
  let out = built.get(key);
  if (!out) {
    const p = MODERN[theme];
    out = color === 'default' ? p : colorize(p, color);
    built.set(key, out);
  }
  return out;
}

export function paletteCurve(palette: Pick<Palette, 'curves'>, index: number): string {
  const { curves } = palette;
  return curves[((index % curves.length) + curves.length) % curves.length];
}

/** Which of a theme's curve colors each tab wears. Math blue, Stats green, Chance violet, Matrix amber, HVAC teal. */
const TAB_CURVES = [0, 2, 3, 5, 4];
const tabHuesOf = (curves: readonly string[]) => TAB_CURVES.map((i) => curves[i]);
const TAB_LIGHT = tabHuesOf(M_LIGHT.curves);
const TAB_DARK = tabHuesOf(M_DARK.curves);

export function tabHues(curves: readonly (string | null | undefined)[], dark: boolean): string[] {
  const picked = TAB_CURVES.map((i) => curves[i]);
  const distinct = picked.every((c) => !!c) && new Set(picked.map((c) => c!.toLowerCase())).size === TAB_CURVES.length;
  return distinct ? (picked as string[]) : dark ? TAB_DARK : TAB_LIGHT;
}

/** One tab's accent color, pushed until it clears 3:1 over a function key cap so it reads on every theme. */
export function tabColorFor(p: Pick<Palette, 'curves' | 'dark' | 'caps'>, index: number): string {
  return atLeast(tabHues(p.curves, p.dark)[index], p.caps.fn.cap, 3);
}

/** Analogous companion hex in the same family (+18 deg toward indigo/deeper cool tone so blue stays sapphire, never cyan-green). */
export function analogousTint(hex: string, dark: boolean): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const l = (max + min) / 2;
  if (d < 0.04) return hex;
  const s = d / (1 - Math.abs(2 * l - 1));
  const rawH = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  const h = (((rawH * 60 + 360) % 360) + 18) % 360;
  const nl = Math.max(0.28, Math.min(0.72, l + (dark ? 0.04 : -0.05)));
  const ns = Math.min(0.95, s);
  const c = (1 - Math.abs(2 * nl - 1)) * ns;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m0 = nl - c / 2;
  const [rr, gg, bb] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round((v + m0) * 255)));
  return `#${((ch(rr) << 16) | (ch(gg) << 8) | ch(bb)).toString(16).padStart(6, '0')}`;
}
