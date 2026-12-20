"""Regression coverage for dated balances and the independent major-change journal."""

from io import BytesIO

import pytest
from openpyxl import load_workbook

from worthline import exports, ledger, migration, reports, template
from worthline.common import Issue

JAN = "2025-01-31"
FEB = "2025-02-28"
MAR = "2025-03-31"


def account(book, name, category, amount, /, **fields):
    return ledger.position(
        book, dict(on=JAN, name=name, category=category, value=amount, unit="CNY", **fields)
    )


def test_dated_updates_with_cards_debts_and_shares(book, vault):
    with vault.change():
        card = account(book, "Card Vault", "球星卡", 30000, share=20)
        account(book, "预留", "活期", 1000, use="球星卡专款")
        account(book, "存款", "活期", 2000, book="edu")
        account(book, "卡账单", "信用卡", 400)
        loan = account(book, "房贷", "借款", 6000)
        account(book, "装修", "应付", 600)
    old = ledger.valuation(book, JAN, "family")
    assert (old["assets"], old["debts"], old["net"]) == ("33000.00", "7000.00", "26000.00")
    assert ledger.valuation(book, JAN, "main")["cash"] == "0.00"
    with vault.change():
        ledger.record_balance(book, dict(id=card["id"], value="32000.23", on=MAR, name="ignored"))
        ledger.record_balance(book, dict(id=loan["id"], value="5000", on=MAR))
    with vault.change():
        ledger.record_balance(book, dict(id=card["id"], value="31000", on=FEB))
    assert ledger.valuation(book, JAN, "family") == old
    assert ledger.valuation(book, FEB, "family")["net"] == "27000.00"
    assert ledger.valuation(book, MAR, "family")["net"] == "29000.23"
    assert ledger.valuation(book, MAR, "main")["net"] == "27000.23"
    assert ledger.valuation(book, MAR, "edu")["net"] == "8400.05"
    special = reports.special_assets(book, MAR)
    assert special["educationTotal"] == ledger.valuation(book, MAR, "edu")["net"]
    assert special["cardTotal"] == "32000.23"
    assert special["reservedTotal"] == "1000.00"
    assert book.require("position", card["id"]) == card
    assert not book.all("metadata_history") and not book.all("event") and not book.all("change")
    with vault.change():
        ledger.record_balance(book, dict(id=loan["id"], value="0", on=MAR))
        ledger.close_position(book, loan["id"])
    assert ledger.valuation(book, MAR, "family")["debts"] == "1000.00"
    for key, value, on in [(loan["id"], 1, MAR), (card["id"], -1, FEB), (card["id"], 1, "2024-01-01")]:
        with pytest.raises(Issue), vault.change():
            ledger.record_balance(book, dict(id=key, value=value, on=on))


def test_journal_without_accounts_uses_exact_money_and_explicit_scope(book):
    for owner, on, typ, amount in (
        ("main", FEB, "收入", "9007199254740993.11"),
        ("edu", JAN, "收入", "1.01"),
        ("main", JAN, "支出", "2.22"),
        ("edu", FEB, "买入", "9.03"),
        ("main", FEB, "还款", "0.01"),
    ):
        ledger.add_event(book, dict(book=owner, on=on, type=typ, amount=amount))
    summary = reports.major_changes(book, "family")
    assert summary["increase"] == "9007199254740994.12"
    assert summary["decrease"] == "2.22"
    assert summary["net"] == "9007199254740991.90"
    assert summary["internal"] == "9.04"
    assert summary["groups"][0]["count"] == 2
    assert summary["groups"][0]["amount"] == summary["increase"]
    assert reports.major_changes(book, "main", JAN, JAN)["net"] == "-2.22"
    assert reports.major_changes(book, "edu", JAN, FEB)["net"] == "1.01"
    assert reports.major_changes(book, "edu", FEB, FEB)["net"] == "0.00"
    assert not ledger.valuation(book, MAR, "family")["lines"]
    assert not book.all("event") and not book.all("observation")
    with pytest.raises(Issue):
        reports.major_changes(book, "main", FEB, JAN)
    with pytest.raises(Issue):
        reports.major_changes(book, "other")


@pytest.mark.parametrize(
    "invalid",
    [
        {"amount": 0},
        {"amount": "-5"},
        {"amount": "0.005"},
        {"amount": "nan"},
        {"book": "family"},
        {"unit": "USD"},
        {"type": "未知"},
        {"direction": "入账"},
        {"on": "2199-01-01"},
        {"note": "a" * 501},
    ],
)
def test_journal_rejects_invalid_entries(book, invalid):
    with pytest.raises(Issue):
        ledger.add_event(book, {"on": JAN, "amount": "1.20", "type": "收入", **invalid})
    assert not book.all("change")


def test_legacy_postings_and_snapshots_are_isolated(book, vault):
    with vault.change():
        bank = account(book, "余额", "活期", 500)
        old = book.put(
            "event",
            dict(
                type="收入",
                on=FEB,
                src="",
                dst=bank["id"],
                seq=1,
                amount="20",
                received="20",
                fee="0",
                included=False,
                cny="20",
                feeCny="0",
            ),
        )
    with vault.change():
        frozen = reports.freeze(
            book, dict(on=FEB, scope="main", kind="month", items={bank["id"]: {"mode": "keep"}})
        )
    assert frozen["net"] == "520.00"
    original = ledger.valuation(book, MAR)
    assert not reports.major_changes(book, "family")["rows"]
    with vault.change():
        row = ledger.add_event(
            book, dict(on=FEB, type="支出", amount="8000", src=bank["id"], pending=True)
        )
        assert "src" not in row and "pending" not in row
        assert ledger.valuation(book, MAR) == original
    with vault.change():
        row = ledger.update_event(book, {**row, "action": "edit", "amount": "30", "direction": "增加"})
    assert reports.major_changes(book, "main")["net"] == "30.00"
    assert ledger.valuation(book, MAR) == original
    with vault.change():
        current = reports.freeze(
            book, dict(on=MAR, scope="main", kind="month", items={bank["id"]: {"mode": "keep"}})
        )
    change = reports.compare(frozen, current)
    assert current["events"] == [old]
    assert change["total"] == "0.00" and not change["events"]
    with vault.change():
        ledger.update_event(book, dict(id=row["id"], action="void", reason="重复"))
    assert reports.major_changes(book, "family")["net"] == "0.00"
    assert book.all("event") == [old]
    assert book.all("snapshot") == [frozen, current]
    for key in [old["id"], row["id"]]:
        with pytest.raises(Issue):
            ledger.update_event(book, dict(id=key, action="void", reason="测试"))
    with pytest.raises(Issue):
        ledger.settle_legacy(book, dict(id=row["id"], on=MAR))


def test_special_uses_decimal_totals_and_reports_missing_foreign_prices(book):
    account(book, "Card Vault", "球星卡", "9007199254740993.11")
    account(book, "球星卡账户 2", "球星卡", "1.23")
    assert reports.special_assets(book, JAN)["cardTotal"] == "9007199254740994.34"
    ledger.position(book, dict(name="海外", category="球星卡", value=1000, unit="USD", on=JAN))
    assert reports.special_assets(book, JAN)["cardTotal"] is None


def test_card_template_match_and_journal_exports(book):
    for document in [template.blueprint(), exports.blank()]:
        sheet = load_workbook(BytesIO(document))["持仓"]
        cards = [r for r in sheet.values if r[1] == "球星卡"]
        assert len(cards) == 1 and cards[0][0] == "Card Vault" and not cards[0][3]
    old = account(book, "球星卡收藏", "球星卡", 5100)
    csv = "账户名称,分类,单位,余额或数量\nCard Vault,球星卡,CNY,5000\n"
    match = migration.preview(book, "cards.csv", csv.encode())["rows"][0]
    assert match["match"] == old["id"] and not match["include"]
    row = ledger.add_event(book, dict(on=FEB, type="收入", amount="971.59", note="=secret"))
    ledger.add_event(book, dict(on=FEB, type="收入", amount="300", book="edu"))
    discarded = ledger.add_event(book, dict(on=FEB, type="费用", amount="9.99"))
    ledger.update_event(book, dict(id=discarded["id"], action="void", reason="撤销"))
    rows = book.all("change")
    view = ledger.valuation(book, FEB)
    masked = exports.tables(view, [], True, changes=rows)["重大资产变动"]
    assert len(masked) == 2 and row["amount"] not in str(masked) and "secret" not in str(masked)
    full = exports.tables(view, [], False, changes=rows)
    exported = load_workbook(BytesIO(exports.workbook(full)))["重大资产变动"]
    assert exported.max_row == 2
    assert exported["E2"].value == row["amount"] and exported["F2"].data_type == "s"
    assert "重大资产变动" not in exports.tables(view, [], False, changes=None)
