"""Read-only balance sheet analysis. All calculations use scoped, unrounded CNY lines."""

from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal as D

from . import books, insights, ledger
from .accounts import calculation, category_key, free_share, is_coin
from .common import ZERO, check, dec, money, num

HORIZONS = (0, 7, 30, 90, 180, 365)
DIMENSIONS = ("category", "region", "currency", "institution", "liquidity", "custody", "book")
LIMITS = {
    "leverage": "max",
    "cashRatio": "min",
    "coverage": "min",
    "shortCoverage": "min",
    "illiquid": "max",
    "restricted": "max",
    "account": "max",
    "topAccounts": "max",
    "institution": "max",
    "topInstitutions": "max",
    "category": "max",
    "currency": "max",
    "token": "max",
}


def percent(value, base):
    return money(value * 100 / base) if base and value is not None else None


def preferences(book, scope):
    return book.get("risk", scope, {"limits": {}, "targets": {}})


def configure(book, data):
    scope = data["scope"]
    check(isinstance(scope, str) and scope in books.names(book), "账本无效")
    old = preferences(book, scope)
    prefs = {k: old[k] for k in ("limits", "targets")}
    if "limits" in data:
        limits = data["limits"]
        check(isinstance(limits, dict) and set(limits) <= LIMITS.keys(), "请选择有效指标")
        values = {k: num(v, label="关注阈值") for k, v in limits.items() if v != ""}
        check(
            all(v <= (100000 if k in ("coverage", "shortCoverage") else 100) for k, v in values.items()),
            "关注阈值超出范围",
        )
        prefs["limits"] = {k: dec(v) for k, v in values.items()}
    if "targets" in data:
        targets = data["targets"]
        options = ledger.category_options(book)
        check(isinstance(targets, dict) and targets.keys() <= options.keys(), "请选择有效分类")
        saved = {}
        for key, values in targets.items():
            check(isinstance(values, dict) and options[key]["base"] not in ledger.DEBT, "请选择资产分类")
            low, target, high = [num(values.get(k), label="目标比例") for k in ("low", "target", "high")]
            check(low <= target <= high <= 100, "请确保下限 ≤ 目标 ≤ 上限 ≤ 100%")
            saved[key] = dict(low=dec(low), target=dec(target), high=dec(high))
        check(sum((D(v["target"]) for v in saved.values()), ZERO) <= 100, "目标比例合计不能超过 100%")
        prefs["targets"] = saved
    book.put("risk", prefs, key=scope)


def dimensions(p):
    return {
        "category": category_key(p),
        "region": p["region"],
        "currency": p["unit"],
        "institution": insights.institution(p),
        "liquidity": insights.layer(p),
        "custody": p.get("custodyLabel") or p.get("custody") or "未填方式",
        "book": p["book"],
        "account": p["id"],
    }


def breakdown(parts):
    """Allocate rounding to running subtotals so a detail always adds to the displayed amount."""
    total = ZERO
    items = {}
    for key, amount in parts.items():
        if amount is None:
            items[key] = None
        elif amount:
            items[key] = money(D(money(total + amount)) - D(money(total)))
            total += amount
    return dict(amount=money(total), parts=items)


def matrix(view, row, column):
    check(row in DIMENSIONS and column in DIMENSIONS and row != column, "请选择两个不同的分析维度")
    data = defaultdict(dict)
    columns = defaultdict(dict)
    rows = defaultdict(dict)
    for p in view["lines"]:
        if p["sign"] < 0 or not D(p["value"]):
            continue
        vals = dimensions(p)
        a, b = vals[row], vals[column]
        value = None if p["cny"] is None else D(p["cny"])
        data[a, b][p["id"]] = columns[b][p["id"]] = rows[a][p["id"]] = value

    def axis(groups):
        result = [dict(key=k, **breakdown(v)) for k, v in groups.items()]
        return sorted(result, key=lambda item: -D(item["amount"]))

    return {
        "row": row,
        "column": column,
        "rows": axis(rows),
        "columns": axis(columns),
        "cells": [dict(x=x, y=y, **breakdown(v)) for (x, y), v in data.items()],
    }


def liquidity_parts(view):
    """Separate earmarked fractions first. Each remaining unit has one route to cash."""
    on = date.fromisoformat(view["on"])
    buckets = defaultdict(dict)
    windows = defaultdict(dict)
    for p in view["lines"]:
        if p["sign"] < 0 or not D(p["value"]):
            continue
        key = p["id"]
        if p["cny"] is None:
            buckets["missing"][key] = None
            continue
        amount = D(p["cny"])
        free = amount * free_share(p, view["scope"])
        if free < amount:
            buckets["restricted"][key] = amount - free
        if not free:
            continue
        wait = insights.available_days(p, on)
        if wait is not None:
            if not wait and calculation(p) in ("理财", "活期"):
                route = "now"
            else:
                route = "redeem" if calculation(p) == "理财" else "mature"
            for days in HORIZONS:
                if wait <= days and (days or route == "now"):
                    windows[days, route][key] = free
            if wait > 365:
                route = "later"
        elif calculation(p) in ("应收", "定存"):
            route = "uncertain"
        elif calculation(p) == "理财" or p["category"] in ("证券基金", "crypto"):
            route = "sale"
        else:
            route = "illiquid"
        buckets[route][key] = free
    return buckets, windows


def analyze(view, prefs, *, days=30):
    check(days in HORIZONS[1:], "请选择分析期限")
    due = (date.fromisoformat(view["on"]) + timedelta(days=days)).isoformat()
    assets, debts, cash, due_debts, illiquid = ({} for _ in range(5))
    groups = defaultdict(lambda: defaultdict(dict))
    exposure = defaultdict(dict)
    undated = []
    for p in view["lines"]:
        if not D(p["value"]):
            continue
        key = p["id"]
        value = None if p["cny"] is None else D(p["cny"])
        if p["unit"] != "CNY" and not is_coin(p):
            exposure[p["unit"]][key] = value * p["sign"] if value is not None else None
        if p["sign"] < 0:
            debts[key] = value
            if not p["due"]:
                undated.append(key)
            elif p["due"] <= due:
                due_debts[key] = value
            continue
        assets[key] = value
        if D(p["free"]):
            cash[key] = D(p["free"])
        if insights.layer(p) == "非流动资产":
            illiquid[key] = value
        if value is None:
            continue
        dims = dimensions(p)
        for dim in ("account", "category", "currency", "institution"):
            if dim == "institution" and dims[dim] == "未填机构":
                continue
            groups[dim][dims[dim]][key] = value
        if is_coin(p):
            groups["token"][p["unit"]][key] = value
    buckets, windows = liquidity_parts(view)
    series = []
    for n in HORIZONS:
        parts = {name: windows[n, name] for name in ("now", "mature", "redeem")}
        combined = {k: v for items in parts.values() for k, v in items.items()}
        series.append(dict(days=n, **breakdown(combined), **{k: breakdown(v) for k, v in parts.items()}))
        if n == days:
            available = combined

    def metric(key, numerator, denominator, labels=()):
        base = sum((n for n in denominator.values() if n is not None), ZERO)
        value = sum((n for n in numerator.values() if n is not None), ZERO)
        ratio = None if view["missing"] else percent(value, base)
        threshold = prefs["limits"].get(key)
        # Compare the actual balance, before formatting ratios for display.
        alert = (
            threshold is not None
            and ratio is not None
            and (
                value * 100 > D(threshold) * base
                if LIMITS[key] == "max"
                else value * 100 < D(threshold) * base
            )
        )
        return dict(
            key=key,
            ratio=ratio,
            labels=list(labels),
            limit=threshold,
            direction=LIMITS[key],
            alert=alert,
            numerator=breakdown(numerator),
            denominator=breakdown(denominator),
        )

    metrics = [
        metric("leverage", debts, assets),
        metric("cashRatio", cash, assets),
        metric("coverage", cash, debts),
        metric("shortCoverage", available, due_debts),
        metric("illiquid", illiquid, assets),
        metric("restricted", buckets["restricted"], assets),
    ]
    concentration = []
    for dim in ("account", "institution", "category", "currency", "token"):
        ranking = sorted(groups[dim], key=lambda k: -sum(groups[dim][k].values()))
        for count in (1, 3) if dim in ("account", "institution") else (1,):
            name = dim if count == 1 else ("topAccounts" if dim == "account" else "topInstitutions")
            labels = ranking[:count]
            items = {k: v for group in labels for k, v in groups[dim][group].items()}
            concentration.append(metric(name, items, assets if labels else {}, labels))

    # Rank signed CNY totals before rounding. Unpriced currencies follow negative balances.
    def exposure_order(code):
        values = exposure[code].values()
        if None in values:
            return True, ZERO, code
        return False, -sum(values, ZERO), code

    allocations = []
    total = sum((n for n in assets.values() if n is not None), ZERO)
    for k, target in prefs["targets"].items():
        parts = groups["category"].get(k, {})
        pct = None if view["missing"] or not total else sum(parts.values(), ZERO) * 100 / total
        allocations.append(
            dict(
                key=k,
                **target,
                **breakdown(parts),
                ratio=money(pct) if pct is not None else None,
                drift=money(pct - D(target["target"])) if pct is not None else None,
                alert=pct is not None and not D(target["low"]) <= pct <= D(target["high"]),
            )
        )
    return dict(
        metrics=metrics,
        concentration=concentration,
        windows=series,
        categories={k: breakdown(v) for k, v in buckets.items() if v},
        exposure=[dict(code=k, **breakdown(exposure[k])) for k in sorted(exposure, key=exposure_order)],
        undated=undated,
        allocations=allocations,
        prefs=prefs,
        days=days,
    )
