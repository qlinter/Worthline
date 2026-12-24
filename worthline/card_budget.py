"""Monthly CNY totals per budget section. The original cards section keeps its legacy month keys."""

from decimal import Decimal

from . import specials
from .common import ZERO, check, day, money, num, stamp, string, today


def _month(data):
    month = string(data.get("month"), "月份", 7)
    day(month + "-01")
    return month


def _amount(value, label, *, signed=False):
    if value is None or (isinstance(value, str) and not value.strip()):
        return None
    amount = num(value, label=label, signed=signed)
    check(amount == Decimal(money(amount)), f"{label}请精确到分")
    return money(amount or ZERO)


def record_key(book, data, month):
    section = specials.require(book, data.get("section", "cards"), "budget")["id"]
    return month if section == "cards" else section + ":" + month


def save(book, data):
    """Replace the monthly total. An explicit blank clears a value, zero is a known amount."""
    check("totalOver" not in data and "overBase" not in data, "总超支由系统计算，请单独调节基数")
    month = _month(data)
    key = record_key(book, data, month)
    old = book.get("card_budget", key, {})
    budget = _amount(data.get("budget", old.get("budget")), "月度预算")
    spent = _amount(data.get("spent", old.get("spent")), "实际消费")
    check(budget is not None or spent is not None, "请至少填写月度预算或实际消费")
    note = string(data.get("note", old.get("note", "")), "备注", 200, True)
    return book.put(
        "card_budget",
        dict(month=month, budget=budget, spent=spent, note=note, updated=stamp()),
        key=key,
    )


def remove(book, data):
    month = _month(data)
    check(data.get("confirm") is True, "请确认删除该月的预算和消费记录")
    key = record_key(book, data, month)
    book.require("card_budget", key)
    book.remove("card_budget", key)


def set_over_base(book, data):
    """Replace the section's signed opening amount, never a user-specified total."""
    section = specials.require(book, data.get("section", "cards"), "budget")["id"]
    month = today()[:7]
    check(data.get("month") == month, "月份已变化，请刷新后再修改", 409)
    check("totalOver" not in data, "总超支由系统计算，请只填写基数")
    base = _amount(data.get("overBase"), "基数", signed=True)
    check(base is not None, "请填写基数")
    if base == "0.00":
        book.remove("budget_adjustment", section)
    else:
        # Older releases stored the difference from the monthly sum in this same field.
        book.put("budget_adjustment", dict(month=month, delta=base, updated=stamp()), key=section)


def summary(book, on, section="cards"):
    """Count only months with both totals. Never offset one month's overage against another's."""
    month = on[:7]
    rows = []
    over = surplus = budget = spent = ZERO
    complete = 0
    for row in sorted(book.all("card_budget"), key=lambda r: r["month"], reverse=True):
        if (row["id"].partition(":")[0] if ":" in row["id"] else "cards") != section or row[
            "month"
        ] > month:
            continue
        row["over"] = row["surplus"] = None
        if row["budget"] is not None and row["spent"] is not None:
            plan, actual = Decimal(row["budget"]), Decimal(row["spent"])
            excess, remaining = max(ZERO, actual - plan), max(ZERO, plan - actual)
            budget += plan
            spent += actual
            over += excess
            surplus += remaining
            row["over"], row["surplus"] = money(excess), money(remaining)
            complete += 1
        rows.append(row)
    correction = book.get("budget_adjustment", section)
    base = correction["delta"] if correction and correction["month"] <= month else None
    total_over = max(ZERO, over + Decimal(base or "0"))
    return {
        "month": month,
        "calculatedOver": money(over),
        "overBase": base,
        "rev": book.rev,
        "rows": rows,
        "complete": complete,
        "totalBudget": money(budget),
        "totalSpent": money(spent),
        "totalOver": money(total_over),
        "totalSurplus": money(surplus),
        "net": money(total_over - surplus),
    }
