import { describe, expect, it } from 'vitest';
import { contrast, type WebTheme } from '../src/ui/appearance';
import { plotBadgeArea, plotBadgeSpot } from '../src/ui/graphlabels';
import { paletteCurve, paletteFor } from '../src/ui/palettes';
import { goodPlotView, NO_COVER, plotCenter, zoomPlotAt } from '../src/ui/plotmodel';
import { popoverBounds } from '../src/ui/viewportbox';

const view = { xmin: -12, xmax: 18, ymin: -4, ymax: 23 };
const at = (v: typeof view, x: number, y: number, w: number, h: number) =>
  [v.xmin + (v.xmax - v.xmin) * x / w, v.ymax - (v.ymax - v.ymin) * y / h];

describe('plot focal point', () => {
  it.each([[320, 568], [390, 844], [844, 390], [1440, 900]])('preserves the point as the focal pixel moves at %i × %i', (w, h) => {
    const x = w * 0.23, y = h * 0.73;
    const toX = w * 0.69, toY = h * 0.39;
    for (const factor of [0.25, 1, 2]) {
      const next = zoomPlotAt(view, factor, w, h, x, y, toX, toY);
      const [gx, gy] = at(next, toX, toY, w, h);
      const [ax, ay] = at(view, x, y, w, h);
      expect(gx).toBeCloseTo(ax, 11);
      expect(gy).toBeCloseTo(ay, 11);
      expect(next.xmax - next.xmin).toBeCloseTo((view.xmax - view.xmin) * factor, 11);
      expect(next.ymax - next.ymin).toBeCloseTo((view.ymax - view.ymin) * factor, 11);
    }
  });

  it('uses the center of the uncovered plot for zoom controls', () => {
    expect(plotCenter(760, 400, { left: 400, top: 40, bottom: 80 })).toEqual([580, 180]);
  });

  it('rejects zero size, inverted zoom, overflow and a loss of usable precision', () => {
    const large = { xmin: 1e250, xmax: 1.1e250, ymin: -3e250, ymax: 2e250 };
    const tiny = { xmin: 1e-290, xmax: 3e-290, ymin: -4e-290, ymax: -2e-290 };
    expect(zoomPlotAt(view, 0.5, 0, 100, 0, 55)).toBe(view);
    expect(zoomPlotAt(view, -1, 100, 100, 50, 50)).toBe(view);
    expect(zoomPlotAt(large, 1e70, 100, 100, 0, 100)).toBe(large);
    expect(zoomPlotAt(tiny, 1e-15, 100, 100, 0, 100)).toBe(tiny);
    expect(goodPlotView(zoomPlotAt(tiny, 0.01, 100, 100, 0, 100))).toBe(true);
    expect(zoomPlotAt(view, 1, 100, 100, 17, 83)).toBe(view);
  });
});

describe('trace badges and safe bounds', () => {
  it.each([[320, 568], [390, 844], [844, 390], [1440, 900]])('clamps all edges at %i × %i', (w, h) => {
    const area = plotBadgeArea(w, h, { top: 47, bottom: 16 })!;
    for (const [x, y] of [[0, 0], [w, 0], [0, h], [w, h]]) {
      const box = plotBadgeSpot(area, x, y, 210, 24, [])!;
      expect(box.left).toBeGreaterThanOrEqual(area.left);
      expect(box.top).toBeGreaterThanOrEqual(area.top);
      expect(box.right).toBeLessThanOrEqual(area.right);
      expect(box.bottom).toBeLessThanOrEqual(area.bottom);
    }
  });

  it('tries an alternate side when a marker or a pinned badge is in the way', () => {
    const area = plotBadgeArea(320, 200, NO_COVER)!;
    const marker = [165, 80] as const;
    const first = plotBadgeSpot(area, 150, 106, 100, 22, [marker])!;
    expect(Math.hypot(Math.max(first.left - marker[0], marker[0] - first.right, 0), Math.max(first.top - marker[1], marker[1] - first.bottom, 0))).toBeGreaterThanOrEqual(8);
    const second = plotBadgeSpot(area, 150, 106, 100, 22, [marker], [first])!;
    expect(second.left >= first.right + 4 || second.right <= first.left - 4 || second.top >= first.bottom + 4 || second.bottom <= first.top - 4).toBe(true);
    expect(plotBadgeArea(320, 25, { top: 20, bottom: 10 })).toBeNull();
  });

  it('intersects the composer, safe area, and raised keyboard without negative space', () => {
    const anchor = { left: 44, right: 314, top: 228, bottom: 280 };
    const visible = { left: 50, right: 310, top: 54, bottom: 190 };
    expect(popoverBounds(anchor, visible, 6)).toEqual({ left: 50, right: 310, top: 54, bottom: 190 });
    expect(popoverBounds({ ...anchor, top: 160 }, visible, 6).bottom).toBe(154);
    const blocked = popoverBounds({ ...anchor, top: 28 }, visible, 6);
    expect(blocked.bottom).toBe(blocked.top);
  });
});

describe('shared graph pens', () => {
  it.each<WebTheme>(['paper', 'ink', 'oled', 'contrast', 'contrastLight'])('keeps eight distinct pens with strong contrast in %s', (theme) => {
    const p = paletteFor(undefined, theme);
    const colors = Array.from({ length: 8 }, (_, i) => paletteCurve(p, i));
    const channels = colors.map((hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)));
    for (const [i, a] of channels.entries()) {
      for (const b of channels.slice(i + 1)) {
        expect(Math.hypot(...a.map((v, channel) => v - b[channel]))).toBeGreaterThanOrEqual(50);
      }
    }
    expect(Math.min(...colors.map((c) => contrast(c, p.graphBg)))).toBeGreaterThanOrEqual(p.hc ? 7 : 4.5);
    expect(contrast(p.axis, p.graphBg)).toBeGreaterThanOrEqual(p.hc ? 7 : 4.5);
  });
});
