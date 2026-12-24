"""Monthly spending is a separate memo, including when the book has no accounts."""

from io import BytesIO

import pytest
from openpyxl import load_workbook

from worthline import card_budget as cards
from worthline import exports, ledger, reports, specials
from worthline.common import Issue
from worthline.store import Vault

END = "2025-01-31"


def test_totals_replace_each_month_and_recalculate_after_edits(book):
    assert not cards.summary(book, END)["rows"]
    cards.save(book, dict(month="2025-01", budget="1000.00", spent=400))
    cards.save(book, dict(month="2024-12", budget="500", spent="1000"))
    cards.save(book, dict(month="2025-01", spent=800))
    result = cards.summary(book, END)
    assert [r["month"] for r in result["rows"]] == ["2025-01", "2024-12"]
    assert result["rows"][0]["budget"] == "1000.00"
    assert result["rows"][0]["over"] == "0.00"
    assert result["rows"][0]["surplus"] == "200.00"
    assert result["totalBudget"] == "1500.00" and result["totalSpent"] == "1800.00"
    assert (result["totalOver"], result["totalSurplus"], result["net"]) == ("500.00", "200.00", "300.00")
    assert cards.summary(book, "2024-12-31")["net"] == "500.00"
    cards.save(book, dict(month="2024-12", spent="699.99"))
    assert cards.summary(book, END)["net"] == "-0.01"
    cards.save(book, dict(month="2025-01", spent="1000.01"))
    assert cards.summary(book, END)["totalOver"] == "200.00"
    with pytest.raises(Issue):
        cards.remove(book, dict(month="2025-01"))
    cards.remove(book, dict(month="2025-01", confirm=True))
    assert cards.summary(book, END)["totalOver"] == "199.99"
    with pytest.raises(Issue):
        cards.remove(book, dict(month="2025-01", confirm=True))


def test_base_applies_once_and_is_private_to_a_budget(book, vault, monkeypatch):
    on = "2025-02-28"
    monkeypatch.setattr(cards, "today", lambda: on)
    month = on[:7]
    other = specials.manage(book, dict(name="其他预算", kind="budget"), ledger.category_options(book))[
        "id"
    ]

    def adjust(base):
        cards.set_over_base(book, dict(month=month, overBase=base))

    def summary():
        return cards.summary(book, on)

    for invalid in [None, "", "  ", "0.001", "-0.001", "NaN", "1,000", "1e22", False]:
        with pytest.raises(Issue):
            adjust(invalid)
    with pytest.raises(Issue, match="月份"):
        cards.set_over_base(book, dict(month="1999-01", overBase="5"))
    with pytest.raises(Issue, match="总超支"):
        cards.set_over_base(book, dict(month=month, overBase="5", totalOver="99"))
    assert not book.all("budget_adjustment")
    adjust("15.25")
    assert summary()["totalOver"] == "15.25" and not summary()["rows"]
    cards.save(book, dict(month=month, budget=1000, spent=1500))
    original = summary()["rows"]
    adjust("+100")
    adjust("100")
    assert summary()["rows"] == original and summary()["totalOver"] == "600.00"
    assert cards.summary(book, on, other)["totalOver"] == "0.00"
    assert cards.summary(book, END)["totalOver"] == "0.00"
    cards.save(book, dict(month=month, spent="1550"))
    assert summary()["totalOver"] == summary()["net"] == "650.00"
    assert summary()["calculatedOver"] == "550.00" and summary()["overBase"] == "100.00"
    for masked in [True, False]:
        stats = dict(exports.card_budget_tables(summary(), masked=masked)["累计统计"])
        assert stats["超支基数（元）"] == ("已隐藏" if masked else "100.00")
        assert stats["总超支（元）"] == ("已隐藏" if masked else "650.00")
    backup = Vault.load(None, vault.bytes("synthetic-password"), "synthetic-password", vault.username)
    try:
        assert cards.summary(backup.ledger, on) == summary()
    finally:
        backup.close()
    adjust("-550.01")
    assert summary()["totalOver"] == "0.00" and summary()["overBase"] == "-550.01"
    cards.save(book, dict(month="2025-01", budget="20", spent="20.05"))
    assert summary()["totalOver"] == "0.04"
    cards.remove(book, dict(month="2025-01", confirm=True))
    assert summary()["totalOver"] == "0.00"
    adjust("-0.00")
    assert summary()["totalOver"] == "550.00" and summary()["overBase"] is None
    assert not book.all("budget_adjustment")


def test_legacy_difference_is_the_opening_base_and_not_a_replacement_total(book, monkeypatch):
    monkeypatch.setattr(cards, "today", lambda: END)
    cards.save(book, dict(month="2024-12", budget=500, spent=1000))
    cards.save(book, dict(month="2025-01", budget=1000, spent=800))
    book.put("budget_adjustment", dict(month="2025-01", delta="-100.01", updated=END), key="cards")
    prior = cards.summary(book, "2024-12-31")
    assert prior["overBase"] is None and prior["totalOver"] == "500.00"
    result = cards.summary(book, END)
    assert result["overBase"] == "-100.01"
    assert result["totalOver"] == "399.99" and result["net"] == "199.99"
    assert cards.summary(book, "2026-12-31")["totalOver"] == "399.99"
    cards.set_over_base(book, dict(month="2025-01", overBase="9007199254740993.11"))
    assert cards.summary(book, END)["totalOver"] == "9007199254741493.11"


def test_blank_is_not_zero_and_amounts_are_exact(book):
    cards.save(book, dict(month="2024-08", budget=500, spent=""))
    cards.save(book, dict(month="2024-09", spent="30"))
    cards.save(book, dict(month="2024-10", budget=0, spent="0.10"))
    cards.save(book, dict(month="2024-11", budget="0.11", spent=0))
    cards.save(book, dict(month="2024-12", budget="9007199254740993.11", spent="9007199254740993.12"))
    empty = cards.summary(book, "2024-09-01")
    assert empty["complete"] == 0
    assert empty["totalBudget"] == empty["totalSpent"] == "0.00"
    assert all(r["over"] is None and r["surplus"] is None for r in empty["rows"])
    result = cards.summary(book, END)
    assert result["complete"] == 3
    assert (result["totalOver"], result["totalSurplus"], result["net"]) == ("0.11", "0.11", "0.00")
    cards.save(book, dict(month="2024-10", spent=""))
    assert cards.summary(book, END)["net"] == "-0.10"
    assert not book.all("position") and not book.all("change")


@pytest.mark.parametrize(
    "bad",
    [
        dict(month="2024-1"),
        dict(month="2024-00"),
        dict(month="2025-13"),
        dict(month="2199-11"),
        dict(month=""),
        dict(month=None),
        dict(budget="-1"),
        dict(spent="-0.01"),
        dict(spent="0.001"),
        dict(budget="NaN"),
        dict(spent="inf"),
        dict(spent=True),
        dict(note="卡" * 201),
        dict(budget="", spent=" "),
        dict(budget=None, spent=None),
    ],
)
def test_invalid_month_or_money_cannot_replace_existing_totals(book, vault, bad):
    original = dict(month="2024-01", budget="1000", spent="28")
    cards.save(book, original)
    before = cards.summary(book, END)
    with pytest.raises(Issue), vault.change("save"):
        cards.save(book, {**original, **bad})
    assert cards.summary(book, END) == before


def test_independent_of_balances_reports_projections_and_old_budget(book, vault):
    with vault.change():
        book.put("settings", {"budget": "35000"}, key="app")
        for name, cat, value, use in [
            ("Card Vault", "球星卡", 30000, "自由"),
            ("专款", "活期", 2000, "受限"),
            ("应还", "信用卡", 1000, "自由"),
        ]:
            ledger.position(book, dict(on=END, unit="CNY", name=name, category=cat, value=value, use=use))
        items = {p["id"]: {"mode": "keep"} for p in book.all("position")}
        reports.freeze(book, dict(on=END, kind="month", scope="family", items=items))
        reports.record_estimate(book, END)
    assert cards.summary(book, END)["rows"] == []

    def financial_state():
        views = [ledger.valuation(book, END, scope) for scope in ("main", "edu", "family")]
        return [
            views,
            [reports.liquidity(view, book.all("plan")) for view in views],
            reports.special_assets(book, END),
            reports.major_changes(book, "family"),
            reports.catalog(book),
            exports.tables(views[-1], [], masked=False),
            *(
                book.all(k)
                for k in ("snapshot", "estimate", "settings", "observation", "position", "event", "plan")
            ),
        ]

    before = financial_state()
    with vault.change("预算"):
        cards.save(book, dict(month="2025-01", budget="10", spent="32.17", note="=消费明细"))
    assert financial_state() == before
    blob = vault.bytes("independent-backup")
    restored = Vault.load(None, blob, "independent-backup", vault.username)
    try:
        assert restored.ledger.counts()["card_budget"] == 1
        assert cards.summary(restored.ledger, END) == cards.summary(book, END)
        assert restored.ledger.require("settings", "app")["budget"] == "35000"
    finally:
        restored.close()
    with vault.change("删除"):
        cards.remove(book, dict(month="2025-01", confirm=True))
    assert financial_state() == before


def test_standalone_export_is_masked_and_never_exposes_formula(book):
    cards.save(book, dict(month="2025-01", budget="2345.10", spent="3789.56", note="=HIDDEN()"))
    cards.save(book, dict(month="2024-11", spent="123"))
    data = cards.summary(book, END)
    masked = str(exports.card_budget_tables(data, masked=True))
    assert all(x not in masked for x in ("2345.10", "3789.56", "1444.46", "123.00", "HIDDEN"))
    result = load_workbook(BytesIO(exports.workbook(exports.card_budget_tables(data, masked=False))))
    assert result.sheetnames == ["球星卡月度记录", "累计统计"]
    assert result.worksheets[0]["F2"].data_type == "s"
    assert result.worksheets[0]["F2"].value == "'=HIDDEN()"
    assert result.worksheets[0]["D2"].value == "1444.46"
    assert result.worksheets[0]["D3"].value is None
    assert result.worksheets[1]["B6"].value == "1444.46"
    result.close()
