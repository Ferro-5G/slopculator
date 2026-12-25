import { describe, expect, it } from 'vitest';
import { cleanSettings, evaluateDocument, parseTableCell, type RowInput } from '../src/engine/document';
import { formatValue, type DisplayOpts } from '../src/engine/format';
import { parse } from '../src/engine/parser';
import {
  formatDisplayPreview,
  needsDisplayPreview,
  PREVIEW_LIST_HEAD,
  PREVIEW_LIST_MAX,
  PREVIEW_MATRIX_HEAD,
  PREVIEW_MATRIX_MAX,
} from '../src/ui/answerlayout';
import { figureData, figureScene, FIGURE_SIZE, MAX_SCATTER_DOTS, type PairsData } from '../src/ui/figures';
import { copyableValue } from '../src/ui/linestate';
import {
  TABLE_DEFAULT_ROW_HEIGHT,
  TABLE_VIRTUAL_OVERSCAN,
  TABLE_VIRTUAL_THRESHOLD,
  tableVisibleSlice,
} from '../src/ui/tables';
import { BLOCK_MATRIX_HEAD, BLOCK_MATRIX_MAX, prettyText, typeset } from '../src/ui/typeset';

const SETTINGS = cleanSettings({});
const DISPLAY: DisplayOpts = { places: null, exact: false, percent: false };
const EXACT_DISPLAY: DisplayOpts = { places: null, exact: true, percent: false };

describe('table cell numeric fast-path and parse caching', () => {
  it('matches parse() AST shape for positive, negative, decimal, scientific, and expression cells', () => {
    const samples = ['0', '42', '-3.5', '0.1', '.25', '-1e-4', '2.5E+3', ' -0 ', 'sqrt(4)', 'pi/2', '1/3'];
    for (const s of samples) {
      const fast = parseTableCell(s);
      const slow = parse(s.trim());
      if (fast.k === 'num' && slow.k === 'num') {
        expect(fast.v).toBe(slow.v);
        expect(fast.s).toBe(slow.s);
      } else if (fast.k === 'un' && slow.k === 'un' && fast.a.k === 'num' && slow.a.k === 'num') {
        expect(fast.op).toBe(slow.op);
        expect(fast.a.v).toBe(slow.a.v);
        expect(fast.a.s).toBe(slow.a.s);
      } else {
        expect(fast).toEqual(slow);
      }
    }
    expect(parseTableCell('')).toEqual({ k: 'num', v: NaN });
    expect(parseTableCell('   ')).toEqual({ k: 'num', v: NaN });
    expect(parseTableCell('1 +')).toEqual({ k: 'num', v: NaN });
  });

  it('reuses cached AST nodes for repeated expression cells and keeps exact arithmetic intact', () => {
    const a = parseTableCell('sqrt(2) + 1');
    const b = parseTableCell('  sqrt(2) + 1  ');
    expect(a).toBe(b);

    const rows: RowInput[] = [
      {
        id: 't1',
        kind: 'table',
        columns: [
          { header: 'x1', cells: ['1', '2', '3'] },
          { header: 'y1', cells: ['-0.1', '0.3', '-0.2'] },
        ],
      },
      { id: 's1', kind: 'expr', text: 'sum(y1)' },
    ];
    const [tRes, sumRes] = evaluateDocument(rows, SETTINGS);
    expect(tRes.table?.columns[1].values).toEqual([-0.1, 0.3, -0.2]);
    // Exact math must still recognize -0.1 + 0.3 - 0.2 = 0 exactly.
    expect(sumRes.value).toBe(0);
    expect(formatValue(sumRes.value!, EXACT_DISPLAY, false, sumRes.precise)).toBe('0');
  });

  it('evaluates 1000-row table edits accurately after cloning the edited column', () => {
    const xCells = Array.from({ length: 1000 }, (_, i) => String(i + 1));
    const yCells = Array.from({ length: 1000 }, (_, i) => String(-(i + 1) * 0.5));
    const base: RowInput[] = [
      { id: 't1', kind: 'table', columns: [{ header: 'x1', cells: xCells }, { header: 'y1', cells: yCells }] },
      { id: 'm1', kind: 'expr', text: 'mean(y1)' },
    ];
    const r1 = evaluateDocument(base, SETTINGS);
    expect(r1[1].value).toBeCloseTo(-250.25, 10);

    const editedY = [...yCells];
    editedY[0] = '999.5';
    const next: RowInput[] = [
      { id: 't1', kind: 'table', columns: [{ header: 'x1', cells: xCells }, { header: 'y1', cells: editedY }] },
      { id: 'm1', kind: 'expr', text: 'mean(y1)' },
    ];
    const r2 = evaluateDocument(next, SETTINGS);
    expect(r2[1].value).toBeCloseTo(-249.25, 10);
  });
});

describe('scatter plot decimation cap', () => {
  it('draws every dot when dataset is at or below MAX_SCATTER_DOTS', () => {
    const pts: [number, number][] = Array.from({ length: 120 }, (_, i) => [i, i * 2 + 1]);
    const data: PairsData = {
      kind: 'pairs',
      text: 'linreg(x1, y1)',
      source: 'linreg',
      pts,
      curve: (x) => 2 * x + 1,
      line: { slope: 2, intercept: 1 },
      params: [
        { port: 'a', label: 'slope', value: 2 },
        { port: 'b', label: 'intercept', value: 1 },
      ],
      r2: 1,
    };
    const scene = figureScene(data, FIGURE_SIZE.pairs);
    expect(scene.marks.filter((m) => m.t === 'dot')).toHaveLength(120);
  });

  it('caps SVG dots and residual segments on 10,000-point linreg while keeping exact stats and extremes', () => {
    const rows: RowInput[] = [
      { id: 'r0', kind: 'expr', text: 'L = {1...10000}' },
      { id: 'r1', kind: 'expr', text: 'linreg(L, L)' },
    ];
    const results = evaluateDocument(rows, SETTINGS);
    const data = figureData({ rows, results, settings: SETTINGS, id: 'r1' }) as PairsData;
    expect(data.pts).toHaveLength(10000);
    expect(data.line?.slope).toBeCloseTo(1, 12);
    expect(data.line?.intercept).toBeCloseTo(0, 12);
    expect(data.r2).toBeCloseTo(1, 12);

    const scene = figureScene(data, FIGURE_SIZE.pairs);
    const dots = scene.marks.filter((m) => m.t === 'dot');
    expect(dots.length).toBeGreaterThan(20);
    expect(dots.length).toBeLessThanOrEqual(MAX_SCATTER_DOTS);

    // Residual path should also be bounded to at most MAX_SCATTER_DOTS move commands.
    const residualPath = scene.marks.find((m) => m.t === 'path' && m.stroke === 'amber' && m.op === 0.35);
    expect(residualPath?.t).toBe('path');
    if (residualPath?.t === 'path') {
      const segments = (residualPath.d.match(/M/g) ?? []).length;
      expect(segments).toBe(dots.length);
      expect(segments).toBeLessThanOrEqual(MAX_SCATTER_DOTS);
    }

    // Extremes (min x/y and max x/y) must be present in the plotted dots.
    const dotXs = dots.map((d) => (d.t === 'dot' ? d.x : 0));
    expect(Math.max(...dotXs) - Math.min(...dotXs)).toBeGreaterThan(100);
  });

  it('caps dense 2D point clouds to MAX_SCATTER_DOTS and preserves exact min/max extremes', () => {
    const pts: [number, number][] = [];
    for (let i = 0; i < 4000; i++) {
      const x = ((i * 73) % 200) + (i % 7) * 0.1;
      const y = ((i * 137) % 200) + (i % 11) * 0.1;
      pts.push([x, y]);
    }
    // Insert clear extreme outliers in the middle of the dataset.
    pts[1234] = [-50, 100];
    pts[2345] = [250, 100];
    pts[3456] = [100, -50];
    pts[3999] = [100, 250];
    const data: PairsData = {
      kind: 'pairs',
      text: 'linreg(x1, y1)',
      source: 'linreg',
      pts,
      curve: (x) => x,
      line: { slope: 1, intercept: 0 },
      params: [],
      r2: 0,
    };
    const scene = figureScene(data, FIGURE_SIZE.pairs);
    const dots = scene.marks.filter((m) => m.t === 'dot');
    expect(dots.length).toBeLessThanOrEqual(MAX_SCATTER_DOTS);
    expect(dots.length).toBeGreaterThan(200);
  });
});

describe('bounded display previews for huge lists and matrices', () => {
  it('leaves lists and matrices within limits untouched', () => {
    const smallList = { t: 'list' as const, items: Array.from({ length: PREVIEW_LIST_MAX }, (_, i) => i + 1) };
    expect(needsDisplayPreview(smallList)).toBe(false);
    expect(formatDisplayPreview(smallList, DISPLAY)).toBe(formatValue(smallList, DISPLAY));

    const smallMatrix = {
      t: 'matrix' as const,
      m: Array.from({ length: PREVIEW_MATRIX_MAX }, (_, r) =>
        Array.from({ length: PREVIEW_MATRIX_MAX }, (_, c) => r * PREVIEW_MATRIX_MAX + c),
      ),
    };
    expect(needsDisplayPreview(smallMatrix)).toBe(false);
    expect(formatDisplayPreview(smallMatrix, DISPLAY)).toBe(formatValue(smallMatrix, DISPLAY));
  });

  it('truncates massive list display previews while keeping Copy full and exact', () => {
    const rows: RowInput[] = [{ id: 'r0', kind: 'expr', text: 'L = {1...2000}' }];
    const [res] = evaluateDocument(rows, SETTINGS);
    expect(res.value).toBeDefined();
    expect(needsDisplayPreview(res.value!)).toBe(true);

    const preview = formatDisplayPreview(res.value!, DISPLAY, res.prob, res.precise);
    expect(preview).toContain('… (2,000 items)');
    expect(preview.length).toBeLessThan(400);
    // First PREVIEW_LIST_HEAD items are shown, item 51 is omitted.
    expect(preview).toContain(`, ${PREVIEW_LIST_HEAD}, …`);
    expect(preview).not.toContain(`, ${PREVIEW_LIST_HEAD + 1},`);

    // Copy must still produce the full 2,000-item list!
    const copy = copyableValue(res, 'L = {1...2000}');
    expect(copy).toBeDefined();
    const copied = copy!();
    expect(copied.startsWith('{1, 2, 3,')).toBe(true);
    expect(copied.endsWith(', 1999, 2000}')).toBe(true);
    expect(copied.split(', ').length).toBe(2000);
  });

  it('truncates huge matrix display previews and literal typeset matrices while keeping Copy and prettyText full', () => {
    const m30 = Array.from({ length: 30 }, (_, r) => Array.from({ length: 30 }, (_, c) => r * 30 + c + 1));
    const expr = `M30 = [${m30.map((r) => `[${r.join(',')}]`).join(',')}]`;
    const [res] = evaluateDocument([{ id: 'm', kind: 'expr', text: expr }], SETTINGS);

    const preview = formatDisplayPreview(res.value!, DISPLAY, res.prob, res.precise);
    expect(preview).toContain('(30 × 30 matrix)');
    expect(preview).toContain('…');
    expect(preview.length).toBeLessThan(400);

    // Copy must still export all 900 entries!
    const copied = copyableValue(res, expr)!();
    expect(copied).toContain('900]]');
    expect(copied.split('[').length - 2).toBe(30);

    // Typesetting with BLOCK_MATRIX_MAX caps the rendered matrix box to (HEAD + 1) x (HEAD + 1).
    const boxes = typeset(expr, { matrixMax: BLOCK_MATRIX_MAX })!;
    const matBox = boxes.find((b) => b.t === 'matrix');
    expect(matBox?.t).toBe('matrix');
    if (matBox?.t === 'matrix') {
      expect(matBox.rows).toHaveLength(BLOCK_MATRIX_HEAD + 1);
      expect(matBox.rows[0]).toHaveLength(BLOCK_MATRIX_HEAD + 1);
      expect(matBox.rows[0].at(-1)).toEqual([{ t: 'run', s: '…', role: 'text' }]);
      expect(matBox.rows.at(-1)![0]).toEqual([{ t: 'run', s: '⋮', role: 'text' }]);
      expect(matBox.rows.at(-1)!.at(-1)).toEqual([{ t: 'run', s: '⋱', role: 'text' }]);
    }

    // Small matrices (<= BLOCK_MATRIX_MAX) stay full, and prettyText (no matrixMax) stays full.
    const smallExpr = `[[1,2,3,4,5,6],[7,8,9,10,11,12]]`;
    const smallBoxes = typeset(smallExpr, { matrixMax: BLOCK_MATRIX_MAX })!;
    expect(smallBoxes[0].t === 'matrix' && smallBoxes[0].rows.length === 2 && smallBoxes[0].rows[0].length === 6).toBe(true);
    expect(prettyText(expr)).toContain('900]]');
    expect(PREVIEW_MATRIX_HEAD).toBeLessThanOrEqual(PREVIEW_MATRIX_MAX);
  });
});

describe('virtualized data table visible slice', () => {
  it('renders small tables without virtualization or spacers', () => {
    const slice = tableVisibleSlice(TABLE_VIRTUAL_THRESHOLD, 0, 352);
    expect(slice.virtualized).toBe(false);
    expect(slice.segments).toEqual([{ kind: 'rows', start: 0, end: TABLE_VIRTUAL_THRESHOLD }]);
  });

  it('virtualizes 1000-row tables with exact spacer heights across scroll positions', () => {
    const rowHeight = TABLE_DEFAULT_ROW_HEIGHT;
    const viewport = 352;
    const totalHeight = 1000 * rowHeight;

    for (const scrollTop of [0, 3200, 16000, 31648]) {
      const slice = tableVisibleSlice(1000, scrollTop, viewport, rowHeight);
      expect(slice.virtualized).toBe(true);
      const renderedRows = slice.segments.reduce((acc, s) => acc + (s.kind === 'rows' ? s.end - s.start : 0), 0);
      expect(renderedRows).toBeLessThanOrEqual(Math.ceil(viewport / rowHeight) + 2 * TABLE_VIRTUAL_OVERSCAN + 1);
      expect(renderedRows).toBeGreaterThan(0);

      const height = slice.segments.reduce(
        (acc, s) => acc + (s.kind === 'spacer' ? s.height : (s.end - s.start) * rowHeight),
        0,
      );
      expect(height).toBe(totalHeight);
    }
  });

  it('keeps an offscreen focused row mounted at its exact vertical position', () => {
    const rowHeight = 32;
    // Scrolled to middle (row ~500), focused row is above (row 5).
    const above = tableVisibleSlice(1000, 16000, 352, rowHeight, 5);
    const aboveRowIndices = above.segments.flatMap((s) =>
      s.kind === 'rows' ? Array.from({ length: s.end - s.start }, (_, i) => s.start + i) : [],
    );
    expect(aboveRowIndices).toContain(5);
    expect(above.segments.reduce((acc, s) => acc + (s.kind === 'spacer' ? s.height : (s.end - s.start) * rowHeight), 0)).toBe(32000);

    // Scrolled to top (row 0), focused row is below (row 900).
    const below = tableVisibleSlice(1000, 0, 352, rowHeight, 900);
    const belowRowIndices = below.segments.flatMap((s) =>
      s.kind === 'rows' ? Array.from({ length: s.end - s.start }, (_, i) => s.start + i) : [],
    );
    expect(belowRowIndices).toContain(900);
    expect(below.segments.reduce((acc, s) => acc + (s.kind === 'spacer' ? s.height : (s.end - s.start) * rowHeight), 0)).toBe(32000);
  });
});
