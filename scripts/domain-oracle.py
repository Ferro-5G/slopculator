"""Seeded expression checks. Install numpy scipy psychrolib CoolProp in a Python venv,
then run npm run fuzz:math -- 20261210 55000 domains with the venv active.
"""
import cmath
import json
import math
import random
import statistics
import sys
from decimal import Decimal as D
from fractions import Fraction as F

import numpy as np
import psychrolib as air
from CoolProp import AbstractState, QT_INPUTS, PT_INPUTS, PSmass_INPUTS
from scipy import special

rng = random.Random(int(sys.argv[1]))
air.SetUnitSystem(air.SI)
air.PSYCHROLIB_TOLERANCE = 1e-8
fluids = {name: AbstractState("HEOS", name) for name in ("R134a", "R22", "R32")}


def case(name, expr, value, **tolerance):
    if isinstance(value, complex):
        value = [value.real, value.imag]
    print(json.dumps([name, expr, value, tolerance], allow_nan=False, separators=(",", ":")))


def matrix(i):
    n = rng.randint(2, 5)
    a = np.array([[rng.randint(-8, 8) for _ in range(n)] for _ in range(n)])
    a += np.diag(np.sum(abs(a), axis=1) + 1)
    if i % 7 == 0:
        a[-1] = a[0]
    b = np.array([[rng.randint(-20, 20)] for _ in range(n)])
    op = i % 6
    if op == 5:
        # Two nearby, exactly representable pivots. The determinant is exactly k*d.
        k, d = rng.randint(1, 255), 2.0 ** -rng.randint(18, 32)
        case("matrix close pivots", f"det([[{k},1],[{k},{D.from_float(1+d):f}]])", k*d, abs=0)
        return
    if op in (2, 3) and i % 7 == 0:
        value = "error"
    elif op == 0:
        value = round(np.linalg.det(a))  # integer determinant
    elif op == 1:
        value = int(np.linalg.matrix_rank(a))
    elif op == 2:
        value = np.linalg.inv(a).tolist()
    elif op == 3:
        value = np.linalg.solve(a, b).tolist()
    else:
        # Transpose runs every sixth case. Cycle through square, wide and tall matrices.
        shape = (i // 6) % 3
        if shape == 1:
            a = a[:-1]
        elif shape == 2:
            a = a[:, :-1]
        value = a.T.tolist()
    fn = ["det", "rank", "inv", "linsolve", "transpose"][op]
    args = str(a.tolist()) + ("," + str(b.tolist()) if op == 3 else "")
    case("matrix " + fn, f"{fn}({args})", value, abs=2e-13)


def imaginary(z):
    return f"({z.real!r}+({z.imag!r})*i)"


def complex_case(i):
    x, y = (rng.randint(1, 10000)/128 * rng.choice((-1, 1)) for _ in range(2))
    op = i % 14
    if op < 3:
        # Probe either side of the negative real axis with a normal or subnormal imaginary component.
        z = complex(-abs(x), math.copysign(10.**-rng.randint(1, 320), y))
        fn, f = [("sqrt", cmath.sqrt), ("ln", cmath.log), ("arg", cmath.phase)][op]
        case("complex cut " + fn, f"{fn}({imaginary(z)})", f(z))
    elif op < 7:
        z = complex(x, y)
        fn, f = [("exp", cmath.exp), ("sin", cmath.sin), ("cos", cmath.cos), ("tan", cmath.tan)][op-3]
        case("complex " + fn, f"{fn}({imaginary(z)})", f(z))
    elif op == 7:
        z = complex(x, y)
        r, angle = cmath.polar(z)
        field, value = rng.choice([("r", r), ("θ", angle)])
        case("complex polar", f"polar({imaginary(z)})", value, field=field)
    elif op == 8:
        r = abs(x)*10.**rng.randint(-250, 250)
        case("complex rectangular", f"{r}*exp(({y})*i)", cmath.rect(r, y))
    elif op == 11:
        z = complex(1, math.copysign(10.**-rng.randint(4, 150), y))
        case("complex log near one", f"ln({imaginary(z)})", cmath.log(z))
    elif op == 12:
        z = complex(x/32, float(rng.randrange(2**51, 2**53)))
        case("complex large phase", f"exp({imaginary(z)})", cmath.exp(z))
    elif op == 13:
        z = complex(-rng.randint(1, 15)*1e-305, rng.randrange(3, 31, 2)*math.ulp(0.))
        case("complex subnormal root", f"sqrt({imaginary(z)})", cmath.sqrt(z))
    else:
        # Exact decimal ratios/products avoid overflow in the reference's intermediate values.
        e = rng.randint(-305, 304)
        a, b, c, d = [D(rng.randint(1, 25)).scaleb(k) for k in (e, e, -e if op == 9 else e, -e if op == 9 else e)]
        z, w = f"({a}+{b}*i)", f"({c}+{d}*i)"
        if op == 9:
            case("complex scaled product", f"{z}*{w}", [float(a*c-b*d), float(a*d+b*c)], abs=1e-12)
        else:
            case("complex scaled quotient", f"{z}/{w}", [float((a*c+b*d)/(c*c+d*d)), float((b*c-a*d)/(c*c+d*d))], abs=1e-15)


def stats(i):
    op = i % 11
    if op < 5:
        offset = rng.choice((0, 2**45, -(2**45)))
        xs = [offset + rng.randint(-10000, 10000) for _ in range(rng.randint(2, 16))]
        q = rng.randint(0, 8)/8
        name = ["mean", "vars", "stdev", "varp", "quantile"][op]
        want = [statistics.mean(xs), statistics.variance(xs), statistics.stdev(xs),
                statistics.pvariance(xs), float(np.quantile(xs, q))][op]
        args = "{" + ",".join(map(str, xs)) + "}" + (f",{q}" if op == 4 else "")
        case("statistics " + name, f"{name}({args})", want)
        return
    df, k = rng.randint(1, 120), rng.randint(1, 180)
    x = 10**rng.uniform(-0.5, 1.55)
    if op == 5:
        case("normal survival", f"normright({x})", special.ndtr(-x))
    elif op == 6:
        if i % 3 == 0:
            x = 10.**rng.uniform(154, 307)
            nu = rng.choice((.5, 1, 1.5, 2))
            # For these x, the next asymptotic term is below double precision.
            tail = (math.atan(1/x)/math.pi if nu == 1 else
                    math.exp((nu/2)*(math.log(nu)-2*math.log(x))-math.log(nu)-special.betaln(nu/2, .5)))
            if i % 2:
                case("Student extreme tail", f"tcdf({x},inf,{nu})", tail)
            else:
                density = math.exp(-.5*math.log(nu)-special.betaln(nu/2, .5)
                                   -(nu+1)/2*(2*math.log(x)-math.log(nu)))
                case("Student extreme density", f"tpdf({x},{nu})", density)
        else:
            case("Student survival", f"tcdf({x},inf,{df})", special.stdtr(df, -x))
    elif op == 7:
        x *= df/3
        case("chi-square survival", f"chi2cdf({x},inf,{df})", special.gammaincc(df/2, x/2))
    elif op in (8, 9):
        n, p = k + rng.randint(1, 150), rng.randint(1, 99)/100
        if op == 8:
            case("binomial survival", f"binomge({n},{p},{k})", special.betainc(k, n-k+1, p))
        else:
            case("binomial lower", f"binomcdf({n},{p},{k})", special.betainc(n-k, k+1, 1-p))
    else:
        rate = rng.uniform(0.01, 500)
        case("Poisson lower", f"poissoncdf({rate},{k})", special.gammaincc(k+1, rate))


def convert(value, *units):
    for a, b in zip(units, units[1:]):
        value = f'convert({value},"{a}","{b}")'
    return value


def units(i):
    x = F(rng.randint(1, 100000), 16)
    op = i % 7
    if op == 0:
        x -= 270
        case("temperature chain", convert(float(x), "°C", "°F", "K", "°F"), float(x*9/5+32), abs=2e-12)
    elif op == 1:
        x -= 10
        case("gauge to absolute", convert(float(x), "psig", "psia", "kPa"), float(x*F("6.894757293168")+F("101.325")))
    elif op == 2:
        case("absolute to gauge", convert(float(x), "bar", "psia", "psig"), float((x*100-F("101.325"))/F("6.894757293168")))
    elif op == 3:
        case("energy chain", convert(float(x), "kWh", "Btu", "kg*m^2/s^2"), float(x*3600000))
    elif op == 4:
        case("power chain", convert(float(x), "Btu/h", "W", "kJ/min"), float(x*F("1055.05585262")/60000))
    elif op == 5:
        case("flow chain", convert(float(x), "GPM", "ft^3/min", "L/s"), float(x*F("3.785411784")/60))
    else:
        case("compound chain", convert(float(x), "kW/(m^2*dC)", "W/(ft^2*dF)", "W/(m^2*dC)"), float(x*1000))


def hvac(i):
    t = rng.uniform(-90, 85)
    rh = rng.choice([1., rng.uniform(.015, .985), 0., .999999])
    z = rng.uniform(-450, 6500)
    p, vp = air.GetStandardAtmPressure(z), rh*air.GetSatVapPres(t)
    args = f'{t},{rh},{z},"SI"'
    op = i % 10
    if op < 4:
        name = ["humratio", "enthalpy", "specvol", "airdensity"][op]
        if vp >= p:
            want = "error"
        else:
            # PsychroLib floors dry air at 1e-7. Use the physical ratio below its floor.
            w = .621945*vp/(p-vp)
            want = [w, 1.006*t+w*(2501+1.86*t), 287.042*(t+273.15)*(1+1.607858*w)/p,
                    (1+w)*p/(287.042*(t+273.15)*(1+1.607858*w))][op]
        case("moist air " + name, f"{name}({args})", want, rel=2e-10)
    elif op == 4:
        case("water saturation", f'psat({t},"SI")', air.GetSatVapPres(t)/1000)
    elif op == 5:
        case("saturated wet bulb", f'wetbulb({t},1,{z},"SI")', t if air.GetSatVapPres(t) < p else "error", abs=1e-7)
    elif op == 6:
        te, tc = rng.uniform(-65, 5), rng.uniform(25, 85)
        case("Carnot COP", f'carnotcop({te},{tc},"SI")', (te+273.15)/(tc-te))
    else:
        name, state = rng.choice(list(fluids.items()))
        te, tc = rng.uniform(-10, 9), rng.uniform(29, 43)
        if op < 9:
            q = op-7
            state.update(QT_INPUTS, q, te+273.15)
            fn = "pbubble" if q == 0 else "pdew"
            # Table interpolation and pressure rounding allow 0.08 kPa absolute error here.
            case("refrigerant " + fn, f'{fn}("{name}",{te},{z},"SI")', (state.p()-p)/1000, abs=.08, rel=0)
        else:
            sh, eff = rng.uniform(2, 8), rng.uniform(.75, .95)
            state.update(QT_INPUTS, 1, te+273.15)
            pe = state.p()
            state.update(QT_INPUTS, 0, tc+273.15)
            pc, h3 = state.p(), state.hmass()
            state.update(PT_INPUTS, pe, te+sh+273.15)
            h1, s1 = state.hmass(), state.smass()
            state.update(PSmass_INPUTS, pc, s1)
            cop = (h1-h3)*eff/(state.hmass()-h1)
            case("refrigerant cycle COP", f'refcycle("{name}",{te},{tc},{sh},0,{eff},"SI").COP', cop, rel=.01, abs=.0005)


domains = [matrix, complex_case, stats, units, hvac]
for i in range(int(sys.argv[2])):
    domains[i % len(domains)](i // len(domains))

for t in (-100, .01, 200):
    case("moist air endpoints", f'psat({t},"SI")', air.GetSatVapPres(t)/1000)
for expr in ('psat(200.01,"SI")', 'humratio(120,1,6500,"SI")', 'psych(30,101,0,"SI")',
             'refcycle("R134a",110,40)', 'pdew("R22",-61)', 'convert(-273.151,"°C","K")'):
    case("domain bounds", expr, "error")
for source, freezing in (("K", 0), ("°F", -459.67), ("°C", -273.15)):
    case("absolute zero", convert(freezing, source, "°C", "°F", "K"), 0)
