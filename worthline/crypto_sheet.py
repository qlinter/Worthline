"""Review mapped trade records and commit only the selected source rows."""

from collections import defaultdict
from decimal import Decimal as D
from hashlib import sha256

from . import books, crypto_table, specials
from . import crypto_ledger as crypto
from .common import Issue, check, dec, dump, num, uid


def mapped_preview(book, owner, section, tables, choices=None):
    coins = crypto.currencies(book, section)
    check(owner in books.names(book, owners=True), "请选择所属账本")
    layouts = crypto_table.describe(tables, choices)
    pending = choices is None and any(not crypto_table.complete(t) for t in layouts)
    rows = [] if pending else crypto_table.records(tables, layouts, coins | crypto.fiats(book))
    pinned, legacy_days = _review(book, owner, section, rows, coins) if rows else ({}, [])
    return dict(
        id=uid(),
        rev=book.rev,
        owner=owner,
        section=section,
        rows=rows,
        legacyDays=legacy_days,
        pinned=pinned,
        mapping=layouts,
        pending=pending,
        tables=tables,
    )


def remap(book, doc, data):
    check(doc and doc["id"] == data.get("id") and doc["rev"] == book.rev, "请重新选择交易表", 409)
    return mapped_preview(book, doc["owner"], doc["section"], doc["tables"], data["mapping"])


def public(doc):
    return {k: v for k, v in doc.items() if k not in ("pinned", "tables")}


def _review(book, owner, section, rows, coins):
    fiat = crypto.fiats(book)
    seen = crypto.ExecutionIndex(book, section, owner)
    prices = crypto.DailyPrices(book)
    pinned = {}
    for r in rows:
        if r.get("error"):
            continue
        try:
            options = [
                crypto.normalize({**r, "sell": sell}, owner, coins, fiat)
                for sell in r.get("mixed", [r["sell"]])
            ]
            keys = [crypto.identity(option) for option in options]
            # Remember the original six fields after resolving/splitting a mixed row.
            r["origin"] = sha256(dump(crypto.identity(dict(r, kind="trade"))).encode()).hexdigest()
            keys.append(r["origin"])
            clock = r.get("clock")
            r["duplicate"] = any(seen.matches(key, clock) for key in keys)
            for key in keys:
                seen.add(key, clock)
            # A background market refresh can change prices without changing book.rev.
            pinned[r["on"]] = prices.get(r["on"])
            if not r.get("mixed"):
                r["values"] = crypto.amounts(options[0], pinned[r["on"]])
        except Issue as exc:
            r["error"] = exc.message
    timed = {r["on"] for r in rows if r.get("clock") and not r.get("error")}
    return pinned, sorted(timed & seen.legacy_days)


def split(row, choice):
    if not row.get("mixed"):
        return [row]
    part = choice.get("sell")
    first, second = row["mixed"]
    if part in row["mixed"]:
        return [{**row, "sell": part}]
    check(part == "split", "请指定实际卖出币种或拆分")
    check(not any(row.get(k) for k in ("usd", "fee")), "含费用或折算额的混合记录请先在表格内拆分")
    sold = num(choice.get("sold"), positive=True, label=first + " 卖出数量")
    bought = num(choice.get("bought"), positive=True, label=first + " 对应买入数量")
    left, rest = D(row["sold"]) - sold, D(row["bought"]) - bought
    check(left > 0 and rest > 0, "拆分的卖出与买入数量均须小于原合计")
    return [
        dict(row, sell=first, sold=dec(sold), bought=dec(bought)),
        dict(row, sell=second, sold=dec(left), bought=dec(rest)),
    ]


def _selection(book, doc, data):
    check(doc and doc["id"] == data.get("id") and doc["rev"] == book.rev, "请重新预览 Crypto 工作簿", 409)
    owner = doc["owner"]
    section = doc["section"]
    check(section == data.get("section", specials.CRYPTO), "请选择原专项重新预览", 409)
    coins = crypto.currencies(book, section)
    check(owner in books.names(book, owners=True), "所属账本已改变，请重新预览", 409)
    choices = data["choices"]
    check(isinstance(choices, dict) and choices, "请勾选交易")
    check(choices.keys() <= {r["key"] for r in doc["rows"]}, "原表行不匹配，请重新预览")
    fiat = crypto.fiats(book)
    seen = crypto.ExecutionIndex(book, section, owner)
    selected = []

    # Infer the direction from each whole sheet, even when the user imports a
    # single day. Preserve the original newest-first convention for ambiguous files.
    days = {}
    for r in doc["rows"]:
        if not r.get("error"):
            days.setdefault(r["sheet"], []).append(r["on"])
    oldest_first = {
        name for name, dates in days.items() if dates[0] < dates[-1] and dates == sorted(dates)
    }

    def execution(r):
        line = r["line"] if r["sheet"] in oldest_first else -r["line"]
        return (r["on"], r.get("clock") or "", r["sell"] not in fiat, line)

    for raw in sorted(doc["rows"], key=execution):
        if raw["key"] not in choices:
            continue
        try:
            item = choices[raw["key"]]
            check(isinstance(item, dict), "请核对导入选项")
            check(not raw.get("error"), "请先更正原表")
            for leg in split(raw, item):
                trade = crypto.normalize(leg, owner, coins, fiat)
                trade["section"] = section
                if raw.get("clock"):
                    trade["clock"] = raw["clock"]
                key = crypto.identity(trade)
                check(
                    item.get("allowDuplicate") is True
                    or not raw["duplicate"]
                    and not seen.matches(key, trade.get("clock")),
                    "存在相同记录，请明确确认重复或跳过",
                    409,
                )
                seen.add(key, trade.get("clock"))
                selected.append(dict(trade, origin=raw["origin"]))
        except Issue as exc:
            raise Issue(raw["key"] + " · " + exc.message, exc.status) from exc
    return selected


def _sequences(book, doc, selected):
    """Show the actual selected fills in their cost-pool order, including manual slots."""
    days = defaultdict(list)
    for row in selected:
        days[row["on"]].append(row)
    existing = defaultdict(list)
    for row in specials.portfolio_trades(book, doc["section"], {doc["owner"]}):
        if row["on"] in days:
            existing[row["on"]].append(row)
    for on, incoming in days.items():
        rows = existing[on] + incoming
        kept = crypto.chronological(rows)
        timed = None
        if on in doc["legacyDays"] and any(r.get("clock") for r in incoming):
            ordered = crypto.chronological(rows, by_time=True)
            if ordered != kept:
                timed = ordered
        yield on, kept, timed


def order_preview(book, doc, data):
    selected = _selection(book, doc, data)
    result = []
    for on, kept, timed in _sequences(book, doc, selected):
        indices = {id(row): i for i, row in enumerate(kept)}
        rows = [
            dict(
                kind=r["kind"],
                clock=r.get("clock", ""),
                sell=r["sell"],
                sold=r["sold"],
                buy=r["buy"],
                bought=r["bought"],
                incoming="id" not in r,
            )
            for r in kept
        ]
        result.append(dict(on=on, rows=rows, byTime=[indices[id(r)] for r in timed] if timed else None))
    return result


def commit(book, doc, data):
    selected = _selection(book, doc, data)
    conflicts = {}
    if doc["legacyDays"]:
        conflicts = {on: timed for on, _, timed in _sequences(book, doc, selected) if timed}
    decisions = data.get("orders", {})
    check(
        isinstance(decisions, dict)
        and decisions.keys() == conflicts.keys()
        and all(choice in ("time", "keep") for choice in decisions.values()),
        "请先核对同日成交顺序，再确认导入",
        409,
    )
    # Only reindex days explicitly opted into. Existing prices, IDs, manual slots
    # and entries in other portfolios/books are never recalculated or replaced.
    for on, ordered in conflicts.items():
        if decisions[on] == "time":
            for index, row in enumerate(ordered, 1):
                row["order"] = index
                if "id" in row:
                    book.put(crypto.KIND, row)
    for row in selected:
        crypto.record(book, row, doc["pinned"])
    return {"count": len(selected)}
