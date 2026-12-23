"""Goal milestones, contributions and recoveries do not change account balances."""

from decimal import Decimal as D

from . import specials
from .accounts import category_key
from .common import ZERO, check, day, dec, money, num, stamp, string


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


def progress(book, total, section="education"):
    plan = book.get(
        "education",
        "plan" if section == "education" else section,
        dict(year="", paid="", spent="0", stages=[], auto=False),
    )
    goal = (
        book.get("settings", "app", {}).get("goal", "")
        if section == "education"
        else plan.get("goal", "")
    )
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
    return {**plan, "goal": goal, "gap": gap, "growth": growth, "stages": rows}


def accumulate(p, entries):
    totals = {k: D(p.get(k, "0")) for k in ("cost", "capitalBack", "dividends")}
    last = p.get("dividendOn", "")
    for row in sorted(entries, key=lambda r: (r["on"], r["field"] != "cost")):
        totals[row["field"]] += D(row["amount"])
        check(totals["capitalBack"] <= totals["cost"], row["on"] + " 的已收回本金超过当时累计投入")
        if row["field"] == "dividends":
            last = max(last, row["on"])
    check(totals["capitalBack"] <= totals["cost"], "已收回本金不能超过累计投入")
    return {**{k: dec(v) for k, v in totals.items()}, "dividendOn": last}


def record_return(book, data):
    section = specials.require(book, data.get("section", "stores"), "returns")
    p = book.require("position", data["position"])
    check(
        not p.get("closed") and category_key(p) in section["categories"],
        "该账户已不在本专项内",
    )
    key = data.get("id")
    if key:
        check(book.require("return_entry", key)["position"] == p["id"], "明细所属账户不一致")
    if data.get("remove") is True:
        check(key, "请选择明细")
        book.remove("return_entry", key)
    else:
        field = data.get("field")
        check(field in ("cost", "capitalBack", "dividends"), "请选择投入或回收类型")
        amount = num(data.get("amount"), positive=True, label="金额")
        row = book.put(
            "return_entry",
            dict(
                position=p["id"],
                on=day(data["on"]),
                amount=dec(amount),
                field=field,
                note=string(data.get("note", ""), "备注", 200, True),
                updated=stamp(),
            ),
            key=key,
        )
        key = row["id"]
    accumulate(p, [r for r in book.all("return_entry") if r["position"] == p["id"]])
    return {"id": key}


def store(p, entries=()):
    p = {
        **p,
        **accumulate(p, entries),
        "entries": sorted(entries, key=lambda r: (r["on"], r["updated"]), reverse=True),
    }
    cost = D(p["cost"])
    back = D(p.get("capitalBack", "0"))
    paid = D(p.get("dividends", "0"))
    gain = D(p["value"]) + back + paid - cost
    return {
        **p,
        "remaining": dec(cost - back),
        "collected": dec(back + paid),
        "recoveryRate": dec(back * 100 / cost) if cost else None,
        "returnAmount": dec(gain) if cost else None,
        "returnRate": dec(gain * 100 / cost) if cost else None,
    }
