"""Immutable AI answers in the encrypted vault, separate from financial snapshots."""

from . import books
from .common import check, stamp


def metadata(book, data, model, *, months):
    # Capture labels before releasing the lock for the provider request. Never
    # persist the request, prompt, endpoint, credentials or account details.
    scope = data["scope"]
    return dict(
        scope=scope,
        scopeName=books.names(book)[scope],
        asOf=data["on"],
        mode=data["mode"],
        months=months,
        provider=data["provider"],
        model=model,
        rev=book.rev,
        market=data["market"],
    )


def save(vault, header, text):
    # Only the selected answer needs to be read when browsing the history.
    # A background transaction leaves financial revisions and open drafts intact.
    with vault.change(background=True) as book:
        row = book.put("ai_report", {**header, "created": stamp()})
        book.put("ai_answer", {"text": text}, key=row["id"])
    vault.try_automatic(saved=True)


def _visible(book, scope):
    active = books.names(book)
    check(scope in active, "请选择有效账本")
    # Retired books cannot be selected in navigation. Keep their reports
    # accessible explicitly, without treating them as consolidated results.
    return [
        r
        for r in reversed(book.all("ai_report"))
        if r["scope"] == scope or (scope == "family" and r["scope"] not in active)
    ]


def history(book, scope, selected):
    items = _visible(book, scope)
    current = next((r for r in items if r["id"] == selected), None)
    if not current:
        current = next((r for r in items if r["scope"] == scope), None)
    answer = book.require("ai_answer", current["id"]) if current else None
    return {"items": items, "answer": answer}


def delete(vault, scope, report_id):
    check(vault.root, "演示账本无法删除 AI 报告", 409)
    check(any(r["id"] == report_id for r in _visible(vault.ledger, scope)), "报告不存在或已删除", 404)
    with vault.change(background=True) as book:
        book.remove("ai_answer", report_id)
        book.remove("ai_report", report_id)
    vault.try_automatic(saved=True)
