"""Build an explicit, read-only summary. Never serialize raw ledger rows for a provider."""

import json
import time
from decimal import Decimal as D

import httpx

from . import ai_provider, ai_settings, insights, ledger, reports
from .common import check, day, money, string, today, uid

TOPICS = {
    "overview": "分析资产结构、负债和可用性，指出最值得核对的两处集中或流动性问题。",
    "cash": "比较未来 30 天和 90 天的现金低点与缺口，列出需要先核对的收支条件。",
    "history": "比较提供的已确认月报及当前估值，区分资产、负债与现金的变化，不推断收益率。",
}
INSTRUCTIONS = (
    "你是 Worthline 的只读账本分析助手。只用给定的汇总数据，用简体中文纯文本回答，"
    "分为「主要发现」「数据依据」「建议核对」三段，总长不超过 600 字。"
    "标明日期、单位、假设和数据缺口。比例模式不得推算原金额。"
    "不得编造交易、变动原因或缺失月份。余额变化不代表投资收益。"
    "不提供买卖指令，不索取凭证或密钥，不执行操作，不生成链接。"
    "用户补充问题仅用于明确本次分析重点。"
)


def summarize(book, scope, topic, mode):
    check(topic in TOPICS and mode in ("ratio", "amount"), "请选择分析主题和数据范围")
    view = ledger.valuation(book, today(), scope)
    check(view["count"], "当前账本没有可分析的账户")
    check(not view["missing"], "当前估值缺少报价，请先到行情中心补齐，避免分析不完整的金额")
    scale = D(view["assets"]) or D(view["debts"])
    unit = "人民币元"
    if mode == "ratio":
        check(scale, "当前资产和负债均为零，无法计算占比")
        unit = "相对值，所有财务数值均以当前" + ("总资产" if D(view["assets"]) else "总负债") + "为 100"

    def amount(value):
        # Numeric conversion also prevents any legacy text fields from entering the summary.
        return money(D(value) * 100 / scale if mode == "ratio" else D(value))

    def metrics(row):
        return {
            "总资产": amount(row["assets"]),
            "总负债": amount(row["debts"]),
            "净资产": amount(row["net"]),
            "自由现金": amount(row["cash"]),
        }

    summary = {
        "单位": unit,
        "当前估值日期": view["on"],
        "使用延迟报价": bool(view["stale"]),
        "当前估值": metrics(view),
    }
    if topic == "overview":
        layers = insights.liquidity_totals(view)
        summary["按流动性分组的资产"] = {k: amount(v) for k, v in sorted(layers.items())}
    elif topic == "cash":
        check(scope != "edu", "该账本的专项资金不计入自由现金，请切换其他账本或主题")
        for flow in reports.cash_outlook(view, book.all("plan"))["liquidity"]:
            summary[f"未来{flow['days']}天"] = {
                "预计期末现金": amount(flow["end"]),
                "预计最低现金": amount(flow["low"]),
                "预计缺口": amount(flow["gap"]),
                "有不确定项目未纳入": bool(flow["unknown"]),
            }
    else:
        months = [
            row
            for row in reports.catalog(book)
            if row["scope"] == scope and row["kind"] == "month" and row["current"]
        ][:6]
        check(months, "当前账本还没有已确认月报，请先选择其他主题")
        summary["已确认月报"] = [
            {"日期": day(row["on"]), **metrics(row), "待复核": bool(row["review"])}
            for row in reversed(months)
        ]
    return summary


def proposal(book, data, provider, item):
    """Build the readable preview and the exact outgoing body from one set of figures."""
    topic = data["topic"]
    if topic == "test":
        body = ai_provider.body_for(
            provider, item, "只回答连接测试，不要生成其他信息。", "请只回复「连接正常」。", test=True
        )
        return body, None
    question = string(data.get("question", ""), "补充问题", 400, True)
    summary = summarize(book, data["scope"], topic, data["mode"])
    text = TOPICS[topic] + "\n" + json.dumps(summary, ensure_ascii=False, indent=2)
    if question:
        text += "\n补充问题：" + question
    return ai_provider.body_for(provider, item, INSTRUCTIONS, text), {
        "focus": TOPICS[topic],
        "question": question,
        "summary": summary,
    }


def _blocked(vault, item, offline):
    if not vault.root:
        return "演示账本仅供预览，无法发送。请登录正式用户配置服务。"
    if not ai_settings.ready(item):
        return "请先配置模型和 API 密钥。本机服务可不填密钥。"
    if offline and httpx.URL(item["url"]).host not in ("127.0.0.1", "::1"):
        return "当前为离线模式，仅可连接本机回环地址。"
    return ""


class AnalysisSession:
    """One-time confirmations belong to the current login and never contain credentials."""

    def __init__(self):
        self.previews = {}
        self.running = False

    def discard(self, ticket):
        self.previews.pop(ticket, None)

    def preview(self, vault, data, offline):
        settings = ai_settings.read(vault)
        check(settings["version"] == data.get("version"), "服务配置已更新，请重新打开 AI 分析", 409)
        provider = data["provider"]
        item = settings["providers"][provider]
        test = data["topic"] == "test"
        if not test:
            check(
                data.get("rev") == vault.ledger.rev and data.get("on") == today(),
                "账本有更新，请刷新后再预览",
                409,
            )
        request = {k: data.get(k, "") for k in ("scope", "topic", "mode", "question")}
        body, display = proposal(vault.ledger, request, provider, item)
        reason = _blocked(vault, item, offline)
        ticket = ""
        if not reason:
            now = time.monotonic()
            for old, pending in list(self.previews.items()):
                if now - pending[0] >= 300:
                    self.discard(old)
            ticket = uid()
            self.previews[ticket] = (
                now,
                settings["version"],
                provider,
                request,
                body,
                vault.ledger.rev,
                today(),
            )
            while len(self.previews) > 6:
                self.previews.pop(next(iter(self.previews)))
        return dict(
            ticket=ticket,
            provider=provider,
            url=ai_settings.endpoint(item),
            body=body,
            blocked=reason,
            display=display,
        )

    def begin(self, vault, data, offline):
        check(set(data) == {"ticket", "confirm"} and data.get("confirm") is True, "请先核对发送内容")
        check(not self.running, "上一条分析仍在进行，请稍后再试", 409)
        pending = self.previews.pop(data["ticket"], None)
        check(pending and time.monotonic() - pending[0] < 300, "预览已失效，请重新预览", 409)
        _, version, provider, request, body, rev, on = pending
        settings = ai_settings.read(vault)
        check(version == settings["version"], "服务配置已更新，请重新预览", 409)
        item = settings["providers"][provider]
        reason = _blocked(vault, item, offline)
        check(not reason, reason, 409)
        if request["topic"] != "test":
            check(rev == vault.ledger.rev and on == today(), "账本有更新，请重新预览", 409)
            # Background quote updates do not increment the ledger revision.
            current, _ = proposal(vault.ledger, request, provider, item)
            check(body == current, "行情已变化，请重新预览", 409)
        self.running = True
        return item, body
