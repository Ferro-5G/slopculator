import { describe, expect, it } from 'vitest';
import { cleanSettings, evaluateDocument, type RowInput } from '../src/engine/document';
import { ungrouped } from '../src/engine/lexer';
import { hasNumber, numberAt, scrubAt, scrubBy, scrubLine, scrubNumber, scrubPlace, scrubSpeed, scrubTo, SCRUB_PX, startScrub, type ScrubMove } from '../src/ui/scrub';
import { typeset, type MathBox } from '../src/ui/typeset';

/** The numbers of a line that can be dragged, as the card finds them: by the place the typeset line gives each. */
function numbers(line: string): { at: number; s: string }[] {
  const found: { at: number; s: string }[] = [];
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') {
      const box = value as MathBox;
      if (box.t === 'run' && box.at !== undefined) found.push({ at: box.at, s: box.s });
      Object.values(value).forEach(walk);
    }
  };
  walk(typeset(line, { numbers: true }));
  return found.sort((a, b) => a.at - b.at);
}
/** The line after dragging its nth number by some steps. */
const drag = (line: string, nth: number, steps: number, keys = { shiftKey: false, altKey: false }) => {
  const { at, s } = numbers(line)[nth];
  return scrubLine(scrubBy(startScrub(scrubAt(line, at, s)!), steps, scrubSpeed(keys)));
};

describe('which numbers can be dragged', () => {
  it('finds the typed ones, wherever they are', () => {
    const texts = (line: string) => numbers(line).map((n) => n.s);
    expect(texts('40 * qty * 1.05')).toEqual(['40', '1.05']);
    expect(texts('price = 24.99')).toEqual(['24.99']);
    expect(texts('84.50 + 18%')).toEqual(['84.50', '18']);
    expect(texts('y = 2 sin(3x)^2 / 5')).toEqual(['2', '3', '2', '5']);
    expect(texts('max(1,200)')).toEqual(['1', '200']);
    expect(texts('pmt(6.5%/12, 360, 300000)')).toEqual(['6.5', '12', '360', '300000']);
    expect(texts('f(x) = 3x + 1')).toEqual(['3', '1']);
    expect(texts('72 degF to degC')).toEqual(['72']);
    expect(texts('5 ft 11 in to cm')).toEqual(['5', '11']);
    expect(texts('2 1/4 * 1.5')).toEqual(['2', '1', '4', '1.5']);
    expect(texts('income = 3,400 / 2')).toEqual(['3400', '2']);
  });
  it('finds every amount of a unit phrase, however it is typed', () => {
    const texts = (line: string) => numbers(line).map((n) => n.s);
    expect(texts('1 000 ft to m')).toEqual(['1 000']);
    expect(texts('1,200 ft to m')).toEqual(['1,200']);
    expect(texts('-40 F to C')).toEqual(['40']);
    expect(texts('5mi to km')).toEqual(['5']);
    expect(texts('1/2 cup to mL')).toEqual(['1', '2']);
    expect(texts('3 1/2 ft to in')).toEqual(['3', '1', '2']);
    expect(texts('2½ cup to mL')).toEqual(['2']);
    expect(texts('convert 6 lb 4 oz to kg')).toEqual(['6', '4']);
    expect(texts('3e5 m^2 to ft^2')).toEqual([]);
  });
  it('leaves out what is not typed as plain digits', () => {
    for (const line of ['x²', '½ + x', '0xFF', '3e5', 'x_1 + a1', 'π', '# Budget 2026', String.raw`\frac{2}{2}`]) expect(numbers(line), line).toEqual([]);
  });
  it('says whether a line has one, and what is at a place now', () => {
    for (const line of ['40 * qty', '1 000 ft to m', 'max(1,200)', 'total / 0']) expect(hasNumber(line), line).toBe(true);
    for (const line of ['x + y', 'x²', 'x1 + a', '# Budget 2026', '', '3 +']) expect(hasNumber(line), line).toBe(false);
    expect(numberAt('40 * 3,400', 5)).toBe('3,400');
    expect(numberAt('max(1,200)', 4)).toBe('1');
    expect(numberAt('1,200 ft to m', 0)).toBe('1,200');
    expect(numberAt('40 * 3', 1)).toBeNull();
  });
  it('marks nothing unless asked', () => {
    expect(typeset('40')).toEqual([{ t: 'run', s: '40', role: 'num' }]);
  });
});

describe('dragging a number', () => {
  it('steps by the last typed place or about 1%, whichever is larger', () => {
    expect(drag('40 * qty', 0, 1)).toBe('41 * qty');
    expect(drag('r = 6.5%', 0, 1)).toBe('r = 6.6%');
    expect(drag('loan = 300000', 0, 1)).toBe('loan = 301000');
    expect(drag('price = 24.99', 0, 1)).toBe('price = 25.09');
    expect(drag('rate = 0.05', 0, 1)).toBe('rate = 0.06');
    expect(drag('a = 0', 0, 3)).toBe('a = 3');
  });
  it('keeps the decimals that were typed', () => {
    expect(drag('84.50 + 18%', 0, 5)).toBe('85.00 + 18%');
    expect(drag('.5', 0, 1)).toBe('0.6');
  });
  it('keeps thousands commas, a mixed number and a two-part length', () => {
    expect(drag('income = 3,400 / 2', 0, 1)).toBe('income = 3,410 / 2');
    expect(drag('rent = 990', 0, 20)).toBe('rent = 1010');
    expect(drag('2 1/4 * 1.5', 0, 1)).toBe('3 1/4 * 1.5');
    expect(drag('5 ft 11 in to cm', 1, 1)).toBe('5 ft 12 in to cm');
  });
  it('goes ten times as far with Shift and a tenth with Alt', () => {
    expect(drag('40', 0, 1, { shiftKey: true, altKey: false })).toBe('50');
    expect(drag('40', 0, 1, { shiftKey: false, altKey: true })).toBe('40.1');
    expect(drag('40', 0, 10, { shiftKey: false, altKey: true })).toBe('41');
  });
  it('never drifts', () => {
    let move = startScrub(scrubAt('0.1', 0, '0.1')!);
    for (let i = 0; i < 1000; i++) move = scrubBy(move, 1, 1);
    expect(scrubLine(move)).toBe('10.1');
  });
  it('stops at zero and comes straight back', () => {
    const down = scrubBy(startScrub(scrubAt('3 + x', 0, '3')!), -50, 10);
    expect(scrubLine(down)).toBe('0 + x');
    expect(scrubLine(scrubBy(down, 1, 10))).toBe('1 + x');
  });
  it('raises a negative number when dragged right', () => {
    expect(drag('a = -5', 0, 2)).toBe('a = -3');
    expect(drag('a = -5', 0, 9)).toBe('a = 0');
    expect(drag('2 * (-5)', 1, -1)).toBe('2 * (-6)');
    expect(drag('8 - 5', 1, 1)).toBe('8 - 6');
  });
  it('knows a minus that takes away from one that makes a number negative', () => {
    expect(drag('y = |x| - 5', 0, 5)).toBe('y = |x| - 10');
    expect(drag('sin -30', 0, 1)).toBe('sin -29');
    expect(drag('⟨-1, 2⟩', 0, -1)).toBe('⟨-2, 2⟩');
    expect(drag('7 mod -5', 1, 1)).toBe('7 mod -4');
    expect(drag('-40 F to C', 0, 1)).toBe('-39 F to C');
    expect(drag('-40 F to C', 0, 99)).toBe('0 F to C');
    expect(drag('y = -3x', 0, 9)).toBe('y = 0x');
  });
  it('comes back to the line it began with, as it was typed', () => {
    for (const line of ['.5', '007', '123456', '45', 'a = -5.50', '1,250,000', '2 1/4']) {
      for (const steps of [3, -3, 200, -200]) {
        const [{ at, s }] = numbers(line);
        let move = startScrub(scrubAt(line, at, s)!, 0);
        const from = move;
        for (const x of [steps * SCRUB_PX, 0]) move = scrubTo(move, x, 10);
        // One that was stopped short comes back past where it began.
        if (Math.abs(Number(move.moved)) < 10) expect(scrubLine(move), line).toBe(line);
        while (move.moved > 0n) move = scrubBy(move, from.scrub.negative ? 1 : -1, 10);
        while (move.moved < 0n) move = scrubBy(move, from.scrub.negative ? -1 : 1, 10);
        expect(scrubLine(move), line).toBe(line);
      }
    }
  });
  it('reaches zero whatever it began at', () => {
    expect(drag('123456', 0, -999)).toBe('0');
    expect(drag('45', 0, -9, { shiftKey: true, altKey: false })).toBe('0');
    const down = scrubBy(startScrub(scrubAt('45', 0, '45')!), -9, 100);
    expect(scrubLine(scrubBy(down, 1, 1))).toBe('0.1');
  });
  it('keeps the groups of a long number', () => {
    expect(drag('loan = 1 250 000', 0, 1)).toBe('loan = 1 260 000');
    expect(drag('999 999', 0, 1)).toBe('1 000 999');
  });
  it('changes only its own number', () => {
    expect(drag('y = 2 sin(3x)^2 / 5', 2, 1)).toBe('y = 2 sin(3x)^3 / 5');
    expect(drag('max(1,200)', 0, 1)).toBe('max(2,200)');
  });
  it('moves a step for every few pixels, and holds on between them', () => {
    const start = startScrub(scrubAt('40', 0, '40')!, 100);
    expect(scrubTo(start, 100 + SCRUB_PX - 1, 10)).toBe(start);
    const on = scrubTo(start, 100 + SCRUB_PX * 3 + 2, 10);
    expect(scrubLine(on)).toBe('43');
    expect(scrubLine(scrubTo(on, 100, 10))).toBe('40');
  });
});

describe('what a line means while a number in it is dragged', () => {
  const answer = (line: string, above: string[]): number => {
    const rows: RowInput[] = [...above, line].map((text, i) => ({ id: String(i), kind: 'expr', text }));
    const result = evaluateDocument(rows, cleanSettings({})).at(-1)!;
    return typeof result.value === 'number' ? result.value : NaN;
  };
  /** A line, which of its numbers to drag, and what it comes to for each value of that number. */
  const cases: [line: string, nth: number, means: (n: number) => number, above?: string[]][] = [
    ['2 1/4', 0, (n) => n + 1 / 4],
    ['2 1/4', 1, (n) => 2 + n / 4],
    ['2 1/4', 2, (n) => 2 + 1 / n],
    ['2½', 0, (n) => n + 0.5],
    ['1 99/100', 1, (n) => 1 + n / 100],
    ['1,000 99/100', 1, (n) => 1000 + n / 100],
    ['-1 1/2', 0, (n) => -n - 0.5],
    ['5 + -1 1/2', 1, (n) => 5 - n - 0.5],
    ['2 99', 1, (n) => 2 * n],
    ['2 1 000', 1, (n) => 2 * n],
    ['|3| - 5', 1, (n) => 3 - n],
    ['8 - 5', 1, (n) => 8 - n],
    ['2 * -5', 1, (n) => -2 * n],
    ['-5^2', 0, (n) => -(n ** 2)],
    ['2x1 + 3', 0, (n) => n * 4 + 3, ['x1 = 4']],
    ['3b1', 0, (n) => n * 7, ['b1 = 7']],
    ['5C2', 0, (n) => (n < 2 ? NaN : (n * (n - 1)) / 2)],
    ['1 000 ft to in', 0, (n) => n * 12],
    ['1,200 ft to in', 0, (n) => n * 12],
    ['1/2 ft to in', 0, (n) => (n / 2) * 12],
    ['-1/2 ft to in', 0, (n) => -(n / 2) * 12],
    ['-1/2 ft to in', 1, (n) => -(1 / n) * 12],
    ['-3 1/2 ft to in', 0, (n) => -(n + 0.5) * 12],
    ['3 1/2 ft to in', 0, (n) => (n + 0.5) * 12],
    ['5 ft 11 in to in', 0, (n) => n * 12 + 11],
    ['5 ft 11 in to in', 1, (n) => 60 + n],
    ['-5 ft 11 in to in', 0, (n) => -(n * 12 + 11)],
    ['income * 1,250', 0, (n) => n * 2, ['income = 2']],
  ];
  it.each(cases)('%s, number %i', (line, nth, means, above = []) => {
    const { at, s } = numbers(line)[nth];
    const scrub = scrubAt(line, at, s)!;
    // One way may be closed from the start, as up is for the 99 of 1 99/100.
    expect([1, -1].some((way) => scrubBy(startScrub(scrub), way, 10).moved), `${line} can be dragged`).toBe(true);
    for (const speed of [1, 10]) {
      for (const way of [1, -1]) {
        let move: ScrubMove = startScrub(scrub);
        for (let i = 0; i < 4; i++) {
          move = scrubBy(move, way, speed);
          const now = scrubLine(move), n = Number(ungrouped(scrubNumber(move)));
          const wanted = means(n), got = answer(now, above);
          // Over zero, and for 1C2, there's no answer to compare.
          if (Number.isFinite(wanted)) expect(Math.abs(got - wanted), `${line} dragged to ${now}`).toBeLessThan(1e-9 * Math.max(1, Math.abs(wanted)));
          expect(now.slice(scrubPlace(move))).toBe(scrubNumber(move) + scrub.tail);
        }
      }
    }
  });
  it('stops before a step that would make the digits mean something else', () => {
    expect(drag('1 99/100', 1, 9)).toBe('1 99/100');
    expect(drag('1 95/100', 1, 9)).toBe('1 99/100');
    expect(drag('2 1 000', 1, -1)).toBe('2 1 000');
    expect(drag('2x1 + 3', 0, -9)).toBe('1x1 + 3');
    expect(drag('-1 1/2', 0, 9)).toBe('-0 1/2');
  });
  it('keeps a number whole where a tenth more would be another line, or an error', () => {
    const alt = { shiftKey: false, altKey: true };
    expect(drag('2 1/4', 0, 1, alt)).toBe('3 1/4');
    expect(drag('2½', 0, 1, alt)).toBe('3½');
    expect(drag('5 ft 11 in to cm', 0, 1, alt)).toBe('6 ft 11 in to cm');
    expect(drag('5 ft 11 in to cm', 1, 1, alt)).toBe('5 ft 11.1 in to cm');
    expect(drag('5C2', 1, 1, alt)).toBe('5C3');
    expect(drag('10!', 0, 1, alt)).toBe('11!');
    expect(drag('L[2]', 0, 1, alt)).toBe('L[3]');
  });
  it('goes the same way however far the pointer jumps', () => {
    const sample: [string, number][] = [
      ['2 1/4', 0],
      ['1 99/100', 1],
      ['-1 1/2', 0],
      ['5 ft 11 in to in', 1],
      ['income * 1,250', 0],
    ];
    for (const [line, nth] of sample) {
      const { at, s } = numbers(line)[nth];
      const start = startScrub(scrubAt(line, at, s)!);
      let slow = start;
      for (let i = 0; i < 15; i++) slow = scrubBy(slow, 1, 10);
      expect(scrubLine(scrubBy(start, 15, 10)), line).toBe(scrubLine(slow));
    }
  });
});
