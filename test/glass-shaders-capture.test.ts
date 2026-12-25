import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyGlassEdits, extractLiquidGlassCss, GLASS_EDITS } from '../vite.config';

const DIST_DIR = resolve('node_modules/@moerat/liquid-glass/dist');
const CHUNKS_DIR = resolve(DIST_DIR, 'chunks');

function readPart(part: string): string {
  if (part === 'react') return readFileSync(resolve(DIST_DIR, 'react.js'), 'utf8');
  const file = readdirSync(CHUNKS_DIR).find((name) => name.startsWith(`${part}-`) && name.endsWith('.js'));
  if (!file) throw new Error(`Missing @moerat/liquid-glass chunk for "${part}"`);
  return readFileSync(resolve(CHUNKS_DIR, file), 'utf8');
}

function extractWorkerSource(clientCode: string): string {
  const m = /var t = ("(?:[^"\\]|\\.)*")/.exec(clientCode);
  if (!m) throw new Error('Could not locate embedded worker string in client chunk');
  return JSON.parse(m[1]) as string;
}

describe('@moerat/liquid-glass build patches', () => {
  it('extracts static liquid-glass CSS with all template constants resolved', () => {
    const css = extractLiquidGlassCss();
    expect(css.length).toBeGreaterThan(20_000);
    expect(css).toContain('[data-lg-canvas]');
    expect(css).toContain('[data-lg-surface]');
    expect(css).toContain('@layer liquid-glass');
    expect(css).toContain('.lg-boost');
    expect(css).not.toMatch(/\$\{[^}]+\}/);
  });

  it('matches every GLASS_EDITS rule against the installed @moerat/liquid-glass package', () => {
    const parts = [...new Set(GLASS_EDITS.map(([part]) => part))];
    const allMatched = new Set<RegExp>();
    for (const part of parts) {
      const { matched } = applyGlassEdits(part, readPart(part));
      for (const re of matched) allMatched.add(re);
    }
    const missed = GLASS_EDITS.filter(([, re]) => !allMatched.has(re)).map(([part, re]) => `${part}: ${re}`);
    expect(missed).toEqual([]);
    expect(allMatched.size).toBe(GLASS_EDITS.length);
  });

  it('produces syntactically valid worker JS with balanced GLSL preprocessor directives', () => {
    const { code: patchedClient } = applyGlassEdits('client', readPart('client'));
    const worker = extractWorkerSource(patchedClient);

    // Classic worker script must parse cleanly with no syntax errors.
    expect(() => new Function(worker)).not.toThrow();

    // Both occurrences of the glass fragment shader must use the branchless SDF and split defines.
    expect(worker).not.toContain('bool squircle=abs(s-SQUIRCLE)');
    expect(worker).not.toContain('bool even=radii.x>=1e-3');
    expect(worker.match(/vec2 transition\(float s,float psi\)\{float on=step/g)?.length).toBe(2);
    expect(worker.match(/vec4 composeThumb\(vec2 p\)/g)?.length).toBe(2);
    expect(worker.match(/#elif defined\(GLASS_THUMB\)/g)?.length).toBe(2);
    expect(worker.match(/#if defined\(GLASS_EXTENDED\)\|\|defined\(GLASS_PILLS\)/g)?.length).toBe(4);

    // Extract the fragment shader template literal and verify balanced #if/#endif blocks.
    const shStart = worker.indexOf('#version 300 es\nprecision highp float;');
    const shEnd = worker.indexOf('`;const ue=', shStart);
    expect(shStart).toBeGreaterThan(0);
    expect(shEnd).toBeGreaterThan(shStart);
    const shader = worker.slice(shStart, shEnd);
    const lines = shader.split('\n');
    let depth = 0;
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.startsWith('#if')) depth += 1;
      else if (trimmed.startsWith('#endif')) depth -= 1;
      expect(depth).toBeGreaterThanOrEqual(0);
    }
    expect(depth).toBe(0);
  });

  it('routes body, pill, thumb, and extended shape sets to the specialized shader variants', () => {
    const { code: patchedClient } = applyGlassEdits('client', readPart('client'));
    const worker = extractWorkerSource(patchedClient);
    const m = /function _lgKind\(e\)\{[\s\S]*?return 3\}/.exec(worker);
    expect(m).not.toBeNull();
    const hk = new Function('e', `return (${m![0]})(e);`) as (e: {
      bodyEnd: number;
      lensEnd: number;
      shapes: { role: string }[];
    }) => number;

    // 0: body only (cards, buttons, menus)
    expect(hk({ bodyEnd: 1, lensEnd: 1, shapes: [{ role: 'body' }] })).toBe(0);
    // 1: body + pills (resting segmented switches, hover highlights)
    expect(hk({ bodyEnd: 1, lensEnd: 1, shapes: [{ role: 'body' }, { role: 'pill' }] })).toBe(1);
    // 2: lone slider or switch thumb with no body
    expect(hk({ bodyEnd: 0, lensEnd: 1, shapes: [{ role: 'slider' }] })).toBe(2);
    expect(hk({ bodyEnd: 0, lensEnd: 1, shapes: [{ role: 'thumb' }] })).toBe(2);
    // 3: full extended (segmented lens over body, or multi-shape lens)
    expect(hk({ bodyEnd: 1, lensEnd: 2, shapes: [{ role: 'body' }, { role: 'lens' }, { role: 'pill' }] })).toBe(3);
    expect(hk({ bodyEnd: 1, lensEnd: 2, shapes: [{ role: 'body' }, { role: 'slider' }] })).toBe(3);
    expect(hk({ bodyEnd: 0, lensEnd: 2, shapes: [{ role: 'slider' }, { role: 'slider' }] })).toBe(3);
  });

  it('verifies branchless SDF matches original SDF across circular, squircle, and asymmetric corners', () => {
    const SQUIRCLE = 0.8125;
    const HALF_PI = 1.5707963;
    const SQUIRCLE_PA = 0.932660263;
    const SQUIRCLE_INV_SPAN = 0.757316094;
    const SQUIRCLE_ROOT = 1.28847051;
    const SQUIRCLE_M1 = 1.38235843;
    const SQUIRCLE_K1 = -0.0616609565;
    const SQUIRCLE_K2 = 0.5811269;
    const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
    const mix = (a: number, b: number, t: number) => a + (b - a) * t;
    const step = (edge: number, x: number) => (x < edge ? 0 : 1);

    function transitionOrig(s: number, psi: number): [number, number] {
      const squircle = Math.abs(s - SQUIRCLE) < 1e-6;
      const pa = squircle ? SQUIRCLE_PA : HALF_PI - 0.7853982 * s;
      if (s < 1e-3 || psi <= pa) return [1, 0];
      let invSpan: number, root: number, m1: number, k1: number, k2: number;
      if (squircle) {
        invSpan = SQUIRCLE_INV_SPAN;
        root = SQUIRCLE_ROOT;
        m1 = SQUIRCLE_M1;
        k1 = SQUIRCLE_K1;
        k2 = SQUIRCLE_K2;
      } else {
        const span = HALF_PI + Math.atan(s) - pa;
        invSpan = 1 / span;
        root = Math.sqrt(1 + s * s);
        m1 = s * root * span;
        const s2 = s * s;
        k1 = s2 * (-0.76417 + s * (0.00658 + s * (1.63745 - 0.77474 * s)));
        k2 = s2 * (0.29963 + s * (-0.15395 + s * (0.60184 + 0.57503 * s)));
      }
      const u = clamp((psi - pa) * invSpan, 0, 1);
      const u2 = u * u;
      const v = 1 - u;
      const rootMinus1 = root - 1;
      const hermite = 1 + u2 * ((3 - 2 * u) * rootMinus1 + (u - 1) * m1);
      const dHermite = u * (6 * v * rootMinus1 + (3 * u - 2) * m1);
      const bump = u2 * v * v;
      const dBump = 2 * u * v * v - 2 * u2 * v;
      return [hermite + k1 * bump + k2 * bump * u, (dHermite + k1 * dBump + k2 * (dBump * u + bump)) * invSpan];
    }

    function transitionBranchless(s: number, psi: number): [number, number] {
      const active = step(1e-3, s);
      const se = mix(SQUIRCLE, s, active);
      const pa = HALF_PI - 0.7853982 * se;
      const span = HALF_PI + Math.atan(se) - pa;
      const invSpan = 1 / span;
      const root = Math.sqrt(1 + se * se);
      const m1 = se * root * span;
      const s2 = se * se;
      const k1 = s2 * (-0.76417 + se * (0.00658 + se * (1.63745 - 0.77474 * se)));
      const k2 = s2 * (0.29963 + se * (-0.15395 + se * (0.60184 + 0.57503 * se)));
      const u = clamp((psi - pa) * invSpan, 0, 1) * active;
      const u2 = u * u;
      const v = 1 - u;
      const rootMinus1 = root - 1;
      const hermite = 1 + u2 * ((3 - 2 * u) * rootMinus1 + (u - 1) * m1);
      const dHermite = u * (6 * v * rootMinus1 + (3 * u - 2) * m1);
      const bump = u2 * v * v;
      const dBump = 2 * u * v * v - 2 * u2 * v;
      return [hermite + k1 * bump + k2 * bump * u, (dHermite + k1 * dBump + k2 * (dBump * u + bump)) * invSpan * active];
    }

    type Box = { cx: number; cy: number; hx: number; hy: number; radii: [number, number, number, number]; smoothing: number };
    const bezel = 14;

    function evalOrig(b: Box, px: number, py: number) {
      const rx = px - b.cx, ry = py - b.cy;
      const [r0, r1, r2, r3] = b.radii;
      const even = r0 >= 1e-3 && r0 === r1 && r0 === r2 && r0 === r3;
      let top: boolean, left: boolean, r: number, shareX: number, shareY: number;
      if (even) {
        top = ry < 0; left = rx < 0; r = r0; shareX = b.hx; shareY = b.hy;
      } else {
        const splitLeft = b.hy * (2 * r0 / Math.max(r0 + r3, 1e-3) - 1);
        const splitRight = b.hy * (2 * r1 / Math.max(r1 + r2, 1e-3) - 1);
        top = ry < (rx < 0 ? splitLeft : splitRight);
        const splitTop = b.hx * (2 * r0 / Math.max(r0 + r1, 1e-3) - 1);
        const splitBottom = b.hx * (2 * r3 / Math.max(r3 + r2, 1e-3) - 1);
        left = rx < (top ? splitTop : splitBottom);
        r = left ? (top ? r0 : r3) : (top ? r1 : r2);
        shareY = left ? (top ? splitLeft + b.hy : b.hy - splitLeft) : (top ? splitRight + b.hy : b.hy - splitRight);
        shareX = top ? (left ? splitTop + b.hx : b.hx - splitTop) : (left ? splitBottom + b.hx : b.hx - splitBottom);
      }
      const cr = Math.min(r, Math.min(shareX, shareY));
      const quad = even ? cr : Math.min(rx < 0 ? (ry < 0 ? r0 : r3) : (ry < 0 ? r1 : r2), Math.min(b.hx, b.hy));
      const most = SQUIRCLE * clamp(b.smoothing, 0, 1);
      const sTop = cr > 1e-3 ? clamp(shareX / cr - 1, 0, most) : 0;
      const sSide = cr > 1e-3 ? clamp(shareY / cr - 1, 0, most) : 0;
      const sx = left ? -1 : 1, sy = top ? -1 : 1;
      const qx = rx * sx - (b.hx - cr), qy = ry * sy - (b.hy - cr);
      const edge = Math.max(qx, qy) - cr;
      const span = Math.hypot(qx, qy);
      const inCurve = cr > 1e-3 && span > 1e-4 && qy >= -sSide * qx && qx >= -sTop * qy;
      if (inCurve) {
        const ux = qx / span, uy = qy / span;
        if (sTop < 1e-3 && sSide < 1e-3) {
          return { d: Math.max(span - cr, edge), nx: ux * sx, ny: uy * sy, quad };
        }
        const phi = Math.atan2(qy, qx);
        const useTop = phi > 0.7853982;
        const [shx, shy] = transitionOrig(useTop ? sTop : sSide, useTop ? phi : HALF_PI - phi);
        const cx = cr * shx, cy = (useTop ? shy : -shy) / shx;
        const inv = 1 / Math.sqrt(1 + cy * cy);
        return {
          d: Math.max((span - cx) * inv, edge),
          nx: (ux - cy * -uy) * inv * sx,
          ny: (uy - cy * ux) * inv * sy,
          quad,
        };
      }
      let nx: number, ny: number;
      if (Math.max(qx, qy) > 0) {
        nx = (qx > qy ? 1 : 0) * sx;
        ny = (qx > qy ? 0 : 1) * sy;
      } else {
        const m = Math.max(qx, qy);
        const denom = Math.max(bezel * 0.35, 1);
        const wx = Math.exp((qx - m) / denom) * sx;
        const wy = Math.exp((qy - m) / denom) * sy;
        const len = Math.hypot(wx, wy);
        nx = wx / len; ny = wy / len;
      }
      return { d: edge, nx, ny, quad };
    }

    function evalBranchless(b: Box, px: number, py: number) {
      const rx = px - b.cx, ry = py - b.cy;
      const [r0, r1, r2, r3] = b.radii;
      const splitLeft = b.hy * (2 * r0 / Math.max(r0 + r3, 1e-3) - 1);
      const splitRight = b.hy * (2 * r1 / Math.max(r1 + r2, 1e-3) - 1);
      const rxL = rx < 0 ? 1 : 0;
      const ryT = ry < 0 ? 1 : 0;
      const topF = ry < mix(splitRight, splitLeft, rxL) ? 1 : 0;
      const splitTop = b.hx * (2 * r0 / Math.max(r0 + r1, 1e-3) - 1);
      const splitBottom = b.hx * (2 * r3 / Math.max(r3 + r2, 1e-3) - 1);
      const leftF = rx < mix(splitBottom, splitTop, topF) ? 1 : 0;
      const r = mix(mix(r2, r1, topF), mix(r3, r0, topF), leftF);
      const shareY = mix(mix(b.hy - splitRight, splitRight + b.hy, topF), mix(b.hy - splitLeft, splitLeft + b.hy, topF), leftF);
      const shareX = mix(mix(b.hx - splitBottom, splitBottom + b.hx, leftF), mix(b.hx - splitTop, splitTop + b.hx, leftF), topF);
      const cr = Math.min(r, Math.min(shareX, shareY));
      const qr = mix(mix(r2, r1, ryT), mix(r3, r0, ryT), rxL);
      const quad = Math.min(qr, Math.min(b.hx, b.hy));
      const most = SQUIRCLE * clamp(b.smoothing, 0, 1);
      const hasR = cr > 1e-3 ? 1 : 0;
      const safeR = Math.max(cr, 1e-3);
      const sTop = hasR * clamp(shareX / safeR - 1, 0, most);
      const sSide = hasR * clamp(shareY / safeR - 1, 0, most);
      const sx = 1 - 2 * leftF, sy = 1 - 2 * topF;
      const qx = rx * sx - (b.hx - cr), qy = ry * sy - (b.hy - cr);
      const edge = Math.max(qx, qy) - cr;
      const span = Math.hypot(qx, qy);
      const inC = cr > 1e-3 && span > 1e-4 && qy >= -sSide * qx && qx >= -sTop * qy ? 1 : 0;
      const ux = qx / Math.max(span, 1e-4), uy = qy / Math.max(span, 1e-4);
      const aqx = mix(1, qx, inC), aqy = mix(0, qy, inC);
      const phi = Math.atan2(aqy, aqx);
      const useTop = phi > 0.7853982 ? 1 : 0;
      const [shx, shy] = transitionBranchless(mix(sSide, sTop, useTop), mix(HALF_PI - phi, phi, useTop));
      const cx = cr * shx, cy = mix(-shy, shy, useTop) / shx;
      const inv = 1 / Math.sqrt(1 + cy * cy);
      const curveNx = (ux - cy * -uy) * inv * sx;
      const curveNy = (uy - cy * ux) * inv * sy;
      const curveD = Math.max((span - cx) * inv, edge);
      const qMax = Math.max(qx, qy);
      const outNx = (qx > qy ? 1 : 0) * sx, outNy = (qx > qy ? 0 : 1) * sy;
      const denom = Math.max(bezel * 0.35, 1);
      const wx = Math.exp(Math.min(qx - qMax, 0) / denom) * sx;
      const wy = Math.exp(Math.min(qy - qMax, 0) / denom) * sy;
      const wlen = Math.hypot(wx, wy);
      const inNx = wx / wlen, inNy = wy / wlen;
      const flatNx = mix(inNx, outNx, qMax > 0 ? 1 : 0);
      const flatNy = mix(inNy, outNy, qMax > 0 ? 1 : 0);
      return {
        d: mix(edge, curveD, inC),
        nx: mix(flatNx, curveNx, inC),
        ny: mix(flatNy, curveNy, inC),
        quad,
      };
    }

    const boxes: Box[] = [
      { cx: 100, cy: 60, hx: 80, hy: 40, radii: [18, 18, 18, 18], smoothing: 1 }, // squircle card
      { cx: 100, cy: 60, hx: 80, hy: 20, radii: [20, 20, 20, 20], smoothing: 1 }, // capsule pill
      { cx: 100, cy: 60, hx: 80, hy: 40, radii: [18, 18, 18, 18], smoothing: 0 }, // circular
      { cx: 100, cy: 60, hx: 80, hy: 40, radii: [24, 8, 16, 0], smoothing: 0.7 }, // asymmetric radii
      { cx: 100, cy: 60, hx: 80, hy: 40, radii: [0, 0, 0, 0], smoothing: 1 }, // sharp rect
    ];

    let maxD = 0, maxN = 0, maxQ = 0;
    for (const box of boxes) {
      for (let gx = -10; gx <= 10; gx++) {
        for (let gy = -10; gy <= 10; gy++) {
          const px = box.cx + (gx / 8) * box.hx;
          const py = box.cy + (gy / 8) * box.hy;
          const a = evalOrig(box, px, py);
          const b = evalBranchless(box, px, py);
          expect(Number.isFinite(b.d) && Number.isFinite(b.nx) && Number.isFinite(b.ny)).toBe(true);
          maxD = Math.max(maxD, Math.abs(a.d - b.d));
          maxN = Math.max(maxN, Math.abs(a.nx - b.nx), Math.abs(a.ny - b.ny));
          maxQ = Math.max(maxQ, Math.abs(a.quad - b.quad));
        }
      }
    }
    expect(maxD).toBeLessThan(1e-5);
    expect(maxN).toBeLessThan(1e-5);
    expect(maxQ).toBe(0);
  });

  it('guards static style injection, canvas downscale, childList filter, and GlassGroup RO cache', () => {
    const { code: stylesCode } = applyGlassEdits('styles', readPart('styles'));
    expect(stylesCode).toContain('if (e.querySelector("style[data-lg-styles]")) return;');

    const { code: captureCode } = applyGlassEdits('capture', readPart('capture'));
    expect(captureCode).toContain('resizeQuality: e instanceof HTMLCanvasElement ? "low" : "high"');
    expect(captureCode).toContain('480 / Math.max(_w, _h)');
    expect(captureCode).toContain('if (X(a) && k(a, "shallow")) _hit = !0;');
    expect(captureCode).toContain('_lgFonts');

    const { code: sceneCode } = applyGlassEdits('scene', readPart('scene'));
    expect(sceneCode).toContain('x.hasAttribute("data-lg-surface") || x.tagName === "STYLE" || x.tagName === "LINK"');

    const { code: reactCode } = applyGlassEdits('react', readPart('react'));
    expect(reactCode).toContain('_lgGroupRoMap');
    expect(reactCode).toContain('if (e.measured) return e.size;');
    expect(reactCode).toContain('if (!ge.current) ge.current = t.width;');
  });
});
