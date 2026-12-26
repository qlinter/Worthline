"""Round trips with synthetic account metadata, precision, old templates and duplicate protections."""

from io import BytesIO
from zipfile import ZipFile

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


@pytest.mark.parametrize("current", [True, False])
@pytest.mark.parametrize("exact", ["0.123456789123456789", "9007199254740993.21", "123.45"])
def test_numeric_quantity_keeps_the_digits_stored_by_a_spreadsheet_writer(book, vault, current, exact):
    if current:
        accounts(book, vault)
        wb = openpyxl.load_workbook(BytesIO(current_sheet.generate(book)))
        wb["当前账户"]["D6"] = 123.45
    else:
        wb = openpyxl.Workbook()
        wb.active.append(["账户名称", "分类", "单位", "余额或数量"])
        wb.active.append(["模拟", "crypto", "BTC", 123.45])
    output = BytesIO()
    with ZipFile(BytesIO(render(wb))) as src, ZipFile(output, "w") as dst:
        for name in src.namelist():
            raw = src.read(name)
            if name.endswith("/sheet1.xml"):
                assert b"<v>123.45</v>" in raw
                raw = raw.replace(b"<v>123.45</v>", f"<v>{exact}</v>".encode())
            dst.writestr(name, raw)
    doc = migration.preview(book, "holdings.xlsx", output.getvalue())
    [row] = doc["rows"]
    assert row["value"] == exact
    if not current:
        wb.active["D2"] = exact
        assert read(wb, book)["rows"][0]["value"] == exact
        csv = f"账户名称,分类,单位,余额或数量\n模拟,crypto,BTC,{exact}"
        assert migration.preview(book, "holdings.csv", csv.encode())["rows"][0]["value"] == exact
    with vault.change():
        migration.commit(
            book, doc, dict(on=today(), confirmBalances=True, choices={row["source"]: {"revise": True}})
        )
    assert book.all("observation")[-1]["value"] == exact


def test_missing_cell_address_cannot_silently_round_a_decimal(book):
    wb = openpyxl.Workbook()
    wb.active.append(["账户名称", "分类", "单位", "余额或数量"])
    wb.active.append(["模拟", "crypto", "BTC", 0.125])
    output = BytesIO()
    with ZipFile(BytesIO(render(wb))) as src, ZipFile(output, "w") as dst:
        for name in src.namelist():
            raw = src.read(name)
            if name.endswith("/sheet1.xml"):
                raw = raw.replace(b'r="D2"', b"").replace(b"<v>0.125</v>", b"<v>0.123456789123456789</v>")
            dst.writestr(name, raw)
    with pytest.raises(Issue, match="原始小数"):
        migration.preview(book, "holdings.xlsx", output.getvalue())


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


def test_duplicate_id_with_a_blank_amount_cannot_hide_another_edit(book, vault):
    accounts(book, vault)
    wb = openpyxl.load_workbook(BytesIO(current_sheet.generate(book)))
    ws = wb["当前账户"]
    ws["D2"] = "200"
    ws.append([c.value for c in ws[2]])
    ws.cell(ws.max_row, 4).value = None
    with pytest.raises(Issue, match="重复"):
        read(wb, book)


def test_shared_category_keeps_per_account_rules_through_sheet_and_backup(book, vault):
    from worthline import insights
    from worthline.store import Vault

    with vault.change():
        for name, days in [("即赎", "0"), ("待核", ""), ("短期", "7")]:
            ledger.position(
                book,
                dict(
                    name=name,
                    category="活期",
                    unit="CNY",
                    on=today(),
                    value=100,
                    share=20,
                    calcRule="理财",
                    redeemDays=days,
                ),
            )
        ledger.rename_rule(book, dict(kind="category", base="理财", name="赎回到账"))
    positions = book.all("position")
    wb = openpyxl.load_workbook(BytesIO(current_sheet.generate(book)))
    for row in range(2, 5):
        wb["当前账户"][f"D{row}"] = "200"
    preview = read(wb, book)
    with vault.change():
        migration.commit(
            book,
            preview,
            dict(on=today(), choices={r["source"]: {} for r in preview["rows"]}, confirmBalances=True),
        )
    other = Vault.load(None, vault.bytes("synthetic-terms"), "synthetic-terms", vault.username)
    try:
        assert other.ledger.all("position") == positions
        assert ledger.rule_names(other.ledger)["category"]["理财"] == "赎回到账"
        view = ledger.valuation(other.ledger, today(), "family")
        assert (view["net"], view["cash"]) == ("600.00", "160.00")
        assert insights.availability(view) == {"30": "320.00", "90": "320.00"}
        assert ledger.valuation(other.ledger, today(), "edu")["net"] == "120.00"
    finally:
        other.close()


@pytest.mark.parametrize("old,new", [("境内", "Onshore"), ("境外", "Offshore"), ("其他", "Others")])
def test_region_labels_legacy_vault_sheet_and_tree(book, vault, old, new):
    from worthline import exports, insights
    from worthline.common import dump
    from worthline.store import Vault

    blank = openpyxl.load_workbook(BytesIO(current_sheet.generate(book)))["持仓"]
    validations = {str(d.sqref): d.formula1 for d in blank.data_validations.dataValidation}
    assert validations["G2:G2001"] == '"Onshore,Offshore,Others"'
    for value in (old, new):
        csv = f"账户名称,分类,单位,余额或数量,地区\n样例,活期,CNY,10,{value}".encode()
        assert migration.preview(book, "regions.csv", csv)["rows"][0]["region"] == new
    with vault.change():
        pos = ledger.position(
            book,
            dict(
                name=old,
                category="活期",
                unit="CNY",
                value=10,
                region=old,
                area=old,
                note=old,
                custody="其他",
                on=today(),
            ),
        )
        assert pos["region"] == new
        book.put("position", {**pos, "region": old})
        old_path = dump([old, old, old])
        book.put("tree", dict(order=[pos["id"]], expanded=[old_path], hideZero=False), key="main")
    other = Vault.load(None, vault.bytes("region-test-pass"), "region-test-pass", vault.username)
    try:
        b = other.ledger
        restored = b.require("position", pos["id"])
        assert restored["region"] == new
        assert restored["area"] == restored["note"] == restored["name"] == old
        assert restored["custody"] == "其他"
        view = ledger.valuation(b, today())
        assert view["net"] == "10.00"
        assert insights.overview(b, view)["tree"] == {"order": [pos["id"]]}
        assert b.require("tree", "main")["expanded"] == [old_path]
        view["lines"][0]["region"] = old
        assert exports.tables(view, [], False)["持仓"][1][6] == new
        wb = openpyxl.load_workbook(BytesIO(current_sheet.generate(b)))
        sheet = wb["当前账户"]
        assert sheet["I2"].value == new
        sheet["I2"] = old
        sheet["D2"] = "20"
        assert read(wb, b)["rows"][0]["value"] == "20"
        sheet["I2"] = "Offshore" if new != "Offshore" else "Onshore"
        with pytest.raises(Issue, match="账户资料"):
            read(wb, b)
    finally:
        other.close()


@pytest.mark.parametrize("heading", ["用途", "资金用途", "资金限制"])
def test_old_purpose_headings_work_in_both_templates(book, vault, heading):
    ids = accounts(book, vault)
    wb = openpyxl.load_workbook(BytesIO(current_sheet.generate(book)))
    ws = wb["当前账户"]
    assert ws["J1"].value == "资金限制"
    ws["J1"] = heading
    ws["D2"] = "251"
    assert read(wb, book)["rows"][0]["match"] == ids[0]
    table = [["账户名称", "分类", "单位", "余额或数量", heading], ["备用", "活期", "CNY", "250", "受限"]]
    assert migration.standardized(iter(table))["rows"][0]["use"] == "受限"
