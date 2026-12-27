"""Scoped ratios and read-only shocks on synthetic holdings, with dates independent of the clock."""

from datetime import date, timedelta
from decimal import Decimal as D

import pytest
from local_api import client, sign_in

from worthline import currencies, ledger, pricing, reports, risk, scenarios
from worthline.common import Issue, today


def when(n):
    return (date.fromisoformat(today()) + timedelta(days=n)).isoformat()


def add(book, name, category, amount, unit="CNY", **fields):
    return ledger.position(
        book, dict(name=name, category=category, unit=unit, value=amount, on=today(), **fields)
    )["id"]


def quote(book, **prices):
    for s, p in prices.items():
        pricing.set_override(book, dict(symbol=s, price=p, reason="test", on=today()))


def test_combined_shocks_and_per_account_override_use_unrounded_values_once(book):
    add(book, "现金", "活期", 700000)
    add(book, "美元", "活期", 20000, "USD")
    btc = add(book, "BTC", "crypto", 2, "BTC")
    quote(book, BTC=5000, USD=10)
    current = ledger.valuation(book, today())
    before = book.db.serialize()
    result = scenarios.simulate(current, [], {"crypto": -30, "fx": {"USD": -5}})
    assert result["beforeNet"] == "1000000.00" and result["net"] == "956500.00"
    assert result["delta"] == "-43500.00" and result["percent"] == "-4.35"
    assert result["ranking"][0]["id"] == btc and result["ranking"][0]["change"] == "-33500.00"
    assert result["cash"] == "890000.00"
    updated = scenarios.simulate(
        current, [], {"crypto": -30, "tokens": {"BTC": -60}, "accounts": {btc: -20}, "fx": {"USD": -5}}
    )
    assert updated["net"] == "966000.00"
    assert before == book.db.serialize() and current == ledger.valuation(book, today())


def test_forecast_reuses_payment_timing_and_counts_no_balance_twice(book):
    add(book, "银行", "活期", 100, institution="Bank")
    add(book, "其他", "活期", 50)
    add(book, "银行卡", "信用卡", 30, due=when(8), institution="Bank")
    add(book, "到期", "定存", 200, due=when(6))
    add(book, "赎回", "理财", 50, redeemDays=5)
    add(book, "当天", "理财", 20, redeemDays=0)
    add(book, "未确认", "理财", 70)
    add(book, "受限", "活期", 400, use="受限")
    add(book, "逾期", "应收", 900, due=when(-1), certain=True)
    debt = add(book, "借款", "借款", 80, due=when(90))
    income = reports.plan_payment(book, dict(name="收入", amount=100, income=True, due=when(3)))["id"]
    reports.plan_payment(book, dict(name="水电", amount=70, income=False, due=when(5)))
    plans = book.all("plan")
    current = ledger.valuation(book, today())
    result = scenarios.simulate(current, plans, {})
    assert result["forecast"]["timeline"] == reports.liquidity(current, plans)["timeline"]
    assert result["forecast"]["optional"] == "50.00"
    scenario = dict(
        institution="Bank", repay=debt, repayDay=2, delay=income, delayDays=40, expense=120, expenseDay=4
    )
    locked = scenarios.simulate(current, plans, scenario)
    assert locked["cash"] == "70.00" and locked["net"] == current["net"]
    stress = locked["forecast"]
    assert (stress["first"], stress["gap"], stress["end"]) == (when(2), "200.00", "-30.00")
    assert [r["name"] for r in stress["pending"]] == ["逾期"]
    redeemed = scenarios.simulate(current, plans, {**scenario, "redeem": True})["forecast"]
    assert redeemed["gap"] == "150.00" and redeemed["end"] == "20.00"
    assert plans == book.all("plan") and current == ledger.valuation(book, today())


def test_disjoint_liquidity_horizons_health_thresholds_and_unknown_debt(book):
    add(book, "活期", "活期", 100)
    add(book, "到期", "定存", 70, due=when(7))
    add(book, "续存", "定存", 45, due=when(7), renew=True)
    add(book, "可赎回", "理财", 200, redeemDays=60)
    add(book, "可收款", "应收", 120, certain=True, due=when(152))
    add(book, "非流动", "门店权益", 80)
    add(book, "远期", "定存", 30, due=when(300))
    add(book, "冻结", "活期", 355, use="受限")
    add(book, "负债", "借款", 100, due=when(7))
    unknown = add(book, "负债二", "应付", 150)
    risk.configure(
        book,
        {
            "scope": "main",
            "limits": {"leverage": 20, "cashRatio": 9, "shortCoverage": 200},
            "targets": {"活期": dict(low=20, target=30, high=40)},
        },
    )
    data = risk.analyze(ledger.valuation(book, today()), risk.preferences(book, "main"))
    assert [r["amount"] for r in data["windows"]] == [
        "100.00",
        "170.00",
        "170.00",
        "370.00",
        "490.00",
        "520.00",
    ]
    metrics = {r["key"]: r for r in data["metrics"]}
    assert metrics["leverage"]["ratio"] == "25.00" and metrics["leverage"]["alert"]
    assert metrics["shortCoverage"]["ratio"] == "170.00" and metrics["shortCoverage"]["alert"]
    assert metrics["cashRatio"]["ratio"] == "10.00" and not metrics["cashRatio"]["alert"]
    assert metrics["restricted"]["ratio"] == "35.50"
    assert data["undated"] == [unknown]
    assert data["allocations"][0]["alert"] and data["allocations"][0]["drift"] == "15.50"
    assert sum(D(r["amount"]) for r in data["categories"].values()) == 1000
    assert not risk.preferences(book, "family")["targets"]


def test_dimensions_concentration_foreign_liabilities_and_missing_quotes(book):
    one = add(book, "1", "活期", 100, "USD", institution="A", region="Offshore")
    add(book, "2", "信用卡", 20, "USD", institution="A")
    add(book, "3", "证券基金", 500, institution="B")
    currencies.manage(book, dict(code="OTHER", kind="coin"))
    add(book, "4", "crypto", 4, "OTHER", institution="B")
    quote(book, USD=5)
    view = ledger.valuation(book, today())
    sparse = risk.matrix(view, "category", "region")
    assert any(None in c["parts"].values() for c in sparse["cells"])
    assert all(m["ratio"] is None for m in risk.analyze(view, {"limits": {}, "targets": {}})["metrics"])
    with pytest.raises(Issue, match="补齐"):
        scenarios.simulate(view, [], {})
    quote(book, OTHER=50)
    view = ledger.valuation(book, today())
    result = risk.analyze(view, risk.preferences(book, "main"))
    assert result["exposure"][0]["amount"] == "400.00"
    concentration = {r["key"]: r for r in result["concentration"]}
    assert concentration["institution"]["ratio"] == "75.00"
    assert (
        concentration["token"]["ratio"] == "50.00" and concentration["topAccounts"]["ratio"] == "100.00"
    )
    for a in risk.DIMENSIONS:
        for b in risk.DIMENSIONS:
            if a != b:
                matrix = risk.matrix(view, a, b)
                assert sum(D(c["amount"]) for c in matrix["cells"]) == 2000
                assert sum(one in c["parts"] for c in matrix["cells"]) == 1
    fx = scenarios.simulate(view, [], {"fx": {"USD": -20}})
    assert fx["delta"] == "-280.00"


def test_net_fx_exposure_ranks_converted_balances_with_unknowns_last(book):
    add(book, "USD cash", "活期", 90, "USD")
    add(book, "USD liability", "借款", 10, "USD")
    add(book, "HKD cash", "活期", 550, "HKD")
    add(book, "GBP liability", "借款", 1000, "GBP")
    add(book, "EUR pending", "活期", 1, "EUR")
    add(book, "SGD net zero", "活期", 25, "SGD")
    add(book, "SGD outstanding", "信用卡", 25, "SGD")
    quote(book, USD=7, HKD=1, GBP=9, SGD=5)

    def exposure():
        result = risk.analyze(ledger.valuation(book, today()), risk.preferences(book, "main"))
        return [
            (r["code"], None if None in r["parts"].values() else r["amount"]) for r in result["exposure"]
        ]

    assert exposure() == [
        ("USD", "560.00"),
        ("HKD", "550.00"),
        ("SGD", "0.00"),
        ("GBP", "-9000.00"),
        ("EUR", None),
    ]
    quote(book, EUR=8, USD=6)
    assert [code for code, _ in exposure()] == ["HKD", "USD", "EUR", "SGD", "GBP"]


def test_limits_compare_before_rounding_and_tiny_liabilities_remain_debts(book):
    add(book, "日用", "活期", 1)
    add(book, "定存", "定存", 2)
    add(book, "极小负债", "应付", "0.001", due=when(2))
    risk.configure(
        book,
        dict(
            scope="main",
            limits={"account": "66.668", "leverage": "0.033"},
            targets={"活期": dict(low=0, target=30, high="33.332")},
        ),
    )
    view = ledger.valuation(book, today())
    data = risk.analyze(view, risk.preferences(book, "main"))
    assert data["allocations"][0]["ratio"] == "33.33" and data["allocations"][0]["alert"]
    assert data["metrics"][0]["alert"] and not data["concentration"][0]["alert"]
    assert scenarios.simulate(view, [], {})["forecast"]["schedule"][0]["kind"] == "debt"


def test_limits_cannot_target_a_liability_or_invalid_ranges(book):
    for updates in (
        dict(limits={"leverage": 200}),
        dict(targets={"借款": dict(low=1, target=10, high=20)}),
        dict(targets={"活期": dict(low=40, target=10, high=20)}),
        dict(targets={k: dict(low=5, target=60, high=90) for k in ("活期", "定存")}),
    ):
        with pytest.raises(Issue):
            risk.configure(book, {"scope": "main", **updates})
    assert not book.all("risk")


def test_unauthorized_and_stale_requests_cannot_simulate_another_state(tmp_path):
    with client(tmp_path) as http:
        assert http.post("/api/analysis", json={}).status_code != 200
        sign_in(http, "local-test", "synthetic-test-password")
        state = http.get("/api/state").json()
        base = dict(scope="main", rev=state["rev"], market=state["market"]["revision"])
        for params in (
            {},
            dict(mode="matrix", row="book", column="category"),
            dict(mode="scenario", scenario={}),
        ):
            assert http.post("/api/analysis", json={**base, **params}).status_code == 200
        assert http.post("/api/analysis", json={**base, "rev": base["rev"] + 1}).status_code == 409
        assert http.post("/api/analysis", json={**base, "on": when(-1)}).status_code == 409
        for scenario in (
            {"crypto": -101},
            {"days": 70},
            {"expense": "0.001"},
            {"accounts": {"missing": 10}},
        ):
            assert (
                http.post(
                    "/api/analysis", json={**base, "mode": "scenario", "scenario": scenario}
                ).status_code
                == 422
            )
        assert http.get("/api/state").json()["rev"] == base["rev"]
