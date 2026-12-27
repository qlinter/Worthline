"""Vault-local units. Codes are immutable ledger keys, not provider identities."""

import re
from urllib.parse import urlencode

from . import markets
from .common import Issue, check, day, num, string, uid

FIAT_NAMES = {
    "CNY": ("人民币", "Chinese yuan"),
    "USD": ("美元", "US dollar"),
    "HKD": ("港币", "Hong Kong dollar"),
    "SGD": ("新加坡元", "Singapore dollar"),
    "GBP": ("英镑", "British pound"),
    "EUR": ("欧元", "Euro"),
    "JPY": ("日元", "Japanese yen"),
    "AUD": ("澳元", "Australian dollar"),
    "CAD": ("加元", "Canadian dollar"),
    "CHF": ("瑞士法郎", "Swiss franc"),
    "NZD": ("新西兰元", "New Zealand dollar"),
    "KRW": ("韩元", "South Korean won"),
    "THB": ("泰铢", "Thai baht"),
    "MYR": ("马来西亚林吉特", "Malaysian ringgit"),
    "IDR": ("印尼盾", "Indonesian rupiah"),
    "INR": ("印度卢比", "Indian rupee"),
    "PHP": ("菲律宾比索", "Philippine peso"),
    "SEK": ("瑞典克朗", "Swedish krona"),
    "NOK": ("挪威克朗", "Norwegian krone"),
    "DKK": ("丹麦克朗", "Danish krone"),
    "PLN": ("波兰兹罗提", "Polish zloty"),
    "CZK": ("捷克克朗", "Czech koruna"),
    "HUF": ("匈牙利福林", "Hungarian forint"),
    "RON": ("罗马尼亚列伊", "Romanian leu"),
    "ISK": ("冰岛克朗", "Icelandic króna"),
    "TRY": ("土耳其里拉", "Turkish lira"),
    "BRL": ("巴西雷亚尔", "Brazilian real"),
    "MXN": ("墨西哥比索", "Mexican peso"),
    "ZAR": ("南非兰特", "South African rand"),
    "ILS": ("以色列新谢克尔", "Israeli new shekel"),
}
COIN_NAMES = {
    "BTC": "Bitcoin",
    "ETH": "Ethereum",
    "SOL": "Solana",
    "BNB": "BNB",
    "TRX": "TRON",
    "HYPE": "Hyperliquid",
    "USDT": "Tether",
    "USDC": "USD Coin",
    "XSGD": "StraitsX Singapore Dollar",
    "XUSD": "StraitsX USD",
}
# Offline suggestions are identifiers only. Selecting one never triggers a request.
SUGGESTIONS = {
    "avalanche-2": ("AVAX", "Avalanche"),
    "ripple": ("XRP", "XRP"),
    "cardano": ("ADA", "Cardano"),
    "dogecoin": ("DOGE", "Dogecoin"),
    "polkadot": ("DOT", "Polkadot"),
    "chainlink": ("LINK", "Chainlink"),
    "sui": ("SUI", "Sui"),
    "litecoin": ("LTC", "Litecoin"),
    "near": ("NEAR", "NEAR Protocol"),
    "uniswap": ("UNI", "Uniswap"),
    "aave": ("AAVE", "Aave"),
    "dai": ("DAI", "Dai"),
}
CODE = re.compile(r"[A-Z0-9]{1,16}")
PROJECT = re.compile(r"[a-z0-9][a-z0-9_-]{0,79}")
DEFAULTS = {}
for _code in ("CNY", *markets.SYMBOLS):
    _coin = _code in markets.COINS
    _name, _en = (COIN_NAMES[_code],) * 2 if _coin else FIAT_NAMES[_code]
    DEFAULTS[_code] = dict(
        id=_code,
        code=_code,
        ticker=_code,
        name=_name,
        en=_en,
        kind="coin" if _coin else "fx",
        enabled=True,
        auto=_code != "CNY",
        builtin=True,
        ref=markets.COINS.get(_code, ""),
        issuer="",
        stable=_code in {"USDT", "USDC", "XUSD", "XSGD"},
    )


def catalog(book):
    return {**DEFAULTS, **{row["code"]: row for row in book.all("currency")}}


def enabled(book):
    return {k: v for k, v in catalog(book).items() if v["enabled"]}


def symbols(book, kind):
    return {k for k, v in enabled(book).items() if v["kind"] == kind}


def local_tokens(book):
    for section in book.all("special"):
        if section["kind"] == "crypto" and not section["removed"]:
            for item in section.get("tokens", []):
                yield dict(section=section["id"], name=section["name"], **item)


def options(book):
    return {
        "rev": book.rev,
        "fiat": [dict(code=k, name=zh, en=en) for k, (zh, en) in FIAT_NAMES.items() if k not in DEFAULTS],
        "suggestions": [dict(ref=k, ticker=t, name=n) for k, (t, n) in SUGGESTIONS.items()],
        "local": list(local_tokens(book)),
    }


def search(query):
    term = string(query, "搜索关键词", 50)
    check(re.fullmatch(r"[A-Za-z0-9. _-]+", term), "请使用公开英文名称或代码")
    try:
        data = markets.unpack(
            markets.request("https://api.coingecko.com/api/v3/search?" + urlencode({"query": term}))
        )
        results = []
        for match in data["coins"][:80]:
            ref, ticker = match["id"], match["symbol"].upper()
            if not PROJECT.fullmatch(ref) or not CODE.fullmatch(ticker) or ticker.isdigit():
                continue
            results.append(dict(ref=ref, ticker=ticker, name=string(match["name"], "名称", 120)))
            if len(results) == 20:
                break
        return results
    except Exception:
        raise Issue("行情来源暂时不可用，可从本机目录选择或手动添加") from None


def _promote(book, code, data):
    """Move only explicitly confirmed identities, never infer a cross-portfolio match."""
    source = data.get("source", "")
    sections = data.get("sections", [])
    check(isinstance(sections, list) and all(isinstance(k, str) for k in sections), "请选择代币所属专项")
    local = list(local_tokens(book))
    matches = {t["section"]: t for t in local if t["symbol"] == source and t["section"] in sections}
    check(
        all(t["symbol"] != code or t["section"] in matches and source == code for t in local),
        "该代码已有专项代币，请确认合并范围或换用独立代码",
    )
    if not source and not sections:
        return
    check(
        data.get("confirm") is True and matches and set(matches) == set(sections),
        "请确认要升级的专项代币",
    )
    for key in matches:
        section = book.require("special", key)
        section["tokens"] = [i for i in section["tokens"] if i["symbol"] != source]
        book.put("special", section)
    if source != code:
        for trade in book.all("crypto_trade"):
            if trade.get("section", "crypto-investment") not in matches:
                continue
            keys = [k for k in ("sell", "buy", "feeUnit") if trade.get(k) == source]
            if keys:
                book.put("crypto_trade", {**trade, **dict.fromkeys(keys, code)})
    # Preserve the original quote and its date without inventing a trade-day price.
    # Conflicting prices require an explicit choice of which private quote to retain.
    priced = {k: t for k, t in matches.items() if t.get("price")}
    if priced:
        chosen = data.get("keepPrice")
        if len({(r["on"], r["price"]) for r in priced.values()}) == 1:
            chosen = next(iter(priced))
        check(isinstance(chosen, str) and chosen in priced, "请选择保留哪份专项报价")
        item = priced[chosen]
        on = day(item["on"])
        quote = markets.quote(
            code,
            num(item["price"], positive=True),
            "专项手填",
            markets.reference_time(on),
            "portfolio",
            "专项代币升级",
            currency="USD",
        )
        book.put("quote", {**quote, "on": on}, key=f"{on}:portfolio:{code}")
    book.put("currency_promotion", dict(code=code, source=source, originals=list(matches.values())))


def manage(book, data, *, matches=()):
    rows = catalog(book)
    code = string(data.get("code"), "币种代码", 16).upper()
    check(
        CODE.fullmatch(code) and not code.isdigit() and code not in ("RMB", "CNH", "CNY", "USD"),
        "请使用独立的英文字母或数字代码",
    )
    old = rows.get(code)
    if old:
        check(data.get("id") == old["id"], "币种代码已存在，请换用独立代码")
        check(not data.get("source") and not data.get("sections"), "该代码已在使用，请另选代码")
    else:
        check(not data.get("id") and len(rows) < 256, "请检查币种代码或目录数量")
    kind = data.get("kind", old and old["kind"])
    check(kind in ("coin", "fx") and (not old or old["kind"] == kind), "币种类型无效")
    active = data.get("enabled", (old or {}).get("enabled", True))
    auto = data.get("auto", (old or {}).get("auto", False))
    check(type(active) is bool and type(auto) is bool, "开关无效")
    if old and old["builtin"]:
        # The fixed public batch is independent of local visibility.
        row = {**old, "enabled": active}
    else:
        previous = old or {}
        ref = string(data.get("ref", previous.get("ref", "")), "行情标识", 80, True)
        ticker = string(data.get("ticker", previous.get("ticker", code)), "公开代码", 16).upper()
        check(CODE.fullmatch(ticker) and not ticker.isdigit(), "请检查公开代码")
        if previous.get("ref"):
            check((ref, ticker) == (old["ref"], old["ticker"]), "已绑定的行情标识不能更改")
        if kind == "fx":
            check(
                re.fullmatch("[A-Z]{3}", code) and not ref and ticker == code and not data.get("source"),
                "法币请使用三位代码",
            )
            check(not auto or code in FIAT_NAMES, "该法币请手动报价")
        else:
            check(code not in FIAT_NAMES, "请使用与法币不同的代码")
            check(not auto or ref, "请先选择行情来源")
            if ref:
                check(
                    PROJECT.fullmatch(ref)
                    and (
                        previous.get("ref") == ref
                        or SUGGESTIONS.get(ref, ("",))[0] == ticker
                        or any(m["ref"] == ref and m["ticker"] == ticker for m in matches)
                    ),
                    "请重新搜索并选择行情来源",
                )
                check(
                    all(r["code"] == code or r["ref"] != ref for r in rows.values()),
                    "该行情标识已绑定其他币种",
                )
        name = string(data.get("name", previous.get("name", code)), "名称", 120)
        issuer = string(data.get("issuer", previous.get("issuer", "")), "发行方或合约", 160, True)
        en = FIAT_NAMES[code][1] if code in FIAT_NAMES and name == FIAT_NAMES[code][0] else name
        row = dict(
            id=previous.get("id") or uid(),
            code=code,
            ticker=ticker,
            kind=kind,
            name=name,
            en=en,
            builtin=False,
            issuer=issuer,
            enabled=active,
            auto=auto,
            ref=ref,
            stable=kind == "coin" and data.get("stable", previous.get("stable")) is True,
        )
    if not old:
        _promote(book, code, data)
    book.put("currency", row, key=row["id"])
    return {"id": row["id"]}


def subscriptions(book, group):
    return {
        s: r for s, r in enabled(book).items() if not r["builtin"] and r["auto"] and r["kind"] == group
    }


def _batches(rows):
    # Keep the path under common 2 KiB URL limits even with long project IDs.
    batch = {}
    size = 0
    for symbol, row in rows.items():
        ref = row["ref"]
        if not PROJECT.fullmatch(ref):
            continue
        length = len("coingecko:,") + len(ref)
        if size + length > 1800:
            yield batch
            batch = {}
            size = 0
        batch[symbol] = (row["ticker"], ref)
        size += length
    if batch:
        yield batch


def extend(feeds, result, rows, on):
    """Use a separate batch so a new or unavailable project cannot break the default feeds."""
    if not rows:
        return
    group = result["group"]
    if group == "coin":
        prices = []
        for pairs in _batches(rows):

            def read(projects=pairs):
                return markets.llama(on, projects=projects)

            prices.extend(feeds.get("DefiLlama · Crypto", read, result["notes"], allow_empty=True))
    else:
        codes = [s for s in rows if s in FIAT_NAMES]

        def read():
            return markets.frankfurter(on, codes=codes) if codes else []

        prices = feeds.get("Frankfurter · FX", read, result["notes"])
    result["symbols"] = sorted(rows)
    batch = uid()
    result["rows"].extend({**p, "batch": batch} for p in prices)
    missing = set(rows) - {q["symbol"] for q in prices}
    if missing:
        result["notes"].append("本次无报价 " + "、".join(sorted(missing)))
