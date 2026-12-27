"""Money-weighted USD return for dated external flows. No dependencies or market calls."""

from datetime import date
from decimal import Decimal
from math import exp, expm1, fsum, isfinite, log1p

from .common import money


def xirr(flows):
    """Return a percentage only when we can isolate a single well-conditioned root.

    Work in log(1 + rate), using a 365-day year. The anchor keeps every
    exponential <= 1 even for old journals and sharply negative returns.
    """
    daily = sorted((date.fromisoformat(day), amount) for day, amount in flows.items() if amount)
    if len(daily) < 2 or daily[0][1] >= 0 or daily[-1][1] <= 0:
        return None
    scale = max(abs(n) for _, n in daily)
    terms = [((d - daily[0][0]).days / 365, float(n / scale)) for d, n in daily]
    horizon = terms[-1][0]

    def discounted(x):
        anchor = 0 if x >= 0 else horizon
        return [n * exp((anchor - t) * x) for t, n in terms]

    low, high = -24.0, log1p(1_000_000)
    if fsum(discounted(low)) <= 0 or fsum(discounted(high)) >= 0:
        return None
    for _ in range(72):
        x = (low + high) / 2
        diff = fsum(discounted(x))
        if not diff:
            break
        if diff > 0:
            low = x
        else:
            high = x

    values = discounted(x)
    magnitude = fsum(map(abs, values))
    if not magnitude or abs(fsum(values)) > magnitude * 1e-10:
        return None
    # All interim discounted outlays must still be funded by the investor.
    # With nonpositive partial sums, discounting further makes NPV negative,
    # and discounting less makes it positive (summation by parts). A sign
    # reversal that cannot be certified is safer to omit than to guess a root.
    running = 0
    for value in values[:-1]:
        running += value
        if running > 1e-12 * magnitude:
            return None
    rate = expm1(x) * 100
    if not isfinite(rate) or rate < -99.995:
        return None
    return money(Decimal(str(rate))) if abs(rate) >= 0.005 else "0.00"
