/**
 * Slopculator's mark, on a 16-unit square: a bell curve standing on its axis, with the left tail shaded. Every front
 * end draws the header mark from these paths, so the web's can't drift from the phone's. The app icon (assets/icon.svg)
 * is the same picture on a dark tile.
 */
export const MARK = {
  box: 16,
  /** The shaded tail, closed down to the axis. */
  tail: 'M2.1 11.5L2.1 11.42L2.59 11.34L3.08 11.2L3.58 10.96L4.07 10.58L4.56 10.03L5.05 9.29L5.54 8.39L6.03 7.38L6.16 7.11L6.16 11.5Z',
  curve: 'M2.1 11.42L2.59 11.34L3.08 11.2L3.58 10.96L4.07 10.58L4.56 10.03L5.05 9.29L5.54 8.39L6.03 7.38L6.53 6.37L7.02 5.5L7.51 4.91L8 4.7L8.49 4.91L8.98 5.5L9.47 6.37L9.97 7.38L10.46 8.39L10.95 9.29L11.44 10.03L11.93 10.58L12.43 10.96L12.92 11.2L13.41 11.34L13.9 11.42',
  axis: 'M2.1 11.5h11.8',
  curveWidth: 1.35,
  axisWidth: 1.05,
  /** The axis is the ink, a little quieter than the curve. */
  axisAlpha: 0.72,
  /** How strongly the accent fills the tail. */
  tailAlpha: { dark: 0.45, light: 0.34 },
} as const;
