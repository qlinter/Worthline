"""Read-only AI input. Select numeric aggregates and fixed labels, never serialize ledger rows."""

from collections import Counter, defaultdict
from decimal import Decimal as D

from . import insights, ledger, reports, risk, scenarios
from .accounts import CATEGORIES, RULES, UNITS, calculation, counts_as_cash, education_share
from .common import ONE, REGIONS, ZERO, check, day, dec, money, previous_month_end, region_name, today

MONTH_LIMIT = 6
HISTORY_OPTIONS = (0, MONTH_LIMIT, 12)
METRICS = {"assets": "总资产", "debts": "总负债", "net": "净资产", "cash": "自由现金"}


def _totals(view):
    # A single holding worth 0.007 must account for 100%, not 0.007 / 0.01.
    # Old reports without complete line details retain their confirmed monetary figures.
    lines = view.get("lines")
    if lines is None or any(p.get("cny") is None or "free" not in p for p in lines):
        return {key: D(view[key]) for key in METRICS}
    assets = debts = cash = ZERO
    for p in lines:
        if p["sign"] < 0:
            debts += D(p["cny"])
        else:
            assets += D(p["cny"])
            cash += D(p["free"])
    return dict(assets=assets, debts=debts, net=assets - debts, cash=cash)


def _metrics(totals, amount):
    return {label: amount(totals[key]) for key, label in METRICS.items()}


def _ratios(totals):
    assets, debts, cash = totals["assets"], totals["debts"], totals["cash"]
    return {
        "负债占资产": risk.percent(debts, assets),
        "自由现金占资产": risk.percent(cash, assets),
        "自由现金覆盖负债": risk.percent(cash, debts),
    }


def _portfolio(book, view, inputs, totals, amount, include_amounts):
    groups = defaultdict(lambda: defaultdict(D))
    institutions = defaultdict(D)
    holdings = []
    all_cash = unassigned = stale = ZERO
    layers = defaultdict(D)
    for p in view["lines"]:
        value = D(p["cny"])
        if p["sign"] > 0:
            layers[insights.layer(p)] += value
        if not value:
            continue
        # Built-in values only. Custom labels, location details and institution names
        # are never used as outgoing keys, even if an old book has unexpected values.
        category = p["category"] if p["category"] in CATEGORIES else "其他"
        unit = p["unit"] if p["unit"] in UNITS else "其他"
        if p["sign"] < 0:
            groups["按类别分组的负债"][category] += value
            groups["按币种分组的负债"][unit] += value
            continue
        holdings.append(value)
        groups["按类别分组的资产"][category] += value
        groups["按币种分组的资产"][unit] += value
        rule = RULES["category"].get(calculation(p), "其他")
        groups["按计算规则分组的资产"][rule] += value
        region = region_name(p.get("region"))
        groups["按地区分组的资产"][region if region in REGIONS else "Others"] += value
        if counts_as_cash(p):
            all_cash += value
        if p["stale"]:
            stale += value
        inst = insights.institution(p)
        if inst == "未填机构":
            unassigned += value
        else:
            institutions[inst] += value
        allocated = education_share(p, view["scope"])
        if allocated:
            groups["按资金限制分组的资产"]["教育基金归属"] += value * allocated
        if allocated < ONE:
            use = RULES["use"].get(p["use"], "在途或其他")
            groups["按资金限制分组的资产"][use] += value * (ONE - allocated)

    groups["按流动性分组的资产"] = layers
    assets = totals["assets"]
    proportions = {
        **_ratios(totals),
        "最大单一账户占资产": risk.percent(max(holdings, default=ZERO), assets),
        "前三大账户合计占资产": risk.percent(sum(sorted(holdings, reverse=True)[:3], ZERO), assets),
        "最大已知机构占资产": risk.percent(max(institutions.values()), assets) if institutions else None,
        "未填机构占资产": risk.percent(unassigned, assets),
        "延迟报价涉及资产占比": risk.percent(stale, assets),
        "含专项现金占资产": risk.percent(all_cash, assets),
    }
    changes = insights.compare_month(book, view, inputs=inputs)
    checks = insights.checks(view, changes)
    result = {
        "资产账户数（非零）": len(holdings),
        "负债账户数（非零）": sum(p["sign"] < 0 and bool(D(p["cny"])) for p in view["lines"]),
        "本月未核对账户数": sum(
            p["checked"][:7] != view["on"][:7] for p in view["lines"] if not p.get("transit")
        ),
        "核对提醒数": dict(Counter(row["kind"] for row in checks)),
        "含专项现金": amount(all_cash),
        "关键比例（%）": proportions,
    }
    for label, values in groups.items():
        result[label] = {k: amount(v) for k, v in sorted(values.items())}
        if include_amounts:
            base = totals["debts"] if label.endswith("负债") else assets
            result[label + "组内占比（%）"] = {
                k: risk.percent(v, base) for k, v in sorted(values.items())
            }
    return result


def _cash(book, view, totals, amount):
    if view["scope"] == "edu":
        return {"现金安排": "划拨账本不计入自由现金，不做个人现金缺口预测。"}
    available = insights.availability_totals(view)
    # The cash calendar and outgoing summary must agree even at a half-cent boundary.
    flows = reports.cash_outlook(view, book.all("plan"))["liquidity"]
    result = {}
    for flow in flows:
        days = flow["days"]
        income = expense = repayment = overdue = ZERO
        for event in flow["schedule"]:
            value = D(event["cny"])
            if value >= 0:
                income += value
            else:
                expense -= value
                if "position" in event:
                    repayment -= value
                if event["due"] < view["on"]:
                    overdue -= value
        low_on = (
            view["on"]
            if flow["low"] == flow["initial"]
            else next(entry["on"] for entry in flow["timeline"] if entry["cash"] == flow["low"])
        )
        result[f"未来{days}天"] = {
            "可用资金（未扣支出）": amount(available[days]),
            "可用资金占总资产（%）": risk.percent(available[days], totals["assets"]),
            "预计流入": amount(income),
            "预计流出": amount(expense),
            "预计净流入": amount(income - expense),
            "期初自由现金覆盖流出（%）": risk.percent(D(flow["initial"]), expense),
            "预计期末现金": amount(flow["end"]),
            "预计最低现金": amount(flow["low"]),
            "首次到达低点日期": day(low_on, future=True),
            "预计缺口": amount(flow["gap"]),
            "首次缺口日期": day(flow["first"], future=True) if flow["first"] else None,
            "流出中到期债务还款": amount(repayment),
            "流出中已逾期支出": amount(overdue),
            "已纳入收支项数": len(flow["schedule"]),
            "有不确定项目未纳入": bool(flow["unknown"]),
            "未纳入待核项数": len(flow["unknown"]),
        }
    return result


def _change_sources(before, after, previous, current, amount):
    # Reuse the report's accounting rules but keep only aggregate factors. No
    # account rows, event records, free text or user-defined names leave the vault.
    comparison = reports.compare(
        {**before, "net": dec(previous["net"])},
        {**after, "net": dec(current["net"])},
        format_value=dec,
    )
    labels = {
        "flow": "外部净收支与费用",
        "earnings": "分红与利息",
        "market": "市场价格",
        "fx": "汇兑影响",
        "manual": "人工重估",
        "scope": "范围与划拨",
        "unexplained": "待解释差额",
    }
    return {label: amount(comparison["parts"][key]) for key, label in labels.items()}


def _structure(view, totals):
    # Only stable accounting categories, never category aliases or identifiers.
    grouped = defaultdict(D)
    for line in view.get("lines", ()):
        if line["sign"] > 0 and line.get("cny") is not None:
            key = line["category"]
            grouped[key if key in CATEGORIES else "其他"] += D(line["cny"])
    return {k: risk.percent(v, totals["assets"]) for k, v in sorted(grouped.items()) if v}


def _extended(view, amount):
    result = risk.analyze(view, {"limits": {}, "targets": {}})
    names = {
        "illiquid": "非流动资产占比",
        "restricted": "受限资产占比",
        "shortCoverage": "30天偿债覆盖率",
        "topInstitutions": "前三大机构占比",
        "category": "最大分类占比",
        "currency": "最大计价币种占比",
        "token": "最大单币占总资产",
    }
    return {
        "风险指标（%）": {
            names[m["key"]]: m["ratio"]
            for m in result["metrics"] + result["concentration"]
            if m["key"] in names
        },
        "累计可用（未扣支出，不相加）": {
            str(w["days"]) + "天": amount(w["amount"]) for w in result["windows"]
        },
        "无到期日负债项数": len(result["undated"]),
    }


def _simulation(book, view, conditions, amount):
    # Keep identifiers, plan text, quote tickers, institutions and account
    # balances local. The ranking is anonymous and includes only impacts.
    result = scenarios.simulate(view, book.all("plan"), conditions)
    changes = {
        "模拟净资产": amount(result["net"]),
        "模拟自由现金": amount(result["cash"]),
        "净资产变化": amount(result["delta"]),
        "自由现金变化": amount(result["cashDelta"]),
        "净资产变化率（%）": result["percent"],
        "影响最大五项（按绝对值排序）": [
            {
                "序号": i,
                "净资产影响": amount(row["change"]),
                "自由现金影响": amount(row["cash"]),
                "价格变化（%）": row["market"],
                "汇率变化（%）": row["fx"],
                "暂不可用": row["blocked"],
            }
            for i, row in enumerate(result["ranking"][:5], 1)
        ],
    }
    flow = result["forecast"]
    if flow:
        changes["模拟现金预测"] = {
            "天数": flow["days"],
            "预计期末现金": amount(flow["end"]),
            "预计最低现金": amount(flow["low"]),
            "预计缺口": amount(flow["gap"]),
            "首次缺口日期": day(flow["first"], future=True) if flow["first"] else None,
            "计入主动赎回": flow["redeem"],
            "含延迟收入": bool(conditions.get("delay")),
            "含提前还款": bool(conditions.get("repay")),
            "额外支出": amount(conditions.get("expense") or 0),
        }
    return changes


def _history(book, view, inputs, totals, amount, limit, extended):
    if not limit:
        return {"已确认月报": [], "月报复盘": "本次不包含月报。"}
    months = [
        r
        for r in reports.catalog(book)
        if r["scope"] == view["scope"] and r["kind"] == "month" and r["current"]
    ][:limit]
    series = []
    previous = None
    latest = None
    for row in reversed(months):
        snapshot = book.require("snapshot", row["id"])
        values = _totals(snapshot)
        record = {
            "日期": day(row["on"]),
            **_metrics(values, amount),
            "比例（%）": _ratios(values),
            "待复核": bool(row["review"]),
            "使用延迟报价": bool(snapshot.get("stale")),
        }
        if extended:
            record["按基础类别的资产占比（%）"] = _structure(snapshot, values)
        if view["scope"] == "family":
            record["与当前合并范围一致"] = (
                set(snapshot["members"]) == set(view["members"]) if "members" in snapshot else None
            )
        comparable = view["scope"] != "family"
        if previous is not None and not comparable:
            comparable = (
                "members" in snapshot
                and "members" in latest
                and set(snapshot["members"]) == set(latest["members"])
            )
            record["与上份合并范围一致"] = comparable
        if previous is not None and comparable:
            record["较上份净资产变化"] = amount(values["net"] - previous["net"])
            record["与上份连续"] = previous_month_end(row["on"]) == series[-1]["日期"]
            if previous["net"] > 0:
                record["较上份净资产变化率（%）"] = risk.percent(
                    values["net"] - previous["net"], previous["net"]
                )
            if row["id"] == months[0]["id"]:
                record["较上份净资产变化来源"] = _change_sources(
                    latest, snapshot, previous, values, amount
                )
        series.append(record)
        previous = values
        latest = snapshot
    result = {"已确认月报": series}
    if latest is None:
        result["月报复盘"] = "当前账本暂无已确认月报，无法比较月度变化。"
    elif view["scope"] != "family" or series[-1]["与当前合并范围一致"]:
        result["当前较最近月报变化"] = _metrics({k: totals[k] - previous[k] for k in METRICS}, amount)
        result["当前较最近月报净资产变化来源"] = _change_sources(
            latest,
            {**view, "events": ledger.active_events(inputs.events, view["on"])},
            previous,
            totals,
            amount,
        )
        if previous["net"] > 0:
            result["当前较最近月报净资产变化率（%）"] = risk.percent(
                totals["net"] - previous["net"], previous["net"]
            )
    return result


def summarize(book, scope, mode, *, months=MONTH_LIMIT, extended=False, scenario=None):
    """Use one valuation and one unrounded denominator for the entire report."""
    check(mode in ("ratio", "amount"), "请选择数据范围")
    check(type(months) is int and months in HISTORY_OPTIONS, "请选择月报范围")
    inputs = ledger.ValuationInputs(book)
    view = ledger.valuation(book, today(), scope, inputs=inputs)
    check(view["count"], "当前账本没有可分析的账户")
    check(not view["missing"], "当前估值缺少报价，请先到行情中心补齐，避免分析不完整的金额")
    totals = _totals(view)
    scale = totals["assets"] or totals["debts"]
    unit = "人民币元，标有 % 的指标为百分比"
    if mode == "ratio":
        check(scale, "当前资产和负债均为零，无法计算占比")
        unit = (
            "相对值，所有财务数值均以当前"
            + ("总资产" if totals["assets"] else "总负债")
            + "为 100，标有 % 的指标另按其分母计算"
        )

    def amount(value):
        return money(D(value) * 100 / scale if mode == "ratio" else D(value))

    summary = {
        "单位": unit,
        "账本范围": "合并" if scope == "family" else "划拨" if scope == "edu" else "单一账本",
        "当前估值日期": day(view["on"]),
        "使用延迟报价": bool(view["stale"]),
        "当前估值": _metrics(totals, amount),
    }
    summary.update(_portfolio(book, view, inputs, totals, amount, mode == "amount"))
    summary.update(_cash(book, view, totals, amount))
    summary.update(_history(book, view, inputs, totals, amount, months, extended))
    if extended:
        summary["结构与风险"] = _extended(view, amount)
    if scenario is not None:
        summary["情景模拟（假设）"] = _simulation(book, view, scenario, amount)
    return summary
