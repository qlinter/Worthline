"""Only verified SDK bytes enter the Windows application bundle."""

import hashlib
from io import BytesIO

import pytest

from tools import build_webview


def test_sdk_cache_is_pinned_and_checks_every_read(tmp_path, monkeypatch):
    data = b"stand-in package"
    monkeypatch.setattr(build_webview, "SHA256", hashlib.sha256(data).hexdigest())
    requests = []

    def fetch(url, timeout):
        assert url.startswith("https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/")
        requests.append(url)
        return BytesIO(data)

    monkeypatch.setattr(build_webview, "urlopen", fetch)
    cache = tmp_path / "缓存"
    package = build_webview.sdk(cache)
    assert package.read_bytes() == data
    assert build_webview.sdk(cache) == package and len(requests) == 1
    package.write_bytes(b"corrupt")
    monkeypatch.setattr(build_webview, "urlopen", lambda *a, **k: BytesIO(b"unexpected update"))
    with pytest.raises(ValueError, match="校验失败"):
        build_webview.sdk(cache)
    assert package.read_bytes() == b"corrupt"
    monkeypatch.setattr(build_webview, "urlopen", fetch)
    assert build_webview.sdk(cache).read_bytes() == data and len(requests) == 2
