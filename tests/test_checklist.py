"""Monthly checks use full physical account balances and never require exchange rates."""

import pytest

from worthline import books, checklist, ledger, reports
from worthline.common import Issue, today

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


def test_monthly_reports_share_one_observation_and_only_close_once(book, vault):
    with vault.change():
        shared = account(book, "部分划拨", share="40")
        edu = account(book, "独立教育基金", book="edu", amount=15)
        debt = account(book, "借款", "借款", 30)
        card = account(book, "Card Vault", "球星卡", 400)
        reports.drafts(
            book,
            dict(on=FEB, scope="main", kind="point", items={shared: {"mode": "actual", "value": "111"}}),
        )
        checklist.save(book, dict(on=FEB, items={shared: "200"}), draft=True)
    data = dict(rev=book.rev, on=FEB, items={shared: "200", debt: "0"})
    old = book.all("observation")
    preview = checklist.preview(book, data, {})
    assert {t["scope"]: t["net"] for t in preview["totals"]} == {
        "main": "600.00",
        "edu": "95.00",
        "family": "615.00",
    }
    assert book.all("observation") == old and not book.all("snapshot")
    assert checklist.packet(book, FEB)["saved"]
    with vault.change():
        ids = checklist.reconcile(book, {**data, "confirm": True}, {})["reports"]
    assert len(book.all("observation")) == len(old) + 4
    assert checklist.progress(book, FEB) == {"count": 4, "checked": 4, "drafts": []}
    assert reports.get_draft(book, "main", FEB, "point")["items"][shared]["value"] == "111"
    first = book.require("snapshot", ids["family"])
    assert first["on"] == FEB and first["period"] == reports.period_key("family", FEB, "month")
    assert first["net"] == "615.00" and first["version"] == 1
    assert {r["position"]: r["delta"] for r in first["diff"]} == {
        shared: "100",
        edu: "0",
        debt: "-30",
        card: "0",
    }
    assert not book.all("card_budget") and not book.all("change")
    with pytest.raises(Issue, match="该月已完成"), vault.change():
        checklist.reconcile(book, dict(on=FEB, items={shared: "250"}, confirm=True), {})
    with pytest.raises(Issue, match="月末"):
        checklist.preview(book, dict(rev=book.rev, on="2025-02-14", items={}), {})
    assert book.require("snapshot", ids["family"]) == first
    assert sum(s["current"] for s in reports.catalog(book)) == 3
    assert ledger.valuation(book, FEB, "family")["net"] == "615.00"


def test_monthly_preview_reads_accounts_once_before_and_after_applying_edits(book, monkeypatch):
    pid = account(book, "待核对", share="25")
    original = book.all
    reads = []

    def count(kind):
        reads.append(kind)
        return original(kind)

    monkeypatch.setattr(book, "all", count)
    proposed = checklist.preview(book, dict(rev=book.rev, on=FEB, items={pid: "80"}), {})
    assert reads.count("observation") == reads.count("position") == 2
    assert {r["scope"]: r["net"] for r in proposed["totals"]} == {
        "main": "80.00",
        "family": "80.00",
        "edu": "20.00",
    }
    assert ledger.valuation(book, FEB)["net"] == "100.00"


def test_monthly_missing_and_delayed_quotes_do_not_partially_post(book, vault):
    with vault.change():
        pid = account(book, "外币", unit="USD")
        account(book, "独立待核", book="edu", pendingOwner=True)
        checklist.save(book, dict(on=FEB, items={pid: "250"}), draft=True)
    data = dict(on=FEB, rev=book.rev, items={pid: "250"}, confirm=True)
    view = checklist.preview(book, data, {})
    assert view["missing"] == ["USD"]
    assert {v["scope"]: v["net"] for v in view["totals"]} == {
        "main": None,
        "edu": "100.00",
        "family": None,
    }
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
    assert set(ids) == {"main", "edu", "family"}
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


@pytest.mark.parametrize(
    "unit,prices", [("CNY", {}), ("USD", {}), ("USD", {"USD": {"price": "7", "stale": True}})]
)
def test_removed_book_is_listed_but_its_unreported_quote_cannot_block_closing(book, vault, unit, prices):
    with vault.change():
        account(book, "当前", amount=50)
        owner = books.manage(book, dict(name="过往账本"))["id"]
        old = account(book, "旧账户", book=owner, amount=200, unit=unit)
        prior = reports.freeze(
            book,
            dict(scope=owner, kind="month", on=JAN, items={old: {"mode": "keep"}}),
            prices={"USD": {"price": "7", "stale": False}},
        )
        ledger.record_balance(book, dict(id=old, on=today(), value=0))
        ledger.close_position(book, old)
        books.manage(book, dict(id=owner, remove=True))
    data = dict(on=FEB, rev=book.rev, items={}, confirm=True)
    preview = checklist.preview(book, data, prices)
    assert preview["closed"] == [] and preview["missing"] == preview["stale"] == []
    assert preview["history"] == [
        dict(id=old, name="旧账户", book=owner, unit=unit, base="200", reports=[])
    ]
    assert all(c["id"] != old for c in preview["checks"])
    assert {x["scope"]: x["net"] for x in preview["totals"]} == {"main": "50.00", "family": "50.00"}
    with vault.change():
        result = checklist.reconcile(book, data, prices)
    assert set(result["reports"]) == {"main", "family"}
    for key in result["reports"].values():
        report = book.require("snapshot", key)
        assert report["net"] == "50.00" and not report["issues"] and not report["note"]
        assert old not in {p["id"] for p in report["lines"]}
    assert book.require("snapshot", prior["id"]) == prior


def test_closed_history_lists_only_participating_reports_and_keeps_their_quote_checks(book, vault):
    with vault.change():
        account(book, "活期", amount=50)
        owner = books.manage(book, dict(name="单列", included=False))["id"]
        old = account(book, "单列存款", book=owner, unit="USD", amount=200, share="25")
        ledger.record_balance(book, dict(id=old, on=today(), value=0))
        ledger.close_position(book, old)
        ledger.remove_closed(book, dict(id=old, confirm=True))
    data = dict(on=FEB, rev=book.rev, items={}, confirm=True)
    preview = checklist.preview(book, data, {})
    assert preview["closed"] == ["单列存款"] and preview["missing"] == ["USD"]
    assert preview["history"][0]["reports"] == [
        dict(scope="edu", percent="25"),
        dict(scope=owner, percent="100"),
    ]
    with pytest.raises(Issue, match="补齐报价"), vault.change():
        checklist.reconcile(book, data, {})
    prices = {"USD": {"price": "7", "stale": True}}
    assert checklist.preview(book, data, prices)["stale"] == ["USD"]
    with pytest.raises(Issue, match="延迟"), vault.change():
        checklist.reconcile(book, data, prices)
    with vault.change():
        books.manage(book, dict(id=owner, remove=True))
    data["rev"] = book.rev
    preview = checklist.preview(book, data, prices)
    assert preview["history"][0]["reports"] == [dict(scope="edu", percent="25")]
    assert preview["stale"] == ["USD"]
    with vault.change():
        ids = checklist.reconcile(book, {**data, "acceptedStale": ["USD"]}, prices)["reports"]
    assert set(ids) == {"main", "family", "edu"}
    assert book.require("snapshot", ids["edu"])["net"] == "350.00"
    assert book.require("snapshot", ids["family"])["net"] == "50.00"
    assert "USD" in book.require("snapshot", ids["edu"])["note"]
    assert not book.require("snapshot", ids["family"])["note"]


def test_history_only_month_can_be_confirmed_but_cannot_create_an_empty_statement(book, vault):
    with vault.change():
        owner = books.manage(book, dict(name="旧储蓄"))["id"]
        old = account(book, "历史存款", book=owner, amount=200)
        ledger.record_balance(book, dict(id=old, on=today(), value=0))
        ledger.close_position(book, old)
        ledger.remove_closed(book, dict(id=old, confirm=True))
    original = book.all("observation")
    data = dict(on=FEB, items={}, confirm=True, rev=book.rev)
    assert checklist.packet(book, FEB)["historyOnly"]
    assert checklist.preview(book, data, {})["closed"] == ["历史存款"]
    with vault.change():
        ids = checklist.reconcile(book, data, {})["reports"]
    assert book.require("snapshot", ids["family"])["net"] == "200.00"
    with vault.change():
        books.manage(book, dict(id=owner, remove=True))
    data.update(on=MAR, rev=book.rev)
    preview = checklist.preview(book, data, {})
    assert not preview["totals"] and not preview["history"][0]["reports"]
    with pytest.raises(Issue, match="没有可计入"), vault.change():
        checklist.reconcile(book, data, {})
    assert book.all("observation") == original
    assert {s["id"] for s in book.all("snapshot")} == set(ids.values())
    with pytest.raises(Issue, match="没有可对账"):
        checklist.preview(book, dict(data, on="2023-12-31"), {})
