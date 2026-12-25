import { describe, expect, it } from 'vitest';
import { expressionLink, LINK_LINE_LENGTH_MAX, LINK_LINES_MAX, linkLines, readLinkQueries, sheetNames, sheetProtectedNames } from '../src/ui/links';
import { cleanSettings, evaluateDocument, type RowInput } from '../src/engine/document';

describe('lines a link adds', () => {
  it('keeps every short line in order and skips blank ones', () => {
    expect(linkLines(['normalcdf(-inf,-2.5)', ' ', 'zscore(180,280,40)'])).toEqual({ lines: ['normalcdf(-inf,-2.5)', 'zscore(180,280,40)'], dropped: 0, clashes: [] });
  });

  it('leaves out lines past the count and length limits, and says how many', () => {
    // A link with a thousand lines froze the tab for 17 s; one 50,000-character line, for 8 s on every load.
    const many = Array.from({ length: LINK_LINES_MAX + 5 }, (_, k) => String(k));
    expect(linkLines(many)).toEqual({ lines: many.slice(0, LINK_LINES_MAX), dropped: 5, clashes: [] });
    const long = '1'.repeat(LINK_LINE_LENGTH_MAX + 1);
    expect(linkLines(['1+1', long])).toEqual({ lines: ['1+1'], dropped: 1, clashes: [] });
  });

  it('leaves out lines that would redefine a built-in or a name the sheet defines, and names them', () => {
    // sqrt(t) = t*100 from a link changed every sqrt already on the sheet, and a second rate = … broke both lines.
    const rows: RowInput[] = [
      { id: 'a', kind: 'expr', text: 'rate = 0.05' },
      { id: 'b', kind: 'expr', text: 'g(t) = t + 1' },
      { id: 'c', kind: 'expr', text: 'y = 2x' },
      { id: 'd', kind: 'table', columns: [{ header: 'n', cells: ['1'] }] },
    ];
    const taken = sheetNames(rows);
    expect([...taken].sort()).toEqual(['g', 'n', 'rate']);
    const got = linkLines(['sqrt(t) = t*100', 'rate = 0.07', 'g(x) = 0', 'n = 3', 'y = x + 1', 'k = 2', 'k + rate'], taken);
    expect(got).toEqual({ lines: ['y = x + 1', 'k = 2', 'k + rate'], dropped: 0, clashes: ['sqrt', 'rate', 'g', 'n'] });
  });

  it('counts the letters of the sheet\'s lines as taken when line letters are on', () => {
    // With rows 5 and A + 1, a link's A = 100 took line 1's letter and turned the answer 6 into 101.
    const rows: RowInput[] = [{ id: 'a', kind: 'expr', text: '5' }, { id: 'b', kind: 'expr', text: 'A + 1' }];
    expect(linkLines(['A = 100', 'k = 3'], sheetNames(rows, true)).clashes).toEqual(['A']);
    expect(linkLines(['A = 100'], sheetNames(rows, false)).clashes).toEqual([]);
  });
});

it('keeps usable queries, counts malformed encodings and refuses oversized links', () => {
  expect(readLinkQueries('#other=2')).toBeNull();
  expect(readLinkQueries('#q')).toEqual({ lines: [''], malformed: 0, oversized: false });
  expect(readLinkQueries('#q=&q=1%2B2&%71=3+%2B+4&q=%ff&q=%xyz'))
    .toEqual({ lines: ['', '1+2', '3 + 4'], malformed: 2, oversized: false });
  expect(readLinkQueries('#q=' + '1'.repeat(1_000_000))).toEqual({ lines: [], malformed: 0, oversized: true });
  expect(linkLines(['alpha = 1', 'α = 2', 'α + 1'])).toEqual({ lines: ['alpha = 1', 'α + 1'], dropped: 0, clashes: ['α'] });
});

it('keeps legacy space encoding and Unicode math beside unknown and truncated parameters', () => {
  const math = 'π × √(4) − ½ + 2';
  expect(readLinkQueries(`#version=20&q=2+%2B+2&future=%ZZ&%71=${encodeURIComponent(math)}&q=%E2%88&q=%`))
    .toEqual({ lines: ['2 + 2', math], malformed: 2, oversized: false });
});

it('stops decoding share links once LINK_LINES_MAX usable lines or bounded junk params are read', () => {
  const manyValid = '#' + Array.from({ length: 10_000 }, (_, i) => `q=${i}`).join('&');
  const got = readLinkQueries(manyValid);
  expect(got).toEqual({
    lines: Array.from({ length: LINK_LINES_MAX }, (_, i) => String(i)),
    malformed: 0,
    oversized: false,
  });
  const manyBlank = '#' + Array.from({ length: 2_000 }, () => 'q=').join('&');
  const blanks = readLinkQueries(manyBlank);
  expect(blanks?.lines.length).toBeLessThanOrEqual(LINK_LINES_MAX * 4);
  expect(blanks?.oversized).toBe(false);
});

describe("a sheet's own share link", () => {
  const rowsOf = (texts: string[]): RowInput[] => texts.map((text, i) => ({ id: `r${i}`, kind: 'expr', text }));
  const answers = (rows: RowInput[]) => evaluateDocument(rows, cleanSettings({ deg: true })).map((r) => ({ value: r.value, error: r.error, graph: r.graph.map((g) => g.type) }));
  /** What opening the sheet's link adds to another sheet, as App.tsx does it. */
  const opened = (texts: string[], onto: string[] = []) => {
    const link = expressionLink(rowsOf(texts));
    if ('message' in link) throw new Error(link.message);
    return linkLines(readLinkQueries(new URL(link.url).hash)!.lines, sheetProtectedNames(rowsOf(onto)));
  };

  it.each(['total', 'mean', 'log'])('keeps a variable named %s', (name) => {
    const texts = ['subtotal = 40', 'tax = 2.5', `${name} = subtotal + tax`, `${name} * 2`];
    const before = answers(rowsOf(texts));
    expect(before.map((r) => r.value)).toEqual([40, 2.5, 42.5, 85]);
    const got = opened(texts);
    expect(got).toEqual({ lines: texts, dropped: 0, clashes: [] });
    expect(answers(rowsOf(got.lines))).toEqual(before);
  });
  it('keeps a redefined function, a mixed number, a comma and a conversion', () => {
    const texts = ['sqrt(t) = t*100', 'sqrt(4)', 'income = 3,400', 'income * 2 1/4', '5 ft 11 in to cm', 'y = income x'];
    const got = opened(texts);
    expect(got.lines).toEqual(texts);
    expect(answers(rowsOf(got.lines))).toEqual(answers(rowsOf(texts)));
  });
  it('adds total to a sheet with lines of its own, unless they read or define it', () => {
    const texts = ['total = 40 + 2', 'total / 2'];
    expect(opened(texts, ['a = 3', 'a + 1']).lines).toEqual(texts);
    // total = 42 would turn total({1, 2}) from 3 into a list.
    expect(opened(texts, ['total({1, 2})']).clashes).toEqual(['total']);
    expect(opened(texts, ['total = 5']).clashes).toEqual(['total']);
  });
  it("doesn't take a function's own input for a built-in the sheet reads", () => {
    const texts = ['total = 40 + 2', 'total / 2'];
    expect(opened(texts, ['f(total) = total + 1', 'f(3)'])).toEqual({ lines: texts, dropped: 0, clashes: [] });
    expect(opened(texts, ['f(t) = total({t, 1})']).clashes).toEqual(['total']);
    expect(opened(['mean = 5'], ['f(total) = total + mean({1, total})']).clashes).toEqual(['mean']);
  });
  it('protects the functions behind signs and words, and a line that is still being typed', () => {
    for (const [name, line] of [['sqrt', '√16'], ['convert', '5 mi to km'], ['mean', 'mean({1, 2'], ['log', 'log2(8)'], ['sum', '∑_{n=1}^{3} n']])
      expect(opened([`${name} = 5`], [line]).clashes, line).toEqual([name]);
    expect(opened(['mean = 5'], ['# mean of the week']).clashes).toEqual([]);
  });
});
