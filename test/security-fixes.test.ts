import { describe, expect, it, vi } from 'vitest';
import { cleanRow, cleanSettings, evaluateDocument, MAX_EXPR_LENGTH, MAX_SHEET_ROWS, MAX_TABLE_CELLS, MAX_TABLE_COLS, type RowInput } from '../src/engine/document';
import { BudgetError, quietSample, readError } from '../src/engine/errors';
import { binomRange } from '../src/engine/numeric';
import { cleanBody, cleanSheetView, type DocRow } from '../src/ui/document';
import { sceneSvg } from '../src/ui/figures';
import { linkLines, sheetProtectedNames } from '../src/ui/links';

describe('0.4.0-alpha security hardening', () => {
  it('sanitizes row IDs in sceneSvg so imported IDs cannot inject SVG attributes or elements', () => {
    const payload = 'r1"><image href=x onerror="alert(1)"><g id="x';
    const svg = sceneSvg(payload, {
      panes: [{ x: 0, y: 0, w: 100, h: 100 }],
      marks: [{ t: 'dot', pane: 0, x: 10, y: 10, r: 3, tone: 'accent' }],
    });
    expect(svg).not.toContain('onerror=');
    expect(svg).not.toContain('<image');
    expect(svg.match(/<clipPath\b/g)?.length).toBe(1);
    expect(svg).toMatch(/<clipPath id="fc-[A-Za-z0-9_-]+-0"><rect /);
    expect(svg).toMatch(/<g clip-path="url\(#fc-[A-Za-z0-9_-]+-0\)"><circle /);
  });

  it('stops binomRange when the line execution budget is exceeded', () => {
    // Run against an already-expired deadline to prove binomRange checks the budget inside its summation loops.
    let threw = false;
    try {
      quietSample(() => {
        for (let i = 0; i < 10; i++) binomRange(1e6, 0.5, 0, 5e5);
      }, 0, Date.now() - 1);
    } catch (e) {
      if (e instanceof BudgetError) threw = true;
      else throw e;
    }
    expect(threw).toBe(true);
  });

  it('clamps oversized imported graphBlock dimensions to safe CSS pixel limits', () => {
    const view = cleanSheetView({
      graph: true,
      graphBlock: { x: 10, y: 20, w: 9_999_999, h: 8_888_888 },
    });
    expect(view.graphBlock).toEqual({ x: 10, y: 20, w: 4096, h: 4096 });
  });

  it('caps imported sheet rows, expression length, and table dimensions', () => {
    const hugeRow = cleanRow({ id: 'a'.repeat(500), kind: 'expr', text: '1+'.repeat(MAX_EXPR_LENGTH) });
    expect(hugeRow?.kind).toBe('expr');
    if (hugeRow?.kind === 'expr') {
      expect(hugeRow.id.length).toBeLessThanOrEqual(128);
      expect(hugeRow.text.length).toBeLessThanOrEqual(MAX_EXPR_LENGTH);
    }

    const hugeTable = cleanRow({
      id: 't1',
      kind: 'table',
      columns: Array.from({ length: 64 }, (_, c) => ({
        header: `c${c}`,
        cells: Array.from({ length: 2000 }, (_, r) => String(r)),
      })),
    });
    expect(hugeTable?.kind).toBe('table');
    if (hugeTable?.kind === 'table') {
      expect(hugeTable.columns.length).toBeLessThanOrEqual(MAX_TABLE_COLS);
      const totalCells = hugeTable.columns.reduce((acc, col) => acc + col.cells.length, 0);
      expect(totalCells).toBeLessThanOrEqual(MAX_TABLE_CELLS);
    }

    let n = 0;
    const body = cleanBody<DocRow>(
      { rows: Array.from({ length: MAX_SHEET_ROWS + 200 }, (_, i) => ({ id: `r${i}`, kind: 'expr', text: String(i) })) },
      () => `gen${++n}`,
      () => ({ id: 'blank', kind: 'expr', text: '', color: 0 }),
    );
    expect(body.rows.length).toBe(MAX_SHEET_ROWS);
  });

  it('stops table evaluation when a computed column hits the line budget', () => {
    let calls = 0;
    const now = vi.spyOn(Date, 'now').mockImplementation(() => (++calls <= 2 ? 0 : 10_000));
    try {
      const rows: RowInput[] = [
        {
          id: 't',
          kind: 'table',
          columns: [
            { header: 'x', cells: Array.from({ length: 50 }, (_, i) => String(i + 1)) },
            { header: 'binomcdf(1000000, 0.5, 500000 + x)', cells: [] },
          ],
        },
      ];
      const res = evaluateDocument(rows, cleanSettings({}));
      expect(res[0].error).toBeTruthy();
      expect(readError(res[0].error!).k).toBe('other');
    } finally {
      now.mockRestore();
    }
  });

  it('blocks shared links from shadowing case-insensitive built-ins, constants, or existing implicit products', () => {
    const rows: RowInput[] = [
      { id: 'r1', kind: 'expr', text: 'a = 2' },
      { id: 'r2', kind: 'expr', text: 'b = 3' },
      { id: 'r3', kind: 'expr', text: 'ab + 1' },
    ];
    const taken = sheetProtectedNames(rows, false);
    const got = linkLines(
      ['SIN(t) = 0', 'SQRT(x) = 1', 'PI = 4', 'ab = 999', 'z = 5'],
      taken,
    );
    expect(got.lines).toEqual(['z = 5']);
    expect(got.clashes).toEqual(['SIN', 'SQRT', 'PI', 'ab']);
  });
});
