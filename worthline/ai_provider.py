"""Single, bounded provider request. No redirects, tools, retries or automatic calls."""

import asyncio
import json
import re
import urllib.request as network

import httpx

from .ai_settings import PRESETS, endpoint, valid_model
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


# Only stable codes map to user-visible explanations. Never display a remote error message.
OPENAI_ERRORS = {
    "model_not_found": "当前密钥无法使用此模型，请在 AI 设置中读取模型并重新选择",
    "invalid_api_key": "OpenAI API 密钥无效，请在 AI 设置中重新填写",
    "insufficient_quota": "OpenAI API 额度不足，请核对项目用量和账单",
    "api_key_spend_limit_exceeded": "已达到 OpenAI API 密钥的支出上限",
    "rate_limit_exceeded": "OpenAI 请求过于频繁，请稍后再试",
    "unsupported_country_region_territory": "OpenAI 不支持当前所在地区",
}
# The models endpoint also lists speech, image, embedding and other non-text APIs.
NON_TEXT_MODEL = re.compile(
    r"^(?:dall-e|whisper|tts|sora|text-embedding|(?:text-|omni-)?moderation|babbage|davinci)(?:-|$)"
    r"|(?:^|-)(?:realtime|audio|image|transcribe|tts|embedding|instruct)(?:-|$)",
    re.I,
)


def _openai_proxy():
    """Resolve the HTTPS route on each action, respecting explicit exclusions."""
    host = "api.openai.com"
    env = network.getproxies_environment()
    if network.proxy_bypass_environment(host, env):
        return None
    proxy = env.get("https") or env.get("all")
    if not proxy:
        # A lone NO_PROXY makes urllib.getproxies() skip the Windows registry entirely.
        if hasattr(network, "getproxies_registry"):
            if network.proxy_bypass_registry(host):
                return None
            proxy = network.getproxies_registry().get("https")
        elif not network.proxy_bypass(host):
            proxy = network.getproxies().get("https")
    if not proxy:
        return None
    if "://" not in proxy:
        proxy = "http://" + proxy
    check(
        proxy.startswith(("http://", "https://")), "OpenAI 需要 HTTP 或 HTTPS 代理，请检查代理设置", 502
    )
    return proxy


def _provider_error(status, data):
    message = ERRORS.get(status, "服务未成功响应，请核对地址或稍后再试")
    if data:
        try:
            error = json.loads(data)["error"]
            message = OPENAI_ERRORS.get(error.get("code") or error.get("type"), message)
        except (KeyError, ValueError, TypeError, AttributeError, RecursionError):
            pass
    return Issue(f"{message}（HTTP {status}）", 502)


def body_for(provider, item, instructions, text, *, test=False):
    model = item["model"]
    limit = 512 if test else 4800
    if item["protocol"] == "responses":
        body = dict(
            model=model, instructions=instructions, input=text, store=False, max_output_tokens=limit
        )
        if provider == "openai" and model == PRESETS["openai"][2]:
            # The output budget includes reasoning. Keep the probe short and leave room for the report.
            body["reasoning"] = {"effort": "none" if test else "low"}
        return body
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
            if (
                response.get("status") == "incomplete"
                and (response.get("incomplete_details") or {}).get("reason") == "max_output_tokens"
            ):
                raise Issue("已连接，模型达到输出上限，未返回完整内容。请尝试其他模型", 502)
            check(
                response.get("status", "completed") == "completed",
                "回复未完成，请检查模型或输出限制",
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
                "回复未完成，请检查模型或输出限制",
                502,
            )
            text = choice["message"]["content"]
        if isinstance(text, str) and text.strip():
            check(len(text) <= 32000, "服务返回的内容过长，已停止显示", 502)
            return text.strip()
    except (ValueError, KeyError, TypeError, AttributeError, IndexError, RecursionError):
        pass
    raise Issue("没有收到有效回复，请检查接口格式或模型", 502)


async def _request(item, method, url, **kwargs):
    headers = {"Accept": "application/json", "Accept-Encoding": "identity"}
    if item["key"]:
        headers["Authorization"] = "Bearer " + item["key"]
    openai = item["url"] == PRESETS["openai"][0]
    try:
        async with asyncio.timeout(DEADLINE):
            # Never proxy loopback requests or change the network path for other services.
            proxy = await asyncio.to_thread(_openai_proxy) if openai else None
            async with httpx.AsyncClient(
                proxy=proxy,
                timeout=httpx.Timeout(75, connect=10),
                follow_redirects=False,
                trust_env=False,
            ) as client:
                async with client.stream(method, url, headers=headers, **kwargs) as reply:
                    if method == "GET" and reply.status_code in (404, 405, 501):
                        raise Issue("服务不支持读取模型，请手动填写模型 ID", 502)
                    data = bytearray()
                    if reply.is_success or (openai and 400 <= reply.status_code < 500):
                        async for chunk in reply.aiter_bytes():
                            check(len(data) + len(chunk) <= LIMIT, "服务响应过大，已停止读取", 502)
                            data.extend(chunk)
                    if not reply.is_success:
                        raise _provider_error(reply.status_code, data)
    except httpx.ProxyError:
        raise Issue("无法通过代理连接 OpenAI，请检查系统代理或 HTTPS_PROXY", 502) from None
    except httpx.ConnectTimeout:
        message = "OpenAI 连接超时，请检查网络和系统代理" if openai else "连接超时，请检查服务地址和网络"
        raise Issue(message, 504) from None
    except (TimeoutError, httpx.TimeoutException):
        raise Issue("请求超时，未自动重试。服务可能已处理该请求，请先核对用量", 504) from None
    except (OSError, httpx.HTTPError, httpx.InvalidURL, ValueError):
        raise Issue("无法连接 AI 服务，请检查地址、网络和证书", 502) from None
    return data


async def complete(item, body):
    data = await _request(item, "POST", endpoint(item), json=body)
    # Do not expose provider error bodies or a credential reflected by an endpoint.
    text = _extract(data, item["protocol"])
    if item["key"] and item["key"] in text:
        raise Issue("服务响应含密钥，已阻止显示，请更换密钥并检查服务地址", 502)
    return text


async def list_models(item):
    """Return only selectable IDs, never raw provider descriptions or error payloads."""
    raw = await _request(item, "GET", item["url"] + "/models")
    try:
        response = json.loads(raw)
        rows = response.get("data", response.get("models"))
    except (ValueError, AttributeError, RecursionError):
        rows = None
    check(isinstance(rows, list), "无法读取模型列表，请手动填写模型 ID", 502)
    models = set()
    for row in rows:
        name = row.get("id", row.get("name")) if isinstance(row, dict) else row
        if not valid_model(name, item["key"]):
            continue
        if item["url"] == PRESETS["openai"][0] and NON_TEXT_MODEL.search(name):
            continue
        models.add(name)
    check(models, "没有可用的模型列表，请手动填写模型 ID", 502)
    return sorted(models, key=lambda s: (s.casefold(), s))
