"""Standard-library reference cases for npm run fuzz:math -- SEED COUNT specialized."""

import datetime as dt
import json
import math
import random
import sys
from decimal import Decimal as D, getcontext
from fractions import Fraction as F

rng = random.Random(int(sys.argv[1]))
getcontext().prec = 350
DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'
MASK = (1 << 64) - 1


def case(group, expr, want, **options):
    if isinstance(want, (D, F)):
        try:
            want = float(want)
        except OverflowError:
            want = 'error'
    if isinstance(want, float) and not math.isfinite(want):
        want = 'error'
    print(json.dumps([group, expr, want, options], allow_nan=False))


def finance(i):
    op = i % 8
    sample = i // 8
    pair = sample % 10
    rate, n = [(D(0), D(360)), (D('1e-307'), D('1e308')),
               (D('-.5'), D(1200)), (D('.5'), D(1800)),
               (D(-1) + D(2) ** -30, D(12)), (D('-1e-10'), D(10)**12),
               (D('1e-6'), D('1e-307')), (D('.03'), D('0.125')),
               (D(rng.randint(-7500, 3000)) / 10000, D(rng.randrange(1, 500))),
               (D(rng.randint(-100, 100)) / 10000, D(rng.randrange(1, 500)))][pair]
    amount = D(rng.choice([-1, 1]) * rng.randint(1, 999)) * D(10) ** rng.choice([-230, -12, 0, 150, 230])
    if op < 3:
        name = ['pmt', 'fvannuity', 'pvannuity'][op]
        if not rate:
            factor = n
        else:
            exp = ((1 + rate).ln() * (n if op == 1 else -n)).exp()
            factor = abs((exp - 1) / rate)
        case(name, f'{name}({rate},{n},{amount})', amount / factor if op == 0 else amount * factor)
    elif op == 3:
        frequency = D(rng.choice([1, 4, 12, '1e308']))
        years = D(rng.choice(['1e-307', '.125', 1, 15]))
        annual_rate = rate * min(frequency, 12)
        balance = amount * ((1 + annual_rate / frequency).ln() * frequency * years).exp()
        case('compound', f'compound({amount},{annual_rate},{frequency},{years})', balance)
    elif op == 4:
        years = D(rng.choice(['1e-307', '.125', 1, 15]))
        if sample % 4 == 0:
            case('continuous', f'continuous({amount},{rate},{years})', amount * (rate * years).exp())
        else:
            case('simple', f'simple({amount},{rate},{years})', amount * (1 + rate * years))
    elif op == 5:
        discount = F(rng.randint(-35, 60), 100)
        flows = [rng.randint(-10000, 10000) for _ in range(rng.randrange(3, 9))]
        expr = '+'.join(f'({v})/(1+({discount}))^{k}' for k, v in enumerate(flows))
        case('NPV expression', expr, sum(F(v) / (1 + discount) ** k for k, v in enumerate(flows)))
    elif op == 6:
        initial = rng.randint(50, 10000)
        flows = [rng.randint(1, initial) for _ in range(rng.randrange(2, 6))]
        lo, hi = D('-.875'), D(32)
        for _ in range(56):
            mid = (lo + hi) / 2
            if sum(D(v) / (1 + mid) ** k for k, v in enumerate(flows, 1)) > initial:
                lo = mid
            else:
                hi = mid
        expr = '+'.join(f'{v}/(1+t)^{k}' for k, v in enumerate(flows, 1))
        case('IRR via solve', f'solve({expr}={initial},t,-.875,32)', (lo + hi) / 2, rel=2e-10, abs=2e-12)
    else:
        rate = D(rng.choice([0, -30, 5, 250])) / 10000
        periods = rng.randint(6, 360)
        k = rng.randrange(periods)
        principal = D(rng.randint(500, 500000))
        payment = principal / (periods if not rate else (1 - (1 + rate) ** -periods) / rate)
        balance = principal
        for _ in range(k):
            balance = balance * (1 + rate) - payment
        lines = [f'pay = pmt({rate},{periods},{principal})',
                 f'bal = pmt({rate},{periods-k},1)',
                 'pay/bal']
        case('amortization balance via PMT', lines, balance, row=-1)


def electrical(i):
    op = i % 6
    v, a = (D(rng.randint(1, 999)) / 10 for _ in range(2))
    if op == 0:
        pf = D(rng.choice([0, '1e-200', '.0625', '.8', '.95', 1]))
        phases = rng.choice([1, 3])
        scales = [(0, 0), (-270, 285), (285, -270), (304, 5), (-15, -296)]
        sv, sa = scales[(i // 6) % len(scales)]
        v, a = v.scaleb(sv), a.scaleb(sa)
        case('real electrical power', f'elecpower({v},{a},{pf},{phases})', D(phases).sqrt() * v * a * pf / 1000)
    elif op == 1:
        origin = rng.choice([100, 240, 10000])
        values = [D(origin) + rng.randint(-60, 60) * D(rng.choice(['1e-12', '.01', '.1'])) for _ in range(3)]
        # The builtin receives IEEE doubles. Measure imbalance of those actual voltages.
        actual = [D.from_float(float(x)) for x in values]
        mean = sum(actual) / 3
        case('voltage imbalance', f'voltimbalance({",".join(map(str, values))})',
             100 * max(abs(x - mean) for x in actual) / mean, abs=1e-25)
    elif op == 2:
        case('Ohm and power expressions', f'({v}/{a})*{a}^2', F(v) * F(a))
    elif op in (3, 4):
        top = v.scaleb(rng.randrange(-230, 231))
        bottom = a.scaleb(rng.randrange(-230, 231))
        k = 10 if op == 3 else 20
        if i % 9 == 3:
            bottom = top
        case('dB power and voltage expressions', f'{k}*(log({top})-log({bottom}))',
             k * (top / bottom).log10(), abs=1e-12)
    else:
        angle = rng.randint(-72000, 72000)
        case('signal phase expression', f'{v}*sin(({angle}/100)°)', float(v) * math.sin(math.radians(angle / 100)), abs=2e-12)


def digits(n, base):
    out = ''
    while n:
        n, digit = divmod(n, base)
        out = DIGITS[digit] + out
    return out or '0'


def bases_and_bits(i):
    op = i % 8
    n = rng.choice([0, MASK, MASK - 1, 1 << 63, (1 << 63) - 1, rng.getrandbits(64), rng.getrandbits(64)])
    k = rng.choice([0, 1, 31, 32, 52, 53, 63, 64, rng.randrange(65)])
    signed = n if n < 1 << 63 else n - (1 << 64)
    if op == 0:
        case('64-bit logical shift', f'floor({n:#x}/2^{k})', str(n >> k), exact=True)
    elif op == 1:
        case('64-bit signed shift', f'floor(({signed})/2^{k})', str(signed >> k), exact=True)
    elif op == 2:
        case('64-bit left shift and wrap', f'mod({n:#x}*2^{k},2^64)', str((n << k) & MASK), exact=True)
    elif op == 3:
        width = rng.randrange(65 - k)
        case('64-bit field mask', f'mod(floor({n:#x}/2^{k}),2^{width})',
             str((n >> k) & ((1 << width) - 1)), exact=True)
    else:
        base = rng.randrange(2, 37)
        m = rng.choice([-1, 1]) * (n & ((1 << 53) - 1))
        encoded = ('-' if m < 0 else '') + digits(abs(m), base)
        if op == 4:
            case('base encode', f'base({m},{base})', encoded, text=True)
        elif op == 5:
            case('base integer decode', f'dec("{encoded}",{base})', m, abs=0, rel=0)
        elif op == 6:
            fractional = [rng.randrange(base) for _ in range(rng.randrange(1, 12))]
            value = sum(F(d, base ** k) for k, d in enumerate(fractional, 1))
            raw = ''.join(DIGITS[d] for d in fractional)
            case('base fraction decode', f'dec(".{raw}",{base})', value)
        else:
            raw = rng.choice(['.', '+.', '-.', '_ . _', '0x.', '0b.', '0o.', '0x', '1.0.0'])
            case('invalid base digits', f'dec("{raw}")', 'error')


def dates(i):
    op = i % 4
    day = dt.date.fromordinal(rng.choice([1, 719163, 730179, 3652059, rng.randrange(1, 3652060), rng.randrange(1, 3652060)]))
    other = dt.date.fromordinal(rng.randrange(1, 3652060))
    epoch = dt.date(1970, 1, 1)

    def ordinal(date):
        y, m, d = date.year, date.month, date.day
        correction = f'if(mod({y},4)=0,if(mod({y},100)=0,if(mod({y},400)=0,-1,-2),-1),-2)'
        if m <= 2:
            correction = '0'
        return f'(365*({y}-1)+floor(({y}-1)/4)-floor(({y}-1)/100)+floor(({y}-1)/400)+floor((367*{m}-362)/12)+({correction})+{d})'

    if op == 0:
        case('Gregorian day difference expression', f'{ordinal(day)}-{ordinal(other)}', (day - other).days, abs=0, rel=0)
    elif op == 1:
        case('Gregorian weekday expression', f'mod({ordinal(day)}-1,7)', day.weekday(), abs=0, rel=0)
    elif op == 2:
        second = rng.randrange(86400)
        case('UTC epoch and duration conversion', f'convert({ordinal(day)}-{epoch.toordinal()},"d","s")+{second}',
             (day - epoch).days * 86400 + second, abs=0, rel=0)
    else:
        us = rng.randrange(-10**12, 10**12)
        seconds = dt.timedelta(microseconds=us).total_seconds()
        case('signed elapsed-time conversion', f'convert({us},"us","s")', seconds)


def sheets(i):
    a, b, c = (rng.randint(-500, 500) for _ in range(3))
    op = i % 6
    if op == 0:
        lines = ['endval = iter(seed+1)+startval', 'iter(t) = t^2+startval', f'seed = {a}', f'startval = {b}', 'endval+seed']
        case('forward references through function', lines, (a + 1)**2 + 2*b + a, row=-1)
    elif op == 1:
        lines = [str(a), 'ans*3', f'baseval = ans+({b})', 'ans*2', 'baseval+ans', 'C+E']
        case('ans and row letters', lines, 4 * (3*a + b), row=-1, letters=True)
    elif op == 2:
        lines = [str(a), *['ans/3+1'] * 28, 'A+AA+AC']
        val = F(a)
        expected = F(a)
        for k in range(1, 29):
            val = val / 3 + 1
            if k in (26, 28):
                expected += val
        case('long exact row-reference chain', lines, expected, row=-1, letters=True)
    elif op == 3:
        lines = [f'seed = {a}', 'startval = seed*2', f'seed = {b}', f'ans+({c})', 'startval+ans']
        case('ambiguous duplicate definitions', lines, 'error', row=-1)
    elif op == 4:
        lines = [f'seed = {a}', 'valone = valtwo+seed', 'valtwo = valone+1', 'valtwo']
        case('cyclic sheet references', lines, 'error', row=-1)
    else:
        lines = [f'baseval = {a}', 'inner(t) = t+baseval', 'outer(t) = inner(t)+1', f'outer({b})/{abs(c)+1}', 'ans*2 + baseval']
        case('nested sheet functions and fractions', lines, F(2*(a+b+1), abs(c)+1)+a, row=-1)


GENERATORS = (finance, electrical, bases_and_bits, dates, sheets)
for index in range(int(sys.argv[2])):
    GENERATORS[index % len(GENERATORS)](index // len(GENERATORS))
