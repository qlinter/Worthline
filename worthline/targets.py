"""Goal milestones, contributions and recoveries do not change account balances."""

from calendar import monthrange
from datetime import date
from decimal import Decimal as D

from . import specials
from .accounts import category_key, opening_recovery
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


RETURN_FIELDS = ("cost", "recovered")


def return_position(book, data):
    section = specials.require(book, data.get("section", "stores"), "returns")
    p = book.require("position", data["position"])
    check(
        not p.get("closed") and category_key(p) in section["categories"],
        "该账户已不在本专项内",
    )
    return p


def _save_return(book, position, data, field, amount, *, key=None):
    check(field in RETURN_FIELDS, "请选择投入或回收类型")
    return book.put(
        "return_entry",
        dict(
            position=position,
            on=day(data["on"]),
            amount=dec(num(amount, positive=True, label="金额")),
            field=field,
            note=string(data.get("note", ""), "备注", 200, True),
            updated=stamp(),
        ),
        key=key,
    )["id"]


def add_returns(book, data):
    """Check the holding once for a batch of new receipts and an optional valuation."""
    pid = return_position(book, data)["id"]
    fields = [key for key in RETURN_FIELDS if data.get(key) not in (None, "")]
    check(fields or data.get("value") not in (None, ""), "请填写本次投入、回收或当前权益")
    for field in fields:
        _save_return(book, pid, data, field, data[field])
    return pid


def record_return(book, data):
    pid = return_position(book, data)["id"]
    key = data.get("id")
    if key:
        check(book.require("return_entry", key)["position"] == pid, "明细所属账户不一致")
    if data.get("remove") is True:
        check(key, "请选择明细")
        book.remove("return_entry", key)
    else:
        key = _save_return(book, pid, data, data.get("field"), data.get("amount"), key=key)
    return {"id": key}


def store(p, entries, on):
    end = date.fromisoformat(on)
    prior = end.replace(year=end.year - 1, day=min(end.day, monthrange(end.year - 1, end.month)[1]))
    start = prior.isoformat()
    recent = ZERO
    initial = cost = D(p.get("cost", "0"))
    collected = opening_recovery(p)
    for row in entries:
        if row["field"] == "cost":
            cost += D(row["amount"])
        elif row["field"] == "recovered":
            collected += D(row["amount"])
            if start < row["on"] <= on:
                recent += D(row["amount"])
    gain = D(p["value"]) + collected - cost
    return {
        **p,
        "entries": sorted(entries, key=lambda r: (r["on"], r["updated"]), reverse=True),
        "initial": dec(initial),
        "additional": dec(cost - initial),
        "recent": dec(recent),
        "cost": dec(cost),
        "remaining": dec(max(ZERO, cost - collected)),
        "collected": dec(collected),
        "recoveryRate": dec(collected * 100 / cost) if cost else None,
        "returnAmount": dec(gain) if cost else None,
        "returnRate": dec(gain * 100 / cost) if cost else None,
    }
