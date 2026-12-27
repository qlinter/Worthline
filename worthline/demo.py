"""Fictional, in-memory book with actual snapshots for exploring the application."""

from datetime import date, timedelta

from . import card_budget, specials
from .common import today
from .insights import last_year_end
from .ledger import add_event, category_options, manage_category, observe, position, valuation
from .markets import SYMBOLS, quote, reference_time
from .reports import freeze, plan_payment


def seed(vault, *, english=False):
    def sample(zh, en):
        return en if english else zh

    d = date.fromisoformat(today())
    ends = []
    pending = d.replace(day=1) - timedelta(days=1)
    cursor = pending.replace(day=1)
    for _ in range(9):
        end = cursor - timedelta(days=1)
        ends.insert(0, end.isoformat())
        cursor = end.replace(day=1)
    base = ends[0]
    pos = {}

    def put(key, name, cat, value, unit="CNY", **kw):
        prior = {"bank": 120000, "fund": 285000, "loan": 95000}.get(key)
        on = base if prior is None else last_year_end(d.isoformat())
        initial = value if prior is None else prior
        row = position(b, dict(name=name, category=cat, value=str(initial), unit=unit, on=on, **kw))
        if prior is not None:
            observe(b, row, base, value)
        pos[key] = row["id"]

    def prices(on, i):
        for s, px in zip(
            SYMBOLS,
            [
                [7.2, 7.16, 7.11, 7.18, 7.07, 7.10, 7.03, 7.06, 7.04, 7.06][i],
                "0.90",
                "5.08",
                "9.15",
                "7.72",
                [68000, 72000, 67500, 73000, 76000, 73500, 81000, 79500, 84500, 86200][i],
                2650 + i * 50,
                790,
                161,
                35,
                "0.28",
                "0.9995",
                "1.0001",
                1,
                "0.715",
            ],
            strict=True,
        ):
            q = quote(s, px, "模拟行情", reference_time(on), "demo", "仅用于演示")
            b.put("quote", {**q, "on": on}, key=on + s)

    def after(days):
        return (d + timedelta(days=days)).isoformat()

    with vault.change() as b:
        put(
            "bank",
            sample("日常账户", "Everyday account"),
            "活期",
            138260,
            institution=sample("日常银行", "Everyday Bank"),
            area=sample("中国内地", "Mainland China"),
            custody="银行",
        )
        put("cash", sample("随身现金", "Cash on hand"), "现金", 1850)
        put(
            "term",
            sample("一年期定存", "One-year deposit"),
            "定存",
            180000,
            due=after(18),
            institution=sample("储蓄银行", "Savings Bank"),
            area=sample("中国内地", "Mainland China"),
            custody="银行",
        )
        put(
            "usd",
            sample("美元储蓄", "USD savings"),
            "活期",
            8500,
            "USD",
            region="Offshore",
            institution=sample("储蓄银行", "Savings Bank"),
            area=sample("新加坡", "Singapore"),
            custody="银行",
        )
        put(
            "hk",
            sample("港股账户", "HK equities"),
            "证券基金",
            126000,
            "HKD",
            region="Offshore",
            institution=sample("示例证券", "Example Securities"),
            area=sample("中国香港", "Hong Kong"),
            custody="券商",
        )
        put("fund", sample("宽基组合", "Index portfolio"), "证券基金", 260000)
        put(
            "btc",
            sample("长期钱包", "Long-term wallet"),
            "crypto",
            "0.24",
            "BTC",
            share=20,
            network="Bitcoin",
            region="Others",
            wallet=sample("长期钱包", "Long-term wallet"),
            custody="自托管钱包",
        )
        put(
            "eth",
            sample("交易账户", "Trading account"),
            "crypto",
            2,
            "ETH",
            region="Others",
            network="Ethereum",
            institution=sample("示例交易所", "Example Exchange"),
            wallet=sample("交易账户", "Trading account"),
            custody="交易所",
        )
        put(
            "store",
            sample("咖啡店 · 权益", "Coffee shop equity"),
            "门店权益",
            160000,
            cost=150000,
            equity=15,
            recovered=6200,
            note=sample("本人持有份额，按季复核", "My share, reviewed quarterly"),
        )
        put("collect", "Card Vault", "球星卡", 32000)
        put("card", sample("日常信用卡", "Everyday card"), "信用卡", 8200, due=after(6))
        put("loan", sample("长期借款", "Long-term loan"), "借款", 90000, due=after(70))
        edu = manage_category(b, dict(name=sample("教育投资", "School fund"), base="证券基金"))
        put(
            "edu",
            sample("教育基金组合", "Education portfolio"),
            "证券基金",
            75000,
            book="edu",
            categoryKey=edu,
        )
        specials.manage(b, dict(id="education", categories=[edu]), category_options(b))
        b.put("settings", {"auto": False, "goal": "300000"}, key="app")
    for i, on in enumerate(ends):
        with vault.change() as b:
            prices(on, i)
            if i:
                observe(b, b.require("position", pos["bank"]), on, 138260 + i * 12000)
                add_event(
                    b, dict(on=on, type="收入", amount=12000, note=sample("收入结余", "Income saved"))
                )
            for scope in ("family", "main", "edu"):
                view = valuation(b, on, scope)
                items = {p["id"]: {"mode": "keep"} for p in view["lines"]}
                if scope == "family":
                    items[pos["fund"]] = {
                        "mode": "actual",
                        "value": [260000, 268400, 246000, 249100, 269500, 258400, 280000, 270100, 290500][
                            i
                        ],
                    }
                freeze(
                    b,
                    {
                        "on": on,
                        "scope": scope,
                        "items": items,
                        "kind": "month",
                        "note": sample("示例月末核对，演示数据", "Sample month-end review"),
                    },
                )
    with vault.change() as b:
        prices(pending.isoformat(), 9)
        prices(today(), 9)
        for key, balance in (("bank", 246260), ("fund", 300500), ("collect", 34700)):
            observe(b, b.require("position", pos[key]), pending.isoformat(), balance)
        add_event(
            b,
            dict(on=today(), type="转账", amount=10000, note=sample("组合定投", "Regular contribution")),
        )
        add_event(
            b,
            dict(
                on=today(),
                type="分红",
                amount=6200,
                note=sample("门店季度分红", "Quarterly store distribution"),
            ),
        )
        add_event(b, dict(on=today(), type="支出", amount=2700, note=sample("年度出行", "Annual trip")))
        add_event(
            b, dict(on=today(), type="收入", amount=15800, note=sample("本月结余", "Monthly savings"))
        )
        plan_payment(b, dict(name=sample("年度保费", "Annual premium"), due=after(25), amount="3800"))
        card_budget.save(b, dict(month=pending.isoformat()[:7], budget="1000", spent="1500"))
        card_budget.save(b, dict(month=d.isoformat()[:7], budget="1000", spent="800"))
