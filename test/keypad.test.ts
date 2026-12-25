import { describe, it, expect } from 'vitest';
import { DIV, keyLines, LABEL_MIN, PAD, PAD_TOP, padRows, padTop, PANELS, keyLegend, legendText, textFits, type Key } from '../src/ui/keypad';
import { BUILTINS } from '../src/engine/builtins';

const labels = (r: Key[]) => r.map((k) => k.label).join(' ');
// What a key does, spaces aside: , and = type no spaces now (round 4 of the UX), and are the same keys as ever.
const does = (k: { action?: string; ins?: string; label: string }) => (k.action ? `action:${k.action}` : (k.ins ?? k.label).trim());
/** Every key of the pad, its top row included. */
const ALL_PAD = [...PAD_TOP, ...PAD.flat()];

describe('the number pad', () => {
  it('mirrors for a left hand group by group: operators down the left edge, order kept inside each group', () => {
    const rows = padRows(true);
    expect(rows.map(labels)).toEqual(['× 7 8 9 π e', '− 4 5 6 , =', '+ 1 2 3 ans x', '⌫ 0 . ← →']);
    expect(labels(padTop(true))).toBe('÷ ( ) % xʸ √');
    expect(padTop(false)).toBe(PAD_TOP);
    expect(padRows(false)).toBe(PAD);
    for (let i = 0; i < PAD.length; i++) expect([...rows[i]].sort((a, b) => a.label.localeCompare(b.label))).toEqual([...PAD[i]].sort((a, b) => a.label.localeCompare(b.label)));
  });
});

describe('bank rows', () => {

  it('no bank key repeats a pad key, = included, or ÷; only x, π, e and %, which the pad took from the banks, are on both', () => {
    const shared = new Set(['x', 'π', 'e', '%']);
    const pad = new Set(ALL_PAD.map(does).filter((d) => !shared.has(d)));
    expect(pad.has('=')).toBe(true);
    expect(pad.has(does(DIV))).toBe(true);
    for (const d of shared) expect(ALL_PAD.some((k) => does(k) === d), d).toBe(true);
    for (const p of PANELS) for (const k of p.keys) expect(pad.has(does(k)), `${p.name}: ${k.label}`).toBe(false);
  });

  it('no key repeats within a bank', () => {
    for (const p of PANELS) {
      const seen = p.keys.map(does);
      expect(new Set(seen).size, `${p.name}: ${seen.join(' ')}`).toBe(seen.length);
    }
  });



  it('each bank shows its hero keys in its first three columns, before any sliding', () => {
    for (const p of PANELS) {
      const first = new Set(p.keys.slice(0, 6));
      for (const k of p.keys) if (k.tone === 'hero') expect(first.has(k), `${p.name}: ${k.label}`).toBe(true);
    }
  });

  it('each function bank has at least one hero key, and no more than four', () => {
    for (const p of PANELS.slice(1)) {
      const heroes = p.keys.filter((k) => k.tone === 'hero').length;
      expect(heroes, p.name).toBeGreaterThanOrEqual(1);
      expect(heroes, p.name).toBeLessThanOrEqual(4);
    }
  });



  it('every function has one home: no function key is on two banks', () => {
    const home = new Map<string, string>();
    for (const p of PANELS)
      for (const k of p.keys) {
        const m = /^([A-Za-z_]\w*)\(/.exec(k.ins ?? '');
        if (!m || (k.tone !== 'fn' && k.tone !== 'hero')) continue;
        expect(home.get(m[1]), `${m[1]} is on ${home.get(m[1])} and ${p.name}`).toBeUndefined();
        home.set(m[1], p.name);
      }
    for (const f of ['sin', 'cos', 'tan']) expect(home.get(f)).toBe('Trig');
    const basic = new Set(PANELS[0].keys.map(does));
    for (const p of PANELS.slice(1)) for (const k of p.keys) if (['^-1', '!'].includes(does(k)) && p.name !== 'Matrix') expect(basic.has(does(k)) ? p.name : '', k.label).toBe('');
  });



  it('every function key explains itself and names a real function', () => {
    for (const p of PANELS)
      for (const k of p.keys) {
        // Only function keys; "f(x) = " on the Graph bank is a template, not a call.
        if (k.tone !== 'fn' && k.tone !== 'hero') continue;
        const m = /^([A-Za-z_]\w*)\(/.exec(k.ins ?? '');
        if (m) {
          expect(BUILTINS[m[1]], `${p.name}: ${k.label} → ${m[1]}`).toBeDefined();
          expect(k.title, `${p.name}: ${k.label} has no help text`).toBeTruthy();
        }
      }
  });

  it('sub-labels stay short enough to fit under a key', () => {
    for (const k of [...PAD.flat(), ...PANELS.flatMap((p) => p.keys)]) if (k.sub) expect(k.sub.length, k.label).toBeLessThanOrEqual(15);
  });
});

describe('readable bank labels', () => {

  it('a key\'s face names it in words, broken between words, never inside one', () => {
    expect(keyLegend('normaldist')).toEqual(['normal', 'curve']);
    expect(keyLegend('invNorm')).toEqual(['invNorm']);
    expect(legendText('invNorm')).toBe('invNorm');
    // Every key on every bank: at most two lines, no underscore, and every line about fits the narrowest key it's drawn
    // on (55 px on a 375 phone or a 1440 desktop, less its padding) at LABEL_MIN in the condensed face the stylesheets
    // fall back to. textFits is a rough sum; the e2e checks every key's real width in the browser.
    for (const p of PANELS) for (const k of p.keys) {
      const lines = keyLegend(k.label);
      expect(lines.length >= 1 && lines.length <= 2, k.label).toBe(true);
      for (const l of lines) {
        expect(l.includes('_'), `${k.label}: ${l}`).toBe(false);
        expect(textFits(l, 'condensed', LABEL_MIN, 55), `${k.label}: ${l}`).toBe(true);
      }
    }
  });

  it('a label goes on two lines only when one line won\'t fit at 13 pt, and nothing is drawn under 12', () => {
    // A 62 pt key (an iPhone Air's) leaves about 54 for the label: a two-word face splits, solve and z-score don't.
    expect(keyLines('normaldist', 54)).toEqual(['normal', 'curve']);
    expect(keyLines('normalcdf', 54)).toEqual(['normal', 'cdf']);
    expect(keyLines('solve', 54)).toEqual(['solve']);
    expect(keyLines('zscore', 54)).toEqual(['z-score']);
    expect(keyLines('wetbulb', 80)).toEqual(['wet bulb']);
    expect(keyLines('wetbulb', 46)).toEqual(['wet', 'bulb']);
  });

});

describe('definition keys (UX round 3)', () => {
  it('a = is a definition at a fresh line start, plain a anywhere else', async () => {
    const { definitionInsert } = await import('../src/ui/lineedit');
    expect(definitionInsert('a = ', '', 0)).toBe('a = ');
    expect(definitionInsert('a = ', 'y = ', 4)).toBe('a');
    expect(definitionInsert('a = ', 'x^2', 3)).toBe('a');
    expect(definitionInsert('y = ', 'x^2', 0)).toBe('y = ');
    expect(definitionInsert('a = ', 'y <= x', 0)).toBe('a');
    expect(definitionInsert('sqrt(', 'y = ', 4)).toBe('sqrt(');
  });
});



describe('a key pressed with part of the line selected', () => {
  const wrap = async (text: string, selected: string, raw = '√(¦)') => {
    const { planInsert } = await import('../src/ui/lineedit');
    const start = text.indexOf(selected);
    return planInsert(raw, text, start, start + selected.length).text;
  };
  it('keeps a number with thousands commas one number inside the brackets', async () => {
    expect(await wrap('1,200', '1,200')).toBe('√(1200)');
    expect(await wrap('a = 1,200 + 5', '1,200 + 5', 'max(¦)')).toBe('a = max(1200 + 5)');
    expect(await wrap('x + 1', 'x + 1')).toBe('√(x + 1)');
  });
  it('leaves a comma that already separates, and half a number, as they are', async () => {
    expect(await wrap('max(1,200)', '1,200', '(¦)')).toBe('max((1,200))');
    expect(await wrap('1,200,300', '200,300', '(¦)')).toBe('1,(200,300)');
  });
});

describe('web composer keypad insertion', () => {
  it('steps over closing brackets, wraps selection, inserts plain variables mid-line, and adds matrix rows', async () => {
    const { applyComposerInsert } = await import('../src/app/ComposerDock');
    const r1 = applyComposerInsert('', 0, 0, '√(¦)');
    expect(r1).toEqual({ text: '√()', caret: 2 });
    const r2 = applyComposerInsert(r1.text, r1.caret, r1.caret, '2');
    expect(r2).toEqual({ text: '√(2)', caret: 3 });
    const r3 = applyComposerInsert(r2.text, r2.caret, r2.caret, ')');
    expect(r3).toEqual({ text: '√(2)', caret: 4 });

    expect(applyComposerInsert('x+1', 0, 3, '√(¦)')).toEqual({ text: '√(x+1)', caret: 6 });
    expect(applyComposerInsert('y = ', 4, 4, 'a = ')).toEqual({ text: 'y = a', caret: 5 });
    expect(applyComposerInsert('[[1, 2]]', 6, 6, '[¦]', true)).toEqual({ text: '[[1, 2], [, ]]', caret: 10 });
  });
});
