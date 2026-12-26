"""Synthetic account portfolios, month comparisons, and non-posting analytics."""

from decimal import Decimal

import pytest

from worthline import books, pricing, reports, specials, targets
from worthline import insights as I
from worthline import ledger as L
from worthline import migration as M
from worthline.common import Issue

JAN, FEB = "2025-01-31", "2025-02-28"


def add(book, name, /, category="活期", value=100, unit="CNY", **kw):
    return L.position(book, dict(name=name, category=category, value=value, unit=unit, on=JAN) | kw)


def inspect(book, on=FEB, scope="family"):
    return I.overview(book, L.valuation(book, on, scope))


@pytest.mark.parametrize(
    "on,expected",
    [
        ("2025-02-01", "2024-02-29"),
        ("2024-02-29", "2023-02-28"),
        ("2025-01-07", "2024-01-31"),
        ("2025-12-24", "2024-12-31"),
    ],
)
def test_last_year_date_is_end_of_same_calendar_month(on, expected):
    assert I.last_year_end(on) == expected


def test_tree_year_uses_scoped_dated_balances_quotes_and_zero(book, vault):
    with vault.change():
        before = "2024-02-29"
        bank = add(book, "活期", on=before, share=25)
        foreign = add(book, "外币", unit="USD", on=before, value=10)
        unpriced = add(book, "未报价", unit="HKD", on=before)
        zero = add(book, "原为零", on=before, value=0)
        recent = add(book, "晚一天", on="2024-03-01")
        L.observe(book, bank, "2024-03-01", 150)
        L.observe(book, zero, JAN, 22)
        pricing.set_override(book, dict(on=before, symbol="USD", price="7.0005", reason="模拟"))
        pricing.set_override(book, dict(on=FEB, symbol="USD", price="7.10", reason="模拟"))
    revision = book.rev
    annual = I.tree_year(book, "main", FEB)
    assert annual["on"] == before
    rows = annual["rows"]
    assert rows[bank["id"]]["delta"] == "50.00"
    assert rows[foreign["id"]]["beforeCny"] == "70.005"
    assert rows[foreign["id"]]["delta"] == "0.99"
    assert rows[unpriced["id"]]["beforeCny"] is rows[unpriced["id"]]["delta"] is None
    assert rows[zero["id"]]["before"] == "0" and rows[zero["id"]]["delta"] == "22.00"
    assert recent["id"] not in rows
    assert I.tree_year(book, "edu", FEB)["rows"][bank["id"]]["delta"] == "12.50"
    assert book.rev == revision


def test_pension_deposits_and_total_default_classification():
    def field(c):
        return M.default_fields(M.MAIN, c, "CNY", "原币余额")

    assert field("G9")["use"] == "受限"
    for c in ("G27", "G29", "G34", "G43", "G45", "G52", "G57"):
        assert field(c)["category"] == "定存"
    assert field("G46")["category"] == "理财"
    assert field("G17")["use"] == "受限"
    assert field("G7")["category"] == "活期"


def test_windows_do_not_mix_stores_credit_or_reserved_cash(book, vault):
    with vault.change():
        add(book, "日常", share=25)
        key = L.manage_option(book, "use", dict(name="出游", base="reserved"))
        add(book, "备用", useKey=key)
        add(book, "养老", use="受限")
        add(book, "教育", book="edu")
        add(book, "到期", "定存", due="2025-03-30", share=50)
        add(book, "已过期", "定存", due=JAN)
        add(book, "展期", "定存", due=FEB, renew=True)
        add(book, "不可赎回", "理财")
        add(book, "活钱", "理财", redeemDays="31")
        add(book, "锁定", "理财", redeemDays="3", use="受限")
        add(book, "应收", "应收", due="2025-05-29", certain=True)
        add(book, "待核", "应收", due=FEB)
        add(book, "门店", "门店权益")
        add(book, "负债", "信用卡", due=FEB)
    data = inspect(book)
    assert data["available"] == {"30": "125.00", "90": "325.00"}
    layers = {r["name"]: r["amount"] for r in data["groups"]["流动性"]}
    assert layers["受限或在途"] == "200.00" and layers["非流动资产"] == "100.00"
    assert inspect(book, scope="edu")["available"]["90"] == "0.00"
    assert next(g for g in data["groups"]["资金限制"] if g["name"] == "教育基金")["amount"] == "175.00"
    assert {a["name"] for a in data["checks"] if a["kind"] == "到期"} == {
        "已过期",
        "展期",
        "待核",
        "负债",
    }


def test_allocation_rows_follow_their_purpose_not_the_display_name(book):
    books.manage(book, dict(id="edu", name="自由", included=True))
    split = add(book, "划拨", value=1000, share=25)["id"]
    groups = inspect(book)["groups"]["资金限制"]
    assert [r["name"] for r in groups] == ["自由", "自由"]
    assert [(r["key"], r["amount"], r["parts"]) for r in groups] == [
        ("自由", "750.00", {split: "750.00"}),
        ("教育基金", "250.00", {split: "250.00"}),
    ]
    assert L.valuation(book, FEB)["cash"] == "750.00"
    assert inspect(book, scope="edu")["groups"]["资金限制"][0]["parts"] == {split: "250.00"}
    free = add(book, "不划拨", share=0)["id"]
    dedicated = add(book, "全额", share=100)["id"]
    missing = add(book, "外币", unit="USD", share=25)["id"]
    for n in range(3):
        add(book, f"尾差{n}", value="0.03", share=50)
    by_key = {r["key"]: r for r in inspect(book)["groups"]["资金限制"]}
    assert free in by_key["自由"]["parts"] and free not in by_key["教育基金"]["parts"]
    assert dedicated in by_key["教育基金"]["parts"] and dedicated not in by_key["自由"]["parts"]
    for group in by_key.values():
        assert group["missing"] == 1 and group["parts"][missing] is None
        assert Decimal(group["amount"]) == sum(
            Decimal(x) for x in group["parts"].values() if x is not None
        )


def test_fixed_comparison_includes_debt_and_crypto_but_never_reprices(book, vault):
    with vault.change():
        add(book, "存款", unit="USD")
        add(book, "卡", "信用卡", 40, "USD")
        add(book, "币", "数字资产", "0.002", "BTC")
        pricing.imported(book, FEB, "BTC", 20000, "fake", "测试")
        pricing.imported(book, FEB, "USD", 7, "fake", "测试")
        I.configure(book, {"fx": {"USD": "5", "GBP": ""}})
    view = L.valuation(book, FEB)
    assert view["net"] == "700.00"
    assert inspect(book)["fixed"] == dict(net="500.00", diff="-200.00", missing=[])
    assert L.valuation(book, FEB) == view
    assert I.preferences(book)["fx"] == {"USD": "5"}
    assert inspect(book, JAN)["fixed"]["missing"] == ["BTC"]
    assert inspect(book, JAN)["fixed"]["diff"] is None


@pytest.mark.parametrize(
    "data",
    [{"limit": 101}, {"change": 0}, {"fx": {"BTC": 9}}, {"fx": {"USD": -1}}, {"fx": {"HKD": "NaN"}}],
)
def test_invalid_prefs(book, data):
    with pytest.raises(Issue):
        I.configure(book, data)


def test_month_preview_uses_the_two_dates_and_keeps_the_missing_side_unknown(book, vault):
    with vault.change():
        a = add(book, "储蓄", unit="USD")
        b = add(book, "钱包", "数字资产", 0, "BTC")
        c = add(book, "新账户", on=FEB)
        pricing.imported(book, JAN, "USD", 7, "fake", "测试")
        pricing.imported(book, FEB, "USD", 6, "fake", "测试")
        I.configure(book, {"change": "25"})
    before = book.all("observation")
    data = dict(rev=book.rev, on=FEB, items={a["id"]: "125", b["id"]: "0.000000000000000001"})
    result = I.monthly(book, data)
    rows = result["rows"]
    assert result["previous"] == JAN
    assert rows[a["id"]]["amount"] == "25" and rows[a["id"]]["delta"] == "50.00"
    assert rows[a["id"]]["alert"] and rows[b["id"]]["alert"]
    assert rows[b["id"]]["delta"] is None and rows[b["id"]]["amount"] == "0.000000000000000001"
    assert rows[c["id"]]["before"] is None and rows[c["id"]]["delta"] is None
    assert before == book.all("observation")
    for bad in (dict(rev=0), dict(items={"absent": "keep"}), dict(items={a["id"]: "-2"})):
        with pytest.raises(Issue):
            I.monthly(book, {**data, **bad})


def test_checks_and_tree_do_not_change_account_data(book, vault):
    with vault.change():
        a = add(book, "养老金")
        add(book, "养老金", book="edu")
        add(book, "外币 USD", institution="A")
        add(book, "存款", "定存")
        add(book, "测试", "数字资产", 1, "BTC")
        add(book, "Time deposit")
        book.put("tree", dict(order=[a["id"]], expanded=["银行"], hideZero=True), key="main")
    data = inspect(book, "2025-04-30")
    assert {"流动性", "单位", "核对", "查重", "行情", "到期"} <= {r["kind"] for r in data["checks"]}
    assert data["tree"]["order"] == []
    assert inspect(book, scope="main")["tree"] == {"order": [a["id"]]}
    assert book.require("tree", "main")["hideZero"]


def test_grouping_total_and_digital_mode_guard(book, vault):
    with vault.change():
        add(
            book,
            "代币1",
            "数字资产",
            "0.123456789012345678",
            "BTC",
            wallet="甲",
            network="A",
            area="中国香港",
            region="境外",
            institution="平台",
            custody="交易所",
        )
        add(book, "代币2", "数字资产", "0.000000000000000001", "BTC", wallet="乙", network="B")
        add(book, "合计", "数字资产", 300, "USD", wallet="丙")
        add(book, "账单", "信用卡", 1000)
        pricing.imported(book, FEB, "BTC", 1000, "fake", "测试")
        pricing.imported(book, FEB, "USD", 7, "fake", "测试")
    for data in (
        dict(wallet="甲", unit="CNY"),
        dict(wallet="甲", unit="BTC", network="A"),
        dict(wallet="丙", unit="ETH"),
        dict(wallet="丙", unit="HKD"),
    ):
        with pytest.raises(Issue), vault.change():
            add(book, "应拒绝", "数字资产", **data)
    groups = inspect(book)["groups"]
    assert len(groups["网络"]) == 3 and len(groups["保管位置"]) == 3
    assert {b["name"] for b in groups["托管方式"]} == {"交易所", "未填方式"}
    assert {b["name"] for b in groups["地区"]} == {"Onshore · 未细分", "Offshore · 中国香港"}
    assert {r["name"]: r["quantity"] for r in groups["数字币种"]} == {
        "BTC": "0.123456789012345679",
        "合并估值 · USD": "300",
    }


def test_education_stages_fund_once_and_preserve_old_goal(book, vault):
    with vault.change():
        add(book, "教育基金", book="edu")
        add(book, "拨入", "定存", share=20, value=20)
        specials.manage(book, dict(id="education", categories=["活期", "定存"]), L.category_options(book))
        book.put("settings", dict(goal="250"), key="app")
    assert reports.special_assets(book, FEB)["sections"][0]["plan"]["gap"] == "130.00"
    request = dict(
        year="2030",
        paid="110",
        spent="5",
        stages=[
            dict(name="大学", year="2040", amount="150"),
            dict(name="小学", year="2030", amount="100"),
        ],
    )
    plan, goal = targets.education(request, "")
    with vault.change():
        book.put("education", plan, key="plan")
        book.put("settings", dict(goal=goal), key="app")
    result = reports.special_assets(book, FEB)["sections"][0]["plan"]
    assert goal == "250" and result["growth"] == "15.00"
    assert [r["funded"] for r in result["stages"]] == ["100.00", "20.00"]
    assert targets.progress(book, None)["gap"] is None
    assert L.valuation(book, FEB, "family")["net"] == "120.00"
    with pytest.raises(Issue):
        targets.education(request, "50")
    with pytest.raises(Issue):
        targets.education({"year": "20300"}, "")


def test_store_income_never_adds_cash(book, vault):
    with vault.change():
        p = add(book, "门店", "门店权益", value=120, cost=100, equity=20)
        L.position(book, dict(id=p["id"], dividends="10", capitalBack="15", dividendOn=JAN))
    row = reports.special_assets(book, FEB)["sections"][2]["lines"][0]
    assert (row["remaining"], row["returnAmount"], row["returnRate"]) == ("75", "45", "45")
    assert L.valuation(book, FEB)["cash"] == "0.00"
    assert L.valuation(book, FEB)["net"] == "120.00"
    assert not book.all("event") and not book.all("change")
    with pytest.raises(Issue), vault.change():
        L.position(book, dict(id=p["id"], recovered=-1))


def test_legacy_institutions_are_not_section_names(book, vault):
    with vault.change():
        a = L.position(
            book,
            dict(
                name="合成银行 · G10",
                category="活期",
                value=100,
                unit="CNY",
                on=JAN,
                institution="银行 / Onshore",
            ),
            source="Blance Sheet!G10",
        )
        b = L.position(
            book,
            dict(
                name="合成交易所 · G120",
                category="数字资产",
                value=10,
                unit="USD",
                on=JAN,
                institution="Crypto / Exchange",
            ),
            source="Blance Sheet!G120",
        )
        add(book, "小额", "数字资产", 1, "BTC", institution="保管机构")
        add(book, "总计", "数字资产", 1, "USD", institution="保管机构")
    result = inspect(book)
    assert result["institutions"][a["id"]] == "合成银行"
    assert result["institutions"][b["id"]] == "合成交易所"
    assert any(r["kind"] == "查重" and r["name"] == "总计" for r in result["checks"])


def test_wallet_not_repeated_across_book_or_total_and_components(book, vault):
    with vault.change():
        add(book, "合成钱包", "数字资产", unit="USD")
        add(book, "明细", "数字资产", unit="BTC", wallet="VO")
    with pytest.raises(Issue), vault.change():
        add(book, "合成钱包", "数字资产", unit="ETH")
    with pytest.raises(Issue), vault.change():
        add(book, "另一账本", "数字资产", unit="USD", wallet="vo", book="edu")


def test_frozen_preview_rechecks_latest_proposed_amounts(book, vault):
    with vault.change():
        a = add(book, "同名", value="123", institution="A")
        b = add(book, "同名", value="20", institution="B")
    request = dict(
        on=FEB,
        scope="family",
        kind="month",
        rev=book.rev,
        note="再核对",
        items={a["id"]: dict(mode="keep"), b["id"]: dict(mode="actual", value="123")},
    )
    preview = reports.preview(book, request, prices={})
    assert {i["kind"] for i in preview["checks"]} == {"查重", "环比"}
    assert not book.all("snapshot") and L.valuation(book, FEB)["net"] == "143.00"


def test_overdue_and_zero_do_not_trigger_false_liquidity(book, vault):
    with vault.change():
        add(book, "小数", value=".004")
        add(book, "待收", "应收", ".004", due=FEB, certain=True)
        add(book, "未知", "定存", 0)
        add(book, "缺价", value=20, unit="HKD")
        add(book, "未确认", "理财", redeemDays="")
    result = inspect(book)
    assert result["available"]["30"] == "0.01"
    assert not any(m["name"] == "未知" for m in result["checks"])


@pytest.mark.parametrize(
    "days,cash,near,far",
    [
        (None, 0, 0, 0),
        ("", 0, 0, 0),
        (0, 75, 75, 75),
        ("0", 75, 75, 75),
        (1, 0, 75, 75),
        (30, 0, 75, 75),
        (31, 0, 0, 75),
        (90, 0, 0, 75),
    ],
)
def test_redemption_rules(book, vault, days, cash, near, far):
    with vault.change():
        add(book, "余额", category="活期", calcRule="理财", redeemDays=days, share=25)
        add(book, "投资", category="活期", calcRule="其他资产")
        add(book, "受限", category="理财", redeemDays=0, use="受限")
    view = L.valuation(book, FEB, "family")
    assert view["cash"] == f"{cash}.00"
    assert view["net"] == "300.00"
    assert inspect(book)["available"] == {"30": f"{near}.00", "90": f"{far}.00"}


def test_legacy_zero_needs_explicit_confirmation(book, vault):
    with vault.change():
        pid = add(book, "旧理财", "理财")["id"]
        old = book.require("position", pid)
        old.pop("calcRule")
        old.pop("redeemConfirmed")
        book.put("position", old)
    assert L.valuation(book, FEB, "main")["cash"] == "0.00"
    with vault.change():
        L.position(book, dict(id=pid, note="仅备注"))
    assert L.valuation(book, FEB, "main")["cash"] == "0.00"
    with vault.change():
        L.position(book, dict(id=pid, redeemDays="0"))
    assert L.valuation(book, FEB, "main")["cash"] == "100.00"
    with vault.change():
        L.position(book, dict(id=pid, redeemDays=""))
    assert L.valuation(book, FEB, "main")["cash"] == "0.00"


@pytest.mark.parametrize("category", [c for c in L.CATEGORIES if c not in L.DEBT])
def test_existing_assets_can_switch_every_rule_without_repricing(book, category):
    coin = category == "crypto"
    special = {"cost": 80, "recovered": 15} if category == "门店权益" else {}
    pos = add(
        book,
        "已录入资产",
        category,
        value="0.002" if coin else 280,
        unit="BTC" if coin else "CNY",
        share=25,
        **special,
    )
    if coin:
        pricing.imported(book, FEB, "BTC", 20000, "fake", "测试")
        pricing.imported(book, FEB, "USD", 7, "fake", "测试")
    observations = book.all("observation")
    for rule, fields, cash, near, far, forecast in [
        ("活期", {}, 210, 210, 210, 210),
        ("定存", {"due": "2025-03-30"}, 0, 210, 210, 210),
        ("定存", {"renew": True}, 0, 0, 0, 0),
        ("应收", {"certain": True}, 0, 210, 210, 210),
        ("其他资产", {}, 0, 0, 0, 0),
        ("应收", {}, 0, 0, 0, 0),
        ("理财", {"redeemDays": 31}, 0, 0, 210, 0),
        ("理财", {"redeemDays": "0"}, 210, 210, 210, 210),
        ("其他资产", {}, 0, 0, 0, 0),
        ("理财", {}, 0, 0, 0, 0),
    ]:
        updated = L.position(book, dict(id=pos["id"], calcRule=rule, **fields))
        assert updated["category"] == category
        assert all(updated[k] == pos[k] for k in special)
        view = L.valuation(book, FEB, "family")
        assert view["net"] == "280.00" and view["cash"] == f"{cash}.00"
        assert I.availability(view) == {"30": f"{near}.00", "90": f"{far}.00"}
        assert reports.liquidity(view, [])["end"] == f"{forecast}.00"
        assert L.valuation(book, FEB, "edu")["net"] == "70.00"
        assert book.all("observation") == observations
    with pytest.raises(Issue, match="方向"):
        L.position(book, dict(id=pos["id"], calcRule="借款"))


def test_missing_crypto_price_never_creates_cash(book):
    pos = add(book, "钱包", "crypto", unit="BTC", value="0.05")
    L.position(book, dict(id=pos["id"], calcRule="活期"))
    view = L.valuation(book, FEB)
    assert view["missing"] and view["cash"] == "0.00"
    assert I.availability(view) == {"30": "0.00", "90": "0.00"}


@pytest.mark.parametrize("category", L.DEBT)
def test_debt_cannot_become_available_cash(book, category):
    pos = add(book, "欠款", category)
    with pytest.raises(Issue, match="方向"):
        L.position(book, dict(id=pos["id"], calcRule="活期"))
    assert L.valuation(book, FEB)["net"] == "-100.00"
