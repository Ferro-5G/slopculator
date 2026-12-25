import { describe, expect, it } from 'vitest';
import { cleanSettings, evaluateDocument, type RowInput } from '../src/engine/document';
import { isUnit } from '../src/engine/units';
import { dataListPreview } from '../src/ui/builders';
import { EDITORS } from '../src/ui/editors';
import { errorFixes } from '../src/ui/errortext';
import { commitLine, type HistoryEntry } from '../src/ui/history';
import { functionCatalog } from '../src/ui/search';
import { backspaceEdit } from '../src/ui/slots';
import { tableFit } from '../src/ui/tableData';
import { TABS } from '../src/ui/thumbindex';
import { EXAMPLE_GRAPH, sheetWires } from '../src/ui/canvas';
import { wideLayout } from '../src/ui/canvaswide';
import { prettyText } from '../src/ui/typeset';
import { unfoldSteps } from '../src/ui/unfold';
import { dragPsych, holdPsych, nudgePsych, psychStates, psychView } from '../src/ui/psych';
import { dragHandle, figureData, figureLabel, figureScene, figureView, holdFigure, tickText } from '../src/ui/figures';
import { binomPeakAtMean, distNeedsFit, draggablePoints, draggedLines, fitBounds, wantsDegreeWaves, wantsPiTicks } from '../src/ui/plotmodel';
import { binomPdf } from '../src/engine/numeric';
import type { DocRow } from '../src/ui/document';

const S = cleanSettings({});
const D = { places: null, exact: false, percent: false };

describe('shared UI audit fixes (batch 1)', () => {
  it('dataListPreview reports evaluation errors instead of hiding them behind item counts', () => {
    const bad = dataListPreview('foo, 3', [], S, D);
    expect(bad?.isError).toBe(true);
    expect(bad?.text).toMatch(/foo/);
    const div0 = dataListPreview('1/0, 3', [], S, D);
    expect(div0?.isError).toBe(true);
    const ok = dataListPreview('1, 2, 3', [], S, D);
    expect(ok?.isError).toBe(false);
    expect(ok?.text).toContain('x̄ = 2');
  });

  it('builder cells strip thousands commas so 1,200 stays one entry', () => {
    const vecLine = EDITORS.vector.line('', [['1,200'], ['3']], 2);
    expect(vecLine).toBe('⟨1200, 3⟩');
    const vecRes = evaluateDocument([{ id: '0', kind: 'expr', text: vecLine }], S)[0];
    expect(vecRes.value).toEqual({ t: 'vector', c: [1200, 3] });

    const matLine = EDITORS.matrix.line('', [['1,200', '2'], ['3', '4']], 2, 2);
    expect(matLine).toBe('[[1200, 2], [3, 4]]');
    expect(evaluateDocument([{ id: '0', kind: 'expr', text: matLine }], S)[0].error).toBeUndefined();

    const shapeLine = EDITORS.shape.line('', [['1,200', '3'], ['4', '5']], 2);
    expect(shapeLine).toBe('polygon((1200, 3), (4, 5))');
    expect(evaluateDocument([{ id: '0', kind: 'expr', text: shapeLine }], S)[0].error).toBeUndefined();
  });

  it('does not suggest converting a unit to itself when adding same-unit quantities', () => {
    const r = evaluateDocument([{ id: '0', kind: 'expr', text: '5 m + 3 m' }], S)[0];
    const fixes = errorFixes('5 m + 3 m', r.error!, isUnit);
    expect(fixes[0]?.text).toBe('5 + 3');
    expect(fixes[0]?.text).not.toContain('convert');
  });

  it('commitLine records a line in History once it becomes valid after previously erroring', () => {
    const committed = new Map<string, string>();
    const recorded: HistoryEntry[] = [];
    const rows: RowInput[] = [{ id: '1', kind: 'expr', text: 'b*a' }];
    commitLine(committed, rows, S, '1', null, (e) => { recorded.push(e); return true; });
    expect(recorded).toHaveLength(0);

    const validRows: RowInput[] = [
      { id: '1', kind: 'expr', text: 'b*a' },
      { id: '2', kind: 'expr', text: 'b = 3' },
      { id: '3', kind: 'expr', text: 'a = 4' },
    ];
    commitLine(committed, validRows, S, '1', null, (e) => { recorded.push(e); return true; });
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({ text: 'b*a', result: '12' });
  });

  it('Find describes percentile p on the 0 to 100 scale', () => {
    const entry = functionCatalog().find((e) => e.name === 'percentile');
    expect(entry?.detail).toContain('0 to 100');
  });

  it('backspaceEdit does not treat list/matrix index brackets as matrix cells', () => {
    const s1 = '[y1[1], y1[]]';
    expect(backspaceEdit(s1, s1.length - 2, s1.length - 2)).toEqual({ text: '[y1[1], y1]]', caret: 10, matrix: false });

    const s2 = '[L[], 3]';
    expect(backspaceEdit(s2, 3, 3)).toEqual({ text: '[L], 3]', caret: 2, matrix: false });

    const s3 = '[[1, L[]], [3, 4]]';
    expect(backspaceEdit(s3, 7, 7)).toEqual({ text: '[[1, L]], [3, 4]]', caret: 6, matrix: false });
  });

  it('supports Greek alias table column headers like mu, alpha, sigma in fits and formulas', () => {
    const cols = [
      { header: 'mu', cells: ['1', '2', '3'] },
      { header: 'y1', cells: ['2', '4', '6'] },
    ];
    const rows: RowInput[] = [
      { id: 't', kind: 'table', columns: cols },
      { id: 'm', kind: 'expr', text: 'mean(mu)' },
    ];
    const fit = tableFit(rows, cols, 'linear');
    expect('text' in fit && fit.text).toBeTruthy();
    const res = evaluateDocument(rows, S);
    expect(res[1].error).toBeUndefined();
    expect(res[1].value).toBe(2);
  });

  it('atan2 tile shows (y, x) argument order', () => {
    const trig = TABS.flatMap((t) => t.pages).flatMap((p) => p.tiles).find((t) => t.name === 'atan2');
    expect(trig?.face).toBe('(y, x) → θ');
  });
});

describe('shared UI audit fixes (batch 2)', () => {
  it('does not wire variables bound inside sum, integral, deriv, for, or with', () => {
    const wiresOf = (texts: string[]) => {
      const rows: RowInput[] = texts.map((text, i) => ({ id: String(i), kind: 'expr', text }));
      const results = evaluateDocument(rows, S);
      return sheetWires(rows, results).filter((w) => w.name);
    };
    expect(wiresOf(['n = 4', 'sum(n^2, n, 1, 5)'])).toEqual([]);
    expect(wiresOf(['t = 2', 'integral(t^2, t, 0, 3)'])).toEqual([]);
    expect(wiresOf(['t = 2', 'deriv(t^3, t, 5)'])).toEqual([]);
    expect(wiresOf(['n = 4', '[n^2 for n = [1...3]]'])).toEqual([]);
    expect(wiresOf(['x1 = 3', 'x1^2 with x1 = 5'])).toEqual([]);
    // Bound variable referenced in an outer bound or 2-arg deriv STILL wires!
    expect(wiresOf(['n = 4', 'sum(n^2, n, 1, n)']).map((w) => w.name)).toEqual(['n']);
    expect(wiresOf(['t = 2', 'deriv(t^3, t)']).map((w) => w.name)).toEqual(['t']);
  });

  it('wideLayout shows steps trays on undragged example lines and keeps example graph when all example blocks are dragged', () => {
    const withSteps = wideLayout({
      blocks: [
        { id: 'k', size: { w: 200, h: 60 }, example: true, below: { w: 200, h: 100 } },
        { id: 'y', size: { w: 200, h: 60 }, example: true },
      ],
      wires: [{ from: 'k', to: 'y', name: 'k' }],
      graph: null,
      exampleGraph: true,
    });
    expect(withSteps.trays.has('k')).toBe(true);
    expect(withSteps.rects.has(EXAMPLE_GRAPH)).toBe(true);

    const allDragged = wideLayout({
      blocks: [
        { id: 'k', size: { w: 200, h: 60 }, example: true, at: { x: 40, y: 40 } },
        { id: 'y', size: { w: 200, h: 60 }, example: true, at: { x: 40, y: 140 } },
      ],
      wires: [{ from: 'k', to: 'y', name: 'k' }],
      graph: null,
      exampleGraph: true,
    });
    expect(allDragged.rects.has(EXAMPLE_GRAPH)).toBe(true);
  });

  it('typesets scientific notation with brackets under powers/slashes and preserves logic precedence brackets', () => {
    expect(prettyText('3e5^2')).toBe('(3 × 10⁵)²');
    expect(prettyText('1/3e5')).toBe('1/(3 × 10⁵)');
    expect(prettyText('3e5!')).toBe('(3 × 10⁵)!');
    expect(prettyText('{(1 > 0 or 2 > 0) and 0 > 1: 5, 7}')).toBe('{(1 > 0 or 2 > 0) and 0 > 1: 5, 7}');
    expect(prettyText('1>2 and (3>2 or 1<2)')).toBe('1 > 2 and (3 > 2 or 1 < 2)');
  });

  it('unfoldSteps keeps direct inputs for sum/integral bodies, log base, and function calls, and skips NaN piecewise branches', () => {
    const check = (texts: string[], expectedInput: string) => {
      const rows: RowInput[] = texts.map((text, i) => ({ id: String(i), kind: 'expr', text }));
      const results = evaluateDocument(rows, S);
      const last = rows[rows.length - 1];
      const u = unfoldSteps((last as { text: string }).text, { rows, results, id: last.id, settings: S });
      expect(u).not.toBeNull();
      const allInputs = [...u!.line.inputs, ...u!.steps.flatMap((s) => s.inputs)];
      expect(allInputs).toContain(expectedInput);
    };
    check(['k = 3', 'a = 4', 'sum(k*n, n, 1, a) + 1'], 'k');
    check(['b = 2', 'log_b(8) + 1'], 'b');
    check(['k = 3', 'a = 4', 'integral(k*x^2, x, 0, a) + 1'], 'k');
    check(['f(x) = x^2', "f'(3) + 1"], 'f');
    check(['f(x) = x^2', 'f(3) + 1'], 'f');

    const rows: RowInput[] = [{ id: '0', kind: 'expr', text: '{inf-inf: 2+3, 4+5}' }];
    const u = unfoldSteps('{inf-inf: 2+3, 4+5}', { rows, results: evaluateDocument(rows, S), id: '0', settings: S });
    expect(u?.steps.some((s) => s.text === '2+3')).toBe(false);
    expect(u?.steps.some((s) => s.text === '4+5')).toBe(true);
  });

  it('dragPsych and nudgePsych stay inside saturation and dry-air bounds', () => {
    const checkDrag = (line: string, py: number, px: number) => {
      const rows: RowInput[] = [{ id: '0', kind: 'expr', text: line }];
      const results = evaluateDocument(rows, S);
      const states = psychStates({ rows, results, settings: S });
      const hold = holdPsych(states, { view: psychView(states) });
      const edits = dragPsych(states[0], { w: 460, h: 300 }, hold, { x: px, y: py });
      if (!edits.length) return;
      const nextRows: RowInput[] = [{ id: '0', kind: 'expr', text: edits[0].text }];
      const nextRes = evaluateDocument(nextRows, S);
      expect(nextRes[0].error, edits[0].text).toBeUndefined();
      const nextStates = psychStates({ rows: nextRows, results: nextRes, settings: S });
      expect(nextStates[0].RH, edits[0].text).toBeLessThanOrEqual(100.01);
    };
    checkDrag('A = psychw(75, 0.01)', 10, 230);
    checkDrag('A = psychh(75, 28)', 295, 20);
    checkDrag('A = psychwb(75, 62)', 295, 20);

    for (const [line, key, big] of [
      ['A = psychwb(20, 20, "SI")', 'up', false],
      ['A = psychwb(20, 20, "SI")', 'left', false],
      ['A = psychdp(12, 12, "SI")', 'up', false],
      ['A = psychdp(12, 12, "SI")', 'left', false],
      ['A = psychw(24, 0.0001, "SI")', 'down', true],
    ] as const) {
      const rows: RowInput[] = [{ id: '0', kind: 'expr', text: line }];
      const results = evaluateDocument(rows, S);
      const states = psychStates({ rows, results, settings: S });
      const edits = nudgePsych(states[0], null, key, big);
      for (const e of edits) {
        const nextRes = evaluateDocument([{ id: '0', kind: 'expr', text: e.text }], S)[0];
        expect(nextRes.error, `${line} -> ${e.text}`).toBeUndefined();
      }
    }
  });
});

describe('shared UI audit fixes (batch 3: figures & plotmodel)', () => {
  it('figureData does not call a cubic fit a straight line and handles large lists without stack overflow', () => {
    const rows: RowInput[] = [
      { id: '0', kind: 'expr', text: 'x1 = [-2, -1, 0, 1, 2]' },
      { id: '1', kind: 'expr', text: 'y1 = [-8, -1, 0, 1, 8]' },
      { id: '2', kind: 'expr', text: 'y1 ~ m x1^3 + b' },
    ];
    const results = evaluateDocument(rows, S);
    const data = figureData({ rows, results, id: '2', settings: S });
    expect(data?.kind).toBe('pairs');
    expect(data?.kind === 'pairs' && data.line).toBeNull();
    expect(figureLabel(data!)).not.toContain('line');

    const bigRows: RowInput[] = [
      { id: '0', kind: 'expr', text: 'x1 = [1...150000]' },
      { id: '1', kind: 'expr', text: 'y1 = 2*x1 + 1' },
      { id: '2', kind: 'expr', text: 'y1 ~ m x1 + b' },
    ];
    const bigRes = evaluateDocument(bigRows, S);
    expect(() => figureData({ rows: bigRows, results: bigRes, id: '2', settings: S })).not.toThrow();
  });

  it('tickText preserves distinct labels above 100,000', () => {
    expect([100000, 105000, 110000, 115000, 120000].map((v) => tickText(v, 5000))).toEqual([
      '100000', '105000', '110000', '115000', '120000',
    ]);
  });

  it('Riemann shading keeps full coverage above 400 strips', () => {
    const rows: RowInput[] = [
      { id: '0', kind: 'expr', text: 'g(x) = x^2 + 1' },
      { id: '1', kind: 'expr', text: 'riemann(g, 0, 2, 1000)' },
    ];
    const results = evaluateDocument(rows, S);
    const data = figureData({ rows, results, id: '1', settings: S })!;
    const scene = figureScene(data, { w: 460, h: 240 }, { view: figureView(data) });
    const fill = scene.marks.find((m) => m.t === 'path' && m.fill);
    expect(fill?.t).toBe('path');
    const widths = [...(fill as { d: string }).d.matchAll(/M([\d.-]+),[\d.-]+H([\d.-]+)/g)].map((m) => Math.abs(Number(m[2]) - Number(m[1])));
    const totalW = widths.reduce((a, b) => a + b, 0);
    expect(totalW).toBeGreaterThan(300);
  });

  it('unit circle drag stays in slider range and picks the nearest end instead of jumping across', () => {
    const rows1: DocRow[] = [
      { id: '0', kind: 'expr', text: 'θ = 40', color: 0, slider: { min: -180, max: 180, step: 1 } },
      { id: '1', kind: 'expr', text: 'unitcircle(θ)', color: 1 },
    ];
    const res1 = evaluateDocument(rows1, S);
    const d1 = figureData({ rows: rows1, results: res1, id: '1', settings: S })!;
    const s1 = figureScene(d1, { w: 300, h: 240 });
    const radiusLine = s1.marks.find((m) => m.t === 'line' && m.tone === 'ink2') as { x1: number; y1: number; x2: number; y2: number };
    const cx = radiusLine.x1, cy = radiusLine.y1, r = Math.hypot(radiusLine.x2 - cx, radiusLine.y2 - cy);
    const h1 = holdFigure(d1, s1);
    // Drag straight down from the circle center -> -90 deg
    const e1 = dragHandle(d1, { w: 300, h: 240 }, h1, 'point', { x: cx, y: cy + r });
    expect(e1[0]?.text).toBe('θ = -90');

    const rows2: DocRow[] = [
      { id: '0', kind: 'expr', text: 'θ = 45', color: 0, slider: { min: 0, max: 100, step: 1 } },
      { id: '1', kind: 'expr', text: 'unitcircle(θ)', color: 1 },
    ];
    const res2 = evaluateDocument(rows2, S);
    const d2 = figureData({ rows: rows2, results: res2, id: '1', settings: S })!;
    const h2 = holdFigure(d2, { view: figureView(d2) });
    // Drag slightly below right-hand axis (~357° / -3°) -> should clamp to 0, not 100.
    const e2 = dragHandle(d2, { w: 300, h: 240 }, h2, 'point', { x: cx + r, y: cy + 4 });
    expect(e2[0]?.text).toBe('θ = 0');
  });

  it('distNeedsFit stays false right after fitBounds for skewed binomials, and fitBounds covers the tallest bar', () => {
    for (const [n, p] of [[10, 0.1], [2, 0.74], [50, 0.01], [10, 0.9]] as const) {
      const res = evaluateDocument([{ id: '0', kind: 'expr', text: `binomialdist(${n}, ${p})` }], S)[0];
      const fitted = fitBounds(res.graph, 390, 844, binomPeakAtMean)!;
      expect(distNeedsFit(res.graph, fitted.view)).toBe(false);
      let maxBar = 0;
      for (let k = 0; k <= n; k++) maxBar = Math.max(maxBar, binomPdf(n, p, k));
      expect(fitted.view.ymax).toBeGreaterThan(maxBar);
    }
  });

  it('draggedLines respects custom slider min offset and preserves >10-digit integers', () => {
    const rows: DocRow[] = [
      { id: '0', kind: 'expr', text: 'a = 1.5', color: 0, slider: { min: 0.5, max: 10, step: 1 } },
      { id: '1', kind: 'expr', text: 'b = 2', color: 1 },
      { id: '2', kind: 'expr', text: '(a, b)', color: 2 },
    ];
    const res = evaluateDocument(rows, S);
    const pts = draggablePoints(rows, res);
    expect(draggedLines(pts[0], 2.6, 3).map((e) => e.text)).toEqual(['a = 2.5', 'b = 3']);

    const bigRows: DocRow[] = [
      { id: '0', kind: 'expr', text: 'a = 12345678901', color: 0 },
      { id: '1', kind: 'expr', text: 'b = 2', color: 1 },
      { id: '2', kind: 'expr', text: '(a, b)', color: 2 },
    ];
    const bigRes = evaluateDocument(bigRows, S);
    const bigPts = draggablePoints(bigRows, bigRes);
    expect(draggedLines(bigPts[0], 12345678901, 3).map((e) => e.text)).toEqual(['a = 12345678901', 'b = 3']);
  });

  it('recognizes trig calls immediately after a coefficient like y = 2sin(x) for pi ticks and degree waves', () => {
    for (const line of ['y = 2sin(x)', 'y = 3cos(2x)', 'f(x) = 2sin(x)']) {
      const rows: DocRow[] = [{ id: '0', kind: 'expr', text: line, color: 0 }];
      const resRad = evaluateDocument(rows, { ...S, deg: false });
      expect(wantsPiTicks(rows, resRad, false), line).toBe(true);
      const resDeg = evaluateDocument(rows, { ...S, deg: true });
      expect(wantsDegreeWaves(rows, resDeg, true), line).toBe(true);
    }
    const asinRows: DocRow[] = [{ id: '0', kind: 'expr', text: 'y = 2asin(x)', color: 0 }];
    expect(wantsDegreeWaves(asinRows, evaluateDocument(asinRows, S), true)).toBe(false);
  });
});
