"""Synthetic journals. Preserve the original currency, valuation and timing of every leg."""

from datetime import date, timedelta
from decimal import Decimal as D

import pytest

from worthline import crypto_ledger as crypto
from worthline import pricing, targets
from worthline.common import today
from worthline.performance import xirr


@pytest.mark.parametrize(
    ("flows", "expected"),
    [
        ({"2021-01-01": -100, "2022-01-01": 110}, "10.00"),
        ({"2021-01-01": -100, "2022-01-01": 50}, "-50.00"),
        ({"2020-01-01": -100, "2021-01-01": 100}, "0.00"),
        ({"2021-01-01": -100, "2022-01-01": -10, "2023-01-01": 132}, "10.00"),
        ({"2021-01-01": -100, "2022-01-01": 230, "2023-01-01": -132}, None),
        ({"2021-01-01": -100, "2022-01-01": 600, "2023-01-01": -1100, "2024-01-01": 600}, None),
        ({"2021-01-01": -100, "2021-02-15": -50}, None),
        ({"2021-01-01": 100}, None),
        ({"2021-01-01": -100, "2021-01-02": 100000000}, None),
    ],
)
def test_money_weighted_return(flows, expected):
    assert xirr({d: D(n) for d, n in flows.items()}) == expected


def test_journal_applies_fiat_fees_once_and_ignores_internal_token_swaps(book):
    start = (date.fromisoformat(today()) - timedelta(days=365)).isoformat()
    middle = (date.fromisoformat(today()) - timedelta(days=200)).isoformat()

    def trade(on, sell, sold, buy, bought, **extra):
        crypto.save(book, dict(book="main", on=on, sell=sell, sold=sold, buy=buy, bought=bought, **extra))

    trade(start, "USD", 99, "USDC", 100, feeUnit="USD", fee="1")
    trade(middle, "USDC", 50, "BTC", ".011", usd="50", feeUnit="BTC", fee=".001")
    for k, v in [("BTC", "6000"), ("USDC", "1")]:
        pricing.set_override(book, dict(on=today(), symbol=k, price=v, reason="模拟"))
    perf = crypto.overview(book, "main")["views"]["USD"]["performance"]
    assert perf["xirr"] == "10.00" and not perf["issue"]
    assert perf["stable"] == "45.45" and perf["fees"] == {"BTC": "0.001", "USD": "1"}
    assert perf["contributions"][0]["unit"] == "BTC"
    assert perf["contributions"][0]["spread"] == "20.00"
    assert perf["contributions"][0]["contribution"] == "10.00"
    assert perf["progress"][-1] == dict(
        deposits="100.00", withdrawals="0.00", realized="0.00", unrealized="10.00"
    )
    assert perf["progress"][0]["unrealized"] is None
    assert not book.all("position") and not book.all("snapshot")


def test_no_return_on_unknown_opening_basis_or_approximate_funding(book):
    start = (date.fromisoformat(today()) - timedelta(days=365)).isoformat()
    for k in ("ETH", "USDT"):
        pricing.set_override(book, dict(on=today(), symbol=k, price=2, reason="模拟"))
    crypto.save(book, dict(book="main", kind="deposit", on=start, buy="USDT", bought=100))

    def result():
        v = crypto.overview(book, "main")["views"]["USD"]["performance"]
        assert v["xirr"] is None
        return v["issue"]

    assert result() == "estimated"
    crypto.save(book, dict(book="main", kind="opening", on=start, buy="ETH", bought=1))
    assert result() == "basis"


def test_trailing_year_recoveries_exclude_undated_totals_and_the_prior_anniversary():
    entries = [
        dict(on=on, field=f, amount=str(n), updated=on)
        for on, f, n in [
            ("2023-02-28", "recovered", 8),
            ("2023-03-01", "recovered", 1),
            ("2024-02-29", "recovered", 3),
            ("2024-02-29", "cost", 5),
        ]
    ]
    row = targets.store(dict(value="100", cost="80", recovered="20"), entries, "2024-02-29")
    assert (row["initial"], row["additional"], row["cost"]) == ("80", "5", "85")
    assert (row["collected"], row["remaining"], row["recent"]) == ("32", "53", "4")
    assert row["returnAmount"] == "47"
