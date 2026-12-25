"""Shared data conventions. API amounts and prices are decimal strings."""

from __future__ import annotations

import json
import re
import secrets
from calendar import monthrange
from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal, DecimalException, DefaultContext, getcontext
from typing import Any

CN = timezone(timedelta(hours=8))
DefaultContext.prec = getcontext().prec = 68
ZERO = Decimal(0)
ONE = Decimal(1)
LEGACY_REGIONS = {"境内": "Onshore", "境外": "Offshore", "其他": "Others"}
REGIONS = tuple(LEGACY_REGIONS.values())
FORMULA_PREFIXES = ("=", "+", "-", "@", "＝", "＋", "－", "＠")


def region_name(value):
    """Translate the region field only. User-provided labels and notes stay verbatim."""
    return LEGACY_REGIONS.get(value, value) if isinstance(value, str) else value


def now() -> datetime:
    return datetime.now(tz=CN)


def stamp() -> str:
    return now().isoformat(timespec="seconds")


def today() -> str:
    return now().date().isoformat()


def uid() -> str:
    return secrets.token_hex(12)


def dump(data: Any) -> str:
    return json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


class Issue(Exception):
    def __init__(self, message: str, status: int = 422):
        self.message = message
        self.status = status
        super().__init__(message)


def check(ok: Any, message: str, status: int = 422):
    if not ok:
        raise Issue(message, status)


def string(value: Any, label: str = "名称", maximum: int = 120, optional: bool = False) -> str:
    check(isinstance(value, str), f"请填写{label}")
    value = value.strip()
    check(optional or value, f"请填写{label}")
    check(len(value) <= maximum and "\x00" not in value, f"{label}请限制在 {maximum} 个字符内")
    return value


def sheet_label(value: Any, label: str, maximum: int = 16) -> str:
    """Labels exported to and reimported from spreadsheet dropdowns must round-trip verbatim."""
    name = string(value, label, maximum)
    check(name.isprintable(), f"{label}含有不可显示的字符")
    check(not name.startswith(FORMULA_PREFIXES), f"{label}不能以公式符号开头")
    return name


def previous_month_end(on: str) -> str:
    return (date.fromisoformat(on).replace(day=1) - timedelta(days=1)).isoformat()


def is_month_end(on: str) -> bool:
    d = date.fromisoformat(on)
    return d.day == monthrange(d.year, d.month)[1]


def day(value, *, future=False) -> str:
    try:
        d = date.fromisoformat(value)
        check(d.isoformat() == value, "日期请使用 YYYY-MM-DD")
        check(future or d <= now().date(), "实际记录日期不能晚于今天")
        check(1900 <= d.year < 2200, "日期超出范围")
        return d.isoformat()
    except (TypeError, ValueError):
        raise Issue("请选择有效日期") from None


def num(value, *, signed=False, positive=False, label="数值") -> Decimal:
    text = str(value).strip()
    check(
        len(text) <= 64 and re.fullmatch(r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d{1,3})?", text),
        f"{label}请填写有效数字",
    )
    try:
        d = Decimal(text)
        check(
            d.is_finite() and d.adjusted() < 21 and d.as_tuple().exponent >= -30,
            f"{label}最多 21 位整数、30 位小数",
        )
        check(signed or d >= 0, f"{label}不能为负数")
        check(not positive or d > 0, f"{label}必须大于零")
        return d
    except DecimalException:
        raise Issue(f"请检查{label}") from None


def dec(d) -> str:
    if not d:
        return "0"
    s = format(d, "f")
    return s.rstrip("0").rstrip(".") if "." in s else s


def money(d: Decimal) -> str:
    return format(d.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP), "f")
