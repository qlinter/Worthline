"""Select a single set of prices for the whole household and keep evidence."""

from bisect import bisect_left
from collections import defaultdict
from datetime import date
from decimal import Decimal

from . import currencies, markets
from .common import ONE, check, day, num, string, today

PRIORITY = {"manual": 4, "demo": 1, "import": 1}


def _select(chosen, row, order):
    symbol = row["symbol"]
    priority = PRIORITY.get(row["kind"], 2)
    # Earlier insertion wins an exact tie, including across the two pools below.
    score = (priority == 4, row["on"], priority, row["at"], row["received"], -order)
    if symbol not in chosen or score > chosen[symbol][0]:
        chosen[symbol] = (score, row)


def _prices(chosen, on, sync):
    failed = {s for status in sync if status["on"] == on for s in status.get("failed", [])}
    prices = {}
    for symbol, (_, row) in chosen.items():
        kind = row["kind"]
        cached = symbol in failed and kind not in PRIORITY
        stale = (
            cached
            or markets.stale(row, on)
            or (row["on"] < on and kind not in ("manual", "demo", "reference"))
        )
        prices[symbol] = {**row, "cached": cached, "stale": stale}
    return prices


def latest(book, on, *, quotes=None):
    chosen = {}
    for order, row in enumerate(book.all("quote") if quotes is None else quotes):
        if row["on"] > on or row["at"][:10] > on or (row.get("until") and row["until"] < on):
            continue
        _select(chosen, row, order)
    return _prices(chosen, on, book.all("sync"))


def prices_by_day(book, dates, quotes):
    """Walk historical prices once. Expiring overrides never replace the underlying market quote."""
    days = sorted(dates)
    if len(days) == 1:
        yield days[0], latest(book, days[0], quotes=quotes)
        return
    starts = defaultdict(list)
    for order, row in enumerate(quotes):
        i = bisect_left(days, max(row["on"], row["at"][:10]))
        if i < len(days):
            starts[i].append((row, order))
    market = {}
    timed = []
    sync = book.all("sync")
    for i, on in enumerate(days):
        for row, order in starts.pop(i, ()):
            if row.get("until"):
                timed.append((row, order))
            else:
                _select(market, row, order)
        timed = [(row, order) for row, order in timed if row["until"] >= on]
        chosen = market.copy()
        for row, order in timed:
            _select(chosen, row, order)
        yield on, _prices(chosen, on, sync)


def apply_feed(book, result):
    on = result["on"]
    notes = result["notes"].copy()
    old = latest(book, on)
    saved = set()
    for r in result["rows"]:
        s = r["symbol"]
        key = f"{on}:market:{s}"
        current = book.get("quote", key)
        if (
            current
            and current["at"] > r["at"]
            and (not markets.stale(current, on) or markets.stale(r, on))
        ):
            notes.append(s + " 新报价早于本地记录，保留已有报价")
            continue
        prev = old.get(s)
        if markets.jump(current or prev, r):
            notes.append(s + " 价格跳变，沿用上次可信值")
            continue
        if not current or any(r[f] != current[f] for f in ("at", "price", "source", "kind")):
            book.put("quote", {**r, "on": on}, key=key)
        saved.add(s)
    group_symbols = set(markets.FIAT if result["group"] == "fx" else markets.COINS)
    group_symbols.update(result.get("symbols", ()))
    meta = {
        "notes": notes,
        "received": result["received"],
        "on": on,
        "count": len(saved),
        "failed": sorted(group_symbols - saved),
    }
    if on == today():
        book.put("sync", meta, key=result["group"])
    return meta


def set_override(book, data):
    s = data["symbol"]
    info = currencies.catalog(book).get(s)
    check(info and s != "CNY", "未知品种")
    on = day(data["on"])
    until = day(data.get("until") or on, future=True)
    check(
        0 <= (date.fromisoformat(until) - date.fromisoformat(on)).days <= 31,
        "有效期应在起始日期后 31 天内",
    )
    key = f"{on}:manual:{s}"
    # Shortening or removing an override also affects dates covered by its old expiry.
    affected_until = max(until, book.get("quote", key, {}).get("until", on))
    if data.get("remove"):
        book.remove("quote", key)
        return affected_until
    reason = string(data.get("reason"), "手填依据", 200)
    q = markets.quote(
        s,
        num(data["price"], positive=True),
        "手动",
        markets.reference_time(on),
        "manual",
        reason,
        currency="USD" if info["kind"] == "coin" else "CNY",
    )
    book.put("quote", {**q, "until": until, "on": on}, key=key)
    return affected_until


def rates(unit, prices, *, coin=False):
    """Returns original unit price, FX rate, and all required symbols."""
    if unit == "CNY":
        return ONE, ONE, []
    coin = coin or unit in markets.COINS or prices.get(unit, {}).get("unit") == "USD"
    required = [unit, "USD"] if coin else [unit]
    if any(s not in prices for s in required):
        return None, None, required
    p = Decimal(prices[unit]["price"])
    if coin:
        return p, Decimal(prices["USD"]["price"]), required
    return ONE, p, required


def value_at(qty, price, fx):
    if price is None:
        return None if qty else Decimal(0)
    return qty * price * fx


def convert(qty, unit, prices):
    price, fx, _ = rates(unit, prices)
    return value_at(qty, price, fx)


def imported(book, on, symbol, value, batch, source):
    if value <= 0:
        return
    q = markets.quote(symbol, value, "Excel", markets.reference_time(on), "import", source)
    book.put("quote", {**q, "on": on, "origin": batch, "until": on}, key=f"{on}:import:{symbol}:{batch}")
