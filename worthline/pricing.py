"""Select a single set of prices for the whole household and keep evidence."""

from datetime import date
from decimal import Decimal

from . import markets
from .common import ONE, check, day, num, string, today


def latest(book, on, *, quotes=None):
    by_symbol = {}
    failed = {
        symbol for status in book.all("sync") if status["on"] == on for symbol in status.get("failed", [])
    }
    if quotes is None:
        quotes = book.all("quote")
    for row in quotes:
        k = row["symbol"]
        if row["on"] > on or row["at"][:10] > on:
            continue
        if row.get("until") and row["until"] < on:
            continue
        priority = {"manual": 4, "demo": 1, "import": 1}.get(row["kind"], 2)
        score = (priority if priority == 4 else 0, row["on"], priority, row["at"], row["received"])
        if k not in by_symbol or score > by_symbol[k][0]:
            by_symbol[k] = (score, row)

    def cached(r):
        return r["symbol"] in failed and r["kind"] not in ("manual", "demo", "import")

    return {
        s: {
            **r,
            "cached": cached(r),
            "stale": cached(r)
            or markets.stale(r, on)
            or (r["on"] < on and r["kind"] not in ("manual", "demo") and r["kind"] != "reference"),
        }
        for s, (_, r) in by_symbol.items()
    }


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
    check(s in markets.SYMBOLS, "未知品种")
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
        s, num(data["price"], positive=True), "手动", markets.reference_time(on), "manual", reason
    )
    book.put("quote", {**q, "until": until, "on": on}, key=key)
    return affected_until


def rates(unit, prices):
    """Returns original unit price, FX rate, and all required symbols."""
    if unit == "CNY":
        return ONE, ONE, []
    required = [unit, "USD"] if unit in markets.COINS else [unit]
    if any(s not in prices for s in required):
        return None, None, required
    p = Decimal(prices[unit]["price"])
    if unit in markets.COINS:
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
