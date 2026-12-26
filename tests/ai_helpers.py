"""Disposable AI profiles and synthetic account data shared by API tests."""

import pytest
from local_api import client, sign_in

from worthline import ledger
from worthline.common import today, uid

USER = "测试-AI"
PW = "synthetic-password"
CREDENTIAL = "test-credential-unused"
ADDRESS = "http://127.0.0.1:11434/v1"
SETTINGS = "/api/ai/settings"
PROBE = "/api/ai/test"
MODELS = "/api/ai/models"
SEND = "/api/ai/analyze"
PREVIEW = "/api/ai/preview"
DISCARD = "/api/ai/discard"
ARCHIVE = "/api/ai/reports"


@pytest.fixture(name="http")
def ai_client(tmp_path):
    with client(tmp_path) as http:
        sign_in(http, USER, PW)
        yield http


def config(http, **extra):
    response = http.post(SETTINGS, json=form(http, **extra))
    assert response.status_code == 200, response.text
    return response.json()


def position(b, name="户名-私密", category="活期", value="12345.67", **extra):
    return ledger.position(
        b,
        dict(
            name=name,
            value=value,
            category=category,
            unit="CNY",
            institution="机构-私密",
            note="备注-私密",
            basis="依据-私密",
            on=today(),
        )
        | extra,
    )


def analysis_options(http, **extra):
    runtime = http.app.state.runtime
    settings = http.get(SETTINGS).json()
    return (
        dict(
            requestId=uid(),
            scope="main",
            mode="ratio",
            months=6,
            provider=settings["active"],
            version=settings["version"],
            rev=runtime.vault.ledger.rev,
            market=runtime.market_rev,
            on=today(),
        )
        | extra
    )


def analysis_request(http, **extra):
    params = analysis_options(http, **extra)
    preview = http.post(PREVIEW, json=params)
    assert preview.is_success, preview.text
    return dict(params, confirm=True, previewId=preview.json()["previewId"])


def form(http, **extra):
    return (
        dict(
            version=http.get(SETTINGS).json()["version"],
            provider="custom",
            url=ADDRESS,
            protocol="chat",
            model="synthetic",
        )
        | extra
    )
