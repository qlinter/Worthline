"""Explicit user actions only. No ledger data in model discovery or connection tests."""

import re

import httpx

from . import ai_analysis, ai_provider, ai_reports, ai_settings
from .common import check, dump, today

INSTRUCTIONS = (
    "你是 Worthline 的只读账本分析助手，只使用给出的汇总数据，用简体中文写一份综合分析。"
    "开头用一段话概括最重要的两三件事。依次用「资产体检」「现金安排」「月报复盘」「优先核对」作独立小标题。"
    "正文用短段落或短横线列表，关键数字可用一对双星号加粗。避免重复摘要，不要输出代码或 HTML。"
    "现金安排有两个可比期限时，用三列 Markdown 表格对照指标、30 天、90 天。优先核对用数字编号。"
    "资产体检要结合净资产、负债率、资产集中度、币种、地区、资金限制、流动性和数据质量，"
    "给出具体数字和关联，避免罗列全部字段。"
    "现金安排要比较30天和90天内流入流出、覆盖率、低点、首次缺口及待核项目，两个窗口重叠，不得相加。"
    "可用资金含满足条件的赎回和收回款，未扣支出。现金预测从自由现金出发，按已知收支日计算，不假设主动赎回。"
    "月报复盘要比较实际提供的月末、当前估值和最近确认月报，分清资产、负债、现金各自的变化。"
    "结合变化来源解释可归因的部分，单列待解释差额，不能将差额当作投资收益。"
    "缺月不补零，注意合并范围、延迟报价和待复核状态。余额变化不等于投资收益，不推断交易原因。"
    "若无月报或某部分不适用，明确说明并继续其余分析。最后按紧迫度列出可核对的具体事项及依据。"
    "标明截至日期和单位。仅比例时严格使用相对值和百分比，不得还原、猜测或虚构金额。"
    "null 表示不适用或无法计算。不得编造数据、索要凭证或密钥、提供买卖指令或生成链接。"
)


class AnalysisSession:
    """Only one outgoing request per login at a time. Never retain its content or key."""

    def __init__(self):
        self.running = False
        self.recent = {}
        self.revision = 0

    def begin(self, vault, data, operation, *, offline, market):
        check(vault.root, "演示账本无法调用 AI 服务，请登录正式用户", 409)
        check(not self.running, "上一条 AI 请求仍在进行，请稍后再试", 409)
        if operation == "analyze":
            check(
                set(data) == {"requestId", "provider", "mode", "scope", "rev", "market", "on", "version"},
                "请从 AI 分析页面生成分析",
            )
            request_id = data["requestId"]
            check(
                isinstance(request_id, str) and re.fullmatch(r"[A-Za-z0-9_-]{16,64}", request_id),
                "请求编号无效",
            )
            check(request_id not in self.recent, "这次分析已发送，请勿重复提交", 409)
            check(
                vault.ledger.rev == data["rev"] and today() == data["on"],
                "账本有更新，请刷新后再生成分析",
                409,
            )
            check(market == data["market"], "行情已变化，请刷新后再生成分析", 409)
            settings = ai_settings.read(vault)
            check(
                settings["version"] == data["version"] and settings["active"] == data["provider"],
                "AI 设置已更新，请核对后重新生成分析",
                409,
            )
        else:
            check(operation in ("models", "test"), "未知 AI 操作")
            settings = ai_settings.draft(vault, data, require_model=operation == "test")

        provider = settings["active"]
        item = settings["providers"][provider]
        check(ai_settings.can_connect(item), "请填写 API 密钥。本机服务可留空。")
        if offline:
            check(
                httpx.URL(item["url"]).host in ("127.0.0.1", "::1"),
                "当前为离线模式，仅可连接本机回环地址",
                409,
            )

        body = header = None
        if operation == "test":
            body = ai_provider.body_for(
                provider, item, "只回答连接测试，不生成其他信息。", "请只回复「连接正常」。", test=True
            )
        elif operation == "analyze":
            check(ai_settings.ready(item), "请先在 AI 设置中填写模型 ID")
            summary = ai_analysis.summarize(vault.ledger, data["scope"], data["mode"])
            check(summary["当前估值日期"] == data["on"], "日期已变化，请刷新后再生成分析", 409)
            body = ai_provider.body_for(provider, item, INSTRUCTIONS, dump(summary))
            header = ai_reports.metadata(vault.ledger, data, item["model"])
            self.recent[request_id] = None
            if len(self.recent) > 128:
                self.recent.pop(next(iter(self.recent)))
        self.running = True
        return item, body, header
