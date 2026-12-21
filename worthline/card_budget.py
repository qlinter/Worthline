"""Monthly CNY totals for sports cards, independent of positions and statements."""

from decimal import Decimal

from .common import ZERO, check, day, money, num, stamp, string


def _month(data):
    month = string(data.get("month"), "月份", 7)
    day(month + "-01")
    return month


def _amount(value, label):
    if value is None or (isinstance(value, str) and not value.strip()):
        return None
    amount = num(value, label=label)
    check(amount == Decimal(money(amount)), f"{label}请精确到分")
    return money(amount or ZERO)


def save(book, data):
    """Replace the monthly total. An explicit blank clears a value, zero is a known amount."""
    month = _month(data)
    old = book.get("card_budget", month, {})
    budget = _amount(data.get("budget", old.get("budget")), "月度预算")
    spent = _amount(data.get("spent", old.get("spent")), "实际消费")
    check(budget is not None or spent is not None, "请至少填写月度预算或实际消费")
    note = string(data.get("note", old.get("note", "")), "备注", 200, True)
    return book.put(
        "card_budget",
        dict(month=month, budget=budget, spent=spent, note=note, updated=stamp()),
        key=month,
    )


def remove(book, data):
    month = _month(data)
    check(data.get("confirm") is True, "请确认删除该月的预算和消费记录")
    book.require("card_budget", month)
    book.remove("card_budget", month)


def summary(book, on):
    """Count only months with both totals. Never offset one month's overage against another's."""
    month = on[:7]
    rows = []
    over = surplus = budget = spent = ZERO
    complete = 0
    for row in sorted(book.all("card_budget"), key=lambda r: r["month"], reverse=True):
        if row["month"] > month:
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
    return {
        "month": month,
        "rev": book.rev,
        "rows": rows,
        "complete": complete,
        "totalBudget": money(budget),
        "totalSpent": money(spent),
        "totalOver": money(over),
        "totalSurplus": money(surplus),
        "net": money(over - surplus),
    }
