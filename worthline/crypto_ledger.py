"""Investment journal. Never post from a trade into an account or a statement."""

from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal as D
from decimal import localcontext

from . import books, ledger, markets, pricing, specials
from . import currencies as registry
from .accounts import is_coin
from .common import ZERO, check, day, dec, money, num, previous_month_end, string, today
from .performance import xirr

FIAT = ("CNY", *markets.FIAT)
COINS = markets.COINS
USD_ESTIMATE = {"USDT", "USDC"}
STABLE = USD_ESTIMATE | {"XSGD", "XUSD"}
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

    def __init__(self, book, section, owner, *, exclude=None):
        self.times = defaultdict(set)
        self.legacy_days = set()
        for row in specials.portfolio_trades(book, section, {owner}):
            if row["id"] == exclude:
                continue
            clock = row.get("clock")
            if clock and "order" in row:
                self.legacy_days.add(row["on"])
            self.add(identity(row), clock)
            if row.get("origin"):
                self.add(row["origin"], clock)

    def add(self, key, clock):
        self.times[key].add(clock or "")

    def matches(self, key, clock):
        times = self.times.get(key)
        return bool(times) and (not clock or "" in times or clock in times)


def currencies(book, section):
    settings = specials.require(book, section, "crypto")
    return registry.symbols(book, "coin") | {x["symbol"] for x in settings["tokens"]}


def fiats(book):
    return registry.symbols(book, "fx")


def is_fiat(row, symbol):
    return symbol in FIAT or symbol == row.get("fiat")


def normalize(data, owner, coins=COINS, fiat=FIAT):
    kind = data.get("kind", "trade")
    check(kind in ("trade", "opening", "transfer", "deposit", "withdraw", "reward"), "请选择交易类型")
    on = day(data["on"])
    buy = data["buy"]
    bought = num(data["bought"], positive=True, label="数量")
    sell, sold = "", ZERO
    if kind == "trade":
        sell = data["sell"]
        sold = num(data["sold"], positive=True, label="卖出数量")
        for symbol in (sell, buy):
            check(symbol in fiat or symbol in coins, f"未识别 {symbol}，可在「编辑专项」添加代币")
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
            and (fee_unit in coins or fee_unit in (sell, buy) and fee_unit in fiat),
            "请选择有效的手续费币种",
        )
        if fee_unit == buy and kind not in ("transfer", "withdraw"):
            check(fee < bought, "手续费须小于买入数量")
    row = dict(
        kind=kind,
        on=on,
        book=owner,
        sell=sell,
        sold=dec(sold),
        buy=buy,
        bought=dec(bought),
        path=string(data.get("path", ""), "路径", 120, True),
        note=string(data.get("note", ""), "备注", 600, True),
        fee=dec(fee),
        feeUnit=fee_unit,
    )
    for leg in (sell, buy):
        if leg in fiat and leg not in FIAT:
            row["fiat"] = leg
    # A USD leg already supplies the gross consideration, before any fee.
    usd = "" if kind in ("transfer", "reward") or "USD" in (sell, buy) else data.get("usd", "")
    row["usd"] = "" if usd == "" else dec(num(usd, positive=kind != "opening", label="美元总额"))
    return row


class DailyPrices:
    """Index local quotes once. Never back-project a spot price onto an earlier trade."""

    def __init__(self, book, *, quotes=None):
        self.book = book
        self.quotes = book.all("quote") if quotes is None else quotes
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


def amounts(row, prices, fixed=None, *, estimate=True):
    """USD consideration only. Keep the execution basis from older journals."""
    kind = row["kind"]
    if kind in ("transfer", "reward"):
        source = "自有钱包转账" if kind == "transfer" else "奖励按零成本入账"
        return {"USD": dict(amount="0", source=source)}
    if fixed and "USD" in fixed:
        value = fixed["USD"]
        if value.get("derivedFrom") == "CNY":
            value = dict(amount=value["amount"], source="成交日汇率 · " + row["on"])
        return {"USD": value}
    if row.get("usd"):
        return {"USD": dict(amount=row["usd"], source="手填成本" if kind == "opening" else "手填总额")}

    legs = []
    if kind == "trade":
        legs.append((row["sell"], D(row["sold"])))
    if kind != "opening":
        legs.append((row["buy"], D(row["bought"])))
    fiat = next(((s, n) for s, n in legs if is_fiat(row, s)), None)
    if fiat and fiat[0] == "USD":
        return {"USD": dict(amount=dec(fiat[1]), source="法币实数")}

    # A legacy book may have only a locked local amount. Never substitute today's FX.
    local = (fixed or {}).get("CNY", {}).get("amount") or row.get("cny")
    if not local and fiat:
        symbol, size = fiat
        if symbol == "CNY":
            local = size
        elif symbol in prices:
            local = size * D(prices[symbol]["price"])
    if local is not None and local != "" and "USD" in prices:
        amount = D(local) / D(prices["USD"]["price"])
        return {"USD": dict(amount=dec(amount), source="成交日汇率 · " + row["on"])}
    if not fiat:
        # Keep any available trade-day rate ahead of an approximation.
        for symbol, size in sorted(legs, key=lambda leg: leg[0] not in STABLE):
            if symbol in prices:
                q = prices[symbol]
                return {"USD": dict(amount=dec(size * D(q["price"])), source=reference(q))}
    if estimate:
        # Gross settlement only. For USDT/USDC swaps use the sold leg once.
        for symbol, size in legs:
            if symbol in USD_ESTIMATE:
                return {"USD": dict(amount=dec(size), source=f"1 {symbol} ≈ 1 USD", estimated=True)}
    return {}


def record(book, row, prices, previous=None, refresh=False):
    fields = ("on", "kind", "sell", "sold", "buy", "bought")
    preserved = None
    if previous:
        if all(row[k] == previous[k] for k in fields) and row["usd"] == previous.get("usd", ""):
            if not refresh:
                preserved = previous["fixed"]
            # Do not discard a legacy manual cost while its exchange rate is missing.
            if previous.get("cny") and not row["usd"]:
                row["cny"] = previous["cny"]
        if row["on"] == previous["on"]:
            if previous.get("clock"):
                row["clock"] = previous["clock"]
            if (
                "order" in previous
                and row["book"] == previous["book"]
                and row["section"] == specials.section_id(previous)
            ):
                row["order"] = previous["order"]
        for key in ("id", "origin"):
            if key in previous:
                row[key] = previous[key]
    # Estimates are computed for the whole journal, including old imports. Do not
    # lock them as executions or prevent later trade-day quotes from taking over.
    fixed = amounts(row, prices.get(row["on"]), preserved, estimate=False)
    if not fixed and preserved and "CNY" in preserved:
        fixed = {"CNY": preserved["CNY"]}
    return book.put(KIND, {**row, "fixed": fixed})


def save(book, data):
    owner = data["book"]
    check(owner in books.names(book, owners=True), "请选择所属账本")
    old = book.require(KIND, data["id"]) if data.get("id") else None
    origin = data.get("section", specials.CRYPTO)
    if old:
        check(specials.section_id(old) == origin, "交易所属专项已更改，请刷新后重试", 409)
    key = data.get("targetSection", origin)
    coins, fiat = currencies(book, key), fiats(book)
    if old:
        # Retired units still belong to this trade. Never extend this exception
        # to another portfolio's private tokens or to new trades.
        units = registry.catalog(book)
        for symbol in (old["buy"], old["sell"], old.get("feeUnit")):
            if symbol in units and not units[symbol]["enabled"]:
                (coins if units[symbol]["kind"] == "coin" else fiat).add(symbol)
    row = normalize(data, owner, coins, fiat)
    row["section"] = key
    clock = old.get("clock") if old and old["on"] == row["on"] else None
    check(
        data.get("allowDuplicate") is True
        or old
        and key == origin
        and owner == old["book"]
        and identity(row) == identity(old)
        or not ExecutionIndex(book, key, owner, exclude=data.get("id")).matches(identity(row), clock),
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


def unit_price(symbol, prices):
    return D(prices[symbol]["price"]) if symbol in prices else None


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

    def __init__(self):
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
        entry = row["values"].get("USD")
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
        if is_fiat(row, sell):
            outlay = amount * paid / sold if amount is not None else None
            self.deposits = total((self.deposits, outlay))
            self.holdings[owner, buy].add(received, outlay)
            return fee_short
        if is_fiat(row, buy):
            proceeds = amount * received / bought if amount is not None else None
            self.withdrawals = total((self.withdrawals, proceeds))
        else:
            proceeds = amount
            self.holdings[owner, buy].add(received, amount)
        return self.holdings[owner, sell].dispose(paid, proceeds) or fee_short

    def value(self, prices):
        return total(h.value(unit_price(symbol, prices)) for (_, symbol), h in self.holdings.items())

    def funding(self):
        if any(x is None for x in (self.deposits, self.withdrawals, self.opening)):
            return None
        return self.opening + self.deposits - self.withdrawals

    def snapshot(self, prices, *, progress=None):
        value = self.value(prices)
        net = (
            None
            if self.deposits is None or self.withdrawals is None
            else self.deposits - self.withdrawals
        )
        # Keep period cash flow separate. Include opening cost before rounding the
        # amount shown on the summary and on each point of the trend.
        invested = total((self.opening, net))
        short = any(h.short for h in self.holdings.values())
        gain = None
        if not short and not self.pending and value is not None and invested is not None:
            gain = value - invested
        if progress is not None:
            basis = total(h.cost for h in self.holdings.values())
            progress.append(
                dict(
                    deposits=display(total((self.deposits, self.opening))),
                    withdrawals=display(self.withdrawals),
                    realized=display(total(h.realized for h in self.holdings.values())),
                    unrealized=display(value - basis)
                    if value is not None and basis is not None
                    else None,
                )
            )
        return dict(
            net=display(net),
            invested=display(invested),
            value=display(value),
            gain=display(gain),
            opening=display(self.opening),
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
            price = unit_price(symbol, prices)
            value = h.value(price)
            if h.size > 0:
                if symbol not in prices:
                    missing.add(symbol)
                elif prices[symbol]["stale"]:
                    stale.add(symbol)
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
                    value=value,
                    cost=display(h.cost),
                    realized=display(h.realized) if not difference else None,
                    unrealized=display(unrealized) if not difference else None,
                    source=reference(prices[symbol]) if symbol in prices else "",
                )
            )
        result = self.snapshot(prices)
        if mismatches:
            result["gain"] = None
        weights = []
        full_value = sum(distribution.values(), ZERO)
        # The same token can belong to several books. Each row gets its own
        # weight, while distribution groups the books by token.
        can_weigh = full_value > 0 and result["value"] is not None
        for row in rows:
            value = row["value"]
            row["percent"] = money(value * 100 / full_value) if can_weigh else None
            row["value"] = display(value)
        if can_weigh:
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


def performance(portfolio, result, flows, prices, fees, stable, on, estimated):
    """Aggregate pools after valuation. Never transfer a book's cost basis to a second book."""
    groups = defaultdict(list)
    for (_, symbol), h in portfolio.holdings.items():
        groups[symbol].append(h)
    mismatched = {r["unit"] for r in result["holdings"] if D(r["difference"] or 0)}
    contributions = []
    stable_value = ZERO
    for symbol, pools in groups.items():
        price = unit_price(symbol, prices)
        size = sum((h.size for h in pools), ZERO)
        value = total(h.value(price) for h in pools)
        if symbol in stable and value is not None:
            stable_value += value
        cost = total(h.cost for h in pools)
        basis = (cost / size) if size > 0 and cost is not None else None
        realized = total(h.realized for h in pools)
        unrealized = None if value is None or cost is None else value - cost
        if symbol in mismatched or any(h.short for h in pools):
            realized = unrealized = None
        contributions.append(
            dict(
                unit=symbol,
                average=price_text(basis),
                price=price_text(price),
                spread=display((price / basis - 1) * 100) if basis and price is not None else None,
                realized=display(realized),
                unrealized=display(unrealized),
                contribution=display(total((realized, unrealized))),
            )
        )
    contributions.sort(
        key=lambda r: (r["contribution"] is None, -abs(D(r["contribution"] or 0)), r["unit"])
    )
    value = portfolio.value(prices)
    issue = ""
    rate = None
    if result["mismatches"] or any(h.short for h in portfolio.holdings.values()):
        issue = "balance"
    elif result["pending"]:
        issue = "basis"
    elif value is None or result["stale"]:
        issue = "quotes"
    elif estimated:
        issue = "estimated"
    else:
        flows[on] += value
        if len([v for v in flows.values() if v]) < 2:
            issue = "dates"
        else:
            rate = xirr(flows)
            if rate is None:
                issue = "root"
    return dict(
        xirr=rate,
        issue=issue,
        stable=display(stable_value * 100 / value) if value and not result["mismatches"] else None,
        fees={k: dec(v) for k, v in sorted(fees.items())},
        contributions=contributions,
    )


def month_ends(start, on):
    end = previous_month_end(on)
    while end >= start:
        yield end
        end = previous_month_end(end)


def chronological(rows, *, by_time=False):
    """Keep saved legacy positions and date-only entries stable across edits."""
    ordered = sorted(rows, key=lambda r: (r["on"], r["kind"] != "opening", r.get("order", float("inf"))))
    # A later file may supply an earlier fill. Sort only timestamped slots within
    # each book and day, without moving manual entries or overriding legacy choices.
    slots = defaultdict(list)
    for i, row in enumerate(ordered):
        if row.get("clock") and row["kind"] != "opening" and (by_time or "order" not in row):
            slots[row["book"], row["on"]].append(i)
    for indices in slots.values():
        if len(indices) > 1:
            fills = sorted((ordered[i] for i in indices), key=lambda r: r["clock"])
            for i, fill in zip(indices, fills, strict=True):
                ordered[i] = fill
    return ordered


def _analyze(settings, entries, accounts, on, prices, spot, *, compact, stable=()):
    """Use the same cost pools and reconciliations in the wall and the journal."""
    rows = chronological(entries)
    balances = defaultdict(D)
    excluded = 0
    mode = settings["reconcile"]
    selected = set(settings["accounts"])
    for p, size in accounts if mode != "none" else ():
        if mode == "selected" and p["id"] not in selected:
            continue
        if is_coin(p):
            balances[p["book"], p["unit"]] += size
        elif p["category"] == "crypto":
            excluded += 1

    current = spot.copy()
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
    portfolio = Portfolio()
    history, progress = [], []
    flows, fees = defaultdict(D), defaultdict(D)
    estimated = short = 0
    dates = list(month_ends(rows[0]["on"], on)) if rows and not compact else []
    with localcontext() as context:
        context.prec = 144
        for row in rows:
            while dates and dates[-1] < row["on"]:
                end = dates.pop()
                history.append(dict(on=end, **portfolio.snapshot(prices.get(end), progress=progress)))
            fixed = row["fixed"]
            quotes = {} if "USD" in fixed else prices.get(row["on"])
            row["values"] = amounts(row, quotes, fixed)
            entry = row["values"].get("USD")
            estimated += bool(entry and entry.get("estimated"))
            before = portfolio.funding() if not compact else None
            row["short"] = portfolio.apply(row)
            short += row["short"]
            if not compact:
                after = portfolio.funding()
                if before is not None and after is not None and before != after:
                    flows[row["on"]] += before - after
                if D(row["fee"]):
                    fees[row["feeUnit"]] += D(row["fee"])
                row["section"] = settings["id"]
                if entry and "USD" not in fixed and not entry.get("estimated"):
                    entry["source"] = "后补参考 · " + entry["source"]
                for field in ("fixed", "origin", "order", "cny"):
                    row.pop(field, None)
        for end in reversed(dates):
            history.append(dict(on=end, **portfolio.snapshot(prices.get(end), progress=progress)))
        result = portfolio.summarize(current, balances)
        if not compact:
            portfolio.snapshot(current, progress=progress)
            result["performance"] = performance(
                portfolio, result, flows, current, fees, stable, on, estimated
            )
            if result["mismatches"]:
                # Historical points aren't comparable until quantities agree.
                progress = [dict(progress[-1], realized=None, unrealized=None)]
            result["performance"]["progress"] = progress
    if compact:
        holdings = result["holdings"]
        return dict(
            count=len(rows),
            estimated=estimated,
            short=short,
            view={
                key: result[key]
                for key in (
                    "value",
                    "invested",
                    "opening",
                    "gain",
                    "missing",
                    "stale",
                    "mismatches",
                    "pending",
                )
            },
            holdingCount=len(holdings),
            first={k: holdings[0][k] for k in ("book", "unit")} if holdings and not rows else None,
        )
    result["history"] = history if not result["mismatches"] else []
    return dict(
        section=settings["id"],
        rows=rows[::-1],
        views={"USD": result},
        excluded=excluded,
        estimated=estimated,
    )


def overview(book, scope, section=specials.CRYPTO):
    settings = specials.require(book, section, "crypto")
    owners = books.scope_owners(book, scope)
    on = today()
    entries = specials.portfolio_trades(book, section, owners)
    accounts = (
        ((p, size) for p, _, size in ledger.editable_balances(book, on) if p["book"] in owners)
        if settings["reconcile"] != "none"
        else ()
    )
    prices = DailyPrices(book)
    spot = pricing.latest(book, on, quotes=prices.quotes)
    stable = {k for k, v in registry.catalog(book).items() if v.get("stable")}
    result = _analyze(settings, entries, accounts, on, prices, spot, compact=False, stable=stable)
    return dict(rev=book.rev, **result)


def populate_sections(book, sections, scope, lines, on, quotes, spot):
    """Read each trade once even with several portfolios. Editors only need counts."""
    portfolios = {s["id"]: s for s in sections if s["kind"] == "crypto"}
    if not portfolios:
        return
    owners = set(books.scope_owners(book, scope)) if scope is not None else set()
    groups = defaultdict(list)
    for section in portfolios.values():
        section.update(trades=0, tradeBooks={})
    for row in book.all(KIND):
        key = specials.section_id(row)
        if key not in portfolios:
            continue
        section = portfolios[key]
        section["trades"] += 1
        counts = section["tradeBooks"]
        owner = row["book"]
        counts[owner] = counts.get(owner, 0) + 1
        if owner in owners:
            groups[key].append(row)
    if scope is None:
        return
    prices = DailyPrices(book, quotes=quotes)
    accounts = [(p, D(p["base"])) for p in lines if p["book"] in owners]
    for key, section in portfolios.items():
        section["summary"] = _analyze(section, groups[key], accounts, on, prices, spot, compact=True)
