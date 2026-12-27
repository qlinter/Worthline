"""Reconciliation, immutable month-end versions, comparisons and liquidity."""

from datetime import date, timedelta
from decimal import Decimal as D
from itertools import groupby

from . import books, crypto_ledger, currencies, insights, specials, targets
from .accounts import DEBT, calculation, category_key, free_share
from .common import ONE, ZERO, check, day, dec, is_month_end, money, num, stamp, string, today
from .ledger import (
    INCOME,
    OUTCOME,
    ValuationInputs,
    active_events,
    all_accounts,
    observe,
    validate_balances,
    valuation,
    valuations,
)
from .pricing import latest, prices_by_day


def special_assets(book, on, *, scope=None):
    """Classify full physical holdings by category IDs, independently of ownership."""
    inputs = ValuationInputs(book)
    view = all_accounts(book, on, inputs=inputs)
    lines = [r for r in view["lines"] if not r.get("transit") and not r.get("closed")]
    entries = {}
    for row in book.all("return_entry"):
        if row["on"] <= on:
            entries.setdefault(row["position"], []).append(row)
    sections = []
    options = inputs.options["category"]
    catalog = specials.catalog(book)
    crypto_ledger.populate_sections(
        book, catalog.values(), scope, lines, on, inputs.quotes, view["prices"]
    )
    for section in catalog.values():
        section["categories"] = [k for k in section["categories"] if k in options]
        sections.append(section)
        matches = [p for p in lines if category_key(p) in section["categories"]]
        total = None
        if section["categories"] and all(p["cny"] is not None for p in matches):
            total = money(sum((D(p["cny"]) * p["sign"] for p in matches), ZERO))
        section["total"] = total
        section["lines"] = matches
        if section["kind"] == "goal":
            section["plan"] = targets.progress(book, total, section["id"])
        elif section["kind"] == "returns":
            section["lines"] = [targets.store(p, entries.get(p["id"], []), on) for p in matches]
    return {"sections": sections, "fields": specials.FIELDS}


def major_changes(book, scope, start="", end="", *, owners=None):
    """Summarize only the selected journal entries, independently of valuations and statements."""
    if owners is None:
        owners = books.scope_owners(book, scope)
    start = day(start) if start else ""
    end = day(end) if end else today()
    check(start <= end, "开始日期不能晚于结束日期")
    rows = [row for row in book.all("change") if row["book"] in owners and start <= row["on"] <= end]
    rows.reverse()
    rows.sort(key=lambda row: row["on"], reverse=True)
    totals = {"增加": ZERO, "减少": ZERO, "内部调整": ZERO}
    groups = {}
    for row in rows:
        if row.get("void"):
            continue
        direction = row["direction"]
        amount = D(row["amount"])
        totals[direction] += amount
        key = (row["type"], direction)
        group = groups.setdefault(
            key, {"type": row["type"], "direction": direction, "count": 0, "amount": ZERO}
        )
        group["count"] += 1
        group["amount"] += amount
    breakdown = sorted(groups.values(), key=lambda group: group["amount"], reverse=True)
    return {
        "rows": rows,
        "increase": money(totals["增加"]),
        "decrease": money(totals["减少"]),
        "internal": money(totals["内部调整"]),
        "net": money(totals["增加"] - totals["减少"]),
        "groups": [{**group, "amount": money(group["amount"])} for group in breakdown],
    }


def period_key(scope, on, kind):
    check(kind in ("month", "point"), "选择月报或时点")
    if kind == "month":
        check(is_month_end(on), "月报请使用该月最后一天")
        return month_key(scope, on)
    return scope + ":point:" + on


def month_key(scope, on):
    # Older versions also saved mid-month snapshots under this key.
    return scope + ":month:" + on[:7]


def get_draft(book, scope, on, kind):
    draft = book.get("draft", period_key(scope, on, kind))
    if draft is None:
        # Before month-end and point drafts were separated, both used the same date key.
        draft = book.get("draft", scope + ":" + on)
    return draft if draft and draft["kind"] == kind else None


def _remove_draft(book, scope, on, kind):
    draft = get_draft(book, scope, on, kind)
    if draft:
        book.remove("draft", draft["id"])


def drafts(book, data):
    scope = data["scope"]
    on = day(data["on"])
    kind = data.get("kind", "point")
    check(scope in books.names(book), "账本无效")
    key = period_key(scope, on, kind)
    rows = data["items"]
    check(isinstance(rows, dict) and len(rows) <= 2000, "盘点数据无效")
    state = "暂结" if data.get("tentative") else "草稿"
    note = string(data.get("note", ""), "备注", 800, True)
    check(state != "暂结" or note, "暂结请说明待核事项")
    _remove_draft(book, scope, on, kind)
    return book.put(
        "draft",
        dict(
            on=on,
            scope=scope,
            items=rows,
            state=state,
            note=note,
            at=stamp(),
            baseRev=book.rev,
            kind=kind,
        ),
        key=key,
    )


def preview(book, data, *, prices):
    """Calculate and validate the actual proposed version without advancing the ledger."""
    check(data.get("rev") == book.rev, "账本有新改动，请重新取值", 409)
    with book.preview():
        snapshot = freeze(book, data, prices=prices)
        issues = insights.checks(snapshot, insights.compare_month(book, snapshot))
        return {"checks": issues} | {
            key: snapshot[key]
            for key in ("assets", "debts", "cash", "net", "diff", "version", "count", "stale")
        }


def balance_diff(row, actual, mode):
    """Record the change in original units before applying any scope allocation."""
    return dict(position=row["id"], expected=row["base"], delta=dec(actual - D(row["base"])), mode=mode)


def freeze(book, data, *, prices=None):
    """Requires an enclosing vault transaction. No client-supplied quote or total is used."""
    on = day(data["on"])
    scope = data["scope"]
    kind = data.get("kind", "point")
    check(scope in books.names(book), "账本无效")
    key = period_key(scope, on, kind)
    reports = [s for s in book.snapshot_headers() if s["period"] == key]
    check(
        data.get("baseId", "") == (reports[-1]["id"] if reports else ""),
        "已有新版本，请重新打开盘点核对",
        409,
    )
    note = string(data.get("note", ""), "本期说明", 800, True)
    reason = string(data.get("reason", ""), "修订原因", 400, not reports)
    prices = prices if prices is not None else latest(book, on)
    before = valuation(book, on, scope, prices=prices)
    rows = data["items"]
    check(isinstance(rows, dict), "缺少核对记录")
    check(before["lines"], "本期没有可核对的账户")
    check(
        {line["id"] for line in before["lines"] if not line.get("transit")} == set(rows),
        "账户范围变化，请重新核对",
    )
    if any(line.get("transit") for line in before["lines"]):
        check(data.get("transitOk") is True, "请核实在途转账")
    diff = []
    for line in before["lines"]:
        if line.get("transit"):
            continue
        item = rows[line["id"]]
        mode = item.get("mode")
        check(mode in ("keep", "actual", "zero"), "尚有未核对的账户")
        val = line["base"] if mode == "keep" else ("0" if mode == "zero" else item.get("value"))
        n = num(val, label=line["name"])
        diff.append(balance_diff(line, n, mode))
        if mode != "keep" or line["checked"] != on:
            observe(
                book,
                line,
                on,
                n,
                note=item.get("note") or line["basis"],
                source=line["source"],
                mode=mode,
            )
    validate_balances(book, [on, today()])
    result = valuation(book, on, scope, prices=prices)

    if result["stale"]:
        check(data.get("staleOk") is True and note, "含延迟报价，请明确接受并填写依据")
    if any(D(x["delta"]) for x in diff):
        check(note, "实数与参考值不同，请填写本期说明。原因未明也可单独说明")
    snap = record_snapshot(book, result, key, kind, reports, diff, note, reason)
    _remove_draft(book, scope, on, kind)
    return snap


def record_snapshot(book, result, key, kind, reports, diff, note, reason):
    """Persist one immutable scope from a server-valued set of holdings."""
    on = result["on"]
    check(not result["missing"], "尚缺有效报价：" + "、".join(result["missing"]))
    referenced = {line["id"] for line in result["lines"]}
    used = {line["unit"] for line in result["lines"]} | set(result["prices"])
    return book.put(
        "snapshot",
        {
            **result,
            "currencies": {
                k: r for k, r in currencies.catalog(book).items() if k in used and not r["builtin"]
            },
            "period": key,
            "kind": kind,
            "version": len(reports) + 1,
            "reason": reason,
            "note": note,
            "previous": reports[-1]["id"] if reports else "",
            "created": stamp(),
            "rev": book.rev + 1,
            "diff": diff,
            "events": active_events(book.all("event"), on),
            "evidence": [
                f for f in book.all("evidence") if f["position"] in referenced and f["on"] <= on
            ],
            "sections": [
                {k: s[k] for k in ("id", "name", "categories")}
                for s in specials.catalog(book).values()
                if s["kind"] in ("goal", "summary", "returns") and s["categories"]
            ],
            "rule": "0.1",
            "issues": list(result["stale"]),
        },
    )


def catalog(book):
    snaps = book.snapshot_headers()
    live = {s["period"]: s["id"] for s in snaps}
    # Only strictly earlier dates in the same scope can trigger a review.
    # A new version on the same day must not flag its predecessors.
    prior = {}
    snaps.sort(key=lambda s: s["on"])
    for _, group in groupby(snaps, key=lambda s: s["on"]):
        same_day = list(group)
        for s in same_day:
            s["current"] = live[s["period"]] == s["id"]
            s["review"] = prior.get(s["scope"], 0) > s["rev"]
        for s in same_day:
            scope = s["scope"]
            prior[scope] = max(prior.get(scope, 0), s.pop("rev"))
            del s["evidenceIds"]
    return sorted(snaps, key=lambda x: (x["on"], x["version"]), reverse=True)


def contribution(line):
    return D(line["cny"]) * line["sign"] if line else ZERO


def compare(a, b, *, format_value=money, details=False):
    check(a["scope"] == b["scope"] and a["on"] <= b["on"], "请选择同一范围，并按时间先后排列")
    check(not a["missing"] and not b["missing"], "缺少报价，暂不能完整对比")
    old = {p["id"]: p for p in a["lines"]}
    new = {p["id"]: p for p in b["lines"]}
    accounts = []
    fields = {k: ZERO for k in ("flow", "earnings", "market", "fx", "manual", "scope", "unexplained")}
    start_events = {e["id"] for e in a.get("events", [])}
    related = set()
    evidence = []
    if a["on"] != b["on"] or not b.get("version"):
        for e in b.get("events", []):
            if e["id"] in start_events or not a["on"] <= e["on"] <= b["on"]:
                continue
            if e["on"] == a["on"] and (e.get("included") or e.get("seq", 0) <= a.get("rev", 0)):
                continue
            fr = new.get(e["src"], old.get(e["src"]))
            to = new.get(e["dst"], old.get(e["dst"]))
            if not (fr or to):
                continue
            related.update((e["src"], e["dst"]))
            f = D(fr["portion"]) if fr else ZERO
            t = D(to["portion"]) if to else ZERO
            amt = D(e["cny"]) if e.get("cny") is not None else None
            if amt is not None:
                if e["type"] in ("利息", "分红"):
                    fields["earnings"] += amt * t
                elif e["type"] in INCOME + OUTCOME:
                    fields["flow"] += amt * (t - f)
                elif t != f:
                    fields["scope"] += amt * (t - f)
            if e.get("feeCny"):
                fields["flow"] -= D(e["feeCny"]) * f
            evidence.append(e)
    for k in dict.fromkeys([*old, *new]):
        x, y = old.get(k), new.get(k)
        delta = contribution(y) - contribution(x)
        accounts.append(
            {
                "id": k,
                "name": (y or x)["name"],
                "delta": format_value(delta),
                "from": format_value(contribution(x)),
                "to": format_value(contribution(y)),
            }
        )
        if details:
            accounts[-1].update(fx="0", market="0")
        if not x or not y:
            if k not in related and not (x or y).get("transit"):
                fields["scope"] += delta
            continue
        if x["portion"] != y["portion"] or x.get("unit") != y.get("unit"):
            fields["scope"] += delta
            continue
        if not all([x["fx"], y["fx"], x["price"], y["price"]]):
            continue
        # Use only evidenced quantities, never infer a return from a broker account total.
        q = D(x["value"]) * x["sign"]
        p0, p1 = D(x["price"]), D(y["price"])
        r0, r1 = D(x["fx"]), D(y["fx"])
        market = q * (p1 - p0) * r0
        fx = q * p1 * (r1 - r0)
        fields["market"] += market
        fields["fx"] += fx
        if details:
            accounts[-1].update(fx=dec(fx), market=dec(market))
        if y["category"] in ("门店权益", "球星卡") and y.get("basis") and k not in related:
            fields["manual"] += (D(y["value"]) - D(x["value"])) * p1 * r1 * y["sign"]
    total = D(b["net"]) - D(a["net"])
    fields["unexplained"] = total - sum(fields.values(), ZERO)
    parts = {k: format_value(v) for k, v in fields.items()}
    rounding = total - sum((D(s) for s in parts.values()), ZERO)
    return dict(
        total=format_value(total),
        parts=parts,
        rounding=format_value(rounding),
        accounts=sorted(accounts, key=lambda x: abs(D(x["delta"])), reverse=True),
        events=evidence,
    )


def plan_payment(book, data):
    """Adjust a forecast item in place. No action posts a balance or transaction."""
    owners = books.names(book, owners=True)
    key = data.get("id")
    action = data.get("action", "status" if key else "add")
    existing = {}
    if key:
        existing = book.require("plan", string(key, "计划编号"))
        check(existing.get("book", "main") in owners, "所属账本已删除，无法操作这笔计划")
        if action == "cancel":
            check(data.get("confirm") is True, "请确认取消计划")
            check(books.pending_plan(existing), "仅可取消未完成的计划")
            return book.put("plan", {**existing, "cancelled": True})
        if action == "restore":
            check(existing.get("cancelled"), "该计划未取消")
            return book.put("plan", {**existing, "cancelled": False})
        if action == "status":
            check(not existing.get("cancelled"), "请先恢复已取消的计划")
            check(type(data.get("done")) is bool, "请确认计划状态")
            return book.put("plan", {**existing, "done": data["done"]})
        check(action == "edit", "请选择有效的计划操作")
    else:
        check(action == "add" and "done" not in data, "请选择收支计划")
    fields = {**existing, **data}
    owner = fields.get("book", "main")
    check(isinstance(owner, str) and owner in owners, "请选择收支计划所属账本")
    check(fields.get("unit", "CNY") == "CNY", "计划金额请用人民币填写")
    amount = num(fields.get("amount"), positive=True, label="计划金额")
    check(amount == D(money(amount)), "计划金额请精确到分，最多保留两位小数")
    income = fields.get("income", False)
    check(type(income) is bool, "请选择计划收支方向")
    return book.put(
        "plan",
        existing
        | dict(
            book=owner,
            name=string(fields.get("name")),
            due=day(fields.get("due"), future=True),
            amount=dec(amount),
            income=income,
            done=existing.get("done", False),
        ),
    )


def cash_outlook(view, plans, *, windows=insights.CASH_WINDOWS):
    """Select one book's plans and sort its cash events once for both horizons."""
    check(all(days in insights.CASH_WINDOWS for days in windows), "仅支持 30 天或 90 天")
    owners = view.get("members", ["main"]) if view["scope"] == "family" else [view["scope"]]
    selected = [p for p in plans if p.get("book", "main") in owners]
    on = date.fromisoformat(view["on"])
    limits = {days: (on + timedelta(days=days)).isoformat() for days in windows}
    schedule, unknown = cash_schedule(view, selected, max(limits.values()))
    return {
        "plans": selected,
        "liquidity": [
            cash_window(
                view,
                days,
                [r for r in schedule if r["due"] <= end],
                [r for r in unknown if not r["due"] or r["due"] <= end],
            )
            for days, end in limits.items()
        ],
    }


def liquidity(view, plans, days=30):
    return cash_outlook(view, plans, windows=(days,))["liquidity"][0]


def cash_schedule(view, plans, end):
    on = view["on"]
    schedule = []
    unknown = []
    for p in view["lines"]:
        cat = calculation(p)
        if cat not in (*DEBT, "应收", "定存") or not D(p["value"]):
            continue
        factor = ONE if cat in DEBT else free_share(p, view["scope"])
        if not factor or (cat == "定存" and p.get("renew")) or (p["due"] and p["due"] > end):
            continue
        # Overdue receipts may already be reflected in a verified bank balance.
        # Keep outstanding liabilities in the forecast, but never assume an inflow.
        reasons = []
        if p["cny"] is None:
            reasons.append("缺少报价")
        if not p["due"]:
            reasons.append("未填到期日")
        if cat == "应收" and not p.get("certain"):
            reasons.append("未确认收回")
        if cat not in DEBT and p["due"] and p["due"] < on:
            reasons.append("已逾期，到账待核")
        if reasons:
            unknown.append(
                dict(position=p["id"], book=p["book"], name=p["name"], due=p["due"], reasons=reasons)
            )
            continue
        schedule.append(
            dict(
                name=p["name"],
                due=p["due"],
                book=p["book"],
                position=p["id"],
                cny=money(D(p["cny"]) * factor * p["sign"]),
                unit=p["unit"],
                value=dec(D(p["value"]) * factor),
            )
        )
    for p in plans:
        if books.pending_plan(p) and p["due"] <= end:
            if p["income"] and p["due"] < on:
                unknown.append(
                    dict(
                        planId=p.get("id"),
                        book=p.get("book", "main"),
                        name=p["name"],
                        due=p["due"],
                        reasons=["收入逾期，到账待核"],
                    )
                )
                continue
            schedule.append(
                dict(
                    name=p["name"],
                    due=p["due"],
                    unit="CNY",
                    book=p.get("book", "main"),
                    planId=p.get("id"),
                    value=p["amount"],
                    cny=money(D(p["amount"]) * (1 if p["income"] else -1)),
                )
            )
    schedule.sort(key=lambda r: r["due"])
    return schedule, unknown


def cash_window(view, days, schedule, unknown):
    on = view["on"]
    cash = D(view["cash"])
    low = cash
    first = None
    timeline = []
    # Due dates are sorted, so overdue items and today's items form one group.
    for d, payments in groupby(schedule, key=lambda r: max(r["due"], on)):
        cash += sum((D(r["cny"]) for r in payments), ZERO)
        timeline.append({"on": d, "cash": money(cash)})
        low = min(low, cash)
        if cash < 0 and not first:
            first = d
    return dict(
        days=days,
        initial=view["cash"],
        end=money(cash),
        low=money(low),
        first=first,
        gap=money(max(-low, ZERO)),
        schedule=schedule,
        unknown=[r["name"] for r in unknown],
        pending=unknown,
        timeline=timeline,
    )


def refresh_estimates(book, since, *, position=None, until=None):
    """Revalue affected, previously estimated days locally. Never rewrite a confirmed statement."""
    if since >= today():
        return
    dates = {
        entry["on"]
        for kind in ("estimate", "estimate_gap")
        for entry in book.all(kind)
        if entry["on"] >= since and (not until or entry["on"] <= until)
    }
    if not dates:
        return
    inputs = ValuationInputs(book)
    if position:
        following = min(
            (o["on"] for o in inputs.observations if o["position"] == position and o["on"] > since),
            default=today(),
        )
        dates = {on for on in dates if on < following}
    if dates:
        for on, prices in prices_by_day(book, dates, inputs.quotes):
            record_estimate(book, on, inputs=inputs, prices=prices)


def record_estimate(book, on, *, inputs=None, prices=None):
    if on >= today():
        return
    saved = removed = False
    values = valuations(book, on, inputs=inputs, prices=prices, summary=True)
    for scope, v in values.items():
        key = scope + ":" + on
        if v["count"] and not v["missing"] and not v["stale"]:
            book.put(
                "estimate",
                {
                    "on": on,
                    "scope": scope,
                    "net": v["net"],
                    "checked": v["checked"],
                    "count": v["count"],
                    "calculated": stamp(),
                    "backfilled": any(q.get("historical") for q in v["prices"].values()),
                },
                key=key,
            )
            saved = True
        elif book.get("estimate", key):
            book.remove("estimate", key)
            removed = True
    # Keep only a date, never a stale value. Another valid scope already
    # makes this day discoverable by refresh_estimates.
    if saved:
        if book.get("estimate_gap", on):
            book.remove("estimate_gap", on)
    elif removed:
        book.put("estimate_gap", {"on": on}, key=on)
