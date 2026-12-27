"""Account balances, legacy postings and a separate journal of major changes."""

from __future__ import annotations

from bisect import bisect_right
from collections import defaultdict
from decimal import Decimal as D
from functools import cached_property
from itertools import chain
from operator import itemgetter

from . import books, currencies, specials
from .accounts import (
    BUILTINS,
    CATEGORIES,
    CUSTODIES,
    DEBT,
    DEFAULT_RULE,
    OPTION_TITLES,
    RESERVED,
    RULES,
    AccountIndex,
    calculation,
    category_key,
    counts_as_cash,
    free_share,
    is_coin,
    normalize_use,
    portion,
    pos_data,
    redemption,
    sign,
)
from .common import (
    ZERO,
    check,
    day,
    dec,
    money,
    num,
    sheet_label,
    stamp,
    string,
    today,
    uid,
)
from .pricing import latest, rates, value_at

DEPOSIT_SOURCES = {f"Blance Sheet!G{n}" for n in (27, 29, 34, 43, 45, 52, 57)}
LEGACY_PARTS = {"G46": ["G47", "G48", "G49"], "G103": ["G104", "G105"]}
INCOME = ("收入", "分红", "利息")
OUTCOME = ("支出", "费用")
INTERNAL = ("转账", "换汇", "买入", "卖出", "出资", "返本", "借入", "还款", "借出", "收回", "划拨")
CHANGE_DIRECTIONS = {
    **dict.fromkeys((*INCOME, "资产增值"), "增加"),
    **dict.fromkeys((*OUTCOME, "资产减值"), "减少"),
    **dict.fromkeys((*INTERNAL, "其他"), "内部调整"),
}


def option_list(book, kind):
    options = {name: {"name": name, "base": "" if kind == "custody" else name} for name in BUILTINS[kind]}
    for item in book.all(kind):
        if kind == "use" and (item["id"] == "球星卡专款" or item["base"] == "球星卡专款"):
            continue
        if item.get("removed"):
            options.pop(item["id"], None)
        else:
            options[item["id"]] = {"name": item["name"], "base": item["base"]}
    if kind == "use":
        allocation = books.names(book, owners=True).get("edu")
        if not allocation:
            return {key: opt for key, opt in options.items() if opt["base"] != "教育基金"}
        if (
            "教育基金" in options
            and not book.get("use", "教育基金")
            and allocation.casefold() not in {v["name"].casefold() for v in options.values()}
        ):
            options["教育基金"]["name"] = allocation
        # Some old vaults already have both a custom and a built-in use of the
        # same name. Disambiguate for display only. Never change their IDs or rules.
        if "教育基金" in options:
            label = options["教育基金"]["name"]
            taken = {opt["name"] for opt in options.values()}
            for key, opt in options.items():
                if key != "教育基金" and opt["name"] == label:
                    alias = f"{label}（自定义）"
                    n = 2
                    while alias in taken:
                        alias = f"{label}（自定义{n}）"
                        n += 1
                    opt.update(name=alias, ambiguous=label)
                    taken.add(alias)
    return options


def option_catalogs(book):
    return {kind: option_list(book, kind) for kind in BUILTINS}


def account_options(book, *, catalogs=None):
    if catalogs is None:
        catalogs = option_catalogs(book)
    units = currencies.catalog(book)
    rules = rule_names(book)
    if "edu" not in books.names(book, owners=True):
        rules["use"].pop("教育基金")
    return {
        "categories": CATEGORIES,
        "ruleDefaults": RULES,
        "categoryRules": DEFAULT_RULE,
        "ruleNames": rules,
        "uses": BUILTINS["use"],
        "custodies": CUSTODIES,
        "units": [key for key, r in units.items() if r["enabled"]],
        "currencies": units,
        **{kind + "Options": choices for kind, choices in catalogs.items()},
    }


def rule_names(book):
    names = {kind: labels.copy() for kind, labels in RULES.items()}
    for item in book.all("rule_name"):
        kind, base = item["kind"], item["base"]
        if base in names[kind]:
            names[kind][base] = item["name"]
    return names


def rename_rule(book, data):
    kind, base = data.get("kind"), data.get("base")
    check(kind in ("category", "use") and isinstance(base, str) and base in RULES[kind], "请选择计算规则")
    name = sheet_label(data.get("name"), "计算规则名称")
    names = rule_names(book)[kind]
    check(
        all(
            key == base
            or name.casefold() not in (key.casefold(), label.casefold(), RULES[kind][key].casefold())
            for key, label in names.items()
        ),
        "计算规则名称已存在",
    )
    key = kind + ":" + base
    if name == RULES[kind][base]:
        book.remove("rule_name", key)
    else:
        book.put("rule_name", dict(kind=kind, base=base, name=name), key=key)


def category_options(book):
    return option_list(book, "category")


def option_key(pos, kind):
    if kind == "custody":
        return pos.get("custody", "")
    if kind == "use":
        # Old debts have a hidden "自由" placeholder, not a cash allocation.
        if pos["category"] in DEBT and not pos.get("useKey") and pos["use"] == "自由":
            return ""
        return pos.get("useKey") or normalize_use(pos)["use"]
    return category_key(pos)


def manage_category(book, data):
    return manage_option(book, "category", data)


def manage_option(book, kind, data):
    """Rename a label or move its references, never changing the underlying financial rule."""
    check(kind in BUILTINS, "无效类型")
    title = OPTION_TITLES[kind]
    builtins = BUILTINS[kind]
    options = option_list(book, kind)
    key = data.get("key", "")
    check(not data.get("restore"), "已删除的选项不能恢复，请新建")
    check(isinstance(key, str) and (not key or key in options), f"请选择有效的{title}")
    if data.get("remove") is True:
        check(key, f"请选择要删除的{title}")
        affected = [p for p in book.all("position") if option_key(p, kind) == key]
        target = ""
        if affected:
            check(
                type(data.get("count")) is int and data["count"] == len(affected),
                f"仍有账户使用该{title}，请核对关联账户",
            )
            target = data.get("target", "")
            base = options[key]["base"]
            if target == "new":
                target = manage_option(book, kind, {"base": base, "name": data.get("targetName")})
            elif kind == "custody" and target == "clear":
                target = ""
            else:
                check(
                    isinstance(target, str)
                    and target != key
                    and target in options
                    and (
                        options[target]["base"] == base
                        or (
                            kind == "category"
                            and DEFAULT_RULE[base] != "其他资产"
                            and DEFAULT_RULE[base] == DEFAULT_RULE[options[target]["base"]]
                        )
                    ),
                    "请选择其他托管方式" if kind == "custody" else f"请选择相同计算规则的其他{title}",
                )
            if kind == "category":
                # Keep each account's rule override when regrouping equivalent subtypes.
                new_base = options[target]["base"] if target in options else base
                updates = {"category": new_base, "categoryKey": "" if target == new_base else target}
            elif kind == "custody":
                updates = {"custody": target}
            else:
                updates = {"useKey": "" if target == base else target}
            for pos in affected:
                book.put("position", {**pos, **updates, "changed": stamp()})
                book.put("metadata_history", {"before": pos, "at": stamp(), "position": pos["id"]})
        if kind == "category":
            specials.reassign(book, key, target)
        if key in builtins:
            book.put(kind, {"name": key, "base": options[key]["base"], "removed": True}, key=key)
        else:
            book.remove(kind, key)
        return target
    base = options[key]["base"] if key else data.get("base")
    if kind == "custody":
        base = ""
    else:
        check(base in (tuple(RULES["use"]) if kind == "use" else builtins), "请选择计算规则")
    if kind == "use" and base == "教育基金":
        check("edu" in books.names(book, owners=True), "划拨账本已删除，请选择其他资金限制规则")
    name = sheet_label(data.get("name"), title + "名称")
    if kind == "use" and name == "教育基金":
        check(
            not books.scope_info(book)["canAddEducation"],
            "「教育基金」为划拨保留名称，请换一个资金限制名称",
        )
    reserved = {
        x.casefold() for x in (*[b for b in builtins if b in options], *RESERVED[kind]) if x != key
    }
    check(
        name.casefold() not in reserved
        and all(k == key or item["name"].casefold() != name.casefold() for k, item in options.items()),
        title + "名称已存在",
    )
    key = key or uid()
    if kind == "category" and "specials" in data:
        check(base not in DEBT, "负债分类不参与专项资产归集")
        specials.set_category(book, key, data["specials"])
    book.put(kind, {"base": base, "name": name}, key=key)
    return key


def labeled(p, catalogs):
    # Copy labels into valuations so old frozen reports retain their own wording.
    row = normalize_use(p)
    for kind, options in catalogs.items():
        label = options.get(option_key(row, kind), {}).get("name")
        if label and label != row.get(kind):
            row = {**row, kind + "Label": label}
    return row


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


def add_position(book, fields, index, *, on, value, batch="", source="", note=""):
    """Insert one validated pos_data record and its initial balance in the caller's transaction."""
    index.check_unique(fields)
    pos = book.put(
        "position", {**fields, "start": day(on), "origin": batch, "source": source, "changed": stamp()}
    )
    observe(book, pos, on, value, batch=batch, source=source, note=note)
    index.add(pos)
    return pos


def position(book, data, *, batch="", source=""):
    current = book.require("position", data["id"]) if data.get("id") else None
    merged = {**(current or {}), **data}
    if "recovered" not in data and ("capitalBack" in data or "dividends" in data):
        merged.pop("recovered", None)
    key = data.get("categoryKey") or merged["category"]
    if key == "数字资产":
        key = "crypto"
    if current and "categoryKey" not in data and current["category"] == key:
        key = current.get("categoryKey") or key
    check(isinstance(key, str), "分类无效")
    if key in CATEGORIES:
        check(not book.get("category", key, {}).get("removed"), "该分类已删除，请重新选择")
        merged["category"] = key
    else:
        option = book.require("category", key)
        check(not option.get("removed"), "该分类已删除，请重新选择")
        merged["category"] = option["base"]
    if current and "calcRule" not in data and current["category"] != merged["category"]:
        # A category change only replaces an inherited default. Keep an individual override.
        if calculation(current) == DEFAULT_RULE[current["category"]] or sign(current) != sign(merged):
            merged.pop("calcRule", None)
    if current and calculation(current) != calculation(merged):
        for flag in ("renew", "certain"):
            if flag not in data:
                merged.pop(flag, None)
    if "redeemDays" in data:
        merged["redeemConfirmed"] = data.get("redeemConfirmed", True)
    elif current:
        merged["redeemConfirmed"] = redemption(current) is not None
    if current and "use" in data and "useKey" not in data and current["use"] != data["use"]:
        merged.pop("useKey", None)
    units = currencies.catalog(book)
    fields = pos_data(
        merged,
        units={k: r for k, r in units.items() if r["enabled"] or (current and current["unit"] == k)},
        owners=books.names(book, owners=True),
        purposes=option_list(book, "use"),
        custodies=option_list(book, "custody"),
    )
    if current and current.get("useKey") and not fields.get("useKey"):
        fields["useKey"] = ""
    if (current and current.get("categoryKey")) or key not in CATEGORIES:
        fields["categoryKey"] = key if key not in CATEGORIES else ""
    if not current:
        return add_position(
            book,
            fields,
            AccountIndex(book.all("position")),
            on=data["on"],
            value=data["value"],
            batch=batch,
            source=source,
            note=data.get("basis", ""),
        )
    check(not current.get("closed"), "账户已关闭")
    check(sign(fields) == sign(current), "不能变更资产负债方向")
    if fields["unit"] != current["unit"] or fields["book"] != current["book"]:
        check(data.get("confirmCorrection") is True, "请确认更正账户归属或计价单位")
        require_settled(book, current["id"])
    if fields["unit"] != current["unit"]:
        check(
            not book.for_position("return_entry", current["id"]),
            "已有投入与回收明细，不能更改计价单位",
        )
    AccountIndex(book.all("position"), exclude=current["id"]).check_unique(fields)
    pos = book.put("position", {**current, **fields, "changed": stamp()})
    book.put("metadata_history", {"before": current, "at": stamp(), "position": current["id"]})
    if data.get("value") not in (None, ""):
        observe(
            book, pos, data["on"], data["value"], batch=batch, source=source, note=data.get("basis", "")
        )
    return pos


def require_settled(book, key):
    """Pending transfers depend on both the source and destination accounts."""
    check(
        not any(
            e.get("pending") and key in (e["src"], e["dst"])
            for e in active_events(book.all("event"), today())
        ),
        "请先确认在途款",
    )


def close_position(book, key):
    p = book.require("position", key)
    check(not p.get("closed"), "账户已关闭")
    check(balance(book, key, today()) == 0, "请先清零或转移剩余余额")
    require_settled(book, key)
    observe(book, p, today(), 0, mode="关闭")
    book.put("position", {**p, "closed": today()})


def remove_closed(book, data):
    """Remove the account from current catalogs without changing historical valuations."""
    key = string(data.get("id"), "账户编号")
    p = book.require("position", key)
    check(p.get("closed"), "只能删除已关闭的账户")
    check(data.get("confirm") is True, "请确认删除已关闭的账户")
    require_settled(book, key)
    # Keep the original identity for pre-closure balances, old transfers and evidence only.
    book.put("position_history", p)
    book.remove("position", key)


def active_events(events, on):
    """Only postings saved by previous releases affect balances and frozen comparisons."""
    return [e for e in events if not e.get("void") and e["on"] <= on]


class ValuationInputs:
    """Reuse source records for several dates within one locked read or recalculation.

    Each date still selects its own observations and valid quotes. The inputs
    must not outlive the operation or span any changes to the source records.
    """

    def __init__(self, book):
        self._book = book
        self.observations = book.all("observation")
        self.positions = book.all("position")
        self.events = book.all("event")
        self.options = option_catalogs(book)

    @cached_property
    def by_position(self):
        """Stable ordering keeps the last correction on a given day effective."""
        groups = defaultdict(list)
        for row in self.observations:
            groups[row["position"]].append(row)
        for group in groups.values():
            group.sort(key=itemgetter("on"))
        return groups

    def observations_on(self, on):
        selected = {}
        date_key = itemgetter("on")
        for position, group in self.by_position.items():
            i = bisect_right(group, on, key=date_key)
            if i:
                selected[position] = group[i - 1]
        return selected

    @cached_property
    def history(self):
        return self._book.all("position_history")

    @cached_property
    def quotes(self):
        return self._book.all("quote")

    @cached_property
    def scopes(self):
        return books.scope_info(self._book)


def balances(book, on, *, inputs=None, labels=True):
    inputs = inputs or ValuationInputs(book)
    obs = inputs.observations_on(on)
    events = active_events(inputs.events, on)
    accounts = inputs.positions
    if on < today():
        accounts = chain(accounts, inputs.history)
    positions = {
        p["id"]: p for p in accounts if p["start"] <= on and (not p.get("closed") or p["closed"] > on)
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
            p = book.get("position", e["src"]) or book.require("position_history", e["src"])
            temp = {
                **p,
                "id": "transit-" + e["id"],
                "name": p["name"] + " · 在途",
                "category": "其他资产",
                "calcRule": "其他资产",
                "due": "",
                "use": "在途",
                "useKey": "",
                "categoryKey": "",
                "transit": True,
            }
            rows.append((temp, {"on": e["on"], "value": e["amount"], "id": e["id"]}, D(e["amount"])))
    if labels:
        rows = [(labeled(p, inputs.options), o, v) for p, o, v in rows]
    return rows, events


def editable_balances(book, on, *, rows=None):
    """Both the monthly worksheet and Excel edit whole, open accounts only."""
    if rows is None:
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


def balance_history(book, pid, *, inputs=None):
    # Match balances(): the last inserted record wins when dates are equal.
    if inputs is not None:
        return inputs.by_position.get(pid, [])[::-1]
    rows = book.for_position("observation", pid)
    return sorted(rows, key=itemgetter("on"))[::-1]


def revise_balance(book, data, *, remove):
    """Correct one physical balance without reordering same-day checks or legacy postings."""
    pid = string(data.get("id"), "账户编号")
    pos = book.require("position", pid)
    key = string(data.get("observation"), "记录编号")
    old = book.require("observation", key)
    check(old["position"] == pid, "该记录不属于此账户")
    check(old["mode"] != "关闭", "系统关闭记录不可更改")
    others = [
        o["on"] for o in book.for_position("observation", pid) if o["id"] != key and o["mode"] != "关闭"
    ]
    on = old["on"]
    if remove:
        check(data.get("confirm") is True, "请确认删除核对记录")
        check(others, "账户至少需保留一条核对记录，请改为修改余额")
        book.remove("observation", key)
    else:
        on = day(data["on"])
        value = dec(num(data["value"], label="余额或数量"))
        note = string(data.get("note", old.get("note", "")), "备注", 500, True)
        if on != old["on"]:
            check(on not in others, "该日已有记录，请直接修改当天的记录")
        if pos.get("closed"):
            check(on <= pos["closed"], "核对日期不能晚于关闭日")
            check(on != pos["closed"] or value == "0", "关闭日余额须为零")
        book.put("observation", {**old, "on": on, "value": value, "note": note, "edited": stamp()})
        if on == old["on"] and value == old["value"]:
            # Editing a note does not affect valuation or account dates.
            book.put("position", {**pos, "historyRev": book.rev + 1})
            return set()
    first = min(others) if remove else min([*others, on])
    if first > pos["start"]:
        check(
            not any(
                pid in (e["src"], e["dst"]) and e["on"] < first
                for e in active_events(book.all("event"), today())
            ),
            "旧版流水前需保留一条核对记录",
        )
    # Keep a revision even after a deletion. Undoing an older import must not
    # discard an edited account or remove its only remaining balance.
    book.put("position", {**pos, "start": first, "historyRev": book.rev + 1})
    validate_balances(book, [old["on"], on, first, today()])
    # A check moved earlier already covers its former date unless another
    # check starts in between. Avoid valuing that whole range twice.
    if on < old["on"] and not any(on < d <= old["on"] for d in others):
        return {on}
    return {old["on"], on}


def change_fields(book, data):
    typ = data["type"]
    check(typ in CHANGE_DIRECTIONS, "不支持此变动")
    owner = data.get("book", "main")
    check(owner in books.names(book, owners=True), "请选择变动所属账本")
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
    return book.put("change", {**change_fields(book, data), "recorded": stamp()})


def update_event(book, data):
    entry = book.require("change", data["id"])
    check(not entry.get("void"), "此变动已作废")
    if data.get("action") == "edit":
        entry.update(change_fields(book, data), edited=stamp())
    else:
        check(data.get("action") == "void", "操作无效")
        entry.update(void=stamp(), reason=string(data.get("reason"), "作废原因", 300))
    return book.put("change", entry)


def validate_balances(book, dates, *, inputs=None):
    boundaries = set(dates)
    if not boundaries:
        return
    first = min(boundaries)
    inputs = inputs or ValuationInputs(book)
    boundaries.update(e["on"] for e in inputs.events if e["on"] >= first and not e.get("void"))
    for d in sorted(boundaries):
        for p, _, value in balances(book, d, inputs=inputs)[0]:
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


def valuation(book, on, scope="main", *, prices=None, inputs=None):
    return valuations(book, on, (scope,), prices=prices, inputs=inputs)[scope]


def valuations(book, on, scopes=None, *, prices=None, inputs=None, summary=False):
    """Value several scopes from one dated balance calculation and one set of quotes."""
    day(on)
    inputs = inputs or ValuationInputs(book)
    catalog = inputs.scopes
    if scopes is None:
        scopes = catalog["scopes"]
    if prices is None:
        prices = latest(book, on, quotes=inputs.quotes)
    rows, _ = balances(book, on, inputs=inputs, labels=not summary)
    return {scope: scope_value(rows, on, scope, prices, catalog, summary=summary) for scope in scopes}


def scope_value(rows, on, scope, prices, catalog, *, summary=False):
    """Filter for display without changing the physical rows used by the checklist."""
    check(scope in catalog["scopes"], "无效范围")
    members = catalog["members"]
    if scope == "family":
        rows = (r for r in rows if r[0]["book"] in members)
    result = _value(rows, on, scope, prices, summary=summary)
    if not summary:
        result.update(bookNames=catalog["scopes"], members=members)
    return result


def all_accounts(book, on, *, prices=None, inputs=None):
    """Accounts are reconciled and classified even if excluded from the consolidated view."""
    inputs = inputs or ValuationInputs(book)
    rows, _ = balances(book, day(on), inputs=inputs)
    if prices is None:
        prices = latest(book, on, quotes=inputs.quotes)
    return _value(rows, on, "family", prices)


def _value(rows, on, scope, prices, *, summary=False):
    assets = liabilities = cash = all_cash = ZERO
    count = checked = 0
    lines = []
    missing = set()
    stale = set()
    for p, o, qty in rows:
        share = portion(p, scope)
        if not share:
            continue
        unit = p["unit"]
        quantity = qty * share
        price, fx, requires = rates(unit, prices, coin=is_coin(p))
        gaps = [s for s in requires if s not in prices] if quantity else []
        old = [s for s in requires if s in prices and prices[s]["stale"]] if quantity else []
        missing.update(gaps)
        stale.update(old)
        raw = value_at(quantity, price, fx)
        count += 1
        checked += o["on"] == on
        direction = sign(p)
        if raw is not None:
            if direction < 0:
                liabilities += raw
            else:
                assets += raw
        # Daily estimates need only net, completeness and counts. Avoid creating
        # account details or formatting decimal strings for every historical day.
        if summary:
            continue
        free = ZERO
        if raw is not None and direction > 0 and counts_as_cash(p):
            all_cash += raw
            free = raw * free_share(p, scope)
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
                "sign": direction,
                "cny": None if raw is None else dec(raw),
                "free": dec(free),
            }
        )
    totals = {
        "net": money(assets - liabilities),
        "count": count,
        "checked": checked,
        "missing": sorted(missing),
        "stale": sorted(stale),
        "prices": prices,
    }
    if summary:
        return totals
    return {
        **totals,
        "on": on,
        "scope": scope,
        "lines": lines,
        "assets": money(assets),
        "debts": money(liabilities),
        "cash": money(cash),
        "allCash": money(all_cash),
        "pendingOwners": [],
    }
