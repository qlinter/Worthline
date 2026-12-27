"""Compare immutable statements. Never reconstruct history from current balances or preferences."""

from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal as D

from . import insights, reports, risk
from .accounts import category_key, is_coin
from .common import ZERO, check, is_month_end, money, previous_month_end, string

AMOUNTS = ("assets", "debts", "net", "cash")


def _members(snap):
    if snap["scope"] != "family":
        return (snap["scope"],)
    return tuple(sorted(snap["members"])) if "members" in snap else None


def _allocation(snap):
    groups = defaultdict(lambda: defaultdict(D))
    labels = {"category": {}, "special": {"crypto": "Crypto"}}
    assets = ZERO
    for p in snap["lines"]:
        if p["sign"] < 0:
            continue
        value = D(p["cny"])
        assets += value
        dims = risk.dimensions(p)
        for dim in ("category", "currency", "region", "institution", "liquidity"):
            groups[dim][dims[dim]] += value
        labels["category"][dims["category"]] = p.get("categoryLabel") or p["category"]
        if p["category"] == "crypto":
            groups["special"]["crypto"] += value
    groups["special"]["crypto"] += ZERO
    for section in snap.get("sections", []):
        key = section["id"]
        groups["special"][key] = sum(
            (groups["category"].get(k, ZERO) for k in section["categories"]), ZERO
        )
        labels["special"][key] = section["name"]
    maximum = max((n for k, n in groups["institution"].items() if k != "未填机构"), default=None)
    windows = insights.availability(snap)
    return dict(
        shares={
            k: {name: risk.percent(n, assets) for name, n in values.items()}
            for k, values in groups.items()
        },
        labels=labels,
        available30=windows["30"],
        available90=windows["90"],
        institution=risk.percent(maximum, assets),
        cashShare=risk.percent(sum((D(p["free"]) for p in snap["lines"]), ZERO), assets),
    )


def _window(points):
    first, last = points[0], points[-1]
    return dict(
        start=first["on"],
        end=last["on"],
        changes={k: money(D(last[k]) - D(first[k])) for k in AMOUNTS},
        high=money(max(D(p["net"]) for p in points)),
        low=money(min(D(p["net"]) for p in points)),
        minCash=money(min(D(p["cash"]) for p in points)),
        averageCash=money(sum((D(p["cash"]) for p in points), ZERO) / len(points)),
    )


def history(book, scope):
    headers = [
        h
        for h in reports.catalog(book)
        if h["scope"] == scope and h["current"] and h["kind"] == "month" and is_month_end(h["on"])
    ]
    points = []
    consecutive = 0
    previous = None
    high = None
    peak = ""
    years = []
    for h in reversed(headers):
        snap = book.require("snapshot", h["id"])
        members = _members(snap)
        changed = bool(points and (members is None or members != previous))
        gap = bool(points and previous_month_end(snap["on"]) != points[-1]["on"])
        if changed:
            high = None
        if gap or changed:
            consecutive = 0
        previous = members
        consecutive += 1
        net = D(snap["net"])
        if high is None or net > high:
            high = net
            peak = snap["on"]
        point = {k: snap[k] for k in ("id", "on", "version", *AMOUNTS)}
        point.update(
            _allocation(snap),
            drawdown=risk.percent(net - high, high) if high > 0 else None,
            high=money(high),
            peak=peak,
            gap=gap,
            changed=changed,
            delayed=bool(snap.get("stale")),
        )
        points.append(point)
        if consecutive >= 12 and snap["on"][5:7] == "12":
            year = _window(points[-12:])
            year["year"] = snap["on"][:4]
            year["fullChange"] = _window(points[-13:])["changes"] if consecutive >= 13 else None
            years.append(year)
    rolling = {str(n): _window(points[-n:]) for n in (3, 6, 12) if consecutive >= n}
    return dict(points=points, rolling=rolling, years=years[::-1], consecutive=consecutive)


def _movement(x, y, closed, a, b):
    if x and y:
        if x.get("book") != y.get("book") or x["portion"] != y["portion"]:
            return "moved"
        if x["unit"] != y["unit"]:
            return "unit"
        return ""
    if x:
        if a["on"] < closed.get(x["id"], "") <= b["on"]:
            return "closed"
        return "out"
    return "added" if y.get("start", "") > a["on"] else "in"


def attribution(book, scope, start, end):
    a = book.require("snapshot", string(start, "期初版本"))
    b = book.require("snapshot", string(end, "期末版本"))
    check(a["scope"] == scope and a["id"] != b["id"], "请选择同一账本的两个版本")
    result = reports.compare(a, b, details=True)
    old = {p["id"]: p for p in a["lines"]}
    new = {p["id"]: p for p in b["lines"]}
    closed = {
        p["id"]: p["closed"]
        for kind in ("position", "position_history")
        for p in book.all(kind)
        if p.get("closed")
    }
    by_category = defaultdict(lambda: defaultdict(D))
    by_fx = defaultdict(dict)
    names = {}
    movement = []
    for row in result["accounts"]:
        key = row["id"]
        x, y = old.get(key), new.get(key)
        for p, factor in ((x, -1), (y, 1)):
            if p:
                name = category_key(p)
                names[name] = p.get("categoryLabel") or p["category"]
                by_category[name][key] += factor * reports.contribution(p)
        row["movement"] = _movement(x, y, closed, a, b)
        if row["movement"]:
            movement.append(row)
        if D(row["fx"]):
            currency = "USD" if is_coin(y) else y["unit"]
            by_fx[currency][key] = D(row["fx"])
        row["fx"] = money(D(row["fx"]))
        row["market"] = money(D(row["market"]))

    def grouped(groups, labels):
        rows = [
            dict(key=key, name=labels.get(key, key), **risk.breakdown(items))
            for key, items in groups.items()
        ]
        return sorted(rows, key=lambda r: -abs(D(r["amount"])))

    owners = _members(b)
    change = owners is None or _members(a) != owners
    journal = None
    if not change and a["on"] < b["on"]:
        first = (date.fromisoformat(a["on"]) + timedelta(days=1)).isoformat()
        record = reports.major_changes(book, scope, first, b["on"], owners=owners)
        journal = {k: record[k] for k in ("increase", "decrease", "internal", "net", "groups")}
        journal["remaining"] = money(D(result["parts"]["unexplained"]) - D(record["net"]))
        journal["start"] = first
    return {
        **result,
        "start": a["net"],
        "end": b["net"],
        "changed": change,
        "categories": grouped(by_category, names),
        "currencies": grouped(by_fx, {}),
        "movements": movement,
        "journal": journal,
    }
