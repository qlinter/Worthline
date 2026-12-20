"""Local, formula-safe spreadsheet exports."""

import csv
import re
from io import BytesIO, StringIO

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

from .ledger import CATEGORIES, SCOPES, UNITS, USES
from .migration import COLS


def clean(x):
    if x is None:
        return ""
    s = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", str(x))
    if s.lstrip().startswith(("=", "+", "-", "@", "＝", "＋", "－", "＠")) and not re.fullmatch(
        r"-?\d+(\.\d+)?", s
    ):
        s = "'" + s
    return s


def csv_bytes(rows):
    out = StringIO(newline="")
    w = csv.writer(out)
    for row in rows:
        w.writerow([clean(v) for v in row])
    return out.getvalue().encode("utf-8-sig")


def workbook(tables, *, template=False):
    wb = Workbook()
    wb.remove(wb.active)
    for name, rows in tables.items():
        ws = wb.create_sheet(name)
        for i, row in enumerate(rows, 1):
            ws.append([clean(v) for v in row])
            ws.row_dimensions[i].height = 26 if i == 1 else 21
            for cell in ws[i]:
                cell.number_format = "@"
                cell.font = Font(
                    name="Microsoft YaHei", size=10, bold=i == 1, color="FFFFFF" if i == 1 else "1D4141"
                )
                if i == 1 or i % 2 == 0:
                    cell.fill = PatternFill("solid", fgColor="135A50" if i == 1 else "EDF6F2")
                cell.alignment = Alignment(vertical="center")
        for j in range(1, ws.max_column + 1):
            ws.column_dimensions[get_column_letter(j)].width = 26 if j == 1 else 21
        ws.freeze_panes = "B2"
        ws.auto_filter.ref = ws.dimensions
    if template:
        ws = wb["持仓"]
        wb["填写说明"].column_dimensions["B"].width = 104
        ws.column_dimensions["A"].width = 34
        ws.column_dimensions["D"].width = 26
        ws.column_dimensions["O"].width = 56
        ws.sheet_view.showGridLines = True
        for r in range(2, ws.max_row + 1):
            ws[f"D{r}"].fill = PatternFill("solid", fgColor="FFF4D8")
        for c, choices in (
            ("B", CATEGORIES),
            ("C", UNITS),
            ("E", ("个人主账", "教育金")),
            ("G", ("境内", "境外", "其他")),
            ("H", tuple(s for s in USES if s != "在途")),
        ):
            v = DataValidation(type="list", formula1='"' + ",".join(choices) + '"', allow_blank=True)
            v.showErrorMessage = True
            v.error = "请从列表选择"
            ws.add_data_validation(v)
            v.add(c + "2:" + c + "2001")
        for c in ("A", "D", "J", "L"):
            for i in range(2, 102):
                ws[f"{c}{i}"].number_format = "@"
    data = BytesIO()
    wb.save(data)
    return data.getvalue()


def blank():
    rows = [COLS]

    def add(name, category, unit="CNY", scope="个人主账", use="自由"):
        rows.append([name, category, unit, "", scope, "", "境内", use])

    for category in ("现金", "活期", "定存", "理财", "证券基金"):
        add(category, category)
    for s in UNITS[1:6]:
        add(s + " 账户", "活期", s)
    for s in UNITS[6:]:
        add(s + " 持仓", "数字资产", s)
    for name in ("门店 A", "门店 B", "门店 C"):
        add(name, "门店权益")
    add("球星卡专款", "活期", use="球星卡专款")
    add("球星卡收藏", "球星卡")
    for cat in ("信用卡", "借款", "应收", "应付"):
        add(cat, cat)
    add("教育金 · 基金", "证券基金", scope="教育金")
    add("教育金 · BTC", "数字资产", "BTC", scope="教育金")
    return workbook(
        {
            "持仓": rows,
            "填写说明": [
                ["项目", "填写要求"],
                ["余额或数量", "空白不导入，负债填正数"],
                ["教育金比例", "主账中划拨的比例，填 0 到 100"],
                ["主账已有的专项", "请勿重复填入独立教育金"],
                ["日期", "YYYY-MM-DD，留空则采用导入页面的核对日"],
                ["数字资产", "有数量用代币单位，仅有总估值用法币"],
                ["机构与备注", "请勿填写密码、私钥或完整账户号码"],
            ],
        },
        template=True,
    )


def tables(view, events, masked):
    rows = [COLS + ("折合人民币", "原核对日", "取价依据", "来源", "版本", "计入方式", "实数依据")]
    names = {}

    def private(v):
        return "••••" if masked else v

    for i, p in enumerate(view["lines"], 1):
        name = "账户 " + str(i) if masked else p["name"]
        names[p["id"]] = name
        rows.append(
            [
                name,
                p["category"],
                p["unit"],
                private(p["value"]),
                SCOPES[p["book"]],
                private(p["institution"]),
                p["region"],
                p["use"],
                private(p["share"]),
                private(p["due"]),
                private(p["note"]),
                view["on"],
                private(p.get("network", "")),
                private(p["cny"]),
                p["checked"],
                "、".join(p["required"]),
                private(p["source"]),
                view.get("version", "当前估值"),
                "在途"
                if p.get("transit")
                else ("教育金份额" if view["scope"] == "edu" and p["book"] == "main" else "完整持仓"),
                private(p.get("basis", "")),
            ]
        )
    facts = [["范围", "日期", "总资产", "总负债", "净资产", "自由现金", "缺价", "延迟", "版本", "说明"]]
    facts.append(
        [
            SCOPES[view["scope"]],
            view["on"],
            *[private(view[k]) for k in ("assets", "debts", "net", "cash")],
            "、".join(view["missing"]),
            "、".join(view["stale"]),
            view.get("version", "当前估值"),
            private(view.get("note", "")),
        ]
    )
    quotes = [["品种", "计价单位", "价格", "来源", "报价时间", "接收时间", "路径", "状态"]]
    for q in view["prices"].values():
        quotes.append(
            [
                q["symbol"],
                q["unit"],
                private(q["price"]),
                q["source"],
                q["at"],
                q["received"],
                private(q["path"]),
                "延迟" if q["stale"] else "可用",
            ]
        )
    flow = [
        ["日期", "类型", "转出", "转入", "原值", "单位", "到账额", "到账单位", "费用", "状态", "备注"]
    ]
    for e in events:
        if (e["src"] not in names and e["dst"] not in names) or e["on"] > view["on"] or e.get("void"):
            continue
        flow.append(
            [
                e["on"],
                e["type"],
                names.get(e["src"], ""),
                names.get(e["dst"], ""),
                private(e["amount"]),
                e["unit"],
                private(e["received"]),
                e["targetUnit"],
                private(e["fee"]),
                "在途" if e.get("pending") else "已发生",
                private(e["note"]),
            ]
        )
    return {"持仓": rows, "总览": facts, "变动": flow, "行情": quotes}
