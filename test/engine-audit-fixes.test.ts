import { describe, expect, it, vi } from 'vitest';
import { cleanSettings, evaluateDocument, type RowInput } from '../src/engine/document';
import { lineWarnings } from '../src/engine/diagnostics';
import { formatValue } from '../src/engine/format';
import { parse } from '../src/engine/parser';
import { setExactBudget } from '../src/engine/precise';

const evalLines = (texts: string[], settings = cleanSettings({})) =>
  evaluateDocument(texts.map((text, i): RowInput => ({ id: String(i), kind: 'expr', text })), settings);

const val = (texts: string[], settings = cleanSettings({})) => evalLines(texts, settings).at(-1)!.value;

const warns = (src: string) => lineWarnings(src, cleanSettings({}));

describe('engine audit fixes: logic, random, diagnostics, latex, resolve, precise', () => {
  it('treats undefined (NaN) conditions as false in if, and, or, xor, and not', () => {
    expect(val(['if(inf-inf, 1, 2)'])).toBe(2);
    expect(val(['{inf-inf: 1, 2}'])).toBe(2);
    expect(val(['(inf-inf) and 1'])).toBe(0);
    expect(val(['(inf-inf) or 0'])).toBe(0);
    expect(val(['(inf-inf) xor 1'])).toBe(1);
    expect(val(['not(inf-inf)'])).toBe(1);
  });

  it('randInt reaches odd and arbitrary integers past 2^32', () => {
    const odd = val(['max(mod(randInt(0, 2^33 - 1, 200), 2))']);
    expect(odd).toBe(1);
    const mod256 = val(['max(mod(randInt(0, 2^40 - 1, 200), 256))']);
    expect(mod256).toBeGreaterThan(0);
  });

  it('does not treat subtraction after |…| or ⟨…⟩ as a negative base, while keeping |-3^2|', () => {
    expect(warns('|5|-3^2')).toEqual([]);
    expect(warns('2|5|-3^2+1')).toEqual([]);
    expect(warns('⟨1,2⟩-3^2')).toEqual([]);
    const insideAbs = warns('|-3^2|');
    expect(insideAbs).toHaveLength(1);
    expect(insideAbs[0].fix).toBe('|(-3)^2|');
  });

  it('does not offer an unparseable fix for superscript powers like 3²x', () => {
    for (const src of ['3²x', 'e²x', '10²(5)', '2²π']) {
      for (const w of warns(src)) {
        if (w.fix) expect(() => parse(w.fix!)).not.toThrow();
      }
      expect(warns(src)).toEqual([]);
    }
    const caret = warns('3^2x');
    expect(caret).toHaveLength(1);
    expect(caret[0].fix).toBe('3^(2x)');
  });

  it('understands LaTeX ^\\circ degree signs and separates \\sqrt, \\sum, \\int, \\binom, \\lfloor from preceding letters', () => {
    const rad = cleanSettings({ deg: false });
    expect(val(['\\sin 30^\\circ'], rad)).toBeCloseTo(0.5, 12);
    expect(val(['\\sin 30^{\\circ}'], rad)).toBeCloseTo(0.5, 12);
    expect(val(['a = 5', 'a\\sqrt{4}'])).toBe(10);
    expect(val(['a = 5', '\\frac{a\\sqrt{4}}{2}'])).toBe(5);
    expect(val(['a = 2', 'a\\sum_{n=1}^{3}n'])).toBe(12);
    expect(val(['a = 2', 'a\\int_{0}^{1}x dx'])).toBeCloseTo(1, 9);
    expect(val(['a = 2', 'a\\binom{4}{2}'])).toBe(12);
    expect(val(['\\ln\\binom{4}{2}'])).toBeCloseTo(Math.log(6), 12);
    expect(val(['a = 2', 'a\\sqrt[3]{8}'])).toBe(4);
    expect(val(['a = 2', 'a\\lfloor 2.5\\rfloor'])).toBe(4);
    expect(val(['\\sin\\sqrt{4}'], rad)).toBeCloseTo(Math.sin(2), 12);
  });

  it('computes P(1 + r)^t as P * (1 + r)^t when a local parameter shadows a sheet function', () => {
    expect(val(['P(t) = t + 1', 'g(P, r, t) = P(1 + r)^t', 'g(100, 0.05, 2)'])).toBeCloseTo(110.25, 12);
    expect(val(['P(t) = t + 1', 'P(3)^2 with P = 5'])).toBe(45);
  });

  it('negates lists, vectors and matrices at full precision without losing high-precision cancellation', () => {
    const rad = cleanSettings({ deg: false });
    const listRes = evalLines(['-{e^100} + {e^100 + 1}'], rad)[0];
    expect(listRes.value).toEqual({ t: 'list', items: [1] });
    const vecRes = evalLines(['-[e^100, 1] + [e^100 + 1, 1]'], rad)[0];
    expect(vecRes.value).toEqual({ t: 'vector', c: [1, 0] });
    const matRes = evalLines(['-[[e^100, 0], [0, 0]] + [[e^100 + 1, 0], [0, 0]]'], rad)[0];
    expect(matRes.value).toEqual({ t: 'matrix', m: [[1, 0], [0, 0]] });
  });

  it('does not permanently memoize an exact evaluation that timed out', () => {
    const expr = 'sum(1/n, n, 1, 307) - sum(1/n, n, 1, 307) + 1e-20';
    let calls = 0;
    const realNow = Date.now;
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => {
      calls++;
      return realNow() + calls * 60;
    });
    setExactBudget(40);
    try {
      const timed = evalLines([expr])[0];
      expect(timed.precise).toBeUndefined();
    } finally {
      spy.mockRestore();
    }
    const recovered = evalLines([expr])[0];
    expect(recovered.precise).toBeDefined();
    expect(recovered.value).toBeCloseTo(1e-20, 30);
  });

  it('recognizes z = Ax and z = mx + by as 3D surfaces when letters are line names or regression unknowns', () => {
    const withLineNames = evalLines(['3', 'z = Ax'], cleanSettings({ lineNames: true }));
    expect(withLineNames[1].error).toBeUndefined();
    expect(withLineNames[1].spatial?.type).toBe('surface');

    const withFit = evalLines(['x1 = {1, 2, 3}', 'y1 = {3, 5, 7}', 'y1 ~ m x1 + b', 'z = mx + by']);
    expect(withFit[3].error).toBeUndefined();
    expect(withFit[3].spatial?.type).toBe('surface');
  });

  it('keeps table-backed and list-backed regression point graphs separate in the graph cache', () => {
    const tableSheet: RowInput[] = [
      { id: 't', kind: 'table', columns: [{ header: 'x1', cells: ['11', '12', '13'] }, { header: 'y1', cells: ['22', '24', '27'] }] },
      { id: 'f', kind: 'expr', text: 'y1 ~ m x1 + b' },
    ];
    const listSheet: RowInput[] = [
      { id: 'x', kind: 'expr', text: 'x1 = {11, 12, 13}' },
      { id: 'y', kind: 'expr', text: 'y1 = {22, 24, 27}' },
      { id: 'f', kind: 'expr', text: 'y1 ~ m x1 + b' },
    ];
    const s = cleanSettings({});
    const r1 = evaluateDocument(tableSheet, s);
    expect(r1[0].graph.some((g) => g.type === 'points')).toBe(true);
    expect(r1[1].graph.some((g) => g.type === 'points')).toBe(false);

    const r2 = evaluateDocument(listSheet, s);
    expect(r2[2].graph.some((g) => g.type === 'points')).toBe(true);

    // Reverse order with fresh values: lists first, then table.
    const list2: RowInput[] = [
      { id: 'x', kind: 'expr', text: 'x1 = {21, 22, 23}' },
      { id: 'y', kind: 'expr', text: 'y1 = {42, 44, 47}' },
      { id: 'f', kind: 'expr', text: 'y1 ~ m x1 + b' },
    ];
    const table2: RowInput[] = [
      { id: 't', kind: 'table', columns: [{ header: 'x1', cells: ['21', '22', '23'] }, { header: 'y1', cells: ['42', '44', '47'] }] },
      { id: 'f', kind: 'expr', text: 'y1 ~ m x1 + b' },
    ];
    expect(evaluateDocument(list2, s)[2].graph.some((g) => g.type === 'points')).toBe(true);
    const r4 = evaluateDocument(table2, s);
    expect(r4[0].graph.some((g) => g.type === 'points')).toBe(true);
    expect(r4[1].graph.some((g) => g.type === 'points')).toBe(false);
  });

  it('refuses graphing != relations instead of shading one side', () => {
    for (const line of ['y != 2x', '2x != y', 'x != 3', 'x^2 + y^2 != 4']) {
      const r = evalLines([line])[0];
      expect(r.error).toBeTruthy();
      expect(r.graph).toEqual([]);
    }
  });

  it('reports an error when a table formula references another column as a list', () => {
    const rows: RowInput[] = [{
      id: 't',
      kind: 'table',
      columns: [
        { header: 'n', cells: ['1', '2'] },
        { header: 'm', cells: ['3', '4'] },
        { header: 'n*m', cells: [] },
      ],
    }];
    const res = evaluateDocument(rows, cleanSettings({}))[0];
    expect(res.table?.columns[2].error).toBeTruthy();
  });

  it('uses the same rounding tolerance for inequalities as for equality', () => {
    expect(evalLines(['0.1 + 0.2 = 0.3'])[0].truth).toBe(true);
    expect(evalLines(['0.1 + 0.2 > 0.3'])[0].truth).toBe(false);
    expect(evalLines(['0.1 + 0.2 <= 0.3'])[0].truth).toBe(true);
    expect(evalLines(['sqrt(2)^2 <= 2'])[0].truth).toBe(true);
    expect(val(['{0.1 + 0.2 <= 0.3: 1, 0}'])).toBe(1);
  });

  it('solve without a range finds tangent (touching) roots', () => {
    const r1 = val(['solve((3x-1)^2*(x-2)=0)']) as { t: 'list'; items: number[] };
    expect(r1.t).toBe('list');
    expect(r1.items).toHaveLength(2);
    expect(r1.items[0]).toBeCloseTo(1 / 3, 6);
    expect(r1.items[1]).toBeCloseTo(2, 6);

    expect(val(['solve(9x^2-6x+1=0)'])).toBeCloseTo(1 / 3, 6);
  });

  it('exactLog finds exact integer logs of huge powers for non-power-of-two bases', () => {
    expect(val(['floor(log(10^400))'])).toBe(400);
    expect(val(['floor(log_3(3^2000))'])).toBe(2000);
    expect(val(['mod(log_10(10^400), 2)'])).toBe(0);
  });

  it('fixed decimal places do not print unproven bogus digits for large irrational values', () => {
    const fmt2 = (expr: string) => {
      const r = evalLines([expr])[0];
      return formatValue(r.value!, { places: 2, exact: false, percent: false }, r.prob, r.precise);
    };
    // 10^40 * pi and 10^50 * pi are PiRat and should print exact proven digits.
    expect(fmt2('10^40 * pi')).toMatch(/841971\.69$/);
    expect(fmt2('10^50 * pi')).toMatch(/939937510\.58$/);
    // e^90 and 10^40*sqrt(2) are 128-bit balls lacking fractional precision: fall back to proven scientific notation, never wrong .00 digits.
    expect(fmt2('e^90')).not.toMatch(/753972\.00$/);
    expect(fmt2('10^40 * sqrt(2)')).not.toMatch(/980785664\.00$/);
  });

  it('computes beta(a, b) accurately for large arguments', () => {
    expect(val(['beta(10^10, 0.5)'])).toBeCloseTo(1.77245385092767e-5, 14);
    expect(val(['beta(10^8, 0.5)'])).toBeCloseTo(1.77245385312108e-4, 13);
  });

  it('refines adaptive integrals with very small integrands instead of stopping on the first pass', () => {
    const rad = cleanSettings({ deg: false });
    const exactUnit = 0.5 - Math.sin(100) / 200;
    const small = val(['integral(1e-18*sin(50x)^2, x, 0, 1)'], rad) as number;
    expect(small / 1e-18).toBeCloseTo(exactUnit, 9);
    const tiny = val(['integral(6.6e-34*sin(50x)^2, x, 0, 1)'], rad) as number;
    expect(tiny / 6.6e-34).toBeCloseTo(exactUnit, 9);
  });

  it('polyRoots handles high-multiplicity roots, separates distinct close roots, and preserves tiny real roots', () => {
    // High multiplicity: (x-1)^5, (x-1)^6, (x-1)^8
    expect(val(['roots(1,-5,10,-10,5,-1)'])).toBe(1);
    expect(val(['roots(1,-6,15,-20,15,-6,1)'])).toBe(1);
    expect(val(['roots(1,-8,28,-56,70,-56,28,-8,1)'])).toBe(1);

    // Distinct close roots: (x-1)^2 * (x-1.0002)
    const close = val(['roots(1,-3.0002,3.0004,-1.0002)']) as { t: 'list'; items: number[] };
    expect(close.t).toBe('list');
    expect(close.items).toHaveLength(2);
    expect(close.items[0]).toBeCloseTo(1, 7);
    expect(close.items[1]).toBeCloseTo(1.0002, 7);

    // Close distinct eigenvalues
    const eig = val(['eigen([[1,1e-5,0],[1e-5,1,1e-5],[0,1e-5,1]])']) as { t: 'list'; items: number[] };
    expect(eig.t).toBe('list');
    expect(eig.items).toHaveLength(3);
    expect(eig.items[0]).toBeCloseTo(1 - Math.SQRT2 * 1e-5, 10);
    expect(eig.items[1]).toBeCloseTo(1, 10);
    expect(eig.items[2]).toBeCloseTo(1 + Math.SQRT2 * 1e-5, 10);

    // Small real root beside a large one
    const wide = val(['roots(1, -10^8, 1)']) as { t: 'list'; items: number[] };
    expect(wide.t).toBe('list');
    expect(wide.items[0]).toBeCloseTo(1e-8, 15);
    expect(wide.items[1]).toBeCloseTo(1e8, 3);
    const wide2 = val(['roots(1, 10^6, 10^-6)']) as { t: 'list'; items: number[] };
    expect(wide2.items[0]).toBeCloseTo(-1e6, 3);
    expect(wide2.items[1]).toBeCloseTo(-1e-12, 20);
  });
});
