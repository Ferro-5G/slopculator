import { describe, expect, it } from 'vitest';
import { cleanSettings, evaluateDocument } from '../src/engine/document';
import { readError } from '../src/engine/errors';
import { unitConverter } from '../src/engine/units';
import { text } from '../src/engine/values';

const line = (src: string) => evaluateDocument([{ id: 'a', kind: 'expr', text: src }], cleanSettings({}))[0];

describe('engineering edge cases', () => {
  it.each([
    'convert(-1,"K","K")', 'convert(-274,"degC","K")', 'convert(-460,"°F","°C")',
    'convert(inf,"m","m")', 'convert(1e308,"m","mm")', 'convert(1,"constructor","m")', 'convert(1,"m","kg")',
    'ductsize(1e308,.1)', 'ductdia(-1,500)', 'pipeloss(-1,1,150)', 'velfromvp(-1,"SI")',
    'fanlaws(1,1,1,100,-1)', 'fanpower(-1,1)', 'achflow(-1,1000)', 'ventair(1,1,-1,1)',
    'pumppower(1,-1)', 'valvecv(-1,1)', 'valveflow(-1,1)', 'gasinput(-1,1)', 'elecpower(-1,1)',
    'ptchart("unknown",50)', 'sattemp("R410A",-200,"SI")', 'refcycle("R410A",1,0,"SI")',
    'coil(1e308,75,50,55,90)', 'fanlaws(1e308,1e308,1e308,1,10)',
    'pipeloss({1,inf},1,150)', 'ductvel(inf,12)', 'ptchart("R410A",inf)', 'refprops("R410A",inf)',
  ])('reports a calculator error for %s', (src) => {
    const result = line(src);
    expect(result.error).toBeTruthy();
    expect(readError(result.error!).k).toBe('other');
    expect(result.value).toBeUndefined();
  });

  it('keeps supported aliases and the absolute zero boundary', () => {
    expect(unitConverter('degC', 'K')(-273.15)).toBe(0);
    expect(unitConverter('°F', 'K')(-459.67)).toBe(0);
    expect(unitConverter('K', '°C')(0)).toBe(-273.15);
    expect(unitConverter('ft3', 'L')(1)).toBeCloseTo(28.316846592);
    expect(unitConverter('in2', 'm2')(1)).toBe(0.00064516);
    expect(unitConverter('m/s', 'mph')(1)).toBeCloseTo(2.23694);
    expect(unitConverter(' cfm ', 'L/s')(1)).toBeCloseTo(0.4719474432);
    expect(unitConverter('kPa', 'PSI')(1)).toBeCloseTo(0.1450377377);
    expect(unitConverter('btu/h', 'ton')(12000)).toBe(1);
    expect(unitConverter('ton', 'kW')(1)).toBeCloseTo(3.516852842);
    expect(unitConverter('cm', 'mm')(Number.MIN_VALUE)).toBe(5e-323);
  });

  it('tracks dynamic unit variables and snaps float noise cleanly across repeated conversions', () => {
    const withVar = (unit: string) => evaluateDocument([
      { id: 'u', kind: 'expr', text: `u = "${unit}"` },
      { id: 'c', kind: 'expr', text: 'convert(10, "mi", u)' },
    ], cleanSettings({}))[1].value;
    expect(withVar('km')).toBe(16.09344);
    expect(withVar('ft')).toBe(52800);
    // Repeated literal conversion in a graph keeps exact snapping on affine and compound units.
    const g = evaluateDocument([{ id: 'g', kind: 'expr', text: 'y = convert(x, "°C", "°F")' }], cleanSettings({}))[0].graph[0] as { f: (x: number) => number };
    expect(g.f(0)).toBe(32);
    expect(g.f(100)).toBe(212);
    expect(g.f(-40)).toBe(-40);
    const compound = evaluateDocument([{ id: 'c', kind: 'expr', text: 'y = convert(x, "kg*m^2/s^2", "J")' }], cleanSettings({}))[0].graph[0] as { f: (x: number) => number };
    expect(compound.f(0.1 + 0.2)).toBe(0.3);
    expect(compound.f(42.5)).toBe(42.5);
  });

  it('distinguishes case-sensitive SI prefixes and never silently swaps milli/mega or kN/kn', () => {
    expect(line('5 mJ to J').value).toBeCloseTo(0.005, 12);
    expect(line('5 MJ to J').value).toBe(5e6);
    expect(line('5 mPa to Pa').value).toBeCloseTo(0.005, 12);
    expect(line('5 MPa to Pa').value).toBe(5e6);
    expect(line('200 mWh to Wh').value).toBeCloseTo(0.2, 12);
    expect(line('3 Mg to kg').value).toBe(3000);
    expect(line('convert(1, "ML", "L")').value).toBe(1e6);
    expect(line('1 Mm to m').value).toBe(1e6);
    expect(line('convert(100, "Cal", "J")').value).toBeCloseTo(418400, 6);
    expect(line('convert(100, "cal", "J")').value).toBeCloseTo(418.4, 6);
    expect(line('convert(5, "kN", "lbf")').value).toBeCloseTo(5000 / 4.4482216152605, 6);
    expect(line('convert(1, "Ms", "s")').error).toMatch(/Unknown unit/);
    expect(line('convert(1, "pA", "A")').error).toMatch(/Unknown unit/);
    expect(line('convert(1, "KG", "g")').value).toBe(1000);
    expect(line('convert(1, "KM", "m")').value).toBe(1000);
  });

  it('keeps finite answers for zero flow, extreme geometry and extreme voltages', () => {
    expect(line('ductloss(0, 12)').value).toBe(0);
    expect(line('ductloss(5e-324, 12)').value).toBe(0);
    expect(line('pipeloss(0, 1, 150, "SI")').value).toBe(0);
    expect(line('elecpower(240, 10, 0, 3)').value).toBe(0);
    expect(line('voltimbalance(1e308, 1e308, 1e308)').value).toBe(0);
    expect(Number.isFinite(line('eqdia(1e308,12)').value)).toBe(true);
    const size = line('rectduct(100, 1e-10)').value;
    expect(typeof size).toBe('number');
    expect(line(`eqdia(${size},1e-10)`).value).toBeCloseTo(100);
    expect(line('waterheat(1e308, .001)').value).toBe(5e307);
    expect(line('waterflow(1e308, 1e308)').value).toBe(.002);
    expect(line('bypassfactor(75,55,50)').value).toBe(.2);
    expect(line('targetsuperheat(20,35,"SI")').value).toBeCloseTo((3 * 20 - 35) / 2 - 40 / 9);
  });

  it('keeps representable results when HVAC intermediates overflow', () => {
    expect(line('velfromvp(1.6e308,"SI")').value as number / 1e154).toBeCloseTo(Math.sqrt(1.6 / 0.602));
    expect(line('ductvel(1e308,1e155,1e155)').value).toBeCloseTo(1.44, 9);
    expect(line('pipevel(1e308,1e155)').value).toBeCloseTo(0.00408495, 9);
    expect(line('waterheat(1e-320,1e308)').value as number / 1e-10).toBeCloseTo(5, 3);
    expect(line('targetsuperheat(1e308,95)').value).toBe(1.5e308);
    expect(line('pipeloss(1e200,1e80,150)').value as number / 1e-20).toBeCloseTo(0.2083 * (100/150)**1.852 * 10**1.16, 8);
  });

  it('reports undefined sensible heat ratios as text and keeps the coil record', () => {
    for (const src of ['coil(0,75,50,55,90)', 'coilwb(1000,75,63,75,63)']) {
      const value = line(src).value;
      expect(value).toMatchObject({ t: 'record' });
      const rows = typeof value === 'object' && value.t === 'record' ? value.rows : [];
      expect(rows.find((r) => r.key === 'total')?.value).toBe(0);
      expect(rows.find((r) => r.key === 'SHR')?.value).toEqual(text('No sensible heat ratio at zero total load'));
    }
  });

  it('round-trips saturation table endpoints and recognizes explicit SI and IP', () => {
    for (const src of [
      'tdew("R410A",pdew("R410A",-40,"SI"),"SI")',
      'tdew("R410A",pdew("R410A",-40,"IP"),"IP")',
    ]) expect(line(src).value).toBeCloseTo(-40, 8);
    expect(readError(line('ptchart("SI")').error!).k).toBe('arity');
    expect(readError(line('waterflow(7,0,"SI")').error!).k).toBe('divZero');
  });
});
