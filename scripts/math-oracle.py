"""Generate repeatable calculator cases with Python's standard library."""
import json
import math
import random
import sys
from decimal import Decimal as D, getcontext
from fractions import Fraction as F

getcontext().prec = 90
rng = random.Random(int(sys.argv[1]))
count = int(sys.argv[2])


def emit(group, expr, expected, **options):
    print(json.dumps([group, expr, expected, options], allow_nan=False))


def tree(depth):
    if not depth or rng.randrange(4) == 0:
        n = rng.randint(-700, 700)
        return str(n), F(n)
    a, x = tree(depth - 1)
    b, y = tree(depth - 1)
    op = rng.choice(["+", "-", "*", "/"] if y else ["+", "-", "*"])
    if op == "+":
        value = x + y
    elif op == "-":
        value = x - y
    elif op == "*":
        value = x * y
    else:
        value = x / y
    return f"({a}{op}{b})", value


for i in range(count):
    a, b, c = (rng.randint(1, 999) for _ in range(3))
    k = i % 20
    if k == 0:
        expr, value = tree(rng.randint(2, 5))
        emit("arithmetic tree", expr, float(value))
    elif k == 1:
        emit("precedence", f"-{a}^2+{b}/2({c}+1)", float(-a*a + F(b, 2*(c+1))))
    elif k == 2:
        exponent = rng.randint(-320, 290)
        sep = rng.choice(["\u00a0", "\u2009", "\u202f"])
        number = f"{a}{b:03}.{c:03}{b:03}e{exponent}"
        pasted = f"{a}{sep}{b:03}.{c:03}{sep}{b:03}E{exponent}".replace("-", "−")
        emit("grouped scientific", pasted, float(D(number)))
    elif k == 3:
        norm = b*b + c*c
        emit("complex", f"({a}-{b}i)/({b}+{c}i)",
             [float(F(a*b-b*c, norm)), float(F(-b*b-a*c, norm))])
    elif k == 4:
        emit("percentage", f"{a}+{b}%-{c}%", float(F(a*(100+b)*(100-c), 10000)))
    elif k == 5:
        unit, to, scale = rng.choice([("ft", "m", D(".3048")), ("hr", "s", D(3600)),
                                      ("in^2", "cm^2", D("2.54")**2), ("mph", "m/s", D(".44704"))])
        emit("units", f'convert({a}/{b},"{unit}","{to}")', float(D(a)/D(b)*scale))
    elif k == 6:
        rate = D(b-500)/10000
        periods = rng.randint(1, 180)
        factor = (1+rate)**periods
        fn = rng.choice(["pmt", "fvannuity", "pvannuity"])
        if rate:
            unit = {"pmt": rate/(1-1/factor), "fvannuity": (factor-1)/rate,
                    "pvannuity": (1-1/factor)/rate}[fn]
        else:
            unit = 1/D(periods) if fn == "pmt" else periods
        emit("finance", f"{fn}({rate},{periods},{a})", float(a*unit))
    elif k == 7:
        xs = [rng.randint(-100000, 100000) for _ in range(7)]
        mean = F(sum(xs), len(xs))
        variance = sum((x-mean)**2 for x in xs)/len(xs)
        fn, expected = rng.choice([("mean", float(mean)), ("varp", float(variance)),
                                   ("sdp", math.sqrt(variance))])
        emit("statistics", f'{fn}({{{",".join(map(str, xs))}}})', expected)
    elif k == 8:
        p = a/8
        x = p + rng.choice([-1, 0, 1]) * b/16 if i % 3 else p
        emit("pole sample", f"y={c}/(x-{p})", c/(x-p) if x != p else "nonfinite", x=x)
    elif k == 9:
        p = D(a)/1000
        emit("solver", f"solve((x+{b})/(x-{p}),x,{-b-2},2)", -b)
    elif k == 10:
        exp = rng.randint(-335, 308)
        value = D(a).scaleb(exp)/D(b)
        f = float(value)
        emit("exponent", f"{a}e{exp}/{b}", f if math.isfinite(f) else "Infinity")
    elif k == 11:
        x = D(a)/100
        fn, expected = rng.choice([("ln", math.log(x)), ("exp", math.exp(x)),
                                   ("sin", math.sin(x)), ("cos", math.cos(x))])
        emit("transcendental", f"{fn}({x})", expected)
    elif k == 12:
        n = rng.getrandbits(rng.randint(4, 400))
        base = rng.choice([hex, bin])
        emit("integer paste", f"{base(n)}-{n}", 0)
    elif k == 13:
        values = [f"1e{b}", str(a), f"-1e{b}"] if b <= 308 else [str(a), str(b), str(c)]
        rng.shuffle(values)
        emit("mean cancellation", f'mean({{{",".join(values)}}})',
             float(sum(map(F, values)) / len(values)))
    elif k == 14:
        sep = rng.choice([",", "\u202f", "\u00a0"])
        emit("unit paste", f"{a}{sep}{b:03}.{c:03} ft to m",
             float(D(f"{a}{b:03}.{c:03}") * D(".3048")))
    elif k == 15:
        nesting = rng.randint(2, 40)
        emit("parentheses", "(" * nesting + str(a) + ")" * nesting, a)
    elif k == 16:
        # A tiny payment or a large principal offsets a factor outside IEEE double range.
        n = rng.randint(1024, 1199)
        factor = D(2)**n
        fn, rate, amount, value = rng.choice([
            ("fvannuity", 1, D(a).scaleb(-120), D(a).scaleb(-120)*(factor-1)),
            ("pvannuity", -.5, D(a).scaleb(-120), D(a).scaleb(-120)*2*(factor-1)),
            ("pmt", -.5, D(a).scaleb(150), D(a).scaleb(150)/(2*(factor-1))),
        ])
        emit("extreme annuity", f"{fn}({rate},{n},{amount})", float(value))
    elif k == 17:
        p = a/8
        emit("solver pole", f"solve({b}/(x-{p}),x,{-c})", "no solution")
    elif k == 18:
        p = (a+1)/1024
        scale = rng.randint(170, 260)
        emit("asymptote", f"y=1e-{scale}/(x-{p})", p, interval=[0, 1])
    else:
        x = F(a-500, 8)
        emit("graph mean", f"y=mean({{x,{x.numerator}/{x.denominator},-x}})",
             float(x/3), x=float(D(1).scaleb(rng.randint(20, 300))))

for expr in ["(" * 2000 + "1" + ")" * 2000, "-(" * 3000 + "1", "11+" * 12000,
             "1E" + "9" * 21000, "1" + "\0" + "2", "NaN"]:
    emit("invalid paste", expr, "error")
for expr, expected in [("-0", 0), ("5e-324", 5e-324), ("1e10000", "Infinity"),
                       ("-1e10000", "-Infinity"), ("1e-10000", 0), ("inf", "Infinity"),
                       ("-inf", "-Infinity"), ("5%-5%", .0475)]:
    emit("boundary", expr, expected)
for expr in ["inf-inf", "0*inf", "inf/inf"]:
    emit("nonfinite arithmetic", expr, "NaN")
for x, expected in [("-0", "NaN"), ("Infinity", 0), ("-Infinity", "-0"), ("NaN", "NaN")]:
    emit("nonfinite graph", "y=1/x", expected, x=x)
