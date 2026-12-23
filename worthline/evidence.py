"""Optional local evidence: opaque files in the encrypted database, never executed."""

import base64
import binascii
import hashlib
from pathlib import Path

from .common import Issue, check, day, stamp, string, uid

FILE_LIMIT = 4 * 1024 * 1024
TOTAL_LIMIT = 24 * 1024 * 1024
MAGIC = {
    ".pdf": b"%PDF-",
    ".jpg": b"\xff\xd8\xff",
    ".jpeg": b"\xff\xd8\xff",
    ".png": b"\x89PNG\r\n\x1a\n",
}


def decode(content):
    try:
        return base64.b64decode(content, validate=True)
    except (binascii.Error, ValueError, TypeError):
        raise Issue("附件内容无效") from None


def add(book, data):
    pid = book.require("position", data["position"])["id"]
    on = day(data["on"])
    name = string(data["name"], "文件名", 180)
    ext = Path(name).suffix.lower()
    check(ext in MAGIC and not any(c in name for c in "/\\\r\n"), "仅支持 PDF、JPG 或 PNG")
    raw = decode(data["content"])
    check(0 < len(raw) <= FILE_LIMIT, "单份附件最多 4 MB")
    check(raw.startswith(MAGIC[ext]), "文件格式与后缀不一致")
    existing = book.all("evidence")
    digest = hashlib.sha256(raw).hexdigest()
    check(sum(f["size"] for f in existing) + len(raw) <= TOTAL_LIMIT, "账本附件合计不能超过 24 MB")
    check(
        not any(f["position"] == pid and f["digest"] == digest for f in existing), "这个账户已有同一附件"
    )
    fid = uid()
    book.put("file", {"content": data["content"]}, key=fid)
    return book.put(
        "evidence",
        {
            "position": pid,
            "name": name,
            "on": on,
            "at": stamp(),
            "size": len(raw),
            "ext": ext,
            "digest": digest,
        },
        key=fid,
    )


def remove(book, fid):
    book.require("evidence", fid)
    check(
        not any(
            any(item["id"] == fid for item in snap.get("evidence", [])) for snap in book.all("snapshot")
        ),
        "此附件已归入确认版本，须保留原件",
    )
    book.remove("evidence", fid)
    book.remove("file", fid)


def read(book, fid):
    f = book.require("evidence", fid)
    raw = decode(book.require("file", fid)["content"])
    check(
        f["ext"] in MAGIC
        and raw.startswith(MAGIC[f["ext"]])
        and len(raw) == f["size"]
        and hashlib.sha256(raw).hexdigest() == f["digest"],
        "附件校验失败",
    )
    return raw, f["ext"]


def verify(book):
    records = book.all("evidence")
    check(book.counts().get("file", 0) == len(records), "附件索引不完整")
    for f in records:
        if not book.get("position", f["position"]):
            book.require("position_history", f["position"])
        read(book, f["id"])
    for snap in book.all("snapshot"):
        for item in snap.get("evidence", []):
            check(book.require("evidence", item["id"]) == item, "报表附件索引不一致")
