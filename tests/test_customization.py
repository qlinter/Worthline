"""Local book membership, category-based analyses and non-posting details."""

from io import BytesIO

import pytest
from local_api import client, sign_in
from openpyxl import load_workbook

from worthline import (
    books,
    card_budget,
    checklist,
    commands,
    current_sheet,
    exports,
    insights,
    ledger,
    migration,
    reports,
    specials,
    targets,
)
from worthline.common import Issue
from worthline.store import Vault

START = "2024-02-01"
END = "2024-02-29"


def account(book, name, /, category="活期", amount=100, **fields):
    return ledger.position(
        book, dict(name=name, book="main", unit="CNY", value=amount, on=START, category=category) | fields
    )


def configure(book, **data):
    return specials.manage(book, data, ledger.category_options(book))["id"]


def sections(book):
    return {r["id"]: r for r in reports.special_assets(book, END)["sections"]}


def test_custom_owner_inclusion_edits_and_immutable_history(book, vault):
    with vault.change():
        key = commands.save_book(book, dict(name="旅行", included=False))["id"]
        account(book, "日常", share="40")
        account(book, "储备", book="edu", amount=20)
        account(book, "现金", book=key, amount=300)
        account(book, "欠款", "借款", 40, book=key)
        ledger.add_event(book, dict(type="收入", amount="200", book=key, on=START))
        configure(book, id="education", categories=["活期"])
    assert list(books.names(book)) == ["main", "edu", key, "family"]
    assert ledger.valuation(book, END, "family")["net"] == "120.00"
    assert ledger.valuation(book, END, key)["cash"] == "300.00"
    assert ledger.valuation(book, END, "edu")["net"] == "60.00"
    assert reports.major_changes(book, "family")["net"] == "0.00"
    assert reports.major_changes(book, key)["net"] == "200.00"
    assert sections(book)["education"]["total"] == "420.00"
    assert len(insights.monthly(book, dict(rev=book.rev, on=END, items={}))["rows"]) == 4
    with vault.change():
        ids = checklist.reconcile(book, dict(on=END, items={}, confirm=True), {})["reports"]
    snap = book.require("snapshot", ids[key])
    assert snap["net"] == "260.00"
    assert book.require("snapshot", ids["family"])["net"] == "120.00"
    with vault.change():
        commands.save_book(book, dict(id=key, name="家庭出行", included=True))
        commands.save_book(book, dict(id="family", name="家庭合计"))
    now = ledger.valuation(book, END, "family")
    assert now["net"] == "380.00" and now["cash"] == "360.00"
    assert reports.major_changes(book, "family")["net"] == "200.00"
    assert exports.tables(snap, [], False)["总览"][1][0] == "旅行"
    assert exports.tables(now, [], False)["总览"][1][0] == "家庭合计"
    assert "家庭出行" not in str(exports.tables(now, [], True))
    assert book.require("snapshot", ids[key]) == snap
    with pytest.raises(Issue, match="账户"), vault.change():
        commands.save_book(book, dict(id=key, remove=True))


def test_books_guard_owners_and_do_not_change_existing_names(book, vault):
    with vault.change():
        key = books.manage(book, dict(name="资金 A"))["id"]
    for bad in [
        dict(name="资金 a"),
        dict(name="=x"),
        dict(id="family", remove=True),
        dict(id="family", included=True),
        dict(id="unknown", name="x"),
        dict(name="非法", included="1"),
    ]:
        with pytest.raises(Issue), vault.change():
            books.manage(book, bad)
    with vault.change():
        books.manage(book, dict(id="edu", remove=True))
        books.manage(book, dict(id="main", remove=True))
    assert list(books.names(book)) == [key, "family"]
    for payload in (
        dict(book="family"),
        dict(book="main"),
        dict(book=key, share=1),
        dict(book=key, use="教育基金"),
    ):
        with pytest.raises(Issue), vault.change():
            account(book, "失效", **payload)
    with pytest.raises(Issue, match="保留"):
        books.manage(book, dict(id=key, remove=True))
    for bad in (
        dict(id="edu", restore=True),
        dict(id="edu", name="重命名"),
        dict(id="main", remove=True),
    ):
        with pytest.raises(Issue), vault.change():
            books.manage(book, bad)
    with vault.change():
        new = books.manage(book, dict(name="教育基金"))["id"]
    assert new != "edu" and books.names(book)[new] == "教育基金"
    assert {r["id"] for r in books.state(book)["books"]} == {key, new, "family"}


def test_active_allocation_prevents_owner_deletion(book, vault):
    with vault.change():
        account(book, "划拨", share=30)
    with pytest.raises(Issue, match="划拨"):
        books.manage(book, dict(id="edu", remove=True))


def test_template_round_trip_after_rename_and_reassignment(book, vault):
    with vault.change():
        key = books.manage(book, dict(name="家庭,备用"))["id"]
    template = load_workbook(BytesIO(current_sheet.generate(book)))
    assert "WorthlineBooks" in template.defined_names
    csv = '账户名称,分类,单位,余额或数量,账本\n存单,活期,CNY,28,"家庭,备用"\n'.encode()
    assert migration.preview(book, "test.csv", csv)["rows"][0]["book"] == key
    with vault.change():
        row = account(book, "存单", book=key)

    def edited():
        wb = load_workbook(BytesIO(current_sheet.generate(book)))
        sheet = wb[exports.CURRENT_SHEET]
        sheet["D2"] = "123.45"
        content = BytesIO()
        wb.save(content)
        return sheet["E2"].value, content.getvalue()

    label, first = edited()
    assert label == "家庭,备用"
    with vault.change():
        books.manage(book, dict(id=key, name="新账本"))
    with pytest.raises(Issue, match="资料"):
        migration.preview(book, "old.xlsx", first)
    label, second = edited()
    assert label == "新账本"
    preview = migration.preview(book, "new.xlsx", second)["rows"][0]
    assert preview["match"] == row["id"] and preview["book"] == key
    with vault.change():
        ledger.position(book, dict(id=row["id"], book="main", confirmCorrection=True))
        books.manage(book, dict(id=key, remove=True))
    assert ledger.valuation(book, END, "main")["net"] == "100.00"


def test_category_filters_follow_keys_and_category_consolidation(book, vault):
    with vault.change():
        k = ledger.manage_category(book, dict(name="长期", base="证券基金"))
        account(book, "同类普通资产", "证券基金", 90, book="edu")
        account(book, "目标资产", "证券基金", 160, categoryKey=k)
        account(book, "另一账本", "证券基金", 45, categoryKey=k, book="edu")
        assert sections(book)["education"]["total"] is None
        configure(book, id="education", name="留学", categories=[k, k])
        other = configure(book, name="另一视图", categories=[k, "证券基金"])
    net = ledger.valuation(book, END, "family")["net"]
    assert sections(book)["education"]["total"] == "205.00"
    assert sections(book)[other]["total"] == net == "295.00"
    with vault.change():
        ledger.manage_category(book, dict(key=k, name="长线"))
        ledger.manage_category(book, dict(key=k, remove=True, count=2, target="证券基金"))
    for name in ("education", other):
        assert sections(book)[name]["categories"] == ["证券基金"]
        assert sections(book)[name]["total"] == net
    for malformed in [["借款"], [k], ["missing"], "活期", None]:
        with pytest.raises(Issue):
            configure(book, id=other, categories=malformed)
    assert ledger.valuation(book, END, "family")["net"] == net


def test_special_labels_budgets_and_goals_survive_backup(book, vault):
    with vault.change():
        key = configure(
            book,
            name="爱好",
            kind="budget",
            categories=[],
            labels=dict(spent="实际支出"),
            hidden=["net"],
            extras=[dict(label="约定", value="月末")],
        )
        card_budget.save(book, dict(month="2024-02", budget="40", spent="110"))
        card_budget.save(book, dict(section=key, month="2024-02", budget="20", spent="55"))
        card_budget.save(book, dict(section=key, month="2024-02", spent="25"))
        other = configure(book, name="储备", kind="goal", categories=["活期"])
        commands.save_settings(book, dict(section=other, goal="300"))
        commands.save_settings(book, dict(goal="400"))
    restored = Vault.load(None, vault.bytes("test-password-123"), "test-password-123", vault.username)
    try:
        copy = restored.ledger
        assert card_budget.summary(copy, END, key)["totalOver"] == "5.00"
        assert card_budget.summary(copy, END)["totalOver"] == "70.00"
        assert sections(copy)[other]["plan"]["goal"] == "300"
        assert sections(copy)["education"]["plan"]["goal"] == "400"
        assert sections(copy)[key]["extras"][0]["value"] == "月末"
        assert sections(copy)[key]["labels"] == {"spent": "实际支出"}
        assert sections(copy)[key]["hidden"] == ["net"]
        card_budget.remove(copy, dict(section=key, month="2024-02", confirm=True))
        assert card_budget.summary(copy, END, key)["rows"] == []
        assert len(card_budget.summary(copy, END)["rows"]) == 1
    finally:
        restored.close()


def test_deleted_sections_stay_hidden_after_reopening_and_reusing_names(book, vault):
    with vault.change():
        account(book, "收藏", "球星卡", 300)
        commands.save_settings(book, dict(goal="400"))
        card_budget.save(book, dict(month="2024-02", budget="40", spent="110"))
        custom = configure(book, name="旅行", categories=["活期"])
        for key in [*specials.PRESETS, custom]:
            configure(book, id=key, remove=True)
    restored = Vault.load(None, vault.bytes("test-password-123"), "test-password-123", vault.username)
    try:
        copy = restored.ledger
        assert not sections(copy) and not specials.links(copy)
        for key in [*specials.PRESETS, custom]:
            for change in [dict(restore=True), dict(name="改名"), dict(remove=True)]:
                with pytest.raises(Issue):
                    configure(copy, id=key, **change)
        with pytest.raises(Issue):
            card_budget.save(copy, dict(month="2024-02", budget="120"))
        with pytest.raises(Issue):
            commands.save_settings(copy, dict(goal="100"))
        with pytest.raises(Issue):
            ledger.manage_category(copy, dict(key="现金", name="零钱", specials=["cards"]))
        new = configure(copy, name="球星卡", kind="budget")
        goal = configure(copy, name="教育基金", kind="goal")
        assert new != "cards" and goal != "education" and configure(copy, name="旅行") != custom
        assert sections(copy)[new]["categories"] == []
        assert card_budget.summary(copy, END, new)["rows"] == []
        assert sections(copy)[goal]["plan"]["goal"] != "400"
        assert ledger.valuation(copy, END, "family")["net"] == "300.00"
    finally:
        restored.close()


def test_returns_carry_forward_opening_and_validate_after_every_edit(book, vault):
    with vault.change():
        p = account(book, "项目", "门店权益", 125, cost="100", capitalBack="10", dividends="5")

    def save(**values):
        with vault.change():
            return targets.record_return(
                book, dict(position=p["id"], on=END, field="recovered", amount="25") | values
            )["id"]

    def summary():
        return sections(book)["stores"]["lines"][0]

    save(field="cost", amount="20", on="2024-02-14")
    back = save(amount="100")
    paid = save(amount="8")
    row = summary()
    assert (row["remaining"], row["collected"], row["returnAmount"]) == ("0", "123", "128")
    assert row["recoveryRate"] == "102.5"
    for bad in [dict(field="other"), dict(amount="0"), dict(amount="-1")]:
        with pytest.raises(Issue):
            save(**bad)
    assert summary() == row
    with pytest.raises(Issue), vault.change():
        ledger.position(book, dict(id=p["id"], unit="USD", confirmCorrection=True))
    save(id=back, amount="40")
    save(id=paid, remove=True)
    assert summary()["collected"] == "55" and summary()["remaining"] == "65"
    assert ledger.valuation(book, END, "family")["net"] == "125.00"
    assert not book.all("change") and len(book.all("observation")) == 1


def test_legacy_receipts_are_counted_once_and_separate_from_balance(book, vault):
    with vault.change():
        pos = account(book, "样例", "门店权益", cost=80)
        pos.pop("recovered")
        book.put("position", dict(pos, capitalBack="15", dividends="10", dividendOn=END))
        old = specials.catalog(book)["stores"]
        book.put(
            "special",
            dict(
                old, labels={"capitalBack": "旧名", "collected": "总回收"}, hidden=["dividends", "value"]
            ),
        )
        for k in ["capitalBack", "dividends"]:
            book.put(
                "return_entry", dict(position=pos["id"], field=k, on=END, amount="5", updated=END, note=k)
            )

    def store():
        return sections(book)["stores"]

    section = store()
    assert section["labels"] == {"collected": "总回收"} and section["hidden"] == ["value"]
    row = section["lines"][0]
    assert row["collected"] == "35" and row["remaining"] == "45"
    assert {r["field"] for r in row["entries"]} == {"recovered"}
    assert {r["note"] for r in row["entries"]} == {"capitalBack", "dividends"}
    with vault.change():
        ledger.position(book, dict(id=pos["id"], name="新店名"))
    assert store()["lines"][0]["collected"] == "35"
    update = dict(position=pos["id"], on=END, cost="20", recovered="85", value="-1")
    with pytest.raises(Issue), vault.change():
        commands.update_returns(book, update)
    assert len(book.all("return_entry")) == 2
    assert store()["lines"][0]["cost"] == "80"
    with vault.change():
        commands.update_returns(book, dict(update, value="106"))
    row = store()["lines"][0]
    assert (row["cost"], row["collected"], row["remaining"], row["recoveryRate"]) == (
        "100",
        "120",
        "0",
        "120",
    )
    assert row["returnAmount"] == "126" and row["returnRate"] == "126"
    assert ledger.valuation(book, END)["net"] == "106.00"
    assert ledger.valuation(book, END)["cash"] == "0.00"
    with pytest.raises(Issue), vault.change():
        commands.update_returns(book, dict(position=pos["id"], on=END))
    with pytest.raises(Issue), vault.change():
        commands.update_returns(book, dict(update, section="cards", value="105"))
    assert store()["lines"][0] == row


def test_new_login_personal_only_until_allocation_book_is_chosen(tmp_path):
    with client(tmp_path) as http:
        login = ("个人默认", "test-password-01")
        sign_in(http, *login)
        state = http.get("/api/state").json()
        assert state["scopes"] == state["bookNames"] == {"main": "个人", "family": "合并"}
        assert state["members"] == ["main"] and state["owners"] == {"main": "个人"}
        assert state["canAddEducation"] and "教育基金" not in state["useOptions"]
        assert state["rev"] == 0
        data = dict(name="储蓄", category="活期", unit="CNY", value=100, on=START, share=20)
        assert http.post("/api/mutate/position", json=dict(rev=0, **data)).status_code == 422
        assert http.post("/api/lock", json={}).is_success
        sign_in(http, *login, action="unlock")
        assert http.get("/api/state").json()["scopes"] == state["scopes"]
        new = dict(rev=0, name="成长金", education=True)
        assert http.post("/api/mutate/book", json=new).json()["id"] == "edu"
        assert http.post("/api/mutate/book", json={**new, "rev": 1}).status_code == 409
        assert http.post("/api/mutate/position", json=dict(rev=1, **data)).is_success
        state = http.get("/api/state?scope=edu").json()
        assert state["current"]["net"] == "20.00"
        assert not state["canAddEducation"] and state["useOptions"]["教育基金"]["name"] == "成长金"
        assert http.get("/api/state?scope=family").json()["current"]["net"] == "100.00"


def test_old_empty_book_and_deleted_allocation_book_are_not_new_defaults(vault, book):
    assert books.names(book) == {"main": "个人", "edu": "教育基金", "family": "合并"}
    with vault.change():
        books.manage(book, dict(id="edu", remove=True))
    assert not books.scope_info(book)["canAddEducation"]
    with pytest.raises(Issue), vault.change():
        books.manage(book, dict(education=True, name="不应恢复"))
    assert books.names(book) == {"main": "个人", "family": "合并"}


def test_per_login_state_and_month_end_guards(tmp_path):
    with client(tmp_path) as http:
        sign_in(http, "测试账户", "test-password-00")

        def post(cmd, payload):
            return http.post(
                "/api/mutate/" + cmd, json=dict(rev=http.get("/api/state").json()["rev"], **payload)
            )

        key = post("book", dict(name="新建")).json()["id"]
        assert post("book", dict(id="main", remove=True)).is_success
        state = http.get("/api/state").json()
        assert state["current"]["scope"] == key
        assert "main" not in {row["id"] for row in state["books"]}
        assert post("book", dict(id="main", restore=True)).status_code == 422
        assert post("special", dict(id="education", remove=True)).is_success
        assert post("special", dict(id="education", restore=True)).status_code == 422
        assert "education" not in {r["id"] for r in http.get("/api/special").json()["sections"]}
        assert "education" not in {r["id"] for r in http.get("/api/state").json()["specialLinks"]}
        assert post(
            "position", dict(on=START, name="资金", category="活期", unit="CNY", book=key, value="100")
        ).is_success
        assert http.get("/api/state?scope=" + key).json()["current"]["net"] == "100.00"
        assert post("special", dict(name="汇总", categories=["活期"])).is_success
        assert http.get("/api/special").json()["sections"][-1]["total"] == "100.00"
        pid = http.get("/api/state").json()["positions"][0]["id"]
        for cmd in ["checklist", "checklist_draft"]:
            assert post(cmd, dict(on="2024-02-28", items={pid: "50"})).status_code == 422
        assert post("checklist_draft", dict(on=END, items={pid: "60"})).is_success


def test_edit_links_from_categories_without_overwriting_unrelated_membership(book, vault):
    with vault.change():
        key = ledger.manage_category(
            book, dict(base="活期", name="差旅", specials=["cards", "education"])
        )
        account(book, "差旅备用", categoryKey=key)
        account(book, "收藏", "球星卡", 300)
        configure(book, id="education", remove=True)
        ledger.manage_category(book, dict(key=key, name="出行", specials=["stores"]))
    result = sections(book)
    assert result["cards"]["total"] == "300.00"
    assert result["stores"]["total"] == "100.00"
    assert "education" not in result
    assert ledger.valuation(book, END, "family")["net"] == "400.00"
    with pytest.raises(Issue), vault.change():
        ledger.manage_category(book, dict(key=key, name="出行", specials=["不存在"]))
    with pytest.raises(Issue), vault.change():
        ledger.manage_category(book, dict(key="借款", name="短贷", specials=["education"]))
    with vault.change():
        ledger.manage_category(book, dict(key=key, name="出行", specials=[]))
    assert "education" not in sections(book)
    assert sections(book)["stores"]["categories"] == ["门店权益"]


def test_plans_follow_their_owner_and_legacy_plans_stay_in_main(book, vault):
    with vault.change():
        key = books.manage(book, dict(name="旅行", included=False))["id"]
        book.put("plan", dict(name="旧安排", due=END, amount="90", income=False, done=False))
        p = reports.plan_payment(book, dict(book=key, name="酒店", due=END, amount=50))

    def estimate(scope):
        return reports.liquidity(ledger.valuation(book, END, scope), book.all("plan"))["end"]

    assert estimate("family") == estimate("main") == "-90.00"
    assert estimate(key) == "-50.00"
    with pytest.raises(Issue, match="计划"), vault.change():
        books.manage(book, dict(id=key, remove=True))
    with vault.change():
        books.manage(book, dict(id=key, included=True))
    assert estimate("family") == "-140.00"
    with vault.change():
        reports.plan_payment(book, dict(id=p["id"], done=True))
        books.manage(book, dict(id=key, remove=True))
    with pytest.raises(Issue, match="已删除"), vault.change():
        reports.plan_payment(book, dict(id=p["id"], done=False))


def test_payment_source_and_period_do_not_duplicate_items(book):
    p = account(book, "定存", "定存", due="2024-03-12")
    plan = reports.plan_payment(book, dict(due="2024-04-30", name="汇款", amount="30"))
    view = ledger.valuation(book, END)
    outlook = reports.cash_outlook(view, book.all("plan"))
    assert outlook["plans"] == [plan]
    short, long = outlook["liquidity"]
    assert [short, long] == [reports.liquidity(view, [plan], days) for days in (30, 90)]
    assert len(short["schedule"]) == 1 and short["schedule"][0]["position"] == p["id"]
    assert len(long["schedule"]) == 2 and long["schedule"][1]["planId"] == plan["id"]
    assert short["end"] == "100.00" and long["end"] == "70.00"
    reports.plan_payment(book, dict(id=plan["id"], done=True))
    assert reports.liquidity(view, book.all("plan"), 90)["end"] == "100.00"


@pytest.mark.parametrize(
    "amount", ["0.001", "0.005", "12.999", "1e-3", "9007199254740992.001", "0", "-1", ""]
)
def test_plan_amounts_reject_fractions_of_a_cent_on_create_and_edit(book, amount):
    with pytest.raises(Issue, match="计划金额"):
        reports.plan_payment(book, dict(name="精度", due=END, amount=amount))
    assert not book.all("plan")
    plan = reports.plan_payment(book, dict(name="精度", due=END, amount="9007199254740992.010"))
    assert plan["amount"] == "9007199254740992.01"
    with pytest.raises(Issue, match="计划金额"):
        reports.plan_payment(book, dict(id=plan["id"], action="edit", amount=amount, name="未写入"))
    assert book.all("plan") == [plan]


def test_edit_cancel_restore_and_complete_are_non_posting_and_in_place(book):
    account(book, "现金", amount=100)
    owner = books.manage(book, dict(name="出行", included=False))["id"]
    before = ledger.valuation(book, END)
    originals = book.all("observation")
    plan = reports.plan_payment(book, dict(name="行程", due=END, amount="10.20"))

    def change(**data):
        return reports.plan_payment(book, dict(id=plan["id"], **data))

    def forecast(scope="main", days=30):
        return reports.liquidity(ledger.valuation(book, END, scope), book.all("plan"), days)

    assert forecast()["end"] == "89.80"
    changed = change(action="edit", due="2024-04-30", amount="0.01", name="改期")
    assert changed["id"] == plan["id"]
    assert forecast()["end"] == "100.00" and forecast(days=90)["end"] == "99.99"
    change(action="edit", book=owner, due=END, amount="80.25", income=True)
    assert forecast(owner)["end"] == "80.25" and forecast("family")["end"] == "100.00"
    for invalid in (
        dict(action="cancel"),
        dict(action="edit", book="family"),
        dict(action="restore"),
        dict(done="false"),
        dict(action="edit", income="true"),
        dict(action="edit", unit="BTC"),
        dict(action="edit", due="2024-02-31"),
        dict(action="unknown"),
    ):
        with pytest.raises(Issue):
            change(**invalid)
    cancelled = change(action="cancel", confirm=True)
    assert not cancelled["done"] and cancelled["cancelled"]
    assert not forecast(owner)["schedule"] and forecast(owner)["end"] == "0.00"
    assert all(not b["plans"] for b in books.state(book)["books"])
    with pytest.raises(Issue, match="恢复"):
        change(done=False)
    assert change(action="edit", amount="120.01")["cancelled"]
    assert not forecast(owner)["schedule"]
    change(action="restore")
    assert forecast(owner)["end"] == "120.01"
    change(done=True)
    assert change(action="edit", amount="130.01")["done"]
    assert forecast(owner)["end"] == "0.00"
    with pytest.raises(Issue, match="未完成"):
        change(action="cancel", confirm=True)
    change(done=False)
    assert forecast(owner)["end"] == "130.01" and len(book.all("plan")) == 1
    change(action="cancel", confirm=True)
    assert ledger.valuation(book, END) == before
    books.manage(book, dict(id=owner, remove=True))
    with pytest.raises(Issue, match="已删除"):
        change(action="restore")
    assert ledger.valuation(book, END)["net"] == before["net"]
    assert book.all("observation") == originals and not book.all("event") and not book.all("change")


def test_preexisting_fractional_plans_keep_original_until_explicit_correction(book):
    old = book.put("plan", dict(name="旧计划", amount="0.005", due=END, done=False, income=False))
    view = ledger.valuation(book, END)
    assert reports.liquidity(view, [old])["end"] == "-0.01"
    assert book.require("plan", old["id"])["amount"] == "0.005"
    fixed = reports.plan_payment(book, dict(id=old["id"], action="edit", amount="0.02"))
    assert fixed["book"] == "main" and reports.liquidity(view, [fixed])["end"] == "-0.02"


def test_renaming_or_removing_allocation_owner_preserves_separate_goal(book, vault):
    with vault.change():
        books.manage(book, dict(id="edu", name="进修"))
        p = account(book, "储备", share=20)
    assert ledger.account_options(book)["useOptions"]["教育基金"]["name"] == "进修"
    assert {
        r["name"]: r["amount"] for r in insights.distribution(ledger.valuation(book, END))["资金限制"]
    } == {"进修": "20.00", "自由": "80.00"}
    view = ledger.valuation(book, END, "edu")
    assert "进修份额" in exports.tables(view, [], False)["持仓"][1]
    assert "进修" not in str(exports.tables(view, [], True))
    assert sections(book)["education"]["name"] == "教育基金"
    with vault.change():
        ledger.position(book, dict(id=p["id"], share=0))
        books.manage(book, dict(id="edu", remove=True))
    assert "教育基金" not in ledger.account_options(book)["useOptions"]
    assert "教育基金" not in ledger.account_options(book)["ruleNames"]["use"]
    with vault.change():
        replacement = books.manage(book, dict(name="进修"))["id"]
    assert replacement != "edu"
    assert "教育基金" not in ledger.account_options(book)["useOptions"]
    assert sections(book)["education"]["name"] == "教育基金"


def test_reserve_optional_education_name_and_block_old_duplicate_at_activation(book, vault):
    with vault.change():
        books.initialize(book)
        custom = ledger.manage_option(book, "use", dict(name="日常", base="自由"))
        for key in ("", custom):
            with pytest.raises(Issue, match="保留"):
                ledger.manage_option(book, "use", dict(name="教育基金", key=key, base="自由"))
        book.put("use", {"name": "教育基金", "base": "自由"}, key=custom)
        with pytest.raises(Issue, match="同名"):
            books.manage(book, dict(name="教育基金", education=True))
        assert books.scope_info(book)["canAddEducation"]
        ledger.manage_option(book, "use", dict(key=custom, name="其他储蓄"))
        books.manage(book, dict(name="教育基金", education=True))
    assert ledger.option_list(book, "use")["教育基金"]["base"] == "教育基金"


@pytest.mark.parametrize("ext", ["csv", "xlsx"])
def test_ambiguous_legacy_restriction_requires_correction_before_import(book, vault, ext):
    with vault.change():
        key = book.put("use", dict(name="教育基金", base="自由"))["id"]
        original = account(book, "日常", useKey=key)
        account(book, "划拨", use="教育基金")
    rows = [
        ["账户名称", "分类", "单位", "余额或数量", "资金限制"],
        ["导入", "活期", "CNY", "1000", "教育基金"],
    ]
    data = (
        exports.workbook({"持仓": rows})
        if ext == "xlsx"
        else "\n".join(",".join(r) for r in rows).encode()
    )
    labels = ledger.option_list(book, "use")
    assert labels[key]["name"] != labels["教育基金"]["name"]
    assert len(insights.distribution(ledger.valuation(book, END))["资金限制"]) == 2
    with pytest.raises(Issue, match="重名"):
        migration.preview(book, "资产." + ext, data)
    with vault.change():
        ledger.manage_option(book, "use", dict(key=key, name="生活费"))
        doc = migration.preview(book, "资产." + ext, data)
        migration.commit(book, doc, dict(on=END, choices={doc["rows"][0]["source"]: {}}))
    assert book.require("position", original["id"])["useKey"] == key
    assert ledger.valuation(book, END)["cash"] == "100.00"
    assert ledger.valuation(book, END, "edu")["net"] == "1100.00"
