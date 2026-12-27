"""Public market-data requests. This module has no access to the ledger."""

from __future__ import annotations

import json
import os
import re
import ssl
import time
from collections.abc import Callable
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from functools import lru_cache
from html.parser import HTMLParser

import httpx
from defusedxml import ElementTree

from .common import CN, Issue, check, dec, now, num, stamp, today, uid

FIAT = ("USD", "HKD", "SGD", "GBP", "EUR")
COINS = {
    "BTC": "bitcoin",
    "ETH": "ethereum",
    "BNB": "binancecoin",
    "SOL": "solana",
    "HYPE": "hyperliquid",
    "TRX": "tron",
    "USDT": "tether",
    "USDC": "usd-coin",
    "XUSD": "straitsx-xusd",
    "XSGD": "xsgd",
}
SYMBOLS = (*FIAT, *COINS)
BOC = {"美元": "USD", "港币": "HKD", "新加坡元": "SGD", "英镑": "GBP", "欧元": "EUR"}
# A fixed project ID is never supplied by a ledger. Also request the issuer's
# public Ethereum contracts for StraitsX in the same batch, even with no assets.
STRAITSX = {
    "XUSD": "ethereum:0xc08e7e23c235073c6807c2efe7021304cb7c2815",
    "XSGD": "ethereum:0x70e8de73ce538da2beed35d14187f6959a8eca96",
}
LLAMA = ",".join(["coingecko:" + v for v in COINS.values()] + list(STRAITSX.values()))
TIMEOUT = httpx.Timeout(9, connect=6)
HOSTS = {
    "www.boc.cn",
    "www.ecb.europa.eu",
    "api.frankfurter.dev",
    "coins.llama.fi",
    "api.coinlore.net",
    "api.coingecko.com",
    "api.twelvedata.com",
}


@lru_cache
def ssl_context():
    return ssl.create_default_context()


def request(url: str, headers=None) -> bytes:
    check(httpx.URL(url).host in HOSTS and url.startswith("https://"), "不支持的行情来源")
    with httpx.stream(
        "GET", url, headers=headers, verify=ssl_context(), timeout=TIMEOUT, follow_redirects=False
    ) as r:
        r.raise_for_status()
        data = bytearray()
        for chunk in r.iter_bytes():
            data.extend(chunk)
            check(len(data) < 2_000_000, "行情响应过大")
        return bytes(data)


def unpack(data):
    return json.loads(data, parse_float=Decimal)


def quote(symbol, value, source, at: datetime, kind, path="", *, historical=False, currency=None):
    check(
        (symbol in SYMBOLS or currency in ("CNY", "USD"))
        and at.tzinfo
        and at <= now() + timedelta(seconds=60),
        "行情标识或时间无效",
    )
    price = num(value, positive=True, label="报价")
    return dict(
        symbol=symbol,
        price=dec(price),
        source=source,
        at=at.astimezone(CN).isoformat(timespec="seconds"),
        received=stamp(),
        kind=kind,
        path=path,
        historical=historical,
        unit=currency or ("USD" if symbol in COINS else "CNY"),
    )


def reference_time(s):
    # Daily sources supply only a date. Do not display a made-up publication time.
    return datetime.combine(date.fromisoformat(s), datetime.min.time(), CN)


class FXTable(HTMLParser):
    def __init__(self):
        super().__init__()
        self.rows, self.row, self.cell = [], None, None

    def handle_starttag(self, tag, attrs):
        if tag == "tr":
            self.row = []
        if tag == "td" and self.row is not None:
            self.cell = ""

    def handle_data(self, data):
        if self.cell is not None:
            self.cell += data

    def handle_endtag(self, tag):
        if tag == "td" and self.cell is not None and self.row is not None:
            self.row.append(self.cell.strip())
            self.cell = None
        if tag == "tr" and self.row:
            self.rows.append(self.row)
            self.row = None


def boc():
    parser = FXTable()
    parser.feed(request("https://www.boc.cn/sourcedb/whpj/").decode("utf-8"))
    result = []
    for row in parser.rows:
        if len(row) < 7 or row[0] not in BOC:
            continue
        buy, sell = num(row[1], positive=True), num(row[3], positive=True)
        check(buy <= sell and sell / buy < Decimal("1.1"), "牌价价差异常")
        at = datetime.strptime(row[6], "%Y/%m/%d %H:%M:%S").replace(tzinfo=CN)
        result.append(
            quote(
                BOC[row[0]],
                (buy + sell) / 200,
                "中国银行",
                at,
                "bank",
                f"现汇买卖中间值 ({buy} + {sell}) / 200",
            )
        )
    check(len({r["symbol"] for r in result}) == 5, "牌价结构变化")
    return result


def ecb():
    doc = ElementTree.fromstring(request("https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml"))
    group = doc.find(".//*[@time]")
    at = reference_time(group.attrib["time"])
    rates = {e.attrib["currency"]: num(e.attrib["rate"], positive=True) for e in group}
    rates["EUR"] = Decimal(1)
    return [
        quote(
            s,
            (rates["CNY"] / rates[s]).quantize(Decimal("1e-16")),
            "欧洲央行",
            at,
            "reference",
            f"EUR/CNY {rates['CNY']} ÷ EUR/{s} {rates[s]}",
        )
        for s in FIAT
    ]


def frankfurter(on=None, *, codes=None):
    data = unpack(
        request(
            f"https://api.frankfurter.dev/v1/{on or 'latest'}?base=CNY&symbols="
            + ",".join(FIAT if codes is None else codes)
        )
    )
    check(
        data["base"] == "CNY" and data["amount"] == 1 and (not on or data["date"] <= on),
        "参考汇率批次无效",
    )
    at = reference_time(data["date"])
    return [
        quote(
            s,
            (Decimal(1) / num(data["rates"][s], positive=True)).quantize(Decimal("1e-16")),
            "Frankfurter",
            at,
            "reference",
            f"1 ÷ CNY/{s} {data['rates'][s]}",
            historical=bool(on),
            currency="CNY",
        )
        for s in (FIAT if codes is None else codes)
        if codes is None or s in data["rates"]
    ]


def twelve():
    key = os.environ.get("WORTHLINE_TWELVE_KEY", "").strip()
    check(key, "未配置分钟汇率")
    pairs = ",".join(s + "/CNY" for s in FIAT)
    data = unpack(
        request(
            f"https://api.twelvedata.com/time_series?symbol={pairs}&interval=1min&outputsize=1&timezone=UTC",
            headers={"Authorization": "apikey " + key},
        )
    )
    out = []
    for s in FIAT:
        name = s + "/CNY"
        row = data[name]
        check(row["meta"]["symbol"] == name, "币对错误")
        val = row["values"][0]
        at = datetime.fromisoformat(val["datetime"]).replace(tzinfo=UTC)
        check(now() - at < timedelta(minutes=10), "盘中汇率延迟")
        out.append(quote(s, val["close"], "Twelve Data", at, "minute", name + " · 1min"))
    return out


def llama(on=None, *, projects=None):
    if on:
        end = datetime.fromisoformat(on + "T23:59:59").replace(tzinfo=CN)
        endpoint = f"historical/{int(end.timestamp()) - 300}"
    else:
        endpoint = "current"
    if projects is None:
        ids = LLAMA
        projects = {s: (s, name) for s, name in COINS.items()}
    else:
        ids = ",".join("coingecko:" + name for _, name in projects.values())
    data = unpack(request(f"https://coins.llama.fi/prices/{endpoint}/{ids}"))["coins"]
    out = []
    for s, (expected, name) in projects.items():
        for k in ("coingecko:" + name, STRAITSX.get(s)):
            if not k:
                continue
            try:
                row = data[k]
                at = datetime.fromtimestamp(int(row["timestamp"]), tz=CN)
                if str(row["symbol"]).upper() != expected or num(row.get("confidence", 1)) < Decimal(
                    "0.5"
                ):
                    continue
                if on and not end - timedelta(hours=6) <= at <= end:
                    continue
                q = quote(
                    s, row["price"], "DefiLlama", at, "crypto", k, historical=bool(on), currency="USD"
                )
                if out and out[-1]["symbol"] == s:
                    if out[-1]["at"] < q["at"]:
                        out[-1] = q
                else:
                    out.append(q)
                if not stale(q, on or today()):
                    break
            except (Issue, ValueError, KeyError, TypeError, OverflowError, OSError):
                continue
    return out


def coinlore():
    ids = {
        "BTC": "90",
        "ETH": "80",
        "BNB": "2710",
        "SOL": "48543",
        "HYPE": "148109",
        "TRX": "2713",
        "USDT": "518",
        "USDC": "33285",
    }
    data = unpack(request("https://api.coinlore.net/api/tickers/"))
    at = datetime.fromtimestamp(int(data["info"]["time"]), tz=CN)
    out = []
    for row in data["data"]:
        s = row.get("symbol")
        if s in ids and row.get("id") == ids[s]:
            try:
                out.append(
                    quote(s, row["price_usd"], "CoinLore", at, "crypto", "批次时间 · ID " + ids[s])
                )
            except (Issue, KeyError):
                continue
    return out


def gecko():
    ids = ",".join(COINS.values())
    data = unpack(
        request(
            "https://api.coingecko.com/api/v3/simple/price?ids="
            + ids
            + "&vs_currencies=usd&include_last_updated_at=true"
        )
    )
    out = []
    for s, name in COINS.items():
        try:
            row = data[name]
            at = datetime.fromtimestamp(int(row["last_updated_at"]), tz=CN)
            out.append(quote(s, row["usd"], "CoinGecko", at, "crypto", name))
        except (Issue, KeyError, ValueError, TypeError, OverflowError, OSError):
            continue
    return out


def stale(q, on):
    if q["kind"] in ("manual", "demo", "import"):
        return False
    at = datetime.fromisoformat(q["at"])
    if q["kind"] == "portfolio":
        return q["on"] != on
    if q["kind"] == "reference":
        return (date.fromisoformat(on) - at.date()).days > 4
    if q["kind"] == "bank":
        age = (
            now() if on == today() else datetime.fromisoformat(on + "T23:59:59").replace(tzinfo=CN)
        ) - at
        return age > timedelta(hours=3 if date.fromisoformat(on).weekday() < 5 else 60)
    if on != today():
        return at.date().isoformat() != on or at.hour < 18
    return (now() - at).total_seconds() > (1800 if q["symbol"] in {"XUSD", "XSGD"} else 300)


def jump(previous, candidate):
    """Apply the same sanity guard when choosing a source and before storing a price."""
    if not previous or previous["kind"] in ("import", "manual", "demo"):
        return False
    elapsed = abs(
        (datetime.fromisoformat(candidate["at"]) - datetime.fromisoformat(previous["at"])).total_seconds()
    )
    threshold = Decimal(
        "0.45" if candidate.get("unit") == "USD" or candidate["symbol"] in COINS else "0.10"
    )
    return (
        elapsed <= 21600 and abs(Decimal(candidate["price"]) / Decimal(previous["price"]) - 1) > threshold
    )


def reason(exc):
    if isinstance(exc, httpx.HTTPStatusError):
        return f"HTTP {exc.response.status_code}"
    if isinstance(exc, httpx.TimeoutException):
        return "访问超时"
    if isinstance(exc, httpx.RequestError):
        return "网络连接失败"
    if isinstance(exc, Issue):
        return exc.message
    return "返回格式异常"


class Feeds:
    """One instance per local process. A failed source cannot clear other quotes."""

    def __init__(self):
        self.wait = {}
        self.usage_date = ""
        self.used = 0

    def get(self, name: str, fn: Callable, notes: list, *, allow_empty=False):
        if self.wait.get(name, 0) > time.time():
            notes.append(name + " 暂停重试")
            return []
        try:
            result = fn()
            check(result or allow_empty, "无有效报价")
            return result
        except Exception as exc:
            notes.append(name + " · " + reason(exc))
            delay = 45
            if isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code in (402, 403, 429):
                retry = exc.response.headers.get("retry-after", "")
                delay = max(600, int(retry) if re.fullmatch(r"\d{1,6}", retry) else 0)
            self.wait[name] = time.time() + delay
            return []

    def fetch(self, group, on=None, previous=None):
        notes = []
        rows = []

        def retrieve(name, fn):
            fetched = self.get(name, fn, notes)
            valid = []
            for q in fetched:
                if jump((previous or {}).get(q["symbol"]), q):
                    notes.append(name + " · " + q["symbol"] + " 价格跳变，已跳过")
                else:
                    valid.append(q)
            # Cross rates are always selected as one batch.
            if group == "fx" and len(valid) != len(fetched):
                return []
            return valid

        if group == "fx":
            if on:
                rows = retrieve("Frankfurter", lambda: frankfurter(on))
            else:
                utc = now().astimezone(UTC)
                if self.usage_date != str(utc.date()):
                    self.used = 0
                    self.usage_date = str(utc.date())
                if os.getenv("WORTHLINE_TWELVE_KEY") and utc.weekday() < 5:
                    if self.used + 5 <= 750 and time.time() >= self.wait.get("Twelve Data", 0):
                        rows = retrieve("Twelve Data", twelve)
                        self.used += 5
                        self.wait["Twelve Data"] = max(self.wait.get("Twelve Data", 0), time.time() + 59)
                    else:
                        notes.append("Twelve Data · 限额保护")
                for name, fn in (("中国银行", boc), ("欧洲央行", ecb), ("Frankfurter", frankfurter)):
                    if rows and not any(stale(r, today()) for r in rows):
                        break
                    candidate = retrieve(name, fn)
                    if candidate and (not rows or not any(stale(r, today()) for r in candidate)):
                        rows = candidate
        else:
            rows = retrieve("DefiLlama", lambda: llama(on))
            if not on and (len(rows) < len(COINS) or any(stale(q, today()) for q in rows)):
                table = {q["symbol"]: q for q in rows}
                for name, fn in (("CoinLore", coinlore), ("CoinGecko", gecko)):
                    if len(table) == len(COINS) and not any(stale(q, today()) for q in table.values()):
                        break
                    for q in retrieve(name, fn):
                        if q["symbol"] not in table or table[q["symbol"]]["at"] < q["at"]:
                            table[q["symbol"]] = q
                rows = list(table.values())
        missing = set(FIAT if group == "fx" else COINS) - {r["symbol"] for r in rows}
        if missing:
            notes.append("本次无报价 " + "、".join(sorted(missing)))
        batch = uid()
        return {
            "group": group,
            "on": on or today(),
            "received": stamp(),
            "notes": notes,
            "rows": [{**q, "batch": batch} for q in rows],
        }
