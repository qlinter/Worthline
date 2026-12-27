"""Read-only analytics. Keep scenarios and uncommitted balances out of official reports."""

import re
from calendar import monthrange
from collections import defaultdict
from datetime import date
from decimal import Decimal as D

from . import books, currencies, ledger, pricing
from .accounts import (
    DEBT,
    UNITS,
    calculation,
    education_share,
    free_share,
    immediate,
    is_coin,
    redemption,
)
from .common import ONE, ZERO, check, day, dec, money, num, previous_month_end

CASH_WINDOWS = (30, 90)
UNIT_PATTERN = re.compile(r"(?<![A-Z])(?:" + "|".join(map(re.escape, UNITS)) + r")(?![A-Z])")


def preferences(book):
    return book.get("analysis", "prefs", {"fx": {}, "change": "20", "limit": "30"})


def configure(book, data):
    old = preferences(book)
    fx = data.get("fx", old["fx"])
    check(
        isinstance(fx, dict)
        and set(fx)
        <= {k for k, r in currencies.catalog(book).items() if r["kind"] == "fx" and k != "CNY"},
        "请使用支持的外币",
    )
    fx = {k: dec(num(v, positive=True, label=k + " 汇率")) for k, v in fx.items() if v != ""}
    limit = num(data.get("limit", old["limit"]), positive=True, label="机构占比")
    change = num(data.get("change", old["change"]), positive=True, label="变动比例")
    check(limit <= 100 and change <= 10000, "机构占比不能超过 100%，变动比例不能超过 10000%")
    book.put("analysis", dict(fx=fx, change=dec(change), limit=dec(limit)), key="prefs")


def fixed(view, fx):
    prices = {**view["prices"], **{k: {"price": v, "stale": False} for k, v in fx.items()}}
    net = ZERO
    missing = set()
    for p in view["lines"]:
        value = pricing.convert(D(p["value"]), p["unit"], prices)
        if value is None:
            missing.update(s for s in p["required"] if s not in prices)
        else:
            net += value * p["sign"]
    return dict(
        net=None if missing else money(net),
        missing=sorted(missing),
        diff=None if missing or view["missing"] else money(D(money(net)) - D(view["net"])),
    )


def layer(p):
    if p["sign"] < 0:
        return "负债"
    if p["use"] in ("受限", "在途"):
        return "受限或在途"
    if immediate(p):
        return "即时资金"
    if calculation(p) in ("定存", "应收"):
        return "到期可用"
    if calculation(p) == "理财" and redemption(p) is not None:
        return "短期可赎回"
    if calculation(p) == "理财" or p["category"] in ("证券基金", "crypto"):
        return "需出售或赎回"
    return "非流动资产"


def available_days(p, on):
    """First day available, before restrictions. An overdue asset is not a new inflow."""
    if immediate(p):
        return 0
    rule = calculation(p)
    if rule == "理财":
        return redemption(p)
    if p.get("due") and (
        (rule == "定存" and not p.get("renew")) or (rule == "应收" and p.get("certain"))
    ):
        wait = (date.fromisoformat(p["due"]) - on).days
        return wait if wait >= 0 else None
    return None


def availability_totals(view, *, contributions=None):
    windows = dict.fromkeys(CASH_WINDOWS, ZERO)
    on = date.fromisoformat(view["on"])
    for p in view["lines"]:
        if p["cny"] is None or p["sign"] < 0:
            continue
        value = D(p["cny"])
        share = free_share(p, view["scope"])
        if not share:
            continue
        wait = available_days(p, on)
        if wait is None:
            continue
        contribution = value * share
        if contributions is not None and contribution and 0 <= wait <= max(windows):
            contributions.append(dict(id=p["id"], wait=wait, amount=dec(contribution)))
        for days in windows:
            if 0 <= wait <= days:
                windows[days] += contribution
    return windows


def availability(view, *, contributions=None):
    totals = availability_totals(view, contributions=contributions)
    return {str(k): money(v) for k, v in totals.items()}


def last_year_end(on):
    """The end of the same calendar month last year, including leap Februaries."""
    current = date.fromisoformat(on)
    year, month = current.year - 1, current.month
    return date(year, month, monthrange(year, month)[1]).isoformat()


def tree_year(book, scope, on):
    """Only load the extra valuation when the account tree is requested."""
    before = last_year_end(on)
    result = {"on": before, "rows": {}}
    check(scope in books.names(book), "请选择账本")
    if before < "1900-01-01":
        return result
    inputs = ledger.ValuationInputs(book)
    if not any(row["on"] <= before for row in inputs.observations):
        return result
    prior_view = ledger.valuation(book, before, scope, inputs=inputs)
    old = {p["id"]: p for p in prior_view["lines"]}
    current = ledger.valuation(book, on, scope, inputs=inputs)
    threshold = D(preferences(book)["change"])
    result["rows"] = {
        p["id"]: change(p, old[p["id"]], threshold) for p in current["lines"] if p["id"] in old
    }
    return result


def prior(book, view, *, all_accounts=False, inputs=None):
    on = previous_month_end(view["on"])
    if on < "1900-01-01":
        return {}
    values = (
        ledger.all_accounts(book, on, inputs=inputs)
        if all_accounts
        else ledger.valuation(book, on, view["scope"], inputs=inputs)
    )
    return {p["id"]: p for p in values["lines"]}


def change(p, old, threshold, actual=None):
    if old and old.get("unit") != p.get("unit"):
        old = None
    value = D(actual) if actual is not None else D(p["value"])
    price = D(p["price"]) if p["price"] is not None else None
    fx = D(p["fx"]) if price is not None else None
    converted = pricing.value_at(value, price, fx)
    current = money(converted) if converted is not None else None
    raw = D(old["value"]) if old else None
    prev = old["cny"] if old else None
    # Compare the two amounts as displayed to the cent, including a half-cent valuation.
    delta = money(D(current) - D(money(D(prev)))) if prev is not None and current is not None else None
    diff = value - raw if raw is not None else None
    big = diff is not None and diff and (not raw or abs(diff) * 100 >= raw * threshold)
    return dict(
        before=old["value"] if old else None,
        previousChecked=old["checked"] if old else None,
        beforeCny=prev,
        after=current,
        delta=delta,
        amount=dec(diff) if diff is not None else None,
        alert=bool(big),
        delayed=bool(p["stale"] or old and old["stale"]),
    )


def monthly(book, data):
    on = day(data["on"])
    check(data.get("rev") == book.rev, "账本已更新，请重新读取清单", 409)
    inputs = ledger.ValuationInputs(book)
    view = ledger.all_accounts(book, on, inputs=inputs)
    history = prior(book, view, all_accounts=True, inputs=inputs)
    limit = D(preferences(book)["change"])
    items = data.get("items", {})
    check(isinstance(items, dict), "清单格式有误")
    rows = {}
    for p in view["lines"]:
        if p.get("transit") or p.get("closed"):
            continue
        value = items.get(p["id"], "keep")
        rows[p["id"]] = change(
            p, history.get(p["id"]), limit, None if value == "keep" else num(value, label=p["name"])
        )
    check(items.keys() <= rows.keys(), "账户范围已变化，请重新读取清单")
    return dict(previous=previous_month_end(on), rows=rows, threshold=dec(limit))


def checks(view, changes):
    findings = []
    matches = defaultdict(list)
    digital = defaultdict(list)
    sources = defaultdict(list)
    on = view["on"]

    extra = {p["unit"] for p in view["lines"] if p["unit"] not in UNITS}
    pattern = (
        re.compile(r"(?<![A-Z0-9])(?:" + "|".join(map(re.escape, (*UNITS, *extra))) + r")(?![A-Z0-9])")
        if extra
        else UNIT_PATTERN
    )

    def warn(p, kind, reason, **target):
        # Link the finding to its actual input without parsing translated messages.
        findings.append(dict(id=p["id"], name=p["name"], kind=kind, reason=reason, **target))

    for p in view["lines"]:
        if p.get("transit"):
            continue
        name = p["name"].casefold()
        src = p.get("source", "")
        if p["missing"]:
            warn(p, "行情", "缺少 " + "、".join(p["missing"]) + " 报价", quotes=p["missing"])
        if p["stale"]:
            warn(p, "行情", "报价延迟，请检查行情中心", quotes=p["stale"])
        if changes[p["id"]]["alert"]:
            warn(p, "环比", "与上月末相比原币余额或数量达到提醒幅度")
        if immediate(p) and p["use"] == "自由":
            if src == "Blance Sheet!G9" or re.search("养老金|不可支取|冻结|锁定|受限", name):
                warn(p, "流动性", "可能误入自由现金，请将资金限制改为受限", focus="use")
            if re.search(r"定存|定期|time[ -]?deposit", name) or src in ledger.DEPOSIT_SOURCES:
                warn(p, "流动性", "疑似定期存款，请检查分类和到期日", focus="category")
            if src == "Blance Sheet!G46":
                warn(p, "流动性", "澳门账户手填合计，请确认是否包含投资")
        labels = set(pattern.findall(name.upper()))
        if (
            len(labels) == 1
            and p["unit"] not in labels
            and not (p["category"] == "crypto" and not is_coin(p))
        ):
            warn(
                p,
                "单位",
                "名称提示 " + next(iter(labels)) + "，当前单位 " + p["unit"] + "，请核实",
                focus="unit",
            )
        if not D(p["value"]):
            continue
        if calculation(p) == "定存" and not p["due"]:
            warn(p, "到期", "定存缺少到期日", focus="due")
        if calculation(p) in (*DEBT, "定存", "应收") and p["due"] and p["due"] <= on:
            warn(p, "到期", "已到期仍有余额，请核对实际情况")
        if (date.fromisoformat(on) - date.fromisoformat(p["checked"])).days >= 45:
            warn(p, "核对", "已至少 45 天未核对，最近一次为 " + p["checked"])
        key = re.sub(r"\s*·\s*[a-z]\d+$", "", name).strip()
        matches[key, p["unit"], p["base"]].append(p)
        if src.startswith("Blance Sheet!"):
            sources[src.split("!")[1]].append(p)
        if p["category"] == "crypto" and not p.get("wallet"):
            location = institution(p)
            digital[p["book"], (p["name"] if location == "未填机构" else location).casefold()].append(p)
    for group in matches.values():
        if len(group) > 1:
            for p in group:
                warn(p, "查重", "同名、同单位且原始余额相同，请核实是否重复")
    for group in digital.values():
        if len({is_coin(p) for p in group}) > 1:
            for p in group:
                if not is_coin(p):
                    warn(p, "查重", "同一机构另有代币数量，请确认总估值没有包含明细")
    for total, parts in ledger.LEGACY_PARTS.items():
        if sources[total] and any(sources[k] for k in parts):
            for p in sources[total]:
                warn(p, "查重", "旧表合计和明细同时有余额，请核对")
    return findings


def institution(p):
    # Legacy institution strings hold a path. Some direct account rows only
    # have a section heading as their parent, not a financial institution.
    raw = p["institution"].strip()
    if not p.get("source", "").startswith(("Blance Sheet!", "Education Fund!")):
        return raw or "未填机构"
    last = raw.split(" / ")[-1].strip()
    if last in ("Onshore", "Offshore", "Exchange", "信用卡", "Education Fund", "Wallet"):
        label = re.sub(r"\s*·\s*[A-Z]\d+$", "", p["name"]).strip()
        return re.split(r"\s*[（(]", label, maxsplit=1)[0].strip() or "未填机构"
    if last in ("线下休娱", "其它", "资产", "负债", "借款", "现金"):
        return "未填机构"
    return last or "未填机构"


def distribution(view):
    groups = defaultdict(dict)

    def add(dim, name, p, amount, unit="", *, purpose=None):
        key = purpose if purpose is not None else name
        bucket = groups[dim].setdefault(
            key, dict(name=name, amount=ZERO, unit=unit, quantity=ZERO, ids=[], missing=0)
        )
        if purpose is not None:
            # Display the change in the rounded subtotal, so fractional cents
            # never make the expanded lines disagree with the group total.
            before = bucket["amount"]
            part = None if amount is None else money(D(money(before + amount)) - D(money(before)))
            bucket.setdefault("parts", {})[p["id"]] = part
            bucket["key"] = purpose
        bucket["ids"].append(p["id"])
        if unit:
            bucket["quantity"] += D(p["value"])
        if amount is None:
            bucket["missing"] += 1
        else:
            bucket["amount"] += amount

    for p in view["lines"]:
        if p["sign"] < 0:
            continue
        amount = None if p["cny"] is None else D(p["cny"])
        add("流动性", layer(p), p, amount)
        inst = institution(p)
        add("机构", inst, p, amount)
        add("地区", p["region"] + " · " + (p.get("area") or "未细分"), p, amount)
        add("托管方式", p.get("custodyLabel") or p.get("custody") or "未填方式", p, amount)
        add("币种", p["unit"], p, amount, p["unit"])
        share = education_share(p, view["scope"])
        if share:
            destination = view.get("bookNames", {}).get("edu", "教育基金")
            education = p["use"] == "教育基金"
            name = p.get("useLabel", destination) if education else destination
            key = ledger.option_key(p, "use") if education else "教育基金"
            add("资金限制", name, p, None if amount is None else amount * share, purpose=key)
        if share < ONE:
            add(
                "资金限制",
                p.get("useLabel", p["use"]),
                p,
                None if amount is None else amount * (ONE - share),
                purpose=ledger.option_key(p, "use"),
            )
        if p["category"] == "crypto":
            unit = p["unit"]
            add("数字币种", unit if is_coin(p) else "合并估值 · " + unit, p, amount, unit)
            add("保管位置", p.get("wallet") or (inst if inst != "未填机构" else "未填位置"), p, amount)
            add("网络", p["network"] or "未填网络", p, amount)
    result = {}
    for dim, values in groups.items():
        rows = sorted(values.values(), key=lambda b: -b["amount"])
        total = sum((b["amount"] for b in rows), ZERO)
        result[dim] = [
            dict(
                **{k: r[k] for k in ("name", "ids", "unit", "missing", "key", "parts") if k in r},
                amount=money(r["amount"]),
                quantity=dec(r["quantity"]),
                percent=dec(r["amount"] * 100 / total) if total else "0",
            )
            for r in rows
        ]
    return result


def compare_month(book, view, *, all_accounts=False, inputs=None):
    history = prior(book, view, all_accounts=all_accounts, inputs=inputs)
    threshold = D(preferences(book)["change"])
    return {p["id"]: change(p, history.get(p["id"]), threshold) for p in view["lines"]}


def overview(book, view, *, inputs=None):
    prefs = preferences(book)
    changes = compare_month(book, view, inputs=inputs)
    contributions = []
    available = availability(view, contributions=contributions)
    return {
        "available": available,
        "availableParts": contributions,
        "prefs": prefs,
        "fixed": fixed(view, prefs["fx"]),
        "changes": changes,
        "checks": checks(view, changes),
        "groups": distribution(view),
        "institutions": {p["id"]: institution(p) for p in view["lines"]},
        # Keep the manual ordering from older versions, without restoring hidden rows.
        "tree": {"order": book.get("tree", view["scope"], {}).get("order", [])},
    }
