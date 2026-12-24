from datetime import date, timedelta
from decimal import Decimal as D

import pytest

from worthline import ledger as L
from worthline import pricing as P
from worthline import reports as R
from worthline.common import Issue, today

JAN = "2025-01-31"
FEB = "2025-02-28"
T0 = "2025-01-01"
NOW = today()


def create(b, name, value, unit="CNY", category="活期", on=T0, **kw):
    return L.position(b, dict(name=name, category=category, value=value, unit=unit, on=on, **kw))


@pytest.mark.parametrize("kind,other", [("month", "point"), ("point", "month")])
def test_month_and_same_day_point_have_independent_drafts(book, vault, kind, other):
    with vault.change():
        pos = create(book, "测试账户", 100)
        request = dict(scope="main", on=JAN, items={pos["id"]: {"mode": "keep"}})
        legacy = book.put("draft", {**request, "kind": kind, "note": "原草稿"}, key="main:" + JAN)
    assert R.get_draft(book, "main", JAN, kind) == legacy
    assert R.get_draft(book, "main", JAN, other) is None
    with vault.change():
        saved = R.drafts(book, {**request, "kind": other, "note": "单独暂结", "tentative": True})
    assert R.get_draft(book, "main", JAN, kind) == legacy
    assert R.get_draft(book, "main", JAN, other) == saved
    with vault.change():
        R.drafts(book, {**request, "kind": kind, "note": "改过的草稿"})
    assert not book.get("draft", "main:" + JAN)
    assert len(book.all("draft")) == 2
    with vault.change():
        R.freeze(book, {**request, "kind": other})
    assert R.get_draft(book, "main", JAN, other) is None
    assert R.get_draft(book, "main", JAN, kind)["note"] == "改过的草稿"
    with pytest.raises(Issue):
        R.drafts(book, {**request, "kind": "month", "on": T0})
    with pytest.raises(Issue):
        R.drafts(book, {**request, "kind": "bad"})


def legacy_posting(book, data):
    """Reconstruct a posting written by an old release for valuation regression tests."""
    src, dst = data.get("src", ""), data.get("dst", "")
    unit = book.require("position", src or dst)["unit"]
    prices = P.latest(book, data["on"])
    amount, fee = str(data["amount"]), str(data.get("fee", 0))
    row = book.put(
        "event",
        dict(
            on=data["on"],
            type=data["type"],
            src=src,
            dst=dst,
            unit=unit,
            targetUnit=book.require("position", dst or src)["unit"],
            amount=amount,
            received=str(data.get("received", amount)) if dst else "0",
            fee=fee,
            pending=data.get("pending", False),
            included=data.get("included", False),
            seq=book.rev + 1,
            cny=str(P.convert(D(amount), unit, prices)),
            feeCny=str(P.convert(D(fee), unit, prices)),
            note="",
        ),
    )
    L.validate_balances(book, [data["on"], NOW])
    return row


def fx(b, on, s, v):
    P.set_override(b, dict(on=on, symbol=s, price=v, reason="合成报价"))


def review(b, on, scope="main", **extra):
    items = {
        r["id"]: {"mode": "keep"} for r in L.valuation(b, on, scope)["lines"] if not r.get("transit")
    }
    return {"on": on, "scope": scope, "items": items, "kind": "month", **extra}


def test_scopes_share_one_balance_read_per_valuation(book, monkeypatch):
    account = create(book, "储蓄", 1000, share="20")
    create(book, "教育专户", 80, book="edu")
    create(book, "信用卡", 30, category="信用卡")
    reads = []
    balances = L.balances

    def counted(book, on, **kwargs):
        reads.append(on)
        return balances(book, on, **kwargs)

    monkeypatch.setattr(L, "balances", counted)
    views = L.valuations(book, JAN)
    assert reads == [JAN]
    assert {scope: v["net"] for scope, v in views.items()} == {
        "main": "970.00",
        "edu": "280.00",
        "family": "1050.00",
    }
    assert views["family"]["cash"] == "800.00"
    L.record_balance(book, dict(id=account["id"], value=500, on=FEB))
    assert L.valuations(book, FEB)["family"]["net"] == "550.00"


def test_previews_restore_only_their_own_writes(book, vault):
    with vault.change():
        create(book, "保留", 30)
        with book.preview():
            create(book, "外层试算", 20)
            with pytest.raises(Issue), book.preview():
                create(book, "内层试算", 10)
                raise Issue("取消")
            assert L.valuation(book, JAN)["net"] == "50.00"
    assert L.valuation(book, JAN)["net"] == "30.00"


def test_liquidity_groups_overdue_and_same_day_items(book):
    create(book, "现金", 100)
    plans = [
        dict(name="此前", amount="120", due=T0, income=False, done=False),
        dict(name="今天", amount="30", due=JAN, income=True, done=False),
        dict(name="下月", amount="20", due=FEB, income=False, done=False),
    ]
    view = R.liquidity(L.valuation(book, JAN), plans)
    assert view["timeline"] == [{"on": JAN, "cash": "10.00"}, {"on": FEB, "cash": "-10.00"}]
    assert view["first"] == FEB and view["gap"] == "10.00"


def test_t01_frozen(vault, book):
    with vault.change():
        a = create(book, "美元", "1000", "USD")
        create(book, "负债", "1000", "CNY", "借款")
        fx(book, JAN, "USD", "7")
    with vault.change():
        snap = R.freeze(book, review(book, JAN))
    with vault.change():
        L.position(book, {**a, "name": "改名"})
        fx(book, FEB, "USD", "7.10")
    assert snap["net"] == "6000.00"
    assert L.valuation(book, FEB)["net"] == "6100.00"
    assert book.require("snapshot", snap["id"])["lines"][0]["name"] == "美元"
    assert book.require("snapshot", snap["id"]) == snap


def test_t06_allocations(book):
    create(book, "BTC", 1, "BTC", "数字资产", share="20")
    create(book, "教育基金", 100, book="edu")
    fx(book, JAN, "USD", 7)
    fx(book, JAN, "BTC", 80000)
    assert L.valuation(book, JAN, "family")["net"] == "560100.00"
    assert L.valuation(book, JAN, "edu")["net"] == "112100.00"
    assert L.valuation(book, JAN, "main")["net"] == "560000.00"
    with pytest.raises(Issue):
        create(book, "超配", 1, share=110)
    with pytest.raises(Issue):
        create(book, "错误币种", 1, "BTC")
    with pytest.raises(Issue):
        create(book, "负债", -1, category="信用卡")


def test_t07_debt_and_plans(book):
    create(book, "账单", 600, category="信用卡")
    R.plan_payment(book, dict(name="预算", amount=200, due=FEB))
    create(book, "债权", 300, category="应收")
    v = L.valuation(book, JAN)
    assert (v["net"], v["debts"], v["assets"]) == ("-300.00", "600.00", "300.00")
    assert len(R.liquidity(v, book.all("plan"))["unknown"]) == 2


def test_t06_legacy_pending_flag_never_blocks_combined_reports(vault, book):
    with vault.change():
        create(book, "可用", 500, share="20")
        key = L.manage_option(book, "use", dict(name="出游", base="reserved"))
        create(book, "专款", 80, useKey=key)
        create(book, "受限", 20, use="受限")
        p = create(book, "教育基金", 100, book="edu", pendingOwner=True)
    view = L.valuation(book, JAN, "family")
    assert (view["cash"], view["allCash"], view["pendingOwners"]) == ("400.00", "680.00", [])
    assert L.valuation(book, JAN, "edu")["allCash"] == "200.00"
    with vault.change():
        book.put("position", {**p, "pendingOwner": True})
        snapshot = R.freeze(book, review(book, JAN, "family"))
    assert not snapshot["pendingOwners"] and snapshot["net"] == "700.00"


def test_t13_arrival_already_in_same_day_confirmed_balance(book, vault):
    with vault.change():
        a = create(book, "转出", 120)
        b = create(book, "收款", 80)
    with vault.change():
        e = legacy_posting(
            book, dict(on=JAN, type="转账", src=a["id"], dst=b["id"], amount="50", pending=True)
        )
    with vault.change():
        L.observe(book, b, FEB, "130")
    with vault.change():
        L.settle_legacy(book, dict(action="arrive", on=FEB, id=e["id"], included=True))
    assert L.valuation(book, JAN)["net"] == L.valuation(book, FEB)["net"] == "200.00"
    assert L.balance(book, b["id"], FEB) == 130


def test_t13_transit_fee_and_observation(vault, book):
    with vault.change():
        bank = create(book, "银行", 60000)["id"]
        broker = create(book, "券商", 20000, category="证券基金")["id"]
    with vault.change():
        e = legacy_posting(
            book, dict(type="转账", on=JAN, src=bank, dst=broker, amount=50000, pending=True, fee="10")
        )
    assert L.valuation(book, JAN)["net"] == "79990.00"
    assert L.balance(book, broker, JAN) == 20000
    with vault.change():
        L.settle_legacy(book, {"action": "arrive", "id": e["id"], "on": FEB})
    assert L.valuation(book, JAN)["net"] == "79990.00"
    assert L.balance(book, broker, FEB) == 70000
    with vault.change():
        L.observe(book, book.require("position", broker), FEB, 70000)
    assert L.valuation(book, FEB)["net"] == "79990.00"
    assert L.balance(book, broker, FEB) == 70000
    with pytest.raises(Issue), vault.change():
        legacy_posting(book, dict(on=FEB, type="支出", src=bank, amount="30000"))
    assert L.balance(book, bank, FEB) == 9990


def test_t14_card_receivable(vault, book):
    with vault.change():
        savings = create(book, "专款", 5000, use="受限")["id"]
        card = create(book, "收藏", 0, category="球星卡")["id"]
        bank = create(book, "现金", 0)["id"]
        rec = create(book, "分红应收", 2000, category="应收")["id"]
    with vault.change():
        legacy_posting(book, dict(on=JAN, type="买入", src=savings, dst=card, amount=3000))
        legacy_posting(book, dict(on=JAN, type="收回", src=rec, dst=bank, amount=2000))
    snap = L.valuation(book, JAN)
    assert snap["net"] == "7000.00"
    assert snap["cash"] == "2000.00"
    assert L.balance(book, rec, JAN) == 0
    assert L.balance(book, card, JAN) == 3000


def test_t15_horizons(book):
    create(book, "活期", 5000)
    create(book, "应付", 6000, category="应付", due="2025-01-06")
    create(book, "定存", 3000, category="定存", due="2025-01-11")
    create(book, "卡", 4000, category="信用卡", due="2025-02-10")
    v = L.valuation(book, T0)
    x, y = [R.liquidity(v, [], k) for k in (30, 90)]
    assert (x["low"], x["first"], x["end"], y["low"]) == ("-1000.00", "2025-01-06", "2000.00", "-2000.00")


def test_t15_principal_and_interest(vault, book):
    with vault.change():
        src = create(book, "活期", 5000)["id"]
        dst = create(book, "借款", 3000, category="借款")["id"]
    with vault.change():
        legacy_posting(book, dict(type="还款", on=JAN, src=src, dst=dst, amount=1000, fee=50))
    assert L.valuation(book, JAN)["net"] == "1950.00"


def test_t16_close_and_clear(vault, book):
    with vault.change():
        p = create(book, "关闭测试", 1)
    with pytest.raises(Issue), vault.change():
        L.close_position(book, p["id"])
    with vault.change():
        L.observe(book, p, NOW, 0)
        L.close_position(book, p["id"])
    assert L.valuation(book, NOW)["count"] == 0
    assert L.valuation(book, T0)["net"] == "1.00"


def test_t17_cannot_freeze_incomplete(vault, book):
    with vault.change():
        p = create(book, "外币", 100, "USD")
    with pytest.raises(Issue, match="报价"), vault.change():
        R.freeze(book, review(book, JAN))
    with vault.change():
        fx(book, JAN, "USD", 7)
    pack = review(book, JAN)
    pack["items"][p["id"]] = {"mode": "unchecked"}
    with pytest.raises(Issue, match="未核"), vault.change():
        R.freeze(book, pack)
    pack["items"][p["id"]] = {"mode": "actual", "value": "110"}
    with pytest.raises(Issue, match="说明"), vault.change():
        R.freeze(book, pack)
    assert L.balance(book, p["id"], JAN) == 100
    with vault.change():
        R.freeze(book, {**pack, "note": "待解释"})
    with pytest.raises(Issue), vault.change():
        R.freeze(book, {**pack, "note": "重复"})
    assert len(book.all("snapshot")) == 1


def test_t18_t19_t24_two_month_synthetic(vault, book):
    with vault.change():
        bank = create(book, "普通活期", 60000)
        broker = create(book, "券商净值", 20000, category="证券基金")
        create(book, "美元活期", 1000, "USD")
        create(book, "持仓", "0.025", "BTC", "数字资产", share=20)
        cash = create(book, "专款", 5000, use="受限")
        card = create(book, "藏品", 0, category="球星卡")
        liability = create(book, "卡未偿", 6000, category="信用卡")
        fx(book, JAN, "USD", 7)
        fx(book, JAN, "BTC", 80000)
    with vault.change():
        start = R.freeze(book, review(book, JAN))
    with vault.change():
        legacy_posting(book, dict(on=FEB, type="收入", dst=bank["id"], amount=20000))
        legacy_posting(book, dict(on=FEB, type="转账", src=bank["id"], dst=broker["id"], amount=50000))
        legacy_posting(book, dict(on=FEB, type="买入", src=cash["id"], dst=card["id"], amount=3000))
        fx(book, FEB, "USD", "7.10")
        fx(book, FEB, "BTC", "88000")
    with vault.change():
        end = R.freeze(book, review(book, FEB))
    delta = R.compare(start, end)
    assert (start["net"], end["net"], end["cash"]) == ("100000.00", "121720.00", "37100.00")
    assert L.valuation(book, FEB, "edu")["net"] == "3124.00"
    assert L.valuation(book, FEB, "family")["net"] == end["net"]
    assert delta["parts"]["market"] == "1400.00"
    assert delta["parts"]["fx"] == "320.00"
    assert delta["parts"]["flow"] == "20000.00"
    assert delta["parts"]["unexplained"] == "0.00"
    assert R.compare(start, {**end, "events": []})["parts"]["unexplained"] == "20000.00"
    with vault.change():
        revision = review(book, JAN, baseId=start["id"], note="上月更正", reason="补记欠款")
        revision["items"][liability["id"]] = {"mode": "actual", "value": "6800"}
        corrected = R.freeze(book, revision)
    assert corrected["net"] == "99200.00"
    assert book.require("snapshot", start["id"])["net"] == "100000.00"
    assert book.require("snapshot", end["id"]) == end
    assert R.catalog(book)[0]["review"]
    assert R.compare(corrected, end)["parts"]["unexplained"] == "800.00"


def test_catalog_reuses_frozen_headers_and_rechecks_scope_date_and_version(vault, book, monkeypatch):
    with vault.change():
        create(book, "储蓄", 100)
        start = R.freeze(book, review(book, JAN))
    with vault.change():
        R.freeze(book, review(book, FEB))
        R.freeze(book, review(book, FEB, scope="family"))
    reads = []
    require = book.require

    def tracked(kind, key):
        if kind == "snapshot":
            reads.append(key)
        return require(kind, key)

    monkeypatch.setattr(book, "require", tracked)
    first = R.catalog(book)
    assert len(reads) == 3 and all(s["current"] and not s["review"] for s in first)
    assert all(not {"rev", "lines", "evidenceIds", "prices"}.intersection(s) for s in first)
    first[0]["bookNames"]["main"] = "不可写回"
    first[0]["net"] = "0"
    assert R.catalog(book)[0]["net"] == "100.00"
    assert R.catalog(book)[0]["bookNames"]["main"] == "个人"
    assert len(reads) == 3
    with vault.change():
        R.freeze(book, review(book, JAN, baseId=start["id"], reason="更正"))
    rows = R.catalog(book)
    assert len(reads) == 4
    assert [(s["scope"], s["on"], s["version"], s["current"], s["review"]) for s in rows] == [
        ("main", FEB, 1, True, True),
        ("family", FEB, 1, True, False),
        ("main", JAN, 2, True, False),
        ("main", JAN, 1, False, False),
    ]


def test_snapshot_index_never_reuses_a_preview_or_another_vault(vault, book):
    with vault.change():
        create(book, "账户", 35)
    with book.preview():
        test = R.freeze(book, review(book, JAN))
        assert R.catalog(book)[0]["net"] == "35.00"
    assert R.catalog(book) == []
    with vault.change():
        book.put("snapshot", {**test, "net": "42.00"})
    assert R.catalog(book)[0]["net"] == "42.00"
    from worthline.store import Vault

    other = Vault.create(None)
    try:
        other.ledger.put("snapshot", test)
        assert R.catalog(other.ledger)[0]["net"] == "35.00"
        assert R.catalog(book)[0]["net"] == "42.00"
    finally:
        other.close()
    assert not other.ledger._snapshot_headers


def test_t20_exchange_fee_and_broker_change(vault, book):
    with vault.change():
        cny = create(book, "人民币", 10000)
        usd = create(book, "美元", 0, "USD")
        broker = create(book, "券商", 500, category="证券基金")
        fx(book, JAN, "USD", 7)
        fx(book, FEB, "USD", 7)
    with vault.change():
        a = R.freeze(book, review(book, JAN))
    with vault.change():
        legacy_posting(
            book,
            dict(on=FEB, type="换汇", amount=7000, received=1000, src=cny["id"], dst=usd["id"], fee=10),
        )
        L.observe(book, broker, FEB, 600)
    with vault.change():
        b = R.freeze(book, review(book, FEB))
    out = R.compare(a, b)
    assert out["parts"]["flow"] == "-10.00"
    assert out["parts"]["unexplained"] == "100.00"
    assert out["total"] == "90.00"


def test_high_precision_and_overwrite(vault, book):
    amount = "0.123456789123456789"
    with vault.change():
        p = create(book, "代币", amount, "ETH", "数字资产", on=JAN)
        fx(book, JAN, "ETH", 3000)
        fx(book, JAN, "USD", 7)
    with vault.change():
        legacy_posting(book, dict(on=JAN, type="收入", amount=1, dst=p["id"], included=True))
    assert L.balance(book, p["id"], JAN) == D(amount)
    assert L.valuation(book, JAN)["net"] == "2592.59"
    with vault.change():
        legacy_posting(book, dict(on=JAN, type="收入", amount=1, dst=p["id"]))
    assert L.balance(book, p["id"], JAN) == D(amount) + 1


def test_overdue_inflows_cannot_hide_today_shortfall(book):
    create(book, "现金", 100)
    create(book, "未核定存", 300, category="定存", due=T0)
    create(book, "未核应收", 200, category="应收", due=T0, certain=True)
    create(book, "未核卡债", 160, category="信用卡", due=T0)
    create(book, "今日应收", 10, category="应收", due=JAN, certain=True)
    plans = [dict(name="待核收入", amount="70", due=T0, income=True, done=False)]
    view = L.valuation(book, JAN)
    for days in (30, 90):
        result = R.liquidity(view, plans, days)
        assert (result["first"], result["gap"], result["end"]) == (JAN, "50.00", "-50.00")
        assert set(result["unknown"]) == {"未核定存", "未核应收", "待核收入"}
        assert {row["name"] for row in result["schedule"]} == {"未核卡债", "今日应收"}
    assert view["net"] == "450.00"


def test_cash_unknowns_are_windowed_and_exclude_unavailable_funds(book):
    create(book, "现金", 500)
    for n in (0, 30, 31, 90, 91, 120):
        due = (date.fromisoformat(JAN) + timedelta(days=n)).isoformat()
        create(book, str(n), 50, category="应收", due=due)
    for name, fields in (
        ("全额划拨", {"share": 100}),
        ("划拨账本", {"book": "edu"}),
        ("受限款", {"use": "受限"}),
        ("续存", {"renew": True}),
    ):
        create(book, name, 20, category="定存", **fields)
    create(book, "部分划拨", 100, category="定存", share=50)
    create(book, "无日期负债", 70, category="借款")
    create(book, "逾期应收", 50, category="应收", certain=True, due=T0)
    plans = [dict(name="逾期计划收入", amount="50", income=True, due=T0, done=False)]
    view = L.valuation(book, JAN, "family")
    short, long = R.cash_outlook(view, plans)["liquidity"]
    both = {"0", "30", "无日期负债", "部分划拨", "逾期应收", "逾期计划收入"}
    assert set(short["unknown"]) == both
    assert set(long["unknown"]) == both | {"31", "90"}
    for window in (short, long):
        assert [r["name"] for r in window["pending"]] == window["unknown"]
        for item in window["pending"]:
            if "position" in item:
                assert book.require("position", item["position"])["name"] == item["name"]
            assert item["reasons"]
    assert short["end"] == long["end"] == "500.00"
    assert short == R.liquidity(view, plans, 30)
    assert long == R.liquidity(view, plans, 90)
