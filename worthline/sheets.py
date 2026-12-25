"""Shared read-only input limits and parsers for account and trade imports."""

import csv
from contextlib import contextmanager
from io import BytesIO, StringIO
from zipfile import ZipFile

import openpyxl

from .common import check

LIMIT = 5 * 1024 * 1024
ROW_LIMIT = 2000


def _check_size(blob):
    check(0 < len(blob) <= LIMIT, "文件应非空，最大为 5 MB")


def csv_rows(blob, *, detect_delimiter=False):
    _check_size(blob)
    source = blob.decode("utf-8-sig")
    check("\x00" not in source, "请提供 UTF-8 编码的 CSV")
    if not detect_delimiter:
        return csv.reader(StringIO(source))
    first = next((s for s in source.splitlines() if s.strip()), "")
    delimiter = max((",", "\t", ";"), key=first.count)
    return csv.reader(StringIO(source), delimiter=delimiter, strict=True)


@contextmanager
def workbook(blob):
    """Share size, active content and external-link checks across local .xlsx readers."""
    _check_size(blob)
    with ZipFile(BytesIO(blob)) as archive:
        info = archive.infolist()
        check(len(info) <= 300 and sum(i.file_size for i in info) < 24 * 1024 * 1024, "工作簿过大")
        check(
            not any(
                "vbaproject" in n.lower() or "externallinks" in n.lower() for n in archive.namelist()
            ),
            "不接受宏或外部工作簿链接",
        )
        wb = openpyxl.load_workbook(BytesIO(blob), read_only=True, data_only=False, keep_links=False)
        try:
            yield wb, archive
        finally:
            wb.close()
