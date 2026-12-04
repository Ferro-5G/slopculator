// Colors the web draws with and the phones don't stay in the stylesheets; a variable named here comes only from here.
import { type ColorPref, swatchOver, type HeroCap, type LookPref, type SwatchBase, type WebTheme } from './appearance.ts';
import { GLASS_RADIUS, glassCard, isBlackSurface, ISLAND_RADIUS } from './glass.ts';
import { type Palette, paletteFor, swatchBase } from './palettes.ts';

const THEMES: WebTheme[] = ['paper', 'ink', 'oled', 'contrast', 'contrastLight'];

const heroFill = (h: HeroCap): string => (h.top === h.cap ? h.cap : `linear-gradient(180deg, ${h.top}, ${h.cap})`);

function modernVars(p: Palette): Record<string, string> {
  return {
    ...sharedVars(p),
    '--bg': p.bg,
    '--accent-soft': p.accentSoft,
    '--active-fill': p.tapeActive,
    '--surface-high': p.surfaceHigh,
    '--key': p.caps.num.cap,
    '--key-ink': p.caps.num.ink,
    '--key-fn': p.caps.fn.cap,
    '--key-fn-ink': p.caps.fn.ink,
    '--key-act': p.caps.act.cap,
    '--key-act-ink': p.caps.act.ink,
    '--key-op': p.caps.op.cap,
    '--key-op-ink': p.caps.op.ink,
    '--key-ac-ink': p.caps.red.ink,
    '--key-bed': p.keyBed,
    '--hero-fill': heroFill(p.caps.hero),
    '--hero-glow': p.caps.hero.cap,
    ...glassVars(p),
  };
}

/** Modern's glass (src/ui/glass.ts) and unified per-theme surface ladder consumed by CSS and WebGL2 Liquid Glass. */
function glassVars(p: Palette): Record<string, string> {
  const card = glassCard(p);
  return {
    '--glass-fill': card.fill,
    '--glass-edge': card.edge,
    '--glass-shadow': card.shadow,
    '--glass-radius': `${GLASS_RADIUS}px`,
    '--island-radius': `${ISLAND_RADIUS}px`,
    ...surfaceVars(p),
  };
}

/** Single authoritative surface ladder per theme so ground, cards, composer, menus, and glass pills never drift. */
function surfaceVars(p: Palette): Record<string, string> {
  if (p.hc) {
    return {
      '--surface-ground': p.bg,
      '--surface-dot': 'transparent',
      '--surface-rail': p.bg,
      '--surface-card': p.surface,
      '--surface-card-hover': p.surface,
      '--surface-composer': p.surface,
      '--surface-menu': p.surface,
      '--surface-glass': p.surface,
      '--surface-glass-tint': p.bg,
      '--surface-glass-search': p.bg,
      '--surface-edge': p.rule2,
      '--surface-edge-2': p.rule2,
      '--surface-sep': p.rule,
    };
  }
  if (!p.dark) {
    return {
      '--surface-ground': '#f3f5f9',
      '--surface-dot': 'rgba(15, 23, 42, 0.11)',
      '--surface-rail': 'rgba(255, 255, 255, 0.76)',
      '--surface-card': 'rgba(255, 255, 255, 0.84)',
      '--surface-card-hover': 'rgba(255, 255, 255, 0.94)',
      '--surface-composer': 'rgba(255, 255, 255, 0.9)',
      '--surface-menu': 'rgba(255, 255, 255, 0.94)',
      '--surface-glass': 'rgba(255, 255, 255, 0.68)',
      '--surface-glass-tint': '#ffffff',
      '--surface-glass-search': '#ffffff',
      '--surface-edge': 'rgba(15, 23, 42, 0.09)',
      '--surface-edge-2': 'rgba(15, 23, 42, 0.16)',
      '--surface-sep': 'rgba(15, 23, 42, 0.09)',
    };
  }
  if (isBlackSurface(p)) {
    return {
      '--surface-ground': '#000000',
      '--surface-dot': 'rgba(255, 255, 255, 0.14)',
      '--surface-rail': 'rgba(14, 14, 16, 0.58)',
      '--surface-card': 'rgba(8, 8, 10, 0.28)',
      '--surface-card-hover': 'rgba(18, 18, 20, 0.36)',
      '--surface-composer': 'rgba(8, 8, 10, 0.16)',
      '--surface-menu': 'rgba(14, 14, 16, 0.86)',
      '--surface-glass': 'rgba(14, 14, 16, 0.22)',
      '--surface-glass-tint': '#8e8e92',
      '--surface-glass-search': '#141416',
      '--surface-edge': 'rgba(255, 255, 255, 0.13)',
      '--surface-edge-2': 'rgba(255, 255, 255, 0.21)',
      '--surface-sep': 'rgba(255, 255, 255, 0.12)',
    };
  }
  return {
    '--surface-ground': '#06070c',
    '--surface-dot': 'rgba(196, 210, 240, 0.15)',
    '--surface-rail': 'rgba(16, 20, 30, 0.56)',
    '--surface-card': 'rgba(10, 12, 18, 0.28)',
    '--surface-card-hover': 'rgba(20, 24, 34, 0.36)',
    '--surface-composer': 'rgba(10, 12, 18, 0.18)',
    '--surface-menu': 'rgba(16, 20, 30, 0.86)',
    '--surface-glass': 'rgba(16, 20, 30, 0.22)',
    '--surface-glass-tint': '#848ea6',
    '--surface-glass-search': '#161a26',
    '--surface-edge': 'rgba(255, 255, 255, 0.14)',
    '--surface-edge-2': 'rgba(255, 255, 255, 0.21)',
    '--surface-sep': 'rgba(255, 255, 255, 0.12)',
  };
}

function sharedVars(p: Palette): Record<string, string> {
  return {
    '--ink': p.ink,
    '--ink-2': p.ink2,
    '--ink-3': p.ink3,
    '--rule': p.rule,
    '--rule-2': p.rule2,
    '--accent': p.accent,
    // The canvas's accent (focus, Enter, the composer's light, slider fills) and the ink on it, as the phones' accent2.
    '--accent-2': p.accent2,
    '--on-accent': p.onAccent,
    '--err': p.error,
    '--warn': p.warn,
    '--well': p.well,
    '--panel': p.surface,
    '--hero-ink': p.caps.hero.ink,
    '--graph-bg': p.graphBg,
    '--graph-grid': p.grid,
    '--graph-grid-major': p.gridMajor,
    '--graph-axis': p.axis,
    ...Object.fromEntries(p.curves.map((c, i) => [`--curve-${i + 1}`, c])),
  };
}

/** Where the web's colors differ from the phones' today, value by value. Delete an entry and the web takes the phones' color. */
const WEB_DIFFERS: Record<string, Record<string, string>> = {
  'modern/paper': { '--graph-grid-major': '#c4c4ca' },
  'modern/contrast': { '--warn': '#ffd400', '--curve-1': '#ffd400', '--curve-2': '#00e1ff', '--curve-3': '#7dff4f', '--curve-4': '#ff6bd6', '--curve-5': '#ff9f1c', '--curve-6': '#b39dff', '--curve-7': '#ff5c5c', '--curve-8': '#ffffff' },
};

function vars(look: LookPref, theme: WebTheme): Record<string, string> {
  const p = paletteFor(look, theme);
  return { ...modernVars(p), ...WEB_DIFFERS[`${look}/${theme}`] };
}

function block(selector: string, look: LookPref, theme: WebTheme): string {
  return `${selector} {\n${Object.entries(vars(look, theme)).map(([k, v]) => `  ${k}: ${v};`).join('\n')}\n}\n`;
}

/** The stylesheet variables, as rules `modern.css` opens with (`@palette;`, filled in by vite.config.ts). */
export function paletteCss(look: LookPref = 'modern'): string {
  return [
    block(":root,\n[data-theme='paper']", look, 'paper'),
    ...THEMES.slice(1).map((t) => block(`[data-theme='${t}']`, look, t)),
  ].join('\n');
}

export const SWATCH_BASE = Object.fromEntries(THEMES.map((t) => [`modern/${t}`, swatchBase(paletteFor('modern', t))])) as Record<`${LookPref}/${WebTheme}`, SwatchBase>;

/** Empty for the theme's own colors. */
export function colorTokens(look: LookPref, theme: WebTheme, color: ColorPref): Record<string, string> {
  if (color === 'default') return {};
  const s = swatchOver(SWATCH_BASE[`${look}/${theme}`], color);
  const out: Record<string, string> = { '--accent': s.accent, '--led': s.led, '--caret': s.caret, '--hero-ink': s.hero.ink, '--key-op-ink': s.opInk, '--hero-fill': heroFill(s.hero) };
  out['--accent-2'] = s.accent2;
  if (s.onAccent) out['--on-accent'] = s.onAccent;
  if (s.accentSoft) out['--accent-soft'] = s.accentSoft;
  if (s.hero.edge) out['--hero-edge'] = s.hero.edge;
  return out;
}
