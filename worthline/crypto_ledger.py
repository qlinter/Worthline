"""Investment journal. Never post from a trade into an account or a statement."""

from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal as D
from decimal import localcontext

from . import books, ledger, markets, pricing, specials
from .common import ZERO, check, day, dec, money, num, string, today

BASES = ("CNY", "USD")
FIAT = ("CNY", *markets.FIAT)
COINS = markets.COINS
STABLE = {"USDT", "USDC", "XSGD", "XUSD"}
KIND = "crypto_trade"


def identity(row):
    return (
        row["kind"],
        row["on"],
        row["sell"],
        row["sold"],
        row["buy"],
        row["bought"],
        row["path"].casefold(),
    )


class ExecutionIndex:
    """Compare clocks only when both sources give one. Date-only books stay conservative."""

    def __init__(self, rows):
        self.times = defaultdict(set)
        for row in rows:
            clock = row.get("clock")
            self.add(identity(row), clock)
            if row.get("origin"):
                self.add(row["origin"], clock)

    def add(self, key, clock):
        self.times[key].add(clock or "")

    def matches(self, key, clock):
        times = self.times.get(key)
        return bool(times) and (not clock or "" in times or clock in times)


def currencies(section):
    return set(COINS) | {x["symbol"] for x in section["tokens"]}


def normalize(data, owner, default_order, coins=COINS):
    kind = data.get("kind", "trade")
    check(kind in ("trade", "opening", "transfer", "deposit", "withdraw", "reward"), "请选择交易类型")
    on = day(data["on"])
    order = data.get("order", default_order)
    check(type(order) is int and 1 <= order <= 999999, "同日顺序请填写 1 到 999999 的整数")
    buy = data["buy"]
    bought = num(data["bought"], positive=True, label="数量")
    sell, sold = "", ZERO
    if kind == "trade":
        sell = data["sell"]
        sold = num(data["sold"], positive=True, label="卖出数量")
        for symbol in (sell, buy):
            check(symbol in FIAT or symbol in coins, f"未识别 {symbol}，可在「编辑专项」添加代币")
        check(sell in coins or buy in coins, "交易至少一边须为支持的代币")
        check(sell != buy, "同币转账请选择「钱包互转」")
    else:
        check(buy in coins, "请选择本专项支持的代币")
        if kind in ("transfer", "withdraw"):
            sell, sold = buy, bought
    fee = num(data.get("fee") or "0", label="手续费")
    fee_unit = data.get("feeUnit") if fee else ""
    if fee:
        check(
            kind not in ("opening", "reward")
            and (fee_unit in coins or fee_unit in (sell, buy) and fee_unit in FIAT),
            "请选择有效的手续费币种",
        )
        if fee_unit == buy and kind not in ("transfer", "withdraw"):
            check(fee < bought, "手续费须小于买入数量")
    row = dict(
        kind=kind,
        on=on,
        book=owner,
        order=order,
        sell=sell,
        sold=dec(sold),
        buy=buy,
        bought=dec(bought),
        path=string(data.get("path", ""), "路径", 120, True),
        note=string(data.get("note", ""), "备注", 600, True),
        fee=dec(fee),
        feeUnit=fee_unit,
    )
    for base in BASES:
        key = base.lower()
        # A fiat leg already supplies the exact trade amount, before any fee.
        value = "" if kind in ("transfer", "reward") or base in (sell, buy) else data.get(key, "")
        row[key] = (
            "" if value == "" else dec(num(value, positive=kind != "opening", label=base + " 折算额"))
        )
    return row


class DailyPrices:
    """Index local quotes once. Never back-project a spot price onto an earlier trade."""

    def __init__(self, book):
        self.book = book
        self.quotes = book.all("quote")
        self.days = defaultdict(list)
        self.cache = {}
        for q in self.quotes:
            if q["kind"] == "manual":
                start = date.fromisoformat(q["on"])
                end = date.fromisoformat(q.get("until") or q["on"])
                for step in range((end - start).days + 1):
                    self.days[(start + timedelta(days=step)).isoformat()].append(q)
            elif q["at"][:10] == q["on"]:
                self.days[q["on"]].append(q)

    def get(self, on):
        if on not in self.cache:
            quotes = self.days.get(on)
            self.cache[on] = pricing.latest(self.book, on, quotes=quotes) if quotes else {}
        return self.cache[on]


def reference(q):
    return f"{q['symbol']} {q['price']} · {q['source']} {q['at'][:10]}"


def amounts(row, prices, fixed=None):
    """Gross consideration in two independent currencies. No assumed stablecoin peg."""
    if row["kind"] in ("transfer", "reward"):
        source = "自有钱包转账" if row["kind"] == "transfer" else "奖励按零成本入账"
        return {unit: dict(amount="0", source=source) for unit in BASES}
    # An existing USD leg can acquire CNY from a later backfill of the day's
    # exchange rate. Keep the original USD consideration even if token quotes changed.
    known = dict(fixed or {})
    for base in BASES:
        if row[base.lower()]:
            known[base] = dict(
                amount=row[base.lower()], source="手填成本" if row["kind"] == "opening" else "手填总额"
            )
    if row["kind"] in ("trade", "deposit", "withdraw"):
        legs = (
            [(row["sell"], D(row["sold"])), (row["buy"], D(row["bought"]))]
            if row["kind"] == "trade"
            else [(row["buy"], D(row["bought"]))]
        )
        fiat = next(((s, n) for s, n in legs if s in FIAT), None)
        if fiat:
            symbol, size = fiat
            if symbol in BASES:
                known[symbol] = dict(amount=dec(size), source="法币实数")
            elif "CNY" not in known and symbol in prices:
                q = prices[symbol]
                known["CNY"] = dict(amount=dec(size * D(q["price"])), source=reference(q))
        elif "USD" not in known and ("CNY" not in known or "USD" not in prices):
            # Prefer a quoted settlement token, even when it is the bought leg.
            for symbol, size in sorted(legs, key=lambda leg: leg[0] not in STABLE):
                if symbol in prices:
                    q = prices[symbol]
                    known["USD"] = dict(amount=dec(size * D(q["price"])), source=reference(q))
                    break
    if "USD" in prices and len(known) == 1:
        q = prices["USD"]
        usd = D(q["price"])
        base, original = next(iter(known.items()))
        amount = D(original["amount"])
        other = "USD" if base == "CNY" else "CNY"
        known[other] = dict(
            amount=dec(amount / usd if other == "USD" else amount * usd),
            source=original["source"] + " · " + reference(q),
            derivedFrom=base,
        )
    return known


def record(book, row, prices, previous=None, refresh=False):
    fields = ("on", "kind", "sell", "sold", "buy", "bought")
    preserved = None
    if previous:
        if not refresh and all(row[k] == previous[k] for k in fields):
            # Filling one currency must not reprice an independent, already saved
            # execution. Recompute only a conversion that relied on an edited amount.
            changed = {u for u in BASES if row[u.lower()] != previous[u.lower()]}
            preserved = {
                u: entry
                for u, entry in previous["fixed"].items()
                if u not in changed and entry.get("derivedFrom") not in changed
            }
        if row["on"] == previous["on"] and previous.get("clock"):
            row["clock"] = previous["clock"]
        for key in ("id", "sheet", "line", "origin"):
            if key in previous:
                row[key] = previous[key]
    fixed = amounts(row, prices.get(row["on"]), preserved)
    return book.put(KIND, {**row, "fixed": fixed})


def save(book, data):
    owner = data["book"]
    check(owner in books.names(book, owners=True), "请选择所属账本")
    old = book.require(KIND, data["id"]) if data.get("id") else None
    origin = data.get("section", specials.CRYPTO)
    if old:
        check(specials.section_id(old) == origin, "交易所属专项已更改，请刷新后重试", 409)
    key = data.get("targetSection", origin)
    section = specials.require(book, key, "crypto")
    rows = [
        r
        for r in book.all(KIND)
        if specials.section_id(r) == key and r["book"] == owner and r["id"] != data.get("id")
    ]
    order = min(999999, max((r["order"] for r in rows if r["on"] == data["on"]), default=0) + 10)
    row = normalize(data, owner, order, currencies(section))
    row["section"] = key
    clock = old.get("clock") if old and old["on"] == row["on"] else None
    check(
        data.get("allowDuplicate") is True
        or old
        and key == origin
        and owner == old["book"]
        and identity(row) == identity(old)
        or not ExecutionIndex(rows).matches(identity(row), clock),
        "已有相同交易，请核对日期、路径和数量。确为不同成交时可确认重复。",
        409,
    )
    saved = record(book, row, DailyPrices(book), old, data.get("refresh") is True)
    return {"id": saved["id"]}


def delete(book, data):
    check(data.get("confirm") is True, "请确认删除这笔记录")
    row = book.require(KIND, data["id"])
    check(
        specials.section_id(row) == data.get("section", specials.CRYPTO),
        "交易所属专项已更改，请刷新后重试",
        409,
    )
    book.remove(KIND, data["id"])


def total(values):
    result = ZERO
    for value in values:
        if value is None:
            return None
        result += value
    return result


def display(value):
    if value is None:
        return None
    rounded = money(value)
    return "0.00" if rounded == "-0.00" else rounded


def price_text(value):
    if value is None:
        return None
    # Average costs can be recurring decimals or very small token prices.
    with localcontext() as context:
        context.prec = 12
        return dec(+value)


def unit_price(symbol, base, prices):
    if symbol not in prices or base == "CNY" and "USD" not in prices:
        return None
    price = D(prices[symbol]["price"])
    return price * D(prices["USD"]["price"]) if base == "CNY" else price


@dataclass
class Holding:
    size: D = ZERO
    cost: D | None = ZERO
    realized: D | None = ZERO
    short: bool = False

    def add(self, size, cost):
        self.size += size
        self.cost = total((self.cost, cost))

    def dispose(self, size, proceeds, *, required=None):
        short = self.size < (required if required is not None else size)
        if short:
            self.short = True
            self.cost = self.realized = None
        elif size:
            basis = None if self.cost is None else self.cost * size / self.size
            self.cost = ZERO if size == self.size else None if basis is None else self.cost - basis
            if basis is None or proceeds is None:
                self.realized = None
            elif self.realized is not None:
                self.realized += proceeds - basis
        self.size -= size
        return short

    def value(self, price):
        if not self.size:
            return ZERO
        return None if price is None or self.size < 0 else price * self.size


class Portfolio:
    """Each owner's cost pool stays separate, including in the consolidated view."""

    def __init__(self, base):
        self.base = base
        self.holdings = defaultdict(Holding)
        self.deposits = self.withdrawals = self.opening = ZERO
        self.pending = 0

    def apply(self, row):
        owner, sell, buy = row["book"], row["sell"], row["buy"]
        fee, sold, bought = D(row["fee"]), D(row["sold"]), D(row["bought"])
        # Some exchanges charge fees in a third token. Dispose of it only once.
        fee_short = False
        if fee and row["feeUnit"] not in (sell, buy):
            fee_short = self.holdings[owner, row["feeUnit"]].dispose(fee, ZERO)
            fee = ZERO
        if row["kind"] == "transfer":
            return self.holdings[owner, buy].dispose(fee, ZERO, required=bought + fee) or fee_short
        entry = row["values"].get(self.base)
        amount = D(entry["amount"]) if entry else None
        if amount is None:
            self.pending += 1
        if row["kind"] == "reward":
            self.holdings[owner, buy].add(bought, ZERO)
            return False
        if row["kind"] == "deposit":
            self.deposits = total((self.deposits, amount))
            self.holdings[owner, buy].add(bought - fee, amount)
            return fee_short
        if row["kind"] == "withdraw":
            self.withdrawals = total((self.withdrawals, amount))
            return self.holdings[owner, buy].dispose(bought + fee, amount) or fee_short
        if row["kind"] == "opening":
            self.opening = total((self.opening, amount))
            self.holdings[owner, buy].add(bought, amount)
            return False
        paid = sold + fee if row["feeUnit"] == sell else sold
        received = bought - fee if row["feeUnit"] == buy else bought
        # Fiat fees change the external cash flow. Token fees change units actually moved.
        if sell in FIAT:
            outlay = amount * paid / sold if amount is not None else None
            self.deposits = total((self.deposits, outlay))
            self.holdings[owner, buy].add(received, outlay)
            return fee_short
        if buy in FIAT:
            proceeds = amount * received / bought if amount is not None else None
            self.withdrawals = total((self.withdrawals, proceeds))
        else:
            proceeds = amount
            self.holdings[owner, buy].add(received, amount)
        return self.holdings[owner, sell].dispose(paid, proceeds) or fee_short

    def snapshot(self, prices):
        value = total(
            h.value(unit_price(symbol, self.base, prices)) for (_, symbol), h in self.holdings.items()
        )
        net = (
            None
            if self.deposits is None or self.withdrawals is None
            else self.deposits - self.withdrawals
        )
        short = any(h.short for h in self.holdings.values())
        gain = None
        if not short and not self.pending and None not in (value, net, self.opening):
            gain = value - net - self.opening
        return dict(
            net=display(net), value=display(value), gain=display(gain), opening=display(self.opening)
        )

    def summarize(self, prices, balances):
        rows, distribution, stale, missing = [], defaultdict(D), set(), set()
        gains = []
        mismatches = 0
        for owner, symbol in sorted(self.holdings.keys() | balances.keys()):
            h = self.holdings.get((owner, symbol), Holding())
            actual = balances.get((owner, symbol))
            difference = None if actual is None else h.size - actual
            mismatches += bool(difference)
            price = unit_price(symbol, self.base, prices)
            value = h.value(price)
            required = [symbol] + (["USD"] if self.base == "CNY" else [])
            if h.size > 0:
                missing.update(s for s in required if s not in prices)
                stale.update(s for s in required if s in prices and prices[s]["stale"])
                if value is not None:
                    distribution[symbol] += value
            unrealized = None if value is None or h.cost is None else value - h.cost
            gains.append(unrealized)
            rows.append(
                dict(
                    book=owner,
                    unit=symbol,
                    size=dec(h.size),
                    actual=dec(actual) if actual is not None else None,
                    difference=dec(difference) if difference is not None else None,
                    short=h.short,
                    average=price_text(h.cost / h.size) if h.size > 0 and h.cost is not None else None,
                    price=price_text(price),
                    value=display(value),
                    cost=display(h.cost),
                    realized=display(h.realized) if not difference else None,
                    unrealized=display(unrealized) if not difference else None,
                    source=" · ".join(reference(prices[s]) for s in required if s in prices),
                )
            )
        result = self.snapshot(prices)
        if mismatches:
            result["gain"] = None
        weights = []
        full_value = sum(distribution.values(), ZERO)
        if full_value and result["value"] is not None:
            weights = [
                dict(unit=s, value=display(v), percent=money(v * 100 / full_value))
                for s, v in sorted(distribution.items(), key=lambda pair: -pair[1])
            ]
        return dict(
            **result,
            deposits=display(self.deposits),
            withdrawals=display(self.withdrawals),
            realized=display(total(h.realized for h in self.holdings.values()))
            if not mismatches
            else None,
            unrealized=display(total(gains)) if not mismatches else None,
            pending=self.pending,
            holdings=rows,
            distribution=weights,
            mismatches=mismatches,
            stale=sorted(stale),
            missing=sorted(missing),
        )


def month_ends(start, on):
    end = date.fromisoformat(on).replace(day=1) - timedelta(days=1)
    while end.isoformat() >= start:
        yield end.isoformat()
        end = end.replace(day=1) - timedelta(days=1)


def sequence(row):
    return row["on"], row["kind"] != "opening", row["order"]


def overview(book, scope, section=specials.CRYPTO):
    settings = specials.require(book, section, "crypto")
    catalog = books.scope_info(book)
    check(scope in catalog["scopes"], "账本无效")
    owners = set(catalog["members"] if scope == "family" else [scope])
    on = today()
    rows = sorted(
        (r for r in book.all(KIND) if r["book"] in owners and specials.section_id(r) == section),
        key=sequence,
    )
    balances = defaultdict(D)
    excluded = 0
    mode = settings["reconcile"]
    selected = set(settings["accounts"])
    for p, _, size in ledger.editable_balances(book, on) if mode != "none" else []:
        if mode == "selected" and p["id"] not in selected:
            continue
        if p["book"] not in owners:
            continue
        if p["unit"] in COINS:
            balances[p["book"], p["unit"]] += size
        elif p["category"] == "crypto":
            excluded += 1

    prices = DailyPrices(book)
    current = pricing.latest(book, on, quotes=prices.quotes)
    # User-defined quotes are private to the portfolio, and never backfill history.
    for entry in settings["tokens"]:
        if entry["price"]:
            symbol = entry["symbol"]
            current[symbol] = dict(
                symbol=symbol,
                price=entry["price"],
                source="专项手填",
                at=entry["on"],
                stale=entry["on"] != on,
            )
    portfolios = {unit: Portfolio(unit) for unit in BASES}
    history = {unit: [] for unit in BASES}
    dates = list(month_ends(rows[0]["on"], on)) if rows else []
    # Replay once in chronological order. Month-end estimates never become official reports.
    with localcontext() as context:
        context.prec = 144
        for row in rows:
            while dates and dates[-1] < row["on"]:
                end = dates.pop()
                for unit, portfolio in portfolios.items():
                    history[unit].append(dict(on=end, **portfolio.snapshot(prices.get(end))))
            row["section"] = section
            row.pop("origin", None)
            fixed = row.pop("fixed")
            row["values"] = dict(fixed)
            if len(fixed) < 2:
                for unit, value in amounts(row, prices.get(row["on"]), fixed).items():
                    if unit not in fixed:
                        row["values"][unit] = {**value, "source": "后补参考 · " + value["source"]}
            # Both bases advance even when one of them has missing consideration.
            shorts = [portfolio.apply(row) for portfolio in portfolios.values()]
            row["short"] = any(shorts)
        views = {}
        for unit, portfolio in portfolios.items():
            for end in reversed(dates):
                history[unit].append(dict(on=end, **portfolio.snapshot(prices.get(end))))
            result = portfolio.summarize(current, balances)
            views[unit] = dict(**result, history=history[unit] if not result["mismatches"] else [])
    return dict(rev=book.rev, section=section, rows=rows[::-1], views=views, excluded=excluded)
