"""Editable category filters for non-posting goal, budget and return views."""

from .accounts import DEBT
from .common import check, string, uid

PRESETS = {
    "education": ("教育基金", "goal", []),
    "cards": ("球星卡", "budget", ["球星卡"]),
    "stores": ("门店权益", "returns", ["门店权益"]),
}
FIELDS = {
    "summary": {},
    "goal": {
        "target": "目标金额",
        "paid": "累计投入",
        "spent": "已使用",
        "growth": "累计净变化",
        "gap": "目标缺口",
    },
    "budget": {
        "budget": "本月月度预算",
        "spent": "本月实际消费",
        "surplus": "本月剩余",
        "over": "本月超支",
        "months": "已计入",
        "totalOver": "总超支",
        "totalSurplus": "累计节余",
        "net": "抵扣后净额",
    },
    "returns": {
        "cost": "累计投入",
        "collected": "累计回收",
        "remaining": "待回收金额",
        "value": "当前权益",
        "returnAmount": "累计回报",
        "returnRate": "累计回报率",
        "recoveryRate": "回收率",
    },
}


def catalog(book):
    rows = {
        key: dict(
            id=key, name=name, kind=kind, categories=keys, labels={}, hidden=[], extras=[], removed=False
        )
        for key, (name, kind, keys) in PRESETS.items()
    }
    for section in book.all("special"):
        if section["removed"]:
            # A deleted preset must override the built-in default even after upgrading.
            rows.pop(section["id"], None)
        else:
            if section["kind"] == "returns":
                fields = FIELDS["returns"]
                section["labels"] = {k: v for k, v in section["labels"].items() if k in fields}
                section["hidden"] = [k for k in section["hidden"] if k in fields]
            rows[section["id"]] = section
    return rows


def links(book):
    return [{k: row[k] for k in ("id", "name", "kind", "categories")} for row in catalog(book).values()]


def set_category(book, category, selected):
    """Apply edits from the category side to the same records used by the special editor."""
    sections = catalog(book)
    check(
        isinstance(selected, list) and all(isinstance(k, str) and k in sections for k in selected),
        "关联专项有变化，请重新选择",
        409,
    )
    for key, row in sections.items():
        categories = row["categories"]
        if (key in selected) != (category in categories):
            new = [*categories, category] if key in selected else [k for k in categories if k != category]
            book.put("special", {**row, "categories": new})


def require(book, key, kind=None):
    check(isinstance(key, str), "请选择专项")
    row = catalog(book).get(key)
    check(
        row and (not kind or row["kind"] == kind),
        "专项栏目已更改，请刷新后重试",
        409,
    )
    return row


def reassign(book, old, new):
    """Deleting/replacing a classification must never leave a broken filter."""
    for row in catalog(book).values():
        if old in row["categories"]:
            row["categories"] = list(
                dict.fromkeys(new if k == old else k for k in row["categories"] if k != old or new)
            )
            book.put("special", row)


def manage(book, data, options):
    rows = catalog(book)
    key = data.get("id", "")
    check(isinstance(key, str) and (not key or key in rows), "请选择有效专项")
    old = rows.get(key, {})
    check(not data.get("restore"), "专项已删除，请重新选择")
    if data.get("remove") is True:
        check(old, "请选择要删除的专项")
        book.put("special", {**old, "removed": True})
        return {"id": key}
    name = string(data.get("name", old.get("name")), "专项名称", 24)
    check(
        all(k == key or row["name"].casefold() != name.casefold() for k, row in rows.items()),
        "专项名称已存在",
    )
    kind = data.get("kind", old.get("kind", "summary"))
    check(isinstance(kind, str) and kind in FIELDS, "请选择专项功能")
    keys = data.get("categories", old.get("categories", []))
    check(
        isinstance(keys, list)
        and all(isinstance(k, str) and k in options and options[k]["base"] not in DEBT for k in keys),
        "请选择有效的资产分类",
    )
    defaults = old if old.get("kind") == kind else {}
    labels = data.get("labels", defaults.get("labels", {}))
    hidden = data.get("hidden", defaults.get("hidden", []))
    fields = FIELDS[kind]
    check(isinstance(labels, dict) and labels.keys() <= fields.keys(), "栏目名称无效")
    check(
        isinstance(hidden, list) and all(isinstance(k, str) and k in fields for k in hidden),
        "请检查显示栏目",
    )
    labels = {k: string(val, "栏目名称", 18) for k, val in labels.items() if val != fields[k]}
    extras = data.get("extras", old.get("extras", []))
    check(
        isinstance(extras, list) and len(extras) <= 30 and all(isinstance(r, dict) for r in extras),
        "请检查自定义栏目",
    )
    extras = [
        dict(
            label=string(r.get("label"), "栏目名称", 18),
            value=string(r.get("value", ""), "栏目内容", 120, True),
        )
        for r in extras
    ]
    visible = [v for k, v in {**fields, **labels}.items() if k not in hidden] + [
        r["label"] for r in extras
    ]
    check(len(set(visible)) == len(visible), "栏目名称不能重复")
    entry = book.put(
        "special",
        dict(
            name=name,
            kind=kind,
            categories=list(dict.fromkeys(keys)),
            labels=labels,
            hidden=list(dict.fromkeys(hidden)),
            extras=extras,
            removed=False,
        ),
        key=key or uid(),
    )
    return {"id": entry["id"]}
