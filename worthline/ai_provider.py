"""Single, bounded provider request. No redirects, tools, retries or automatic calls."""

import asyncio
import json

import httpx

from .ai_settings import endpoint
from .common import Issue, check

LIMIT = 512 * 1024
DEADLINE = 90
ERRORS = {
    400: "服务不接受请求，请核对模型和接口格式",
    401: "认证失败，请检查当前服务的 API 密钥",
    402: "服务额度不足，请检查用量或账单",
    403: "服务拒绝访问，请检查密钥权限和模型权限",
    404: "未找到接口或模型，请检查服务地址与模型 ID",
    422: "请求参数不被支持，请核对模型和接口格式",
    429: "服务限流或额度不足，请检查用量后再试",
}


def body_for(provider, item, instructions, text, *, test=False):
    model = item["model"]
    limit = 512 if test else 3000
    if item["protocol"] == "responses":
        return dict(
            model=model, instructions=instructions, input=text, store=False, max_output_tokens=limit
        )
    body = dict(
        model=model,
        messages=[dict(role="system", content=instructions), dict(role="user", content=text)],
        stream=False,
        max_tokens=limit,
    )
    if provider == "deepseek":
        body["thinking"] = {"type": "disabled"}
    return body


def _extract(raw, protocol):
    try:
        response = json.loads(raw)
        if protocol == "responses":
            check(
                response.get("status", "completed") == "completed",
                "分析未完成，请调整模型或缩短问题",
                502,
            )
            text = "\n".join(
                part["text"]
                for message in response["output"]
                if message.get("type") == "message"
                for part in message["content"]
                if part.get("type") == "output_text"
            )
        else:
            choice = response["choices"][0]
            check(
                choice.get("finish_reason", "stop") in ("stop", None),
                "分析未完成，请调整模型或缩短问题",
                502,
            )
            text = choice["message"]["content"]
        if isinstance(text, str) and text.strip():
            check(len(text) <= 32000, "服务返回的内容过长，请缩短问题", 502)
            return text.strip()
    except (ValueError, KeyError, TypeError, AttributeError, IndexError, RecursionError):
        pass
    raise Issue("没有收到可用的分析文本，请检查接口格式或模型", 502)


async def complete(item, body):
    headers = {"Accept": "application/json", "Accept-Encoding": "identity"}
    if item["key"]:
        headers["Authorization"] = "Bearer " + item["key"]
    try:
        async with asyncio.timeout(DEADLINE):
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(75, connect=10),
                follow_redirects=False,
                trust_env=False,
            ) as client:
                async with client.stream("POST", endpoint(item), headers=headers, json=body) as reply:
                    check(
                        reply.is_success,
                        ERRORS.get(reply.status_code, "服务未成功响应，请核对地址或稍后再试"),
                        502,
                    )
                    data = bytearray()
                    async for chunk in reply.aiter_bytes():
                        check(len(data) + len(chunk) <= LIMIT, "服务响应过大，已停止读取", 502)
                        data.extend(chunk)
    except (TimeoutError, httpx.TimeoutException):
        raise Issue("分析超时，未自动重试。服务可能已处理该请求，请先核对用量", 504) from None
    except (OSError, httpx.HTTPError, httpx.InvalidURL, ValueError):
        raise Issue("无法连接 AI 服务，请检查地址、网络和证书", 502) from None
    # Do not expose provider error bodies or a credential reflected by an endpoint.
    text = _extract(data, item["protocol"])
    if item["key"] and item["key"] in text:
        raise Issue("服务响应含密钥，已阻止显示，请更换密钥并检查服务地址", 502)
    return text
