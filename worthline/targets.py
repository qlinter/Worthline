"""Education milestones and cumulative store returns are annotations, never cash postings."""

from decimal import Decimal as D

from .common import ZERO, check, dec, money, num, string


def year(value):
    if value in ("", None):
        return ""
    check(
        str(value).isdigit() and len(str(value)) == 4 and 1900 <= int(value) < 2200,
        "年份应为 1900 至 2199",
    )
    return str(value)


def education(data, goal):
    check(isinstance(data, dict), "请检查教育目标")
    rows = data.get("stages", [])
    check(isinstance(rows, list) and len(rows) <= 100, "最多设置 100 个子目标")
    stages = []
    for row in rows:
        check(isinstance(row, dict), "请检查子目标")
        stages.append(
            dict(
                name=string(row.get("name"), "子目标", 60),
                year=year(row.get("year")),
                amount=dec(num(row.get("amount"), positive=True, label="阶段目标")),
            )
        )
    total = sum((D(r["amount"]) for r in stages), ZERO)
    if goal:
        check(total <= D(goal), "子目标合计超出总目标，请提高总目标或留空自动合计")
    paid = data.get("paid", "")
    spent = dec(num(data.get("spent") or 0, label="累计已使用"))
    return dict(
        year=year(data.get("year")),
        paid=dec(num(paid, label="累计投入")) if paid != "" else "",
        spent=spent,
        stages=stages,
        auto=not goal,
    ), goal or (dec(total) if total else "")


def progress(book, total):
    plan = book.get("education", "plan", dict(year="", paid="", spent="0", stages=[], auto=False))
    goal = book.get("settings", "app", {}).get("goal", "")
    current = D(total) if total is not None else None
    gap = money(max(ZERO, D(goal) - current)) if goal and current is not None else None
    growth = (
        money(current + D(plan["spent"]) - D(plan["paid"]))
        if current is not None and plan["paid"] != ""
        else None
    )
    remaining = current
    rows = []
    for stage in sorted(plan["stages"], key=lambda s: s["year"] or "9999"):
        funded = None
        if remaining is not None:
            funded = min(max(remaining, ZERO), D(stage["amount"]))
            remaining -= funded
        rows.append({**stage, "funded": money(funded) if funded is not None else None})
    return {**plan, "gap": gap, "growth": growth, "stages": rows}


def store(p):
    cost = D(p["cost"])
    back = D(p.get("capitalBack", "0"))
    paid = D(p.get("dividends", "0"))
    gain = D(p["value"]) + back + paid - cost
    return {
        **p,
        "remaining": dec(cost - back),
        "returnAmount": dec(gain) if cost else None,
        "returnRate": dec(gain * 100 / cost) if cost else None,
    }
