import { describe, it, expect } from 'vitest';
import { ansFix, calmWhileTyping, errorFixes, friendlyError, inQuotes, isUnfinished, lineErrorText, lineFixes, percentileFix, thousandsFix, unitFix } from '../src/ui/errortext';
import { isUnit, otherUnit } from '../src/engine/units';
import { cleanSettings, evaluateDocument } from '../src/engine/document';
import { isWarningNote } from '../src/engine/errors';

const errorOf = (text: string) => evaluateDocument([{ id: 'a', kind: 'expr', text }], { deg: false, sample: false, lineNames: false } as never)[0].error ?? '';
const fixes = (text: string) => errorFixes(text, errorOf(text), isUnit);

describe('a line that starts with × ÷ or ^ offers ans', () => {
  it('keeps the error and offers "Use ans × 100"', () => {
    expect(errorOf('*100')).toMatch(/^Unexpected/);
    const f = ansFix('*100', errorOf('*100'))!;
    expect(f.label).toBe('Use ans × 100');
    expect(f.text).toBe('ans*100');
    expect(ansFix('/4', errorOf('/4'))!.label).toBe('Use ans ÷ 4');
    expect(fixes('/ 5 x 3').map((f) => f.text)).toEqual(['ans/ 5 x 3']);
    expect(ansFix('^2', errorOf('^2'))!.text).toBe('ans^2');
  });
  it('leaves + and − alone, since they are signs', () => {
    expect(errorOf('-5')).toBe('');
    expect(ansFix('-5', 'Unexpected "-"')).toBeNull();
    expect(ansFix('+5', 'Unexpected "+"')).toBeNull();
  });
});

describe('unit-looking input gets a convert fix', () => {
  it('turns "5 mi to km" and "5 mi in km" into convert()', () => {
    expect(unitFix('5 mi to km', isUnit)!.text).toBe('convert(5, "mi", "km")');
    expect(unitFix('5 mi in km', isUnit)!.text).toBe('convert(5, "mi", "km")');
    expect(unitFix('1,500 ft to m', isUnit)!.text).toBe('convert(1500, "ft", "m")');
    expect(fixes('5 mi to km')[0].text).toBe('convert(5, "mi", "km")');
    expect(unitFix('5 apples to km', isUnit)).toBeNull();
  });
  it('says plainly that length and time can\'t be added, with no conversion that leaves the seconds', () => {
    expect(lineErrorText('3 m + 2 s', errorOf('3 m + 2 s'), isUnit, otherUnit)).toBe("Length and time can't be added");
    expect(lineErrorText('3 m - 2 kg', errorOf('3 m - 2 kg'), isUnit, otherUnit)).toBe("Length and mass can't be subtracted");
    expect(fixes('3 m + 2 s')).toEqual([]);
    // One kind, or a multiplication, still explains convert().
    expect(lineErrorText('2 m + 3', errorOf('2 m + 3'), isUnit, otherUnit)).toBe('m looks like a unit. Units go in convert(), like convert(2, "m", "ft")');
  });
});

describe('name fixes never swap in an unrelated name', () => {
  it('does not turn mi into min or binomial into binomvar', () => {
    expect(fixes('5 mi').some((f) => f.text.includes('min'))).toBe(false);
    expect(fixes('binomial(10, 0.5, 3)').some((f) => f.text.includes('binomvar'))).toBe(false);
  });
  it('still fixes a real typo', () => {
    expect(fixes('integrl(x^2, x, 0, 1)')[0].text).toBe('integral(x^2, x, 0, 1)');
  });
  it('suggests nothing inside quotes', () => {
    expect(inQuotes('convert(5, "mile', 15)).toBe(true);
    expect(inQuotes('convert(5, "mi", "km")', 21)).toBe(false);
  });
});

import { completions } from '../src/ui/complete';
describe('typing inside quotes', () => {
  it('offers no completions for a unit being typed', () => {
    expect(completions('convert(5, "mi', 14, [{ name: 'min', call: true }, { name: 'mean', call: true }])).toBeNull();
    expect(completions('mi', 2, [{ name: 'min', call: true }])).not.toBeNull();
  });
});

describe('UX round 2 fixes', () => {
  it('never suggests converting a unit to itself, and explains with the fix it offers', () => {
    expect(lineErrorText('10 ft * 3', errorOf('10 ft * 3'), isUnit, otherUnit)).toBe('ft looks like a unit. Units go in convert(), like convert(10, "ft", "m")');
    // A conversion written out in words is worked out, so there's nothing to explain.
    expect(errorOf('5 mi to km')).toBe('');
  });
  it('offers invNorm for percentile with one input between 0 and 1', () => {
    expect(percentileFix('percentile(0.95)', errorOf('percentile(0.95)'))!.text).toBe('invNorm(0.95)');
    expect(fixes('percentile(0.95)')[0].label).toBe('Use invNorm(0.95)');
    expect(percentileFix('percentile(95)', errorOf('percentile(95)'))).toBeNull();
  });
  it('names an unknown word instead of splitting it into letters', () => {
    const r = evaluateDocument([{ id: 'a', kind: 'expr', text: 'total = 5' }, { id: 'b', kind: 'expr', text: 'due = total * tax' }], { deg: false, sample: false, lineNames: false } as never)[1];
    expect(r.error).toMatch(/Unknown name "tax"/);
    expect(r.error).not.toMatch(/depend on x or y|max/);
    expect(friendlyError(r.error!)).toMatch(/tax isn't defined\. Define it on its own line, like tax = 5/);
    // Letters that are all defined still multiply: 2xy graphs in x and y.
    const xy = evaluateDocument([{ id: 'c', kind: 'expr', text: 'y = 2xa' }, { id: 'd', kind: 'expr', text: 'a = 3' }], { deg: false, sample: false, lineNames: false } as never);
    expect(xy[0].error).toBeUndefined();
  });
});

describe('calm while typing', () => {
  it('knows an unfinished line from a wrong one', () => {
    for (const t of ['normalcdf(1,', 'normalcdf()', '2*', 'sqrt(']) expect(isUnfinished(errorOf(t)), t).toBe(true);
    for (const t of ['2**3', 'foo(2)', '5 mi', '1/0)']) expect(isUnfinished(errorOf(t) || 'none'), t).toBe(false);
  });
  it('is calm after the ) of an empty call, however many inputs the function takes', () => {
    for (const t of ['nCr()', 'mean()', 'sin()', 'sqrt()']) expect(calmWhileTyping(t, errorOf(t), t.length), t).toBe(true);
    const own = evaluateDocument([{ id: 'f', kind: 'expr', text: 'f(x) = x^2' }, { id: 'c', kind: 'expr', text: 'f()' }], { deg: false, sample: false, lineNames: false } as never)[1].error!;
    expect(own).toBe('f takes 1 input, got 0');
    expect(calmWhileTyping('f()', own, 3)).toBe(true);
    expect(calmWhileTyping('sin(1, 2)', errorOf('sin(1, 2)'), 9)).toBe(false);
  });
});

describe('numbers side by side (UX round 4)', () => {
  it('warns that 2 3 multiplies, offering 2 * 3 first and 23 second, and changes no answer', async () => {
    const { lineWarnings } = await import('../src/engine/diagnostics');
    const w = (t: string) => lineWarnings(t, { deg: false })[0];
    // One space before each three-digit group groups digits (see battery.test.ts), so 12 000 needs no warning.
    expect(w('12 000')).toBeUndefined();
    expect(w('12  000')).toMatchObject({ fix: '12000', alt: '12 * 000' });
    expect(w('2 3')).toMatchObject({ fix: '2 * 3', alt: '23' });
    expect(w('normalcdf(-1,.5 2)')?.fix).toBe('normalcdf(-1,.5 * 2)');
    expect(lineWarnings('2(3)', { deg: false })).toEqual([]);
    expect(lineWarnings('2x', { deg: false })).toEqual([]);
  });
});

describe('thousands commas and same-kind units (finishing round)', () => {
  it('reads 1,250 as one number, and offers one when its digits are grouped two ways', () => {
    expect(errorOf('price = 1,250')).toBe('');
    expect(fixes('1,250 300')).toMatchObject([{ label: 'Use 1250300', text: '1250300' }]);
    expect(fixes('price = 1,250 300 + 2')[0].text).toBe('price = 1250300 + 2');
    expect(lineErrorText('price = 1,250 300', errorOf('price = 1,250 300'), isUnit, otherUnit)).toBe('This number has both commas and spaces between its digits. Use one or the other.');
    for (const text of ['1,25', '0,500', 'max(1,250 300)', '1,250 + 3, 4']) expect(thousandsFix(text, 'Unexpected ","'), text).toBeNull();
  });
  it('puts 5 ft + 3 in in one unit, keeping both terms', () => {
    expect(fixes('5 ft + 3 in').map((f) => f.text)).toEqual(['5 + convert(3, "in", "ft")']);
    expect(lineErrorText('5 ft + 3 in', errorOf('5 ft + 3 in'), isUnit, otherUnit)).toBe('Put both in one unit: 5 + convert(3, "in", "ft")');
    expect(fixes('5 mi - 3 km').map((f) => f.text)).toEqual(['5 - convert(3, "km", "mi")']);
  });
});

describe('a line that works but likely means something else', () => {
  const last = (settings: object, ...texts: string[]) => {
    const r = evaluateDocument(texts.map((text, i) => ({ id: String(i), kind: 'expr' as const, text })), cleanSettings({ deg: true, ...settings })).at(-1)!;
    return { value: r.value, note: r.notes.find(isWarningNote), fixes: lineFixes(texts.at(-1)!, r, isUnit) };
  };
  const tip = (...texts: string[]) => last({}, 'tip = 18%', 'bill = 84.50', ...texts);

  it('says that a percent held by a name is added as a number, and offers the percent', () => {
    const r = tip('bill + tip');
    expect(r.value).toBe(84.68);
    expect(r.note).toBe('Warning: tip adds 0.18, not 18% of the amount. Multiply by (1 + tip) to add 18%');
    expect(r.fixes).toMatchObject([{ label: 'Use bill × (1 + tip)', text: 'bill * (1 + tip)' }]);
    expect(tip('bill * (1 + tip)')).toEqual({ value: 99.71, note: undefined, fixes: [] });
    expect(tip('84.50 + 18%').value).toBe(99.71);
  });
  it.each([
    ['total = bill - tip', 'total = bill * (1 - tip)'],
    ['bill + 5 + tip', '(bill + 5) * (1 + tip)'],
    ['bill + tip + 5', 'bill * (1 + tip) + 5'],
    ['bill+tip+tip', 'bill * (1 + tip) * (1 + tip)'],
    ['2(bill + tip)', '2(bill * (1 + tip))'],
    ['(bill + 5) + tip', '(bill + 5) * (1 + tip)'],
    ['1,200 + 5 + tip', '(1200 + 5) * (1 + tip)'],
    ['2 1/2 + tip', '2 1/2 * (1 + tip)'],
    ['f(b) = b + tip', 'f(b) = b * (1 + tip)'],
    ['{10, 20} + tip', '{10, 20} * (1 + tip)'],
  ])('rewrites %s as %s, the answer a typed percent gives', (text, fixed) => {
    expect(tip(text).fixes[0].text).toBe(fixed);
    const typed = tip(text.replaceAll('tip', '18%'));
    if (typeof typed.value === 'number') expect(tip(fixed).value).toBeCloseTo(typed.value, 9);
  });
  it('finds the percent through another name, a sign or a line letter', () => {
    expect(last({}, 'tip = 18%', 't = tip', '50 + t').fixes[0].text).toBe('50 * (1 + t)');
    expect(last({}, 'off = -5%', '50 + off').note).toContain('off adds -0.05, not -5%');
    expect(last({}, 'r = 5', 'tax = r%', '50 + tax').note).toContain('not a percent of the amount');
    expect(last({ lineNames: true }, '18%', '50 + A').fixes[0].text).toBe('50 * (1 + A)');
  });
  it('takes a margin of error on a share as the plain number it is', () => {
    const poll = (text: string) => last({}, 'p = 0.52', 'n = 52', 'me = 3%', text);
    for (const text of ['(p - me, p + me)', 'p + me', '0.05 + me', 'n/100 - me']) expect(poll(text), text).toMatchObject({ note: undefined, fixes: [] });
    expect(poll('n + me').fixes[0].text).toBe('n * (1 + me)');
  });
  it('leaves sums of rates, bound names, curves and the As a number setting alone', () => {
    for (const text of ['1 + tip', '1 + tip + tip', 'tip + tip', '5% + tip', 'bill * tip', 'bill + bill * tip', 'f(tip) = 5 + tip', 'sum(5 + tip, tip, 1, 3)', 'bill + tip with tip = 3', 'y = 100x + tip'])
      expect(tip(text), text).toMatchObject({ note: undefined, fixes: [] });
    expect(last({ percentOf: false }, 'tip = 18%', '50 + tip')).toEqual({ value: 50.18, note: undefined, fixes: [] });
    expect(last({}, 'a = b', 'b = a', '50 + a').fixes).toEqual([]);
  });

  it('offers a times sign for an x between two numbers, and still draws the line', () => {
    const r = last({}, '5 x 3');
    expect(r.value).toBeUndefined();
    expect(r.note).toBe('Warning: x is a variable here, so this draws a graph. Use × or * to multiply');
    expect(r.fixes).toMatchObject([{ label: 'Use 5 × 3', text: '5 * 3' }]);
    expect(last({}, '2 1/2 x 4 x 3').fixes[0].text).toBe('2 1/2 * 4 * 3');
    // A name can't hold a graph, so this one is an error with the same fix.
    expect(fixes('area = 5 x 3')).toMatchObject([{ label: 'Use area = 5 × 3', text: 'area = 5 * 3' }]);
  });
  it('leaves an x that is a variable alone', () => {
    for (const text of ['5x', '2 x + 3', 'y = 5 x 3', '5 x', 'x 3', '5x 3', '(5) x 3', 'x = 5 x 3', '5 x y']) expect(last({}, text), text).toMatchObject({ note: undefined, fixes: [] });
  });
});
