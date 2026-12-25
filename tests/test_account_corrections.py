"""Account corrections, editable labels and legacy categories with synthetic amounts."""

from contextlib import closing
from io import BytesIO
from types import SimpleNamespace

import openpyxl
import pytest

from worthline import checklist, commands, current_sheet, evidence, exports, ledger, migration, reports
from worthline.common import Issue, today
from worthline.store import Vault


def account(book, **changes):
    return ledger.position(
        book, {**dict(name="测试", category="活期", unit="CNY", value="10", on=today()), **changes}
    )


def test_edit_note_skips_valuation_and_moving_latest_revalues_only_once(book, monkeypatch):
    pid = account(book, on="2024-04-01")["id"]
    row = ledger.record_balance(book, dict(id=pid, on="2024-04-03", value=50))
    data = dict(id=pid, observation=row["id"], on=row["on"], value="50", note="仅备注")
    dates = []
    monkeypatch.setattr(reports, "refresh_estimates", lambda _, on, **kw: dates.append(on))
    commands.revise_balance(book, data, remove=False)
    assert not dates and ledger.balance_history(book, pid)[0]["note"] == "仅备注"
    commands.revise_balance(book, {**data, "on": "2024-04-02"}, remove=False)
    assert dates == ["2024-04-02"]


def test_move_check_between_dates_preserves_source_and_closed_accounts(book, vault):
    api = commands.BookCommands(SimpleNamespace(queue_recent=lambda: None))
    a, b, c, d, e = [f"2024-05-0{i}" for i in range(1, 6)]
    pid = account(book, on=a, value=10)["id"]
    row = ledger.observe(book, book.require("position", pid), b, 25, source="表格!2", batch="old")
    ledger.record_balance(book, dict(id=pid, on=c, value=30))
    for on in [a, b, c, d, e]:
        reports.record_estimate(book, on)
    book.put("import", dict(added=[], matched=[pid], rev=book.rev), key="old")
    data = dict(id=pid, observation=row["id"], on=d, value=44)
    api.execute(vault, "correct_balance", {**data, "rev": book.rev})
    corrected = book.require("observation", row["id"])
    assert corrected["source"] == "表格!2" and corrected["batch"] == "old"
    with pytest.raises(Issue, match="后续记录"):
        migration.undo(book, "old")
    assert [book.require("estimate", "main:" + day)["net"] for day in [a, b, c, d, e]] == [
        "10.00",
        "10.00",
        "30.00",
        "44.00",
        "44.00",
    ]
    with vault.change():
        ledger.record_balance(book, dict(id=pid, on=today(), value=0))
        ledger.close_position(book, pid)
    closed = ledger.balance_history(book, pid)[0]
    for cmd in ("correct_balance", "delete_balance"):
        with pytest.raises(Issue, match="关闭记录"):
            api.execute(
                vault, cmd, {**data, "observation": closed["id"], "confirm": True, "rev": book.rev}
            )
    api.execute(vault, "correct_balance", {**data, "on": "2024-04-30", "rev": book.rev})
    assert ledger.balance(book, pid, "2024-04-30") == 44
    assert ledger.balance(book, pid, today()) is None
    assert book.require("estimate", "main:" + d)["net"] == "30.00"


def test_history_rejects_lost_legacy_coverage_and_negative_balances(book, vault):
    api = commands.BookCommands(SimpleNamespace(queue_recent=lambda: None))
    pid = account(book, on="2024-05-01", value=100)["id"]
    row = ledger.balance_history(book, pid)[0]
    ledger.record_balance(book, dict(id=pid, on="2024-05-03", value=200))
    book.put("event", dict(src=pid, dst="", on="2024-05-02", amount="80", fee="0", seq=2))
    data = dict(rev=book.rev, id=pid, observation=row["id"])
    with pytest.raises(Issue, match="旧版流水"):
        api.execute(vault, "delete_balance", {**data, "confirm": True})
    with pytest.raises(Issue, match="负"):
        api.execute(vault, "correct_balance", {**data, "on": row["on"], "value": 10})
    assert book.require("observation", row["id"]) == row
    assert ledger.balance(book, pid, "2024-05-02") == 20


def test_only_closed_accounts_can_be_removed_and_history_survives(tmp_path):
    end = "2024-01-31"
    password = "synthetic-password"
    with closing(Vault.create(tmp_path, password, "example")) as vault:
        book = vault.ledger
        with vault.change():
            pid = account(book, on=end, value=100)["id"]
            evidence.add(book, dict(position=pid, on=end, name="old.pdf", content="JVBERi0xLjQ="))
            snap = reports.freeze(
                book, dict(kind="month", on=end, scope="main", items={pid: {"mode": "keep"}})
            )
        with pytest.raises(Issue, match="已关闭"):
            ledger.remove_closed(book, dict(id=pid, confirm=True))
        with vault.change():
            ledger.record_balance(book, dict(id=pid, on=today(), value="0"))
            ledger.close_position(book, pid)
        with pytest.raises(Issue, match="确认"):
            ledger.remove_closed(book, dict(id=pid))
        before = ledger.valuation(book, end)
        api = commands.BookCommands(SimpleNamespace(queue_recent=lambda: None))
        api.execute(vault, "remove_closed", dict(id=pid, confirm=True, rev=book.rev))
        assert not book.all("position")
        assert ledger.valuation(book, today())["count"] == 0
        assert ledger.valuation(book, end) == before
        assert before["net"] == "100.00"
        assert book.require("snapshot", snap["id"]) == snap
        assert not list(ledger.editable_balances(book, end))
        evidence.verify(book)
        backup = next(f for f in vault.backups() if f.endswith("before-delete.wlb"))
        with closing(Vault.load(None, vault.backup_bytes(backup), password, vault.username)) as old:
            assert old.ledger.require("position", pid)["closed"]
        with pytest.raises(Issue, match="不存在"):
            ledger.remove_closed(book, dict(id=pid, confirm=True))
        assert account(book, on=today())["id"] != pid
        with closing(Vault.load(None, vault.bytes(password), password, vault.username)) as restored:
            assert restored.ledger.get("position", pid) is None
            assert ledger.valuation(restored.ledger, end) == before
            evidence.verify(restored.ledger)


def test_rename_skips_revaluation_and_combined_edits_limit_the_range(book, monkeypatch):
    first, middle, last = "2024-01-01", "2024-01-02", "2024-01-03"
    pid = account(book, on=first, value=100)["id"]
    ledger.record_balance(book, dict(id=pid, on=last, value=300))
    snapshot = reports.freeze(book, dict(scope="main", on=first, items={pid: {"mode": "keep"}}))
    for on in (first, middle, last):
        reports.record_estimate(book, on)
    original = book.all("estimate")
    updated = []
    record = reports.record_estimate

    def watched(b, on, **kwargs):
        updated.append(on)
        record(b, on, **kwargs)

    monkeypatch.setattr(reports, "record_estimate", watched)
    commands.save_position(book, dict(id=pid, name="新名", note="备注", value=""))
    commands.save_position(book, dict(id=pid, calcRule="其他资产", institution="甲"))
    assert updated == [] and book.all("estimate") == original
    assert ledger.valuation(book, last)["cash"] == "0.00"
    commands.save_position(book, dict(id=pid, name="补录", value="150", on=middle))
    assert updated == [middle]
    assert book.require("estimate", "main:" + middle)["net"] == "150.00"
    assert book.require("estimate", "main:" + last)["net"] == "300.00"
    updated.clear()
    commands.save_position(book, dict(id=pid, share="20", value=160, on=middle))
    assert updated == [first, middle, last]
    assert book.require("estimate", "edu:" + first)["net"] == "20.00"
    assert book.require("estimate", "edu:" + middle)["net"] == "32.00"
    assert book.require("estimate", "edu:" + last)["net"] == "60.00"
    commands.save_position(book, dict(id=pid, book="edu", share=0, confirmCorrection=True))
    assert book.get("estimate", "main:" + first) is None
    assert book.require("estimate", "edu:" + first)["net"] == "100.00"
    commands.save_position(book, dict(id=pid, unit="USD", confirmCorrection=True))
    assert book.get("estimate", "edu:" + first) is None
    assert book.require("snapshot", snapshot["id"]) == snapshot


def test_correction_preserves_source_and_frozen_report(book):
    pos = account(book)
    pid = pos["id"]
    snap = reports.freeze(book, dict(scope="family", on=today(), items={pid: {"mode": "keep"}}))
    checklist.save(book, dict(on=today(), items={pid: "11"}), draft=True)
    before = book.all("observation")
    fields = dict(id=pid, book="edu", unit="USD")
    with pytest.raises(Issue, match="确认"):
        ledger.position(book, fields)
    ledger.position(book, {**fields, "confirmCorrection": True})
    assert book.all("observation") == before
    assert book.require("snapshot", snap["id"]) == snap
    assert not ledger.valuation(book, today(), "main")["lines"]
    assert checklist.packet(book, today())["conflicts"][0]["unit"] == "CNY"
    assert ledger.valuation(book, today(), "edu")["missing"] == ["USD"]
    view = ledger.valuation(book, today(), "family", prices={"USD": {"price": "7", "stale": False}})
    assert view["net"] == "70.00"
    assert view["lines"][0]["value"] == "10"
    parts = reports.compare(snap, view)["parts"]
    assert parts["fx"] == "0.00" and parts["scope"] == "60.00"


def test_duplicate_and_direction_still_checked(book):
    p = account(book)
    account(book, unit="USD")
    with pytest.raises(Issue, match="同名"):
        ledger.position(book, dict(id=p["id"], unit="USD", confirmCorrection=True))
    with pytest.raises(Issue, match="资产负债"):
        ledger.position(book, dict(id=p["id"], category="借款"))
    assert book.require("position", p["id"]) == p


def test_old_category_alias_preserves_private_text_and_rules(book):
    p = account(book, category="数字资产", unit="BTC", name="数字资产", note="数字资产")
    book.put("position", {**p, "category": "数字资产"})
    ledger.manage_category(book, dict(key="crypto", name="链上"))
    line = ledger.valuation(book, today())["lines"][0]
    assert line["category"] == "crypto" and line["categoryLabel"] == "链上"
    assert line["name"] == line["note"] == "数字资产"
    assert line["required"] == ["BTC", "USD"]
    ledger.manage_category(book, dict(key="crypto", name="crypto"))
    assert ledger.category_options(book)["crypto"]["name"] == "crypto"


def test_category_rules_restore_and_delete(book, vault):
    ledger.manage_category(book, dict(name="海外储蓄", base="活期"))
    key = book.all("category")[0]["id"]
    p = account(book, categoryKey=key)
    checklist.save(book, dict(on=today(), items={p["id"]: "11"}), draft=True)
    ledger.manage_category(book, dict(name="储蓄", key=key, base="借款"))
    assert checklist.packet(book, today())["items"] == {p["id"]: "11"}
    blob = vault.bytes("example-test-only")
    other = Vault.load(None, blob, "example-test-only", vault.username)
    try:
        v = ledger.valuation(other.ledger, today())
        assert v["cash"] == "10.00" and v["lines"][0]["categoryLabel"] == "储蓄"
        assert "储蓄" not in str(exports.tables(v, [], True))
    finally:
        other.close()
    with pytest.raises(Issue, match="仍有账户"):
        ledger.manage_category(book, dict(key=key, remove=True))
    ledger.position(book, dict(id=p["id"], category="现金", categoryKey=""))
    ledger.manage_category(book, dict(key=key, remove=True))
    assert key not in ledger.category_options(book)


@pytest.mark.parametrize("name", ["", "crypto", "CRYPTO", "数字资产", "=value", "超" * 17])
def test_invalid_names(book, name):
    with pytest.raises(Issue):
        ledger.manage_category(book, dict(name=name, base="现金"))


def test_excel_custom_categories_and_standard_import(book):
    ledger.manage_category(book, dict(name="保险,年金", base="其他资产"))
    key = book.all("category")[0]["id"]
    wb = openpyxl.load_workbook(BytesIO(current_sheet.generate(book)))
    assert "WorthlineCategories" in wb.defined_names
    wb["持仓"].append(["样例", "保险,年金", "CNY", "899"])
    out = BytesIO()
    wb.save(out)
    doc = migration.preview(book, "test.xlsx", out.getvalue())
    row = doc["rows"][0]
    assert row["categoryKey"] == key
    migration.commit(book, doc, dict(on=today(), choices={row["source"]: {}}))
    view = ledger.valuation(book, today())
    assert view["lines"][0]["categoryLabel"] == "保险,年金"
    table = openpyxl.load_workbook(BytesIO(current_sheet.generate(book)))["当前账户"]
    assert table["B2"].value == "保险,年金"


def test_delete_used_default_keeps_rule_balances_and_history(book, vault):
    p = account(book)
    closed = account(book, name="已关闭", value="0")
    ledger.close_position(book, closed["id"])
    snap = reports.freeze(book, dict(scope="main", on=today(), items={p["id"]: {"mode": "keep"}}))
    before = book.all("observation")
    with vault.change():
        ledger.manage_category(
            book, dict(key="活期", remove=True, count=2, target="new", targetName="储蓄")
        )
    assert "活期" not in ledger.category_options(book)
    assert book.require("snapshot", snap["id"]) == snap
    assert book.all("observation") == before
    assert ledger.valuation(book, today())["cash"] == "10.00"
    assert len({x["categoryKey"] for x in book.all("position")}) == 1
    with pytest.raises(Issue, match="已删除"):
        account(book, name="漏网")
    other = Vault.load(None, vault.bytes("backup-password"), "backup-password", vault.username)
    try:
        assert "活期" not in ledger.category_options(other.ledger)
        with pytest.raises(Issue):
            ledger.manage_category(other.ledger, dict(key="活期", restore=True))
        assert "活期" not in ledger.category_options(other.ledger)
        assert ledger.valuation(other.ledger, today())["lines"][0]["categoryLabel"] == "储蓄"
    finally:
        other.close()


def test_remove_existing_custom_and_reject_invalid_transfer(book, vault):
    key = ledger.manage_category(book, dict(base="活期", name="存款"))
    p = account(book, categoryKey=key)
    for target, count in [("借款", 1), ("定存", 1), (key, 1), ("活期", 0), ("missing", 1)]:
        with pytest.raises(Issue), vault.change():
            ledger.manage_category(book, dict(key=key, remove=True, count=count, target=target))
        assert book.require("position", p["id"]) == p
    ledger.manage_category(book, dict(key=key, remove=True, count=1, target="活期"))
    assert key not in ledger.category_options(book)
    assert not book.require("position", p["id"])["categoryKey"]


def test_deleted_category_cannot_reappear_via_import(book, vault):
    ledger.manage_category(book, dict(key="活期", remove=True))
    csv = "账户名称,分类,单位,余额或数量\n测试,活期,CNY,200".encode()
    doc = migration.preview(book, "test.csv", csv)
    source = doc["rows"][0]["source"]
    with pytest.raises(Issue, match="已删除"), vault.change():
        migration.commit(book, doc, dict(on=today(), choices={source: {}}))
    migration.commit(book, doc, dict(on=today(), choices={source: {"category": "现金"}}))
    assert book.all("position")[0]["category"] == "现金"


def test_failed_category_transfer_rolls_back_all_rows(book, vault, monkeypatch):
    account(book)
    account(book, name="第二账户")
    original = book.all("position")

    def fail():
        raise OSError("synthetic write failure")

    monkeypatch.setattr(vault, "persist", fail)
    with pytest.raises(OSError), vault.change():
        ledger.manage_category(
            book, dict(key="活期", remove=True, count=2, target="new", targetName="新储蓄")
        )
    assert book.all("position") == original
    assert not book.all("category")
    assert not book.all("metadata_history")


def test_same_rule_transfer_preserves_account_override_and_special_features(book):
    pos = account(book, category="现金", calcRule="理财", redeemDays=7)
    ledger.manage_category(book, dict(key="现金", remove=True, count=1, target="活期"))
    updated = book.require("position", pos["id"])
    assert updated["category"] == "活期" and not updated["categoryKey"]
    assert updated["calcRule"] == "理财" and updated["redeemDays"] == 7
    assert ledger.valuation(book, today())["cash"] == "0.00"
    account(book, category="crypto", name="交易所")
    with pytest.raises(Issue, match="相同计算规则"):
        ledger.manage_category(book, dict(key="crypto", remove=True, count=1, target="球星卡"))


@pytest.mark.parametrize("category", ["crypto", "球星卡", "门店权益"])
def test_legacy_special_account_restored_then_edited_without_changing_statement(book, vault, category):
    pos = account(book, category=category)
    for key in ("calcRule", "redeemConfirmed"):
        pos.pop(key)
    book.put("position", pos)
    snap = reports.freeze(book, dict(scope="family", on=today(), items={pos["id"]: {"mode": "keep"}}))
    other = Vault.load(None, vault.bytes("synthetic-upgrade"), "synthetic-upgrade", vault.username)
    try:
        restored = other.ledger
        assert ledger.valuation(restored, today())["cash"] == "0.00"
        with other.change():
            ledger.position(restored, dict(id=pos["id"], calcRule="理财", redeemDays="0"))
        assert ledger.valuation(restored, today())["cash"] == "10.00"
        assert restored.require("snapshot", snap["id"]) == snap
        assert restored.all("observation") == book.all("observation")
        updated = ledger.position(restored, dict(id=pos["id"], category="证券基金"))
        assert updated["calcRule"] == "理财" and updated["redeemConfirmed"]
    finally:
        other.close()
