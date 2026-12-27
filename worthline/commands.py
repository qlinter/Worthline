"""Ledger mutations. Each action declares its audit label and backup/quote policy once."""

from collections.abc import Callable
from dataclasses import dataclass
from functools import partial

from . import (
    books,
    card_budget,
    checklist,
    crypto_ledger,
    crypto_sheet,
    currencies,
    evidence,
    insights,
    ledger,
    migration,
    pricing,
    reports,
    risk,
    specials,
    targets,
)
from .common import check, dec, num, today
from .runtime import Runtime, settings
from .store import Ledger, Vault


@dataclass(frozen=True)
class Action:
    label: str
    apply: Callable[[Ledger, dict], object]
    reply: bool = False
    refresh: bool = False
    before: str = ""
    after: str = ""


def save_position(book, data):
    before = book.require("position", data["id"]) if data.get("id") else None
    pos = ledger.position(book, data)
    has_balance = data.get("value") not in (None, "")
    # Daily estimates store net, account count and check count. Labels, cash
    # availability and notes do not affect them. An edit cannot flip asset/debt.
    revalue = before is None or any(before[k] != pos[k] for k in ("book", "unit", "share"))
    if revalue or has_balance:
        ledger.validate_balances(book, [today(), data.get("on") or today()])
    if revalue:
        reports.refresh_estimates(book, pos["start"])
    elif has_balance:
        reports.refresh_estimates(book, data["on"], position=pos["id"])
    return {"id": pos["id"]}


def save_book(book, data):
    before = books.members(book)
    result = books.manage(book, data)
    if before != books.members(book):
        reports.refresh_estimates(book, "1900-01-01")
    return result


def save_balance(book, data):
    result = ledger.record_balance(book, data)
    reports.refresh_estimates(book, result["on"], position=result["position"])
    return result


def revise_balance(book, data, *, remove):
    affected = ledger.revise_balance(book, data, remove=remove)
    # Moving a check can affect two disjoint intervals, each ending at the
    # next dated check. Only recalculate existing estimates in those intervals.
    for on in sorted(affected):
        reports.refresh_estimates(book, on, position=data["id"])


def update_returns(book, data):
    """Save a single update in the same transaction, including the optional valuation."""
    pid = targets.add_returns(book, data)
    if data.get("value") not in (None, ""):
        save_balance(book, dict(id=pid, on=data["on"], value=data["value"], basis=data.get("note", "")))


def arrive(book, data):
    ledger.settle_legacy(book, data)
    reports.refresh_estimates(book, data["on"])


def set_price(book, data):
    until = pricing.set_override(book, data)
    reports.refresh_estimates(book, data["on"], until=until)


def save_settings(book, data):
    prefs = settings(book)
    if "auto" in data:
        check(isinstance(data["auto"], bool), "开关无效")
        prefs["auto"] = data["auto"]
    if "goal" in data:
        goal = dec(num(data["goal"], positive=True)) if data["goal"] != "" else ""
        section = specials.require(book, data.get("section", "education"), "goal")["id"]
        key = "plan" if section == "education" else section
        plan, goal = targets.education(data.get("education", book.get("education", key, {})), goal)
        if section == "education":
            prefs["goal"] = goal
        else:
            plan["goal"] = goal
        book.put("education", plan, key=key)
    book.put("settings", prefs, key="app")


class BookCommands:
    def __init__(self, runtime: Runtime):
        self.runtime = runtime
        self.actions = {
            "currency": Action("管理币种", self.manage_currency, reply=True),
            "book": Action("管理账本与合并范围", save_book, reply=True),
            "risk": Action("设置关注阈值和目标配置", risk.configure),
            "analysis": Action("设置估值对照和检查阈值", insights.configure),
            "rename_rule": Action("修改计算规则名称", ledger.rename_rule),
            "position": Action("维护账户", save_position, reply=True, refresh=True),
            "remove_closed": Action(
                "删除已关闭账户", ledger.remove_closed, before="before-delete", refresh=True
            ),
            "close": Action("关闭账户", lambda b, d: ledger.close_position(b, d["id"])),
            "balance": Action("更新账户余额", save_balance, reply=True, refresh=True),
            "correct_balance": Action(
                "修改核对记录", partial(revise_balance, remove=False), refresh=True
            ),
            "delete_balance": Action(
                "删除核对记录",
                partial(revise_balance, remove=True),
                refresh=True,
                before="before-history",
            ),
            "reconcile": Action(
                "月度对账并保存月报", self.reconcile, reply=True, refresh=True, after="report"
            ),
            "checklist": Action("月度对账更新余额", checklist.save, reply=True, refresh=True),
            "checklist_draft": Action(
                "暂存月度核对清单", partial(checklist.save, draft=True), reply=True
            ),
            "checklist_discard": Action("清除月度清单草稿", checklist.discard),
            "special": Action(
                "管理专项与分类",
                lambda b, d: specials.manage(b, d, ledger.category_options(b)),
                reply=True,
            ),
            "update_returns": Action("更新投入与回收", update_returns, refresh=True),
            "return_entry": Action("管理投入与回收明细", targets.record_return, reply=True),
            "crypto_trade": Action("维护 Crypto 投资记录", crypto_ledger.save, reply=True),
            "crypto_delete": Action("删除 Crypto 投资记录", crypto_ledger.delete, before="before-crypto"),
            "crypto_import": Action(
                "导入 Crypto 投资记录", self.import_crypto, reply=True, before="import"
            ),
            "card_budget": Action("保存专项月度预算和消费", card_budget.save),
            "budget_base": Action("调节专项超支基数", card_budget.set_over_base),
            "card_budget_remove": Action("删除专项月度预算和消费", card_budget.remove),
            "event": Action("记录重大资产变动", ledger.add_event, reply=True),
            "event_update": Action("更新重大资产变动", ledger.update_event, reply=True),
            "legacy_arrive": Action("确认旧版在途到账", arrive, refresh=True),
            "settings": Action("更新设置", save_settings),
            "plan": Action("更新资金安排", reports.plan_payment),
            "price": Action("手动报价", set_price),
            "draft": Action("保存盘点", reports.drafts),
            "freeze": Action("确认盘点", self.freeze, reply=True, refresh=True, after="report"),
            "commit": Action("导入表格", self.commit, reply=True, refresh=True, before="import"),
            "undo": Action(
                "撤回导入", lambda b, d: migration.undo(b, d["id"]), refresh=True, before="undo"
            ),
            "evidence": Action("保存凭证", lambda b, d: {"id": evidence.add(b, d)["id"]}, reply=True),
            "remove_evidence": Action("移除未引用凭证", lambda b, d: evidence.remove(b, d["id"])),
        }

    def manage_currency(self, book, data):
        return currencies.manage(book, data, matches=self.runtime.previews.get("currency", ()))

    def reconcile(self, book, data):
        prices = self.runtime.pinned({**data, "scope": checklist.proposal_key(data)})
        return checklist.reconcile(book, data, prices)

    def freeze(self, book, data):
        snap = reports.freeze(book, data, prices=self.runtime.pinned(data))
        reports.refresh_estimates(book, snap["on"])
        return {k: snap[k] for k in ("id", "net", "version")}

    def commit(self, book, data):
        doc = self.runtime.previews.get("commit")
        check(doc and doc["id"] == data.get("id"), "请重新预览文件")
        return migration.commit(book, doc, data)

    def import_crypto(self, book, data):
        return crypto_sheet.commit(book, self.runtime.previews.get("crypto_import"), data)

    def execute(self, vault: Vault, command: str, data: dict):
        check(type(data.get("rev")) is int, "缺少账本版本")
        if command in ledger.OPTION_TITLES:
            verb = "删除" if data.get("remove") is True else "管理"
            action = Action(
                verb + ledger.OPTION_TITLES[command],
                lambda b, d: {"id": ledger.manage_option(b, command, d)},
                reply=True,
            )
        else:
            action = self.actions.get(command)
            check(action, "无效操作")
        with vault.change(action.label, rev=data["rev"], before=action.before, after=action.after):
            if command in {"checklist", "checklist_draft"} or (
                command == "freeze" and data.get("kind") == "month"
            ):
                checklist.require_open_month(vault.ledger, data["on"])
            result = action.apply(vault.ledger, data)
        # Clear previews and start background work only after durable persistence.
        if command in ("commit", "crypto_import"):
            self.runtime.previews.pop(command, None)
        if action.refresh:
            self.runtime.queue_recent()
        return {"rev": vault.ledger.rev, "warning": vault.warning, **(result if action.reply else {})}
