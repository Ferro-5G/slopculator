import { describe, expect, it } from 'vitest';
import { cleanSettings, evaluateDocument, type GraphItem } from '../src/engine/document';
import { binomPeakAtMean, distFitKey, distNeedsFit, fitBounds, fitCurves, fittableCurves, homeView, offersFit, showsIn, squareView } from '../src/ui/plotmodel';

const curve: GraphItem = { type: 'fx', f: (x: number) => x };
const normal: GraphItem = { type: 'normal', mu: 0, sigma: 1 };
const points = (...pts: [number, number][]): GraphItem => ({ type: 'points', pts });
const fit = (items: GraphItem[], w = 300, h = 600) => fitBounds(items, w, h, binomPeakAtMean);

describe('fitBounds', () => {
  it('has nothing to fit in a curve with no size of its own', () => {
    expect(fit([])).toBeNull();
    expect(fit([curve])).toBeNull();
  });

  it('frames distributions alone from a little below the axis, on their own scale', () => {
    const { view, square } = fit([normal])!;
    expect(square).toBe(false);
    expect(view.xmin).toBe(-4);
    expect(view.xmax).toBe(4);
    expect(view.ymax / view.ymin).toBeCloseTo(-1.18 / 0.12, 8);
  });

  it('pads anything else by 15% and squares it, with a point counting as 2 wide', () => {
    const { view, square } = fit([points([1, 1])], 100, 100)!;
    expect(square).toBe(true);
    expect(view).toEqual({ xmin: 0.7, xmax: 1.3, ymin: 0.7, ymax: 1.3 });
  });

  it('squares a tall window around the items', () => {
    const { view } = fit([points([-1, -1], [1, 1])], 300, 600)!;
    expect((view.xmax - view.xmin) / 300).toBeCloseTo((view.ymax - view.ymin) / 600, 12);
    expect((view.xmin + view.xmax) / 2).toBeCloseTo(0, 12);
    expect((view.ymin + view.ymax) / 2).toBeCloseTo(0, 12);
  });

  it('frames a curve beside a distribution as a plot, not as the distribution alone', () => {
    const alone = fit([normal])!, both = fit([normal, curve])!;
    expect(both.square).toBe(true);
    expect(both.view.xmax - both.view.xmin).toBeGreaterThan(alone.view.xmax - alone.view.xmin);
  });

  it('leaves the padding unsquared in a window with no size yet', () => {
    expect(fit([points([1, 1])], 0, 0)!.view).toEqual({ xmin: 0.7, xmax: 1.3, ymin: 0.7, ymax: 1.3 });
  });

  it('goes home when the points are too far apart to subtract', () => {
    const huge = points([-1e308, 0], [1e308, 0]);
    expect(fit([huge])).toEqual({ view: homeView(300, 600), square: true });
    expect(fit([huge], 0, 0)).toEqual({ view: homeView(0, 0), square: true });
  });

  it('goes home when a distribution is too narrow to have a span', () => {
    expect(fit([{ type: 'normal', mu: 1e20, sigma: 1e-5 }])).toEqual({ view: homeView(300, 600), square: true });
  });

  it('squareView keeps the centre and fits the larger span', () => {
    expect(squareView({ xmin: 0, xmax: 10, ymin: 0, ymax: 1 }, 100, 100)).toEqual({ xmin: 0, xmax: 10, ymin: -4.5, ymax: 5.5 });
  });
});

describe('when a distribution gets a new fit', () => {
  const bell = { type: 'normal', mu: 0, sigma: 1 } as GraphItem;
  const framed = { xmin: -4, xmax: 4, ymin: -0.05, ymax: 0.5 };
  const needs = (v: typeof framed) => distNeedsFit([bell], v);
  it('leaves a curve that sits well in the view', () => {
    expect(needs(framed)).toBe(false);
  });
  it('refits a bell zoomed out along x to a spike', () => {
    expect(needs({ ...framed, xmin: -100, xmax: 100 })).toBe(true);
  });
  it('refits a curve mostly off screen, too tall, too flat, or with its base cut off', () => {
    expect(needs({ ...framed, xmin: 2, xmax: 10 })).toBe(true);
    expect(needs({ ...framed, ymax: 0.3 })).toBe(true);
    expect(needs({ ...framed, ymax: 2 })).toBe(true);
    expect(needs({ ...framed, ymin: 0.01 })).toBe(true);
  });
  it('keys on the shape of each distribution and nothing else', () => {
    const line = { type: 'fx', f: () => 0 } as unknown as GraphItem;
    expect(distFitKey([line])).toBe('');
    expect(distFitKey([bell, line, { type: 'binom', n: 10, p: 0.5 } as GraphItem])).toBe('n0,1|b10,0.5');
  });
});

describe('offersFit', () => {
  const view = { xmin: -10, xmax: 10, ymin: -7, ymax: 7 };
  const plot = (...lines: string[]) => evaluateDocument(lines.map((text, k) => ({ id: String(k), kind: 'expr', text })), cleanSettings({})).flatMap((r) => r.graph);
  const offered = (...lines: string[]) => {
    const items = plot(...lines);
    expect(items.length, lines.join()).toBeGreaterThan(0);
    return offersFit(items, view, () => fitCurves(fittableCurves(items), view));
  };
  it.each(['y = 1000*1.05^x', 'y = 200', 'y = x^2 + 50', 'y = 100/x', 'y = 40*floor(x/5) + 20'])('offers it when %s is all out of view', (line) => {
    expect(offered(line)).toBe(true);
  });
  it.each(['y = sin(x)', 'y = 1000x', 'y = 1/x', 'y = tan(x)', 'y = x^2', 'y < 100', 'x = 3', 'x^2 + y^2 = 16'])('offers nothing when %s shows', (line) => {
    expect(offered(line)).toBe(false);
  });
  it('counts every curve: one in view is enough', () => {
    expect(offered('y = 1000*1.05^x', 'y = 200')).toBe(true);
    expect(offered('y = 1000*1.05^x', 'y = sin(x)')).toBe(false);
    expect(offered('y = 1000*1.05^x', 'x^2 + y^2 = 16')).toBe(false);
    expect(offered('y = 1000*1.05^x', '(x-50)^2 + y^2 = 16')).toBe(true);
  });
  it('offers nothing when Fit would not bring anything into view', () => {
    expect(offersFit([], view, () => view)).toBe(false);
    expect(offered('y = sqrt(x - 50)')).toBe(false);
    expect(offered('y > 100')).toBe(false);
    expect(offered('(x-50)^2 + y^2 = 16')).toBe(false);
  });
  it('sees a shape by its corners and a bell by its hump', () => {
    const near = { xmin: 0, xmax: 4, ymin: 0, ymax: 4 }, far = { xmin: 20, xmax: 24, ymin: 20, ymax: 24 };
    const items: GraphItem[] = [normal, points([1, 1], [2, 2]), { type: 'vector', to: [3, 3] } as GraphItem];
    for (const item of items) expect([showsIn(item, near), showsIn(item, far)], item.type).toEqual([true, false]);
  });
  it('sees a line or a shape only where it is drawn', () => {
    // Up and to the left of a line that rises to the right, and inside the box around it.
    const off = { xmin: 2, xmax: 4, ymin: 16, ymax: 18 }, on = { xmin: 9, xmax: 11, ymin: 9, ymax: 11 };
    const vector: GraphItem = { type: 'vector', to: [20, 20] };
    expect([showsIn(vector, on), showsIn(vector, off)]).toEqual([true, false]);
    expect(showsIn({ type: 'vector', to: [20, 0] }, { xmin: 5, xmax: 6, ymin: -1, ymax: 1 })).toBe(true);
    expect(showsIn({ type: 'vector', to: [0, 0] }, { xmin: 5, xmax: 6, ymin: -1, ymax: 1 })).toBe(false);
    const triangle: GraphItem = { type: 'polygon', pts: [[0, 0], [20, 0], [20, 20]] };
    expect([showsIn(triangle, on), showsIn(triangle, off)]).toEqual([true, false]);
    // Zoomed in on its shading, with every side out of view, either way round.
    const within = { xmin: 14, xmax: 15, ymin: 5, ymax: 6 };
    expect(showsIn(triangle, within)).toBe(true);
    expect(showsIn({ type: 'polygon', pts: [[20, 20], [20, 0], [0, 0]] }, within)).toBe(true);
    // Points are dots, with nothing drawn between them.
    expect(showsIn(points([0, 0], [20, 20]), on)).toBe(false);
    expect(showsIn(points([0, 0], [10, 10]), on)).toBe(true);
  });
});
