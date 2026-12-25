// Unit table for convert(x, "from", "to"). Each unit maps to a base unit per dimension:
// base = (x + off) · k, so temperatures (affine) and plain scale factors share one formula.
import { fail, failOverflow, MAX_EXPR_LENGTH } from './errors';
import { VULGAR_FRACTIONS } from './lexer';
import { Lru } from './memo';
import { binaryExponent, timesPowerOfTwo } from './numeric';
import { isMixed, parse } from './parser';

interface Unit {
  dim: string;
  k: number;
  off: number;
  pressureReference?: 'gauge' | 'absolute';
  name: string;
  powers?: number[];
  exponent?: number;
}

// Length, mass, time, temperature difference, current, angle, data.
const DIMENSIONS: Record<string, number[]> = {
  length: [1], area: [2], volume: [3], mass: [0, 1], time: [0, 0, 1],
  speed: [1, 0, -1], flow: [3, 0, -1], density: [-3, 1],
  force: [1, 1, -2], pressure: [-1, 1, -2], energy: [2, 1, -2], power: [2, 1, -3],
  'specific enthalpy': [2, 0, -2], 'humidity ratio': [], dimensionless: [],
  'temperature difference': [0, 0, 0, 1], 'thermal resistance': [0, -1, 3, 1],
  'thermal transmittance': [0, 1, -3, -1],
  current: [0, 0, 0, 0, 1], voltage: [2, 1, -3, 0, -1],
  angle: [0, 0, 0, 0, 0, 1], data: [0, 0, 0, 0, 0, 0, 1],
};
const powersOf = (unit: Unit): number[] | undefined => unit.powers ?? DIMENSIONS[unit.dim];
function compatible(a: Unit, b: Unit): boolean {
  if (a.dim === b.dim && !a.powers && !b.powers) return true;
  const left = powersOf(a), right = powersOf(b);
  return !!left && !!right && Array.from({ length: 7 }, (_, i) => i)
    .every((i) => (left[i] ?? 0) === (right[i] ?? 0));
}

const UNITS: Record<string, Unit> = Object.create(null);
const LOWER: Record<string, Unit[]> = Object.create(null);

function add(dim: string, k: number, names: string[], off = 0): Unit {
  const u: Unit = { dim, k, off, name: names[0] };
  for (const n of names) {
    UNITS[n] = u;
    const l = n.toLowerCase();
    const list = (LOWER[l] ??= []);
    if (!list.includes(u)) list.push(u);
  }
  return u;
}

// Length (meters)
add('length', 1, ['m', 'meter', 'meters', 'metre', 'metres']);
add('length', 1000, ['km', 'kilometer', 'kilometers', 'kilometre', 'kilometres']);
add('length', 1e6, ['Mm', 'megameter', 'megameters', 'megametre', 'megametres']);
add('length', 0.01, ['cm', 'centimeter', 'centimeters']);
add('length', 0.001, ['mm', 'millimeter', 'millimeters']);
add('length', 1e-6, ['μm', 'µm', 'um', 'micron', 'microns']);
add('length', 1e-9, ['nm', 'nanometer', 'nanometers']);
add('length', 0.0254, ['in', 'inch', 'inches']);
add('length', 0.3048, ['ft', 'foot', 'feet']);
add('length', 0.9144, ['yd', 'yard', 'yards']);
add('length', 1609.344, ['mi', 'mile', 'miles']);
add('length', 1852, ['nmi', 'nautical mile', 'nautical miles']);
add('length', 149597870700, ['au', 'AU']);
add('length', 9460730472580800, ['ly', 'light year', 'light years', 'lightyear', 'lightyears']);

// Mass (kilograms)
add('mass', 1, ['kg', 'kilogram', 'kilograms']);
add('mass', 0.001, ['g', 'gram', 'grams']);
add('mass', 1e-6, ['mg', 'milligram', 'milligrams']);
add('mass', 1e-9, ['μg', 'µg', 'ug', 'mcg', 'microgram', 'micrograms']);
add('mass', 1000, ['t', 'tonne', 'tonnes', 'metric ton', 'metric tons', 'Mg', 'megagram', 'megagrams']);
add('mass', 0.45359237, ['lb', 'lbs', 'pound', 'pounds']);
add('mass', 0.028349523125, ['oz', 'ounce', 'ounces']);
add('mass', 6.35029318, ['st', 'stone', 'stones']);
add('mass', 907.18474, ['ton', 'tons', 'short ton', 'short tons']);
add('mass', 6.479891e-5, ['gr', 'grain', 'grains']);

// Time (seconds). A year is 365.25 days.
add('time', 1, ['s', 'sec', 'secs', 'second', 'seconds']);
add('time', 1e-3, ['ms', 'millisecond', 'milliseconds']);
add('time', 1e-6, ['μs', 'µs', 'us', 'microsecond', 'microseconds']);
add('time', 1e-9, ['ns', 'nanosecond', 'nanoseconds']);
add('time', 60, ['min', 'mins', 'minute', 'minutes']);
add('time', 3600, ['h', 'hr', 'hrs', 'hour', 'hours']);
add('time', 86400, ['d', 'day', 'days']);
add('time', 604800, ['wk', 'week', 'weeks']);
add('time', 31557600, ['yr', 'yrs', 'year', 'years']);

// Volume (cubic meters). US customary units.
add('volume', 1, ['m3', 'm³', 'cubic meter', 'cubic meters']);
add('volume', 1e-3, ['L', 'l', 'liter', 'liters', 'litre', 'litres']);
add('volume', 1e-6, ['mL', 'ml', 'milliliter', 'milliliters', 'cm3', 'cm³', 'cc']);
add('volume', 1e3, ['ML', 'megaliter', 'megaliters', 'megalitre', 'megalitres']);
add('volume', 0.003785411784, ['gal', 'gallon', 'gallons']);
add('volume', 0.000946352946, ['qt', 'quart', 'quarts']);
add('volume', 0.000473176473, ['pt', 'pint', 'pints']);
add('volume', 0.0002365882365, ['cup', 'cups']);
add('volume', 2.95735295625e-5, ['floz', 'fl oz', 'fluid ounce', 'fluid ounces']);
add('volume', 1.478676478125e-5, ['tbsp', 'tablespoon', 'tablespoons']);
add('volume', 4.92892159375e-6, ['tsp', 'teaspoon', 'teaspoons']);
add('volume', 0.028316846592, ['ft3', 'ft³', 'cubic foot', 'cubic feet']);
add('volume', 1.6387064e-5, ['in3', 'in³', 'cubic inch', 'cubic inches']);
add('volume', 0.764554857984, ['yd3', 'yd³', 'cubic yard', 'cubic yards']);

// Area (square meters)
add('area', 1, ['m2', 'm²', 'square meter', 'square meters']);
add('area', 1e6, ['km2', 'km²']);
add('area', 1e-4, ['cm2', 'cm²']);
add('area', 1e-6, ['mm2', 'mm²']);
add('area', 0.09290304, ['ft2', 'ft²', 'sq ft', 'square foot', 'square feet']);
add('area', 0.00064516, ['in2', 'in²', 'sq in', 'square inch', 'square inches']);
add('area', 0.83612736, ['yd2', 'yd²', 'sq yd']);
add('area', 2589988.110336, ['mi2', 'mi²', 'sq mi', 'square mile', 'square miles']);
add('area', 4046.8564224, ['acre', 'acres']);
add('area', 10000, ['ha', 'hectare', 'hectares']);

// Speed (meters per second)
add('speed', 1, ['m/s', 'mps']);
add('speed', 1 / 3.6, ['km/h', 'kph', 'kmh', 'km/hr']);
add('speed', 0.44704, ['mph', 'mi/h', 'mi/hr']);
add('speed', 0.3048, ['ft/s', 'fps']);
add('speed', 1852 / 3600, ['knot', 'knots', 'kn', 'kt']);
add('speed', 0.00508, ['fpm', 'ft/min']);

// Temperature (kelvin), affine: K = (x + off) · k
add('temperature', 1, ['K', 'kelvin']);
add('temperature', 1, ['°C', 'C', 'degC', 'celsius'], 273.15);
add('temperature', 5 / 9, ['°F', 'F', 'degF', 'fahrenheit'], 459.67);
add('temperature', 5 / 9, ['°R', 'R', 'rankine']);

// Data (bits). kB/MB/GB/TB are powers of 1000; KiB/MiB/GiB/TiB are powers of 1024.
add('data', 1, ['b', 'bit', 'bits']);
add('data', 8, ['B', 'byte', 'bytes']);
add('data', 1e3, ['kb', 'kbit', 'kilobit', 'kilobits']);
add('data', 1e6, ['Mb', 'Mbit', 'megabit', 'megabits']);
add('data', 1e9, ['Gb', 'Gbit', 'gigabit', 'gigabits']);
add('data', 1e12, ['Tb', 'Tbit', 'terabit', 'terabits']);
add('data', 8e3, ['kB', 'KB', 'kilobyte', 'kilobytes']);
add('data', 8e6, ['MB', 'megabyte', 'megabytes']);
add('data', 8e9, ['GB', 'gigabyte', 'gigabytes']);
add('data', 8e12, ['TB', 'terabyte', 'terabytes']);
add('data', 8 * 2 ** 10, ['KiB', 'kibibyte', 'kibibytes']);
add('data', 8 * 2 ** 20, ['MiB', 'mebibyte', 'mebibytes']);
add('data', 8 * 2 ** 30, ['GiB', 'gibibyte', 'gibibytes']);
add('data', 8 * 2 ** 40, ['TiB', 'tebibyte', 'tebibytes']);

// Angle (radians)
add('angle', 1, ['rad', 'radian', 'radians']);
add('angle', Math.PI / 180, ['deg', '°', 'degree', 'degrees']);
add('angle', Math.PI / 200, ['grad', 'gon', 'gradian', 'gradians']);
add('angle', 2 * Math.PI, ['turn', 'turns', 'rev', 'revs', 'revolution', 'revolutions']);
add('angle', Math.PI / 10800, ['arcmin', 'arcminute', 'arcminutes']);
add('angle', Math.PI / 648000, ['arcsec', 'arcsecond', 'arcseconds']);

// Unqualified pressure units keep the reading's reference. Two explicit references use standard atmosphere.
add('pressure', 1, ['Pa', 'pascal', 'pascals']);
add('pressure', 1e-3, ['mPa', 'millipascal', 'millipascals']);
add('pressure', 100, ['hPa']);
add('pressure', 1000, ['kPa']);
add('pressure', 1e6, ['MPa']);
add('pressure', 1e5, ['bar', 'bars']);
add('pressure', 100, ['mbar', 'millibar', 'millibars']);
const PA_PER_PSI = 6894.757293168;
add('pressure', PA_PER_PSI, ['psi', 'lb/in2']);
add('pressure', PA_PER_PSI, ['psig']).pressureReference = 'gauge';
add('pressure', PA_PER_PSI, ['psia']).pressureReference = 'absolute';
add('pressure', 1000, ['kPag', 'kPa gauge']).pressureReference = 'gauge';
add('pressure', 1000, ['kPaa', 'kPa absolute']).pressureReference = 'absolute';
add('pressure', 101325, ['atm', 'atmosphere', 'atmospheres']);
add('pressure', 3386.389, ['inHg', 'in Hg', 'in. Hg', 'inches of mercury']);
add('pressure', 133.322387415, ['mmHg', 'mm Hg', 'torr', 'Torr']);
add('pressure', 0.133322387415, ['micronHg', 'microns Hg', 'mTorr', 'mtorr']);
add('pressure', 249.08891, ['inH2O', 'inwc', 'in wc', 'in. w.c.', 'in w.c.', 'wc', 'in H2O']);
add('pressure', 2989.06692, ['ftH2O', 'ftwc', 'ft wc', 'ft w.c.', 'ft H2O', 'ft of water', 'feet of water']);
add('pressure', 9.80665, ['mmH2O', 'mmwc', 'mm wc', 'mm H2O']);

// Power (watts). Btu are International Table.
add('power', 1, ['W', 'watt', 'watts']);
add('power', 1e-3, ['mW', 'milliwatt', 'milliwatts']);
add('power', 1000, ['kW', 'kilowatt', 'kilowatts']);
add('power', 1e6, ['MW', 'megawatt', 'megawatts']);
add('power', 745.69987158227, ['hp', 'horsepower']);
add('power', 1055.05585262 / 3600, ['Btu/h', 'Btu/hr', 'BTU/h', 'BTU/hr', 'Btuh', 'BTUH']);
add('power', 1055.05585262 / 3.6, ['MBH', 'MBtu/h']);
const TON_OF_COOLING = add('power', (1055.05585262 / 3600) * 12000, ['TR', 'tonref', 'ton of refrigeration', 'tons of refrigeration', 'cooling ton', 'cooling tons']);

// Energy (joules)
add('energy', 1, ['J', 'joule', 'joules']);
add('energy', 1e-3, ['mJ', 'millijoule', 'millijoules']);
add('energy', 1000, ['kJ', 'kilojoule', 'kilojoules']);
add('energy', 1e6, ['MJ', 'megajoule', 'megajoules']);
add('energy', 1e9, ['GJ', 'gigajoule', 'gigajoules']);
add('energy', 3600, ['Wh', 'watt hour', 'watt hours']);
add('energy', 3.6, ['mWh', 'milliwatt hour', 'milliwatt hours']);
add('energy', 3.6e6, ['kWh', 'kilowatt hour', 'kilowatt hours']);
add('energy', 3.6e9, ['MWh', 'megawatt hour', 'megawatt hours']);
add('energy', 4.184, ['cal', 'calorie', 'calories']);
add('energy', 4184, ['kcal', 'Cal', 'kilocalorie', 'kilocalories', 'Calorie', 'Calories']);
add('energy', 1055.05585262, ['Btu', 'BTU', 'btu']);
add('energy', 105505585.262, ['therm', 'therms']);

add('force', 1, ['N', 'newton', 'newtons']);
add('force', 1000, ['kN', 'kilonewton', 'kilonewtons']);
add('force', 4.4482216152605, ['lbf', 'pound-force']);
add('current', 1, ['A', 'amp', 'ampere', 'amperes']);
add('voltage', 1, ['V', 'volt', 'volts']);
add('dimensionless', 1, ['1']);

// Volume flow (cubic meters per second). Gallons are US.
add('flow', 1, ['m3/s', 'm³/s']);
add('flow', 1 / 3600, ['m3/h', 'm³/h', 'm3/hr', 'm³/hr', 'cmh', 'CMH']);
add('flow', 1e-3, ['L/s', 'l/s', 'lps']);
add('flow', 1e-3 / 60, ['L/min', 'l/min', 'lpm']);
add('flow', 0.028316846592 / 60, ['CFM', 'cfm', 'ft3/min', 'ft³/min']);
add('flow', 0.003785411784 / 60, ['GPM', 'gpm', 'gal/min']);

// Specific enthalpy (joules per kilogram)
add('specific enthalpy', 1, ['J/kg']);
add('specific enthalpy', 1000, ['kJ/kg']);
add('specific enthalpy', 2326, ['Btu/lb', 'BTU/lb']);

// Humidity ratio (mass of water per mass of dry air)
add('humidity ratio', 1, ['kg/kg', 'lb/lb']);
add('humidity ratio', 1e-3, ['g/kg']);
add('humidity ratio', 1 / 7000, ['gr/lb', 'grains/lb']);

// Density (kilograms per cubic meter)
add('density', 1, ['kg/m3', 'kg/m³']);
add('density', 16.018463374, ['lb/ft3', 'lb/ft³']);

// Temperature difference (kelvin). A ΔT scales without the offset that a temperature has.
add('temperature difference', 1, ['dK', 'dC', 'delta K', 'delta C', 'ΔK', 'ΔC', 'Δ°C']);
add('temperature difference', 5 / 9, ['dF', 'delta F', 'ΔF', 'Δ°F']);
add('temperature difference', 5 / 9, ['dR', 'delta R', 'ΔR', 'Δ°R']);

// Thermal resistance (m²·K/W) and transmittance (W/m²·K), in the units building envelopes are rated in.
add('thermal resistance', 1, ['RSI']);
add('thermal resistance', 0.17611018, ['R-value', 'Rvalue', 'R-IP']);
add('thermal transmittance', 1, ['USI', 'W/m2K', 'W/m²K']);
add('thermal transmittance', 5.6782633, ['U-value', 'Uvalue', 'U-IP', 'Btu/hft2F']);

// Mixed-case short symbols (mJ, Ms, kN, pA, Cal) carry case-sensitive SI prefixes or unit meanings,
// so case-insensitive fallback applies only to all-lower, all-upper, multi-word, or plain Title Case words.
const TITLE_WORD = /^[A-Z][a-z]{3,}$/;
function allowCaseFallback(s: string): boolean {
  if (!/[a-z]/.test(s) || !/[A-Z]/.test(s)) return true;
  return s.includes(' ') || TITLE_WORD.test(s);
}

function candidates(raw: string): Unit[] {
  const s = raw.trim().replace(/\s+/g, ' ');
  if (s in UNITS) return [UNITS[s]];
  const squeezed = s.replace(/ /g, '').replace(/\^2$/, '2').replace(/\^3$/, '3');
  if (squeezed in UNITS) return [UNITS[squeezed]];
  if (!allowCaseFallback(s)) return [];
  return LOWER[s.toLowerCase()] ?? LOWER[squeezed.toLowerCase()] ?? [];
}

function lookup(raw: string, compound = true): Unit {
  const hits = candidates(raw);
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) {
    fail(`Unit "${raw}" is ambiguous. Use one of ${hits.map((u) => `"${u.name}"`).join(' or ')}${hits.every((u) => u.dim === 'data') ? ' (capital B is bytes, small b is bits)' : ''}`);
  }
  if (compound && /[*·×/^²³()]/.test(raw)) return compoundUnit(raw);
  return fail(`Unknown unit "${raw}". Check the unit symbol`);
}

function compoundUnit(raw: string): Unit {
  if (raw.length > 256) fail('Compound units must be at most 256 characters');
  const parts = raw.replace(/²/g, '^2').replace(/³/g, '^3').split(/([*·×/^()])/).map((s) => s.trim()).filter(Boolean);
  let at = 0;
  const invalid = () => fail(`Invalid compound unit "${raw}". Use products, quotients, or whole-number powers`);
  function product(depth: number): [Unit, number][] {
    if (depth > 12) invalid();
    const factors: [Unit, number][] = [];
    let sign = 1;
    do {
      const part = parts[at++];
      let group: [Unit, number][];
      if (part === '(') {
        group = product(depth + 1);
        if (parts[at++] !== ')') invalid();
      } else {
        if (!part || /^[*·×/^)]$/.test(part)) invalid();
        const unit = lookup(part, false);
        if (unit.dim === 'temperature') fail('Use temperature differences such as dC or dF in compound units');
        group = [[unit, 1]];
      }
      let power = sign;
      if (parts[at] === '^') {
        at++;
        const token = parts[at++];
        if (!/^[+-]?\d+$/.test(token ?? '') || Math.abs(Number(token)) > 12) invalid();
        power *= Number(token);
      }
      for (const [unit, n] of group) factors.push([unit, n * power]);
      const op = parts[at];
      if (op !== '/' && op !== '*' && op !== '·' && op !== '×') break;
      at++;
      sign = op === '/' ? -1 : 1;
    } while (true);
    return factors;
  }
  const factors = product(0);
  if (at !== parts.length || factors.some(([, n]) => Math.abs(n) > 12)) invalid();
  const powers = Array<number>(7).fill(0);
  let k = 1, exponent = 0;
  for (const [unit, n] of factors) {
    powersOf(unit)!.forEach((value, i) => { powers[i] += value * n; });
    const shift = Math.floor(Math.log2(unit.k));
    k *= (unit.k / 2 ** shift) ** n;
    const normalize = Math.floor(Math.log2(k));
    k /= 2 ** normalize;
    exponent += shift * n + normalize;
  }
  return { dim: 'compound unit', k, off: 0, name: raw, powers, exponent };
}

function findUnit(raw: string): Unit | null {
  try { return lookup(raw); } catch { return null; }
}

const EXAMPLES: Record<string, string[]> = {
  length: ['ft', 'm', 'km', 'mi'], mass: ['kg', 'lb'], time: ['min', 's', 'h'], volume: ['L', 'gal'], temperature: ['°C', '°F'],
  speed: ['km/h', 'mph'], area: ['m2', 'ft2'], pressure: ['kPa', 'psi'], energy: ['kJ', 'Btu'], power: ['kW', 'Btu/h'],
};
export function otherUnit(raw: string): string | null {
  const u = findUnit(raw);
  for (const n of (u && EXAMPLES[u.dim]) ?? []) if (n in UNITS && UNITS[n] !== u) return n;
  return null;
}

export function unitKind(raw: string): string | null {
  return findUnit(raw)?.dim ?? null;
}

export function isUnit(raw: string): boolean {
  return findUnit(raw) !== null;
}

const converterCache = new Lru<string, (x: number) => number>(256);

export function unitConverter(from: string, to: string): (x: number) => number {
  const key = `${from.length}:${from}:${to}`;
  const cached = converterCache.get(key);
  if (cached) return cached;
  let a = lookup(from), b = lookup(to);
  // "ton" is mass until the other side is power, like convert(36000, "Btu/h", "ton").
  if (isTon(b) && compatible(a, TON_OF_COOLING)) b = TON_OF_COOLING;
  if (isTon(a) && compatible(b, TON_OF_COOLING)) a = TON_OF_COOLING;
  if (!compatible(a, b)) fail(`Can't convert ${from} (${a.dim}) to ${to} (${b.dim})`);
  // Combine the scales before multiplying: going through the base unit can overflow or underflow.
  const ratio = a.k / b.k;
  const exponent = (a.exponent ?? 0) - (b.exponent ?? 0);
  const scale = timesPowerOfTwo(ratio, exponent);
  const changeReference = a.pressureReference && b.pressureReference && a.pressureReference !== b.pressureReference;
  const offsetInTarget = changeReference ? (a.pressureReference === 'gauge' ? 101325 : -101325) / b.k : -b.off;
  const isTemp = a.dim === 'temperature';
  const sameUnit = a === b;
  const minTemp = -a.off;
  const fromName = a.name, toName = b.name, aOff = a.off;
  const normalScale = Number.isFinite(scale) && scale >= 2 ** -1022;
  const fn = (x: number): number => {
    if (!Number.isFinite(x)) fail('The value to convert must be finite');
    if (isTemp && x < minTemp) fail(`Temperature can't be below absolute zero (${minTemp} ${fromName})`);
    if (sameUnit) return x;
    const offset = x + aOff;
    let mid = 0;
    if (offset !== 0) {
      if (normalScale) mid = offset * scale;
      else {
        const shift = binaryExponent(offset);
        mid = timesPowerOfTwo((offset / 2 ** shift) * ratio, shift + exponent);
      }
    }
    const result = mid + offsetInTarget;
    if (!Number.isFinite(result)) failOverflow(`The result in ${toName} is too large to calculate`);
    return snap(result, Math.abs(mid));
  };
  converterCache.set(key, fn);
  return fn;
}

const isTon = (u: Unit): boolean => u === UNITS.ton;

const POW10_OFFSET = 300;
const POW10 = new Float64Array(601);
for (let i = -POW10_OFFSET; i <= POW10_OFFSET; i++) POW10[i + POW10_OFFSET] = Number(`1e${i}`);

/**
 * Round away float noise measured against the size of the intermediate value, not the result:
 * 0 °C → °F passes through 491.67 − 459.67, so the noise is a few ulps of 491.67.
 */
function snap(r: number, scale: number): number {
  if (!Number.isFinite(r) || r === 0) return r;
  const ar = Math.abs(r);
  const tol = Math.max(ar, scale) * (Number.EPSILON * 8);
  if (ar <= tol) return 0;
  // Whole numbers below 1e13 with sub-half tolerance cannot snap to any distinct shorter decimal.
  if (tol < 0.5 && ar < 1e13 && Number.isInteger(r)) return r;
  // Fast arithmetic path: for normal scales, at most one 13-digit decimal can fall within tol.
  if (ar > 1e-285 && ar < 1e285) {
    const k = 12 - Math.floor(Math.log10(ar));
    if (k >= -22 && k <= 22 && scale <= 20 * ar) {
      const p10 = k >= 0 ? POW10[k + POW10_OFFSET] : POW10[-k + POW10_OFFSET];
      const q = k >= 0 ? Math.round(ar * p10) / p10 : Math.round(ar / p10) * p10;
      const err = Math.abs(q - ar);
      if (err <= tol) return r < 0 ? -q : q;
      if (err > tol + ar * (Number.EPSILON * 32)) return r;
    } else if (k >= -285 && k <= 285) {
      const p10 = k >= 0 ? POW10[k + POW10_OFFSET] : POW10[-k + POW10_OFFSET];
      const q = k >= 0 ? Math.round(ar * p10) / p10 : Math.round(ar / p10) * p10;
      if (Math.abs(q - ar) > tol + ar * (Number.EPSILON * 32)) return r;
    }
  }
  const s13 = Number(r.toPrecision(13));
  if (!(Math.abs(s13 - r) <= tol)) return r;
  for (let p = 1; p < 13; p++) {
    const s = Number(r.toPrecision(p));
    if (Math.abs(s - r) <= tol) return s;
  }
  return s13;
}

/** 1/2, 2 1/2 and 2½, or a plain number with its digits grouped by spaces or commas. */
const QUANTITY = String.raw`(?:(?:\d[\d,]*\s+)?\d+[/⁄∕]\d+|\d*\s*[${VULGAR_FRACTIONS}]|[\d.,]+(?:[ \u00a0\u2009\u202f][\d.,]+)*(?:[eᴇ][+−⁻–-]?\d+)?)`;
const ONE_UNIT = new RegExp(`^(?:convert\\s+)?([+−-]?${QUANTITY})(.*)$`, 'is');
const TWO_UNITS = new RegExp(String.raw`^(?:convert\s+)?([+−-]?)(\d[\d,]*)\s*([a-z]+)\s*(${QUANTITY})\s*([a-z]+)$`, 'i');
const SEPARATOR = /\s(?:to|in|into|as|->|→)(?=\s)/gi;
/** "in" is a unit and a separator, and 5 in in in has all three of its uses. */
const MAX_SEPARATORS = 3;
/** The pairs people say together, the smaller unit second, with how many of it make one of the larger. */
const PAIRS: [string, string, number][] = [['ft', 'in', 12], ['lb', 'oz', 16], ['h', 'min', 60]];

/** A quantity as an expression can hold it, or null when it isn't one number. A space can also mean multiplication. */
function quantityText(typed: string): string | null {
  let text = typed.trim();
  if (text.includes(',')) {
    if (!/^[+−-]?\d{1,3}(?:,\d{3})+(?:\.\d*)?(?:[eᴇ][+−⁻–-]?\d+)?$/i.test(text.split(/\s/)[0])) return null;
    text = text.replaceAll(',', '');
  }
  try {
    const tree = parse(text);
    const n = tree.k === 'un' ? tree.a : tree;
    if (n.k === 'num') return `${tree === n ? '' : '-'}${n.s}`;
    // The minus of -1/2 belongs to the 1.
    const over = n.k === 'bin' && n.op === '/' ? n.a.k === 'un' ? n.a.a : n.a : null;
    return isMixed(n) || (over?.k === 'num' && n.k === 'bin' && n.b.k === 'num') ? text : null;
  } catch {
    return null;
  }
}

/** 5 ft 11 in as [5*12 + 11, in], or null when it isn't one of the pairs. */
function twoUnits(typed: string, known: (name: string) => boolean): [string, string] | null {
  const m = TWO_UNITS.exec(typed);
  if (!m || !known(m[3]) || !known(m[5])) return null;
  const is = (name: string, unit: string) => candidates(name).includes(UNITS[unit]);
  // After hours, m can only be minutes: 1h 30m.
  const pair = PAIRS.find(([big, small]) => is(m[3], big) && (is(m[5], small) || (big === 'h' && m[5] === 'm')));
  const big = quantityText(m[2]), small = quantityText(m[4]);
  if (!pair || big === null || small === null) return null;
  const sum = `${big}*${pair[2]} + ${small}`;
  return [m[1] && m[1] !== '+' ? `-(${sum})` : sum, pair[1]];
}

/**
 * "5 mi to km" (or in, into, as, →) written as convert(5, "mi", "km"), or null when the line isn't that or either unit
 * is unknown or ambiguous. Lines like this are worked out as the convert call they name. 5 ft 11 in to cm counts the
 * whole length in the smaller unit: convert(5*12 + 11, "in", "cm").
 */
export function unitPhrase(text: string, known: (name: string) => boolean = isUnit): string | null {
  if (text.length > MAX_EXPR_LENGTH) return null;
  let tries = 0;
  for (const separator of text.matchAll(SEPARATOR)) {
    if (++tries > MAX_SEPARATORS) return null;
    const left = text.slice(0, separator.index).trim();
    const to = text.slice(separator.index + separator[0].length).trim();
    const one = ONE_UNIT.exec(left);
    if (!one || !to || !known(to)) continue;
    const from = one[2].trim();
    const [value, unit] = from && known(from) ? [quantityText(one[1]), from] : twoUnits(left, known) ?? [null, from];
    if (value !== null) return `convert(${value}, ${JSON.stringify(unit)}, ${JSON.stringify(to)})`;
  }
  return null;
}
