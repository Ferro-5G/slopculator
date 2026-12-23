// How the app's glass is lit, frosted and bent. @moerat/liquid-glass has one fixed look (a bevel along every top and
// bottom, a dark hairline round the outside) and no option that reaches it, so the build hands the renderer these
// numbers instead: appGlass in vite.config.ts.
//
// The look, in four rules:
//   1. No outline at rest. A pane is told from the page by its light and its shadow.
//   2. The light comes from the top left, so an edge catches it at the corner that faces it and loses it along the sides.
//   3. A panel dissolves what is behind it into soft colour, since it carries math. Only its rim stays sharp, and bends.
//   4. A small control is clear, and bends more.
import type { Material } from '@moerat/liquid-glass';

/** What the renderer knows about a pane when it asks for its material. */
export interface Pane {
  readonly kind: 'regular' | 'clear';
  readonly appearance: 'light' | 'dark';
  readonly width: number;
  readonly height: number;
  /** Menus, dialogs, toasts and sheets. */
  readonly floating?: boolean;
  /** 0 to 1 while a button opens into its menu. */
  readonly shadowLift?: number;
}

/** Radians on screen, y down: up and to the left. */
export const LIGHT_FROM = -2.09;

const shadow = (y: number, blur: number, alpha: number) => ({ x: 0, y, blur, spread: 0, color: [0, 0, 0, alpha] as const });

/** 0 for a control, 1 for a card or a panel. A pane between the two gets a share of each, so none jumps as it grows. */
export const panelShare = (width: number, height: number): number => {
  const t = Math.min(1, Math.max(0, (Math.min(width, height) - 44) / 28));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

const WHITE = [1, 1, 1, 0.96] as const;
/**
 * The chosen side of a switch: white in Light, the same as its CSS look, or it would turn grey as the glass arrives. In
 * Dark the library's own light pill stands.
 */
export const chosenPill = () => (document.documentElement.classList.contains('dark') ? null : WHITE);

export function paneMaterial(base: Material, { kind, appearance, width, height, floating = false, shadowLift = 0 }: Pane): Material {
  const dark = appearance === 'dark';
  const panel = floating ? 1 : panelShare(width, height);
  const raised = floating ? 1 : Math.min(1, Math.max(0, shadowLift));
  const lit = {
    lightAngle: LIGHT_FROM,
    shine: dark ? mix(0.2, 0.15, panel) : mix(0.5, 0.6, panel),
    sheen: 0,
    hairline: dark ? 0 : 0.05,
    hairlineCap: 1,
    shadow: dark
      ? shadow(mix(mix(4, 10, panel), 24, raised), mix(mix(14, 32, panel), 64, raised), mix(mix(0.22, 0.34, panel), 0.5, raised))
      : shadow(mix(mix(2, 8, panel), 20, raised), mix(mix(10, 28, panel), 56, raised), mix(mix(0.07, 0.09, panel), 0.16, raised)),
  };
  if (kind === 'clear') {
    return { ...base, ...lit, frost: 3, sharp: 0, rimSharp: 0.5, bezel: 13, pull: 0.4, falloff: 2.2, dispersion: 0,
      lift: dark ? 0.06 : 0.42, gain: dark ? 0.94 : 0.6, curve: dark ? 0.2 : 0.02, saturation: 1.4 };
  }
  return { ...base, ...lit, frost: mix(12, floating ? 30 : 24, panel), sharp: 0, rimSharp: mix(0.4, 0.3, panel), bezel: mix(12, 14, panel),
    pull: mix(0.4, 0.3, panel), falloff: 2.2, dispersion: 0,
    lift: dark ? (floating ? 0.075 : 0.06) : (floating ? 0.66 : 0.56), gain: dark ? 0.95 : (floating ? 0.36 : 0.46), curve: dark ? 0.3 : 0.02,
    // A panel lies over the accent's own buttons, which would glow through it.
    saturation: dark ? (floating ? 1.2 : 1.7) : 1.1 };
}
