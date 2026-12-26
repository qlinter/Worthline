"""Locally match account-independent trade records from spreadsheets and UTF-8 text."""

import re
from datetime import UTC, date, datetime, time

from openpyxl.styles.numbers import is_datetime

from . import sheets
from .common import CN, Issue, check, day, dec, num
from .crypto_ledger import FIAT, STABLE

HEADERS = ("日期", "卖出", "卖出数量", "买入", "买入数量", "路径")
ALIASES = {
    "on": (
        "日期",
        "交易日期",
        "成交日期",
        "日期utc",
        "交易日期utc",
        "成交日期utc",
        "date",
        "dateutc",
        "tradedate",
        "datetime",
        "datetimeutc",
        "timestamp",
        "createdat",
    ),
    "clock": (
        "时间",
        "成交时间",
        "成交时刻",
        "交易时刻",
        "交易时间",
        "时分秒",
        "时间utc",
        "成交时间utc",
        "交易时间utc",
        "time",
        "timeutc",
        "tradetime",
        "tradetimeutc",
        "filltime",
        "filltimeutc",
        "executiontime",
        "executiontimeutc",
        "clock",
    ),
    "sell": (
        "卖出",
        "卖出币种",
        "付出币种",
        "支付币种",
        "sell",
        "soldcurrency",
        "sellasset",
        "sellcurrency",
        "outcurrency",
        "sentcurrency",
    ),
    "sold": (
        "卖出数量",
        "支付数量",
        "付出数量",
        "sold",
        "sellqty",
        "sellamount",
        "soldamount",
        "outamount",
        "sentamount",
    ),
    "buy": (
        "买入",
        "买入币种",
        "获得币种",
        "收到币种",
        "buy",
        "buyasset",
        "buycurrency",
        "incurrency",
        "receivedcurrency",
    ),
    "bought": (
        "买入数量",
        "获得数量",
        "收到数量",
        "bought",
        "buyqty",
        "buyamount",
        "inamount",
        "receivedamount",
    ),
    "pair": (
        "交易对",
        "市场",
        "产品",
        "交易品种",
        "pair",
        "market",
        "symbol",
        "tradingpair",
        "instrument",
        "product",
    ),
    "side": ("方向", "买卖", "买卖方向", "交易类型", "成交方向", "side", "direction", "type", "buysell"),
    "quantity": (
        "成交数量",
        "数量",
        "交易数量",
        "成交量",
        "qty",
        "quantity",
        "size",
        "amount",
        "executed",
        "filled",
        "filledqty",
        "executedqty",
        "baseamount",
    ),
    "price": (
        "价格",
        "单价",
        "成交价",
        "成交价格",
        "均价",
        "成交均价",
        "price",
        "avgprice",
        "averageprice",
        "fillprice",
    ),
    "gross": (
        "合计",
        "总额",
        "成交额",
        "成交总额",
        "成交金额",
        "交易额",
        "total",
        "quoteqty",
        "quoteamount",
        "value",
        "notional",
        "tradingtotal",
        "funds",
    ),
    "path": (
        "路径",
        "平台",
        "交易所",
        "钱包",
        "渠道",
        "来源",
        "账户",
        "exchange",
        "account",
        "venue",
        "path",
        "platform",
        "wallet",
        "source",
    ),
    "note": ("备注", "说明", "note", "memo", "notes", "comment", "description"),
    "fee": ("手续费", "费用", "交易手续费", "fee", "fees", "feeamount", "commission"),
    "feeUnit": (
        "手续费币种",
        "手续费单位",
        "手续费代币",
        "feeasset",
        "feeunit",
        "feecoin",
        "feecurrency",
        "commissionasset",
    ),
    "usd": ("美元总额", "美元金额", "美元折算", "usd", "usdamount"),
}
LOOKUP = {label: key for key, names in ALIASES.items() for label in names}
LEGS = ("sell", "sold", "buy", "bought")
PAIR = ("pair", "side", "quantity", "price", "gross")


def symbol(raw):
    unit = raw.strip().upper()
    return "CNY" if unit == "RMB" else unit


def excel_rows(sheet, archive):
    check((sheet.max_row or 0) <= 5001 and (sheet.max_column or 0) <= 64, sheet.title + " 超出行列范围")
    numbers = sheets.exact_numbers(sheet, archive)
    for cells in sheet.iter_rows(max_col=sheet.max_column or 64):
        values = []
        for c in cells:
            check(
                c.data_type not in ("f", "e"),
                f"{sheet.title} {getattr(c, 'coordinate', '')} 含公式或错误值，请先粘贴为数值",
            )
            if c.value is None:
                values.append("")
            elif isinstance(c.value, (date, time)):
                # Excel also returns a datetime at midnight for a calendar-only cell.
                stamp = c.value
                if (
                    isinstance(stamp, datetime)
                    and stamp.time() == time.min
                    and is_datetime(c.number_format) == "date"
                ):
                    stamp = stamp.date()
                values.append(stamp.isoformat())
            else:
                values.append(str(sheets.cell_value(c, numbers)).strip())
        yield values


def table(title, rows, *, remaining=sheets.ROW_LIMIT):
    header = None
    body = []
    for line, raw in enumerate(rows, 1):
        check(line <= 5001 and len(raw) <= 64, title + " 超出行列范围")
        cells = [field.strip() for field in raw]
        if not any(cells):
            continue
        check(all(len(value) <= 4096 for value in cells), title + " 单元格过长")
        if header is None:
            header = cells
            continue
        if len(header) < len(cells):
            header.extend([""] * (len(cells) - len(header)))
        body.append((line, cells))
        check(len(body) <= remaining, f"每次最多预览 {sheets.ROW_LIMIT} 行交易")
    if header is None:
        return None
    check(all(len(name) <= 120 for name in header), title + " 列名过长")
    return dict(sheet=title, headers=header, body=body)


def read(blob, fmt="xlsx"):
    try:
        if fmt == "csv":
            tab = table("CSV", sheets.csv_rows(blob, detect_delimiter=True))
            tabs = [tab] if tab else []
        else:
            check(fmt == "xlsx", "请选择 .xlsx 或 UTF-8 CSV")
            tabs = []
            remaining = sheets.ROW_LIMIT
            with sheets.workbook(blob) as (workbook, archive):
                for sheet in workbook.worksheets:
                    tab = table(sheet.title, excel_rows(sheet, archive), remaining=remaining)
                    if tab:
                        tabs.append(tab)
                        remaining -= len(tab["body"])
        check(tabs, "没有可识别的交易表")
        return tabs
    except Issue:
        raise
    except Exception:
        raise Issue("无法读取 Crypto 交易表，请检查文件格式、编码和日期") from None


def label(value):
    return re.sub(r"[\s_./()（）:\-]", "", value.casefold())


def complete(layout):
    columns = layout["columns"]
    if "on" not in columns:
        return False
    if layout["mode"] == "pair":
        return {"pair", "side", "quantity"} <= columns.keys() and (
            "price" in columns or "gross" in columns
        )
    return set(LEGS) <= columns.keys()


def suggest(tab):
    headers = tab["headers"]
    columns = {}
    for i, h in enumerate(headers):
        key = LOOKUP.get(label(h))
        if key:
            columns.setdefault(key, i)
    if len(headers) > 6 and not headers[6] and tuple(headers[:6]) == HEADERS:
        columns.setdefault("note", 6)
    mode = "pair" if "pair" in columns and not set(LEGS) <= columns.keys() else "legs"
    # A single "Time" column often contains a full timestamp. When both
    # columns exist we must combine them before converting time zones.
    if "on" not in columns and "clock" in columns:
        columns["on"] = columns.pop("clock")
    utc = any("utc" in headers[i].lower() for k, i in columns.items() if k in ("on", "clock"))
    return dict(mode=mode, columns=columns, utc=utc, include=True)


def describe(tables, choices=None):
    check(
        choices is None or isinstance(choices, list) and len(choices) == len(tables),
        "交易表已变化，请重新预览",
    )
    result = []
    for index, tab in enumerate(tables):
        layout = suggest(tab) if choices is None else choices[index]
        check(isinstance(layout, dict) and layout.get("mode") in ("legs", "pair"), "请选择表格格式")
        keys = layout.get("columns")
        headers = tab["headers"]
        check(
            isinstance(keys, dict)
            and keys.keys() <= ALIASES.keys()
            and all(type(i) is int and 0 <= i < len(headers) for i in keys.values()),
            "请选择有效的表格列",
        )
        active = {k: v for k, v in keys.items() if k not in (LEGS if layout["mode"] == "pair" else PAIR)}
        check(len(set(active.values())) == len(active), tab["sheet"] + " 同一列不能重复使用")
        sample = tab["body"][0][1] if tab["body"] else []
        result.append(
            dict(
                sheet=tab["sheet"],
                headers=headers,
                count=len(tab["body"]),
                sample=[x[:50] for x in sample],
                mode=layout["mode"],
                columns=active,
                unusedTimes=[
                    header
                    for i, header in enumerate(headers)
                    if i not in (active.get("on"), active.get("clock"))
                    and (
                        LOOKUP.get(label(header)) == "clock" or re.search(r"时间|时刻|time", header, re.I)
                    )
                ],
                utc=layout.get("utc") is True,
                include=layout.get("include", True) is True,
            )
        )
    return result


def trade_time(raw, utc, clock=None):
    clean = raw.strip().replace("/", "-").replace("年", "-").replace("月", "-").replace("日", "")
    fields = re.fullmatch(r"(\d{4})-(\d{1,2})-(\d{1,2})(.*)", clean)
    if fields:
        yyyy, m, d, rest = fields.groups()
        clean = f"{yyyy}-{int(m):02}-{int(d):02}{rest}"
    if clock is not None:
        check(clock, "时间列为空，请补齐成交时间或取消时间列对应")
        check(
            re.fullmatch(r"\d{4}-\d{2}-\d{2}(?:[T ]00:00(?::00(?:\.0+)?)?)?", clean),
            "日期列已有时间或日期无效，请检查日期和时间列对应",
        )
        clock = re.sub(r"^(\d):", r"0\1:", clock)
        check(re.match(r"^\d{2}:\d{2}", clock), "时间请使用时:分或时:分:秒")
        clean = clean[:10] + "T" + clock
    try:
        dt = datetime.fromisoformat(clean)
        if dt.tzinfo:
            dt = dt.astimezone(CN)
        elif utc:
            dt = dt.replace(tzinfo=UTC).astimezone(CN)
    except (ValueError, OverflowError):
        raise Issue("成交时间无效" if clock is not None else "日期请使用年、月、日顺序") from None
    clock = dt.strftime("%H:%M:%S.%f") if len(clean) > 10 else ""
    return day(dt.date().isoformat()), clock


def amount(raw, title, unit="", *, positive=True):
    # Exchange exports can include a token suffix in amount and fee cells.
    match = re.fullmatch(
        r"([+-]?(?:\d{1,3}(?:,\d{3})+(?:\.\d*)?|\d+\.?\d*|\.\d+)(?:[eE][+-]?\d{1,3})?)\s*([A-Za-z][A-Za-z0-9]{0,15})?",
        raw,
    )
    check(match, title + "请填写有效数字")
    suffix = symbol(match[2] or "")
    check(not suffix or not unit or suffix == unit, title + "的单位与币种不符")
    return num(match[1].replace(",", ""), positive=positive, label=title), suffix


def market_pair(raw, coins):
    pair = raw.strip().upper()
    parts = re.split(r"[/_\s:\-]+", pair)
    if len(parts) == 2 and all(parts):
        return tuple(map(symbol, parts))
    quote = next(
        (
            s
            for s in sorted(set(FIAT) | coins | STABLE | {"RMB"}, key=lambda k: (-len(k), k))
            if len(pair) > len(s) and pair.endswith(s)
        ),
        None,
    )
    check(quote, "请用 BTC/USDT 或 BTCUSDT 格式填写交易对")
    return symbol(pair[: -len(quote)]), symbol(quote)


def convert_pair(raw, coins):
    base, quote = market_pair(raw.get("pair", ""), coins)
    side = raw.get("side", "").lower()
    check(side in ("buy", "sell", "买", "买入", "卖", "卖出"), "请确认买入或卖出方向")
    size, _ = amount(raw.get("quantity", ""), "成交数量", base)
    if raw.get("gross"):
        gross, _ = amount(raw["gross"], "成交额", quote)
    else:
        price, _ = amount(raw.get("price", ""), "成交价", quote)
        gross = size * price
    if side in ("buy", "买", "买入"):
        return quote, gross, base, size
    return base, size, quote, gross


def records(tables, layouts, coins):
    rows = []
    for tab, layout in zip(tables, layouts, strict=True):
        if not layout["include"]:
            continue
        check(complete(layout), tab["sheet"] + " 首行列名未匹配，请指定日期和交易列")
        columns = layout["columns"]
        for line, cells in tab["body"]:
            raw = {k: cells[i] for k, i in columns.items() if i < len(cells) and cells[i]}
            title = tab["sheet"]
            row = dict(
                sheet=title,
                line=line,
                key=f"{title}!{line}",
                on=raw.get("on", ""),
                sell=symbol(raw.get("sell", "")),
                sold=raw.get("sold", ""),
                buy=symbol(raw.get("buy", "")),
                bought=raw.get("bought", ""),
                path=raw.get("path", ""),
            )
            try:
                clock = raw.get("clock", "") if "clock" in columns else None
                row["on"], row["clock"] = trade_time(row["on"], layout["utc"], clock)
                if layout["mode"] == "pair":
                    row["sell"], sold, row["buy"], bought = convert_pair(raw, coins)
                else:
                    sold, _ = amount(row["sold"], "卖出数量", row["sell"])
                    bought, _ = amount(row["bought"], "买入数量", row["buy"])
                row.update(sold=dec(sold), bought=dec(bought))
                if "note" in raw:
                    row["note"] = raw["note"]
                if "usd" in raw:
                    value, _ = amount(raw["usd"], "美元总额", "USD")
                    row["usd"] = dec(value)
                if "fee" in raw:
                    fee_unit = symbol(raw.get("feeUnit", ""))
                    fee, suffix = amount(raw["fee"], "手续费", fee_unit, positive=False)
                    if fee:
                        check(fee_unit or suffix, "请指定手续费币种")
                        row.update(fee=dec(fee), feeUnit=fee_unit or suffix)
                if row["sell"] in ("USDT/USDC", "USDC/USDT"):
                    row["mixed"] = row["sell"].split("/")
                    check(row["buy"] not in row["mixed"], "请拆分为实际成交币种")
            except Issue as exc:
                row["error"] = exc.message
            rows.append(row)
    check(rows, "请选择至少一张有交易记录的工作表")
    return rows
