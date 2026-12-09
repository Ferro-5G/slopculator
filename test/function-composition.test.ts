import { describe, expect, it } from 'vitest';
import { cleanSettings, evaluateDocument, type RowInput } from '../src/engine/document';
import { readError } from '../src/engine/errors';

const exprRows = (texts: string[]): RowInput[] => texts.map((text, i) => ({ id: String(i), kind: 'expr', text }));
const settings = cleanSettings({});
const run = (...rows: string[]) => evaluateDocument(exprRows(rows), settings);

describe('user-defined functions', () => {
  it('composes functions with multiple parameters and resolves each local in its own body', () => {
    const results = run('a = 99', 'f(a) = a^2', 'g(x) = f(x + 1)', 'h(a, b) = g(a) + f(b)', 'h(2, 4)', 'a');
    expect(results.map((r) => r.error)).toEqual(Array(6).fill(undefined));
    expect(results[3].defines).toBe('h');
    expect(results[4].value).toBe(25);
    expect(results[5].value).toBe(99);
    const plot = results[2].graph[0];
    expect(plot.type === 'fx' && plot.f(2)).toBe(9);
  });

  it('uses the composed function in calculus, solvers, figures and computed table columns', () => {
    const results = evaluateDocument([
      ...exprRows(['f(t) = t^2', 'g(x) = f(1 + x)', 'deriv(g(x), x, 2)', 'integral(g(x), x, 0, 2)', 'solve(g(x) = 9, x, 0, 4)', 'tangent(g, 2)']),
      { id: 'table', kind: 'table', columns: [{ header: 'a', cells: ['1', '2'] }, { header: 'g(a)', cells: [] }] },
    ], settings);
    expect(results.every((r) => !r.error)).toBe(true);
    expect(results[2].value as number).toBeCloseTo(6, 8);
    expect(results[3].value as number).toBeCloseTo(26 / 3, 8);
    expect(results[4].value).toBe(2);
    expect(results[5].value).toMatchObject({ t: 'record', title: 'y = 6x − 3' });
    expect(results[6].table?.columns[1].values).toEqual([4, 9]);
  });

  it('diagnoses a direct cycle in definitions, direct calls, calculus, solvers and tables', () => {
    const rows = exprRows(['f(x) = f(x)', 'f(1)', 'deriv(f(x), x, 1)', 'integral(f(x), x, 0, 2)', 'solve(f(x) = 1, x, 0, 2)', 'y = f(x)', '2 + 2']);
    const r = evaluateDocument([...rows, { id: 'table', kind: 'table', columns: [
      { header: 'a', cells: ['1'] }, { header: 'f(a)', cells: [] },
    ] }], settings);
    const form = { k: 'functionCycle', path: ['f', 'f'] };
    for (const result of r.slice(0, 6)) expect(readError(result.error ?? '')).toEqual(form);
    expect(r[0].graph).toEqual([]);
    expect(r[5].graph).toEqual([]);
    expect(r[6].value).toBe(4);
    expect(readError(r[7].table?.columns[1].error ?? '')).toEqual(form);
  });

  it('diagnoses a mutual cycle consistently, including on repeated calls', () => {
    const results = run('f(x) = g(x)', 'g(x) = f(x)', 'f(3)', 'g(3)', 'f(7)', '2 + 2');
    for (const result of results.slice(0, -1)) {
      expect(readError(result.error ?? '')).toEqual({ k: 'functionCycle', path: ['f', 'g', 'f'] });
      expect(result.graph).toEqual([]);
    }
    expect(results.at(-1)?.value).toBe(4);
  });

  it('preserves recursion with a stopping case, including mutual recursion', () => {
    const r = run('f(n) = {n < 2: 1, n*f(n - 1)}', 'even(n) = {n = 0: 1, odd(n - 1)}', 'odd(n) = {n = 0: 0, even(n - 1)}', 'f(6)', 'even(6)', 'odd(6)');
    expect(r.slice(3).map((row) => row.value)).toEqual([720, 1, 0]);
  });

  it('distinguishes a long call chain from nested arguments and leaves later calls usable', () => {
    const chain = Array.from({ length: 240 }, (_, i) => i ? `chain${i}(t) = chain${i - 1}(t) + 1` : 'chain0(t) = t').reverse();
    const args = 'f('.repeat(201) + '1' + ')'.repeat(201);
    const r = run(...chain, 'f(t) = t', 'chain239(1)', 'chain10(1)', args).slice(-3);
    expect(readError(r[0].error ?? '')).toEqual({ k: 'functionDepth' });
    expect(r.slice(1).map((row) => row.value)).toEqual([11, 1]);
  });

  it('opens a sheet with several thousand forward function references and bounds graph analysis', () => {
    const chain = Array.from({ length: 5000 }, (_, i) => i ? `chain${i}(x) = chain${i - 1}(x) + 1` : 'chain0(x) = x').reverse();
    const results = run(...chain, 'y = chain4999(x)', 'chain4999(1)', 'chain2(1)');
    for (const i of [0, 5000, 5001]) expect(readError(results[i].error ?? '')).toEqual({ k: 'functionDepth' });
    expect(results[4999].graph[0]).toMatchObject({ type: 'fx' });
    expect(results[5002].value).toBe(3);
  });

  it('reports the declared arity on direct, composed and named function calls', () => {
    const r = run('h(a, b) = a + b', 'h(1)', 'h(1, 2, 3)', 'h(1, 2)', 'tangent(h, 2)', 'g(a) = h(a)');
    for (const [i, got] of [[1, 1], [2, 3], [4, 1], [5, 1]]) {
      expect(readError(r[i].error ?? '')).toEqual({ k: 'arity', name: 'h', inputs: '2', got });
    }
    expect(r[3].value).toBe(3);
  });
});
