"""Public-provider and offline tests. Default suite never contacts the network."""

import json
from datetime import timedelta
from decimal import Decimal as D

import httpx
import pytest

from worthline import commands
from worthline import ledger as L
from worthline import markets as M
from worthline import pricing as P
from worthline import reports as R
from worthline.common import Issue, now, stamp, today


def feed(rows, group="fx", on=None):
    return {"on": on or today(), "received": stamp(), "rows": rows, "group": group, "notes": []}


def test_t08_boc_and_fx_fallback(monkeypatch):
    timestamp = now().strftime("%Y/%m/%d %H:%M:%S")
    html = (
        "<table>"
        + "".join(
            f"<tr><td>{k}</td><td>699</td><td>0</td><td>701</td><td>0</td><td>700</td><td>{timestamp}</td></tr>"
            for k in M.BOC
        )
        + "</table>"
    )
    monkeypatch.setattr(M, "request", lambda _: html.encode())
    got = M.boc()
    assert len(got) == 5 and all(q["price"] == "7" for q in got)
    assert all(q["source"] == "中国银行" and not M.stale(q, today()) for q in got)
    monkeypatch.delenv("WORTHLINE_TWELVE_KEY", raising=False)
    monkeypatch.setattr(M, "boc", lambda: (_ for _ in ()).throw(httpx.ConnectTimeout("test")))
    monkeypatch.setattr(M, "ecb", lambda: [{**q, "source": "备用"} for q in got])
    result = M.Feeds().fetch("fx")
    assert len(result["rows"]) == 5 and result["rows"][0]["source"] == "备用"
    assert "超时" in result["notes"][0]


def test_t08_budget_and_429(monkeypatch):
    feeds = M.Feeds()
    calls = []

    def bad():
        calls.append(1)
        req = httpx.Request("GET", "https://example.org/")
        httpx.Response(429, request=req, headers={"retry-after": "3600"}).raise_for_status()

    for _ in range(2):
        notes = []
        assert not feeds.get("bad", bad, notes)
        assert notes
    assert calls == [1]


def test_t08_twelve_timestamp_and_header(monkeypatch):
    monkeypatch.setenv("WORTHLINE_TWELVE_KEY", "synthetic")

    def request(url, headers):
        assert "synthetic" not in url and headers == {"Authorization": "apikey synthetic"}
        v = now().astimezone(M.UTC).strftime("%Y-%m-%d %H:%M:%S")
        return json.dumps(
            {
                s + "/CNY": {"meta": {"symbol": s + "/CNY"}, "values": [{"datetime": v, "close": "7.12"}]}
                for s in M.FIAT
            }
        )

    monkeypatch.setattr(M, "request", request)
    assert all(q["price"] == "7.12" for q in M.twelve())


def test_t09_ecb_decimal_and_fx_delta(monkeypatch, book, vault):
    xml = (
        "<rates><Cube time='2025-01-31'>"
        + "".join(
            f"<Cube currency='{s}' rate='{v}'/>"
            for s, v in {"CNY": "7.70", "USD": "1.10", "GBP": "0.9", "HKD": "9", "SGD": "2"}.items()
        )
        + "</Cube></rates>"
    )
    monkeypatch.setattr(M, "request", lambda _: xml.encode())
    a = "2025-01-31"
    b = "2025-02-28"
    with vault.change():
        P.apply_feed(book, feed(M.ecb(), on=a))
        p = L.position(book, {"on": a, "name": "外汇", "unit": "USD", "category": "活期", "value": 1000})
    assert P.latest(book, a)["USD"]["price"] == "7"

    def pack(on):
        return {"on": on, "scope": "main", "items": {p["id"]: {"mode": "keep"}}}

    with vault.change():
        old = R.freeze(book, pack(a))
    with vault.change():
        P.set_override(book, {"symbol": "USD", "price": "7.1", "on": b, "reason": "模拟"})
        new = R.freeze(book, pack(b))
    assert R.compare(old, new)["parts"]["fx"] == "100.00"


def test_t10_coin_identity_precision_and_stablecoin(monkeypatch, book):
    t = int(now().timestamp()) - 5
    rows = {
        "coingecko:" + key: {"symbol": s, "price": "0.98", "timestamp": t, "confidence": "0.99"}
        for s, key in M.COINS.items()
    }
    rows["coingecko:usd-coin"]["symbol"] = "OTHER"
    rows["coingecko:bitcoin"]["price"] = "0"
    rows["coingecko:tron"]["timestamp"] = t + 1200
    rows["coingecko:hyperliquid"]["confidence"] = 0.1
    monkeypatch.setattr(M, "request", lambda _: json.dumps({"coins": rows}))
    data = M.llama()
    assert len(data) == 6
    P.apply_feed(book, feed(data, "coin"))
    P.set_override(book, {"symbol": "USD", "price": 7, "on": today(), "reason": "模拟"})
    prices = P.latest(book, today())
    assert P.convert(D(100), "USDT", prices) == D("686")
    assert P.convert(D(100), "USD", prices) == D("700")
    assert P.convert(D(100), "USDC", prices) is None


def test_t10_coinlore_fallback(monkeypatch):
    def get(url):
        if "coinlore" in url:
            return json.dumps(
                {
                    "info": {"time": int(now().timestamp())},
                    "data": [
                        {"symbol": "BTC", "id": "90", "price_usd": "87654.987654"},
                        {"symbol": "ETH", "id": "not-eth", "price_usd": "30"},
                    ],
                }
            )
        if "coingecko" in url and "llama" not in url:
            return json.dumps({"straitsx-xusd": {"usd": 1, "last_updated_at": int(now().timestamp())}})
        raise httpx.ReadTimeout("unavailable")

    monkeypatch.setattr(M, "request", get)
    result = M.Feeds().fetch("coin")
    assert {q["symbol"] for q in result["rows"]} == {"BTC", "XUSD"}
    assert result["rows"][0]["source"] == "CoinLore"


def test_straitsx_uses_only_verified_contract_when_symbol_pair_missing(monkeypatch):
    t = int(now().timestamp()) - 10

    def request(url):
        assert all(key in url for key in M.STRAITSX.values())
        return json.dumps(
            {
                "coins": {
                    M.STRAITSX["XUSD"]: {
                        "symbol": "XUSD",
                        "price": "0.994",
                        "timestamp": t,
                        "confidence": 0.96,
                    },
                    M.STRAITSX["XSGD"]: {
                        "symbol": "xsgd",
                        "price": "0.763",
                        "timestamp": t,
                        "confidence": 0.99,
                    },
                    "coingecko:xsgd": {"symbol": "xsgd", "price": "0.70", "timestamp": t - 1900},
                    "coingecko:xusd": {"symbol": "XUSD", "price": "8", "timestamp": t},
                }
            }
        )

    monkeypatch.setattr(M, "request", request)
    prices = M.llama()
    assert {q["symbol"]: q["price"] for q in prices} == {"XUSD": "0.994", "XSGD": "0.763"}
    assert all(q["path"] == M.STRAITSX[q["symbol"]] for q in prices)


def test_t11_t12_outage_and_expiry(book):
    at = now() - timedelta(minutes=9)
    q = M.quote("BTC", 50000, "first", at, "crypto")
    P.apply_feed(book, feed([q], "coin"))
    P.apply_feed(book, feed([], "coin"))
    assert P.latest(book, today())["BTC"]["stale"]
    bad = M.quote("BTC", 20000, "new", now(), "crypto")
    status = P.apply_feed(book, feed([bad], "coin"))
    assert status["count"] == 0 and "跳变" in status["notes"][0]
    assert P.latest(book, today())["BTC"]["price"] == "50000"
    for px in [0, -1, "NaN", "Inf"]:
        with pytest.raises(Issue):
            M.quote("BTC", px, "test", now(), "crypto")
    with pytest.raises(Issue):
        M.quote("USD", 3, "test", now() + timedelta(days=1), "bank")
    P.set_override(book, {"on": "2025-01-08", "price": "3", "reason": "测试", "symbol": "USD"})
    assert "USD" not in P.latest(book, "2025-01-09")
    assert "BTC" not in P.latest(book, "2025-01-08")


def test_t12_historical_cutoff_and_trace(book, monkeypatch):
    end = M.datetime.fromisoformat("2025-01-31T23:59:59+08:00")

    def query(url):
        assert "historical" in url
        return json.dumps(
            {
                "coins": {
                    "coingecko:bitcoin": {
                        "price": "30000",
                        "timestamp": int(end.timestamp()) - 300,
                        "symbol": "BTC",
                    },
                    "coingecko:ethereum": {
                        "price": "2500",
                        "timestamp": int(end.timestamp()) + 1,
                        "symbol": "ETH",
                    },
                }
            }
        )

    monkeypatch.setattr(M, "request", query)
    rows = M.llama("2025-01-31")
    assert len(rows) == 1 and rows[0]["historical"] and rows[0]["symbol"] == "BTC"
    P.apply_feed(book, feed(rows, "coin", "2025-01-31"))
    R.record_estimate(book, "2025-01-31")
    assert not book.all("estimate")
    L.position(
        book,
        {"name": "历史持仓", "unit": "BTC", "category": "数字资产", "value": "0.25", "on": "2025-01-30"},
    )
    R.record_estimate(book, "2025-01-31")
    assert not book.all("estimate")
    P.set_override(book, dict(on="2025-01-31", symbol="USD", price=7, reason="合成"))
    R.record_estimate(book, "2025-01-31")
    assert book.all("estimate")[0]["net"] == "52500.00"


@pytest.mark.parametrize("other", [False, True])
def test_removed_quote_preserves_only_former_estimate_days(book, other):
    on, later = "2024-01-31", "2024-02-01"
    pos = L.position(book, dict(name="美元", unit="USD", category="活期", value="100", on=on))
    if other:
        L.position(book, dict(name="人民币", unit="CNY", category="活期", book="edu", value=50, on=on))
    price = dict(on=on, until=later, symbol="USD", price="7", reason="模拟")
    commands.set_price(book, price)
    frozen = R.freeze(book, dict(scope="main", on=on, kind="month", items={pos["id"]: {"mode": "keep"}}))
    R.record_estimate(book, on)
    commands.set_price(book, {**price, "price": "7.5"})
    assert book.require("estimate", "main:" + on)["net"] == "750.00"
    commands.set_price(book, {**price, "remove": True})
    assert not book.get("estimate", "main:" + on)
    assert bool(book.get("estimate_gap", on)) is not other
    R.refresh_estimates(book, on)
    R.record_estimate(book, later)
    assert not book.get("estimate_gap", later)
    commands.set_price(book, {**price, "price": "8"})
    assert book.require("estimate", "main:" + on)["net"] == "800.00"
    assert book.require("estimate", "family:" + on)["net"] == ("850.00" if other else "800.00")
    assert not book.all("estimate_gap")
    assert book.require("snapshot", frozen["id"]) == frozen
    if not other:
        assert not book.get("estimate", "main:" + later)


def test_historical_quote_series_matches_independent_daily_reads(book):
    days = [f"2025-02-{n:02}" for n in range(1, 11)]

    def quote(symbol, price, start, kind="reference", *, at=None, until=None):
        time = (at or start) + "T12:00:00+08:00"
        return dict(symbol=symbol, price=price, on=start, at=time, received=time, kind=kind, until=until)

    quotes = [
        quote("USD", "7.3", days[3], at=days[5]),
        quote("USD", "7.1", days[1]),
        quote("USD", "7.2", days[2], "manual", until=days[4]),
        quote("USD", "7.4", days[3], "manual", until=days[3]),
        quote("EUR", "8.1", days[1], until=days[1]),
        quote("EUR", "8.2", days[1]),
        quote("SGD", "5", days[3], "import", until=days[3]),
    ]
    book.put("sync", {"on": days[5], "failed": ["USD"]})
    series = dict(P.prices_by_day(book, reversed(days), quotes))
    assert series == {on: P.latest(book, on, quotes=quotes) for on in days}
    assert series[days[0]] == {}
    assert [series[d]["USD"]["price"] for d in days[1:6]] == ["7.1", "7.2", "7.4", "7.2", "7.3"]
    assert series[days[5]]["USD"]["cached"] and not series[days[6]]["USD"]["cached"]
    assert series[days[1]]["EUR"]["price"] == "8.1" and series[days[2]]["EUR"]["price"] == "8.2"
    assert series[days[6]]["EUR"]["stale"] and "SGD" not in series[days[4]]


def test_estimate_totals_match_full_views_after_backdated_corrections(book):
    first, second, last = "2025-01-01", "2025-01-03", "2025-01-05"
    p = L.position(
        book, dict(name="活期", unit="CNY", category="活期", value="100", on=first, share="20")
    )
    L.position(book, dict(name="负债", unit="CNY", category="借款", value="30", on=first))
    L.position(book, dict(name="外币", unit="USD", category="活期", value="5", on=second))
    L.position(book, dict(name="清零", unit="HKD", category="活期", value="0", on=first))
    for on, amount in [(last, "60"), (second, "90"), (second, "80")]:
        L.record_balance(book, dict(id=p["id"], on=on, value=amount))
    P.set_override(book, dict(on=last, symbol="USD", price="7", reason="核对"))
    inputs = L.ValuationInputs(book)
    for on, net in [(last, "65.00"), (first, "70.00"), (second, "50.00")]:
        full = L.valuations(book, on)
        summary = L.valuations(book, on, inputs=inputs, summary=True)
        assert summary["main"]["net"] == net
        assert summary["main"]["missing"] == (["USD"] if on == second else [])
        fields = ("net", "count", "checked", "missing", "stale", "prices")
        assert summary == {key: {f: view[f] for f in fields} for key, view in full.items()}


def test_revaluation_reuses_raw_inputs_but_selects_each_days_balance_and_price(book, monkeypatch):
    first, middle, last = "2025-01-02", "2025-01-03", "2025-01-04"
    p = L.position(book, dict(name="美元", unit="USD", category="活期", value="10", on=first, share="20"))
    for on, price in [(first, "7"), (middle, "7.1"), (last, "7.2")]:
        P.set_override(book, dict(on=on, symbol="USD", price=price, reason="测试"))
        R.record_estimate(book, on)
    L.record_balance(book, dict(id=p["id"], on=middle, value="15"))
    L.record_balance(book, dict(id=p["id"], on=middle, value="20"))
    P.set_override(book, dict(on=last, symbol="USD", remove=True))
    expected = {on: L.valuations(book, on) for on in [first, middle, last]}
    reads = []
    read = book.all

    def counted(kind):
        reads.append(kind)
        return read(kind)

    monkeypatch.setattr(book, "all", counted)
    R.refresh_estimates(book, first)
    for kind in (
        "position",
        "position_history",
        "observation",
        "event",
        "quote",
        "sync",
        "category",
        "use",
        "custody",
    ):
        assert reads.count(kind) == 1, kind
    for on, scopes in expected.items():
        for scope, view in scopes.items():
            row = book.get("estimate", scope + ":" + on)
            if on == last:
                assert row is None and view["missing"] == ["USD"]
            else:
                assert all(row[k] == view[k] for k in ("net", "checked", "count"))
    assert book.require("estimate", "main:" + first)["net"] == "70.00"
    assert book.require("estimate", "main:" + middle)["net"] == "142.00"
    assert book.require("estimate", "edu:" + middle)["net"] == "28.40"
    P.set_override(book, dict(on=middle, symbol="USD", price="6.99", reason="新报价"))
    R.refresh_estimates(book, middle, until=middle)
    assert book.require("estimate", "main:" + middle)["net"] == "139.80"


def test_fresh_cache_label_and_recovery(book):
    q = M.quote("BTC", "72000", "A", now(), "crypto")
    P.apply_feed(book, feed([q], "coin"))
    assert not P.latest(book, today())["BTC"]["cached"]
    P.apply_feed(book, feed([], "coin"))
    cached = P.latest(book, today())["BTC"]
    assert cached["cached"] and cached["stale"] and cached["received"] == q["received"]
    P.apply_feed(book, feed([q], "coin"))
    assert not P.latest(book, today())["BTC"]["stale"]


def test_abnormal_price_tries_a_clean_alternative(monkeypatch):
    old = M.quote("BTC", 71000, "market", now(), "crypto")
    primary = [M.quote(s, 100 if s == "BTC" else 1, "primary", now(), "crypto") for s in M.COINS]
    monkeypatch.setattr(M, "llama", lambda _on: primary)
    monkeypatch.setattr(M, "coinlore", lambda: [M.quote("BTC", 71100, "alternate", now(), "crypto")])
    batch = M.Feeds().fetch("coin", previous={"BTC": old})
    assert len(batch["rows"]) == 10
    assert next(r["source"] for r in batch["rows"] if r["symbol"] == "BTC") == "alternate"
    assert any("跳变" in n for n in batch["notes"])


def test_frankfurter_reciprocal_and_historic_guard(monkeypatch):
    data = {"base": "CNY", "amount": 1, "date": "2025-01-17", "rates": {s: "0.125" for s in M.FIAT}}
    monkeypatch.setattr(M, "request", lambda _: json.dumps(data))
    results = M.frankfurter("2025-01-18")
    assert all(q["price"] == "8" and q["historical"] for q in results)
    with pytest.raises(Issue):
        M.frankfurter("2025-01-16")


def test_older_fallback_never_replaces_more_recent_crypto(book):
    previous = M.quote("ETH", 3200, "market", now() - timedelta(minutes=12), "crypto")
    older = M.quote("ETH", 3190, "backup", now() - timedelta(minutes=18), "crypto")
    P.apply_feed(book, feed([previous], "coin"))
    P.apply_feed(book, feed([older], "coin"))
    chosen = P.latest(book, today())["ETH"]
    assert chosen["source"] == "market" and chosen["stale"] and chosen["cached"]
