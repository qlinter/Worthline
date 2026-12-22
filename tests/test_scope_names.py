"""Book labels, old template compatibility and duplicate allocation safeguards."""

from io import BytesIO

import pytest
from openpyxl import load_workbook

from worthline import accounts, exports, ledger, migration
from worthline.common import Issue

ON = "2025-06-30"


@pytest.mark.parametrize(
    ("personal", "education", "column", "purpose"),
    [
        ("个人", "教育基金", "教育基金比例", "教育基金"),
        ("个人主账", "教育金", "教育金比例", "教育金"),
        ("main", "edu", "教育金比例", "教育金"),
    ],
)
def test_scope_labels_round_trip(book, personal, education, column, purpose):
    data = (
        f"账户名称,分类,单位,余额或数量,账本,用途,{column}\n"
        f"活期余额,活期,CNY,10000,{personal},自由,20\n"
        f"专款,活期,CNY,500,{personal},{purpose},\n"
        f"独立存款,活期,CNY,1000,{education},自由,\n"
    ).encode()
    preview = migration.preview(book, "scope.csv", data)
    choices = {r["source"]: {} for r in preview["rows"]}
    migration.commit(book, preview, {"on": ON, "choices": choices})
    assert accounts.SCOPES == {"main": "个人", "edu": "教育基金", "family": "合并"}
    for scope, net in [("main", "10500.00"), ("edu", "3500.00"), ("family", "11500.00")]:
        view = ledger.valuation(book, ON, scope)
        assert view["net"] == net
        assert view["cash"] == ("0.00" if scope == "edu" else "8000.00")
        tables = exports.tables(view, [], False)
        assert tables["总览"][1][0] == accounts.SCOPES[scope]
        rows = tables["持仓"]
        assert rows[0][8] == "教育基金比例" and rows[2][7:9] == ["教育基金", "100"]
        if scope == "edu":
            assert rows[1][-2] == "教育基金份额"
        if scope == "family":
            assert [row[4] for row in rows[1:]] == ["个人", "个人", "教育基金"]
            parsed = migration.parse_file("all.xlsx", exports.workbook(tables))
            assert [r["share"] for r in parsed["rows"]] == ["20", "100", "0"]


@pytest.mark.parametrize("sheet_index", [0, 1])
def test_template_dropdowns_and_titles(legacy_sheets, sheet_index):
    wb = load_workbook(BytesIO(legacy_sheets[sheet_index]))
    sheet = wb["持仓"]
    assert sheet["I1"].value == "教育基金比例"
    assert {r[4] for r in sheet.iter_rows(min_row=2, values_only=True) if r[0]} == {"个人", "教育基金"}
    options = {str(d.sqref)[0]: d.formula1 for d in sheet.data_validations.dataValidation}
    assert options["E"] == '"个人,教育基金"'
    assert options["H"] == '"自由,受限,教育基金"'
    for ws in wb:
        for row in ws.values:
            assert not any(old in str(row) for old in ("个人主账", "教育金", "家庭合并"))
    wb.close()


def test_combined_is_not_an_account_and_conflicting_columns_are_rejected():
    columns = "账户名称,分类,单位,余额或数量,账本"
    with pytest.raises(Issue, match="账本无效"):
        migration.parse_file("all.csv", f"{columns}\n现金,活期,CNY,123,合并".encode())
    with pytest.raises(Issue, match="重复"):
        migration.parse_file(
            "two.csv", f"{columns},教育金比例,教育基金比例\n现金,活期,CNY,123,个人,10,20".encode()
        )


def test_template_rename_requires_explicit_selection_and_preserves_account(book):
    previous = ledger.position(
        book, dict(name="教育金 · 证券一", category="证券基金", value=100, on=ON, unit="CNY", book="edu")
    )
    data = (
        "账户名称,分类,单位,余额或数量,账本\n"
        "教育基金 · 证券一,证券基金,CNY,120,教育基金\n"
        "教育基金 · 自定义,证券基金,CNY,80,教育基金\n"
    ).encode()
    doc = migration.preview(book, "accounts.csv", data)
    matched, fresh = doc["rows"]
    assert not matched["include"] and matched["match"] == previous["id"]
    assert fresh["include"] and "match" not in fresh
    migration.commit(book, doc, {"on": "2025-07-01", "choices": {matched["source"]: {}}})
    assert book.all("position") == [previous]
    assert ledger.valuation(book, "2025-07-01", "edu")["net"] == "120.00"


def test_old_purpose_in_a_frozen_report_is_displayed_without_rewriting(book):
    fields = dict(name="我的教育金", note="原名教育金", category="活期", value=500, unit="CNY", on=ON)
    p = ledger.position(book, {**fields, "use": "教育基金"})
    book.put("position", {**p, "use": "教育金"})
    view = ledger.valuation(book, ON)
    assert view["lines"][0]["use"] == "教育基金"
    view["lines"][0]["use"] = "教育金"
    row = exports.tables(view, [], False)["持仓"][1]
    assert (row[0], row[7], row[10]) == ("我的教育金", "教育基金", "原名教育金")
    assert view["lines"][0]["use"] == book.require("position", p["id"])["use"] == "教育金"
