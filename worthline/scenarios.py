"""Local what-if valuation and cash schedule. No observations, quotes or plans are changed."""

from datetime import date, timedelta
from decimal import Decimal as D

from . import books, insights, reports
from .accounts import calculation, free_share, is_coin, redemption
from .common import ONE, ZERO, check, dec, money, num
from .risk import HORIZONS, percent


def _shock(v):
    pct = num(v, signed=True, label="模拟涨跌")
    check(-100 <= pct <= 1000, "模拟涨跌范围为 -100% 至 +1000%")
    return pct


def _overrides(data, key, allowed):
    rows = data.get(key, {})
    check(isinstance(rows, dict) and rows.keys() <= allowed, "模拟对象已变化，请重新选择")
    return {k: _shock(v) for k, v in rows.items()}


def _count(value, end):
    check(type(value) is int and 0 <= value <= end, "请选择有效的天数")
    return value


def _shift(on, days):
    return (date.fromisoformat(on) + timedelta(days=days)).isoformat()


def _forecast(view, plans, data, days, blocked):
    on = view["on"]
    end = _shift(on, days)
    spend = num(data.get("expense") or 0, label="额外支出")
    check(spend == D(money(spend)), "计划金额请精确到分，最多保留两位小数")
    extra_day = _shift(on, _count(data.get("expenseDay", days), days))
    income = data.get("delay", "")
    delay = _count(data.get("delayDays", 0), 365)
    repayment = data.get("repay", "")
    early = _shift(on, _count(data.get("repayDay", 0), days))
    redeem = data.get("redeem", False)
    check(type(redeem) is bool, "开关无效")
    check(view["scope"] != "edu" or not any((spend, income, repayment)), "划拨账本不做个人现金预测")
    if view["scope"] == "edu":
        return None
    owners = view.get("members", []) if view["scope"] == "family" else [view["scope"]]
    selected = [p for p in plans if p.get("book", "main") in owners and books.pending_plan(p)]
    if income:
        plan = next((p for p in selected if p.get("id") == income), None)
        check(plan and plan["income"] and on <= plan["due"] <= end, "请重新选择收入计划")
        selected = [{**p, "due": _shift(p["due"], delay)} if p is plan else p for p in selected]
    lines = []
    optional = []
    advanced = False
    for p in view["lines"]:
        if p["sign"] > 0 and p["id"] in blocked:
            continue
        if p["id"] == repayment:
            check(
                p["sign"] < 0 and D(p["value"]) and (not p["due"] or early <= p["due"]),
                "请检查提前偿还日期",
            )
            p = {**p, "due": early}
            advanced = True
        lines.append(p)
        if p["sign"] > 0 and calculation(p) == "理财" and p["cny"] is not None:
            wait = redemption(p)
            amount = D(p["cny"]) * free_share(p, view["scope"])
            if wait and wait <= days and amount:
                optional.append(
                    dict(
                        position=p["id"],
                        name=p["name"],
                        due=_shift(on, wait),
                        cny=money(amount),
                        kind="redeem",
                    )
                )
    check(not repayment or advanced, "请重新选择要提前偿还的负债")
    schedule, pending = reports.cash_schedule({**view, "lines": lines}, selected, end)
    totals = {"maturity": ZERO, "debt": ZERO, "income": ZERO, "expense": ZERO}
    for event in schedule:
        # A tiny foreign liability can round to -0.00. It is still a debt.
        inflow = not D(event["cny"]).is_signed()
        kind = (
            ("income" if inflow else "expense")
            if "planId" in event
            else ("maturity" if inflow else "debt")
        )
        event["kind"] = kind
        totals[kind] += D(event["cny"])
    if spend:
        schedule.append(dict(kind="extra", due=extra_day, cny=money(-spend), name="额外支出"))
    if redeem:
        schedule.extend(optional)
    schedule.sort(key=lambda r: r["due"])
    result = reports.cash_window(view, days, schedule, pending)
    return {
        **result,
        "optional": money(sum((D(r["cny"]) for r in optional), ZERO)),
        "redeem": redeem,
        "totals": {k: money(v) for k, v in totals.items()},
    }


def simulate(view, plans, data):
    check(isinstance(data, dict), "请检查模拟条件")
    check(not view["missing"], "请先补齐报价：" + "、".join(view["missing"]))
    days = data.get("days", 30)
    check(days in HORIZONS[1:], "请选择模拟期限")
    assets = [p for p in view["lines"] if p["sign"] > 0 and not p.get("transit")]
    coins = {p["unit"] for p in assets if is_coin(p)}
    currencies = {symbol for p in view["lines"] for symbol in p["required"] if symbol not in coins}
    fx = _overrides(data, "fx", currencies)
    tokens = _overrides(data, "tokens", coins)
    individual = _overrides(data, "accounts", {p["id"] for p in assets})
    crypto = _shock(data.get("crypto", 0))
    frozen = data.get("institution", "")
    known = {insights.institution(p) for p in assets} - {"未填机构"}
    check(isinstance(frozen, str) and (not frozen or frozen in known), "请重新选择机构")
    lines = []
    ranking = []
    blocked = set()
    net = cash = ZERO
    for p in view["lines"]:
        unit = p["unit"]
        coin = is_coin(p)
        fx_rate = fx.get("USD" if coin else unit, ZERO)
        # A more specific price condition replaces the sector shock. FX still compounds once.
        broad = crypto if p["category"] == "crypto" else ZERO
        market = individual.get(p["id"], tokens.get(unit, broad))
        factor = (ONE + market / 100) * (ONE + fx_rate / 100)
        disabled = frozen and p["sign"] > 0 and insights.institution(p) == frozen and not p.get("transit")
        if disabled:
            blocked.add(p["id"])
        amount = D(p["cny"]) * factor
        free = ZERO if disabled else D(p["free"]) * factor
        net += amount * p["sign"]
        cash += free
        delta = (amount - D(p["cny"])) * p["sign"]
        cash_delta = free - D(p["free"])
        if delta or cash_delta or disabled:
            ranking.append(
                dict(
                    id=p["id"],
                    before=money(D(p["cny"]) * p["sign"]),
                    after=money(amount * p["sign"]),
                    change=money(delta),
                    cash=money(cash_delta),
                    market=dec(market),
                    fx=dec(fx_rate),
                    blocked=bool(disabled),
                )
            )
        lines.append({**p, "cny": dec(amount), "free": dec(free)})
    after = {**view, "lines": lines, "cash": money(cash), "net": money(net)}
    diff = D(after["net"]) - D(view["net"])
    ranking.sort(key=lambda p: (-abs(D(p["change"])), -abs(D(p["cash"]))))
    forecast = _forecast(after, plans, data, days, blocked)
    return dict(
        net=after["net"],
        cash=after["cash"],
        beforeNet=view["net"],
        beforeCash=view["cash"],
        delta=money(diff),
        cashDelta=money(D(after["cash"]) - D(view["cash"])),
        percent=percent(diff, D(view["net"])) if D(view["net"]) > 0 else None,
        ranking=ranking,
        rounding=money(diff - sum((D(p["change"]) for p in ranking), ZERO)),
        forecast=forecast,
    )
