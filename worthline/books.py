"""Named account owners and one derived view, scoped to the unlocked vault."""

from .accounts import SCOPES
from .common import check, string, uid


def catalog(book):
    entries = {
        key: dict(id=key, name=name, included=key != "family", removed=False)
        for key, name in SCOPES.items()
    }
    for row in book.all("book"):
        entries[row["id"]] = row
    return entries


def names(book, *, owners=False):
    rows = catalog(book)
    result = {k: r["name"] for k, r in rows.items() if k != "family" and not r["removed"]}
    if not owners:
        result["family"] = rows["family"]["name"]
    return result


def members(book):
    return [k for k, r in catalog(book).items() if r["included"] and not r["removed"]]


def state(book):
    rows = catalog(book)
    positions = [p for p in book.all("position") if not p.get("closed")]
    changes = [c for c in book.all("change") if not c.get("void")]
    plans = [p for p in book.all("plan") if not p.get("done")]
    active = [r for r in rows.values() if not r["removed"]]
    for row in active:
        key = row["id"]
        row["accounts"] = sum(p["book"] == key for p in positions)
        row["entries"] = sum(c["book"] == key for c in changes)
        row["plans"] = sum(p.get("book", "main") == key for p in plans)
        row["allocated"] = sum(key == "edu" and p["share"] != "0" for p in positions)
    return dict(
        books=active,
        # Closed accounts and old reports can still use the original owner label.
        bookNames={k: r["name"] for k, r in rows.items()},
        owners=names(book, owners=True),
        scopes=names(book),
        members=members(book),
    )


def manage(book, data):
    rows = catalog(book)
    key = data.get("id", "")
    check(isinstance(key, str) and (not key or key in rows), "请选择有效账本")
    old = rows.get(key, {})
    check(not data.get("restore") and not old.get("removed"), "账本已删除，请重新选择")
    removed = data.get("remove") is True
    if removed:
        check(key and key != "family", "请选择可删除的账本")
        check(len(names(book, owners=True)) > 1, "请至少保留一个账本")
        details = next(r for r in state(book)["books"] if r["id"] == key)
        check(not details["accounts"], "请先将当前账户移至其他账本，或关闭余额为零的账户")
        check(not details["allocated"], "仍有账户划拨至此账本，请先调整划拨比例")
        check(not details["entries"], "请先调整重大资产变动的所属账本")
        check(not details["plans"], "请先处理未完成的收支计划")
    name = string(old["name"] if removed else data.get("name", old.get("name")), "账本名称", 24)
    check(
        name.isprintable() and not name.startswith(("=", "+", "-", "@", "＝", "＋", "－", "＠")),
        "账本名称无效",
    )
    check(
        all(r["removed"] or k == key or r["name"].casefold() != name.casefold() for k, r in rows.items()),
        "账本名称已存在",
    )
    included = data.get("included", old.get("included", True))
    check(type(included) is bool and (key != "family" or not included), "合并范围无效")
    entry = book.put("book", dict(name=name, included=included, removed=removed), key=key or "b" + uid())
    return {"id": entry["id"]}
