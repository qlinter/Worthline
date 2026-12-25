"""Review mapped trade records and commit only the selected source rows."""

from collections import Counter
from decimal import Decimal as D
from hashlib import sha256

from . import books, crypto_table, specials
from . import crypto_ledger as crypto
from .common import Issue, check, dec, dump, num, uid

HEADERS = crypto_table.HEADERS


def parse(blob):
    """Read a workbook when the columns can be matched without user input."""
    tables = crypto_table.read(blob)
    return crypto_table.records(tables, crypto_table.describe(tables), set(crypto.COINS))


def mapped_preview(book, owner, section, tables, choices=None):
    coins = crypto.currencies(specials.require(book, section, "crypto"))
    layouts = crypto_table.describe(tables, choices)
    pending = choices is None and any(not crypto_table.complete(t) for t in layouts)
    rows = [] if pending else crypto_table.records(tables, layouts, coins)
    doc = preview(book, owner, rows, section)
    return {**doc, "mapping": layouts, "pending": pending, "tables": tables}


def remap(book, doc, data):
    check(doc and doc["id"] == data.get("id") and doc["rev"] == book.rev, "请重新选择交易表", 409)
    return mapped_preview(book, doc["owner"], doc["section"], doc["tables"], data["mapping"])


def public(doc):
    return {k: v for k, v in doc.items() if k not in ("pinned", "tables")}


def preview(book, owner, rows, section=specials.CRYPTO):
    coins = crypto.currencies(specials.require(book, section, "crypto"))
    check(owner in books.names(book, owners=True), "请选择所属账本")
    existing = [
        r for r in book.all(crypto.KIND) if r["book"] == owner and specials.section_id(r) == section
    ]
    seen = crypto.ExecutionIndex(existing)
    orders = Counter()
    for r in existing:
        orders[r["on"]] = max(orders[r["on"]], r["order"])

    # Respect intraday timestamps when present. For date-only rows, prioritize
    # funding and follow the sheet direction. Manual sequence numbers always win.
    def sequence(r):
        line = r["line"] if r.get("ascending") else -r["line"]
        return (r.get("clock") or "", r["sell"] not in crypto.FIAT, line)

    for r in sorted(rows, key=sequence):
        if r.get("error"):
            r["order"] = 0
            continue
        r.setdefault("order", min(999999, orders[r["on"]] + 10))
        orders[r["on"]] = max(r["order"], orders[r["on"]])
    prices = crypto.DailyPrices(book)
    counts = Counter(r["on"] for r in existing + rows)
    pinned = {}
    for r in rows:
        if r.get("error"):
            continue
        try:
            options = [
                crypto.normalize({**r, "sell": sell}, owner, r["order"], coins)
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
            r["sameDay"] = counts[r["on"]] > 1
        except Issue as exc:
            r["error"] = exc.message
    return dict(id=uid(), rev=book.rev, owner=owner, section=section, rows=rows, pinned=pinned)


def split(row, choice):
    if not row.get("mixed"):
        return [row]
    part = choice.get("sell")
    first, second = row["mixed"]
    if part in row["mixed"]:
        return [{**row, "sell": part}]
    check(part == "split", "请指定实际卖出币种或拆分")
    check(not any(row.get(k) for k in ("cny", "usd", "fee")), "含费用或折算额的混合记录请先在表格内拆分")
    sold = num(choice.get("sold"), positive=True, label=first + " 卖出数量")
    bought = num(choice.get("bought"), positive=True, label=first + " 对应买入数量")
    left, rest = D(row["sold"]) - sold, D(row["bought"]) - bought
    check(left > 0 and rest > 0, "拆分的卖出与买入数量均须小于原合计")
    return [
        dict(row, sell=first, sold=dec(sold), bought=dec(bought)),
        dict(row, sell=second, sold=dec(left), bought=dec(rest)),
    ]


def commit(book, doc, data):
    check(doc and doc["id"] == data.get("id") and doc["rev"] == book.rev, "请重新预览 Crypto 工作簿", 409)
    owner = doc["owner"]
    section = doc["section"]
    check(section == data.get("section", specials.CRYPTO), "请选择原专项重新预览", 409)
    coins = crypto.currencies(specials.require(book, section, "crypto"))
    check(owner in books.names(book, owners=True), "所属账本已改变，请重新预览", 409)
    choices = data["choices"]
    check(isinstance(choices, dict) and choices, "请勾选交易")
    check(choices.keys() <= {r["key"] for r in doc["rows"]}, "原表行不匹配，请重新预览")
    seen = crypto.ExecutionIndex(
        r for r in book.all(crypto.KIND) if r["book"] == owner and specials.section_id(r) == section
    )
    selected = []
    for raw in doc["rows"]:
        if raw["key"] not in choices:
            continue
        try:
            item = choices[raw["key"]]
            check(isinstance(item, dict), "请核对导入选项")
            check(not raw.get("error"), "请先更正原表")
            for leg in split(raw, item):
                leg = dict(leg, order=item.get("order", raw["order"]))
                trade = crypto.normalize(leg, owner, raw["order"], coins)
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
                selected.append(dict(trade, sheet=raw["sheet"], line=raw["line"], origin=raw["origin"]))
        except Issue as exc:
            raise Issue(raw["key"] + " · " + exc.message, exc.status) from exc
    for row in selected:
        crypto.record(book, row, doc["pinned"])
    return {"count": len(selected)}
