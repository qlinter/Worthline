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
