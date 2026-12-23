import type { RowInput, SliderRange } from '../engine/document';
import type { SheetNames } from './typeset';

type Dist = Extract<RowInput, { kind: 'expr' }>['dist'];

export type StarterId = 'normal' | 'zscore' | 'binomial' | 'sliders' | 'moistAir' | 'charge' | 'coil';

export interface Example {
  id: string;
  title: string;
  subtitle?: string;
  lines: string[];
  dist?: Dist;
  hvac?: boolean;
  /** Slider ranges by name, where the range the number itself gives would be wrong (nobody splits a bill between 0). */
  ranges?: Record<string, SliderRange>;
  /** What people call it, for Find, beside the words it shows. */
  words?: string;
}

export interface Starter extends Example { id: StarterId }

export const STARTERS: Starter[] = [
  { id: 'normal', title: 'Normal curve', subtitle: 'Adjust μ and σ to shade a probability', lines: ['μ = 400', 'σ = 50', 'normaldist(μ, σ)'], dist: { cdf: true, min: '350', max: '500' } },
  { id: 'zscore', title: 'z-score and tail', subtitle: 'Chain ans from a z-score into normalcdf', lines: ['zscore(180, 280, 40)', 'normalcdf(-inf, ans)'] },
  { id: 'binomial', title: 'Binomial probability', subtitle: 'Exactly 6 hits vs. 6 or fewer', lines: ['binompdf(10, 0.5, 6)', 'binomcdf(10, 0.5, 6)'] },
  { id: 'sliders', title: 'Parabola with slider', subtitle: 'Drag a to reshape the curve', lines: ['a = 1', 'y = a(x - 1)^2 - 3'] },
  { id: 'moistAir', title: 'Moist air', subtitle: 'Moist-air properties from dry bulb and RH', lines: ['psych(75, 50)', 'psychwb(75, 62.6)'], hvac: true },
  { id: 'charge', title: 'Refrigerant charge', subtitle: 'R-410A superheat and subcooling', lines: ['superheat("R410A", 118, 50)', 'subcool("R410A", 340, 95)', 'refcycle("R410A", 45, 105, 10, 10, 70)'], hvac: true },
  { id: 'coil', title: 'Coil and ducts', subtitle: 'Cooling load and duct sizing', lines: ['coil(1200, 75, 50, 55, 90)', 'ductsize(1000, 0.1)', 'ductvel(1000, 14)'], hvac: true },
];

export const EMPTY_STARTERS: StarterId[] = ['normal', 'sliders', 'binomial'];

/**
 * What the web app opens with the first time: change the bill or the tip and the two lines that use them follow. Short
 * enough that a phone shows all of it above the keys. `bill + tip` would add 0.2, so the tip is `bill * tip`.
 */
export const WELCOME: Example = {
  id: 'welcome',
  title: 'Drag any number and the rest follows',
  lines: ['bill = 80', 'tip = 20%', 'total = bill + bill * tip', 'each = total / 4'],
  ranges: { bill: { min: 0, max: 200, step: 1 }, tip: { min: 0, max: 50, step: 1 } },
};

const starter = (id: StarterId, words?: string): Example => ({ ...STARTERS.find((s) => s.id === id)!, words });

/** A curve with one slider, a step away from the welcome. */
export const CURVE_EXAMPLE = starter('sliders', 'graph plot curve quadratic function');

/** That curve for a sheet with lines of its own: its slider takes the first letter the sheet hasn't used, or a1, a2 and so on. */
export function curveExample({ vars, funcs }: SheetNames): Example {
  const taken = (name: string) => vars.has(name) || funcs.has(name);
  let name = [...'abckmnpqrstuvw'].find((c) => !taken(c));
  for (let n = 1; name === undefined; n++) if (!taken(`a${n}`)) name = `a${n}`;
  const free = name;
  return { ...CURVE_EXAMPLE, lines: CURVE_EXAMPLE.lines.map((line) => line.replace(/\ba\b/g, free)) };
}

/** The web app's examples. An empty sheet offers the first four. */
export const EXAMPLES: Example[] = [
  {
    id: 'bill', title: 'Split a bill', subtitle: 'Tip, total and what each person pays', words: 'restaurant check dinner gratuity share per person',
    lines: ['bill = 80', 'tip = 20%', 'people = 4', 'total = bill + bill * tip', 'each = total / people'],
    ranges: { ...WELCOME.ranges, people: { min: 1, max: 12, step: 1 } },
  },
  {
    id: 'loan', title: 'Loan payment', subtitle: 'Monthly payment and total interest', words: 'car mortgage borrow finance monthly rate',
    lines: ['loan = 20000', 'rate = 6%', 'years = 5', 'payment = pmt(rate / 12, years * 12, loan)', 'interest = payment * years * 12 - loan'],
    ranges: { loan: { min: 0, max: 50000, step: 500 }, rate: { min: 0, max: 20, step: 0.25 }, years: { min: 1, max: 30, step: 1 } },
  },
  CURVE_EXAMPLE,
  starter('normal'),
  {
    id: 'discount', title: 'Discount and tax', subtitle: 'Sale price and total with tax', words: 'percent off markdown sale shopping price',
    lines: ['price = 60', 'discount = 25%', 'sale = price - price * discount', 'tax = 8%', 'sale + sale * tax'],
    ranges: { discount: { min: 0, max: 100, step: 1 }, tax: { min: 0, max: 20, step: 0.25 } },
  },
  starter('zscore'),
  starter('binomial'),
  ...STARTERS.filter((s) => s.hvac),
];

/** The name a line sets, for a line that is just a name and a number. */
const setName = (line: string): string => /^([A-Za-z]\w*) = [\d.]+%?$/.exec(line)?.[1] ?? '';

/** The lines an example opens as. Its shading, if it has one, goes on the last. */
export const starterRows = (ex: Example): { text: string; dist?: Dist; slider?: SliderRange }[] =>
  ex.lines.map((text, i) => {
    const range = ex.ranges?.[setName(text)];
    return {
      text,
      ...(ex.dist && i === ex.lines.length - 1 ? { dist: { ...ex.dist } } : {}),
      ...(range ? { slider: { ...range } } : {}),
    };
  });
