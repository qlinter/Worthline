"""Named account owners and one derived view, scoped to the unlocked vault."""

from collections import Counter

from .accounts import SCOPES
from .common import check, sheet_label, uid


def initialize(book):
    # Older vaults implicitly own both books, even when they have no rows yet.
    # Only a newly created login may opt into the built-in allocation book later.
    book.put(
        "book",
        dict(name=SCOPES["edu"], included=False, removed=True, optional=True),
        key="edu",
    )


def catalog(book):
    entries = {
        key: dict(id=key, name=name, included=key != "family", removed=False)
        for key, name in SCOPES.items()
    }
    for row in book.all("book"):
        entries[row["id"]] = row
    return entries


def scope_info(book):
    """Derive ownership, display labels and consolidation from the same catalog."""
    rows = catalog(book)
    active = [r for r in rows.values() if not r["removed"]]
    owners = {r["id"]: r["name"] for r in active if r["id"] != "family"}
    return dict(
        books=active,
        # Closed accounts and old reports can still use the original owner label.
        bookNames={k: r["name"] for k, r in rows.items() if not r.get("optional")},
        canAddEducation=bool(rows["edu"].get("optional")),
        owners=owners,
        scopes={**owners, "family": rows["family"]["name"]},
        members=[r["id"] for r in active if r["included"]],
    )


def names(book, *, owners=False):
    return scope_info(book)["owners" if owners else "scopes"]


def members(book):
    return scope_info(book)["members"]


def scope_owners(book, scope):
    """Journal entries belong to their owner, never to an allocated account share."""
    info = scope_info(book)
    check(scope in info["scopes"], "账本无效")
    return set(info["members"]) if scope == "family" else {scope}


def pending_plan(plan):
    return not plan.get("done") and not plan.get("cancelled")


def state(book, *, positions=None, plans=None):
    info = scope_info(book)
    if positions is None:
        positions = book.all("position")
    if plans is None:
        plans = book.all("plan")
    positions = [p for p in positions if not p.get("closed")]
    accounts = Counter(p["book"] for p in positions)
    allocated = sum(p["share"] != "0" for p in positions)
    entries = Counter(c["book"] for c in book.all("change") if not c.get("void"))
    pending = Counter(p.get("book", "main") for p in plans if pending_plan(p))
    for row in info["books"]:
        key = row["id"]
        row.update(
            accounts=accounts[key],
            entries=entries[key],
            plans=pending[key],
            allocated=allocated if key == "edu" else 0,
        )
    return info


def manage(book, data):
    rows = catalog(book)
    key = data.get("id", "")
    check(isinstance(key, str) and (not key or key in rows), "请选择有效账本")
    old = rows.get(key, {})
    check(not data.get("restore") and not old.get("removed"), "账本已删除，请重新选择")
    removed = data.get("remove") is True
    if removed:
        check(key and key != "family", "请选择可删除的账本")
        info = state(book)
        check(len(info["owners"]) > 1, "请至少保留一个账本")
        details = next(r for r in info["books"] if r["id"] == key)
        check(not details["accounts"], "请先将当前账户移至其他账本，或关闭余额为零的账户")
        check(not details["allocated"], "仍有账户划拨至此账本，请先调整划拨比例")
        check(not details["entries"], "请先调整重大资产变动的所属账本")
        check(not details["plans"], "请先处理未完成的收支计划")
        check(
            not any(t["book"] == key for t in book.all("crypto_trade")),
            "请先在专项资产中转移或删除此账本的 Crypto 交易记录",
        )
    name = sheet_label(old["name"] if removed else data.get("name", old.get("name")), "账本名称", 24)
    if data.get("education") is True:
        check(not key and rows["edu"].get("optional"), "划拨账本已设置，请刷新后重试", 409)
        # Older accounts could give the optional allocation label to another rule.
        check(
            not any(
                row["id"] != SCOPES["edu"] and not row.get("removed") and row["name"] == SCOPES["edu"]
                for row in book.all("use")
            ),
            "资金限制中已有同名的「教育基金」，请先在「管理分类」中改名，再启用划拨",
        )
        key = "edu"
    check(
        all(r["removed"] or k == key or r["name"].casefold() != name.casefold() for k, r in rows.items()),
        "账本名称已存在",
    )
    included = data.get("included", old.get("included", True))
    check(type(included) is bool and (key != "family" or not included), "合并范围无效")
    entry = book.put("book", dict(name=name, included=included, removed=removed), key=key or "b" + uid())
    return {"id": entry["id"]}
