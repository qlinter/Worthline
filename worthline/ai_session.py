"""Explicit user actions only. No ledger data in model discovery or connection tests."""

import re
from hashlib import sha256

import httpx

from . import ai_analysis, ai_labels, ai_provider, ai_reports, ai_settings
from .common import check, dump, today, uid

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


EN_INSTRUCTIONS = (
    "Write a read-only Worthline report in English from the supplied aggregates only. "
    "Lead with two or three key findings, then use headings Portfolio, Cash flow, Review and Checks. "
    "Assess net worth, leverage, concentration, denominations, regions, liquidity, restrictions "
    "and data quality. Compare overlapping 30/90-day cash forecasts in a Markdown table, including "
    "inflows, outflows, coverage, low points and shortfalls. Do not add overlapping windows. "
    "Available funds include optional redemptions before expenses. Base forecasts do not. "
    "Compare actual confirmed month ends and current valuations. Separate scope changes, asset, debt, "
    "cash and FX effects from unexplained differences. Changes in net worth are not investment returns. "
    "Respect missing months, stale quotes, changes in consolidation and review flags. "
    "When supplied, explain shifts in allocation and treat stress scenarios as hypothetical. "
    "Identify simulated impacts only by their supplied rank. Do not infer real account names. "
    "State date and units. For normalized data never infer actual amounts. Null means not applicable "
    "or unknown. Avoid trade instructions, links, HTML, code and requests for credentials. "
    "End with a short numbered list of checks in priority order."
)


def _instructions(request):
    if request.get("language") == "en":
        return EN_INSTRUCTIONS
    if request.get("extended") or "scenario" in request:
        return (
            INSTRUCTIONS
            + "如有配置占比和风险指标，请分析变化。情景模拟仅是假设，按匿名序号解释影响，不猜测账户身份。"
        )
    return INSTRUCTIONS


def _fingerprint(request, summary):
    # The user can select a private institution in a local simulation. Do not
    # retain the selection in the pending preview or pass it to the provider.
    return sha256(dump([request, summary]).encode()).digest()


class AnalysisSession:
    """Only one outgoing request per login at a time. Never retain its content or key."""

    def __init__(self):
        self.running = False
        self.recent = {}
        self.pending = None
        self.revision = 0

    @staticmethod
    def _service(settings, offline):
        item = settings["providers"][settings["active"]]
        check(ai_settings.can_connect(item), "请填写 API 密钥。本机服务可留空。")
        if offline:
            check(
                httpx.URL(item["url"]).host in ("127.0.0.1", "::1"),
                "当前为离线模式，仅可连接本机回环地址",
                409,
            )
        return item

    def _analysis(self, vault, request, offline, market):
        check(vault.root, "演示账本无法调用 AI 服务，请登录正式用户", 409)
        check(not self.running, "上一条 AI 请求仍在进行，请稍后再试", 409)
        check(
            set(request) - {"language", "extended", "scenario"}
            == {"requestId", "provider", "mode", "scope", "rev", "market", "on", "version", "months"},
            "请先预览本次分析",
        )
        check(
            request.get("language", "zh") in ("zh", "en")
            and type(request.get("extended", False)) is bool,
            "请检查分析选项",
        )
        check("scenario" not in request or isinstance(request["scenario"], dict), "请检查模拟条件")
        request_id = request["requestId"]
        check(
            isinstance(request_id, str) and re.fullmatch(r"[A-Za-z0-9_-]{16,64}", request_id),
            "请求编号无效",
        )
        check(request_id not in self.recent, "这次分析已发送，请勿重复提交", 409)
        check(
            vault.ledger.rev == request["rev"] and today() == request["on"],
            "账本有更新，请重新预览",
            409,
        )
        check(market == request["market"], "行情已变化，请重新预览", 409)
        settings = ai_settings.read(vault)
        check(
            settings["version"] == request["version"] and settings["active"] == request["provider"],
            "AI 设置已更新，请重新预览",
            409,
        )
        item = self._service(settings, offline)
        check(ai_settings.ready(item), "请先在 AI 设置中填写模型 ID")
        summary = ai_analysis.summarize(
            vault.ledger,
            request["scope"],
            request["mode"],
            months=request["months"],
            extended=request.get("extended", False),
            scenario=request.get("scenario"),
        )
        check(summary["当前估值日期"] == request["on"], "日期已变化，请重新预览", 409)
        return item, ai_labels.english(summary) if request.get("language") == "en" else summary

    def preview(self, vault, data, *, offline, market):
        _, summary = self._analysis(vault, data, offline, market)
        token = uid()
        # Only metadata and a fingerprint live in this login, not the summary or key.
        self.pending = (token, _fingerprint(data, summary))
        return dict(previewId=token, summary=summary, instructions=_instructions(data))

    def discard(self, token):
        check(isinstance(token, str) and token, "缺少预览编号")
        if self.pending and self.pending[0] == token:
            self.pending = None

    def begin(self, vault, data, operation, *, offline, market):
        body = header = None
        if operation == "analyze":
            request = {k: v for k, v in data.items() if k not in ("previewId", "confirm")}
            item, summary = self._analysis(vault, request, offline, market)
            check(data.get("confirm") is True, "请确认发送本次预览")
            prompt = dump(summary)
            check(
                self.pending == (data.get("previewId"), _fingerprint(request, summary)),
                "预览已失效或内容发生变化，请重新预览",
                409,
            )
            body = ai_provider.body_for(data["provider"], item, _instructions(request), prompt)
            reports = ai_labels.LABELS["已确认月报"] if request.get("language") == "en" else "已确认月报"
            header = ai_reports.metadata(
                vault.ledger, request, item["model"], months=len(summary[reports])
            )
            self.pending = None
            self.recent[data["requestId"]] = None
            if len(self.recent) > 128:
                self.recent.pop(next(iter(self.recent)))
        else:
            check(vault.root, "演示账本无法调用 AI 服务，请登录正式用户", 409)
            check(not self.running, "上一条 AI 请求仍在进行，请稍后再试", 409)
            check(operation in ("models", "test"), "未知 AI 操作")
            settings = ai_settings.draft(vault, data, require_model=operation == "test")
            item = self._service(settings, offline)
            if operation == "test":
                body = ai_provider.body_for(
                    settings["active"],
                    item,
                    "只回答连接测试，不生成其他信息。",
                    "请只回复「连接正常」。",
                    test=True,
                )
        self.running = True
        return item, body, header
