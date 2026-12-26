"""Synthetic USD portfolios, spreadsheet review and vault isolation."""

import json
from datetime import date, datetime, time
from decimal import Decimal as D
from io import BytesIO
from zipfile import ZipFile

import openpyxl
import pytest
from local_api import client, sign_in

from worthline import books, crypto_sheet, crypto_table, ledger, pricing, reports, specials
from worthline import crypto_ledger as crypto
from worthline.common import Issue, today

JAN, FEB, MAR = "2024-01-02", "2024-02-06", "2024-03-08"


def trade(book, /, on, sell, sold, buy, bought, **more):
    data = dict(book="main", on=on, sell=sell, sold=sold, buy=buy, bought=bought) | more
    return crypto.save(book, data)["id"]


def prices(book, on=None, **values):
    for s, n in values.items():
        pricing.set_override(book, dict(on=on or today(), symbol=s, price=n, reason="模拟"))


def view(book, scope="main"):
    return crypto.overview(book, scope)["views"]["USD"]


def test_wall_reads_once_and_matches_each_book_without_returning_the_journal(book, monkeypatch):
    sections = [specials.CRYPTO]
    for name in ("组合甲", "组合乙"):
        sections.append(specials.manage(book, {"name": name, "kind": "crypto"}, {})["id"])
    prices(book, BTC=70000, USDT=1)
    for section in sections:
        trade(book, JAN, "USD", 100, "BTC", ".002", section=section, note="只在详情读取")
        trade(book, FEB, "BTC", ".001", "USDT", 65, section=section)
        trade(book, MAR, "USD", 80, "BTC", ".001", book="edu", section=section)
    ledger.position(book, dict(name="对账", category="crypto", unit="BTC", value="1", on=JAN))
    read = book.all
    for scope in ("main", "edu", "family"):
        expected = {key: crypto.overview(book, scope, key) for key in sections}
        calls = []

        def counted(kind, calls=calls):
            calls.append(kind)
            return read(kind)

        with monkeypatch.context() as patch:
            patch.setattr(book, "all", counted)
            data = reports.special_assets(book, today(), scope=scope)
        assert calls.count(crypto.KIND) == calls.count("quote") == 1
        wall = {s["id"]: s for s in data["sections"] if s["kind"] == "crypto"}
        assert set(wall) == set(sections)
        assert "只在详情读取" not in str(wall)
        for key, section in wall.items():
            assert section["tradeBooks"] == {"main": 2, "edu": 1}
            summary, full = section["summary"], expected[key]
            view = full["views"]["USD"]
            assert summary["count"] == len(full["rows"])
            assert summary["estimated"] == full["estimated"] == int(scope != "edu")
            assert summary["holdingCount"] == len(view["holdings"])
            assert summary["short"] == sum(row["short"] for row in full["rows"])
            assert not {"holdings", "distribution", "history", "rows"} & summary["view"].keys()
            assert summary["view"] == {k: view[k] for k in summary["view"]}
    assert not any("summary" in s for s in reports.special_assets(book, today())["sections"])
    with pytest.raises(Issue):
        reports.special_assets(book, today(), scope="unavailable")


def test_original_fiat_sale_to_stablecoin_and_usd_history(book):
    prices(book, JAN, USD=7)
    prices(book, FEB, USD=7, USDT=1)
    prices(book, MAR, USD=7, USDT=1, BTC=77000)
    prices(book, "2024-02-29", USD=7, USDT=1, BTC=70000)
    prices(book, USD=7, BTC=75000, USDT=1)
    trade(book, JAN, "CNY", 7000, "USDT", 1000)
    trade(book, FEB, "USDT", 600, "BTC", ".01")
    trade(book, MAR, "BTC", ".002", "USDT", 150)
    assert set(crypto.overview(book, "main")["views"]) == {"USD"}
    usd = view(book)
    assert (usd["net"], usd["value"], usd["gain"]) == ("1000.00", "1150.00", "150.00")
    assert (usd["realized"], usd["unrealized"], usd["withdrawals"]) == ("30.00", "120.00", "0.00")
    btc, stable = usd["holdings"]
    assert (btc["size"], btc["cost"], btc["value"]) == ("0.008", "480.00", "600.00")
    assert stable["size"] == "550"
    assert [p["unit"] for p in usd["distribution"]] == ["BTC", "USDT"]
    assert usd["history"][0]["value"] is None
    assert usd["history"][1] == dict(
        on="2024-02-29", net="1000.00", invested="1000.00", value="1100.00", gain="100.00", opening="0.00"
    )
    prices(book, USD=8)
    assert view(book) == usd
    assert not any(book.all(k) for k in ("position", "snapshot", "estimate", "plan", "event", "change"))


def test_cost_pools_with_fees_wallet_transfers_and_profit_in_usd(book):
    # Entry fees in fiat and tokens. A transfer consumes only its network fee.
    trade(book, JAN, "USD", 99, "ETH", 1, feeUnit="USD", fee=1)
    trade(book, FEB, "USD", 300, "ETH", "1.1", feeUnit="ETH", fee=".1")
    trade(book, FEB, "", 0, "ETH", ".4", kind="transfer", feeUnit="ETH", fee=".02")
    trade(book, MAR, "ETH", ".98", "USD", 260, feeUnit="USD", fee=10)
    prices(book, ETH=250, USD=7)
    usd = view(book)
    h = usd["holdings"][0]
    assert (h["average"], h["size"], h["cost"]) == ("200", "1", "200.00")
    assert (usd["deposits"], usd["withdrawals"], usd["net"]) == ("400.00", "250.00", "150.00")
    assert (usd["realized"], usd["unrealized"], usd["gain"]) == ("50.00", "50.00", "100.00")
    trade(book, MAR, "ETH", ".99", "USD", 300, fee=".01", feeUnit="ETH")
    usd = view(book)
    assert usd["holdings"][0]["size"] == "0"
    assert usd["value"] == "0.00" and usd["gain"] == usd["realized"] == "150.00"


def test_estimate_yields_to_trade_day_quotes_but_never_sets_spot_prices(book):
    prices(book, "2024-01-01", USD=7, USDT=1)
    prices(book, USD=8, BTC=90000, USDT=".98")
    trade(book, JAN, "SGD", 150, "USDT", 100)
    tid = trade(book, FEB, "USDT", 90, "BTC", ".001")
    assert view(book)["net"] == "100.00" and view(book)["pending"] == 0
    assert view(book)["gain"] == "-0.20" and view(book)["value"] == "99.80"
    rows = crypto.overview(book, "main")["rows"]
    assert all(row["values"]["USD"]["estimated"] for row in rows)
    crypto.save(book, {**rows[0], "note": "改备注不锁定估算"})
    prices(book, JAN, SGD=5, USD=6)
    prices(book, FEB, USDT=".99")
    assert all(
        r["values"]["USD"]["source"].startswith("后补参考") for r in crypto.overview(book, "main")["rows"]
    )
    assert view(book)["pending"] == 0
    assert view(book)["gain"] == "-25.20"
    row = book.require(crypto.KIND, tid)
    crypto.save(book, {**row, "note": "锁定交易日参考值"})
    prices(book, FEB, USDT="1.01")
    saved = book.require(crypto.KIND, tid)
    crypto.save(book, {**saved, "note": "改备注"})
    assert view(book)["holdings"][0]["cost"] == "89.10"
    crypto.save(book, {**saved, "refresh": True})
    assert view(book)["holdings"][0]["cost"] == "90.90"
    assert view(book)["gain"] == "-25.20"


def test_old_pending_batch_reprices_history_without_writing_the_ledger(book, vault):
    from worthline.store import Vault

    with vault.change():
        # Pre-existing imports have no USD fix. One has only a local-currency cost.
        for on, sell, sold, buy, bought in [
            (JAN, "CNY", 7100, "USDT", 1000),
            (FEB, "USDT", 600, "BTC", ".01"),
            (MAR, "BTC", ".002", "USDC", 150),
            (MAR, "USDC", 50, "CNY", 350),
        ]:
            trade_row = crypto.normalize(
                dict(on=on, sell=sell, sold=sold, buy=buy, bought=bought), "main"
            )
            fixed = {"CNY": {"amount": "7100", "source": "旧折算"}} if on == JAN else {}
            book.put(crypto.KIND, dict(trade_row, fixed=fixed, sheet="BTC", line=2))
        prices(book, "2024-02-29", BTC=70000, USDT=".98")
        prices(book, BTC=75000, USDT=".98", USDC="1.01")

    restored = Vault.load(None, vault.bytes("stable-preview-2026"), "stable-preview-2026", vault.username)
    try:
        old = restored.ledger
        before = old.db.serialize()
        data = crypto.overview(old, "main")
        entries = [r["values"]["USD"] for r in reversed(data["rows"])]
        assert [v["amount"] for v in entries] == ["1000", "600", "150", "50"]
        assert all(v["estimated"] and "后补参考" not in v["source"] for v in entries)
        usd = data["views"]["USD"]
        assert (usd["pending"], usd["invested"], usd["gain"]) == (0, "950.00", "143.00")
        assert (usd["realized"], usd["unrealized"]) == ("30.00", "113.00")
        assert usd["history"][1]["gain"] == "92.00"
        assert crypto.overview(old, "main") == data
        assert old.db.serialize() == before
    finally:
        restored.close()


def test_stable_estimates_use_gross_units_once_and_allow_a_manual_override(book):
    trade(book, JAN, "", 0, "USDC", 120, kind="deposit", fee=1, feeUnit="USDC")
    swap = trade(book, FEB, "USDC", 100, "USDT", 99, fee=2, feeUnit="USDC")
    trade(book, MAR, "", 0, "USDT", 50, kind="withdraw", fee=1, feeUnit="USDT")
    data = crypto.overview(book, "main")
    withdrawal, conversion, deposit = [r["values"]["USD"] for r in data["rows"]]
    assert conversion == {"amount": "100", "source": "1 USDC ≈ 1 USD", "estimated": True}
    assert (deposit["amount"], withdrawal["amount"]) == ("120", "50")
    usd = data["views"]["USD"]
    assert usd["missing"] == ["USDC", "USDT"] and usd["pending"] == 0
    assert [h["size"] for h in usd["holdings"]] == ["17", "48"]
    assert usd["value"] is None and usd["gain"] is None
    crypto.save(book, {**book.require(crypto.KIND, swap), "usd": "98.3"})
    prices(book, FEB, USDC=".99")
    assert crypto.overview(book, "main")["rows"][1]["values"]["USD"] == {
        "amount": "98.3",
        "source": "手填总额",
    }


def test_only_usdt_and_usdc_settlement_legs_can_supply_estimates(book):
    trade(book, JAN, "", 0, "USDT", 1, kind="opening")
    trade(book, JAN, "", 0, "USDC", 2, kind="reward")
    trade(book, JAN, "", 0, "USDC", 1, kind="transfer")
    trade(book, JAN, "USD", "31.2", "USDT", 31)
    trade(book, JAN, "BTC", 1, "ETH", 2, feeUnit="USDC", fee=1)
    trade(book, JAN, "XUSD", 4, "XSGD", 5)
    rows = crypto.overview(book, "main")["rows"]
    assert not any(r["values"].get("USD", {}).get("estimated") for r in rows)
    assert [r["values"].get("USD", {}).get("amount") for r in rows] == [
        None,
        None,
        "31.2",
        "0",
        "0",
        None,
    ]
    assert view(book)["pending"] == 3


def test_opening_positions_and_duplicate_check_follow_insertion_order(book):
    prices(book, BTC=300)
    trade(book, JAN, "USD", 100, "BTC", 1)
    sale = trade(book, JAN, "BTC", 1, "USD", 200)
    row = book.require(crypto.KIND, sale)
    assert "order" not in row
    crypto.save(book, {**row, "order": 1})
    assert view(book)["gain"] == view(book)["realized"] == "100.00"
    with pytest.raises(Issue, match="相同交易"):
        crypto.save(book, {**row, "id": ""})
    trade(book, JAN, "", 0, "BTC", 1, kind="opening", usd=50)
    usd = view(book)
    assert (usd["opening"], usd["net"], usd["gain"], usd["realized"]) == (
        "50.00",
        "-100.00",
        "350.00",
        "125.00",
    )
    with pytest.raises(Issue, match="确认删除"):
        crypto.delete(book, {"id": sale})
    crypto.delete(book, {"id": sale, "confirm": True})
    assert view(book)["holdings"][0]["cost"] == "150.00"
    assert view(book)["gain"] == "450.00"


def test_investment_includes_opening_before_rounding_in_all_periods(book):
    prices(book, BTC=100)
    prices(book, "2024-01-31", BTC=50)
    trade(book, JAN, "", 0, "BTC", 1, kind="opening", usd="3.004")
    trade(book, JAN, "USD", "2.004", "BTC", 1)
    trade(book, FEB, "BTC", 1, "USD", 8)
    usd = view(book)
    jan = usd["history"][0]
    assert (jan["invested"], jan["value"], jan["gain"]) == ("5.01", "100.00", "94.99")
    assert (usd["invested"], usd["value"], usd["gain"]) == ("-2.99", "100.00", "102.99")
    assert usd["history"][1]["invested"] == usd["invested"]


def test_holding_weights_use_each_books_value_before_rounding(book):
    other = books.manage(book, dict(name="第二账本", included=True))["id"]
    trade(book, JAN, "USD", 10, "BTC", "0.001")
    trade(book, JAN, "USD", 20, "BTC", "0.003", book=other)
    usd = view(book, "family")
    assert all(h["percent"] is None for h in usd["holdings"])
    prices(book, BTC=1)
    usd = view(book, "family")
    assert {h["book"]: h["percent"] for h in usd["holdings"]} == {"main": "25.00", other: "75.00"}
    assert usd["distribution"][0]["percent"] == "100.00"
    assert view(book)["holdings"][0]["percent"] == "100.00"


def test_usd_spot_needs_no_exchange_rate(book):
    prices(book, BTC=101)
    trade(book, JAN, "USD", "100.005", "BTC", "1.000000000000000001")
    original = view(book)
    assert original["gain"] == "1.00"
    assert not original["missing"] and not original["pending"]
    assert original["value"] == "101.00"
    assert original["holdings"][0]["size"] == "1.000000000000000001"
    prices(book, USD=7)
    prices(book, JAN, USD=6)
    assert view(book) == original


def test_current_currency_without_purchase_basis_and_without_current_prices(book):
    trade(book, JAN, "", "0", "SOL", 2, kind="opening")
    prices(book, JAN, USD=6, SOL=100)
    assert view(book)["opening"] is None
    assert view(book)["invested"] is None
    assert view(book)["missing"] == ["SOL"]
    prices(book, SOL=50)
    assert view(book)["gain"] is None
    row = book.all(crypto.KIND)[0]
    crypto.save(book, {**row, "usd": 0})
    assert view(book)["invested"] == "0.00"
    assert view(book)["gain"] == "100.00"


def test_scope_and_physical_reconciliation_never_merge_cost_pools(book):
    other = books.manage(book, dict(name="第二账本", included=True))["id"]
    prices(book, BTC=120, USD=7)
    trade(book, JAN, "USD", 20, "BTC", 1)
    trade(book, JAN, "USD", 100, "BTC", 1, book=other)
    trade(book, FEB, "BTC", 1, "USD", 120, book=other)
    both = view(book, "family")
    assert (both["realized"], both["unrealized"]) == ("20.00", "100.00")
    prices(book, USD=7, BTC=120)
    pos = ledger.position(
        book, dict(name="数量", category="crypto", unit="BTC", on=JAN, value=2, book="main")
    )
    ledger.position(book, dict(name="总额", category="crypto", unit="CNY", on=JAN, value=90, book="main"))
    actual = ledger.valuation(book, today(), "family")
    assert crypto.overview(book, "main")["excluded"] == 1
    assert view(book)["mismatches"] == 1 and view(book)["gain"] is None
    assert view(book)["holdings"][0]["difference"] == "-1"
    assert ledger.valuation(book, today(), "family") == actual
    ledger.record_balance(book, dict(id=pos["id"], on=today(), value=1))
    assert view(book)["gain"] == "100.00"
    books.manage(book, dict(id=other, included=False))
    assert view(book, "family") == view(book)
    with pytest.raises(Issue, match="Crypto"):
        books.manage(book, dict(id=other, remove=True))
    with pytest.raises(Issue, match="所属账本"):
        trade(book, JAN, "USD", 1, "BTC", 1, book="family")
    with pytest.raises(Issue):
        view(book, "invalid")


@pytest.mark.parametrize(
    "edit",
    [
        dict(fee=1, feeUnit="CNY"),
        dict(fee=1, feeUnit="BTC"),
        dict(fee=-1),
        dict(kind="opening", usd=-1),
        dict(sell="USDC", usd="0"),
        dict(sold="NaN"),
        dict(sell="BTC"),
        dict(buy="CNY"),
        dict(buy="NEW"),
        dict(bought=0),
        dict(kind="opening", fee=1, feeUnit="BTC"),
        dict(note="X" * 601),
        dict(on="2300-01-01"),
        dict(sell="SGD", usd=-1),
        dict(kind="income"),
    ],
)
def test_invalid_trade_rejected(book, edit):
    with pytest.raises(Issue):
        crypto.save(book, dict(book="main", on=JAN, sell="USD", sold=20, buy="BTC", bought=1) | edit)
    assert not book.all(crypto.KIND)


def workbook(*tabs):
    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    for name, data in tabs:
        sheet = wb.create_sheet(name)
        for row in data:
            sheet.append(row)
    out = BytesIO()
    wb.save(out)
    return out.getvalue()


def preview_workbook(book, blob):
    return crypto_sheet.mapped_preview(book, "main", specials.CRYPTO, crypto_table.read(blob))


def sample():
    return workbook(
        (
            "BTC",
            [
                crypto_table.HEADERS,
                [datetime(2024, 2, 6), "USDC/USDT", "12.5", "BTC", ".001", "路径乙", "原始备注"],
                [datetime(2024, 1, 2), "RMB", 700, "BTC", "0.001000000000000001", "路径甲"],
            ],
        ),
        ("Non-BTC", [crypto_table.HEADERS, [JAN, "USDT", 15, "SOL", 0.15, "路径乙"]]),
        (
            "Fiat-Crypto",
            [
                crypto_table.HEADERS + ("美元总额", "手续费", "手续费币种"),
                [JAN, "SGD", 70, "USDT", 50, "路径乙", 51, 1, "USDT"],
                [],
                [JAN, "USD", 40, "USDC", 40, "路径甲"],
            ],
        ),
    )


def test_sheet_selection_split_and_no_double_import(book):
    doc = preview_workbook(book, sample())
    mixed, direct, swap, deposit, last = doc["rows"]
    assert (mixed["sheet"], mixed["line"], mixed["mixed"]) == ("BTC", 2, ["USDC", "USDT"])
    assert (
        direct["buy"] == "BTC" and direct["sell"] == "CNY" and direct["bought"] == "0.001000000000000001"
    )
    assert deposit["values"]["USD"]["amount"] == "51"
    assert swap["values"]["USD"] == {"amount": "15", "estimated": True, "source": "1 USDT ≈ 1 USD"}
    assert direct["values"] == {}
    assert not any({"order", "sameDay"} & r.keys() for r in doc["rows"])
    choices = {r["key"]: {} for r in doc["rows"]}
    data = dict(id=doc["id"], choices=choices)
    with pytest.raises(Issue, match="指定"):
        crypto_sheet.commit(book, doc, data)
    choices[mixed["key"]] = dict(sell="split", sold="13", bought=".0003")
    with pytest.raises(Issue, match="拆分"):
        crypto_sheet.commit(book, doc, data)
    assert not book.all(crypto.KIND)
    choices[mixed["key"]].update(sold="4.5")
    assert crypto_sheet.commit(book, doc, data) == {"count": 6}
    rows = crypto.overview(book, "main")["rows"]
    assert not any({"sheet", "line", "order", "cny"} & r.keys() for r in book.all(crypto.KIND))
    assert not any({"sheet", "line", "order", "cny", "origin"} & r.keys() for r in rows)
    split = [r for r in rows if r["note"] == "原始备注"]
    assert {r["sell"]: r["sold"] for r in split} == {"USDC": "4.5", "USDT": "8"}
    assert all(r["values"]["USD"]["amount"] == r["sold"] for r in split)
    assert view(book)["pending"] == 1
    assert sum(D(r["bought"]) for r in split) == D(".001")
    assert not any(r["short"] for r in rows)
    again = preview_workbook(book, sample())
    assert all(r["duplicate"] for r in again["rows"])
    with pytest.raises(Issue, match="相同记录"):
        crypto_sheet.commit(book, again, {**data, "id": again["id"]})
    assert len(book.all(crypto.KIND)) == 6
    crypto_sheet.commit(
        book, again, dict(id=again["id"], choices={last["key"]: {"allowDuplicate": True}})
    )
    assert len(book.all(crypto.KIND)) == 7


def test_workbook_limit_is_shared_by_nonempty_sheets():
    fill = [JAN, "USD", 100, "BTC", 1, ""]
    first = ("A", [crypto_table.HEADERS] + [fill] * 1999)
    empty = ("empty", [])
    second = [crypto_table.HEADERS, fill]
    tabs = crypto_table.read(workbook(first, empty, ("B", second)))
    assert [len(t["body"]) for t in tabs] == [1999, 1]
    with pytest.raises(Issue, match="2000"):
        crypto_table.read(workbook(first, empty, ("B", [*second, fill])))


def test_bad_workbook_or_line_does_not_post(book):
    with pytest.raises(Issue, match="读取"):
        crypto_table.read(b"nonsense")
    with pytest.raises(Issue, match="首行"):
        doc = preview_workbook(book, workbook(("A", [["wrong"]])))
        assert doc["pending"] and not doc["rows"]
        crypto_sheet.remap(book, doc, dict(id=doc["id"], mapping=doc["mapping"]))
    with pytest.raises(Issue, match="公式"):
        crypto_table.read(workbook(("A", [crypto_table.HEADERS, [JAN, "CNY", "=1+1", "BTC", 1, ""]])))
    with pytest.raises(Issue, match="宏"):
        payload = BytesIO(sample())
        with ZipFile(payload, "a") as archive:
            archive.writestr("xl/vbaProject.bin", b"empty")
        crypto_table.read(payload.getvalue())
    blob = workbook(
        ("A", [crypto_table.HEADERS, [JAN, "usd", 1, "BTC", 1, ""], [FEB, "CNY", 1, "BTC", 0, ""]])
    )
    doc = preview_workbook(book, blob)
    assert "error" not in doc["rows"][0] and "error" in doc["rows"][1]
    with pytest.raises(Issue, match="更正原表"):
        crypto_sheet.commit(book, doc, dict(id=doc["id"], choices={"A!2": {}, "A!3": {}}))
    assert not book.all(crypto.KIND)
    crypto_sheet.commit(book, doc, dict(id=doc["id"], choices={"A!2": {}}))
    assert book.all(crypto.KIND)[0]["sell"] == "USD"


def test_api_preview_revision_protection_no_posting_backup_and_restore(tmp_path):
    name, password = "模拟", "synthetic-crypto-2026"
    with client(tmp_path / "source") as http:
        endpoint = "/api/crypto/preview?owner=main"
        assert http.get("/api/crypto").status_code == 401
        assert http.post(endpoint, content=sample()).status_code == 401
        sign_in(http, name, password)
        rt = http.app.state.runtime
        book = rt.vault.ledger
        pos = ledger.position(book, dict(name="余额", category="活期", unit="CNY", value=123, on=JAN))
        snap = reports.freeze(
            book, dict(scope="main", kind="point", on=JAN, items={pos["id"]: {"mode": "keep"}})
        )
        initial = http.get("/api/state").json()
        before = book.counts()
        preview = http.post(endpoint, content=sample()).json()
        assert book.counts() == before and book.rev == preview["rev"]
        data = dict(id=preview["id"], rev=book.rev, choices={"BTC!2": {"sell": "USDC"}, "BTC!3": {}})

        def change(action, data, status=200):
            res = http.post("/api/mutate/crypto_" + action, json=data)
            assert res.status_code == status, res.text
            return res.json()

        change("import", {**data, "id": "wrong"}, 409)
        change("import", {**data, "choices": {"BTC!3": {}, "BTC!2": {}}}, 422)
        assert not book.all(crypto.KIND)
        assert change("import", data)["count"] == 2
        assert "crypto_import" not in rt.previews
        change("import", data, 409)
        state = http.get("/api/state").json()
        for k in (
            "current",
            "analysis",
            "positions",
            "liquidity",
            "reports",
            "estimates",
            "plans",
            "imports",
            "checklist",
        ):
            assert state[k] == initial[k]
        assert "原始备注" not in json.dumps(state, ensure_ascii=False)
        assert book.require("snapshot", snap["id"]) == snap
        saved = http.get("/api/crypto").json()
        row = saved["rows"][0]
        backup = http.post("/api/backup", json={}).content
        assert "原始备注".encode() not in backup
        change("trade", dict(row, rev=book.rev, note="后改"))
        change("trade", dict(row, rev=saved["rev"]), 409)
        change("delete", dict(id=row["id"], rev=book.rev, confirm=True))
        assert len(http.get("/api/crypto").json()["rows"]) == 1
        assert any("before-crypto" in name for name in rt.vault.backups())
        assert any("import" in name for name in rt.vault.backups())
        http.post(endpoint, content=sample())
        assert rt.previews["crypto_import"]
        http.post("/api/lock", json={})
        assert "crypto_import" not in rt.previews
        sign_in(http, "另一用户", password)
        assert not http.get("/api/crypto").json()["rows"]
    with client(tmp_path / "destination") as http:

        def restore(**more):
            meta = dict(username=name, password=password, **more)
            return http.post("/api/restore", content=json.dumps(meta).encode() + b"\n" + backup).json()

        assert restore()["counts"]["crypto_trade"] == 2
        result = restore(confirm="恢复")
        http.headers["Authorization"] = "Bearer " + result["token"]
        restored = http.get("/api/crypto").json()
        assert restored["rows"] == saved["rows"] and restored["views"] == saved["views"]


def test_stored_usd_basis_survives_quote_changes_and_manual_edits(book):
    prices(book, JAN, USDC=".98")
    trade(book, JAN, "", 0, "USDC", 100, kind="opening", usd=100)
    tid = trade(book, JAN, "USDC", 100, "BTC", 1)
    assert view(book)["holdings"][0]["cost"] == "98.00"
    assert view(book)["pending"] == 0
    prices(book, JAN, USDC="1.01", USD=7)
    prices(book, USD=8, BTC=100)
    old = book.require(crypto.KIND, tid)
    crypto.save(book, {**old, "note": "仅更改备注"})
    assert book.require(crypto.KIND, tid)["fixed"] == old["fixed"]
    assert (view(book)["realized"], view(book)["unrealized"]) == ("-2.00", "2.00")
    crypto.save(book, {**old, "usd": "102"})
    assert view(book)["holdings"][0]["cost"] == "102.00"
    crypto.save(book, {**old, "usd": ""})
    assert view(book)["holdings"][0]["cost"] == "101.00"


def test_legacy_execution_order_and_source_labels_are_private_after_restore(book, vault):
    from worthline.store import Vault

    # A manually reordered old sale was saved before its matching acquisition.
    with vault.change():
        prices(book, BTC=300)
        sale = trade(book, JAN, "BTC", 1, "USD", 200)
        buy = trade(book, JAN, "USD", 100, "BTC", 1)
        assert view(book)["gain"] is None
        for key, n in [(sale, 30), (buy, 10)]:
            row = book.require(crypto.KIND, key)
            row.update(order=n, sheet="BTC", line=2, cny="700", origin="private-identifier")
            row["fixed"]["CNY"] = {"amount": "700", "source": "旧折算"}
            book.put(crypto.KIND, row)
    restored = Vault.load(None, vault.bytes("test-synthetic-bak"), "test-synthetic-bak", vault.username)
    try:
        other = restored.ledger
        assert view(other)["gain"] == "100.00"
        old = crypto.overview(other, "main")["rows"]
        assert [r["id"] for r in old] == [sale, buy]
        for row in old:
            assert not {"order", "sheet", "line", "origin", "cny"} & row.keys()
            assert set(row["values"]) == {"USD"}
        crypto.save(other, {**old[1], "note": "仅改备注", "order": 40})
        assert view(other)["realized"] == "100.00"
        trade(other, JAN, "USD", 150, "BTC", 1)
        assert view(other)["holdings"][0]["cost"] == "150.00"
        assert view(other)["gain"] == "250.00"
    finally:
        restored.close()


def test_legacy_local_cost_without_fx_is_unknown_until_the_trade_day_rate_arrives(book):
    tid = trade(book, JAN, "", 0, "BTC", 1, kind="opening")
    old = book.require(crypto.KIND, tid)
    old.update(cny="700", fixed={"CNY": {"amount": "700", "source": "手填成本"}})
    book.put(crypto.KIND, old)
    prices(book, USD=8, BTC=125)
    [row] = crypto.overview(book, "main")["rows"]
    assert row["values"] == {} and view(book)["gain"] is None
    crypto.save(book, {**row, "note": "改备注"})
    prices(book, JAN, USD=7)
    [row] = crypto.overview(book, "main")["rows"]
    assert row["values"]["USD"]["amount"] == "100"
    assert view(book)["gain"] == "25.00"
    crypto.save(book, row)
    prices(book, JAN, USD=5)
    assert view(book)["gain"] == "25.00"
    crypto.save(book, {**row, "usd": "95"})
    assert view(book)["gain"] == "30.00"


def test_preview_pins_usd_and_ignores_retired_spreadsheet_columns(book):
    prices(book, JAN, USD=7)
    blob = workbook(
        (
            "投资",
            [
                crypto_table.HEADERS + ("同日顺序", "人民币总额"),
                [JAN, "CNY", 700, "USDC", 100, "甲", 20, 900],
                [JAN, "USD", 200, "USDT", 200, "乙", "错", "错"],
            ],
        )
    )
    doc = preview_workbook(book, blob)
    assert all(not ({"error", "order", "cny", "sameDay"} & row.keys()) for row in doc["rows"])
    assert doc["rows"][0]["values"]["USD"]["amount"] == "100"
    prices(book, JAN, USD=8)
    key = doc["rows"][0]["key"]
    crypto_sheet.commit(book, doc, dict(id=doc["id"], choices={key: dict(order=-1)}))
    assert view(book)["net"] == "100.00"
    [row] = book.all(crypto.KIND)
    assert not {"sheet", "line", "order", "cny"} & row.keys()
    assert set(row["fixed"]) == {"USD"}


@pytest.mark.parametrize(
    ("decision", "realized", "cost"), [("time", "-50.00", "200.00"), ("keep", "50.00", "300.00")]
)
def test_legacy_same_day_backfill_requires_order_review_and_survives_restore(
    book, vault, decision, realized, cost
):
    from worthline.store import Vault

    with vault.change():
        prices(book, BTC=400)
        buy = trade(book, JAN, "USD", 100, "BTC", 1)
        sale = trade(book, JAN, "BTC", 1, "USD", 150)
        for key, clock, order in [(buy, "10:00:00.000000", 10), (sale, "18:00:00.000000", 20)]:
            book.put(crypto.KIND, dict(book.require(crypto.KIND, key), order=order, clock=clock))
        other = trade(book, FEB, "USD", 1, "USDT", 1)
    before = book.all(crypto.KIND)
    sheet = workbook(("成交", [crypto_table.HEADERS, [JAN + " 09:00", "USD", 300, "BTC", 1, "模拟"]]))
    doc = preview_workbook(book, sheet)
    data = dict(id=doc["id"], choices={"成交!2": {}})
    assert doc["legacyDays"] == [JAN]
    [day] = crypto_sheet.order_preview(book, doc, data)
    assert day["byTime"] == [2, 0, 1]
    assert [r["incoming"] for r in day["rows"]] == [False, False, True]
    for decisions in ({}, {JAN: "unknown"}, {JAN: decision, FEB: "time"}):
        with pytest.raises(Issue, match="同日成交顺序"):
            crypto_sheet.commit(book, doc, dict(data, orders=decisions))
    assert book.all(crypto.KIND) == before
    with vault.change():
        crypto_sheet.commit(book, doc, dict(data, orders={JAN: decision}))
    assert book.require(crypto.KIND, other) == before[-1]
    for key in (buy, sale):
        assert book.require(crypto.KIND, key)["fixed"] == next(
            r["fixed"] for r in before if r["id"] == key
        )
    copy = Vault.load(None, vault.bytes("simulation-only"), "simulation-only", vault.username)
    try:
        for b in (book, copy.ledger):
            value = view(b)
            assert value["realized"] == realized
            assert next(r["cost"] for r in value["holdings"] if r["unit"] == "BTC") == cost
    finally:
        copy.close()


def test_separate_date_and_time_columns_normalize_before_deduplication(book):
    csv = (
        "日期,时间 (UTC),卖出,卖出数量,买入,买入数量\n"
        "2024-01-01,17:00,USD,100,BTC,1\n"
        "2024-01-01,18:00,USD,100,BTC,1\n"
        "2024-01-01,18:00,USD,100,BTC,1\n"
        "2024-01-01,39:00,USD,100,BTC,1\n"
        "2024-01-01,,USD,100,BTC,1"
    )
    doc = crypto_sheet.mapped_preview(
        book, "main", specials.CRYPTO, crypto_table.read(csv.encode(), "csv")
    )
    a, b, c, d, e = doc["rows"]
    assert a["on"] == b["on"] == JAN
    assert a["clock"] == "01:00:00.000000" and b["clock"] == "02:00:00.000000"
    assert not a["duplicate"] and not b["duplicate"] and c["duplicate"]
    assert "时间" in d["error"] and "时间" in e["error"]
    sheet = workbook(
        (
            "成交",
            [
                ["Time", "Date", "卖出", "卖出数量", "买入", "买入数量"],
                [time(9, 30, 5), date(2024, 1, 2), "USD", 100, "BTC", 1],
            ],
        )
    )
    [fill] = preview_workbook(book, sheet)["rows"]
    assert (fill["on"], fill["clock"]) == (JAN, "09:30:05.000000")


def test_intraday_fills_in_separate_imports_use_execution_time_and_keep_manual_entries(book):
    def load(clock, legs):
        blob = workbook(("BTC", [crypto_table.HEADERS, [JAN + " " + clock, *legs, "交易所"]]))
        doc = preview_workbook(book, blob)
        crypto_sheet.commit(book, doc, dict(id=doc["id"], choices={"BTC!2": {}}))

    prices(book, BTC=140)
    load("18:00:00", ["BTC", 1, "USD", 150])
    assert view(book)["gain"] is None
    load("09:00:00", ["USD", 100, "BTC", 1])
    assert view(book)["realized"] == "50.00"
    trade(book, JAN, "USD", 130, "BTC", 1)
    assert view(book)["gain"] == "60.00"
    [manual, sale, buy] = crypto.overview(book, "main")["rows"]
    assert not manual.get("clock")
    assert sale["clock"] > buy["clock"]
    crypto.save(book, {**buy, "note": "核对成交时间"})
    assert view(book)["holdings"][0]["cost"] == "130.00"


@pytest.mark.parametrize("reverse", [True, False])
def test_date_only_import_detects_both_sheet_directions(book, reverse):
    rows = [
        [JAN, "USD", 100, "USDT", 100, "交易所", 100],
        [FEB, "USDT", 100, "BTC", 1, "交易所", 100],
        [FEB, "BTC", 1, "USDT", 110, "交易所", 110],
    ]
    blob = workbook(("现货", [crypto_table.HEADERS + ("美元总额",), *(rows[::-1] if reverse else rows)]))
    doc = preview_workbook(book, blob)
    crypto_sheet.commit(book, doc, dict(id=doc["id"], choices={row["key"]: {} for row in doc["rows"]}))
    assert view(book)["realized"] == "10.00"
    assert all(not r["short"] for r in crypto.overview(book, "main")["rows"])


def test_aggregation_conserves_cash_in_many_realizations_and_price_changes(book):
    # Fractional buys, disposals into stablecoin and back into fiat.
    from random import Random

    rng = Random(112358)
    prices(book, JAN, USD="6.81", USDT=".997")
    prices(book, FEB, USD="7.11", USDT=".99")
    prices(book, MAR, USD="7.15", USDT="1.004")
    prices(book, USD="7.07", USDT=".992", BTC="78940.124", ETH="2178.64")
    trade(book, JAN, "USD", "5000", "USDT", "4990")
    for _ in range(28):
        coin = rng.choice(["BTC", "ETH"])
        trade(
            book,
            FEB,
            "USDT",
            str(rng.randrange(34, 80)),
            coin,
            "0.0012",
            feeUnit=coin,
            fee="0.00007",
            allowDuplicate=True,
        )
        trade(
            book,
            MAR,
            coin,
            "0.0008",
            "USDT",
            str(rng.randrange(33, 72)),
            allowDuplicate=True,
        )
    trade(book, MAR, "USDT", 500, "USD", 497)
    snapshot = view(book)
    assert snapshot["pending"] == 0 and not any(r["short"] for r in snapshot["holdings"])
    assert abs(D(snapshot["realized"]) + D(snapshot["unrealized"]) - D(snapshot["gain"])) <= D("0.01")
    assert abs(sum(D(p["percent"]) for p in snapshot["distribution"]) - 100) <= D("0.01")
