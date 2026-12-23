// The phone app's glass: the corners of its cards and of the composer island, and a card's frosted fill, lit edge and
// lift, from the palette. The phone's web screen reads the same values into the web's
// glass (src/app/glass.css).
import type { Palette } from './palettes.ts';

/** A glass card's corner: blocks and the graph card. */
export const GLASS_RADIUS = 18;
/** The composer island's corner. */
export const ISLAND_RADIUS = 20;

/** The page is pure black (OLED). */
export const isBlackSurface = (p: Palette): boolean => p.dark && p.bg.toLowerCase() === '#000000';

/** Modern's glass card: its translucent fill, specular edge and lift. Retro and High contrast keep their own. */
export function glassCard(p: Palette): { fill: string; edge: string; shadow: string } {
  if (!p.dark) {
    return {
      fill: 'rgba(255, 255, 255, 0.78)',
      edge: 'rgba(255, 255, 255, 0.92)',
      shadow: 'inset 0 1px 0 rgba(255,255,255,0.95), 0 4px 14px rgba(32,48,96,0.07), 0 0 0 0.5px rgba(23,23,26,0.05)',
    };
  }
  return {
    fill: isBlackSurface(p) ? 'rgba(8, 8, 10, 0.28)' : 'rgba(10, 12, 18, 0.28)',
    edge: isBlackSurface(p) ? 'rgba(255, 255, 255, 0.13)' : 'rgba(255, 255, 255, 0.14)',
    shadow: 'inset 0 1px 0 rgba(255,255,255,0.20), inset 0 -0.5px 0 rgba(255,255,255,0.05), 0 8px 24px rgba(0,0,0,0.38)',
  };
}

/** How strong the two soft lights behind the glass are, 0 to 1: the one near the lines, then the far one. */
export function airStrength(p: Palette): [near: number, far: number] {
  if (p.hc) return [0, 0];
  if (!p.dark) return [0.11, 0.08];
  return isBlackSurface(p) ? [0.17, 0.1] : [0.22, 0.14];
}
