"""Read-only spreadsheet ingestion. Parses data only and never runs workbook code."""

from __future__ import annotations

import csv
import hashlib
import re
import sys
from datetime import datetime
from decimal import Decimal as D
from pathlib import Path

from defusedxml import ElementTree as ET

from . import books, currencies, current_sheet, sheets
from . import sheet_labels as labels
from .accounts import (
    BUILTINS,
    DEFAULT_RULE,
    RULES,
    SCOPES,
    AccountIndex,
    category_key,
    identity,
    pos_data,
)
from .common import ZERO, Issue, check, day, dec, num, stamp, string, today, uid
from .exports import COLS, CURRENT_SHEET, LEGACY_USE_HEADERS, SHARE_COLUMN, USE_COLUMN
from .ledger import (
    DEPOSIT_SOURCES,
    LEGACY_PARTS,
    add_position,
    observe,
    option_catalogs,
    validate_balances,
    valuations,
)
from .pricing import imported
from .reports import refresh_estimates

MAIN = "Blance Sheet"
EDU = "Education Fund"
# Aliases from older templates complement the current, editable book names.
IMPORT_BOOKS = {
    SCOPES["main"]: "main",
    SCOPES["edu"]: "edu",
    "main": "main",
    "edu": "edu",
    "个人主账": "main",
    "教育金": "edu",
    "独立教育金": "edu",
}

# These are the generated account titles shared by the two generations of templates.
EDU_ITEMS = {
    "F3": "证券一",
    "F4": "证券二",
    "F6": "债券型基金",
    "F7": "货币与理财",
    "F8": "指数基金",
    "F11": "BTC",
}
EDU_ALIASES = {
    f"{before} · {item}": f"{after} · {item}"
    for item in (*EDU_ITEMS.values(), "基金")
    for before, after in (("教育金", SCOPES["edu"]), (SCOPES["edu"], "教育金"))
}


def index():
    base = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parents[1]))
    with (base / "docs" / "legacy-cells.csv").open(encoding="utf-8-sig", newline="") as f:
        return list(csv.reader(f))[1:]


def compute(template, cells, cached, raw_formulas):
    """Only known template formula shapes are interpreted, with Decimal operands."""
    formulas = {}
    for sheet, c, kind, _unit, expected, _, _ in template:
        if kind != "公式":
            continue
        text = re.sub(r"[\s$]", "", raw_formulas.get((sheet, c), "")).upper()
        pattern = re.escape(expected).replace(re.escape("[固定倍率]"), r"\d+(?:\.\d+)?")
        check(re.fullmatch(pattern, text), f"{sheet} {c} 公式与原模板不同，请使用标准模板导入")
        formulas[(sheet, c)] = text
    memo = {}

    def read(sheet, cell):
        key = (sheet, cell)
        if key in memo:
            return memo[key]
        if key not in formulas:
            return cells.get(key, ZERO)

        def expand_sum(m):
            values = []
            for ref in m.group(1).split(","):
                if ":" in ref:
                    a, b = ref.split(":")
                    values.extend(a[0] + str(j) for j in range(int(a[1:]), int(b[1:]) + 1))
                else:
                    values.append(ref)
            return "(" + "+".join(values) + ")"

        text = re.sub(r"SUM\(([^()]+)\)", expand_sum, formulas[key])
        tokens = iter(re.findall(r"[A-Z]\d+|\d+(?:\.\d+)?|[()*+-]", text))
        tok = next(tokens, None)

        def factor():
            nonlocal tok
            atom = tok
            tok = next(tokens, None)
            if atom == "(":
                val = expression()
                check(tok == ")", "旧公式括号异常")
                tok = next(tokens, None)
                return val
            return read(sheet, atom) if atom[0].isalpha() else D(atom)

        def product():
            nonlocal tok
            value = factor()
            while tok == "*":
                tok = next(tokens, None)
                value *= factor()
            return value

        def expression():
            nonlocal tok
            value = product()
            while tok in ("+", "-"):
                operator, tok = tok, next(tokens, None)
                add = product()
                value += add if operator == "+" else -add
            return value

        memo[key] = expression()
        check(tok is None, "不支持的原表公式")
        return memo[key]

    results = []
    for k in formulas:
        val = read(*k)
        cache = cached.get(k)
        results.append(
            dict(
                sheet=k[0],
                cell=k[1],
                formula=formulas[k],
                calculated=dec(val),
                cached=dec(cache) if cache is not None else None,
                ok=cache is not None and abs(cache - val) <= D("0.005"),
                control=k[1] in {"G129", "L82", "L127", "F2"},
            )
        )
    return results


def default_fields(sheet, c, unit, mode):
    r = int(c[1:])
    if sheet == EDU:
        cat = "crypto" if r == 11 else "证券基金"
    elif c.startswith("L"):
        cat = "借款" if r == 3 else ("信用卡" if r < 7 else "应付")
    elif r == 3:
        cat = "现金"
    elif c == "G9":
        cat = "其他资产"
    elif f"{sheet}!{c}" in DEPOSIT_SOURCES:
        cat = "定存"
    elif r < 71:
        cat = "理财" if mode == "账户净值" or c == "G46" else "活期"
    elif r < 82:
        cat = "证券基金"
    elif r < 123:
        cat = "crypto"
    elif r <= 126:
        cat = "门店权益"
    else:
        cat = "球星卡"
    return dict(
        book="edu" if sheet == EDU else "main",
        category=cat,
        unit=unit.rstrip("?"),
        use="受限" if c in ("G9", "G17") else "自由",
        region="Offshore"
        if sheet == MAIN and (23 <= r <= 70 or 77 <= r <= 122 or c == "L6")
        else "Onshore",
    )


def legacy(wb, archive):
    template = index()
    cells, raw, cache, trace, rows = {}, {}, {}, [], []
    expected = {(t[0], t[1]) for t in template}
    for sheet in (MAIN, EDU):
        ws = wb[sheet]
        # Read XML numeric text before conversion to floating point, including formula caches.
        for node in ET.fromstring(archive.read(ws._worksheet_path)).findall(".//{*}c"):
            coord = node.attrib["r"]
            k = (sheet, coord)
            formula = node.find("{*}f")
            value = node.findtext("{*}v")
            if formula is not None:
                raw[k] = formula.text or ""
                if value:
                    cache[k] = num(value, signed=True)
            elif value and node.get("t", "n") == "n":
                cells[k] = num(value, signed=True)
            if (k in cells or k in raw) and k not in expected:
                raise Issue(f"模板含未映射数值 {sheet} {coord}，请改用标准模板，避免漏项")
    labels = {}
    for sheet in (MAIN, EDU):
        ws = wb[sheet]
        for i, row in enumerate(ws.iter_rows(max_row=154, max_col=16, values_only=True), 1):
            for j, v in enumerate(row, 1):
                if isinstance(v, str) and not v.startswith("="):
                    labels[sheet, i, j] = v.strip()
    # In the corrected sheet Bybit is an input. G102 already includes G119:G122.
    bybit = (MAIN, "G120") in cells and labels.get((MAIN, 120, 4), "").casefold() == "bybit"
    if bybit:
        template = [
            [MAIN, "G120", "录入", "USD", "账户美元估值", "独立交易所余额，仅计一次", "D07 D14"]
            if row[:2] == [MAIN, "G120"]
            else row
            for row in template
        ]
    formulas = compute(template, cells, cache, raw)
    for sheet, c, kind, unit, mode, hint, checks in template:
        k = (sheet, c)
        v = cells.get(k)
        if kind in ("报价", "录入"):
            check(v is not None, f"{sheet} {c} 不是底层数字，可能有移行或空白，请改用标准模板")
        trace.append(
            dict(
                sheet=sheet,
                cell=c,
                kind=kind,
                value=dec(v) if v is not None else None,
                formula=raw.get(k, ""),
                checks=checks,
            )
        )
        if kind != "录入":
            continue
        row = int(c[1:])
        cols = (8, 9, 10, 11) if c.startswith("L") else (2, 3, 4, 5, 6)
        level = next((j for j in reversed(cols) if labels.get((sheet, row, j))), None)
        check(level is not None, f"{sheet} {c} 没有相邻科目名称")
        parents = []
        for j in range(row, 0, -1):
            for col in reversed(cols):
                if col <= level and (sheet, j, col) in labels:
                    parents.append(labels[sheet, j, col])
                    level = col - 1
                    break
            if level < cols[0]:
                break
        source = f"{sheet}!{c}"
        fields = default_fields(sheet, c, unit, mode)
        excluded = c in ("G47", "G48", "G49", "G104", "G105", "L133", "L134")
        rows.append(
            dict(
                **fields,
                name=(parents[0][:85] + " · " + c),
                institution=" / ".join(reversed(parents[1:]))[:80],
                value=dec(v),
                source=source,
                include=not excluded and v >= 0,
                checks=checks,
                hint=mode + " · " + hint,
            )
        )
    quotes = {}
    for sheet, c, kind, unit, *_ in template:
        if sheet == MAIN and kind == "报价":
            val = cells[sheet, c]
            if unit.endswith("/USD") and int(c[1:]) <= 147:
                val *= cells[MAIN, "G143"]
            if val > 0:
                quotes[unit.split("/")[0]] = dec(val)
    return {
        "format": "legacy",
        "rows": rows,
        "formulas": formulas,
        "trace": trace,
        "quotes": quotes,
        "verified": sum(r["ok"] for r in formulas),
        "mapped": len(trace),
        "warnings": [
            msg
            for condition, msg in (
                (
                    any(
                        D(r["formula"].split("*")[-1]) != cells[MAIN, "G143"]
                        for r in formulas
                        if r["cell"] in ("G4", "G71")
                    ),
                    "G4 或 G71 的固定倍率与 G143 不同。请核实折算差额。",
                ),
                (
                    not bybit and (cells[MAIN, "G121"] or cells[MAIN, "G122"]),
                    "G102 重复包含 G120 及其明细。仅导入 G121、G122 一次。",
                ),
                (cells[MAIN, "G46"], "G46 手填合计暂按理财，核对 G47–G49 后只保留一组。"),
                (
                    cells[MAIN, "G61"] or cells[MAIN, "G65"] or cells[MAIN, "L6"],
                    "G61、G65、L6 可能已折算，请核对原币单位。",
                ),
            )
            if condition
        ],
    }


def standardized(table, options=None, purposes=None, custodies=None, owners=None, units=None):
    headers = [str(c or "").strip() for c in next(table, [])]
    english = labels.EN["账户名称"] in headers
    if english:
        headers = [labels.COLUMN_KEYS.get(h, h) for h in headers]
    owners = owners or {k: SCOPES[k] for k in ("main", "edu")}
    by_book = {label: key for label, key in IMPORT_BOOKS.items() if key in owners}
    by_book.update({name: key for key, name in owners.items()})
    by_book.update({v: k for k, v in labels.choices(owners, english).items()})
    rule_keys = {labels.label(label, english): key for key, label in RULES["category"].items()}
    use_names = {}
    ambiguous = set()
    use_labels = labels.options(purposes or {}, english)
    for key, item in (purposes or {}).items():
        if item.get("ambiguous"):
            ambiguous.add(item["ambiguous"])
        if use_labels[key] in use_names:
            ambiguous.add(use_labels[key])
        use_names[use_labels[key]] = key
    custody_names = {v: k for k, v in labels.options(custodies or {}, english).items()}
    # A deleted built-in from an older worksheet may be remapped during preview.
    allowed_uses = {**{key: {"base": key} for key in BUILTINS["use"]}, **(purposes or {})}
    allowed_custodies = set(BUILTINS["custody"]) | set(custodies or {})
    categories = options or {}
    by_name = {v: (k, categories[k]["base"]) for k, v in labels.options(categories, english).items()}
    if english:
        # Recognize system values even in a standalone CSV or after a preset was removed.
        for key in BUILTINS["category"]:
            by_name.setdefault(labels.EN[key], (key, key))
        for key in BUILTINS["use"]:
            use_names.setdefault(labels.EN[key], key)
        for key in BUILTINS["custody"]:
            custody_names.setdefault(labels.EN[key], key)
    check(
        not set(headers).intersection({"账户编号", "余额记录", "原余额", "上次核对"}),
        "请使用完整的当前账户 Excel 模板，保留原工作表和列",
    )
    aliases = {"教育金比例": SHARE_COLUMN, **LEGACY_USE_HEADERS}
    headers = [aliases.get(h, h) for h in headers]
    check(all(k in headers for k in COLS[:4]), "请使用模板，至少包含账户名称、分类、单位、余额或数量")
    check(all(headers) and len(set(headers)) == len(headers) and len(headers) <= 32, "存在重复或空白表头")
    rows = []
    for n, raw in enumerate(table, 2):
        check(n <= sheets.ROW_LIMIT + 1, f"单批最多 {sheets.ROW_LIMIT} 行")
        if not any(x is not None and str(x).strip() for x in raw):
            continue
        check(len(raw) <= len(headers), f"第 {n} 行有多余的列")
        row = {
            k: (v.date().isoformat() if isinstance(v, datetime) else str(v).strip())
            for k, v in zip(headers, raw, strict=False)
            if v is not None and str(v).strip()
        }
        if "余额或数量" not in row:
            continue
        if english:
            for field in ("到期续存", "确认收回"):
                if field in row:
                    row[field] = {"Yes": "是", "No": "否"}.get(row[field], row[field])
            if row.get("计入方式") == labels.EN["完整持仓"]:
                row["计入方式"] = "完整持仓"
            if row.get(USE_COLUMN) == labels.EN["在途"] and row[USE_COLUMN] not in use_names:
                row[USE_COLUMN] = "在途"
        check(
            row.get("计入方式", "完整持仓") == "完整持仓" and row.get(USE_COLUMN) != "在途",
            f"第 {n} 行是归属份额或在途金额，请只导入完整底层账户，避免重复计入",
        )
        check(
            row.get(USE_COLUMN) not in ambiguous,
            f"第 {n} 行资金限制重名，请先在「管理分类」中给自定义项改名，核对表格后重新导入",
        )
        book = by_book.get(row["账本"]) if "账本" in row else next(iter(owners))
        if not book and IMPORT_BOOKS.get(row.get("账本")) == "edu":
            raise Issue(f"第 {n} 行需要教育基金账本，请先在「管理账本」核对账本和划拨设置")
        check(book, f"第 {n} 行账本无效，请使用当前账本名称")
        item = dict(
            name=row.get("账户名称", ""),
            category=row.get("分类", ""),
            unit=row.get("单位", "").upper(),
            book=book,
            institution=row.get("机构", ""),
            region=row.get("地区", "Onshore"),
            use=row.get(USE_COLUMN, "自由"),
            useKey=use_names.get(row.get(USE_COLUMN), ""),
            custody=custody_names.get(row.get("托管方式"), row.get("托管方式", "")),
            share=row.get(SHARE_COLUMN, "0"),
            due=row.get("到期日", ""),
            note=row.get("备注", ""),
            network=row.get("网络", ""),
        )
        key, base = by_name.get(item["category"], ("", item["category"]))
        rule_name = row.get("计算规则")
        check(not rule_name or rule_name in rule_keys, f"第 {n} 行计算规则无效，请使用系统规则原名")
        rule = rule_keys.get(rule_name) or DEFAULT_RULE.get(base)
        for column, expected in (("快速赎回天数", "理财"), ("到期续存", "定存"), ("确认收回", "应收")):
            if column in row:
                check(rule == expected, f"第 {n} 行{column}与计算规则不符")
                if column != "快速赎回天数":
                    check(row[column] in ("是", "否"), f"第 {n} 行{column}请填是或否")
        fields = pos_data(
            {
                **item,
                "category": base,
                "calcRule": rule,
                "redeemDays": row.get("快速赎回天数"),
                "renew": row.get("到期续存") == "是",
                "certain": row.get("确认收回") == "是",
            },
            owners=owners,
            units=units,
            purposes=allowed_uses,
            custodies=allowed_custodies,
        )
        if rule_name:
            fields["explicitRule"] = True
        if key and key != base:
            fields["categoryKey"] = key
        value = dec(num(row["余额或数量"], label=f"第 {n} 行余额"))
        rows.append(
            dict(
                **fields,
                source=f"表格!{n}",
                include=True,
                value=value,
                on=day(row["核对日"]) if row.get("核对日") else "",
            )
        )
    check(rows, "表中没有填写余额或数量的有效行，空白行不会导入")
    return sheet_preview("standard", rows)


def sheet_preview(kind, rows):
    return {
        "format": kind,
        "rows": rows,
        "mapped": len(rows),
        "trace": [],
        "formulas": [],
        "quotes": {},
    }


def parse_file(filename, blob, options=None, purposes=None, custodies=None, owners=None, units=None):
    try:
        if filename.lower().endswith(".csv"):
            return standardized(sheets.csv_rows(blob), options, purposes, custodies, owners, units)
        check(filename.lower().endswith(".xlsx"), "仅支持 .xlsx 或 UTF-8 CSV")
        with sheets.workbook(blob) as (wb, archive):
            if set(wb.sheetnames) == {MAIN, EDU}:
                return legacy(wb, archive)
            names = [
                name
                for k in (CURRENT_SHEET, "持仓")
                for name in (k, labels.EN[k])
                if name in wb.sheetnames
            ]
            check(len(names) == 1 or len(wb.sheetnames) == 1, "无法识别双账本模板，请使用标准表")
            ws = wb[names[0]] if names else wb.active
            current = ws.title in (CURRENT_SHEET, labels.EN[CURRENT_SHEET])
            check(
                (ws.max_row or 0) <= (10001 if current else sheets.ROW_LIMIT + 1)
                and (ws.max_column or 0) <= 32,
                "超出模板行列范围",
            )

            def values():
                numbers = sheets.exact_numbers(ws, archive)
                for row in ws.iter_rows(max_col=ws.max_column or 32):
                    check(not any(c.data_type == "f" for c in row), "标准导入不接受公式，请先粘贴为数值")
                    yield [sheets.cell_value(c, numbers) for c in row]

            return (
                current_sheet.parse(values())
                if current
                else standardized(values(), options, purposes, custodies, owners, units)
            )
    except Issue:
        raise
    except Exception:
        raise Issue("无法解析文件，请检查编码、数据类型或模板完整性") from None


def match_account(existing, row):
    match = existing.get(identity(row))
    # A template label change must not silently add the same holding twice.
    if not match and row["book"] == "edu" and row["name"] in EDU_ALIASES:
        match = existing.get(identity({**row, "name": EDU_ALIASES[row["name"]]}))
    if not match and row["category"] == "球星卡":
        alias = {"球星卡收藏": "Card Vault", "Card Vault": "球星卡收藏"}.get(row["name"])
        if alias:
            candidate = existing.get(identity({**row, "name": alias}))
            if candidate and candidate["category"] == "球星卡":
                match = candidate
    return match


def preview(book, filename, blob):
    digest = hashlib.sha256(blob).hexdigest()
    duplicate = book.active_import(digest)
    if duplicate:
        return duplicate
    catalogs = option_catalogs(book)
    options = catalogs["category"]
    info = books.scope_info(book)
    owners = info["owners"]
    doc = parse_file(
        filename, blob, options, catalogs["use"], catalogs["custody"], owners, currencies.enabled(book)
    )
    if doc["format"] == "legacy":
        check("main" in owners, "旧表需要原个人账本，请改用标准持仓模板")
        if info["canAddEducation"]:
            raise Issue("旧表需要教育基金划拨账本，请到「管理账本 → 新增账本」勾选「启用教育基金划拨」")
        check("edu" in owners, "原划拨账本已删除，请改用标准持仓模板")
    if doc["format"] == "current":
        doc = sheet_preview("current", current_sheet.preview_rows(book, doc))
    else:
        for row in doc["rows"]:
            if category_key(row) not in options:
                row["categoryKey"] = ""
                row["hint"] = "原分类已删除，请重新选择分类"
        mark_existing(book, doc["rows"])
    return {**doc, "digest": digest, "id": uid(), "rev": book.rev, "filename": Path(filename).name[:180]}


def mark_existing(book, rows):
    existing = AccountIndex(book.all("position")).by_identity
    for row in rows:
        match = match_account(existing, row)
        if match:
            hint = "已有同名同单位账户，默认跳过。勾选后追加核对记录"
            if match["name"] != row["name"]:
                hint = (
                    f"已有另一版模板账户「{match['name']}」，默认跳过。"
                    "勾选后向该账户追加核对，新增请先改名"
                )
            row.update(match=match["id"], include=False, hint=hint)


def commit(book, doc, data):
    on = day(data["on"])
    check(doc["rev"] == book.rev, "预览后账本已改变，请重新预览", 409)
    check(
        not book.active_import(doc["digest"]),
        "已导入",
        409,
    )
    choices = data["choices"]
    check(isinstance(choices, dict) and choices, "请勾选要导入的记录")
    note = string(data.get("note", ""), "核对说明", 1200, True)
    legacy_file = doc["format"] == "legacy"
    decisions = data.get("decisions", {})
    if legacy_file:
        check(
            doc["verified"] == len(doc["formulas"]) and sum(r["control"] for r in doc["formulas"]) == 4,
            "旧表公式或缓存未通过，请先用 Excel 重算并保存",
        )
        check(
            set(decisions) == {f"D{i:02}" for i in range(1, 15)}
            and all(v in ("已核实", "不适用") for v in decisions.values())
            and note,
            "请逐项核对 14 个问题并记录依据",
        )
        for total, parts in LEGACY_PARTS.items():
            check(
                not (MAIN + "!" + total in choices and any(MAIN + "!" + c in choices for c in parts)),
                f"{total} 合计与明细不能同时计入",
            )
    batch = doc["id"]
    added, matched, seen = [], [], set()
    index = AccountIndex(book.all("position") if doc["format"] != "current" else ())
    existing = index.by_identity
    observed = {(o["position"], o["on"]) for o in book.all("observation")} if existing else set()
    dates = set()
    original_starts = {}
    catalogs = option_catalogs(book)
    options = catalogs["category"]
    owners = books.names(book, owners=True)
    units = currencies.enabled(book)
    for row in sorted(doc["rows"], key=lambda r: r.get("on") or on):
        source = row["source"]
        if source not in choices:
            continue
        changes = choices[source]
        check(isinstance(changes, dict), "请选择有效映射")
        if doc["format"] == "current":
            check(on == row["on"] == today(), "日期已变化，请重新预览", 409)
            check(data.get("confirmBalances") is True, "请确认更新所选账户的余额")
            pid = row["match"]
            p = book.require("position", pid)
            check(not p.get("closed") and (pid, on) not in seen, "账户已关闭或重复，请重新预览", 409)
            seen.add((pid, on))
            dates.add(on)
            observe(book, p, on, row["value"], source=source, batch=batch, mode="导入")
            matched.append(pid)
            continue
        category_key = changes.get("categoryKey", row.get("categoryKey", ""))
        check(isinstance(category_key, str) and (not category_key or category_key in options), "分类无效")
        fields = pos_data(
            {
                **row,
                # Only explicit choices survive a category remap. Older sheets inherit the target default.
                "calcRule": row.get("calcRule") if row.get("explicitRule") else None,
                **{
                    k: changes[k]
                    for k in (
                        "unit",
                        "category",
                        "name",
                        "book",
                        "use",
                        "useKey",
                        "custody",
                        "share",
                        "region",
                        "institution",
                    )
                    if k in changes
                },
                **({"category": options[category_key]["base"]} if category_key else {}),
            },
            owners=owners,
            units=units,
            purposes=catalogs["use"],
            custodies=catalogs["custody"],
        )
        if category_key and category_key != fields["category"]:
            fields["categoryKey"] = category_key
        check((category_key or fields["category"]) in options, "原分类已删除，请重新选择分类")
        when = row.get("on") or on
        dates.add(when)
        p = match_account(existing, fields)
        if p:
            check((p["id"], when) not in seen, "同一天存在重复持仓，请先合并或改名")
            check(
                p["name"] == fields["name"] or row.get("match") == p["id"],
                "新旧模板的账户名称指向同一持仓，请先统一名称或改名区分",
            )
            check(p["category"] == fields["category"], "已有同名账户的分类不同，请先区分名称")
            check(
                (p["id"], when) not in observed or changes.get("revise") is True,
                fields["name"] + " 已有同日余额，请明确选择修订或跳过",
            )
            if when < p["start"]:
                original_starts.setdefault(p["id"], p["start"])
                p = book.put("position", {**p, "start": when})
                index.add(p)
            observe(book, p, when, row["value"], source=source, batch=batch, mode="导入")
            matched.append(p["id"])
        else:
            p = add_position(book, fields, index, on=when, value=row["value"], batch=batch, source=source)
            added.append(p["id"])
        seen.add((p["id"], when))
    check(len(seen) == len(choices), "源行不匹配，请重新预览")
    if data.get("usePrices") and legacy_file:
        for s, val in doc["quotes"].items():
            imported(book, on, s, D(val), batch, "主表报价参数 · 当日共用")
    validate_balances(book, [*dates])
    record = {
        **doc,
        "at": stamp(),
        "on": on,
        "original_starts": original_starts,
        "added": added,
        "matched": matched,
        "decisions": decisions,
        "note": note,
        "choices": choices,
        "count": len(seen),
        "rev": book.rev + 1,
    }
    if legacy_file:
        record["comparison"] = {}
        cells = {"main": "L127", "edu": "F2"}
        for scope, current in valuations(book, on, cells).items():
            c = cells[scope]
            prior = next(f["calculated"] for f in doc["formulas"] if f["cell"] == c)
            record["comparison"][scope] = {
                "legacy": prior,
                "net": current["net"],
                "missing": current["missing"],
                "diff": None if current["missing"] else dec(D(current["net"]) - D(prior)),
            }
    book.put("import", record)
    refresh_estimates(book, min(dates | {on}))
    return {"id": batch, "count": len(seen), "comparison": record.get("comparison")}


def undo(book, batch):
    r = book.require("import", batch)
    check(not r.get("undone"), "已撤回")
    related = set(r["added"] + r["matched"])
    msg = "该批次已有后续记录，请用新盘点更正，已确认报表不会改变"
    check(
        not any(p["id"] in related and p.get("historyRev", 0) > r["rev"] for p in book.all("position")),
        msg,
    )
    check(
        not any(
            s["rev"] > r["rev"]
            and (
                any(p["id"] in related for p in s["lines"])
                or any(q.get("origin") == batch for q in s["prices"].values())
            )
            for s in book.all("snapshot")
        ),
        msg,
    )
    check(
        not any(
            e["src"] in related or e["dst"] in related for e in book.all("event") if e["seq"] > r["rev"]
        ),
        msg,
    )
    check(
        not any(related.intersection(draft["items"]) for draft in book.all("checklist")),
        "该批次有关联的月度对账草稿，请先核对并处理草稿",
    )
    check(not any(h["position"] in r["added"] for h in book.all("metadata_history")), msg)
    check(not any(f["position"] in r["added"] for f in book.all("evidence")), msg)
    check(not any(f["position"] in r["added"] for f in book.all("return_entry")), msg)
    for o in book.all("observation"):
        if o.get("batch") == batch:
            book.remove("observation", o["id"])
        elif o["position"] in related and o["seq"] > r["rev"]:
            raise Issue(msg)
    for key, start in r.get("original_starts", {}).items():
        book.put("position", {**book.require("position", key), "start": start})
    for key in r["added"]:
        book.remove("position", key)
    for q in book.all("quote"):
        if q.get("origin") == batch:
            book.remove("quote", q["id"])
    refresh_estimates(book, min([r["on"], *(x.get("on") or r["on"] for x in r["rows"])]))
    book.put("import", {**r, "undone": stamp()})
