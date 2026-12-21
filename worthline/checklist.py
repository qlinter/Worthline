"""Account-level monthly checks without a statement, quote requirement or ledger split."""

from . import ledger, reports
from .common import check, day, dec, num, stamp, today


def rows(book, on):
    result = []
    for p, observation, value in ledger.balances(book, on)[0]:
        if p.get("transit") or p.get("closed"):
            continue
        result.append(
            {
                **{
                    key: p[key]
                    for key in ("id", "name", "category", "unit", "book", "share", "institution")
                },
                "network": p.get("network", ""),
                "debt": ledger.sign(p) < 0,
                "base": dec(value),
                "checked": observation["on"],
                "observation": observation["id"],
                "done": observation["on"][:7] == on[:7] and dec(value) == observation["value"],
            }
        )
    return result


def progress(book, on):
    accounts = rows(book, on)
    return {
        "count": len(accounts),
        "checked": sum(r["done"] for r in accounts),
        "drafts": sorted((d["on"] for d in book.all("checklist")), reverse=True),
    }


def packet(book, on):
    on = day(on)
    accounts = rows(book, on)
    draft = book.get("checklist", on)
    items, conflicts = {}, []
    if draft:
        current = {row["id"]: row for row in accounts}
        for key, value in draft["items"].items():
            prev = draft["references"][key]
            if current.get(key) == prev:
                items[key] = value
            else:
                conflicts.append(
                    {
                        "name": prev["name"],
                        "unit": prev["unit"],
                        "value": prev["base"] if value == "keep" else value,
                    }
                )
    return {
        "rev": book.rev,
        "on": on,
        "rows": accounts,
        "items": items,
        "conflicts": conflicts,
        "saved": draft["at"] if draft else "",
    }


def save(book, data, *, draft=False):
    """Validate all selected rows before writing within the caller's versioned transaction."""
    on = day(data["on"])
    accounts = {r["id"]: r for r in rows(book, on)}
    items = data.get("items")
    check(isinstance(items, dict) and items, "请填写实数或选择余额未变的账户")
    check(items.keys() <= accounts.keys(), "账户范围已变化，请重新打开清单", 409)
    values = {}
    for key, value in items.items():
        row = accounts[key]
        if value == "keep":
            values[key] = value
        else:
            check(isinstance(value, str), "请用原币余额或数量填写实数")
            values[key] = dec(num(value, label=row["name"]))

    if draft:
        book.put(
            "checklist",
            {
                "on": on,
                "at": stamp(),
                "items": values,
                "references": {key: accounts[key] for key in values},
            },
            key=on,
        )
    else:
        for key, value in values.items():
            row = accounts[key]
            actual = row["base"] if value == "keep" else value
            if row["done"] and row["checked"] == on and row["base"] == actual:
                continue
            ledger.observe(
                book,
                book.require("position", key),
                on,
                actual,
                mode="月度核对",
                note="月度清单 · 确认未变" if value == "keep" else "月度清单 · 填写实数",
            )
        ledger.validate_balances(book, [on, today()])
        reports.refresh_estimates(book, on)
        book.remove("checklist", on)
    return {"count": len(values)}


def discard(book, data):
    on = day(data["on"])
    book.require("checklist", on)
    book.remove("checklist", on)
