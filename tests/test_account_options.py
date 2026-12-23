"""Option names travel with the vault. Only the original rules determine totals."""

from io import BytesIO

import openpyxl
import pytest

from worthline import checklist, current_sheet, exports, insights, ledger, migration, reports
from worthline.common import Issue, today
from worthline.store import Vault


def asset(book, name="零用", **fields):
    return ledger.position(
        book, {**dict(name=name, category="活期", unit="CNY", on=today(), value="100"), **fields}
    )


@pytest.mark.parametrize(
    "base,cash,education",
    [
        ("自由", "100.00", "0.00"),
        ("受限", "0.00", "0.00"),
        ("reserved", "0.00", "0.00"),
        ("教育基金", "0.00", "100.00"),
    ],
)
def test_purpose_is_a_label_not_a_new_calculation(book, vault, base, cash, education):
    use = ledger.manage_option(book, "use", dict(name="旅行金", base=base))
    custody = ledger.manage_option(book, "custody", dict(name="托管处"))
    pos = asset(book, useKey=use, custody=custody, use="自由")
    assert pos["use"] == base
    snap = reports.freeze(book, dict(scope="family", on=today(), items={pos["id"]: {"mode": "keep"}}))
    assert (snap["lines"][0]["useLabel"], snap["lines"][0]["custodyLabel"]) == ("旅行金", "托管处")
    assert "旅行金" not in str(exports.tables(snap, [], True))
    assert "托管处" not in str(exports.tables(snap, [], True))
    checklist.save(book, dict(on=today(), items={pos["id"]: "110"}), draft=True)
    before = book.all("observation")
    ledger.manage_option(book, "use", dict(key=use, name="新用途", base="受限"))
    ledger.manage_option(book, "custody", dict(key=custody, name="新托管"))
    view = ledger.valuation(book, today(), "family")
    assert view["cash"] == cash and view["net"] == "100.00"
    assert ledger.valuation(book, today(), "edu")["net"] == education
    assert reports.special_assets(book, today())["sections"][0]["total"] is None
    assert "reservedTotal" not in reports.special_assets(book, today())
    assert view["lines"][0]["use"] == base
    assert ledger.option_list(book, "use")[use]["base"] == base
    groups = insights.distribution(view)
    assert groups["资金限制"][0]["name"] == "新用途"
    assert groups["托管方式"][0]["name"] == "新托管"
    assert book.require("snapshot", snap["id"]) == snap
    assert before == book.all("observation")
    assert checklist.packet(book, today())["items"] == {pos["id"]: "110"}
    other = Vault.load(None, vault.bytes("test-backup-922"), "test-backup-922", vault.username)
    try:
        assert ledger.valuation(other.ledger, today(), "family") == view
        assert other.ledger.require("snapshot", snap["id"]) == snap
    finally:
        other.close()


@pytest.mark.parametrize(
    "kind,builtin,field", [("use", "自由", "useKey"), ("custody", "银行", "custody")]
)
def test_move_references_including_closed_accounts_and_reject_restore(book, vault, kind, builtin, field):
    a = asset(book, custody="银行", share=25)
    closed = asset(book, "旧", custody="银行", value=0)
    ledger.close_position(book, closed["id"])
    ledger.manage_option(book, kind, dict(key=builtin, name="改名后"))
    ledger.manage_option(book, kind, dict(key=builtin, name=builtin))
    original = book.all("position")
    for target, count in [
        ("new", 1),
        (builtin, 2),
        ("missing", 2),
        ("受限" if kind == "use" else "unknown", 2),
    ]:
        with pytest.raises(Issue), vault.change():
            ledger.manage_option(book, kind, dict(key=builtin, remove=True, count=count, target=target))
        assert original == book.all("position")
    target = ledger.manage_option(
        book, kind, dict(key=builtin, remove=True, count=2, target="new", targetName="接收项")
    )
    assert builtin not in ledger.option_list(book, kind)
    assert all(p[field] == target for p in book.all("position"))
    assert book.require("position", a["id"])["share"] == "25"
    assert ledger.valuation(book, today())["cash"] == "75.00"
    assert ledger.valuation(book, today(), "edu")["net"] == "25.00"
    with pytest.raises(Issue, match="已删除"):
        asset(book, "非法", custody="银行")
    with pytest.raises(Issue):
        ledger.manage_option(book, kind, dict(key=builtin, restore=True))
    new = ledger.manage_option(book, kind, dict(name=builtin, base=builtin))
    assert new != builtin and builtin not in ledger.option_list(book, kind)
    assert all(p[field] == target for p in book.all("position"))
    ledger.manage_option(
        book, kind, dict(key=target, remove=True, count=2, target="clear" if kind == "custody" else new)
    )
    assert all(p[field] == ("" if kind == "custody" else new) for p in book.all("position"))
    assert len(book.all("metadata_history")) == 4


def test_purpose_changes_can_revert_to_builtin_and_clear_custody(book):
    custom = ledger.manage_option(book, "use", dict(name="冻结", base="受限"))
    pos = asset(book, useKey=custom, custody="银行")
    assert ledger.valuation(book, today())["cash"] == "0.00"
    ledger.position(book, dict(id=pos["id"], name="新名"))
    assert book.require("position", pos["id"])["useKey"] == custom
    ledger.position(book, dict(id=pos["id"], use="自由", useKey="", custody=""))
    assert ledger.valuation(book, today())["cash"] == "100.00"
    assert not book.require("position", pos["id"])["useKey"]
    assert not book.require("position", pos["id"])["custody"]
    assert len(book.all("observation")) == 1


@pytest.mark.parametrize(
    "kind,base,invalid",
    [
        ("use", "自由", ["在途", "自由", "教育金", "教育基金", "=bad", "A" * 17]),
        ("custody", "", ["银行", "未填", "未填方式", "+bad", "A" * 17]),
    ],
)
def test_names_validate_and_do_not_confuse_rules(book, kind, base, invalid):
    ledger.manage_option(book, kind, dict(name="Personal", base=base))
    for name in [*invalid, "personal", "  "]:
        with pytest.raises(Issue):
            ledger.manage_option(book, kind, dict(name=name, base=base))
    with pytest.raises(Issue):
        ledger.manage_option(book, "use", dict(name="test", base="在途"))
    with pytest.raises(Issue):
        asset(book, useKey="不存在的用途")
    with pytest.raises(Issue):
        asset(book, custody="不存在的托管方式")


def test_custom_choices_round_trip_in_template_exports_and_balance_edits(book, vault):
    use = ledger.manage_option(book, "use", dict(name="用途,甲", base="受限"))
    custody = ledger.manage_option(book, "custody", dict(name="托管,甲"))
    wb = openpyxl.load_workbook(BytesIO(current_sheet.generate(book)))
    assert "WorthlinePurposes" in wb.defined_names and "WorthlineCustodies" in wb.defined_names
    sheet = wb["持仓"]
    slots = {cell.value: cell.column for cell in sheet[1]}
    for k, v in {
        "账户名称": "新账户",
        "分类": "活期",
        "单位": "CNY",
        "余额或数量": "12.5",
        "资金限制": "用途,甲",
        "托管方式": "托管,甲",
    }.items():
        sheet.cell(2, slots[k], v)
    blob = BytesIO()
    wb.save(blob)
    doc = migration.preview(book, "choices.xlsx", blob.getvalue())
    row = doc["rows"][0]
    assert row["useKey"] == use and row["use"] == "受限" and row["custody"] == custody
    with vault.change():
        migration.commit(book, doc, dict(on=today(), choices={row["source"]: {}}))
    view = ledger.valuation(book, today())
    assert view["cash"] == "0.00"
    table = exports.tables(view, [], False)["持仓"]
    assert table[1][7] == "用途,甲" and table[1][13] == "托管,甲"
    assert not any(id_ in str(table) for id_ in (use, custody))
    again = migration.preview(book, "choices.csv", exports.csv_bytes(table))["rows"][0]
    assert (again["useKey"], again["custody"]) == (use, custody)
    wb = openpyxl.load_workbook(BytesIO(current_sheet.generate(book)))
    ws = wb["当前账户"]
    assert ws["J2"].value == "用途,甲" and ws["M2"].value == "托管,甲"
    ws["D2"].value = "18.5"
    blob = BytesIO()
    wb.save(blob)
    assert migration.preview(book, "edit.xlsx", blob.getvalue())["rows"][0]["value"] == "18.5"
    ledger.manage_option(book, "custody", dict(key=custody, name="托管,乙"))
    with pytest.raises(Issue, match="已变"):
        migration.preview(book, "edit.xlsx", blob.getvalue())


def test_transfer_rollback_on_disk_error(book, vault, monkeypatch):
    asset(book, custody="交易所")
    before = book.all("position")

    def fail():
        raise OSError("test failure")

    monkeypatch.setattr(vault, "persist", fail)
    with pytest.raises(OSError), vault.change():
        ledger.manage_option(
            book, "custody", dict(key="交易所", remove=True, count=1, target="new", targetName="自建")
        )
    assert book.all("position") == before and not book.all("custody") and not book.all("metadata_history")


@pytest.mark.parametrize(
    "kind,base,alias", [("category", "活期", "随取存款"), ("use", "自由", "日常可用")]
)
def test_rule_name_is_private_and_preserves_calculations(book, vault, kind, base, alias):
    asset(book)
    before = ledger.valuation(book, today())
    ledger.rename_rule(book, dict(kind=kind, base=base, name=alias))
    assert ledger.valuation(book, today()) == before
    other = Vault.load(None, vault.bytes("synthetic-password"), "synthetic-password", vault.username)
    try:
        assert ledger.rule_names(other.ledger)[kind][base] == alias
    finally:
        other.close()
    for invalid in ("", "=" + alias, "超" * 17, next(x for x in ledger.RULES[kind] if x != base)):
        with pytest.raises(Issue):
            ledger.rename_rule(book, dict(kind=kind, base=base, name=invalid))
    ledger.rename_rule(book, dict(kind=kind, base=base, name=ledger.RULES[kind][base]))
    assert not book.all("rule_name")
