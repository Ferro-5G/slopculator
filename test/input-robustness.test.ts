import { describe, expect, it } from 'vitest';
import { parseWebSheet } from '../src/app/store';
import { cleanSettings, evaluateDocument } from '../src/engine/document';
import { CalcError, readError } from '../src/engine/errors';
import * as X from '../src/engine/exact';
import { plainValue } from '../src/engine/format';
import { parse, parseSpanned } from '../src/engine/parser';
import * as R from '../src/engine/real';
import { composerRuns } from '../src/ui/composerline';
import { sheetStore } from '../src/ui/document';
import { figureKind, sceneSvg } from '../src/ui/figures';
import { linkLines, readLinkQueries } from '../src/ui/links';
import { prettyText } from '../src/ui/typeset';

const names = ['__proto__', 'constructor', 'prototype', 'toString', 'valueOf', 'hasOwnProperty'];
const evaluate = (...lines: string[]) => evaluateDocument(
  lines.map((text, i) => ({ kind: 'expr', id: String(i), text })),
  cleanSettings({}),
);

describe('calculator input limits', () => {
  it.each(names)('keeps %s as a calculator name and as plain composer text', (name) => {
    expect(readError(evaluate(name)[0].error!)).toMatchObject({ k: 'unknown', name });
    expect(evaluate(`${name} = 2`, `${name} + 1`)[1].value).toBe(3);
    expect(evaluate(`${name}(a, b, c, d) = a + b + c + d`, `${name}(1, 2, 3, 4)`)[1].value).toBe(10);
    expect(composerRuns(name).map((r) => r.s)).toEqual([name]);
    expect(figureKind(`${name}(1)`)).toBeNull();
    expect(prettyText(`${name}(1, b, 3, 4)`)).toContain(name);
  });

  it.each([
    '('.repeat(1000) + '1' + ')'.repeat(1000),
    '['.repeat(1000) + '1' + ']'.repeat(1000),
    '{'.repeat(1000) + '1' + '}'.repeat(1000),
    '-'.repeat(1000) + '1',
    'sin('.repeat(1000) + '1' + ')'.repeat(1000),
    '\\sqrt{'.repeat(1000) + '1' + '}'.repeat(1000),
    '1+'.repeat(1000) + '1',
    '1+'.repeat(25_000) + '1',
  ].map((line, i) => [i, line] as const))('bounds parser and evaluator work for case %d', (_i, line) => {
    const started = performance.now();
    for (const read of [parse, parseSpanned]) expect(() => read(line)).toThrow(CalcError);
    expect(readError(evaluate(line)[0].error!)).toEqual({ k: 'tooBig' });
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('counts a sequence across the largest consecutive integers exactly once', () => {
    const [seq, sum, singleton] = evaluate('seq(1, k, 9007199254740990, 9007199254740991)', 'sum(1, k, 9007199254740990, 9007199254740991)', 'seq(1, k, 9007199254740992, 9007199254740992)');
    expect(seq.value).toEqual({ t: 'list', items: [1, 1] });
    expect(sum.value).toBe(2);
    expect(singleton.value).toEqual({ t: 'list', items: [1] });
  });

  it('evaluates long identifiers without searching them for spelling suggestions', () => {
    const name = 'sample'.repeat(1000);
    const started = performance.now();
    const [, defined, unknown] = evaluate(`${name}y = 2`, `${name}y + 1`, name);
    expect(defined.value).toBe(3);
    expect(readError(unknown.error!)).toMatchObject({ k: 'unknown', name, hint: null });
    expect(performance.now() - started).toBeLessThan(500);
  });

  it.each([['\u200b', 'U+200B'], ['\ud800', 'U+D800'], ['\0', 'U+0000'], ['\u0001', 'U+0001']])(
    'reports the code point of a character that cannot appear in an expression',
    (character, code) => {
      expect(readError(evaluate(`1${character}2`)[0].error!)).toEqual({ k: 'unexpectedChar', character: code });
      expect(evaluate(`"${character}"`)[0].value).toEqual({ t: 'text', s: character });
    },
  );

  it('keeps valid wide expressions and bounds powers, factorials and allocations', () => {
    const started = performance.now();
    const display = { places: null, exact: false, percent: false };
    expect(evaluate(`sum({${Array(300).fill(1).join(',')}})`)[0].value).toBe(300);
    for (const [input, expected] of [['2^(2^30)', 'inf'], ['9^9^9', 'inf'], ['(1/3)^100000', '7.49079710127E-47713']]) {
      const row = evaluate(input)[0];
      expect(row.error).toBeUndefined();
      expect(plainValue(row.value!, display, false, row.precise)).toBe(expected);
    }
    expect(evaluate('zeros(10000,10000)')[0].value).toBe(-1);
    for (const input of ['1000000!', 'nCr(1000000,500000)', 'nPr(1e10000,4)',
      'hilbert(10000)', '[1...1000000000]', 'repeat({1,2},1000000000)',
      'len(join(repeat(1,600000),repeat(2,600000)))', 'len(repeat({repeat(1,2000)},1000))']) {
      const row = evaluate(input)[0];
      expect(row.error, input).toBeTruthy();
      expect(readError(row.error!).k, input).toBe('other');
    }
    expect(performance.now() - started).toBeLessThan(1200);
  });

  it('reduces exact operands before multiplying and keeps near-limit ball precision bounded', () => {
    const large = 1n << 65_470n;
    const q = X.rat(1n, large + 1n);
    expect(X.add(q, q, 128)).toEqual(X.rat(2n, large + 1n));
    expect(X.mul(q, X.rat(large + 1n), 128)).toEqual(X.ONE);
    expect(() => X.multiplyInt(large, large)).toThrow(X.Undecided);
    const b = R.fromRat(large, large + 1n, 128);
    expect(X.toNumber(X.real(b))).toBe(1);
    expect([R.bitLength(b.m), R.bitLength(b.r)]).toEqual([128, 2]);
    expect(X.toNumber(X.real(R.ln({ m: 1n, e: -70_000, r: 0n }, 128)))).toBeCloseTo(-70_000 * Math.LN2, 10);
  });
});

describe('sheet and link text', () => {
  it('keeps known fields and treats reserved keys, table headers and IDs as data', () => {
    const before = Object.getOwnPropertyDescriptors(Object.prototype);
    const extra = Object.fromEntries(names.map((name) => [name, 'ordinary text']));
    const label = '<sample> & "+"';
    const raw = {
      ...extra,
      rows: [
        { ...extra, id: '__proto__', kind: 'expr', text: `# ${label}`, note: label },
        { ...extra, id: 'constructor', kind: 'table', columns: [{ ...extra, header: 'hasOwnProperty', cells: [label, 7, {}] }] },
      ],
      settings: { ...extra, deg: false },
      display: { ...extra, places: 3 },
      ui: { ...extra, contrast: true },
    };
    const sheet = parseWebSheet(JSON.stringify(raw))?.doc;
    expect(sheet?.rows).toEqual([
      { id: '__proto__', kind: 'expr', text: `# ${label}`, note: label, color: 0 },
      { id: 'constructor', kind: 'table', columns: [{ header: 'hasOwnProperty', cells: [label, '7', ''] }], color: 1 },
    ]);
    expect(sheet?.settings).toEqual({ ...cleanSettings({}), deg: false });
    expect(sheet?.display).toEqual({ places: 3, exact: false, percent: false });
    expect(sheet?.ui).toEqual({ contrast: true });
    const storage = {
      getItem: () => JSON.stringify(names.map((name) => ({ ...extra, name, savedAt: 7, doc: raw }))),
      setItem() {},
      removeItem() {},
    };
    expect(sheetStore(storage, 'sheets', (doc) => parseWebSheet(JSON.stringify(doc))?.doc).load())
      .toEqual(names.map((name) => ({ name, savedAt: 7, doc: sheet })));
    expect(Object.getOwnPropertyDescriptors(Object.prototype)).toEqual(before);
  });

  it('decodes a bounded link once and preserves angle brackets and punctuation as text', () => {
    const heading = '# <sample> & + ? %';
    const query = readLinkQueries(`#other=ignored&q=__proto__%20%3D%202&%71=${encodeURIComponent(heading)}&q=%ED%A0%80&q=%252B`);
    expect(query).toEqual({ lines: ['__proto__ = 2', heading, '%2B'], malformed: 1, oversized: false });
    expect(linkLines(query!.lines).lines).toEqual(query!.lines);
  });

  it('keeps punctuation-bearing row IDs distinct in figure clip paths', () => {
    const scene = { panes: [{ x: 0, y: 0, w: 100, h: 100 }], marks: [] };
    const clip = (id: string) => /<clipPath id="([^"]+)"/.exec(sceneSvg(id, scene))?.[1];
    const ids = ['a/b', 'a.b', 'a_2f_b', 'a!b'].map(clip);
    expect(ids).not.toContain(undefined);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
