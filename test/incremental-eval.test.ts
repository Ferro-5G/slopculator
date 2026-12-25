import { describe, expect, it } from 'vitest';
import {
  cleanSettings,
  evaluateDocument,
  evaluateDraft,
  evaluateFigureParts,
  evaluateParts,
  parseLine,
  type RowInput,
  type RowResult,
} from '../src/engine/document';
import { formatValue, plainValue, type DisplayOpts } from '../src/engine/format';
import * as X from '../src/engine/exact';
import { figureData, figureKind, pairedRows } from '../src/ui/figures';
import { lineToEnter } from '../src/ui/lineedit';
import { withPercentSliders } from '../src/ui/slider';
import { unfoldSteps } from '../src/ui/unfold';

const RAD = cleanSettings({ deg: false });
const DEG = cleanSettings({ deg: true });
const LINE_NAMES = cleanSettings({ deg: false, lineNames: true });
const DEC: DisplayOpts = { places: null, exact: false, percent: false };
const EXACT_OPTS: DisplayOpts = { places: null, exact: true, percent: false };

const exprRows = (texts: string[]): RowInput[] =>
  texts.map((text, i) => ({ id: `r${i}`, kind: 'expr', text }));

function stripFns(r: RowResult | undefined) {
  if (!r) return r;
  return {
    ...r,
    graph: r.graph.map((g) => ('f' in g ? { type: g.type, ineq: g.ineq, sample: g.type === 'implicit' ? g.f(1, 2) : g.f(2) } : g)),
    spatial: r.spatial ? { type: r.spatial.type } : undefined,
  };
}

describe('interactive drag exact-math deferral', () => {
  it('skips exact PreciseState during exact: false and refines to bit-exact results on settle', () => {
    const rows = exprRows([
      'a = 1.23',
      'sin(a)^2 + cos(a)^2 - 1',
      '0.1 + 0.2',
      'normalcdf(-1, 1, 0, 1)',
    ]);

    const fast = evaluateDocument(rows, RAD, { exact: false });
    expect(fast[1].precise).toBeUndefined();
    expect(fast[2].precise).toBeUndefined();
    expect(fast[3].precise).toBeUndefined();
    expect(Math.abs(fast[1].value as number)).toBeLessThan(1e-12);
    expect(fast[2].value as number).toBeCloseTo(0.3, 12);
    expect(fast[3].value as number).toBeCloseTo(0.682689492137, 10);

    // Settling immediately re-evaluates with exact: true and must never reuse the non-exact result.
    const settled = evaluateDocument(rows, RAD);
    expect(settled[1]).not.toBe(fast[1]);
    expect(settled[1].value).toBe(0);
    expect(settled[1].precise).toBeDefined();
    expect(formatValue(settled[1].value!, DEC, settled[1].prob, settled[1].precise)).toBe('0');

    expect(settled[2].precise).toBeDefined();
    expect(formatValue(settled[2].value!, EXACT_OPTS, settled[2].prob, settled[2].precise)).toBe('3/10');
    expect(formatValue(settled[2].value!, DEC, settled[2].prob, settled[2].precise)).toBe('0.3');

    expect(settled[3].precise).toBeDefined();
    expect(formatValue(settled[3].value!, DEC, settled[3].prob, settled[3].precise)).toBe('0.6826894921');
  });

  it('still recovers overflow and edge errors via exact fallback when exact: false', () => {
    const rows = exprRows(['200! / 199!', '1 / (1e16 + 1 - 1e16)']);
    const fast = evaluateDocument(rows, RAD, { exact: false });
    expect(fast[0].error).toBeUndefined();
    expect(fast[0].value).toBe(200);
    expect(fast[1].error).toBeUndefined();
    expect(fast[1].value).toBe(1);
  });
});

describe('evaluateDraft equivalence with evaluateDocument', () => {
  const baseTexts = [
    'a = 3',
    'b = 4',
    'f(x) = x^2 + a',
    'sin(30)',
    'a + b',
  ];

  const cases = [
    '2 + 3 * 4',
    'a + b + f(2)',
    'ans * 2',
    'ans + a',
    'k = a * 5',
    'g(x) = f(x) + b',
    'g(x) = sin(x) + 1',
    'y = a * x + b',
    'z = x^2 + y^2',
    'a = 99', // shadows existing variable -> duplicate error
    'f(x) = x + 1', // shadows existing function -> duplicate error
    'k = k + 1', // self-cycle
    'h(x) = h(x - 1)', // function cycle
    'foo_unknown + 1', // error + typo hint
    '2 +', // parse error
    '# Heading',
    '   ',
    '80 + 15%', // percent rewrite + note
  ];

  it.each(cases)('matches evaluateDocument for appended draft %s', (text) => {
    const rows = exprRows(baseTexts);
    const results = evaluateDocument(rows, DEG);
    const draft: RowInput = { id: '__draft', kind: 'expr', text };
    const got = evaluateDraft(rows, results, DEG, draft);
    const expected = evaluateDocument([...rows, draft], DEG)[rows.length];
    expect(stripFns(got)).toEqual(stripFns(expected));
  });

  it('does not mutate parent session when draft defines a temporary variable or function', () => {
    const rows = exprRows(['a = 5', 'f(x) = x + a']);
    const results = evaluateDocument(rows, RAD);

    const defVarRes = evaluateDraft(rows, results, RAD, { id: '__draft', kind: 'expr', text: 'temp = a * 2' });
    expect(defVarRes.value).toBe(10);
    expect(defVarRes.defines).toBe('temp');

    // Subsequent draft must NOT see `temp` from the previous draft!
    const afterVar = evaluateDraft(rows, results, RAD, { id: '__draft', kind: 'expr', text: 'temp + 1' });
    expect(afterVar.error).toBeDefined();

    const defFnRes = evaluateDraft(rows, results, RAD, { id: '__draft', kind: 'expr', text: 'tmpfn(x) = x^2' });
    expect(defFnRes.defines).toBe('tmpfn');
    const afterFn = evaluateDraft(rows, results, RAD, { id: '__draft', kind: 'expr', text: 'tmpfn(3)' });
    expect(afterFn.error).toBeDefined();
  });

  it('matches evaluateDocument for leading operators via lineToEnter', () => {
    const rows = exprRows(['a = 12', 'a * 2']);
    const results = evaluateDocument(rows, RAD);
    const viaDraft = lineToEnter('/ 4', (text) =>
      evaluateDraft(rows, results, RAD, { id: '__draft', kind: 'expr', text }),
    );
    const viaFull = lineToEnter('/ 4', (text) =>
      evaluateDocument([...rows, { id: '__draft', kind: 'expr', text }], RAD)[rows.length],
    );
    expect(viaDraft.text).toBe('ans/ 4');
    expect(viaDraft.text).toBe(viaFull.text);
    expect(viaDraft.result?.value).toBe(6);
    expect(stripFns(viaDraft.result)).toEqual(stripFns(viaFull.result));

    // With no earlier answer, keeps typed error identically
    const empty: RowInput[] = [];
    const emptyRes = evaluateDocument(empty, RAD);
    const emptyDraft = lineToEnter('/ 4', (text) =>
      evaluateDraft(empty, emptyRes, RAD, { id: '__draft', kind: 'expr', text }),
    );
    const emptyFull = lineToEnter('/ 4', (text) =>
      evaluateDocument([{ id: '__draft', kind: 'expr', text }], RAD)[0],
    );
    expect(emptyDraft.text).toBe('/ 4');
    expect(stripFns(emptyDraft.result)).toEqual(stripFns(emptyFull.result));
  });

  it('falls back cleanly when draft resolves an earlier undefined symbol or inserts mid-sheet', () => {
    const rows = exprRows(['u + 1', 'ab + 2']);
    const results = evaluateDocument(rows, RAD);

    // Draft defines `u` referenced above
    const d1: RowInput = { id: '__draft', kind: 'expr', text: 'u = 7' };
    expect(stripFns(evaluateDraft(rows, results, RAD, d1))).toEqual(
      stripFns(evaluateDocument([...rows, d1], RAD)[2]),
    );

    // Insert in the middle shifts ans
    const rows2 = exprRows(['10', 'ans + 1']);
    const res2 = evaluateDocument(rows2, RAD);
    const mid: RowInput = { id: '__draft', kind: 'expr', text: 'ans * 2' };
    expect(stripFns(evaluateDraft(rows2, res2, RAD, mid, 1))).toEqual(
      stripFns(evaluateDocument([rows2[0], mid, rows2[1]], RAD)[1]),
    );
  });

  it('matches evaluateDocument with lineNames enabled and withPercentSliders', () => {
    const rows = exprRows(['r = 6.5%', '100 * r']);
    const results = withPercentSliders(rows, evaluateDocument(rows, LINE_NAMES));

    for (const text of ['A + B', 'C + 1', 'k = B * 2', 'ans + 1']) {
      const draft: RowInput = { id: '__draft', kind: 'expr', text };
      const got = evaluateDraft(rows, results, LINE_NAMES, draft);
      const expected = evaluateDocument([...rows, draft], LINE_NAMES)[rows.length];
      expect(stripFns(got)).toEqual(stripFns(expected));
    }
  });
});

describe('evaluateParts and evaluateFigureParts session reuse equivalence', () => {
  it('matches fresh evaluation for unfoldSteps and evaluateParts including ans', () => {
    const rows = exprRows([
      'a = 2',
      'b = 3',
      'a + b',
      '(ans + a) * (b + 1) + sin(0)',
    ]);
    const results = evaluateDocument(rows, RAD);

    const nodes = [parseLine('ans + a'), parseLine('b + 1'), parseLine('1 / 0')];
    const reused = evaluateParts(rows, RAD, 3, nodes, results);
    const fresh = evaluateParts(rows.map((r) => ({ ...r })), RAD, 3, nodes);
    expect(reused).toEqual(fresh);

    const uReused = unfoldSteps('(ans + a) * (b + 1) + sin(0)', { rows: rows as any, settings: RAD, id: 'r3', results });
    const uFresh = unfoldSteps('(ans + a) * (b + 1) + sin(0)', { rows: rows.map((r) => ({ ...r })) as any, settings: RAD, id: 'r3' });
    expect(uReused).toEqual(uFresh);
  });

  it('matches fresh evaluation for figureData, evaluateFigureParts, figureKind, and pairedRows', () => {
    const rows = exprRows([
      'f(x) = x^2 + 1',
      'xs = {1, 2, 3, 4}',
      'ys = {2, 4, 6, 8}',
      'unitcircle(30)',
      'tangent(f, 2)',
      'riemann(f, 0, 2, 4)',
      'normalcdf(-1, 1, 0, 1)',
      '[[1, 2], [3, 4]]',
      'linreg(xs, ys)',
    ]);
    const results = evaluateDocument(rows, DEG);
    const paired = pairedRows(rows as any, results);
    expect(paired.has('r1')).toBe(true);
    expect(paired.has('r2')).toBe(true);

    expect(figureKind('unitcircle(30)', results[3])).toBe('unit-circle');
    expect(figureKind('tangent(f, 2)', results[4])).toBe('tangent');
    expect(figureKind('riemann(f, 0, 2, 4)', results[5])).toBe('riemann');
    expect(figureKind('normalcdf(-1, 1, 0, 1)', results[6])).toBe('normal');
    expect(figureKind('[[1, 2], [3, 4]]', results[7])).toBe('matrix');
    expect(figureKind('linreg(xs, ys)', results[8])).toBe('pairs');
    expect(figureKind('xs = {1, 2, 3, 4}', results[1], paired.has('r1'))).toBeNull();

    for (const idx of [3, 4, 5, 6, 7, 8]) {
      const d1 = figureData({ rows: rows as any, results, settings: DEG, id: rows[idx].id });
      const freshRows = rows.map((r) => ({ ...r }));
      const freshRes = evaluateDocument(freshRows, DEG);
      const d2 = figureData({ rows: freshRows as any, results: freshRes, settings: DEG, id: freshRows[idx].id });
      expect(d1?.kind).toBe(d2?.kind);
      if (d1?.kind === 'tangent' && d2?.kind === 'tangent') {
        expect(d1.f(2)).toBeCloseTo(d2.f(2), 12);
        expect(d1.df(2)).toBeCloseTo(d2.df(2), 8);
      }
      if (d1?.kind === 'riemann' && d2?.kind === 'riemann') {
        expect(d1.sum).toBeCloseTo(d2.sum, 12);
        expect(d1.integral).toBeCloseTo(d2.integral!, 8);
      }
    }

    // In-place mutation of rows invalidates cached session cleanly
    const mutable = exprRows(['a = 5', 'a + 1']);
    const rBefore = evaluateDocument(mutable, RAD);
    expect(evaluateParts(mutable, RAD, 1, [parseLine('a + 1')], rBefore)[0]).toMatchObject({ value: 6 });
    mutable[0] = { id: 'r0', kind: 'expr', text: 'a = 10' };
    expect(evaluateParts(mutable, RAD, 1, [parseLine('a + 1')], rBefore)[0]).toMatchObject({ value: 11 });
    const figMut = evaluateFigureParts(mutable, RAD, 1, [parseLine('a * 2')], [], rBefore);
    expect(figMut.parts[0]).toMatchObject({ value: 20 });
  });
});

describe('RowResult structural sharing', () => {
  it('reuses exact RowResult object references for unchanged rows on single-row edit', () => {
    const rows: RowInput[] = Array.from({ length: 100 }, (_, i) => ({
      id: `row_${i}`,
      kind: 'expr',
      text: i === 0 ? 'a = 2' : i === 99 ? 'tail = 10' : `v_${i} = a + ${i}`,
    }));
    const prev = evaluateDocument(rows, RAD);
    const nextRows = rows.slice();
    nextRows[99] = { id: 'row_99', kind: 'expr', text: 'tail = 11' };
    const next = evaluateDocument(nextRows, RAD);

    let reused = 0;
    for (let i = 0; i < 99; i++) {
      if (next[i] === prev[i]) reused++;
    }
    expect(reused).toBe(99);
    expect(next[99]).not.toBe(prev[99]);
    expect(next[99].value).toBe(11);
  });

  it('invalidates dependents and settings changes while keeping unrelated rows shared', () => {
    const rows = exprRows(['a = 2', 'b = a * 3', 'c = 10', 'd = c + 5']);
    const r1 = evaluateDocument(rows, RAD);

    const rows2 = rows.slice();
    rows2[0] = { id: 'r0', kind: 'expr', text: 'a = 4' };
    const r2 = evaluateDocument(rows2, RAD);

    expect(r2[0]).not.toBe(r1[0]);
    expect(r2[1]).not.toBe(r1[1]);
    expect(r2[1].value).toBe(12);
    expect(r2[2]).toBe(r1[2]);
    expect(r2[3]).toBe(r1[3]);

    // Changing angle mode invalidates trig rows
    const trigRows = exprRows(['sin(30)']);
    const degRes = evaluateDocument(trigRows, DEG);
    const radRes = evaluateDocument(trigRows, RAD);
    expect(radRes[0]).not.toBe(degRes[0]);
    expect(degRes[0].value).toBe(0.5);
    expect(radRes[0].value as number).toBeCloseTo(Math.sin(30), 12);
  });

  it('never serves stale errors when a nearby variable name is added (typo suggestions)', () => {
    const r1 = evaluateDocument(exprRows(['foo_bar', 'other = 1']), RAD);
    const r2 = evaluateDocument(exprRows(['foo_bar', 'foo_baz = 1']), RAD);
    expect(r1[0].error).not.toBe(r2[0].error);
    expect(r2[0].error).toContain('foo_baz');
  });

  it('never serves stale results for dist.cdf bounds or ans chains', () => {
    const rows: RowInput[] = [
      { id: 'r0', kind: 'expr', text: 'lo = 0' },
      { id: 'r1', kind: 'expr', text: 'normal(0, 1)', dist: { cdf: true, min: 'lo', max: '1' } },
      { id: 'r2', kind: 'expr', text: '5' },
      { id: 'r3', kind: 'expr', text: 'ans + 1' },
    ];
    const r1 = evaluateDocument(rows, RAD);
    const rows2: RowInput[] = [
      { id: 'r0', kind: 'expr', text: 'lo = -1' },
      rows[1],
      { id: 'r2', kind: 'expr', text: '8' },
      rows[3],
    ];
    const r2 = evaluateDocument(rows2, RAD);
    expect(r2[1].distProb).not.toBeCloseTo(r1[1].distProb!, 3);
    expect(r2[3].value).toBe(9);
  });
});

describe('format.ts fast path bit-exact equivalence', () => {
  it('matches exact autoString bit-for-bit across rationals, safe integers, and real balls', () => {
    const exprs = [
      '0.1 + 0.2',
      '1e15 + 0.1',
      '10^20 + 0.5',
      '2^40',
      '-2^40',
      '9007199254740991',
      '1/7 + 3/4',
      '24.99 * 0.0825',
      'sqrt(2)',
      'pi',
      'normalcdf(-1, 1, 0, 1)',
      ...Array.from({ length: 80 }, (_, i) => `sin(${(i + 1) * 0.17}) + ln(${i + 2})`),
    ];
    const res = evaluateDocument(exprRows(exprs), RAD);
    for (const r of res) {
      if (typeof r.value !== 'number' || !r.precise || !('k' in r.precise)) continue;
      expect(plainValue(r.value, DEC, r.prob, r.precise)).toBe(X.autoString(r.precise, X.DIGITS.fullSig, false));
      const expectedScreen = X.autoString(r.precise, 10, false);
      const gotScreen = formatValue(r.value, DEC, r.prob, r.precise).replaceAll('−', '-');
      if (!expectedScreen.includes('E')) {
        expect(gotScreen).toBe(expectedScreen);
      }
    }
  });
});
