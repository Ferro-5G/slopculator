// A label in a capsule is padded for what the eye sees, not for the box. A round end cuts the corners off the space
// beside the label: averaged over the capsule's height, a corner of radius r takes r·(1 − π/4)·r / (h/2) out of it
// (about 0.21 r for a full capsule). Adding that back makes 10 px of padding look like 10 px. The web writes the
// same correction in its stylesheets with --round-end (base.css).

/** The share of a full capsule's height to add to each side's padding: (4 − π) / 8, about 0.107. */
export const ROUND_END = (4 - Math.PI) / 8;

/** Extra padding for each rounded side of a box `height` tall with corners of `radius` (a full capsule by default). */
export function roundEndPadding(height: number, radius = height / 2): number {
  const half = height / 2;
  if (!(half > 0)) return 0;
  const r = Math.min(Math.max(radius, 0), half);
  return (r * r * (1 - Math.PI / 4)) / half;
}

/** A capsule's padding on each rounded side: the padding it should look like it has, plus the correction. */
export const capsulePadding = (height: number, padding: number, radius = height / 2): number =>
  padding + roundEndPadding(height, radius);
