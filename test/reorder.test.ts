import { expect, it } from 'vitest';
import { cleanSettings, evaluateDocument } from '../src/engine/document';
import { sheetWires } from '../src/ui/canvas';
import { insertBefore, moveRows, type DocRow } from '../src/ui/document';
import { UndoStack } from '../src/ui/undo';

const settings = cleanSettings({});

it('replays one reorder with the same line identities, table points, and curve', () => {
  const original: DocRow[] = [
    { id: 'scale', kind: 'expr', text: 'a = 2', color: 3 },
    { id: 'table', kind: 'table', columns: [{ header: 'x1', cells: ['1', '2'] }, { header: 'y1', cells: ['a+1', 'a+3'] }], color: 1 },
    { id: 'function', kind: 'expr', text: 'f(t) = a*t + mean(y1)', color: 5 },
    { id: 'value', kind: 'expr', text: 'f(2)', color: 6 },
    { id: 'plot', kind: 'expr', text: 'y = f(x)', color: 0 },
    { id: 'answer', kind: 'expr', text: 'ans + 1', color: 2 },
  ];
  const stack = new UndoStack();
  let current = moveRows(original, [0, 1], 5);
  const moved = current;
  stack.push({ label: 'Moved lines', undo: () => { current = original; }, redo: () => { current = moved; } });

  const assertSheet = (source: string, answer: number) => {
    const results = evaluateDocument(current, settings);
    const byId = new Map(results.map((result) => [result.id, result]));
    expect(byId.get('answer')?.value).toBe(answer);
    expect(byId.get('table')?.graph[0]).toEqual({ type: 'points', pts: [[1, 3], [2, 5]] });
    const curve = byId.get('plot')?.graph[0];
    expect(curve?.type === 'fx' && curve.f(4)).toBe(12);
    expect(sheetWires(current, results)).toEqual(expect.arrayContaining([
      { from: source, to: 'answer', name: 'ans' },
      { from: 'plot', to: '#graph', name: '' },
    ]));
    expect(current.find((row) => row.id === 'plot')).toBe(original[4]);
  };

  expect(current.map((row) => row.id)).toEqual(['function', 'value', 'plot', 'scale', 'table', 'answer']);
  assertSheet('scale', 3);
  expect(stack.undo()?.label).toBe('Moved lines');
  expect(stack.canUndo).toBe(false);
  expect(current).toBe(original);
  assertSheet('value', 9);
  stack.redo();
  expect(current).toBe(moved);
  assertSheet('scale', 3);
  expect(moveRows(moved, [3, 4], 5)).toBe(moved);
});

it('changes ans at the insertion point and removes ambiguous dependency tags on duplicate', () => {
  const rows: DocRow[] = [
    { id: 'a', kind: 'expr', text: 'a = 2', color: 0 },
    { id: 'ans', kind: 'expr', text: 'ans + 2', color: 1 },
    { id: 'read', kind: 'expr', text: 'a + ans', color: 3 },
  ];
  const inserted = insertBefore(rows, { id: 'new', kind: 'expr', text: '10', color: 2 }, 'ans');
  const duplicate = insertBefore(rows, { ...rows[0], id: 'copy' }, 'ans');
  const withInsert = evaluateDocument(inserted, settings);
  expect(withInsert.at(-1)?.value).toBe(14);
  expect(sheetWires(inserted, withInsert)).toContainEqual({ from: 'new', to: 'ans', name: 'ans' });
  const withoutInsert = evaluateDocument(rows, settings);
  expect(withoutInsert.at(-1)?.value).toBe(6);
  const withDuplicate = evaluateDocument(duplicate, settings);
  expect(withDuplicate.at(-1)?.error).toBeDefined();
  expect(sheetWires(duplicate, withDuplicate)).not.toContainEqual({ from: 'a', to: 'read', name: 'a' });
});
