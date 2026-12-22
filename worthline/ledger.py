"""Account balances, legacy postings and a separate journal of major changes."""

from __future__ import annotations

from collections import defaultdict
from decimal import Decimal as D

from .common import ONE, ZERO, check, day, dec, money, num, stamp, string, today, uid
from .markets import COINS, SYMBOLS
from .pricing import latest, rates, value_at

DEPOSIT_SOURCES = {f"Blance Sheet!G{n}" for n in (27, 29, 34, 43, 45, 52, 57)}
LEGACY_PARTS = {"G46": ["G47", "G48", "G49"], "G103": ["G104", "G105"]}
CASH = ("现金", "活期")
DEBT = ("信用卡", "借款", "应付")
CATEGORIES = (
    *CASH,
    "定存",
    "理财",
    "证券基金",
    "数字资产",
    "门店权益",
    "球星卡",
    "应收",
    "其他资产",
    *DEBT,
)
UNITS = ("CNY", *SYMBOLS)
SCOPES = {"main": "个人", "edu": "教育基金", "family": "合并"}
BOOKS = tuple(SCOPES)
USES = ("自由", "受限", "球星卡专款", SCOPES["edu"], "在途")
INCOME = ("收入", "分红", "利息")
OUTCOME = ("支出", "费用")
INTERNAL = ("转账", "换汇", "买入", "卖出", "出资", "返本", "借入", "还款", "借出", "收回", "划拨")
CHANGE_DIRECTIONS = {
    **dict.fromkeys((*INCOME, "资产增值"), "增加"),
    **dict.fromkeys((*OUTCOME, "资产减值"), "减少"),
    **dict.fromkeys((*INTERNAL, "其他"), "内部调整"),
}


def normalize_use(fields):
    """Translate only the old purpose field, leaving names, notes and stored snapshots intact."""
    if fields.get("use") == "教育金":
        return {**fields, "use": SCOPES["edu"]}
    return fields


def sign(pos):
    return -1 if pos["category"] in DEBT else 1


def portion(p, scope):
    check(scope in BOOKS, "请选择账本")
    if scope == "family":
        return ONE
    if scope == "main":
        return ONE if p["book"] == "main" else ZERO
    return ONE if p["book"] == "edu" else D(p["share"]) / 100


def identity(p):
    """Use the same key for manual entries and spreadsheet imports."""
    return tuple(p.get(key, "") for key in ("book", "institution", "name", "unit", "network"))


def pos_data(data):
    cat = data["category"]
    unit = data["unit"]
    book = data.get("book", "main")
    use = normalize_use(data).get("use", "自由")
    check(
        cat in CATEGORIES and unit in UNITS and book in ("main", "edu") and use in USES and use != "在途",
        "分类、单位或账本无效",
    )
    check(unit not in COINS or cat == "数字资产", "代币数量请选择数字资产分类")
    share = num(data.get("share") or "0", label="教育基金比例")
    check(
        share <= 100 and not (share and (cat in DEBT or book == "edu" or use == "球星卡专款")),
        "教育基金比例不能超过 100% 或重复指定用途",
    )
    if use == SCOPES["edu"] and book == "main":
        check(cat not in DEBT, "负债不可划为教育基金")
        share = D(100)
    pending_owner = bool(data.get("pendingOwner", False))
    check(not pending_owner or book == "edu", "只有「教育基金」中的独立账户可以标为归属待核")
    due = day(data.get("due"), future=True) if data.get("due") else ""
    region = data.get("region", "境内")
    check(region in ("境内", "境外", "其他"), "地区无效")
    redeem = num(data.get("redeemDays") or 0, label="赎回天数")
    check(redeem <= 90 and redeem == int(redeem), "快速赎回天数请填 1 至 90 的整数，留空表示未确认")
    return_capital = num(data.get("capitalBack") or 0, label="已收回本金")
    cost = num(data.get("cost") or 0, label="成本")
    paid = num(data.get("dividends") or 0, label="已收分红")
    last_paid = day(data["dividendOn"]) if data.get("dividendOn") else ""
    if cat == "门店权益":
        check(return_capital <= cost, "已收回本金不能超过累计实缴")
        check(not last_paid or paid, "填写分红日期前请先填写累计分红")
    custody = string(data.get("custody", ""), "托管方式", 20, True)
    check(
        custody
        in ("", "银行", "券商", "交易所", "自托管钱包", "基金平台", "支付平台", "自行持有", "其他"),
        "托管方式无效",
    )
    equity = num(data.get("equity") or "0", label="持股比例")
    check(equity <= 100, "持股比例不能大于 100%")
    return dict(
        name=string(data.get("name")),
        category=cat,
        unit=unit,
        book=book,
        region=region,
        institution=string(data.get("institution", ""), "机构", 80, True),
        use=use,
        share=dec(share),
        due=due,
        note=string(data.get("note", ""), "备注", 500, True),
        equity=dec(equity),
        cost=dec(cost),
        capitalBack=dec(return_capital),
        dividends=dec(paid),
        dividendOn=last_paid,
        area=string(data.get("area", ""), "国家或地区", 40, True),
        custody=custody,
        redeemDays=int(redeem) if cat == "理财" else 0,
        wallet=string(data.get("wallet", ""), "数字资产账户标识", 60, True) if cat == "数字资产" else "",
        network=string(data.get("network", ""), "网络", 100, True),
        renew=bool(data.get("renew", False)),
        certain=bool(data.get("certain", False)),
        pendingOwner=pending_owner,
    )


def observe(book, pos, on, value, *, note="", batch="", source="", mode="实际"):
    on = day(on)
    check(
        pos["start"] <= on and (not pos.get("closed") or on <= pos["closed"]), "核对日期不在账户有效期内"
    )
    val = num(value, label=pos["name"])
    if pos.get("closed") and on == pos["closed"]:
        check(val == 0, "关闭日余额须为零")
    return book.put(
        "observation",
        dict(
            position=pos["id"],
            on=on,
            value=dec(val),
            recorded=stamp(),
            seq=book.rev + 1,
            note=string(note, "备注", 500, True),
            batch=batch,
            source=source,
            mode=mode,
        ),
    )


def wallet_key(fields):
    if fields["category"] != "数字资产":
        return None
    alias = fields.get("wallet", "").casefold()
    return (
        ("alias", alias)
        if alias
        else ("name", fields["book"], fields["institution"].casefold(), fields["name"].casefold())
    )


def position(book, data, *, batch="", source=""):
    current = book.require("position", data["id"]) if data.get("id") else None
    fields = pos_data({**(current or {}), **data})
    start = current["start"] if current else day(data["on"])
    check(not current or not current.get("closed"), "账户已关闭")
    if current:
        check(
            fields["unit"] == current["unit"]
            and fields["book"] == current["book"]
            and sign(fields) == sign(current),
            "已有核对记录，不能变更单位、账本或资产负债方向",
        )
    key = current["id"] if current else uid()
    for p in book.all("position"):
        if p["id"] != key and not p.get("closed"):
            if wallet_key(fields) and wallet_key(fields) == wallet_key(p):
                check(
                    fields["unit"] in COINS and p["unit"] in COINS,
                    "该数字资产账户已登记总值或明细。同一账户只能选一种方式",
                )
                check(
                    not fields["wallet"]
                    or (fields["unit"], fields["network"].casefold())
                    != (p["unit"], p["network"].casefold()),
                    "同一数字资产账户已登记该网络和币种，请更新原余额",
                )
            check(
                identity(p) != identity(fields),
                f"已存在同名账户 {fields['name']}，请改名或在原账户核对",
            )
    pos = book.put(
        "position",
        {
            **(current or {}),
            **fields,
            "start": start,
            "origin": current["origin"] if current else batch,
            "source": current["source"] if current else source,
            "changed": stamp(),
        },
        key=key,
    )
    if current:
        book.put("metadata_history", {"before": current, "at": stamp(), "position": key})
    if not current or data.get("value") not in (None, ""):
        observe(
            book, pos, data["on"], data["value"], batch=batch, source=source, note=data.get("basis", "")
        )
    return pos


def close_position(book, key):
    p = book.require("position", key)
    check(not p.get("closed"), "账户已关闭")
    check(balance(book, key, today()) == 0, "请先清零或转移剩余余额")
    check(
        not any(e.get("pending") and key in (e["src"], e["dst"]) for e in active_events(book, today())),
        "请先确认在途款",
    )
    observe(book, p, today(), 0, mode="关闭")
    book.put("position", {**p, "closed": today()})


def active_events(book, on):
    """Only postings saved by previous releases affect balances and frozen comparisons."""
    return [e for e in book.all("event") if not e.get("void") and e["on"] <= on]


def balances(book, on):
    obs = {}
    for o in book.all("observation"):
        if o["on"] > on:
            continue
        key = o["position"]
        if key not in obs or o["on"] >= obs[key]["on"]:
            obs[key] = o
    events = active_events(book, on)
    positions = {
        p["id"]: p
        for p in book.all("position")
        if p["start"] <= on and (not p.get("closed") or p["closed"] > on)
    }
    adjustments = defaultdict(lambda: ZERO)
    for e in events:
        for side in ("src", "dst"):
            k = e[side]
            if not k or k not in positions:
                continue
            signum = sign(positions[k])
            if side == "src":
                when, delta = e["on"], -(D(e["amount"]) + D(e["fee"]))
                seq = e["seq"]
            else:
                when, delta = e.get("arrived") or e["on"], D(e["received"])
                seq = e.get("arrivalSeq") or e["seq"]
                if e.get("pending") or when > on:
                    continue
            base = obs.get(k)
            if base and (
                when < base["on"]
                or (
                    when == base["on"]
                    and (
                        seq <= base["seq"]
                        or (
                            e.get("arrivalIncluded", False)
                            if side == "dst" and e.get("arrived")
                            else e["included"]
                        )
                    )
                )
            ):
                continue
            adjustments[k] += delta * signum
    rows = []
    for k, p in positions.items():
        base = obs.get(k)
        if base:
            qty = D(base["value"]) + adjustments[k]
            rows.append((p, base, qty))
    for e in events:
        if e.get("pending") or (e.get("arrived") and e["arrived"] > on):
            p = book.require("position", e["src"])
            temp = {
                **p,
                "id": "transit-" + e["id"],
                "name": p["name"] + " · 在途",
                "category": "其他资产",
                "due": "",
                "use": "在途",
                "transit": True,
            }
            rows.append((temp, {"on": e["on"], "value": e["amount"], "id": e["id"]}, D(e["amount"])))
    return rows, events


def editable_balances(book, on):
    """Both the monthly worksheet and Excel edit whole, open accounts only."""
    rows, _ = balances(book, on)
    return ((p, o, qty) for p, o, qty in rows if not p.get("closed") and not p.get("transit"))


def balance(book, key, on):
    for p, _, q in balances(book, on)[0]:
        if p["id"] == key:
            return q
    return None


def record_balance(book, data):
    """Change just the dated balance, without rewriting account metadata or allocated shares."""
    pos = book.require("position", data["id"])
    check(not pos.get("closed"), "账户已关闭")
    row = observe(book, pos, data["on"], data["value"], note=data.get("basis", ""))
    validate_balances(book, [row["on"], today()])
    return row


def change_fields(data):
    typ = data["type"]
    check(typ in CHANGE_DIRECTIONS, "不支持此变动")
    owner = data.get("book", "main")
    check(owner in ("main", "edu"), "变动归属请选择个人或教育基金")
    direction = data.get("direction", CHANGE_DIRECTIONS[typ])
    check(direction in CHANGE_DIRECTIONS.values(), "请选择变动方向")
    check(data.get("unit", "CNY") == "CNY", "请填写折合人民币金额")
    amount = num(data["amount"], positive=True, label="变动金额")
    check(amount == D(money(amount)), "人民币金额最多保留两位小数")
    return dict(
        on=day(data["on"]),
        book=owner,
        type=typ,
        direction=direction,
        amount=money(amount),
        note=string(data.get("note", ""), "说明", 500, True),
    )


def add_event(book, data):
    # Deliberately separate from "event". A journal entry has no posting or account IDs.
    return book.put("change", {**change_fields(data), "recorded": stamp()})


def update_event(book, data):
    entry = book.require("change", data["id"])
    check(not entry.get("void"), "此变动已作废")
    if data.get("action") == "edit":
        entry.update(change_fields(data), edited=stamp())
    else:
        check(data.get("action") == "void", "操作无效")
        entry.update(void=stamp(), reason=string(data.get("reason"), "作废原因", 300))
    return book.put("change", entry)


def validate_balances(book, dates):
    boundaries = set(dates)
    if not boundaries:
        return
    first = min(boundaries)
    boundaries.update(e["on"] for e in book.all("event") if e["on"] >= first and not e.get("void"))
    for d in sorted(boundaries):
        for p, _, value in balances(book, d)[0]:
            check(value >= 0, f"{p['name']} 的余额将为负，请核对该日实数与后续旧版流水")


def settle_legacy(book, data):
    """Finish an already posted transfer. Never create new two-sided postings."""
    e = book.require("event", data["id"])
    on = day(data["on"])
    check(not e.get("void") and e.get("pending") and on >= e["on"], "到达日期或在途状态不正确")
    check(isinstance(data.get("included", False), bool), "请确认到账金额是否已计入余额")
    e.update(
        pending=False,
        arrived=on,
        arrivalSeq=book.rev + 1,
        arrivalIncluded=data.get("included") is True,
    )
    book.put("event", e)
    validate_balances(book, [today(), e["on"]])


def valuation(book, on, scope="main", *, prices=None):
    return valuations(book, on, (scope,), prices=prices)[scope]


def valuations(book, on, scopes=BOOKS, *, prices=None):
    """Value several scopes from one dated balance calculation and one set of quotes."""
    day(on)
    scopes = tuple(scopes)
    check(all(scope in BOOKS for scope in scopes), "无效范围")
    prices = latest(book, on) if prices is None else prices
    rows, _ = balances(book, on)
    return {scope: _value(rows, on, scope, prices) for scope in scopes}


def _value(rows, on, scope, prices):
    assets = liabilities = cash = all_cash = ZERO
    lines = []
    missing = set()
    stale = set()
    for p, o, qty in rows:
        share = portion(p, scope)
        if not share:
            continue
        unit = p["unit"]
        quantity = qty * share
        price, fx, requires = rates(unit, prices)
        gaps = [s for s in requires if s not in prices] if quantity else []
        old = [s for s in requires if s in prices and prices[s]["stale"]] if quantity else []
        missing.update(gaps)
        stale.update(old)
        raw = value_at(quantity, price, fx)
        free = ZERO
        if raw is not None:
            if sign(p) < 0:
                liabilities += raw
            else:
                assets += raw
                if p["category"] in CASH and p["use"] not in ("受限", "在途"):
                    all_cash += raw
                if (
                    p["category"] in CASH
                    and p["use"] == "自由"
                    and p["book"] == "main"
                    and scope != "edu"
                ):
                    free = raw * (ONE - D(p["share"]) / 100)
                    cash += free
        lines.append(
            {
                **normalize_use(p),
                "observation": o["id"],
                "checked": o["on"],
                "actual": o["value"],
                "basis": o.get("note", ""),
                "source": o.get("source") or p.get("source", ""),
                "value": dec(quantity),
                "base": dec(qty),
                "portion": dec(share),
                "price": dec(price) if price else None,
                "fx": dec(fx) if fx else None,
                "required": requires,
                "missing": gaps,
                "stale": old,
                "sign": sign(p),
                "cny": None if raw is None else dec(raw),
                "free": dec(free),
            }
        )
    return {
        "on": on,
        "scope": scope,
        "lines": lines,
        "prices": prices,
        "missing": sorted(missing),
        "stale": sorted(stale),
        "assets": money(assets),
        "debts": money(liabilities),
        "cash": money(cash),
        "allCash": money(all_cash),
        "pendingOwners": [line["id"] for line in lines if line.get("pendingOwner")],
        "net": money(assets - liabilities),
        "count": len(lines),
        "checked": sum(1 for line in lines if line["checked"] == on),
    }
