"""Ledger mutations. Each action declares its audit label and backup/quote policy once."""

from collections.abc import Callable
from dataclasses import dataclass
from functools import partial

from . import card_budget, checklist, evidence, insights, ledger, migration, pricing, reports, targets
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
    pos = ledger.position(book, data)
    ledger.validate_balances(book, [today(), data.get("on") or today()])
    reports.refresh_estimates(book, pos["start"])
    return {"id": pos["id"]}


def save_balance(book, data):
    result = ledger.record_balance(book, data)
    reports.refresh_estimates(book, result["on"], position=result["position"])
    return result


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
        plan, prefs["goal"] = targets.education(
            data.get("education", book.get("education", "plan", {})), goal
        )
        book.put("education", plan, key="plan")
    book.put("settings", prefs, key="app")


class BookCommands:
    def __init__(self, runtime: Runtime):
        self.runtime = runtime
        self.actions = {
            "analysis": Action("设置估值对照和检查阈值", insights.configure),
            "tree": Action("保存账户树视图", insights.save_tree),
            "rename_rule": Action("修改计算规则名称", ledger.rename_rule),
            "position": Action("维护账户", save_position, reply=True, refresh=True),
            "close": Action("关闭账户", lambda b, d: ledger.close_position(b, d["id"])),
            "balance": Action("更新账户余额", save_balance, reply=True, refresh=True),
            "reconcile": Action(
                "月度对账并保存月报", self.reconcile, reply=True, refresh=True, after="report"
            ),
            "checklist": Action("月度对账更新余额", checklist.save, reply=True, refresh=True),
            "checklist_draft": Action(
                "暂存月度核对清单", partial(checklist.save, draft=True), reply=True
            ),
            "checklist_discard": Action("清除月度清单草稿", checklist.discard),
            "card_budget": Action("保存球星卡月度预算和消费", card_budget.save),
            "card_budget_remove": Action("删除球星卡月度预算和消费", card_budget.remove),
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

    def reconcile(self, book, data):
        prices = self.runtime.pinned({**data, "scope": checklist.proposal_key(data)})
        return checklist.reconcile(book, data, prices)

    def freeze(self, book, data):
        snap = reports.freeze(book, data, prices=self.runtime.pinned(data))
        reports.refresh_estimates(book, snap["on"])
        return {k: snap[k] for k in ("id", "net", "version")}

    def commit(self, book, data):
        doc = self.runtime.previews.get(data["id"])
        check(doc, "请重新预览文件")
        return migration.commit(book, doc, data)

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
            result = action.apply(vault.ledger, data)
        # Clear previews and start background work only after durable persistence.
        if command == "commit":
            self.runtime.previews.clear()
        if action.refresh:
            self.runtime.queue_recent()
        return {"rev": vault.ledger.rev, "warning": vault.warning, **(result if action.reply else {})}
