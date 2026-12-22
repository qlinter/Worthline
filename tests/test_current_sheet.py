"""Round trips with synthetic account metadata, precision, old templates and duplicate protections."""

from io import BytesIO

import openpyxl
import pytest

from worthline import current_sheet, ledger, migration
from worthline.common import Issue, today


def render(wb):
    out = BytesIO()
    wb.save(out)
    return out.getvalue()


def read(wb, book):
    return migration.preview(book, "accounts.xlsx", render(wb))


def accounts(book, vault):
    with vault.change():

        def add(name, category, unit, value, **other):
            return ledger.position(
                book, dict(name=name, category=category, unit=unit, value=value, on=today(), **other)
            )["id"]

        ids = [
            add("现金", "活期", "CNY", "125.50", institution="合成机构", share="20", note="备注不外发"),
            add("教育基金", "活期", "USD", 10, book="edu"),
            add("卡估值", "球星卡", "CNY", "6550"),
            add("信用卡", "信用卡", "CNY", 600),
            add("=禁止公式", "数字资产", "BTC", "0.000001234567890123456789", network="BTC"),
        ]
        ledger.close_position(book, add("已关闭", "现金", "CNY", 0))
        book.put("card_budget", {"budget": "6666666", "month": today()[:7]})
    return ids


def test_current_accounts_round_trip_updates_one_physical_balance_and_can_undo(book, vault):
    ids = accounts(book, vault)
    wb = openpyxl.load_workbook(BytesIO(current_sheet.generate(book)))
    sheet = wb["当前账户"]
    assert sheet.max_row == 6 and sheet.column_dimensions["P"].hidden
    assert [c.value for c in sheet["D"][1:]] == [
        "125.5",
        "10",
        "6550",
        "600",
        "0.000001234567890123456789",
    ]
    assert sheet["E3"].value == "教育基金" and sheet["K2"].value == "20"
    assert sheet["H2"].value == today() and sheet["F2"].value == "合成机构"
    assert not any(c.data_type == "f" for row in sheet for c in row)
    assert not any(c.value in ("备注不外发", "6666666", "已关闭") for row in sheet for c in row)
    assert not read(wb, book)["rows"]
    sheet["D2"] = "345.89"
    sheet["D3"] = None
    sheet["D4"] = 6550.0
    sheet["D5"] = 0
    sheet["D6"] = "0.000000000000000001"
    # Re-saving the workbook can change ZIP timestamps. Re-import the exact same bytes.
    uploaded = render(wb)
    preview = migration.preview(book, "accounts.xlsx", uploaded)
    assert [r["match"] for r in preview["rows"]] == [ids[0], ids[3], ids[4]]
    assert preview["rows"][0]["prior"] == "125.5"
    assert all(r["include"] for r in preview["rows"])
    originals = book.all("position")
    req = dict(on=today(), choices={r["source"]: {"name": "no", "unit": "HKD"} for r in preview["rows"]})
    with pytest.raises(Issue, match="请确认"), vault.change():
        migration.commit(book, preview, req)
    with vault.change():
        result = migration.commit(book, preview, {**req, "confirmBalances": True})
    assert result["count"] == 3
    assert book.all("position") == originals
    assert book.all("import")[0]["added"] == []
    assert [str(ledger.balance(book, p, today())) for p in ids[:4]] == ["345.89", "10", "6550", "0"]
    assert ledger.balance(book, ids[4], today()) == ledger.D("0.000000000000000001")
    assert migration.preview(book, "renamed.xlsx", uploaded)["duplicate"] == result["id"]
    with vault.change():
        migration.undo(book, result["id"])
    assert str(ledger.balance(book, ids[0], today())) == "125.5"
    assert len(book.all("position")) == len(originals)


def test_blank_account_sheet_contains_no_demo_holdings(book, vault):
    wb = openpyxl.load_workbook(BytesIO(current_sheet.generate(book)))
    sheet = wb["持仓"]
    assert [c.value for c in sheet[1]] == list(migration.COLS)
    assert not [c.value for row in sheet.iter_rows(min_row=2) for c in row if c.value is not None]
    sheet["A2"], sheet["B2"], sheet["C2"], sheet["D2"] = "工资", "活期", "CNY", 0
    doc = read(wb, book)
    assert doc["format"] == "standard" and len(doc["rows"]) == 1
    with vault.change():
        migration.commit(book, doc, dict(choices={doc["rows"][0]["source"]: {}}, on=today()))
    assert current_sheet.active(book)


def test_sheet_rejects_changed_source_and_non_numeric_input(book, vault):
    ids = accounts(book, vault)
    data = current_sheet.generate(book)
    for cell, value in (
        ("A2", "换名"),
        ("E2", "教育基金"),
        ("N2", "missing"),
        ("P2", "99"),
        ("D2", -1),
        ("D2", "=SUM(1,3)"),
    ):
        wb = openpyxl.load_workbook(BytesIO(data))
        sheet = wb["当前账户"]
        sheet["D2"] = "200"
        sheet[cell] = value
        with pytest.raises(Issue):
            read(wb, book)
    wb = openpyxl.load_workbook(BytesIO(data))
    sheet = wb["当前账户"]
    sheet["D2"] = "200"
    doc = read(wb, book)
    with vault.change():
        ledger.record_balance(book, dict(id=ids[0], value="321", on=today()))
    with pytest.raises(Issue, match="参考余额已变"):
        read(wb, book)
    with pytest.raises(Issue, match="账本已改变"), vault.change():
        migration.commit(
            book, doc, dict(on=today(), choices={doc["rows"][0]["source"]: {}}, confirmBalances=True)
        )
    assert ledger.balance(book, ids[0], today()) == 321


def test_sorting_rows_does_not_redirect_updates(book, vault):
    ids = accounts(book, vault)
    wb = openpyxl.load_workbook(BytesIO(current_sheet.generate(book)))
    ws = wb["当前账户"]
    for left, right in zip(ws[2], ws[3], strict=True):
        left.value, right.value = right.value, left.value
    ws["D2"] = "1.56"
    assert read(wb, book)["rows"][0]["match"] == ids[1]
    ws.append([c.value for c in ws[2]])
    with pytest.raises(Issue, match="重复"):
        read(wb, book)
