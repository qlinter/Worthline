from calendar import monthrange
from decimal import Decimal as D

from worthline import ai_analysis, ledger, pricing, reports, timeline


def asset(book, name, value, unit="CNY", category="活期", on="2023-12-01", **extra):
    return ledger.position(
        book, dict(name=name, value=value, on=on, category=category, unit=unit, **extra)
    )


def report(book, on, scope="main", **changes):
    view = ledger.valuation(book, on, scope)
    return book.put(
        "snapshot",
        {
            **view,
            "period": reports.month_key(scope, on),
            "kind": "month",
            "rev": book.rev,
            "created": "",
            "note": "",
            "version": 1,
            "reason": "",
            "previous": "",
            **changes,
        },
    )


def test_gaps_and_changed_members_never_create_rolling_history(book):
    asset(book, "Bank", 200, institution="Some bank")
    report(book, "2023-12-31", "family", members=["main"])
    report(book, "2024-01-31", "family", members=["main"])
    report(book, "2024-03-31", "family", members=["main"])
    report(book, "2024-04-30", "family", members=["main", "edu"])
    report(book, "2024-05-31", "family", members=["edu", "main"])
    data = timeline.history(book, "family")
    assert data["consecutive"] == 2 and not data["rolling"]
    assert data["points"][2]["gap"] and data["points"][3]["changed"] and not data["points"][4]["changed"]
    assert data["points"][-1]["institution"] == "100.00"
    assert "stores" not in data["points"][-1]["shares"]["special"]
    assert not timeline.history(book, "main")["points"]


def test_changed_consolidation_breaks_comparisons_without_hiding_statements(book):
    asset(book, "Cash", 200)
    report(book, "2024-01-31", "family", members=["main"])
    report(book, "2024-02-29", "family", members=["main", "saved-only"])
    headers = reports.catalog(book)
    assert tuple(headers[0]["members"]) == ("main", "saved-only")
    result = ai_analysis.summarize(book, "family", "ratio", extended=True)
    assert len(result["已确认月报"]) == 2
    last = result["已确认月报"][-1]
    assert last["与上份合并范围一致"] is False and last["与当前合并范围一致"] is False
    assert "较上份净资产变化" not in last and "当前较最近月报变化" not in result
    assert "saved-only" not in str(result)


def test_renamed_crypto_uses_its_frozen_category_name_and_distinct_portfolio_caption(book):
    asset(book, "Exchange", 500, category="crypto")
    ledger.manage_category(book, dict(key="crypto", name="Wallets"))
    report(book, "2024-02-29")
    ledger.manage_category(book, dict(key="crypto", name="Long-term"))
    report(book, "2024-03-31")
    first, last = timeline.history(book, "main")["points"]
    assert first["labels"]["category"]["crypto"] == "Wallets"
    assert last["labels"]["category"]["crypto"] == "Long-term"
    assert last["labels"]["special"]["crypto"] == "Crypto"
    assert last["shares"]["special"]["crypto"] == "100.00"


def test_rolling_annual_peak_and_current_version_only(book):
    pos = asset(book, "Bank", 200)
    report(book, "2023-12-31")
    report(book, "2024-01-31", net="8888.00")
    for m in range(1, 13):
        end = f"2024-{m:02}-{monthrange(2024, m)[1]}"
        ledger.observe(book, pos, end, 200 - m)
        report(book, end, version=2 if m == 1 else 1)
    data = timeline.history(book, "main")
    assert len(data["points"]) == 13
    assert data["points"][1]["version"] == 2 and data["points"][1]["available30"] == "199.00"
    assert data["years"][0]["fullChange"]["net"] == "-12.00"
    assert data["rolling"]["3"]["changes"]["net"] == "-2.00"
    assert data["rolling"]["12"]["averageCash"] == "193.50"
    assert data["points"][-1]["peak"] == "2023-12-31" and data["points"][-1]["drawdown"] == "-6.00"


def test_attribution_excludes_start_day_and_does_not_post_the_separate_journal(book):
    one, two = "2023-12-31", "2024-01-31"
    bank = asset(book, "Bank", 200)
    asset(book, "Exchange", 2, "BTC", "crypto")
    for on, usd, btc in ((one, 5, 10), (two, 6, 12)):
        for key, value in (("USD", usd), ("BTC", btc)):
            pricing.set_override(book, dict(on=on, symbol=key, price=value, reason="demo"))
    a = report(book, one)
    ledger.observe(book, bank, two, 260)
    asset(book, "Added", 100, on=two)
    b = report(book, two)
    for on, value in ((one, 1000), (two, 20)):
        book.put("change", dict(book="main", type="薪资", direction="增加", amount=str(value), on=on))
    out = timeline.attribution(book, "main", a["id"], b["id"])
    assert out["total"] == "204.00"
    assert sum(D(n) for n in out["parts"].values()) + D(out["rounding"]) == 204
    assert out["currencies"][0]["name"] == "USD" and out["currencies"][0]["amount"] == "24.00"
    assert out["categories"][0]["amount"] == "160.00"
    assert out["movements"][0]["movement"] == "added"
    assert out["parts"]["unexplained"] == "60.00"
    assert out["journal"]["net"] == "20.00" and out["journal"]["remaining"] == "40.00"
