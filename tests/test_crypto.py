"""Synthetic dual-currency investments, spreadsheet review and vault isolation."""

import json
from datetime import datetime
from decimal import Decimal as D
from io import BytesIO
from zipfile import ZipFile

import openpyxl
import pytest
from local_api import client, sign_in

from worthline import books, crypto_sheet, ledger, pricing, reports
from worthline import crypto_ledger as crypto
from worthline.common import Issue, today

JAN, FEB, MAR = "2024-01-02", "2024-02-06", "2024-03-08"


def trade(book, /, on, sell, sold, buy, bought, **more):
    data = dict(book="main", on=on, sell=sell, sold=sold, buy=buy, bought=bought) | more
    return crypto.save(book, data)["id"]


def prices(book, on=None, **values):
    for s, n in values.items():
        pricing.set_override(book, dict(on=on or today(), symbol=s, price=n, reason="模拟"))


def view(book, base="CNY", scope="main"):
    return crypto.overview(book, scope)["views"][base]


def test_two_independent_bases_and_sale_to_stablecoin(book):
    prices(book, JAN, USD=7)
    prices(book, FEB, USD=7, USDT=1)
    prices(book, MAR, USD=7, USDT=1, BTC=77000)
    prices(book, "2024-02-29", USD=7, USDT=1, BTC=70000)
    prices(book, USD=7, BTC=75000, USDT=1)
    trade(book, JAN, "CNY", 7000, "USDT", 1000)
    trade(book, FEB, "USDT", 600, "BTC", ".01")
    trade(book, MAR, "BTC", ".002", "USDT", 150)
    cny = view(book)
    assert (cny["net"], cny["value"], cny["gain"]) == ("7000.00", "8050.00", "1050.00")
    assert (cny["realized"], cny["unrealized"], cny["withdrawals"]) == ("210.00", "840.00", "0.00")
    btc, stable = cny["holdings"]
    assert (btc["size"], btc["cost"], btc["value"]) == ("0.008", "3360.00", "4200.00")
    assert stable["size"] == "550"
    assert [p["unit"] for p in cny["distribution"]] == ["BTC", "USDT"]
    assert cny["history"][0]["value"] is None
    assert cny["history"][1] == dict(
        on="2024-02-29", net="7000.00", value="7700.00", gain="700.00", opening="0.00"
    )
    usd = view(book, "USD")
    assert (usd["net"], usd["gain"], usd["realized"]) == ("1000.00", "150.00", "30.00")
    prices(book, USD=8)
    assert view(book)["gain"] == "2200.00"
    assert view(book, "USD") == usd
    assert not any(book.all(k) for k in ("position", "snapshot", "estimate", "plan", "event", "change"))


def test_cost_pools_with_fees_wallet_transfers_and_profit_in_both_currencies(book):
    # Entry fees in fiat and tokens. A transfer consumes only its network fee.
    trade(book, JAN, "USD", 99, "ETH", 1, cny=693, feeUnit="USD", fee=1)
    trade(book, FEB, "USD", 300, "ETH", "1.1", cny=2100, feeUnit="ETH", fee=".1")
    trade(book, FEB, "", 0, "ETH", ".4", kind="transfer", feeUnit="ETH", fee=".02")
    trade(book, MAR, "ETH", ".98", "USD", 260, cny=1820, feeUnit="USD", fee=10)
    prices(book, ETH=250, USD=7)
    usd = view(book, "USD")
    h = usd["holdings"][0]
    assert (h["average"], h["size"], h["cost"]) == ("200", "1", "200.00")
    assert (usd["deposits"], usd["withdrawals"], usd["net"]) == ("400.00", "250.00", "150.00")
    assert (usd["realized"], usd["unrealized"], usd["gain"]) == ("50.00", "50.00", "100.00")
    assert view(book)["gain"] == "700.00"
    trade(book, MAR, "ETH", ".99", "USD", 300, cny=2100, fee=".01", feeUnit="ETH")
    usd = view(book, "USD")
    assert usd["holdings"][0]["size"] == "0"
    assert usd["value"] == "0.00" and usd["gain"] == usd["realized"] == "150.00"


def test_missing_price_is_not_zero_or_pegged_and_late_basis_can_be_locked(book):
    prices(book, "2024-01-01", USD=7, USDT=1)
    prices(book, USD=8, BTC=90000, USDT=".98")
    trade(book, JAN, "SGD", 150, "USDT", 100)
    tid = trade(book, FEB, "USDT", 90, "BTC", ".001")
    assert view(book)["net"] is None and view(book)["pending"] == 2
    assert view(book, "USD")["gain"] is None and view(book, "USD")["value"] == "99.80"
    prices(book, JAN, SGD=5, USD=6)
    prices(book, FEB, USDT=".99")
    assert view(book)["pending"] == 1 and view(book)["gain"] is None
    assert view(book, "USD")["gain"] == "-25.20"
    row = book.require(crypto.KIND, tid)
    crypto.save(book, {**row, "note": "锁定交易日参考值", "cny": "630"})
    prices(book, FEB, USDT="1.01")
    saved = book.require(crypto.KIND, tid)
    crypto.save(book, {**saved, "note": "改备注"})
    assert view(book, "USD")["holdings"][0]["cost"] == "89.10"
    crypto.save(book, {**saved, "refresh": True})
    assert view(book, "USD")["holdings"][0]["cost"] == "90.90"
    assert view(book)["gain"] == "48.40"


def test_opening_positions_same_day_order_changes_and_duplicate_check(book):
    prices(book, BTC=300, USD=8)
    sale = trade(book, JAN, "BTC", 1, "USD", 200, cny=1400, order=10)
    trade(book, JAN, "USD", 100, "BTC", 1, cny=700, order=20)
    assert view(book)["gain"] is None
    assert crypto.overview(book, "main")["rows"][-1]["short"]
    row = book.require(crypto.KIND, sale)
    crypto.save(book, {**row, "order": 30})
    assert view(book)["gain"] == view(book)["realized"] == "700.00"
    with pytest.raises(Issue, match="相同交易"):
        crypto.save(book, {**row, "id": ""})
    trade(book, JAN, "", 0, "BTC", 1, kind="opening", usd=50, cny=350)
    usd = view(book, "USD")
    assert (usd["opening"], usd["net"], usd["gain"], usd["realized"]) == (
        "50.00",
        "-100.00",
        "350.00",
        "125.00",
    )
    with pytest.raises(Issue, match="确认删除"):
        crypto.delete(book, {"id": sale})
    crypto.delete(book, {"id": sale, "confirm": True})
    assert view(book, "USD")["holdings"][0]["cost"] == "150.00"
    assert view(book, "USD")["gain"] == "450.00"


def test_currency_independent_pending_no_usd_conversion_for_usd_spot(book):
    prices(book, BTC=101)
    trade(book, JAN, "USD", "100.005", "BTC", "1.000000000000000001")
    assert view(book, "USD")["gain"] == "1.00"
    assert view(book)["missing"] == ["USD"]
    assert view(book)["value"] is None
    assert view(book, "USD")["holdings"][0]["size"] == "1.000000000000000001"
    prices(book, USD=7)
    assert view(book)["net"] is None and view(book)["value"] == "707.00"
    assert view(book)["gain"] is None
    prices(book, JAN, USD=6)
    assert view(book)["net"] == "600.03" and view(book)["gain"] == "106.97"


def test_current_currency_without_purchase_basis_and_without_current_prices(book):
    trade(book, JAN, "", "0", "SOL", 2, kind="opening")
    prices(book, JAN, USD=6, SOL=100)
    assert view(book)["opening"] is None
    assert view(book)["missing"] == ["SOL", "USD"]
    prices(book, SOL=50)
    assert view(book, "USD")["gain"] is None
    row = book.all(crypto.KIND)[0]
    crypto.save(book, {**row, "usd": 0})
    assert view(book, "USD")["gain"] == "100.00"


def test_scope_and_physical_reconciliation_never_merge_cost_pools(book):
    other = books.manage(book, dict(name="第二账本", included=True))["id"]
    prices(book, BTC=120, USD=7)
    trade(book, JAN, "USD", 20, "BTC", 1, cny=140)
    trade(book, JAN, "USD", 100, "BTC", 1, cny=700, book=other)
    trade(book, FEB, "BTC", 1, "USD", 120, cny=840, book=other)
    both = view(book, "USD", "family")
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
    assert view(book)["gain"] == "700.00"
    books.manage(book, dict(id=other, included=False))
    assert view(book, "USD", "family") == view(book, "USD")
    with pytest.raises(Issue, match="Crypto"):
        books.manage(book, dict(id=other, remove=True))
    with pytest.raises(Issue, match="所属账本"):
        trade(book, JAN, "USD", 1, "BTC", 1, book="family")
    with pytest.raises(Issue):
        view(book, "USD", "invalid")


@pytest.mark.parametrize(
    "edit",
    [
        dict(fee=1, feeUnit="CNY"),
        dict(fee=1, feeUnit="BTC"),
        dict(fee=-1),
        dict(order=True),
        dict(order=0),
        dict(sold="NaN"),
        dict(sell="BTC"),
        dict(buy="CNY"),
        dict(buy="NEW"),
        dict(bought=0),
        dict(kind="opening", fee=1, feeUnit="BTC"),
        dict(note="X" * 601),
        dict(on="2300-01-01"),
        dict(cny=-1),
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


def sample():
    return workbook(
        (
            "BTC",
            [
                crypto_sheet.HEADERS,
                [datetime(2024, 2, 6), "USDC/USDT", "12.5", "BTC", ".001", "路径乙", "原始备注"],
                [datetime(2024, 1, 2), "RMB", 700, "BTC", "0.001000000000000001", "路径甲"],
            ],
        ),
        ("Non-BTC", [crypto_sheet.HEADERS, [JAN, "USDT", 15, "SOL", 0.15, "路径乙"]]),
        (
            "Fiat-Crypto",
            [
                crypto_sheet.HEADERS + ("美元总额", "手续费", "手续费币种"),
                [JAN, "SGD", 70, "USDT", 50, "路径乙", 51, 1, "USDT"],
                [],
                [JAN, "USD", 40, "USDC", 40, "路径甲"],
            ],
        ),
    )


def test_sheet_selection_split_and_no_double_import(book):
    doc = crypto_sheet.preview(book, "main", crypto_sheet.parse(sample()))
    mixed, direct, swap, deposit, last = doc["rows"]
    assert (mixed["sheet"], mixed["line"], mixed["mixed"]) == ("BTC", 2, ["USDC", "USDT"])
    assert (
        direct["buy"] == "BTC" and direct["sell"] == "CNY" and direct["bought"] == "0.001000000000000001"
    )
    assert deposit["values"]["USD"]["amount"] == "51"
    assert swap["sameDay"] and swap["order"] > deposit["order"]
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
    split = [r for r in rows if r["note"] == "原始备注"]
    assert {r["sell"]: r["sold"] for r in split} == {"USDC": "4.5", "USDT": "8"}
    assert sum(D(r["bought"]) for r in split) == D(".001")
    assert not any(r["short"] for r in rows)
    again = crypto_sheet.preview(book, "main", crypto_sheet.parse(sample()))
    assert all(r["duplicate"] for r in again["rows"])
    with pytest.raises(Issue, match="相同记录"):
        crypto_sheet.commit(book, again, {**data, "id": again["id"]})
    assert len(book.all(crypto.KIND)) == 6
    crypto_sheet.commit(
        book, again, dict(id=again["id"], choices={last["key"]: {"allowDuplicate": True}})
    )
    assert len(book.all(crypto.KIND)) == 7


def test_bad_workbook_or_line_does_not_post(book):
    with pytest.raises(Issue, match="读取"):
        crypto_sheet.parse(b"nonsense")
    with pytest.raises(Issue, match="首行"):
        crypto_sheet.parse(workbook(("A", [["wrong"]])))
    with pytest.raises(Issue, match="公式"):
        crypto_sheet.parse(workbook(("A", [crypto_sheet.HEADERS, [JAN, "CNY", "=1+1", "BTC", 1, ""]])))
    with pytest.raises(Issue, match="宏"):
        payload = BytesIO(sample())
        with ZipFile(payload, "a") as archive:
            archive.writestr("xl/vbaProject.bin", b"empty")
        crypto_sheet.parse(payload.getvalue())
    blob = workbook(
        ("A", [crypto_sheet.HEADERS, [JAN, "usd", 1, "BTC", 1, ""], [FEB, "CNY", 1, "BTC", 0, ""]])
    )
    doc = crypto_sheet.preview(book, "main", crypto_sheet.parse(blob))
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
        assert rt.crypto_preview is None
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
        assert rt.crypto_preview
        http.post("/api/lock", json={})
        assert rt.crypto_preview is None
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


def test_partial_basis_uses_stored_execution_value_after_quote_changes(book):
    prices(book, JAN, USDC=".98")
    trade(book, JAN, "", 0, "USDC", 100, kind="opening", usd=100, cny=700)
    tid = trade(book, JAN, "USDC", 100, "BTC", 1)
    assert view(book, "USD")["holdings"][0]["cost"] == "98.00"
    assert view(book)["pending"] == 1
    prices(book, JAN, USDC="1.01", USD=7)
    prices(book, USD=8, BTC=100)
    cny = view(book)
    assert cny["holdings"][0]["cost"] == "686.00"
    assert cny["realized"] == "-14.00" and cny["unrealized"] == "114.00"
    old = book.require(crypto.KIND, tid)
    crypto.save(book, {**old, "note": "仅更改备注"})
    assert book.require(crypto.KIND, tid)["fixed"]["CNY"]["amount"] == "686"
    prices(book, JAN, USD="7.5")
    assert view(book)["holdings"][0]["cost"] == "686.00"


def test_filling_one_currency_preserves_independent_prices_and_refreshes_only_dependent_amounts(book):
    prices(book, JAN, USDC=".98")
    tid = trade(book, JAN, "USDC", 100, "BTC", ".001")
    old = book.require(crypto.KIND, tid)
    assert old["fixed"]["USD"]["amount"] == "98"
    prices(book, JAN, USDC="1.01", USD=7)
    crypto.save(book, {**old, "cny": "700"})
    corrected = book.require(crypto.KIND, tid)
    assert corrected["fixed"]["USD"] == old["fixed"]["USD"]
    assert corrected["fixed"]["CNY"]["amount"] == "700"
    crypto.save(book, {**corrected, "cny": ""})
    derived = book.require(crypto.KIND, tid)
    assert derived["fixed"]["CNY"]["amount"] == "686"
    crypto.save(book, {**derived, "note": "保持折算关系"})
    crypto.save(book, {**book.require(crypto.KIND, tid), "usd": "101"})
    changed = book.require(crypto.KIND, tid)
    assert changed["fixed"]["USD"]["amount"] == "101"
    assert changed["fixed"]["CNY"]["amount"] == "707"
    # The same behavior in the opposite direction with a non-USD fiat leg.
    prices(book, FEB, SGD="5")
    other = trade(book, FEB, "SGD", 10, "USDC", 7)
    prices(book, FEB, SGD="5.5", USD=7)
    crypto.save(book, {**book.require(crypto.KIND, other), "usd": 7})
    assert book.require(crypto.KIND, other)["fixed"]["CNY"]["amount"] == "50"


def test_preview_preserves_prices_during_background_refresh_and_skips_bad_order(book):
    prices(book, JAN, USD=7)
    blob = workbook(
        (
            "投资",
            [
                crypto_sheet.HEADERS + ("同日顺序",),
                [JAN, "USD", 100, "USDC", 100, "甲", 20],
                [JAN, "USD", 200, "USDT", 200, "乙", "错"],
            ],
        )
    )
    doc = crypto_sheet.preview(book, "main", crypto_sheet.parse(blob))
    assert "顺序" in doc["rows"][1]["error"]
    assert doc["rows"][0]["values"]["CNY"]["amount"] == "700"
    prices(book, JAN, USD=8)
    key = doc["rows"][0]["key"]
    with pytest.raises(Issue, match="顺序"):
        crypto_sheet.commit(book, doc, dict(id=doc["id"], choices={key: dict(order=-1)}))
    crypto_sheet.commit(book, doc, dict(id=doc["id"], choices={key: {}}))
    assert view(book)["net"] == "700.00"
    assert book.all(crypto.KIND)[0]["order"] == 20


def test_aggregation_conserves_cash_in_many_realizations_and_price_changes(book):
    # Fractional buys, disposals into stablecoin and back into fiat.
    from random import Random

    rng = Random(112358)
    prices(book, JAN, USD="6.81", USDT=".997")
    prices(book, FEB, USD="7.11", USDT=".99")
    prices(book, MAR, USD="7.15", USDT="1.004")
    prices(book, USD="7.07", USDT=".992", BTC="78940.124", ETH="2178.64")
    trade(book, JAN, "USD", "5000", "USDT", "4990")
    for i in range(28):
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
            order=10 + i,
            allowDuplicate=True,
        )
        trade(
            book,
            MAR,
            coin,
            "0.0008",
            "USDT",
            str(rng.randrange(33, 72)),
            order=10 + i,
            allowDuplicate=True,
        )
    trade(book, MAR, "USDT", 500, "USD", 497, order=100)
    for base in crypto.BASES:
        snapshot = view(book, base)
        assert snapshot["pending"] == 0 and not any(r["short"] for r in snapshot["holdings"])
        assert abs(D(snapshot["realized"]) + D(snapshot["unrealized"]) - D(snapshot["gain"])) <= D("0.01")
        assert abs(sum(D(p["percent"]) for p in snapshot["distribution"]) - 100) <= D("0.01")
