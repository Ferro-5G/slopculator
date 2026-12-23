import { describe, it, expect } from 'vitest';
import { AC, ANS, bigOp, DIV, drawTone, ENTER, keyCaption, keyLines, LABEL_MIN, PAD, PAD_TOP, padRows, padTop, PANELS, phoneRows, keyLegend, legendText, textFits, type Key } from '../src/ui/keypad';
import { BUILTINS } from '../src/engine/builtins';
import refiled from './fixtures/banks-before-refile.json';

const labels = (r: Key[]) => r.map((k) => k.label).join(' ');
// What a key does, spaces aside: , and = type no spaces now (round 4 of the UX), and are the same keys as ever.
const does = (k: { action?: string; ins?: string; label: string }) => (k.action ? `action:${k.action}` : (k.ins ?? k.label).trim());
/** Every key of the pad, its top row included. */
const ALL_PAD = [...PAD_TOP, ...PAD.flat()];

describe('the number pad', () => {
  it('is five rows for a right thumb: a calculator\'s top row, the digits with × − + beside them, the editing keys along the foot, no enter', () => {
    expect(labels(PAD_TOP)).toBe('xʸ √ ( ) % ÷');
    expect(PAD.length).toBe(4);
    expect(PAD.map(labels)).toEqual(['π e 7 8 9 ×', ', = 4 5 6 −', 'ans x 1 2 3 +', '← → 0 . ⌫']);
    // ⌫ is two keys wide, so every row still spans six columns.
    for (const r of [PAD_TOP, ...PAD]) expect(r.reduce((n, k) => n + (k.wide ? 2 : 1), 0), labels(r)).toBe(6);
    expect(PAD_TOP[5]).toBe(DIV);
    expect(DIV).toMatchObject({ label: '÷', ins: '/' });
    expect(ALL_PAD.some((k) => k.action === 'enter' || k.action === 'clearall')).toBe(false);
    // There is no y key: a line in x graphs without one, and Math › Graph has the letter.
    expect(ALL_PAD.some((k) => k.ins === 'y')).toBe(false);
  });

  it('has every key the design asks for, with × ÷ − legends that type * / -; enter is the composer\'s', () => {
    const keys = ALL_PAD;
    for (const digit of '0123456789.') expect(keys.some((k) => k.label === digit && k.ins === digit), digit).toBe(true);
    for (const ins of [',', '+', '-', '*', '/', '(', ')', '^', '√', '=']) expect(keys.some((k) => k.ins?.trim().startsWith(ins)), ins).toBe(true);
    for (const action of ['back', 'left', 'right']) expect(keys.some((k) => k.action === action), action).toBe(true);
    expect(ENTER.action).toBe('enter');
    expect(keys.find((k) => k.ins === '*')?.label).toBe('×');
    expect(keys.find((k) => k.ins === '/')?.label).toBe('÷');
    expect(keys.find((k) => k.ins === '-')?.label).toBe('−');
  });

  it('mirrors for a left hand group by group: operators down the left edge, order kept inside each group', () => {
    const rows = padRows(true);
    expect(rows.map(labels)).toEqual(['× 7 8 9 π e', '− 4 5 6 , =', '+ 1 2 3 ans x', '⌫ 0 . ← →']);
    expect(labels(padTop(true))).toBe('÷ ( ) % xʸ √');
    expect(padTop(false)).toBe(PAD_TOP);
    expect(padRows(false)).toBe(PAD);
    for (let i = 0; i < PAD.length; i++) expect([...rows[i]].sort((a, b) => a.label.localeCompare(b.label))).toEqual([...PAD[i]].sort((a, b) => a.label.localeCompare(b.label)));
  });

  it('draws enter as the one accent key: a bank\'s main keys are plain function keys, AC a quiet key', () => {
    const accented = [...PAD.flat(), ENTER, ANS, AC, ...PANELS.flatMap((p) => p.keys)].filter((k) => drawTone(k) === 'hero');
    expect(accented.map((k) => k.label)).toEqual(['ENTER']);
    for (const p of PANELS) for (const k of p.keys) if (k.tone === 'hero') expect(drawTone(k)).toBe('fn');
    expect(drawTone(AC)).toBe('fn');
  });
});

describe('bank rows', () => {
  it('each bank is one row of its real keys, at least five of them', () => {
    for (const p of PANELS) {
      expect(p.keys.length, p.name).toBeGreaterThanOrEqual(5);
    }
  });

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

  it('every key from the banks as they were before the re-filing (Nov 7) is still on the pad or a bank', () => {
    // By function, so a convert that starts on other units, or an ∫ that fills in x, is the same key.
    const fn = (d: string) => /^([A-Za-z_]\w*)\(/.exec(d)?.[1] ?? d.trim();
    const now = new Set([...ALL_PAD, ANS, AC, DIV, ...PANELS.flatMap((p) => p.keys)].map((k) => fn(does(k))));
    // y alone was taken off on 7 Dec 2026: a line in x graphs without it, "y =" keeps its tile, and ABC types the letter.
    const retired = new Set(['y']);
    for (const p of refiled as { name: string; keys: { label: string; does: string }[] }[])
      for (const k of p.keys) if (!retired.has(k.does.trim())) expect(now.has(fn(k.does)), `${p.name}: ${k.label} (${k.does})`).toBe(true);
  });

  it('the old filler keys are gone: no bank borrows another bank\'s keys just to fill a row', () => {
    const keys = (n: string) => PANELS.find((p) => p.name === n)!.keys.map((k) => k.label);
    expect(keys('Chance')).not.toContain('n!');
    expect(keys('Matrix')).not.toContain('A');
    expect(keys('Refrig')).not.toContain('convert');
    expect(keys('Flow')).not.toContain('convert');
    for (const l of ['π', 'x²', '|x|', 'e']) expect(keys('Graph')).not.toContain(l);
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

  it('Basic is the everyday extras, by use: x, π, e, x² first (= is on the pad, and y has no key)', () => {
    expect(PANELS[0].keys.slice(0, 6).map((k) => k.label)).toEqual(['x', 'π', 'e', 'x²', 'x⁻¹', '%']);
    expect(PANELS.flatMap((p) => p.keys).some((k) => k.ins === 'y')).toBe(false);
    for (const label of ['%', '|x|']) expect(PANELS[0].keys.some((k) => k.label === label), label).toBe(true);
  });

  it('ans, AC and ÷ have fixed homes (ans on the everyday row, AC on the composer, ÷ on the pad), and are in no bank\'s sliding keys', () => {
    expect(AC).toMatchObject({ label: 'AC', action: 'clearall', tone: 'red' });
    expect(ANS).toMatchObject({ label: 'ans', ins: 'ans' });
    for (const p of PANELS)
      for (const k of p.keys) {
        expect(does(k), `${p.name}: ${k.label}`).not.toBe(does(AC));
        expect(does(k), `${p.name}: ${k.label}`).not.toBe(does(DIV));
        expect(does(k), `${p.name}: ${k.label}`).not.toBe(does(ANS));
      }
    const pad = new Set(PAD.flat().map(does));
    expect(pad.has(does(AC))).toBe(false);
    expect(pad.has(does(ANS))).toBe(true);
    expect(does(PAD_TOP[5])).toBe(does(DIV));
  });

  it('the Graph bank types y = 2x + 1 with the pad, from keys that show before any sliding', () => {
    const graph = PANELS.find((p) => p.name === 'Graph')!;
    const reach = new Map([...PAD.flat(), ...graph.keys.slice(0, 4)].map((k) => [k.label, k.ins]));
    expect(['y =', '2', 'x', '+', '1'].map((l) => reach.get(l)).join('')).toBe('y = 2x+1');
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

  it('a key\'s face says the function: superheat, not SH', () => {
    const k = (label: string) => PANELS.flatMap((p) => p.keys).find((x) => x.label === label);
    expect(k('superheat')?.ins).toBe('superheat(¦)');
    expect(k('SH')).toBeUndefined();
    expect(keyLegend('superheat')).toEqual(['super', 'heat']);
    // A two-line face shows no caption.
    expect(keyCaption(k('superheat')!)).toBeUndefined();
    for (const old of ['SC', 'OA %', 'ACH', 'GPM', 'kW', 'RH wb', 'SH goal']) expect(k(old), old).toBeUndefined();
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

describe('one-handed phone key heights', () => {
  it('slim top row over taller digit rows on a tall phone, stepping down on shorter screens', () => {
    expect(phoneRows(874)).toEqual({ bank: 40, pad: 48 });
    expect(phoneRows(736)).toEqual({ bank: 36, pad: 44 });
    expect(phoneRows(667)).toEqual({ bank: 34, pad: 40 });
    for (const h of [568, 667, 736, 844, 932]) {
      const r = phoneRows(h);
      expect(r.bank, String(h)).toBeLessThan(r.pad);
      expect(r.bank, String(h)).toBeGreaterThanOrEqual(34);
      expect(r.pad, String(h)).toBeGreaterThanOrEqual(40);
    }
  });
});

describe('readable bank labels', () => {
  it('one caption rule: a long label shows alone, a short one keeps a caption that fits every platform, ⌫ needs none', () => {
    const find = (bank: string, label: string) => PANELS.find((p) => p.name === bank)!.keys.find((k) => k.label === label)!;
    expect(keyCaption(find('Normal', 'normaldist'))).toBeUndefined();
    expect(keyCaption(find('Normal', 'x_from_z'))).toBeUndefined();
    expect(keyCaption(find('Normal', 'zscore'))).toBe('(x−μ)/σ');
    const back = PAD.flat().find((k) => k.action === 'back')!;
    // The hold still clears the line (the key's title says so); it isn't printed under the key on any platform.
    expect(keyCaption(back)).toBeUndefined();
    for (const k of PAD.flat().filter((k) => k.action === 'left' || k.action === 'right')) expect(keyCaption(k)).toBeUndefined();
    expect(keyCaption(ANS)).toBeUndefined();
    // z crit says it's the middle 95%, so .95 no longer reads as the 95th percentile; the normal percentile says so
    // on its face.
    expect(keyCaption(find('Inference', 'zcrit'))).toBe('mid 95%');
    expect(keyLegend('percentile')).toEqual(['data', 'quantile']);
    // AC's face is the whole key: no caption restates what it clears.
    expect(keyCaption(AC)).toBeUndefined();
  });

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

  it('⌫ says hold clears the line', () => {
    expect(PAD.flat().find((k) => k.action === 'back')!.title).toBe('Hold to clear line');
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

describe('keys put in no hidden spaces (UX round 4)', () => {
  it(', and = type just themselves', () => {
    const pad = PAD.flat();
    expect(pad.find((k) => k.label === ',')!.ins).toBe(',');
    expect(pad.find((k) => k.label === '=')!.ins).toBe('=');
  });
});

describe('bigOp', () => {
  const key = (label: string, sub?: string): Key => ({ label, sub, ins: label, tone: 'op' });

  it('is a lone operator drawn as an operator', () => {
    expect(bigOp(key('+'), 'op')).toBe(true);
    expect(bigOp(key('+'), 'fn')).toBe(false);
    expect(bigOp(key('xʸ'), 'op')).toBe(false);
    expect(bigOp(key('+', 'add'), 'op')).toBe(false);
  });

  it('leaves the asterisk mono', () => {
    expect(bigOp(key('*'), 'op')).toBe(false);
  });
});

describe('left-handed pad mirroring', () => {
  it('moves arithmetic operators and wide backspace to the left edge without dropping any key', () => {
    const rightTop = padTop(false);
    const leftTop = padTop(true);
    expect(leftTop[0].label).toBe('÷');
    expect(leftTop.map((k) => k.label).sort()).toEqual(rightTop.map((k) => k.label).sort());

    const right = padRows(false);
    const left = padRows(true);
    expect(left.length).toBe(right.length);
    expect(left[0][0].label).toBe('×');
    expect(left[1][0].label).toBe('−');
    expect(left[2][0].label).toBe('+');
    expect(left[3][0].action).toBe('back');
    expect(left[3][0].wide).toBe(true);
    expect(left.flat().map((k) => k.label).sort()).toEqual(right.flat().map((k) => k.label).sort());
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
