import { describe, expect, it } from 'vitest';
import type { Settings } from '../src/engine/evaluator';
import type { DisplayOpts } from '../src/engine/format';
import { dataListSummary, FORM_BUILDERS, parseListItems } from '../src/ui/builders';
import { hasSheetRows } from '../src/ui/document';
import { definedNames, EDITORS, polygonPreviewPoints, vectorMagnitude, type ListEditor } from '../src/ui/editors';

const { matrix, shape, vector } = EDITORS;
const blank = (spec: ListEditor) => Array.from({ length: spec.size.max }, () => Array.from({ length: spec.columns }, () => ''));
const filled = (spec: ListEditor, rows: string[][]) => blank(spec).map((row, r) => rows[r] ?? row);

describe('the shape editor', () => {
  it('asks for two points, and says so on the first box to fill', () => {
    expect(shape.problems(blank(shape), 3)).toEqual([{ r: 0, c: 0, message: 'A shape needs at least 2 points.' }]);
    expect(shape.problems(filled(shape, [['1', '2']]), 3)).toEqual([{ r: 1, c: 0, message: 'A shape needs at least 2 points.' }]);
  });
  it('flags a half-filled point on its empty side, first', () => {
    expect(shape.problems(filled(shape, [['1', '']]), 3).map((p) => [p.r, p.c])).toEqual([[0, 1], [0, 1]]);
    expect(shape.problems(filled(shape, [['1', '2'], ['', '4'], ['5', '6']]), 3)).toEqual([{ r: 1, c: 0, message: 'Fill in both x and y, or leave this point empty.' }]);
  });
  it('writes the points it has, past the count nothing', () => {
    expect(shape.line(' T ', filled(shape, [['1', '2'], ['', ''], ['3', '4'], ['5', '6']]), 3)).toBe('T = polygon((1, 2), (3, 4))');
    expect(shape.line('', filled(shape, [['1', '2'], ['3', '4']]), 2)).toBe('polygon((1, 2), (3, 4))');
  });
});

describe('the vector editor', () => {
  it('says what is missing on its first box, as a cell problem', () => {
    expect(vector.problems(blank(vector), 2)).toEqual([{ r: 0, c: 0, message: 'Fill in at least one component.' }]);
    expect(vector.problems(filled(vector, [[''], ['3']]), 2)).toEqual([]);
    expect(vector.problems(filled(vector, [[''], [''], ['3']]), 2)).toHaveLength(1);
  });
  it('writes each component, an empty one as 0', () => {
    expect(vector.line(' v ', filled(vector, [['1'], [''], ['3']]), 3)).toBe('v = ⟨1, 0, 3⟩');
    expect(vector.line('', filled(vector, [['1'], ['2']]), 2)).toBe('⟨1, 2⟩');
  });
});

describe('the matrix editor', () => {
  it('writes rows and columns up to its size, an empty box as 0', () => {
    expect(matrix.line('A', [['1', ''], ['3', '4'], ['9', '9']], 2, 2)).toBe('A = [[1, 0], [3, 4]]');
    expect(matrix.line('', [['1', '2', '9']], 1, 2)).toBe('[[1, 2]]');
  });
});

describe('live geometry previews', () => {
  it('extracts numeric polygon points and skips incomplete or symbolic coordinates', () => {
    expect(polygonPreviewPoints([['0', '0'], ['4', '0'], ['2', '3'], ['x', '1']], 4)).toEqual([
      { x: 0, y: 0 },
      { x: 4, y: 0 },
      { x: 2, y: 3 },
    ]);
  });

  it('computes vector magnitude when all active components are numeric', () => {
    expect(vectorMagnitude([['3'], ['4']], 2)).toBe(5);
    expect(vectorMagnitude([['3'], ['']], 2)).toBe(3);
    expect(vectorMagnitude([[''], ['']], 2)).toBeNull();
    expect(vectorMagnitude([['a'], ['4']], 2)).toBeNull();
  });
});

describe('declarative GUI builders', () => {
  const settings: Settings = { deg: false, complex: true, sample: true };
  const display: DisplayOpts = { places: null, exact: false, percent: false };

  it('parses free-form data lists and computes live summary stats', () => {
    expect(parseListItems('10, 20\n30; 40  50')).toEqual(['10', '20', '30', '40', '50']);
    const line = FORM_BUILDERS.data.modes[0].build({ items: '10, 20, 30' }, 'L');
    expect(line).toBe('L = {10, 20, 30}');
    expect(dataListSummary('10, 20, 30', [], settings, display)).toBe('n = 3 · x̄ = 20 · s = 10');
  });

  it('keeps an expression with spaces as one data list item, and splits spaces only between plain numbers', () => {
    expect(parseListItems('2 + 3, 10')).toEqual(['2 + 3', '10']);
    expect(parseListItems('12 15 18')).toEqual(['12', '15', '18']);
    expect(parseListItems('1.5e3 -2 .5')).toEqual(['1.5e3', '-2', '.5']);
    const mode = FORM_BUILDERS.data.modes[0];
    expect(mode.build({ items: '2 + 3, 10' }, '')).toBe('{2 + 3, 10}');
    expect(mode.validate?.({ items: '2 + 3, 10' })).toBe('');
  });

  it('counts nested function calls as single list items', () => {
    const raw = 'max(1, 2); min(4, max(2, 3))';
    expect(parseListItems(raw)).toEqual(['max(1, 2)', 'min(4, max(2, 3))']);
    expect(dataListSummary(raw, [], settings, display)).toMatch(/^n = 2 · x̄ = 2.5/);
    expect(parseListItems('convert(2, "x);y", "z"), 4')).toEqual(['convert(2, "x);y", "z")', '4']);
  });

  it('keeps printed digit groups together when pasting a column', () => {
    expect(parseListItems('1 234.123 4 2.5E−4 −3ᴇ⁻2')).toEqual(['1 234.123 4', '2.5E−4', '−3ᴇ⁻2']);
    expect(parseListItems('1 2 3')).toEqual(['1', '2', '3']);
    expect(dataListSummary('0.123 456, 0.123 456', [], settings, display)).toContain('n = 2 · x̄ = 0.123456');
  });

  it("won't insert a data list that doesn't parse", () => {
    const mode = FORM_BUILDERS.data.modes[0];
    expect(mode.validate?.({ items: '' })).toBe('Enter at least one number.');
    expect(mode.validate?.({ items: '2 +, 10' })).not.toBe('');
  });

  it("works the data list's stats out even when a function already has the scratch name", () => {
    const rows = [{ id: 'f', kind: 'expr' as const, text: 'datalist(x) = x' }];
    expect(dataListSummary('1, 2, 3', rows, settings, display)).toBe('n = 3 · x̄ = 2 · s = 1');
  });

  it('counts function names as taken', () => {
    expect([...definedNames([{ kind: 'expr', text: 'f(x) = x^2' }, { kind: 'expr', text: 'g(a, b) = a b' }, { kind: 'expr', text: 'L = {1}' }, { kind: 'expr', text: 'f(2) == 4' }])]).toEqual(['f', 'g', 'L']);
  });

  it('leaves table columns alone, even when the first twenty scratch names are in use', () => {
    const columns = Array.from({ length: 20 }, (_, i) => ({ header: `datalist${i || ''}`, cells: ['10'] }));
    const rows = [{ id: 't', kind: 'table' as const, columns }];
    expect(definedNames(rows)).toContain('datalist');
    expect(dataListSummary('1, 2, 3', rows, settings, display)).toBe('n = 3 · x̄ = 2 · s = 1');
  });
});

describe('hasSheetRows', () => {
  it('accepts a sheet with readable rows, old exports included, and nothing else', () => {
    expect(hasSheetRows({ app: 'slopculator', version: 1, rows: [{ id: 'a', kind: 'expr', text: '1+1' }] })).toBe(true);
    expect(hasSheetRows({ rows: [{ kind: 'expr', text: '' }] })).toBe(true);
    expect(hasSheetRows({})).toBe(false);
    expect(hasSheetRows([])).toBe(false);
    expect(hasSheetRows(null)).toBe(false);
    expect(hasSheetRows({ rows: [] })).toBe(false);
    expect(hasSheetRows({ rows: [null, 3, 'x'] })).toBe(false);
  });
});
