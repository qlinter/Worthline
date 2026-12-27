"""Language is per request. File structure, user text and accounting stay independent."""

import re
from io import BytesIO

import pytest
from local_api import client, sign_in
from openpyxl import load_workbook

from worthline import (
    current_sheet,
    exports,
    ledger,
    messages,
    migration,
    sheet_labels,
)
from worthline.common import Issue, today

EN = {"X-Worthline-Language": "en"}


def render(wb):
    stream = BytesIO()
    wb.save(stream)
    return stream.getvalue()


def test_http_language_is_request_local_and_import_stays_canonical(tmp_path):
    with client(tmp_path) as http:
        sign_in(http, "Synthetic", "test-password")
        zh = http.post("/api/refresh", json={})
        en = http.post("/api/refresh", json={}, headers=EN)
        assert zh.status_code == en.status_code == 422
        assert zh.json()["error"] == "当前为离线模式"
        assert "offline" in en.json()["error"].lower()
        before = http.get("/api/state").json()
        content = http.get("/api/template", headers=EN).content
        wb = load_workbook(BytesIO(content))
        assert wb.sheetnames == ["Holdings", "Instructions"]
        assert wb.active["A1"].value == "Account name"
        assert "Demand Deposit" in [cell.value for cell in wb["Instructions"]["Z"]]
        assert "Instructions" in wb.defined_names["WorthlineBooks"].attr_text
        wb.active.append(
            [
                "个人",
                "Demand Deposit",
                "CNY",
                "325.40",
                "Personal",
                "银行",
                "Offshore",
                "Restricted",
                "",
                "",
                "现金",
                today(),
                "",
                "Bank",
            ]
        )
        doc = http.post("/api/import?filename=test.xlsx", content=render(wb)).json()
        row = doc["rows"][0]
        assert (row["name"], row["category"], row["use"], row["custody"]) == (
            "个人",
            "活期",
            "受限",
            "银行",
        )
        assert (
            http.post(
                "/api/mutate/commit",
                json=dict(id=doc["id"], rev=before["rev"], on=today(), choices={row["source"]: {}}),
                headers=EN,
            ).status_code
            == 200
        )
        # The column language is read from the file even if the app is in another language.
        for headers, title, expected in (
            (EN, "Current Accounts", "Demand Deposit"),
            ({}, "当前账户", "活期"),
        ):
            current = load_workbook(BytesIO(http.get("/api/template", headers=headers).content))
            assert current.active.title == title and current.active["B2"].value == expected
            assert current.active["A2"].value == "个人" and current.active["F2"].value == "银行"
            current.active["D2"] = "230.012345678901234567"
            result = http.post(
                "/api/import?filename=current.xlsx",
                content=render(current),
                headers={} if headers else EN,
            )
            assert result.status_code == 200, result.text
            assert result.json()["rows"][0]["value"] == "230.012345678901234567"
        exported = http.post("/api/export", json={"scope": "main", "full": True}, headers=EN)
        sheet = load_workbook(BytesIO(exported.content))
        assert "Overview" in sheet.sheetnames
        assert sheet["Holdings"]["A2"].value == "个人" and sheet["Holdings"]["K2"].value == "现金"
        assert sheet["Holdings"]["H2"].value == "Restricted"
        csv = http.post(
            "/api/export", json={"scope": "main", "format": "csv"}, headers=EN
        ).content.decode("utf-8-sig")
        assert "Account name" in csv and "Account 1" in csv and "325" not in csv
        duplicate = http.post(
            "/api/import?filename=again.xlsx", content=exported.content, headers=EN
        ).json()
        assert "Skipped" in duplicate["rows"][0]["hint"] and not duplicate["rows"][0]["include"]
        assert http.get("/api/state", headers=EN).json()["current"]["net"] == "325.40"
        assert http.get("/api/state").json()["positions"][0]["category"] == "活期"


def test_english_custom_and_builtin_labels_remain_distinct(book):
    custom = ledger.manage_category(book, {"name": "Cash", "base": "其他资产"})
    wb = load_workbook(BytesIO(current_sheet.generate(book, english=True)))
    choices = [cell.value for cell in wb["Instructions"]["Z"]]
    assert "Cash" in choices and "Cash [default]" in choices
    for i, name in enumerate(("Cash", "Cash [default]")):
        wb.active.append(["现金" + str(i), name, "CNY", "42"])
    a, b = migration.preview(book, "choices.xlsx", render(wb))["rows"]
    assert a["categoryKey"] == custom and b["category"] == "现金"
    assert "categoryKey" not in b


def test_english_rules_precision_and_stale_review(book):
    wb = load_workbook(BytesIO(current_sheet.generate(book, english=True)))
    wb.active.append(
        [
            "存款",
            "Term Deposit",
            "CNY",
            "0.003",
            "Personal",
            "",
            "",
            "",
            "",
            "2099-12-01",
            "",
            "",
            "",
            "",
            "Available at maturity",
            "",
            "Yes",
        ]
    )
    doc = migration.preview(book, "eng.xlsx", render(wb))
    row = doc["rows"][0]
    assert row["renew"] and row["calcRule"] == "定存"
    migration.commit(book, doc, dict(on=today(), choices={row["source"]: {}}))
    current = load_workbook(BytesIO(current_sheet.generate(book, english=True)))
    current.active["D2"] = "56"
    ledger.observe(book, book.all("position")[0], today(), "101")
    with pytest.raises(Issue, match="原始|参考余额"):
        migration.preview(book, "old.xlsx", render(current))


def test_display_text_cannot_rewrite_the_retained_preview_or_user_strings():
    assert messages.english("已存在同名账户 账户，请改名或在原账户核对").startswith(
        "An account named 账户 "
    )
    assert "Balance on row 3" in messages.english("第 3 行余额请填写有效数字")
    hint = "已有同名同单位账户，默认跳过。勾选后追加核对记录"
    original = {"rows": [dict(name="账户", hint=hint)]}
    copy = messages.preview(type("Req", (), dict(headers={"x-worthline-language": "en"})), original)
    assert copy["rows"][0]["name"] == "账户" and "Skipped" in copy["rows"][0]["hint"]
    assert original["rows"][0]["hint"] == hint
    assert messages.english("unmatched error") == "unmatched error"
    for zh, en in messages.MESSAGES.items():
        assert zh.count("{}") == en.count("{}")
        assert not re.search("[一-龥]", en), zh


def test_worksheet_covers_all_headers_and_respects_masking():
    assert len(set(sheet_labels.HEADERS.values())) == len(sheet_labels.HEADERS)
    assert set(current_sheet.COLUMNS + exports.COLS) <= sheet_labels.HEADERS.keys()
    assert len(sheet_labels.COLUMN_KEYS) == len(sheet_labels.HEADERS)
    tables = {
        "球星卡月度记录": [
            ["月份", "月度预算（元）", "实际消费（元）", "超支（元）", "节余（元）", "备注", "最后更新"],
            ["2024-01", "10", "已隐藏", None, None, "已隐藏", ""],
        ],
        "累计统计": [["截至月份", "2024-01"]],
    }
    english = sheet_labels.budget(tables)
    assert english["Sports Cards"][1][2] == "Hidden"
    assert english["Sports Cards"][1][5] == "已隐藏"
