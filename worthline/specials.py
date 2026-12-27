"""Special sections and their independent account or investment scopes."""

import re

from . import currencies
from .accounts import DEBT, is_coin
from .common import check, dec, num, string, today, uid

CRYPTO = "crypto-investment"
PRESETS = {
    "education": ("教育基金", "goal", []),
    "cards": ("球星卡", "budget", ["球星卡"]),
    "stores": ("门店权益", "returns", ["门店权益"]),
    CRYPTO: ("Crypto", "crypto", []),
}
FIELDS = {
    "summary": {"total": "账户合计", "count": "关联账户"},
    "crypto": {
        "value": "当前市值",
        "net": "净投入（含期初）",
        "gain": "累计盈亏",
        "distribution": "持仓分布",
        "history": "长期趋势",
    },
    "goal": {
        "target": "目标金额",
        "paid": "累计投入",
        "spent": "已使用",
        "growth": "累计净变化",
        "gap": "目标缺口",
    },
    "budget": {
        "budget": "本月月度预算",
        "spent": "本月实际消费",
        "surplus": "本月剩余",
        "over": "本月超支",
        "months": "已计入",
        "totalOver": "总超支",
        "totalSurplus": "累计节余",
        "net": "抵扣后净额",
    },
    "returns": {
        "cost": "累计投入",
        "collected": "累计回收",
        "remaining": "待回收金额",
        "value": "当前权益",
        "returnAmount": "累计回报",
        "returnRate": "累计回报率",
        "recoveryRate": "回收率",
    },
}


def catalog(book):
    rows = {
        key: dict(
            id=key, name=name, kind=kind, categories=keys, labels={}, hidden=[], extras=[], removed=False
        )
        for key, (name, kind, keys) in PRESETS.items()
    }
    rows[CRYPTO].update(reconcile="all", accounts=[], tokens=[])
    for section in book.all("special"):
        if section["removed"]:
            # A deleted preset must override the built-in default even after upgrading.
            rows.pop(section["id"], None)
        else:
            if section["kind"] == "returns":
                fields = FIELDS["returns"]
                section["labels"] = {k: v for k, v in section["labels"].items() if k in fields}
                section["hidden"] = [k for k in section["hidden"] if k in fields]
            rows[section["id"]] = section
    # Older versions allowed an unrelated category section named Crypto.
    # Keep its label and give only the implicit portfolio a distinct name.
    if CRYPTO in rows and "note" not in rows[CRYPTO]:
        used = {r["name"].casefold() for k, r in rows.items() if k != CRYPTO}
        index = 1
        while rows[CRYPTO]["name"].casefold() in used:
            rows[CRYPTO]["name"] = f"Crypto · {index}"
            index += 1
    return rows


def section_id(trade):
    """Trades saved before portfolios had IDs belong to the original portfolio."""
    return trade.get("section", CRYPTO)


def portfolio_trades(book, section, owners=None):
    return (
        row
        for row in book.all("crypto_trade")
        if section_id(row) == section and (owners is None or row["book"] in owners)
    )


def links(book):
    keys = ("id", "name", "kind", "categories", "reconcile", "accounts")
    return [{k: row[k] for k in keys if k in row} for row in catalog(book).values()]


def set_category(book, category, selected):
    """Apply edits from the category side to the same records used by the special editor."""
    sections = {k: row for k, row in catalog(book).items() if row["kind"] != "crypto"}
    check(
        isinstance(selected, list) and all(isinstance(k, str) and k in sections for k in selected),
        "关联专项有变化，请重新选择",
        409,
    )
    for key, row in sections.items():
        categories = row["categories"]
        if (key in selected) != (category in categories):
            new = [*categories, category] if key in selected else [k for k in categories if k != category]
            book.put("special", {**row, "categories": new})


def require(book, key, kind=None):
    check(isinstance(key, str), "请选择专项")
    row = catalog(book).get(key)
    check(
        row and (not kind or row["kind"] == kind),
        "专项栏目已更改，请刷新后重试",
        409,
    )
    return row


def reassign(book, old, new):
    """Deleting/replacing a classification must never leave a broken filter."""
    for row in catalog(book).values():
        if old in row["categories"]:
            row["categories"] = list(
                dict.fromkeys(new if k == old else k for k in row["categories"] if k != old or new)
            )
            book.put("special", row)


def investment_settings(book, data, old, trades):
    reconcile = data.get("reconcile", old.get("reconcile", "none"))
    check(reconcile in ("all", "selected", "none"), "请选择持仓核对方式")
    accounts = data.get("accounts", old.get("accounts", [])) if reconcile == "selected" else []
    units = currencies.catalog(book)
    available = {p["id"] for p in book.all("position") if not p.get("closed") and is_coin(p)}
    check(
        isinstance(accounts, list)
        and all(k in available or k in old.get("accounts", []) for k in accounts),
        "请选择有效的代币数量账户",
    )
    check(reconcile != "selected" or accounts, "请选择至少一个数量账户，或改用仅看交易")
    previous = {t["symbol"]: t for t in old.get("tokens", [])}
    values = data.get("tokens", old.get("tokens", []))
    check(isinstance(values, list) and len(values) <= 100, "每个专项最多添加 100 种自定义代币")
    tokens = {}
    for item in values:
        check(isinstance(item, dict), "请检查代币信息")
        symbol = string(item.get("symbol"), "代币代码", 16).upper()
        check(
            re.fullmatch(r"[A-Z0-9]{1,16}", symbol) and not symbol.isdigit(), "代币代码请用英文字母和数字"
        )
        check(
            symbol not in (*units, "RMB", "CNH") and symbol not in tokens,
            symbol + " 在系统或专项中已存在",
        )
        raw = item.get("price", "")
        price = dec(num(raw, positive=True, label=symbol + " 美元单价")) if raw != "" else ""
        prior = previous.get(symbol, {})
        at = prior.get("on") if price == prior.get("price") and not item.get("update") else today()
        tokens[symbol] = dict(symbol=symbol, price=price, on=at if price else "")
    used = {t[k] for t in trades for k in ("buy", "sell", "feeUnit") if t.get(k)}
    missing = used - set(units) - tokens.keys()
    check(not missing, "已有交易使用 " + "、".join(sorted(missing)) + "，请保留代币代码")
    return dict(
        reconcile=reconcile,
        accounts=list(dict.fromkeys(accounts)),
        tokens=list(tokens.values()),
    )


def manage(book, data, options):
    rows = catalog(book)
    key = data.get("id", "")
    check(isinstance(key, str) and (not key or key in rows), "请选择有效专项")
    old = rows.get(key, {})
    check(not data.get("restore"), "专项已删除，请重新选择")
    trades = list(portfolio_trades(book, key)) if old.get("kind") == "crypto" else []
    if trades:
        check(
            data.get("remove") is not True and data.get("kind", "crypto") == "crypto",
            f"该专项还有 {len(trades)} 笔交易，请先转移或删除记录，再更改功能或删除专项",
        )
    if data.get("remove") is True:
        check(old, "请选择要删除的专项")
        book.put("special", {**old, "removed": True})
        return {"id": key}
    name = string(data.get("name", old.get("name")), "专项名称", 24)
    check(
        all(k == key or row["name"].casefold() != name.casefold() for k, row in rows.items()),
        "专项名称已存在",
    )
    kind = data.get("kind", old.get("kind", "summary"))
    check(isinstance(kind, str) and kind in FIELDS, "请选择专项功能")
    note = string(data.get("note", old.get("note", "")), "专项说明", 160, True)
    keys = data.get("categories", old.get("categories", []) if old.get("kind") != "crypto" else [])
    if kind == "crypto":
        check(not data.get("categories"), "Crypto 专项按数量账户核对，请勿关联资产分类")
        keys = []
    check(
        isinstance(keys, list)
        and all(isinstance(k, str) and k in options and options[k]["base"] not in DEBT for k in keys),
        "请选择有效的资产分类",
    )
    defaults = old if old.get("kind") == kind else {}
    settings = investment_settings(book, data, defaults, trades) if kind == "crypto" else {}
    labels = data.get("labels", defaults.get("labels", {}))
    hidden = data.get("hidden", defaults.get("hidden", []))
    fields = FIELDS[kind]
    check(isinstance(labels, dict) and labels.keys() <= fields.keys(), "栏目名称无效")
    check(
        isinstance(hidden, list) and all(isinstance(k, str) and k in fields for k in hidden),
        "请检查显示栏目",
    )
    labels = {k: string(val, "栏目名称", 18) for k, val in labels.items() if val != fields[k]}
    extras = data.get("extras", old.get("extras", []))
    check(
        isinstance(extras, list) and len(extras) <= 30 and all(isinstance(r, dict) for r in extras),
        "请检查自定义栏目",
    )
    extras = [
        dict(
            label=string(r.get("label"), "栏目名称", 18),
            value=string(r.get("value", ""), "栏目内容", 120, True),
        )
        for r in extras
    ]
    visible = [v for k, v in {**fields, **labels}.items() if k not in hidden] + [
        r["label"] for r in extras
    ]
    check(len(set(visible)) == len(visible), "栏目名称不能重复")
    check(kind not in ("summary", "crypto") or len(set(hidden)) < len(fields), "请至少显示一个栏目")
    entry = book.put(
        "special",
        dict(
            name=name,
            kind=kind,
            note=note,
            **settings,
            categories=list(dict.fromkeys(keys)),
            labels=labels,
            hidden=list(dict.fromkeys(hidden)),
            extras=extras,
            removed=False,
        ),
        key=key or uid(),
    )
    return {"id": entry["id"]}
