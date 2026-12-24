"""Local, formula-safe spreadsheet exports."""

import csv
import re
from io import BytesIO, StringIO

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.workbook.defined_name import DefinedName
from openpyxl.worksheet.datavalidation import DataValidation

from .accounts import (
    BUILTINS,
    CATEGORIES,
    CUSTODIES,
    RULES,
    SCOPES,
    UNITS,
    calculation,
    normalize_use,
    redemption,
)
from .common import FORMULA_PREFIXES, REGIONS, region_name

# Shared by blank templates, imported holdings and valuation exports.
SHARE_COLUMN = "教育基金比例"
USE_COLUMN = "资金限制"
LEGACY_USE_HEADERS = {"用途": USE_COLUMN, "资金用途": USE_COLUMN}
COLS = (
    "账户名称",
    "分类",
    "单位",
    "余额或数量",
    "账本",
    "机构",
    "地区",
    USE_COLUMN,
    SHARE_COLUMN,
    "到期日",
    "备注",
    "核对日",
    "网络",
    "托管方式",
    "计算规则",
    "快速赎回天数",
    "到期续存",
    "确认收回",
)
CURRENT_SHEET = "当前账户"


def clean(x):
    if x is None:
        return ""
    s = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", str(x))
    if s.lstrip().startswith(FORMULA_PREFIXES) and not re.fullmatch(r"-?\d+(\.\d+)?", s):
        s = "'" + s
    return s


def csv_bytes(rows):
    out = StringIO(newline="")
    w = csv.writer(out)
    for row in rows:
        w.writerow([clean(v) for v in row])
    return out.getvalue().encode("utf-8-sig")


def workbook(
    tables,
    *,
    template=None,
    categories=CATEGORIES,
    purposes=BUILTINS["use"],
    custodies=CUSTODIES,
    owners=(SCOPES["main"], SCOPES["edu"]),
    allocation=True,
):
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
                    name="Microsoft YaHei", size=10, bold=i == 1, color="FFFFFF" if i == 1 else "172642"
                )
                if i == 1 or i % 2 == 0:
                    cell.fill = PatternFill("solid", fgColor="183671" if i == 1 else "F0F5FF")
                cell.alignment = Alignment(vertical="center")
        for j in range(1, ws.max_column + 1):
            ws.column_dimensions[get_column_letter(j)].width = 26 if j == 1 else 21
        ws.freeze_panes = "B2"
        ws.auto_filter.ref = ws.dimensions
    if template:
        _format_template(wb, template, categories, purposes, custodies, owners)
        # Preserve column positions and the headers expected by older templates.
        if not allocation:
            wb[template].column_dimensions["K" if template == CURRENT_SHEET else "I"].hidden = True
    data = BytesIO()
    wb.save(data)
    return data.getvalue()


def _format_template(wb, name, categories, purposes, custodies, owners):
    ws = wb[name]
    current = name == CURRENT_SHEET
    wb["填写说明"].column_dimensions["B"].width = 99 if current else 104
    ws.column_dimensions["A"].width = 34
    ws.column_dimensions["D"].width = 34 if current else 26
    for row in ws.iter_rows(min_row=2, min_col=4, max_col=4):
        row[0].fill = PatternFill("solid", fgColor="FFF4D8")
        if current:
            row[0].alignment = Alignment(horizontal="right", vertical="center")
    if current:
        for col in ("N", "O", "P"):
            ws.column_dimensions[col].hidden = True
        return

    custom = {
        "E": ((SCOPES["main"], SCOPES["edu"]), "W", "WorthlineBooks"),
        "B": (CATEGORIES, "Z", "WorthlineCategories"),
        "H": (BUILTINS["use"], "Y", "WorthlinePurposes"),
        "N": (CUSTODIES, "X", "WorthlineCustodies"),
    }
    for c, choices in (
        ("B", categories),
        ("C", UNITS),
        ("E", owners),
        ("G", REGIONS),
        ("H", purposes),
        ("N", custodies),
        ("O", tuple(RULES["category"].values())),
        ("Q", ("是", "否")),
        ("R", ("是", "否")),
    ):
        # Reading an absent cell creates an empty header on older, shorter templates.
        if (
            ord(c) - ord("A") >= ws.max_column
            or not choices
            or ws[c + "1"].value != COLS[ord(c) - ord("A")]
        ):
            continue
        if c in custom and tuple(choices) != custom[c][0]:
            # A named range supports commas, quotes and lists over 255 characters.
            _, column, formula = custom[c]
            guide = wb["填写说明"]
            guide.column_dimensions[column].hidden = True
            for i, value in enumerate(choices, 1):
                guide[column + str(i)] = clean(value)
            col = "$" + column + "$"
            wb.defined_names.add(DefinedName(formula, attr_text=f"'填写说明'!{col}1:{col}{len(choices)}"))
        else:
            formula = '"' + ",".join(choices) + '"'
        v = DataValidation(type="list", formula1=formula, allow_blank=True)
        v.showErrorMessage = True
        v.error = "请从列表选择"
        ws.add_data_validation(v)
        v.add(c + "2:" + c + "2001")
    for c in ("A", "D", "J", "L"):
        for i in range(2, 102):
            ws[f"{c}{i}"].number_format = "@"


def card_budget_tables(summary, *, masked):
    def amount(value):
        return "已隐藏" if masked and value is not None else value

    rows = [["月份", "月度预算（元）", "实际消费（元）", "超支（元）", "节余（元）", "备注", "最后更新"]]
    for row in summary["rows"]:
        rows.append(
            [
                row["month"],
                *(amount(row[key]) for key in ("budget", "spent", "over", "surplus")),
                "" if masked else row["note"],
                row["updated"][:16].replace("T", " "),
            ]
        )
    return {
        "球星卡月度记录": rows,
        "累计统计": [
            ["截至月份", summary["month"]],
            ["已计入月份数", summary["complete"]],
            ["待补全月份数", len(summary["rows"]) - summary["complete"]],
            ["总超支（元）", amount(summary["totalOver"])],
            ["累计节余（元）", amount(summary["totalSurplus"])],
            ["抵扣后净额（元）", amount(summary["net"])],
            ["预算合计（元）", amount(summary["totalBudget"])],
            ["消费合计（元）", amount(summary["totalSpent"])],
            ["净额为正", "净超支"],
            ["净额为负", "净节余"],
            ["统计范围", "两项均已填的月份"],
            ["月度超支合计（元）", amount(summary["calculatedOver"])],
            ["超支基数（元）", amount(summary["overBase"] or "0.00")],
        ],
    }


def tables(view, events, masked, *, changes=()):
    rows = [COLS + ("折合人民币", "原核对日", "取价依据", "来源", "版本", "计入方式", "实数依据")]
    names = {}
    labels = view.get("bookNames", SCOPES)

    def book_name(key):
        if masked:
            return SCOPES.get(key, "其他账本")
        return labels.get(key, SCOPES.get(key, "已删除账本"))

    def private(v):
        return "••••" if masked else v

    for i, p in enumerate(view["lines"], 1):
        name = "账户 " + str(i) if masked else p["name"]
        names[p["id"]] = name
        rule = calculation(p)
        days = redemption(p) if rule == "理财" else None
        rows.append(
            [
                name,
                p["category"] if masked else p.get("categoryLabel", p["category"]),
                p["unit"],
                private(p["value"]),
                book_name(p["book"]),
                private(p["institution"]),
                region_name(p["region"]),
                normalize_use(p)["use"] if masked else p.get("useLabel", normalize_use(p)["use"]),
                private(p["share"]),
                private(p["due"]),
                private(p["note"]),
                view["on"],
                private(p.get("network", "")),
                private(p.get("custodyLabel", p.get("custody", ""))),
                "" if masked else RULES["category"][rule],
                "" if masked or days is None else str(days),
                "" if masked or rule != "定存" else ("是" if p.get("renew") else "否"),
                "" if masked or rule != "应收" else ("是" if p.get("certain") else "否"),
                private(p["cny"]),
                p["checked"],
                "、".join(p["required"]),
                private(p["source"]),
                view.get("version", "当前估值"),
                "在途"
                if p.get("transit")
                else (
                    book_name("edu") + "份额"
                    if view["scope"] == "edu" and p["book"] != "edu"
                    else "完整持仓"
                ),
                private(p.get("basis", "")),
            ]
        )
    facts = [["范围", "日期", "总资产", "总负债", "净资产", "自由现金", "缺价", "延迟", "版本", "说明"]]
    facts.append(
        [
            book_name(view["scope"]),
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
    sheets = {"持仓": rows, "总览": facts, "行情": quotes}
    if changes is not None:
        journal = [["日期", "归属", "类型", "方向", "金额（人民币）", "说明（仅供独立分析）"]]
        for row in changes:
            if row.get("void") or row["on"] > view["on"]:
                continue
            if view["scope"] == "family" and row["book"] not in view.get("members", SCOPES):
                continue
            if view["scope"] != "family" and row["book"] != view["scope"]:
                continue
            journal.append(
                [
                    row["on"],
                    book_name(row["book"]),
                    row["type"],
                    row["direction"],
                    private(row["amount"]),
                    private(row["note"]),
                ]
            )
        sheets["重大资产变动"] = journal
    if len(flow) > 1:
        sheets["旧版流水"] = flow
    return sheets
