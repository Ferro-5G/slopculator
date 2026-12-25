import { describe, expect, it } from 'vitest';
import { dataListSummary, evaluateBuilderPreview, parseListItems } from '../src/ui/builders';

const S = { deg: false, complex: false, sample: false };
const D = { places: null, exact: false, percent: false };
const rows = [
  { id: 'a', kind: 'expr' as const, text: '2' },
  { id: 'b', kind: 'expr' as const, text: '100' },
];

describe('a builder preview', () => {
  it('reads ans where Insert will put the line: after the active line, not at the end of the sheet', () => {
    expect(evaluateBuilderPreview('ans + 1', rows, S, D, 'a').answer).toBe('3');
    expect(evaluateBuilderPreview('ans + 1', rows, S, D).answer).toBe('101');
  });

  it('works a data list out once, so an ans in it is the line above for the mean and the spread alike', () => {
    const summary = dataListSummary('ans, 2', [{ id: 'x', kind: 'expr' as const, text: '10' }], S, D, 'x');
    expect(summary).toMatch(/x̄ = 6\b/);
    expect(summary).toMatch(/s = 5\.65/);
  });

  it('takes the place of an empty active line', () => {
    const withBlank = [rows[0], { id: 'blank', kind: 'expr' as const, text: '' }, rows[1]];
    expect(evaluateBuilderPreview('ans + 1', withBlank, S, D, 'blank').answer).toBe('3');
  });
});

describe('parseListItems thin-space grouping', () => {
  it('keeps grouped integers and decimals intact while splitting malformed groups', () => {
    expect(parseListItems('1\u2009234 5\u202f678.901\u20092 -12\u00a0345e3')).toEqual([
      '1\u2009234',
      '5\u202f678.901\u20092',
      '-12\u00a0345e3',
    ]);
    expect(parseListItems('1234\u2009567')).toEqual(['1234', '567']);
    expect(parseListItems('1\u200923')).toEqual(['1', '23']);
    expect(parseListItems('1.2345\u2009678')).toEqual(['1.2345', '678']);
    expect(parseListItems('.123\u200945')).toEqual(['.123\u200945']);
  });

  it('handles 5,000 thin-space grouped items cleanly', () => {
    const raw = Array.from({ length: 5000 }, (_, i) => `${(i % 999) + 1}\u2009234`).join(' ');
    const items = parseListItems(raw);
    expect(items).toHaveLength(5000);
    expect(items[0]).toBe('1\u2009234');
    expect(items[4999]).toBe('5\u2009234');
  });
});
