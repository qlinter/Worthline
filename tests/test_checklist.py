"""Monthly checks use full physical account balances and never require exchange rates."""

import pytest

from worthline import checklist, ledger, reports
from worthline.common import Issue

JAN, FEB, MAR = "2025-01-31", "2025-02-28", "2025-03-31"


def account(book, name, /, category="活期", amount=100, **fields):
    data = dict(name=name, category=category, value=amount, unit="CNY", on=JAN)
    return ledger.position(book, {**data, **fields})["id"]


def test_full_physical_account_once_and_partial_checks_without_quotes(book, vault):
    with vault.change():
        main = account(book, "日常", share="40")
        edu = account(book, "教育基金存款", book="edu")
        debt = account(book, "未偿借款", "借款", 30)
        coin = account(book, "钱包", "数字资产", "0.000001", unit="BTC")
        card = account(book, "Card Vault", "球星卡", 3000)
    rows = checklist.packet(book, FEB)["rows"]
    assert len(rows) == 5
    assert next(r for r in rows if r["id"] == main)["base"] == "100"
    assert next(r for r in rows if r["id"] == debt)["debt"]
    assert checklist.progress(book, JAN)["checked"] == 5
    assert checklist.progress(book, FEB)["checked"] == 0
    request = {"on": FEB, "items": {main: "200.35", edu: "keep", debt: "0", coin: "0.000000000000000001"}}
    with vault.change():
        checklist.save(book, request, draft=True)
    assert checklist.packet(book, FEB)["items"] == request["items"]
    assert len(book.all("observation")) == 5
    assert checklist.progress(book, MAR)["drafts"] == [FEB]
    with vault.change():
        assert checklist.save(book, request) == {"count": 4}
    assert checklist.progress(book, FEB) == {"count": 5, "checked": 4, "drafts": []}
    assert checklist.progress(book, MAR)["checked"] == 0
    assert len(book.all("observation")) == 9
    family = ledger.valuation(book, FEB, "family")
    assert family["net"] == "3300.35" and family["missing"]
    assert ledger.valuation(book, FEB, "edu")["net"] == "180.14"
    assert ledger.valuation(book, FEB, "main")["debts"] == "0.00"
    assert ledger.valuation(book, JAN, "main")["debts"] == "30.00"
    assert not any(book.all(k) for k in ("event", "change", "snapshot", "card_budget"))
    with vault.change():
        checklist.save(book, request)
    assert len(book.all("observation")) == 9
    with vault.change():
        checklist.save(book, {"on": FEB, "items": {card: "keep"}})
    assert checklist.progress(book, FEB)["checked"] == 5


def test_backdated_updates_preserve_newer_balance_and_statement(book, vault):
    with vault.change():
        pid = account(book, "日常")
        snap = reports.freeze(
            book, dict(on=FEB, scope="main", kind="month", items={pid: {"mode": "keep"}})
        )
        ledger.record_balance(book, dict(id=pid, on=MAR, value=400))
        reports.record_estimate(book, FEB)
        reports.record_estimate(book, MAR)
        reports.drafts(
            book,
            dict(on=FEB, scope="main", kind="point", items={pid: {"mode": "actual", "value": "250"}}),
        )
    with vault.change():
        checklist.save(book, {"on": FEB, "items": {pid: "210.55"}})
    assert book.require("estimate", "main:" + FEB)["net"] == "210.55"
    assert book.require("estimate", "main:" + MAR)["net"] == "400.00"
    assert ledger.valuation(book, MAR)["net"] == "400.00"
    assert book.require("snapshot", snap["id"]) == snap
    assert reports.get_draft(book, "main", FEB, "point")["items"][pid]["value"] == "250"


def test_saved_entries_do_not_silently_override_newer_data(book, vault):
    with vault.change():
        first = account(book, "第一")
        second = account(book, "第二")
        third = account(book, "已清零", amount=0)
        checklist.save(
            book, {"on": FEB, "items": {first: "2", second: "keep", third: "keep"}}, draft=True
        )
    with vault.change():
        ledger.record_balance(book, dict(id=first, on=FEB, value=123))
        ledger.close_position(book, third)
    packet = checklist.packet(book, FEB)
    assert packet["items"] == {second: "keep"}
    assert {x["value"] for x in packet["conflicts"]} == {"2", "0"}
    assert len(packet["rows"]) == 2
    with vault.change():
        checklist.discard(book, {"on": FEB})
    assert not checklist.packet(book, FEB)["saved"]
    assert ledger.valuation(book, FEB)["net"] == "223.00"


@pytest.mark.parametrize("invalid", ["-1", "", " ", "bad", "NaN", "1e98", None, False, []])
def test_invalid_values_cannot_partially_change_balances(book, vault, invalid):
    with vault.change():
        a = account(book, "存款")
        b = account(book, "信用卡", "信用卡")
    before = book.all("observation")
    with pytest.raises(Issue), vault.change("批量更新"):
        checklist.save(book, {"on": FEB, "items": {a: "340.00", b: invalid}})
    assert book.all("observation") == before and not book.all("audit")


def test_out_of_scope_and_empty_requests(book, vault):
    with vault.change():
        pid = account(book, "日常")
    for on, items in (
        ("2024-12-31", {pid: "0"}),
        ("2199-01-01", {pid: "2"}),
        (JAN, {"transit-test": "10"}),
        (JAN, {}),
        (JAN, None),
        (JAN, {pid: "1", "unknown": "keep"}),
    ):
        with pytest.raises(Issue), vault.change():
            checklist.save(book, {"on": on, "items": items})
    assert len(book.all("observation")) == 1


def test_monthly_reports_share_one_observation_and_keep_prior_versions(book, vault):
    early = "2025-02-14"
    with vault.change():
        shared = account(book, "部分划拨", share="40")
        edu = account(book, "独立教育基金", book="edu", amount=15)
        debt = account(book, "借款", "借款", 30)
        card = account(book, "Card Vault", "球星卡", 400)
        reports.drafts(
            book,
            dict(on=FEB, scope="main", kind="point", items={shared: {"mode": "actual", "value": "111"}}),
        )
        checklist.save(book, dict(on=early, items={shared: "200"}), draft=True)
    data = dict(rev=book.rev, on=early, items={shared: "200", debt: "0"})
    old = book.all("observation")
    preview = checklist.preview(book, data, {})
    assert {t["scope"]: t["net"] for t in preview["totals"]} == {
        "main": "600.00",
        "edu": "95.00",
        "family": "615.00",
    }
    assert book.all("observation") == old and not book.all("snapshot")
    assert checklist.packet(book, early)["saved"]
    with vault.change():
        ids = checklist.reconcile(book, {**data, "confirm": True}, {})["reports"]
    assert len(book.all("observation")) == len(old) + 4
    assert checklist.progress(book, early) == {"count": 4, "checked": 4, "drafts": []}
    assert reports.get_draft(book, "main", FEB, "point")["items"][shared]["value"] == "111"
    first = book.require("snapshot", ids["family"])
    assert first["on"] == early and first["period"] == reports.period_key("family", FEB, "month")
    assert first["net"] == "615.00" and first["version"] == 1
    assert {r["position"]: r["delta"] for r in first["diff"]} == {
        shared: "100",
        edu: "0",
        debt: "-30",
        card: "0",
    }
    assert not book.all("card_budget") and not book.all("change")
    with vault.change():
        revised = checklist.reconcile(book, dict(on=FEB, items={shared: "250"}, confirm=True), {})
    for scope, key in revised["reports"].items():
        snap = book.require("snapshot", key)
        assert snap["version"] == 2 and snap["previous"] == ids[scope]
    assert book.require("snapshot", ids["family"]) == first
    assert sum(s["current"] for s in reports.catalog(book)) == 3
    with pytest.raises(Issue, match="更新的月报"):
        checklist.preview(book, {**data, "rev": book.rev}, {})
    assert ledger.valuation(book, FEB, "family")["net"] == "665.00"


def test_monthly_missing_and_delayed_quotes_do_not_partially_post(book, vault):
    with vault.change():
        pid = account(book, "外币", unit="USD")
        account(book, "独立待核", book="edu", pendingOwner=True)
        checklist.save(book, dict(on=FEB, items={pid: "250"}), draft=True)
    data = dict(on=FEB, rev=book.rev, items={pid: "250"}, confirm=True)
    view = checklist.preview(book, data, {})
    assert view["pending"] == 1 and view["missing"] == ["USD"]
    assert {v["scope"]: v["net"] for v in view["totals"]} == {"main": None, "edu": "100.00"}
    stale = {"USD": {"price": "7.2", "stale": True}}
    for prices, message in [({}, "报价"), (stale, "延迟")]:
        with pytest.raises(Issue, match=message), vault.change():
            checklist.reconcile(book, data, prices)
        assert not book.all("snapshot") and len(book.all("observation")) == 2
        assert book.rev == data["rev"] and checklist.packet(book, FEB)["saved"]
    with pytest.raises(Issue, match="延迟"), vault.change():
        checklist.reconcile(book, {**data, "acceptedStale": ["HKD"]}, stale)
    with vault.change():
        ids = checklist.reconcile(book, {**data, "acceptedStale": ["USD"]}, stale)["reports"]
    assert set(ids) == {"main", "edu"}
    assert book.require("snapshot", ids["main"])["net"] == "1800.00"
    assert "USD" in book.require("snapshot", ids["main"])["note"]


def test_conflicting_draft_cannot_be_confirmed_implicitly(book, vault):
    with vault.change():
        pid = account(book, "储蓄")
        checklist.save(book, dict(on=FEB, items={pid: "120"}), draft=True)
    with vault.change():
        ledger.record_balance(book, dict(id=pid, on=FEB, value="145"))
    with pytest.raises(Issue, match="草稿"):
        checklist.preview(book, dict(rev=book.rev, on=FEB, items={}), {})
    assert ledger.valuation(book, FEB)["net"] == "145.00"
    assert checklist.packet(book, FEB)["conflicts"] and not book.all("snapshot")
