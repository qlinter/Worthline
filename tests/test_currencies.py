"""An unlocked synthetic vault supplies every account, template and price identifier."""

import json
from io import BytesIO

import pytest
from local_api import client, sign_in
from openpyxl import load_workbook

from worthline import (
    crypto_ledger,
    currencies,
    current_sheet,
    insights,
    ledger,
    markets,
    migration,
    pricing,
    reports,
    specials,
)
from worthline.common import Issue, now, today


def price(book, **quotes):
    for code, value in quotes.items():
        pricing.set_override(book, dict(symbol=code, on=today(), price=value, reason="模拟报价"))


def position(book, name, unit, size, cat="crypto"):
    return ledger.position(book, dict(category=cat, name=name, unit=unit, on=today(), value=size))


def test_registration_reaches_templates_prices_accounts_trades_and_snapshots(book):
    yen = currencies.manage(book, dict(code="jpy", kind="fx", name="日元"))
    token = currencies.manage(book, dict(code="AVAX", kind="coin", ref="avalanche-2"))
    assert not currencies.subscriptions(book, "fx") and not currencies.subscriptions(book, "coin")
    assert currencies.catalog(book)["JPY"]["id"] == yen["id"]
    wb = load_workbook(BytesIO(current_sheet.generate(book)))
    assert "WorthlineCurrencies" in wb.defined_names
    wb["持仓"].append(["代币", "crypto", "AVAX", "2.5"])
    wb["持仓"].append(["外汇", "活期", "JPY", "1000"])
    raw = BytesIO()
    wb.save(raw)
    doc = migration.preview(book, "sample.xlsx", raw.getvalue())
    migration.commit(book, doc, dict(on=today(), choices={r["source"]: {} for r in doc["rows"]}))
    view = ledger.valuation(book, today())
    assert set(view["missing"]) == {"JPY", "USD", "AVAX"}
    assert all(r["cny"] is None for r in view["lines"])
    price(book, JPY="0.05", AVAX=20, USD=7)
    view = ledger.valuation(book, today())
    assert view["net"] == "400.00" and view["cash"] == "50.00"
    assert insights.fixed(view, {"JPY": "0.10", "USD": "8"})["net"] == "500.00"
    crypto_ledger.save(
        book, dict(book="main", on=today(), sell="JPY", sold=7000, buy="AVAX", bought="2.5")
    )
    crypto = crypto_ledger.overview(book, "main")["views"]["USD"]
    assert crypto["deposits"] == "50.00" and crypto["gain"] == "0.00" and not crypto["mismatches"]
    snap = reports.freeze(
        book, dict(scope="main", on=today(), items={p["id"]: {"mode": "keep"} for p in view["lines"]})
    )
    currencies.manage(book, dict(code="AVAX", **token, name="renamed", enabled=False))
    assert "AVAX" not in ledger.account_options(book)["units"]
    assert ledger.valuation(book, today())["net"] == "400.00"
    with pytest.raises(Issue):
        position(book, "新代币", "AVAX", 3)
    price(book, AVAX=10)
    locked = book.require("snapshot", snap["id"])
    assert locked["currencies"]["AVAX"]["name"] == "AVAX" and locked["net"] == "400.00"
    assert locked["prices"]["AVAX"]["price"] == "20"
    assert ledger.valuation(book, today())["net"] == "225.00"
    currencies.manage(book, dict(code="AVAX", **token, enabled=True))
    with pytest.raises(Issue, match="代币数量"):
        position(book, "类型检查", "AVAX", 2, cat="活期")


def test_retired_units_stay_editable_only_on_existing_trades(book):
    ids = {
        s: currencies.manage(book, dict(code=s, kind=k))
        for s, k in (("JPY", "fx"), ("AVAX", "coin"), ("FEE", "coin"))
    }
    trade = dict(
        book="main", on=today(), sell="JPY", sold=7000, buy="AVAX", bought=3, fee="0.5", feeUnit="FEE"
    )
    price(book, USD=7, JPY="0.05", AVAX=22)
    saved = crypto_ledger.save(book, trade)
    for s, args in ids.items():
        currencies.manage(book, dict(code=s, **args, enabled=False))
        currencies.manage(book, dict(code=s, **args, name=s + " retired"))
    price(book, JPY="0.09")
    crypto_ledger.save(book, dict(**trade, **saved, note="check"))
    row = book.require(crypto_ledger.KIND, saved["id"])
    assert row["note"] == "check" and row["fiat"] == "JPY" and row["feeUnit"] == "FEE"
    assert row["fixed"]["USD"]["amount"] == "50"
    with pytest.raises(Issue):
        crypto_ledger.save(book, dict(trade, bought=1))
    assert not ids.keys() & currencies.enabled(book).keys()


def test_reconciliation_suppresses_disputed_gain_history(book):
    position(book, "余额", "ETH", 3)
    crypto_ledger.save(book, dict(book="main", on=today(), sell="USD", sold=100, buy="ETH", bought=2))
    price(book, ETH=75)
    view = crypto_ledger.overview(book, "main")["views"]["USD"]
    assert view["gain"] is None and view["mismatches"] == 1
    assert not view["history"]
    assert view["performance"]["progress"] == [
        {"deposits": "100.00", "withdrawals": "0.00", "realized": None, "unrealized": None}
    ]


def test_long_project_names_are_batched_even_when_the_first_batch_has_no_prices(monkeypatch):
    urls = []
    projects = {f"TEST{n}": dict(ticker=f"TEST{n}", ref="x" * 77 + str(n)) for n in range(55)}

    def read(url):
        urls.append(url)
        return json.dumps(
            dict(
                coins={
                    "coingecko:" + v["ref"]: dict(symbol=k, timestamp=now().timestamp(), price=3)
                    for k, v in projects.items()
                    if len(urls) > 1 and "coingecko:" + v["ref"] in url.split("/")[-1].split(",")
                }
            )
        )

    monkeypatch.setattr(markets, "request", read)
    result = dict(group="coin", notes=[], rows=[])
    currencies.extend(markets.Feeds(), result, projects, None)
    assert len(urls) >= 3 and max(map(len, urls)) < 2048
    assert len(result["rows"]) == len(projects) - len(urls[0].split("/")[-1].split(","))
    assert result["rows"][-1]["symbol"] == "TEST54"


def test_promote_only_confirmed_projects_preserving_same_ticker_elsewhere(book):
    keys = []
    for name, cost in (("A", 3), ("B", 9)):
        key = specials.manage(
            book, dict(kind="crypto", name=name, tokens=[dict(symbol="NEW", price=cost)]), {}
        )["id"]
        keys.append(key)
        crypto_ledger.save(
            book, dict(section=key, book="main", kind="opening", buy="NEW", bought=2, on=today(), usd=4)
        )
    upgrade = dict(source="NEW", code="NEW", kind="coin", sections=[keys[0]], confirm=True)
    with pytest.raises(Issue, match="独立代码"):
        currencies.manage(book, upgrade)
    currencies.manage(book, {**upgrade, "code": "NEWA"})
    assert [r["symbol"] for r in currencies.local_tokens(book)] == ["NEW"]
    currencies.manage(book, {**upgrade, "sections": [keys[1]]})
    for key, symbol, value in zip(keys, ("NEWA", "NEW"), ("6.00", "18.00"), strict=True):
        overview = crypto_ledger.overview(book, "main", key)
        assert overview["rows"][0]["buy"] == symbol and overview["views"]["USD"]["value"] == value
    assert not list(currencies.local_tokens(book))
    assert len(book.all("crypto_trade")) == 2
    assert not book.all("position")


def test_new_stable_classification_is_not_a_one_dollar_price(book):
    currencies.manage(book, dict(code="NEWUSD", kind="coin", stable=True))
    crypto_ledger.save(book, dict(book="main", kind="deposit", buy="NEWUSD", bought=20, on=today()))
    view = crypto_ledger.overview(book, "main")["views"]["USD"]
    assert view["pending"] == 1 and view["value"] is None and view["deposits"] is None
    assert view["missing"] == ["NEWUSD"]


@pytest.mark.parametrize(
    "fields",
    [
        dict(code="USD", kind="fx"),
        dict(code="CNY", kind="coin"),
        dict(code="BTC", kind="coin"),
        dict(code="1.02", kind="coin"),
        dict(code="EUR", kind="fx"),
        dict(code="FX", kind="fx"),
        dict(code="TEST", kind="coin", ref="bitcoin", auto=True),
        dict(code="AVAX", kind="coin", ref="https://invalid.example", auto=True),
        dict(code="JPY", kind="coin"),
        dict(code="XYZ", kind="fx", auto=True),
    ],
)
def test_no_reuse_or_arbitrary_sources(book, fields):
    with pytest.raises(Issue):
        currencies.manage(book, fields)
    assert not book.all("currency")


def test_network_only_uses_requested_public_identifiers_and_validates_ticker(book, monkeypatch):
    calls = []

    def get(url):
        calls.append(url)
        if "coingecko.com" in url:
            return b'{"coins":[{"id":"coin-one","name":"One coin","symbol":"SAME"}]}'
        if "frankfurter" in url:
            return json.dumps(dict(date=today(), base="CNY", amount=1, rates={"JPY": "20"}))
        return json.dumps(
            dict(coins={"coingecko:coin-one": dict(symbol="SAME", timestamp=now().timestamp(), price=42)})
        )

    monkeypatch.setattr(markets, "request", get)
    found = currencies.search("One coin")
    assert len(found) == 1
    assert calls.pop().endswith("query=One+coin")
    config = currencies.manage(
        book,
        dict(code="ALIAS", name="private", kind="coin", ref="coin-one", ticker="SAME", issuer="internal"),
        matches=found,
    )
    currencies.manage(book, dict(code="SECRET", kind="coin"))
    assert not currencies.subscriptions(book, "coin")
    currencies.manage(book, dict(code="ALIAS", **config, auto=True))
    currencies.manage(book, dict(code="JPY", kind="fx", auto=True))
    for group in ("coin", "fx"):
        rows = currencies.subscriptions(book, group)
        result = dict(group=group, on=today(), received=now().isoformat(), notes=[], rows=[])
        currencies.extend(markets.Feeds(), result, rows, None)
        assert len(result["rows"]) == 1
        pricing.apply_feed(book, result)
    assert (
        len(calls) == 2 and calls[0].endswith("coingecko:coin-one") and calls[1].endswith("symbols=JPY")
    )
    assert all(k not in str(calls) for k in ("SECRET", "ALIAS", "private", "internal"))
    assert pricing.latest(book, today())["ALIAS"]["price"] == "42"
    assert pricing.latest(book, today())["JPY"]["price"] == "0.05"
    assert not markets.llama(projects={"ALIAS": ("OTHER", "coin-one")})


def test_restore_retains_identity_offline_search_stays_local(tmp_path):
    user = "demo-currencies"
    password = "local-only-demo"
    with client(tmp_path / "start") as http:
        sign_in(http, user, password)
        assert (
            http.post("/api/currencies/search", json={"confirm": True, "query": "XYZ"}).status_code == 422
        )
        rev = http.get("/api/currencies").json()["rev"]
        response = http.post("/api/mutate/currency", json=dict(rev=rev, code="JPY", kind="fx"))
        assert response.status_code == 200
        blob = http.post("/api/backup", json={}).content
    with client(tmp_path / "copy") as http:
        meta = {"username": user, "password": password, "confirm": "恢复"}
        result = http.post("/api/restore", content=json.dumps(meta).encode() + b"\n" + blob)
        http.headers["Authorization"] = "Bearer " + result.json()["token"]
        row = http.get("/api/state").json()["currencies"]["JPY"]
        assert row["id"] == response.json()["id"] and not row["auto"]
