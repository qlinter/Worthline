import pytest

from worthline import exports, ledger, migration
from worthline.store import Vault


@pytest.fixture
def vault():
    v = Vault.create(None)
    yield v
    v.close()


@pytest.fixture
def book(vault):
    return vault.ledger


@pytest.fixture(scope="session")
def legacy_sheets():
    """Synthetic rows for the two discontinued downloads, never part of the app."""
    simple = [exports.COLS]
    for category in ("现金", "活期", "定存", "理财", "证券基金", *ledger.DEBT, "应收"):
        simple.append([category, category, "CNY", "", "个人"])
    for unit in ledger.UNITS[1:]:
        category = "数字资产" if unit in ledger.COINS else "活期"
        simple.append([unit, category, unit, "", "个人"])
    for shop in ("A", "B", "C"):
        simple.append(["门店 " + shop, "门店权益", "CNY", "", "个人"])
    simple.extend(
        [
            ["球星卡专款", "活期", "CNY", "", "个人", "", "境内", "球星卡专款"],
            ["Card Vault", "球星卡", "CNY", "", "个人"],
            ["教育基金 · 基金", "证券基金", "CNY", "", "教育基金"],
            ["教育基金 · BTC", "数字资产", "BTC", "", "教育基金"],
        ]
    )

    full = [exports.COLS + ("原表位置", "录入提示")]
    omitted = {"G47", "G48", "G49", "G104", "G105", "L133", "L134"}
    for sheet, cell, kind, unit, mode, *_ in migration.index():
        if kind != "录入" or cell in omitted:
            continue
        fields = migration.default_fields(sheet, cell, unit, mode)
        name = "Card Vault" if cell == "G128" else fields["category"] + " " + cell
        if sheet == migration.EDU:
            name = "教育基金 · " + migration.EDU_ITEMS[cell]
        full.append(
            [
                name,
                fields["category"],
                fields["unit"],
                "",
                ledger.SCOPES[fields["book"]],
                "",
                fields["region"],
                fields["use"],
                "",
                "",
                "",
                "",
                "",
                sheet + "!" + cell,
            ]
        )
    return tuple(
        exports.workbook({"持仓": rows, "填写说明": [["项目", "说明"]]}, template="持仓")
        for rows in (simple, full)
    )
