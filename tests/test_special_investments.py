"""Portfolio isolation, legacy journals and common trading statement formats."""

import pytest

from worthline import crypto_ledger as crypto
from worthline import ledger, pricing, reports, specials
from worthline.common import Issue, today
from worthline.store import Vault

JAN = "2024-01-15"


def configure(book, **data):
    return specials.manage(book, data, ledger.category_options(book))["id"]


def trade(book, section, kind="trade", **data):
    row = dict(
        section=section,
        book="main",
        kind=kind,
        on=JAN,
        buy="BTC",
        bought="1",
        sell="USD",
        sold="100",
    )
    return crypto.save(book, row | data)["id"]


def summary(book, section):
    return crypto.overview(book, "main", section)["views"]["USD"]


def price(book, symbol, value):
    pricing.set_override(book, dict(on=today(), symbol=symbol, price=value, reason="模拟"))


def test_old_journal_and_new_sections_survive_rename_switch_and_restore(book, vault):
    with vault.change():
        default = specials.CRYPTO
        legacy = trade(book, default)
        row = book.require(crypto.KIND, legacy)
        del row["section"]
        book.put(crypto.KIND, row)
        # A section in an older profile may already have the new preset name.
        book.put(
            "special",
            dict(
                id="custom",
                name="Crypto",
                kind="summary",
                labels={},
                hidden=[],
                extras=[],
                categories=[],
                removed=False,
            ),
        )
        listing = specials.catalog(book)
        assert listing[default]["name"] != listing["custom"]["name"]
        assert summary(book, default)["net"] == "100.00"
        configure(
            book,
            id=default,
            name="账户甲",
            note="主钱包",
            labels={"gain": "损益"},
            hidden=["history"],
        )
        book.put("special", {**book.require("special", default), "currency": "CNY"})
        assert "currency" not in specials.catalog(book)[default]
        second = configure(book, name="账户乙", kind="crypto")
        assert "currency" not in specials.catalog(book)[second]
        other = trade(book, second)
        assert summary(book, second)["net"] == "100.00"
        with pytest.raises(Issue, match="所属专项"):
            crypto.delete(book, dict(id=other, confirm=True))
        with pytest.raises(Issue, match="所属专项"):
            crypto.save(book, {**book.require(crypto.KIND, other), "section": default})
        for change in (dict(remove=True), dict(kind="summary")):
            with pytest.raises(Issue, match="还有"):
                configure(book, id=default, **change)
        with pytest.raises(Issue, match="相同交易"):
            crypto.save(book, {**row, "targetSection": second})
        crypto.save(book, {**row, "targetSection": second, "path": "移入"})
        assert not crypto.overview(book, "main")["rows"]
        assert summary(book, second)["net"] == "200.00"
        configure(book, id=default, remove=True)
        replacement = configure(book, name="账户甲", kind="crypto")
        assert replacement != default and not crypto.overview(book, "main", replacement)["rows"]
        with pytest.raises(Issue):
            trade(book, "cards")
        assert not book.all("position")
    restored = Vault.load(
        None, vault.bytes("example-local-password"), "example-local-password", vault.username
    )
    try:
        assert default not in specials.catalog(restored.ledger)
        assert summary(restored.ledger, second)["net"] == "200.00"
        assert len(crypto.overview(restored.ledger, "main", second)["rows"]) == 2
    finally:
        restored.close()


def test_portfolio_reconciles_only_matching_accounts_and_never_posts(book):
    p = ledger.position(book, dict(name="钱包甲", category="crypto", unit="BTC", on=JAN, value="1"))
    ledger.position(book, dict(name="钱包乙", category="crypto", unit="BTC", on=JAN, value="2"))
    before = ledger.valuation(book, today())
    one = configure(book, kind="crypto", name="自托管", reconcile="selected", accounts=[p["id"]])
    trade(book, one)
    assert summary(book, one)["mismatches"] == 0
    assert summary(book, one)["holdings"][0]["actual"] == "1"
    assert summary(book, specials.CRYPTO)["holdings"][0]["actual"] == "3"
    configure(book, id=one, reconcile="none")
    assert summary(book, one)["holdings"][0]["actual"] is None
    configure(book, id=one, reconcile="all")
    assert summary(book, one)["mismatches"] == 1
    assert ledger.valuation(book, today()) == before
    assert not book.all("estimate") and not book.all("snapshot")
    assert not next(r for r in reports.special_assets(book, today())["sections"] if r["id"] == one)[
        "lines"
    ]
    with pytest.raises(Issue):
        specials.set_category(book, "现金", [one])


def test_private_tokens_and_external_flows_keep_cash_and_prices_independent(book):
    key = configure(book, kind="crypto", name="链上组合", tokens=[dict(symbol="arb", price=3)])
    price(book, "USD", 7)
    trade(book, key, "deposit", buy="ARB", bought=100, usd=200)
    trade(book, key, "reward", buy="ARB", bought=10)
    trade(book, key, "transfer", buy="ARB", bought=50, fee=1, feeUnit="ARB")
    trade(book, key, "withdraw", buy="ARB", bought=9, usd=27)
    usd = summary(book, key)
    assert usd["holdings"][0]["size"] == "100"
    assert (usd["net"], usd["value"], usd["gain"]) == ("173.00", "300.00", "127.00")
    assert set(crypto.overview(book, "main", key)["views"]) == {"USD"}
    assert not any(x["value"] is not None for x in usd["history"])
    assert "ARB" not in pricing.latest(book, today())
    with pytest.raises(Issue, match="未识别"):
        trade(book, specials.CRYPTO, buy="ARB")
    with pytest.raises(Issue, match="已有交易"):
        configure(book, id=key, tokens=[])
    configure(book, id=key, tokens=[dict(symbol="arb", price="")])
    assert summary(book, key)["missing"] == ["ARB"]
    assert summary(book, key)["value"] is None
    assert not book.all("position")


@pytest.mark.parametrize(
    "payload",
    [
        {"reconcile": "selected", "accounts": []},
        {"reconcile": "selected", "accounts": ["other"]},
        {"categories": ["crypto"]},
        {"tokens": [dict(symbol="btc")]},
        {"tokens": [dict(symbol="USD")]},
        {"tokens": [dict(symbol="123")]},
        {"tokens": [dict(symbol="ARB", price=-1)]},
        {"tokens": [dict(symbol="ARB"), dict(symbol="arb")]},
        {"tokens": [dict(symbol="foo/bar")]},
    ],
)
def test_invalid_portfolio_settings(book, payload):
    with pytest.raises(Issue):
        configure(book, name="测试", kind="crypto", **payload)


def test_third_token_fee_is_charged_once_and_can_cause_a_shortage(book):
    key = specials.CRYPTO
    price(book, "BTC", 140)
    price(book, "BNB", 20)
    trade(book, key, buy="BNB", bought=1, sold=20)
    trade(book, key, feeUnit="BNB", fee=".25")
    stats = summary(book, key)
    assert (stats["net"], stats["value"], stats["gain"]) == ("120.00", "155.00", "35.00")
    assert stats["realized"] == "-5.00" and stats["unrealized"] == "40.00"
    trade(book, key, kind="transfer", buy="BTC", bought=".1", feeUnit="BNB", fee="1")
    assert summary(book, key)["gain"] is None
    assert crypto.overview(book, "main", key)["rows"][0]["short"]


def test_pair_csv_uses_actual_time_directions_and_fee_currency_and_separate_duplicates(book):
    from worthline import crypto_sheet, crypto_table

    key = configure(book, kind="crypto", name="量化", tokens=[dict(symbol="LINK", price="25")])
    blob = (
        "Date(UTC),Pair,Side,Executed,Price,Total,Fee,Exchange,Note\n"
        "2024-01-01 18:04:01,LINKUSDT,SELL,1 LINK,22,22 USDT,0.01 BNB,A,partial\n"
        "2024-01-01 17:02:00,LINK/USDT,BUY,2,21,,0.02BNB,A,buy\n"
        "2024-01-01 20:00:00,BTC-USDT,BUY,0.00011,42000,4.61 USDT,0,A,actual"
    ).encode("utf-8-sig")
    tabs = crypto_table.read(blob, "csv")
    doc = crypto_sheet.mapped_preview(book, "main", key, tabs)
    assert not doc["pending"]
    sale, purchase, third = doc["rows"]
    assert not any(r.get("error") for r in doc["rows"])
    assert sale["on"] == "2024-01-02" and sale["clock"] > purchase["clock"]
    assert "order" not in sale and "order" not in purchase
    assert (sale["sell"], sale["sold"], sale["buy"], sale["bought"]) == ("LINK", "1", "USDT", "22")
    assert purchase["sell"] == "USDT" and purchase["sold"] == "42" and purchase["feeUnit"] == "BNB"
    assert third["sold"] == "4.61" and sale["path"] == "A"
    choices = {r["key"]: {} for r in doc["rows"]}
    with pytest.raises(Issue, match="原专项"):
        crypto_sheet.commit(book, doc, dict(id=doc["id"], choices=choices))
    assert crypto_sheet.commit(book, doc, dict(id=doc["id"], choices=choices, section=key)) == {
        "count": 3
    }
    assert all(r["duplicate"] for r in crypto_sheet.mapped_preview(book, "main", key, tabs)["rows"])
    default = crypto_sheet.mapped_preview(book, "main", specials.CRYPTO, tabs)
    assert "LINK" in default["rows"][0]["error"] and not default["rows"][2]["duplicate"]
    assert not crypto.overview(book, "main")["rows"]
    rows = crypto.overview(book, "main", key)["rows"]
    assert [row["clock"][:8] for row in rows] == ["04:00:00", "02:04:01", "01:02:00"]


def test_remap_columns_skip_sheet_and_preserve_exact_units(book):
    from io import BytesIO

    import openpyxl

    from worthline import crypto_sheet, crypto_table

    wb = openpyxl.Workbook()
    s = wb.active
    s.title = "说明"
    s.append(["不参与导入"])
    s.append(["说明内容"])
    s = wb.create_sheet("2月")
    s.append(["流入", "时间戳", "资产A", "资产B", "流出", "钱包", "其他数据"])
    s.append([".022200000000000000003", "2024/02/03", "USDT", "BTC", "1,151.25", "A", "ignore"])
    stream = BytesIO()
    wb.save(stream)
    tabs = crypto_table.read(stream.getvalue())
    doc = crypto_sheet.mapped_preview(book, "main", specials.CRYPTO, tabs)
    assert doc["pending"] and not doc["rows"]
    assert not {"tables", "pinned"}.intersection(crypto_sheet.public(doc))
    layout = doc["mapping"]
    layout[0]["include"] = False
    layout[1]["columns"] = dict(on=1, sell=2, sold=4, buy=3, bought=0, path=5)
    data = dict(id=doc["id"], mapping=layout)
    mapped = crypto_sheet.remap(book, doc, data)
    assert len(mapped["rows"]) == 1
    row = mapped["rows"][0]
    assert (
        row["key"] == "2月!2" and row["sold"] == "1151.25" and row["bought"] == "0.022200000000000000003"
    )
    assert not book.all(crypto.KIND)
    layout[1]["columns"]["sold"] = 0
    with pytest.raises(Issue, match="重复使用"):
        crypto_sheet.remap(book, doc, data)
    with pytest.raises(Issue, match="重新选择"):
        crypto_sheet.remap(book, mapped, data)


def test_csv_mapping_api_is_bound_to_session_revision_and_preview(tmp_path):
    from local_api import client, sign_in

    with client(tmp_path / "ledger") as http:
        sign_in(http, "测试用户", "synthetic-secret-pass")
        path = "/api/crypto/preview?fmt=csv&owner=main"
        data = b"D,P,S,Q,V\n2024/1/1,BTC/USD,BUY,0.01,50000\n"
        preview = http.post(path, content=data).json()
        assert preview["pending"] and not preview["rows"] and "tables" not in preview
        payload = dict(
            id=preview["id"],
            mapping=[dict(mode="pair", columns=dict(on=0, pair=1, side=2, quantity=3, price=4))],
        )
        ready = http.post("/api/crypto/map", json=payload).json()
        assert not ready["pending"] and ready["rows"][0]["sold"] == "500"
        assert http.post("/api/crypto/map", json=payload).status_code == 409
        assert not http.get("/api/crypto").json()["rows"]
        change = dict(id=ready["id"], rev=ready["rev"], choices={"CSV!2": {}})
        assert http.post("/api/mutate/crypto_import", json=change).status_code == 200
        assert http.get("/api/crypto").json()["rows"][0]["bought"] == "0.01"
        assert http.post("/api/mutate/crypto_import", json=change).status_code == 409
        assert http.get("/api/crypto?section=cards").status_code == 409


@pytest.mark.parametrize(
    "body,expected",
    [
        ("BTC/USDT,BUY,1,2 USDC,0", "单位"),
        ("BTC/USDT,BUY,2 ETH,10,0", "单位"),
        ("BTC/USDT,SELL,0,11,0", "大于零"),
        ("BTC/USDT,BUY,2,10,.25", "手续费币种"),
        ("BTC/USDT,OTHER,1,1,0", "买入或卖出"),
        ("BTC/USDT,BUY,1,1,0.1 USD", "手续费币种"),
        ("BTC/USDT,SELL,1,1,0.10 XYZ", "手续费币种"),
    ],
)
def test_unusable_csv_values_are_flagged_and_cannot_be_committed(book, body, expected):
    from worthline import crypto_sheet, crypto_table

    tables = crypto_table.read(("Date,Symbol,Side,Qty,Price,Fee\n2024-01-01," + body).encode(), "csv")
    doc = crypto_sheet.mapped_preview(book, "main", specials.CRYPTO, tables)
    assert expected in doc["rows"][0]["error"]
    with pytest.raises(Issue):
        crypto_sheet.commit(book, doc, dict(id=doc["id"], choices={"CSV!2": {}}))
    assert not book.all(crypto.KIND)


def test_distinct_exchange_fills_do_not_collide_and_legacy_rows_remain_protected(book):
    from worthline import crypto_sheet, crypto_table

    header = "Date(UTC),Pair,Side,Executed,Price,Platform\n"

    def preview(*times):
        body = header + "".join(f"{stamp},BTCUSD,BUY,0.001,70000,A\n" for stamp in times)
        tables = crypto_table.read(body.encode(), "csv")
        return crypto_sheet.mapped_preview(book, "main", specials.CRYPTO, tables)

    one, two = "2024-01-02 08:00:01.123", "2024-01-02 08:00:01.234"
    doc = preview(one, two, one)
    assert [r["duplicate"] for r in doc["rows"]] == [False, False, True]
    assert crypto_sheet.commit(book, doc, dict(id=doc["id"], choices={"CSV!2": {}, "CSV!3": {}})) == {
        "count": 2
    }
    assert [r["duplicate"] for r in preview(two, one)["rows"]] == [True, True]
    assert preview("2024-01-02")["rows"][0]["duplicate"]
    assert summary(book, specials.CRYPTO)["net"] == "140.00"
    entries = book.all(crypto.KIND)
    assert len(entries) == 2
    legacy = {**entries[0]}
    legacy.pop("clock")
    book.put(crypto.KIND, legacy)
    assert preview("2024-01-02 10:12")["rows"][0]["duplicate"]


def test_date_only_xlsx_keeps_calendar_day_without_inventing_midnight(book):
    from datetime import date
    from io import BytesIO

    import openpyxl

    from worthline import crypto_sheet

    xlsx = openpyxl.Workbook()
    xlsx.active.append(["日期", "卖出", "卖出数量", "买入", "买入数量", "路径"])
    xlsx.active.append([date(2024, 1, 2), "USD", 70, "BTC", "0.001", "A"])
    stream = BytesIO()
    xlsx.save(stream)
    [row] = crypto_sheet.parse(stream.getvalue())
    assert row["on"] == "2024-01-02" and not row["clock"]
