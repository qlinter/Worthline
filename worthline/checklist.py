"""One monthly worksheet for drafts, partial balances and complete statements."""

from decimal import Decimal

from . import insights, ledger, reports
from .common import check, day, dec, is_month_end, num, stamp, string, today


def require_open_month(book, on):
    check(is_month_end(day(on)), "月度对账仅限已到达的月末")
    check(
        not any(s["kind"] == "month" and s["on"] == on for s in book.all("snapshot")),
        "该月已完成对账，请查看月报",
        409,
    )


def _checked(observation, on, balance):
    return observation["on"][:7] == on[:7] and observation["value"] == balance


def rows(book, on):
    result = []
    for p, observation, value in ledger.editable_balances(book, on):
        base = dec(value)
        result.append(
            {
                **{
                    key: p[key]
                    for key in ("id", "name", "category", "unit", "book", "share", "institution")
                },
                **({"categoryLabel": p["categoryLabel"]} if "categoryLabel" in p else {}),
                "network": p.get("network", ""),
                "debt": ledger.sign(p) < 0,
                "base": base,
                "checked": observation["on"],
                "observation": observation["id"],
                "done": _checked(observation, on, base),
            }
        )
    return result


def progress(book, on, *, balances=None):
    count = checked = 0
    for _, observation, value in ledger.editable_balances(book, on, rows=balances):
        count += 1
        checked += _checked(observation, on, dec(value))
    return {
        "count": count,
        "checked": checked,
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
            # A display-only rename does not invalidate an entered balance.
            if {k: v for k, v in current.get(key, {}).items() if k != "categoryLabel"} == {
                k: v for k, v in prev.items() if k != "categoryLabel"
            }:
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


def save(book, data, *, draft=False, reconcile=False):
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
                mode="月度对账",
                note="月度对账 · 确认未变" if value == "keep" else "月度对账 · 填写实数",
            )
        ledger.validate_balances(book, [on, today()])
        if not reconcile:
            reports.refresh_estimates(book, on)
        book.remove("checklist", on)
    return {"count": len(values)}


def discard(book, data):
    on = day(data["on"])
    book.require("checklist", on)
    book.remove("checklist", on)


def proposal_key(data):
    """Bind the quote pin to this exact worksheet, date and vault revision."""
    entries = data.get("items")
    check(
        isinstance(entries, dict) and all(isinstance(v, str) for v in entries.values()), "请检查对账金额"
    )
    return ("monthly", entries)


def preview(book, data, prices):
    check(data.get("rev") == book.rev, "账本已更新，请重新打开月度对账", 409)
    with book.preview():
        return reconcile(book, data, prices, preview_only=True)


def reconcile(book, data, prices, *, preview_only=False):
    """Update underlying accounts once. Every eligible scope shares the same prices and transaction."""
    on = day(data["on"])
    require_open_month(book, on)
    sheet = packet(book, on)
    accounts = {r["id"]: r for r in sheet["rows"]}
    check(accounts, "该月没有可对账的账户")
    entries = data["items"]
    check(isinstance(entries, dict) and entries.keys() <= accounts.keys(), "账户范围已变化", 409)
    check(not sheet["conflicts"], "草稿引用的账户已变化，请核对后重新暂存或清除草稿")
    if not preview_only:
        check(data.get("confirm") is True, "请确认全部账户，未填写的余额沿用参考值")
    values = {key: entries.get(key, "keep") for key in accounts}
    save(book, {"on": on, "items": values}, reconcile=True)
    valuations = ledger.valuations(book, on, prices=prices)
    all_rows = ledger.all_accounts(book, on, prices=prices)
    transit = [p["name"] for p in all_rows["lines"] if p.get("transit")]
    current = book.all("snapshot")
    views = {}
    versions = {}
    for scope, view in valuations.items():
        if not view["lines"]:
            continue
        views[scope] = view
        versions[scope] = [s for s in current if s["period"] == reports.month_key(scope, on)]
        if versions[scope]:
            check(versions[scope][-1]["on"] <= on, "该月已有更新的月报，请使用较新的对账日")
    if preview_only:
        return {
            "totals": [
                {
                    "scope": scope,
                    "net": None if view["missing"] else view["net"],
                    "assets": None if view["missing"] else view["assets"],
                    "debts": None if view["missing"] else view["debts"],
                    "version": len(versions[scope]) + 1,
                }
                for scope, view in views.items()
            ],
            "missing": all_rows["missing"],
            "stale": all_rows["stale"],
            "transit": transit,
            "closed": [p["name"] for p in all_rows["lines"] if p.get("closed") and not p.get("transit")],
            "checks": insights.checks(
                all_rows, insights.compare_month(book, all_rows, all_accounts=True)
            ),
        }
    check(not all_rows["missing"], "请先补齐报价：" + "、".join(all_rows["missing"]))
    check(not transit or data.get("transitOk") is True, "请核实在途款")
    check(
        not all_rows["stale"] or data.get("acceptedStale") == all_rows["stale"],
        "延迟报价已变化，请返回并重新确认",
    )
    note = string(data.get("note", ""), "对账备注", 600, True)
    if all_rows["stale"]:
        note = (note + " 已确认沿用延迟报价：" + "、".join(all_rows["stale"])).strip()
    ids = {}
    for scope, view in views.items():
        history = versions[scope]
        diff = []
        for line in view["lines"]:
            row = accounts.get(line["id"])
            if not row:
                continue
            diff.append(
                {
                    "position": row["id"],
                    "expected": row["base"],
                    "delta": dec(Decimal(line["base"]) - Decimal(row["base"])),
                    "mode": "keep" if values[row["id"]] == "keep" else "actual",
                }
            )
        snap = reports.record_snapshot(
            book,
            view,
            reports.month_key(scope, on),
            "month",
            history,
            diff,
            note,
            (note or "重新对账") if history else "",
        )
        ids[scope] = snap["id"]
    reports.refresh_estimates(book, on)
    return {"reports": ids, "count": len(accounts)}
