"""Account records, two-sided events and point-in-time valuation."""

from __future__ import annotations

from collections import defaultdict
from decimal import Decimal as D

from .common import ONE, ZERO, check, day, dec, money, num, stamp, string, today, uid
from .markets import COINS, SYMBOLS
from .pricing import convert, latest, rates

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
USES = ("自由", "受限", "球星卡专款", "教育金", "在途")
BOOKS = ("main", "edu", "family")
INCOME = ("收入", "分红", "利息")
OUTCOME = ("支出", "费用")
PAIRED = ("转账", "换汇", "买入", "卖出", "出资", "返本", "借入", "还款", "借出", "收回", "划拨")
TYPES = (*INCOME, *OUTCOME, *PAIRED)
SCOPES = {"main": "个人主账", "edu": "教育金", "family": "家庭合并"}


def sign(pos):
    return -1 if pos["category"] in DEBT else 1


def portion(p, scope):
    check(scope in BOOKS, "请选择账本")
    if scope == "family":
        return ONE
    if scope == "main":
        return ONE if p["book"] == "main" else ZERO
    return ONE if p["book"] == "edu" else D(p["share"]) / 100


def pos_data(data):
    cat = data["category"]
    unit = data["unit"]
    book = data.get("book", "main")
    use = data.get("use", "自由")
    check(
        cat in CATEGORIES and unit in UNITS and book in ("main", "edu") and use in USES and use != "在途",
        "分类、单位或账本无效",
    )
    check(unit not in COINS or cat == "数字资产", "代币数量请选择数字资产分类")
    share = num(data.get("share") or "0", label="教育金比例")
    check(
        share <= 100 and not (share and (cat in DEBT or book == "edu" or use == "球星卡专款")),
        "教育金比例不能超过 100% 或重复指定用途",
    )
    if use == "教育金" and book == "main":
        check(cat not in DEBT, "负债不可划为教育金")
        share = D(100)
    pending_owner = bool(data.get("pendingOwner", False))
    check(not pending_owner or book == "edu", "只有独立教育金可以标为待核归属")
    due = day(data.get("due"), future=True) if data.get("due") else ""
    region = data.get("region", "境内")
    check(region in ("境内", "境外", "其他"), "地区无效")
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
        cost=dec(num(data.get("cost") or 0, label="成本")),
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


def position(book, data, *, batch="", source=""):
    fields = pos_data(data)
    current = book.require("position", data["id"]) if data.get("id") else None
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
            check(
                any(p[k] != fields[k] for k in ("book", "name", "unit", "institution", "network")),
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


def balance(book, key, on):
    for p, _, q in balances(book, on)[0]:
        if p["id"] == key:
            return q
    return None


def add_event(book, data):
    typ = data["type"]
    check(typ in TYPES, "不支持此变动")
    on = day(data["on"])
    src = data.get("src") or ""
    dst = data.get("dst") or ""
    check(src != dst, "请选择不同的转出和转入账户")
    check(bool(src) == (typ not in INCOME) and bool(dst) == (typ not in OUTCOME), "请核对转出与转入账户")
    out = book.require("position", src) if src else None
    into = book.require("position", dst) if dst else None
    for p in (out, into):
        if p:
            check(p["start"] <= on and not p.get("closed"), "变动日期不能早于建账日期，账户须为启用状态")
    if typ == "换汇":
        check(out["unit"] != into["unit"], "换汇请选择不同的币种")
    if typ == "借入":
        check(sign(out) < 0 and sign(into) > 0, "借入请从负债账户转入资产账户")
    if typ == "还款":
        check(sign(out) > 0 and sign(into) < 0, "还款请从资产账户转入负债账户")
    pending = bool(data.get("pending"))
    if pending:
        check(
            typ == "转账" and out["unit"] == into["unit"] and sign(out) > 0 and sign(into) > 0,
            "仅同单位资产转账可标为在途",
        )
    qty = num(data["amount"], positive=True, label="发生额")
    fee = num(data.get("fee") or "0", label="手续费")
    check(not fee or out, "收入按净额填写，不另扣手续费")
    if out and into and out["unit"] != into["unit"]:
        received = num(data.get("received"), positive=True, label="实际到账额")
    else:
        received = qty
    unit = (out or into)["unit"]
    prices = latest(book, on)
    value = convert(qty, unit, prices)
    fee_value = convert(fee, unit, prices)
    if data.get("actualCny") not in (None, "") and unit != "CNY":
        value = num(data["actualCny"], positive=True, label="实际折合人民币")
        fee_value = fee * value / qty
    event = book.put(
        "event",
        dict(
            on=on,
            type=typ,
            src=src,
            dst=dst,
            unit=unit,
            targetUnit=(into or out)["unit"],
            amount=dec(qty),
            received=dec(received) if dst else "0",
            fee=dec(fee),
            pending=pending,
            included=bool(data.get("included")),
            recorded=stamp(),
            seq=book.rev + 1,
            cny=None if value is None else dec(value),
            feeCny=None if fee_value is None else dec(fee_value),
            note=string(data.get("note", ""), "备注", 500, True),
        ),
    )
    validate_balances(book, [on, today()])
    return event


def validate_balances(book, dates):
    boundaries = set(dates)
    if not boundaries:
        return
    first = min(boundaries)
    boundaries.update(e["on"] for e in book.all("event") if e["on"] >= first and not e.get("void"))
    for d in sorted(boundaries):
        for p, _, value in balances(book, d)[0]:
            check(value >= 0, f"{p['name']} 的余额将为负，请核对录入值或标记已包含在实数中")


def update_event(book, data):
    e = book.require("event", data["id"])
    check(not e.get("void"), "此变动已作废")
    if data.get("action") == "arrive":
        on = day(data["on"])
        check(e.get("pending") and on >= e["on"], "到达日期或在途状态不正确")
        e.update(
            pending=False,
            arrived=on,
            arrivalSeq=book.rev + 1,
            arrivalIncluded=data.get("included") is True,
        )
    else:
        check(data.get("action") == "void", "操作无效")
        e.update(void=stamp(), reason=string(data.get("reason"), "作废原因", 300))
    book.put("event", e)
    validate_balances(book, [today(), e["on"]])


def valuation(book, on, scope="main", *, prices=None):
    day(on)
    check(scope in BOOKS, "无效范围")
    prices = latest(book, on) if prices is None else prices
    rows, events = balances(book, on)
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
        raw = convert(quantity, unit, prices)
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
                **p,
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
