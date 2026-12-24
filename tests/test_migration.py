"""The two-sheet fixture is synthetic. No customer records are accessed."""

from io import BytesIO
from xml.etree import ElementTree as ET
from zipfile import ZIP_DEFLATED, ZipFile

import pytest
from openpyxl import Workbook, load_workbook

from worthline import books, current_sheet, exports
from worthline import ledger as L
from worthline import migration as M
from worthline import reports as R
from worthline.common import Issue

ON = "2025-12-18"


def synthetic(missing=False, bad=False, bybit=None):
    wb = Workbook()
    wb.active.title = M.MAIN
    wb.create_sheet(M.EDU)
    values = {
        "G3": 1000,
        "L3": 100,
        "G121": 30,
        "G122": 20,
        "L134": 40,
        "G46": 100,
        "G47": 40,
        "G48": 60,
        "F3": 700,
        "G143": 7,
        "F15": 7,
    }
    totals = {
        "G102": 100,
        "G120": 50,
        "G23": 100,
        "G4": 700,
        "G82": 700,
        "L82": 100,
        "G129": 2400,
        "L129": 2400,
        "L127": 2300,
        "F2": 700,
        "L132": 40,
        "L131": 40,
    }
    for sheet, c, kind, _unit, formula, *_ in M.index():
        ws = wb[sheet]
        if kind == "公式":
            ws[c] = "=" + formula.replace("[固定倍率]", "7")
        else:
            ws[c] = values.get(c, 1 if kind == "报价" else 0)
            if kind == "录入":
                ws[("I" if c[0] == "L" else "B") + c[1:]] = f"合成项目 {c}"
    if bybit is not None:
        wb[M.MAIN]["D120"] = "Bybit"
        wb[M.MAIN]["G120"] = bybit
        diff = bybit - 50
        totals["G102"] += diff
        for key in ("G82", "G129", "L129", "L127"):
            totals[key] += 7 * diff
    if bad:
        wb[M.MAIN]["G4"] = "=G5+G23*G143"
    data = BytesIO()
    wb.save(data)
    out = BytesIO()
    with ZipFile(data) as zin, ZipFile(out, "w", ZIP_DEFLATED) as zout:
        for name in zin.namelist():
            blob = zin.read(name)
            if name.startswith("xl/worksheets/") and name.endswith(".xml"):
                xml = ET.fromstring(blob)
                for node in xml.findall(".//{*}c"):
                    if node.find("{*}f") is not None:
                        k = node.attrib["r"]
                        if not missing or k != "F2":
                            node.find("{*}v").text = str(totals.get(k, 0))
                blob = ET.tostring(xml)
            zout.writestr(name, blob)
    return out.getvalue()


def decisions(doc):
    return {
        "on": ON,
        "note": "合成数据测试",
        "usePrices": True,
        "decisions": {f"D{i:02}": "已核实" for i in range(1, 15)},
        "choices": {r["source"]: {} for r in doc["rows"] if r["include"]},
    }


def test_new_login_templates_and_imports_follow_allocation_settings(book, vault):
    books.initialize(book)
    source = synthetic()
    with pytest.raises(Issue, match="启用教育基金划拨"):
        M.preview(book, "fixture.xlsx", source)
    with pytest.raises(Issue, match="管理账本"):
        M.preview(book, "test.csv", "账户名称,分类,单位,余额或数量,账本\nA,活期,CNY,12,教育基金".encode())
    with pytest.raises(Issue, match="管理账本"):
        M.preview(
            book, "test.csv", "账户名称,分类,单位,余额或数量,教育基金比例\nA,活期,CNY,12,25".encode()
        )
    assert not book.all("position")
    wb = load_workbook(BytesIO(current_sheet.generate(book)))
    assert wb["持仓"].column_dimensions["I"].hidden
    ws = wb["持仓"]
    ws.append(["日常", "活期", "CNY", "50", "个人"])
    data = BytesIO()
    wb.save(data)
    doc = M.preview(book, "new.xlsx", data.getvalue())
    assert doc["rows"][0]["book"] == "main"
    with vault.change():
        M.commit(book, doc, dict(on=ON, choices={doc["rows"][0]["source"]: {}}))
    account = load_workbook(BytesIO(current_sheet.generate(book)))["当前账户"]
    assert account.column_dimensions["K"].hidden and account["D2"].value == "50"
    with vault.change():
        books.manage(book, dict(name="成长金", education=True))
    assert M.preview(book, "fixture.xlsx", source)["format"] == "legacy"
    assert (
        not load_workbook(BytesIO(current_sheet.generate(book)))["当前账户"].column_dimensions["K"].hidden
    )
    with vault.change():
        books.manage(book, dict(id="edu", remove=True))
    with pytest.raises(Issue, match="已删除"):
        M.preview(book, "fixture.xlsx", source)


def test_t02_t03_t04_legacy_map(book, vault):
    data = synthetic()
    doc = M.preview(book, "fixture.xlsx", data)
    assert doc["verified"] == 48, [x for x in doc["formulas"] if not x["ok"]]
    assert (doc["mapped"], len(doc["rows"]), len(doc["quotes"])) == (170, 105, 11)
    assert len([r for r in doc["formulas"] if r["control"] and r["ok"]]) == 4
    assert not book.all("position")
    opt = decisions(doc)
    with pytest.raises(Issue), vault.change():
        M.commit(book, doc, {**opt, "on": ""})
    with pytest.raises(Issue), vault.change():
        M.commit(book, doc, {**opt, "choices": {**opt["choices"], M.MAIN + "!G47": {}}})
    with vault.change():
        result = M.commit(book, doc, opt)
    assert M.preview(book, "same.xlsx", data)["duplicate"] == doc["id"]
    assert L.valuation(book, ON, "main")["net"] == "1950.00"
    assert L.valuation(book, ON, "edu")["net"] == "700.00"
    assert result["comparison"]["main"]["diff"] == "-350"
    assert len(book.all("position")) == 98  # 105 inputs, skip five subtotal components and two notes
    with vault.change():
        M.undo(book, doc["id"])
    assert not book.all("position") and not book.all("observation") and not book.all("quote")


@pytest.mark.parametrize("amount", [0, 47])
def test_corrected_bybit_row_is_an_account_not_a_subtotal(book, vault, amount):
    doc = M.preview(book, "corrected.xlsx", synthetic(bybit=amount))
    assert doc["verified"] == len(doc["formulas"]) == 47
    assert not any("G102" in msg for msg in doc["warnings"])
    with vault.change():
        result = M.commit(book, doc, decisions(doc))
    assert result["comparison"]["main"]["diff"] == "0"
    assert len(book.all("position")) == 99
    assert L.valuation(book, ON)["net"] == f"{1950 + amount * 7}.00"
    wrong = M.preview(book, "missing.xlsx", synthetic(bybit=amount, missing=True))
    assert wrong["verified"] == 46
    with pytest.raises(Issue), vault.change():
        M.commit(book, wrong, decisions(wrong))


def test_t02_missing_cache_shifted_formula(book, vault):
    doc = M.preview(book, "synthetic.xlsx", synthetic(missing=True))
    assert doc["verified"] == 47
    with pytest.raises(Issue), vault.change():
        M.commit(book, doc, decisions(doc))
    with pytest.raises(Issue, match="公式与原模板不同"):
        M.preview(book, "synthetic.xlsx", synthetic(bad=True))


def test_t05_csv_conflict_and_rollback(book, vault):
    data = "账户名称,分类,单位,余额或数量\n日常,活期,CNY,100\n储蓄,定存,CNY,500\n".encode()
    doc = M.preview(book, "accounts.csv", data)
    with vault.change():
        M.commit(book, doc, decisions(doc))
    assert M.preview(book, "renamed.csv", data)["duplicate"] == doc["id"]
    doc2 = M.preview(book, "other.csv", data.replace(b"500", b"530"))
    assert all(not r["include"] for r in doc2["rows"])
    with pytest.raises(Issue), vault.change():
        M.commit(book, doc2, {"on": ON, "choices": {"表格!3": {}}})
    with vault.change():
        M.commit(book, doc2, {"on": ON, "choices": {"表格!3": {"revise": True}}})
    assert L.valuation(book, ON)["net"] == "630.00"
    with vault.change():
        R.freeze(
            book,
            {
                "scope": "main",
                "on": ON,
                "items": {p["id"]: {"mode": "keep"} for p in book.all("position")},
            },
        )
    with pytest.raises(Issue), vault.change():
        M.undo(book, doc2["id"])
    assert L.valuation(book, ON)["net"] == "630.00"


def test_template_blank_skips_and_zero(book, legacy_sheets):
    wb = load_workbook(BytesIO(legacy_sheets[0]))
    ws = wb["持仓"]
    ws["D2"] = "0"
    ws["D4"] = "8765.12"
    data = BytesIO()
    wb.save(data)
    preview = M.preview(book, "Worthline.xlsx", data.getvalue())
    assert [row["value"] for row in preview["rows"]] == ["0", "8765.12"]
    ws["D3"] = "=1+1"
    updated = BytesIO()
    wb.save(updated)
    with pytest.raises(Issue, match="不接受公式"):
        M.preview(book, "unsafe.xlsx", updated.getvalue())


def test_prepared_accounts_have_zero_personal_values_and_dates(book, vault, legacy_sheets):
    blob = legacy_sheets[1]
    wb = load_workbook(BytesIO(blob))
    ws = wb["持仓"]
    lines = [r for r in ws.iter_rows(min_row=2) if r[0].value]
    assert len(lines) == len({r[13].value for r in lines}) == 98
    assert all(all(r[c].value is None for c in [3, 8, 9, 11]) for r in lines)
    assert all(c.data_type != "f" for r in lines for c in r)
    with pytest.raises(Issue, match="空白行"):
        M.preview(book, "blank.xlsx", blob)
    for i, r in enumerate(lines):
        r[3].value = "0" if i % 2 else "1"
    out = BytesIO()
    wb.save(out)
    doc = M.preview(book, "all.xlsx", out.getvalue())
    with vault.change():
        M.commit(book, doc, decisions(doc))
    assert len(book.all("position")) == 98
    assert len([p for p in book.all("observation") if p["value"] == "0"]) == 49
    with vault.change():
        M.undo(book, doc["id"])
    assert not book.all("position")


def test_earlier_balance_and_undo_preserve_later_history(book, vault):
    with vault.change():
        p = L.position(book, dict(name="测试", category="活期", unit="CNY", value="89.01", on=ON))
    blob = "账户名称,分类,单位,余额或数量,核对日\n测试,活期,CNY,54.3,2025-01-01\n".encode()
    doc = M.preview(book, "history.csv", blob)
    assert not doc["rows"][0]["include"]
    with vault.change():
        M.commit(book, doc, {"on": ON, "choices": {"表格!2": {}}})
    assert L.valuation(book, "2025-01-02")["net"] == "54.30"
    assert L.valuation(book, ON)["net"] == "89.01"
    with vault.change():
        M.undo(book, doc["id"])
    assert book.require("position", p["id"])["start"] == ON
    assert not L.valuation(book, "2025-01-02")["lines"]
    assert L.valuation(book, ON)["net"] == "89.01"


def test_shared_slices_cannot_be_imported_as_accounts(book):
    L.position(book, dict(name="测试", category="活期", unit="CNY", value="100", share="20", on=ON))
    v = L.valuation(book, ON, "edu")
    exported = exports.tables(v, [], False)
    assert exported["持仓"][1][3] == "20"
    with pytest.raises(Issue, match="归属份额"):
        M.preview(book, "slice.csv", exports.csv_bytes(exported["持仓"]))


def test_t23_exports(book):
    L.position(
        book,
        {
            "name": "=FUNCTION()",
            "category": "数字资产",
            "unit": "BTC",
            "value": "0.000000000000000012",
            "on": ON,
        },
    )
    v = L.valuation(book, ON)
    redacted = exports.tables(v, [], True)
    masked = exports.csv_bytes(redacted["持仓"]).decode("utf-8-sig")
    assert "FUNCTION" not in masked and "000000000000000012" not in masked
    full = exports.tables(v, [], False)
    data = exports.workbook(full)
    wb = load_workbook(BytesIO(data))
    assert wb["持仓"]["A2"].data_type == "s"
    assert wb["持仓"]["D2"].value == "0.000000000000000012"
    assert len(wb.sheetnames) == 4
    assert (
        M.parse_file("持仓.csv", exports.csv_bytes(full["持仓"]))["rows"][0]["value"]
        == "0.000000000000000012"
    )


def test_undo_protects_saved_monthly_draft(book, vault):
    from worthline import checklist

    doc = M.preview(book, "accounts.csv", "账户名称,分类,单位,余额或数量\n月度,活期,CNY,100\n".encode())
    with vault.change():
        M.commit(book, doc, decisions(doc))
    pid = book.all("position")[0]["id"]
    with vault.change():
        checklist.save(book, dict(on=ON, items={pid: "125"}), draft=True)
    with pytest.raises(Issue, match="草稿"), vault.change():
        M.undo(book, doc["id"])
    assert checklist.packet(book, ON)["items"] == {pid: "125"}
    with vault.change():
        checklist.discard(book, dict(on=ON))
        M.undo(book, doc["id"])
    assert not book.all("position")


@pytest.mark.parametrize("ext", ["xlsx", "csv"])
def test_exported_holdings_keep_rules_without_copying_private_aliases(book, ext):
    from worthline import insights
    from worthline.store import Vault

    for name, rule, fields in [
        ("当日", "理财", {"redeemDays": 0}),
        ("未确认", "理财", {}),
        ("一周", "理财", {"redeemDays": 7}),
        ("续存", "定存", {"due": ON, "renew": True}),
        ("确定收回", "应收", {"due": ON, "certain": True}),
        ("仅估值", "其他资产", {}),
    ]:
        L.position(
            book, dict(name=name, category="活期", calcRule=rule, unit="CNY", on=ON, value=100, **fields)
        )
    L.rename_rule(book, dict(kind="category", base="理财", name="私有名称"))
    view = L.valuation(book, ON)
    sheets = exports.tables(view, [], False)
    assert "私有名称" not in str(sheets)
    masked = exports.tables(view, [], True)["持仓"]
    assert all(not any(row[14:18]) for row in masked[1:])
    blob = exports.workbook(sheets) if ext == "xlsx" else exports.csv_bytes(sheets["持仓"])
    other = Vault.create(None)
    try:
        restored = other.ledger
        doc = M.preview(restored, "holdings." + ext, blob)
        M.commit(restored, doc, dict(on=ON, choices={r["source"]: {} for r in doc["rows"]}))
        result = L.valuation(restored, ON)
        assert result["cash"] == view["cash"] == "100.00"
        assert result["net"] == view["net"] == "600.00"
        assert insights.availability(result) == {"30": "300.00", "90": "300.00"}
        assert R.liquidity(result, [])["end"] == "200.00"
    finally:
        other.close()


@pytest.mark.parametrize(
    "extra", ["无效,,,", "即时可用余额,7,,", "赎回可用余额,91,,", "预计收回款,,,未确定", "未偿负债,,,"]
)
def test_invalid_sheet_rule_rejected(book, extra):
    data = (
        "账户名称,分类,单位,余额或数量,计算规则,快速赎回天数,到期续存,确认收回\n钱包,活期,CNY,100,"
        + extra
    )
    with pytest.raises(Issue):
        M.preview(book, "rules.csv", data.encode())
    assert not book.all("position")


def test_bulk_import_reuses_one_index_and_keeps_history(book, vault, monkeypatch):
    source = "账户名称,分类,单位,余额或数量,核对日,计算规则,快速赎回天数\n"
    source += "".join(f"样例{i},活期,CNY,100,{ON},赎回可用余额,7\n" for i in range(200))
    source += "样例1,活期,CNY,20,2025-01-01,赎回可用余额,7\n"
    doc = M.preview(book, "bulk.csv", source.encode())
    reads = 0
    all_records = book.all

    def count_reads(kind):
        nonlocal reads
        if kind == "position":
            reads += 1
        return all_records(kind)

    monkeypatch.setattr(book, "all", count_reads)
    with vault.change():
        result = M.commit(book, doc, decisions(doc))
    # Bound full-table reads, not execution time on a particular computer.
    assert reads <= 5
    assert result["count"] == 201
    assert len(book.all("position")) == 200
    assert L.valuation(book, "2025-01-01")["net"] == "20.00"
    view = L.valuation(book, ON)
    assert (view["cash"], view["net"]) == ("0.00", "20000.00")
    with vault.change():
        M.undo(book, doc["id"])
    assert not book.all("position") and not book.all("observation")


@pytest.mark.parametrize("units", [("USD", "BTC"), ("BTC", "USD")])
def test_batch_rejects_mixed_wallet_and_rolls_back(book, vault, units):
    header = "账户名称,分类,单位,余额或数量\n"
    data = header + "".join(f"钱包,crypto,{unit},1\n" for unit in units)
    doc = M.preview(book, "wallet.csv", data.encode())
    with pytest.raises(Issue, match="总值或明细"), vault.change():
        M.commit(book, doc, decisions(doc))
    assert not book.all("position") and not book.all("observation") and not book.all("import")
    doc = M.preview(book, "details.csv", (header + "钱包,crypto,BTC,1\n钱包,crypto,ETH,2\n").encode())
    with vault.change():
        M.commit(book, doc, decisions(doc))
    assert {p["unit"] for p in book.all("position")} == {"BTC", "ETH"}


def test_duplicate_legacy_alias_cannot_revise_same_account_twice(book, vault):
    L.position(book, dict(name="球星卡收藏", category="球星卡", unit="CNY", value="15", on=ON))
    data = "账户名称,分类,单位,余额或数量\nCard Vault,球星卡,CNY,11\n球星卡收藏,球星卡,CNY,12\n"
    doc = M.preview(book, "duplicate.csv", data.encode())
    choices = {r["source"]: {"revise": True} for r in doc["rows"]}
    with pytest.raises(Issue, match="同一天存在重复持仓"), vault.change():
        M.commit(book, doc, {"on": ON, "choices": choices})
    assert len(book.all("observation")) == 1
    assert L.valuation(book, ON)["net"] == "15.00"


def test_account_index_excludes_self_and_closed_wallet_but_checks_alias_and_network(book):
    fields = dict(category="crypto", unit="ETH", on=ON, wallet="Vault", network="Mainnet", value=0)
    original = L.position(book, {**fields, "name": "旧账户"})
    L.position(book, {"id": original["id"], "name": "已改名"})
    with pytest.raises(Issue, match="同一 crypto 账户"):
        L.position(book, {**fields, "name": "同一钱包", "wallet": "vault", "network": "MAINNET"})
    L.close_position(book, original["id"])
    added = L.position(book, {**fields, "name": "新账户"})
    assert added["id"] != original["id"]
