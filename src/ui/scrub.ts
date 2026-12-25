// Changing a typed number by dragging it: which numbers in a line can be dragged, how far each step moves one, and the
// line that comes out. The front ends draw the numbers and read the pointer. The digits are worked on as whole numbers,
// so 0.1 at a time never leaves 0.30000000000000004 in a line.
//
// Digits can mean something else beside what's around them: 1 99/100 is one number and 1 100/100 is 1100/100, and 0x1 is
// a number in hex. So every step reads the line it would leave, and stops short of one where anything but the dragged
// number has changed.
import { children } from '../engine/ast';
import { groupWhole } from '../engine/format';
import { GROUPING, ungrouped } from '../engine/lexer';
import { parse, type Node } from '../engine/parser';
import { unitPhrase } from '../engine/units';

/** How far the pointer goes before a press becomes a drag, in px: under this it is still a click. */
export const SCRUB_SLOP = 4;
/** The same for a finger, which rolls as it lands and may be about to scroll or hold. */
export const TOUCH_SLOP = 10;
/** How far the pointer goes for each step, in px. */
export const SCRUB_PX = 6;

/** What a line says with its numbers left out, and those numbers in order. */
interface Reading { shape: string; numbers: string[] }

/** A number that can be dragged, and the line either side of it. */
export interface Scrub {
  head: string;
  tail: string;
  /** The number as it was typed, which it is again when the drag comes back to where it began. */
  typed: string;
  /** The number, in units of 10^-places. */
  digits: bigint;
  places: number;
  /** The least number of decimals to write, so 84.50 goes to 84.60 and not 84.6. */
  keep: number;
  /** A tenth of a step, in the same units as `digits`. Alt moves by one of these, a plain drag by ten. */
  tenth: bigint;
  /** The fewest tenths it moves by: ten for a number that has to stay whole, like either part of 5 ft 11 in. */
  slowest: number;
  /** What separates its groups of three, if it was typed with any. */
  group: string;
  /** It follows a minus sign, so to go up it gets smaller. */
  negative: boolean;
  /** The line as it reads now, and with the minus gone, when that is how it's written at zero. */
  reads: Reading;
  unsigned: Reading | null;
}

const PLAIN = /^(?:\d+(?:\.\d+)?|\.\d+)/;
const GROUPED = new RegExp(String.raw`^\d{1,3}([${GROUPING}])\d{3}(?:\1\d{3})*(?!\d)(?:\.\d+)?`);
const MINUS = /[-−–⁻]\s*$/;

/** A line's tree, with a unit phrase as the convert call it names. Null for one that doesn't parse, and for LaTeX, which is read from a rewrite of what was typed. */
function treeOf(line: string): Node | null {
  if (line.includes('\\')) return null;
  try {
    return parse(unitPhrase(line) ?? line);
  } catch {
    return null;
  }
}

/** @param sign a minus to read as if it weren't there */
function readingOf(tree: Node, sign: Node | null = null): Reading {
  const numbers: string[] = [];
  const shape = JSON.stringify(tree, (key, value) => {
    if (key === 'pos') return undefined;
    const n = sign && value === sign ? value.a : value;
    if (n?.k !== 'num') return n;
    numbers.push(n.s ?? String(n.v));
    return '#';
  });
  return { shape, numbers };
}

/** Whether a line reads as `was` does, but for one number that is now `text`. */
function onlyChanges(was: Reading, line: string, text: string): boolean {
  const tree = treeOf(line);
  if (!tree) return false;
  const now = readingOf(tree), number = ungrouped(text);
  return now.shape === was.shape && now.numbers.every((n, i) => n === was.numbers[i] || n === number);
}

function find(tree: Node, test: (n: Node) => boolean): Node | null {
  if (test(tree)) return tree;
  for (const c of children(tree)) {
    const hit = find(c, test);
    if (hit) return hit;
  }
  return null;
}

/** Where the number that a part starts with was typed. */
const startsAt = (n: Node): number | undefined =>
  n.k === 'num' ? n.pos : n.k === 'bin' || n.k === 'post' ? startsAt(n.a) : n.k === 'call' && n.name === 'mod' ? startsAt(n.args[0]) : undefined;

/** Whether a part is 0 whenever the number it starts with is, so -3x can be written 0x. -1 1/2 can't lose its minus: it's 1/2 below zero there. */
const zeroWithNumber = (n: Node): boolean =>
  n.k === 'num' || (((n.k === 'bin' && (n.op === '*' || n.op === '/')) || (n.k === 'post' && n.op !== '!')) && zeroWithNumber(n.a));

/** The minus that makes the number negative, or null when there's none, or when it takes the number away from something. */
function signOf(tree: Node, line: string, at: number): Extract<Node, { k: 'un' }> | null {
  if (!MINUS.test(line.slice(0, at))) return null;
  // A phrase has one minus, in front of everything, and its tree's places aren't the line's.
  const sign = unitPhrase(line) ? find((tree as Extract<Node, { k: 'call' }>).args[0], (n) => n.k === 'un') : find(tree, (n) => n.k === 'un' && startsAt(n.a) === at);
  return sign?.k === 'un' ? sign : null;
}

/** Whether the number counts things, so 10.1 in its place would be an error: 10!, 5 nCr 2, L[3]. */
const isCount = (tree: Node, at: number): boolean => {
  const it = (n: Node) => n.k === 'num' && n.pos === at;
  return !!find(tree, (n) => (n.k === 'post' && n.op === '!' && it(n.a)) || (n.k === 'bin' && (n.op === 'nCr' || n.op === 'nPr') && (it(n.a) || it(n.b)))
    || (n.k === 'call' && n.name === '_item' && n.args.slice(1).some(it)));
};

/**
 * The number a line has at `at` as it was typed, or null for one that can't be dragged: ½, ², 0xFF and 3e5 aren't typed
 * as plain digits. `read` is the number as the engine read it, which settles whether the comma in max(1,200) is part of one.
 */
export function typedAt(line: string, at: number, read: string): string | null {
  const rest = line.slice(at);
  return [GROUPED, PLAIN].map((shape) => shape.exec(rest)?.[0]).find((typed) => typed !== undefined && ungrouped(typed) === read) ?? null;
}

/** The number a line has at `at`, ready to drag, or null for one that can't be. `read` is it as read, or as typed. */
export function scrubAt(line: string, at: number, read: string): Scrub | null {
  const typed = typedAt(line, at, ungrouped(read)), tree = typed === null ? null : treeOf(line);
  if (typed === null || !tree) return null;
  const head = line.slice(0, at), tail = line.slice(at + typed.length);
  const [whole, decimals = ''] = ungrouped(typed).split('.');
  // The larger of the last typed decimal place and about 1% of the value: 40 by 1, 6.5 by 0.1, 300000 by 1000.
  const significant = (whole + decimals).replace(/^0+/, '').length;
  const step = significant ? Math.max(-decimals.length, significant - decimals.length - 3) : -decimals.length;
  const places = Math.max(decimals.length, 1 - step, 0);
  const sign = signOf(tree, line, at), reads = readingOf(tree);
  const tenths = !!decimals || (!isCount(tree, at) && onlyChanges(reads, `${head}${typed}.1${tail}`, `${typed}.1`));
  return {
    head,
    tail,
    typed,
    digits: BigInt(whole + decimals) * 10n ** BigInt(places - decimals.length),
    places,
    keep: Math.max(decimals.length, -step, 0),
    tenth: 10n ** BigInt(places + step - 1),
    slowest: tenths || step > 0 ? 1 : 10,
    group: typed.match(new RegExp(`[${GROUPING}]`))?.[0] ?? '',
    negative: !!sign,
    reads,
    unsigned: sign && zeroWithNumber(sign.a) ? readingOf(tree, sign) : null,
  };
}

/** The amounts of 1 1/2 ft to in, each where it was typed. A phrase is drawn as typed, so it has no numbers of its own to ask. */
export function phraseNumbers(line: string): { at: number; typed: string }[] {
  const out: { at: number; typed: string }[] = [];
  let from = 0;
  for (const { index: at } of line.matchAll(/(?<![\p{L}\p{N}.,^])(?=[\d.])/gu)) {
    if (at < from) continue;
    const typed = [GROUPED, PLAIN].map((shape) => shape.exec(line.slice(at))?.[0]).find((text) => {
      const scrub = text === undefined ? null : scrubAt(line, at, text);
      return !!scrub && scrub.typed === text && [1, -1].some((steps) => scrubBy(startScrub(scrub), steps, 10).moved);
    });
    if (typed === undefined) continue;
    out.push({ at, typed });
    from = at + typed.length;
  }
  return out;
}

/** Whether a line has any number to drag. */
export function hasNumber(line: string): boolean {
  if (unitPhrase(line)) return phraseNumbers(line).length > 0;
  const tree = treeOf(line);
  return !!tree && !!find(tree, (n) => n.k === 'num' && n.pos !== undefined && n.s !== undefined && typedAt(line, n.pos, n.s) !== null);
}

/** The number that can be dragged at a place in a line, as it's typed there now, or null when there's none. */
export function numberAt(line: string, at: number): string | null {
  if (unitPhrase(line)) return phraseNumbers(line).find((n) => n.at === at)?.typed ?? null;
  const tree = treeOf(line), number = tree && find(tree, (n) => n.k === 'num' && n.pos === at);
  return number?.k === 'num' && number.s !== undefined ? typedAt(line, at, number.s) : null;
}

/** A drag, or a run of arrow keys, on one number. The step it started with holds until it ends. */
export interface ScrubMove {
  scrub: Scrub;
  /** Where the pointer was at the last whole step. */
  x: number;
  /** How far the digits have gone up, in tenths of a step. */
  moved: bigint;
}

export const startScrub = (scrub: Scrub, x = 0): ScrubMove => ({ scrub, x, moved: 0n });

/** Tenths of a step for each move: Shift goes ten times as far, Alt a tenth. */
export const scrubSpeed = (keys: { shiftKey: boolean; altKey: boolean }): number => (keys.shiftKey ? 100 : keys.altKey ? 1 : 10);

/** The digits after `moved` tenths. The last step down may go past zero, so the steps back up land where the ones down did. */
const reach = ({ digits, tenth }: Scrub, moved: bigint): bigint => digits + moved * tenth;

function oneStep({ scrub, moved }: ScrubMove, by: bigint): bigint {
  const now = reach(scrub, moved), next = moved + by;
  if (by < 0n) return now > 0n ? next : moved;
  // A slower step back than the one that went past zero still takes effect at once.
  return now < 0n && reach(scrub, next) <= 0n ? by - scrub.digits / scrub.tenth : next;
}

/** Moves the number by `steps`. It stops at zero, and before a step that would change more of the line than the number. */
export function scrubBy(move: ScrubMove, steps: number, speed: number): ScrubMove {
  const { negative, reads, unsigned, slowest } = move.scrub;
  const by = BigInt(Math.max(speed, slowest) * Math.sign(steps) * (negative ? -1 : 1));
  let at = move;
  for (let left = Math.abs(steps); left > 0; left--) {
    const next = { ...at, moved: oneStep(at, by) };
    if (next.moved === at.moved || !onlyChanges(losesMinus(next) ? unsigned! : reads, scrubLine(next), scrubNumber(next))) break;
    at = next;
  }
  return at;
}

/** The drag with the pointer at `x`. The same object comes back until it has gone a whole step. */
export function scrubTo(move: ScrubMove, x: number, speed: number): ScrubMove {
  const steps = Math.trunc((x - move.x) / SCRUB_PX);
  return steps ? { ...scrubBy(move, steps, speed), x: move.x + steps * SCRUB_PX } : move;
}

/** The number as the drag has left it. */
export function scrubNumber({ scrub, moved }: ScrubMove): string {
  if (!moved) return scrub.typed;
  const { places, keep, group } = scrub, now = reach(scrub, moved);
  const text = (now > 0n ? now : 0n).toString().padStart(places + 1, '0');
  const whole = text.slice(0, text.length - places), decimals = text.slice(text.length - places);
  let end = places;
  while (end > keep && decimals[end - 1] === '0') end--;
  return (group ? groupWhole(whole, group) : whole) + (end ? `.${decimals.slice(0, end)}` : '');
}

const losesMinus = ({ scrub, moved }: ScrubMove): boolean => !!scrub.unsigned && !!moved && reach(scrub, moved) <= 0n;

/** Where the number starts in that line. It moves only when a minus goes or comes back. */
export const scrubPlace = (move: ScrubMove): number => scrubLine(move).length - move.scrub.tail.length - scrubNumber(move).length;

/** The whole line as the drag has left it. A negative number loses its minus at zero, and has it back below. */
export function scrubLine(move: ScrubMove): string {
  const { head, tail } = move.scrub;
  return (losesMinus(move) ? head.replace(MINUS, '') : head) + scrubNumber(move) + tail;
}
