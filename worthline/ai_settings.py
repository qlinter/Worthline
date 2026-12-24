"""Per-login provider settings, separate from the ledger, reports and backups."""

import base64
import json
import re

import httpx
from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from .common import Issue, check, dump, string, uid
from .store import atomic_write

SETTINGS = "ai-settings.wla"
PRESETS = {
    "openai": ("https://api.openai.com/v1", "responses", "gpt-6-luna"),
    "deepseek": ("https://api.deepseek.com", "chat", "deepseek-flash"),
    "custom": ("", "chat", ""),
}
PATHS = {"responses": "/responses", "chat": "/chat/completions"}
LOCAL = ("127.0.0.1", "::1", "localhost")


def defaults():
    return {
        "active": "openai",
        "version": "",
        "providers": {
            name: dict(url=url, protocol=protocol, model=model, key="")
            for name, (url, protocol, model) in PRESETS.items()
        },
    }


def _cipher(vault):
    # Use a purpose-specific subkey, never the vault encryption key directly.
    key = HKDF(
        algorithm=hashes.SHA256(), length=32, salt=vault.salt, info=b"Worthline/AI/settings/v1"
    ).derive(vault.key)
    return Fernet(base64.urlsafe_b64encode(key))


def _path(vault):
    path = vault.root / SETTINGS
    check(path.resolve() == path.absolute() and not path.is_symlink(), "AI 配置路径异常", 409)
    return path


def read(vault):
    if not vault.root:
        return defaults()
    path = _path(vault)
    if not path.exists():
        return defaults()
    check(path.is_file() and path.stat().st_size <= 65536, "AI 配置文件异常", 409)
    try:
        return json.loads(_cipher(vault).decrypt(path.read_bytes()))
    except (InvalidToken, ValueError):
        # A backup restored with a different login key cannot unlock the old settings.
        return {**defaults(), "reset": True}


def normalize_url(value, protocol):
    raw = string(value, "服务地址", 512)
    check(protocol in PATHS, "请选择接口格式")
    check(
        raw.isascii() and re.fullmatch(r"https?://[a-zA-Z0-9.\-:\[\]]+(?:/[a-zA-Z0-9._~/-]*)?", raw),
        "请填写不含用户名、密钥、参数或片段的服务地址",
    )
    try:
        url = httpx.URL(raw)
        check(url.host and (url.port is None or 1 <= url.port <= 65535), "请检查服务地址和端口")
    except (httpx.InvalidURL, ValueError):
        raise Issue("请检查服务地址") from None
    check(url.scheme == "https" or url.host in LOCAL, "远程服务必须使用 HTTPS，本机回环地址可用 HTTP")
    address = str(url).rstrip("/")
    for suffix in PATHS.values():
        if address.endswith(suffix):
            check(suffix == PATHS[protocol], "服务地址与所选接口格式不符")
            address = address.removesuffix(suffix)
            break
    return address


def endpoint(item):
    return item["url"] + PATHS[item["protocol"]] if item["url"] else ""


def can_connect(item):
    return bool(item["url"] and (item["key"] or httpx.URL(item["url"]).host in LOCAL))


def ready(item):
    return valid_model(item["model"], item["key"]) and can_connect(item)


def valid_model(value, key):
    # A model ID is displayed and retained in reports. Reject reflected credentials.
    return (
        isinstance(value, str)
        and bool(re.fullmatch(r"[A-Za-z0-9_./:@+-]{1,128}", value))
        and not (key and key in value)
    )


def public(settings):
    return {
        "active": settings["active"],
        "version": settings["version"],
        "reset": settings.get("reset", False),
        "providers": {
            name: dict(
                url=item["url"],
                protocol=item["protocol"],
                model=item["model"] if valid_model(item["model"], item["key"]) else "",
                defaultModel=PRESETS[name][2],
                keySet=bool(item["key"]),
                ready=ready(item),
            )
            for name, item in settings["providers"].items()
        },
    }


def draft(vault, data, *, require_model=True):
    """Validate current form values without persisting or exposing the saved credential."""
    check(vault.root, "请登录正式用户后设置 AI 服务")
    settings = read(vault)
    check(data.get("version") == settings["version"], "服务配置已更新，请重新打开设置", 409)
    check(not settings.get("reset") or data.get("reset") is True, "请先确认重置原有 AI 配置", 409)
    name = data["provider"]
    check(name in PRESETS, "请选择 AI 服务")
    previous = settings["providers"][name]
    url, protocol, _ = PRESETS[name]
    if name == "custom":
        protocol = data["protocol"]
        url = normalize_url(data["url"], protocol)
    else:
        check(
            data.get("url", url) == url and data.get("protocol", protocol) == protocol,
            "内置服务地址不可更改",
        )
    model = ""
    if require_model:
        model = string(data.get("model", ""), "模型名称", 128)
    entered = string(data.get("key", ""), "API 密钥", 2048, True)
    check(not entered or re.fullmatch(r"[!-~]+", entered), "密钥不能含空格或换行")
    clear = data.get("clear") is True
    check(not (clear and entered), "请勿同时填写和清除密钥")
    if previous["key"] and url != previous["url"]:
        check(entered or clear, "服务地址已变化，请重新输入或清除旧密钥")
    item = dict(
        url=url,
        protocol=protocol,
        model=model,
        key="" if clear else entered or previous["key"],
    )
    if require_model:
        check(valid_model(model, item["key"]), "请填写服务支持的模型 ID，勿填入密钥")
    settings["providers"][name] = item
    settings["active"] = name
    return settings


def save(vault, data):
    settings = draft(vault, data)
    settings["version"] = uid()
    settings.pop("reset", None)
    atomic_write(_path(vault), _cipher(vault).encrypt(dump(settings).encode()))
    return public(settings)
