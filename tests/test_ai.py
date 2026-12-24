"""Synthetic profiles only. AI transports are local mocks and never contact a public API."""

import asyncio
import json
import time
from datetime import date, timedelta

import httpx
import pytest
from local_api import client, sign_in

from worthline import ai_analysis, ai_provider, ai_settings, books, ledger, reports
from worthline.common import Issue, today

USER = "测试-AI"
PW = "synthetic-password"
CREDENTIAL = "test-credential-unused"
ADDRESS = "http://127.0.0.1:11434/v1"
SETTINGS = "/api/ai/settings"
PREVIEW = "/api/ai/preview"
SEND = "/api/ai/analyze"


@pytest.fixture
def http(tmp_path):
    with client(tmp_path) as http:
        sign_in(http, USER, PW)
        yield http


def config(http, **extra):
    data = dict(
        version=http.get(SETTINGS).json()["version"],
        provider="custom",
        url=ADDRESS,
        model="synthetic",
        protocol="chat",
    )
    response = http.post(SETTINGS, json=data | extra)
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


def preview(http, **extra):
    settings = http.get(SETTINGS).json()
    data = dict(
        topic="overview",
        scope="main",
        mode="ratio",
        provider=settings["active"],
        rev=http.app.state.runtime.vault.ledger.rev,
        on=today(),
        version=settings["version"],
    )
    response = http.post(PREVIEW, json=data | extra)
    assert response.status_code == 200, response.text
    return response.json()


def test_settings_are_local_per_user_and_not_in_backups(http, tmp_path):
    initial = http.get(SETTINGS).json()
    assert set(initial["providers"]) == {"openai", "deepseek", "custom"}
    assert initial["providers"]["openai"]["protocol"] == "responses"
    assert initial["providers"]["deepseek"]["model"] == "deepseek-flash"
    v = http.app.state.runtime.vault
    image = v.ledger.db.serialize()
    saved = config(http, key=CREDENTIAL, model="local-model:13b")
    assert saved["providers"]["custom"]["keySet"] and CREDENTIAL not in str(saved)
    assert CREDENTIAL not in http.get(SETTINGS).text
    assert CREDENTIAL not in http.get("/api/state").text
    assert CREDENTIAL.encode() not in (tmp_path / ai_settings.SETTINGS).read_bytes()
    assert v.ledger.db.serialize() == image and v.ledger.rev == 0
    assert http.post(SETTINGS, json={"provider": "custom", "version": ""}).status_code == 409
    assert config(http, key="")["providers"]["custom"]["keySet"]
    assert http.post("/api/lock", json={}).is_success
    assert http.get(SETTINGS).status_code == 401
    assert http.post(PREVIEW, json={}).status_code == 401
    assert http.post(SEND, json={}).status_code == 401
    sign_in(http, "另一位测试者", PW)
    assert http.get(SETTINGS).json() == initial
    http.post("/api/lock", json={})
    sign_in(http, USER, PW, "unlock")
    assert http.get(SETTINGS).json()["providers"]["custom"]["keySet"]
    assert not config(http, clear=True)["providers"]["custom"]["keySet"]


def test_credentials_cannot_travel_to_a_changed_url_or_different_provider(http):
    first = config(http, key=CREDENTIAL, url=ADDRESS + "/chat/completions/")
    assert first["providers"]["custom"]["url"] == ADDRESS
    change = dict(provider="custom", url="https://example.invalid/v1", model="local", protocol="chat")
    assert http.post(SETTINGS, json=change | {"version": first["version"]}).status_code == 422
    assert (
        http.post(
            SETTINGS, json={**change, "provider": "openai", "version": first["version"]}
        ).status_code
        == 422
    )
    updated = config(http, **change, clear=True)
    assert not updated["providers"]["custom"]["ready"]
    assert not any(row["keySet"] for row in updated["providers"].values())
    assert config(http, **change, key="replacement")["providers"]["custom"]["ready"]
    item = ai_settings.read(http.app.state.runtime.vault)["providers"]["custom"]
    assert item["key"] == "replacement"
    assert ai_settings.endpoint(item) == "https://example.invalid/v1/chat/completions"


@pytest.mark.parametrize(
    "url",
    [
        "http://example.invalid/",
        "file:///C:/credentials",
        "https://user:pw@example.invalid",
        "https://example.invalid?key=secret",
        "https://example.invalid#section",
        "http://localhost.example.invalid",
        "http://127.0.0.1:70000",
        "https://example.invalid/v1/responses",
        "http://127.0.0.1\\@example.invalid",
        "https://example.invalid\nx:yes",
    ],
)
def test_reject_unsafe_or_mismatched_custom_url(url):
    with pytest.raises(Issue):
        ai_settings.normalize_url(url, "chat")


def test_unreadable_settings_require_explicit_reset(http, tmp_path):
    path = tmp_path / ai_settings.SETTINGS
    path.write_bytes(b"damaged")
    assert http.get(SETTINGS).json()["reset"]
    assert http.post(SETTINGS, json={"version": ""}).status_code == 409
    assert path.read_bytes() == b"damaged"
    assert not config(http, reset=True)["reset"]


def test_summary_uses_only_allowed_aggregates_and_excludes_unselected_books(http):
    v = http.app.state.runtime.vault
    with v.change() as b:
        other = books.manage(b, dict(name="外部账本-私密", included=False))["id"]
        position(b, book=other, value="332244.77")
        custom = ledger.manage_category(b, dict(name="分类-私密", base="活期"))
        position(b, categoryKey=custom)
        position(b, "到期-私密", "借款", "123.45", due=today())
        b.put("evidence", dict(name="附件-私密", position="secret-id"))
    config(http)
    ratio = preview(http)
    assert ratio["ticket"] and "12345" not in str(ratio) and "私密" not in str(ratio)
    assert "100.00" in str(ratio) and "99.00" in str(ratio)
    assert ratio["display"]["summary"]["按流动性分组的资产"] == {"即时资金": "100.00"}
    for scope in ("main", "family"):
        for topic in ("overview", "cash"):
            packet = preview(http, topic=topic, scope=scope, mode="amount", question="需要核对什么？")
            body = str(packet["body"])
            display = packet["display"]
            expected = json.dumps(display["summary"], ensure_ascii=False, indent=2)
            assert packet["body"]["messages"][1]["content"] == (
                display["focus"] + "\n" + expected + "\n补充问题：" + display["question"]
            )
            assert "12345.67" in body and "12222.22" in body and "需要核对什么" in body
            assert "私密" not in body and "332244" not in body and "secret-id" not in body
            assert ("未来90天" in body) == (topic == "cash")
    assert v.ledger.rev == 1


def test_missing_prices_empty_data_and_no_month_never_sent_as_zero(http):
    v = http.app.state.runtime.vault
    with pytest.raises(Issue, match="没有可分析"):
        ai_analysis.summarize(v.ledger, "main", "overview", "ratio")
    with v.change() as b:
        position(b, unit="USD")
    with pytest.raises(Issue, match="缺少报价"):
        ai_analysis.summarize(v.ledger, "main", "cash", "amount")
    with pytest.raises(Issue):
        ai_analysis.summarize(v.ledger, "bad", "overview", "amount")


def test_latest_six_confirmed_months_only_without_report_notes(http):
    v = http.app.state.runtime.vault
    with v.change() as b:
        position(b, on="2020-01-01")
        with pytest.raises(Issue, match="没有已确认月报"):
            ai_analysis.summarize(b, "main", "history", "amount")
        for n in range(8):
            on = (date(2021, 2 + n, 1) - timedelta(days=1)).isoformat()
            view = ledger.valuation(b, on, "main")
            key = reports.period_key("main", on, "month")
            saved = reports.record_snapshot(b, view, key, "month", [], [], "月报-私密", "")
            if n == 7:
                reports.record_snapshot(b, view, key, "month", [saved], [], "说明-私密", "修订原因-私密")
    result = ai_analysis.summarize(v.ledger, "main", "history", "ratio")
    assert "私密" not in str(result) and "12345" not in str(result)
    records = result["已确认月报"]
    assert (
        len(records) == 6 and records[0]["日期"] == "2021-03-31" and records[-1]["日期"] == "2021-08-31"
    )


def test_preview_then_explicit_confirmation_only_once(http, monkeypatch):
    calls = []

    async def complete(item, body):
        calls.append(body)
        return "模拟答复"

    monkeypatch.setattr(ai_provider, "complete", complete)
    state = http.app.state.runtime
    with state.vault.change() as b:
        position(b)
    config(http)
    draft = preview(http, question="今天如何核对？")
    ticket = dict(ticket=draft["ticket"])
    assert http.post(SEND, json=ticket).status_code == 422
    assert http.post(SEND, json=dict(**ticket, confirm=1)).status_code == 422
    assert http.post(SEND, json=dict(**ticket, confirm=True, url=ADDRESS + "/other")).status_code == 422
    assert not calls
    confirmed = dict(**ticket, confirm=True)
    assert http.post(SEND, json=confirmed).json() == {"text": "模拟答复"}
    assert http.post(SEND, json=confirmed).status_code == 409
    assert calls == [draft["body"]] and state.vault.ledger.rev == 1


def test_discarded_preview_cannot_be_reused(http, monkeypatch):
    async def reject(*args):
        pytest.fail("cancelled preview must not be sent")

    monkeypatch.setattr(ai_provider, "complete", reject)
    config(http)
    ticket = preview(http, topic="test")["ticket"]
    other = preview(http, topic="test")["ticket"]
    assert http.post("/api/ai/discard", json={"ticket": ticket}).is_success
    assert http.post(SEND, json={"ticket": ticket, "confirm": True}).status_code == 409
    assert list(http.app.state.runtime.ai.previews) == [other]


def test_stale_confirmation_and_lock_never_send(http, monkeypatch):
    state = http.app.state.runtime
    config(http)

    async def reject(*args):
        pytest.fail("stale analysis must not be sent")

    monkeypatch.setattr(ai_provider, "complete", reject)
    with state.vault.change() as b:
        position(b)

    def ticket():
        return dict(ticket=preview(http)["ticket"], confirm=True)

    changed = ticket()
    with state.vault.change() as b:
        position(b, "新账户")
    assert http.post(SEND, json=changed).status_code == 409
    old = ticket()
    config(http, model="second")
    assert http.post(SEND, json=old).status_code == 409
    expired = ticket()
    k = expired["ticket"]
    state.ai.previews[k] = (time.monotonic() - 301, *state.ai.previews[k][1:])
    assert http.post(SEND, json=expired).status_code == 409
    queued = ticket()
    state.ai.running = True
    assert http.post(SEND, json=queued).status_code == 409
    state.ai.running = False
    assert http.post("/api/lock", json={}).is_success
    sign_in(http, USER, PW, "unlock")
    assert http.post(SEND, json=queued).status_code == 409


def test_unchanged_revision_does_not_allow_changed_quotes(http):
    from worthline import pricing

    state = http.app.state.runtime
    config(http)
    with state.vault.change() as b:
        position(b, unit="USD")
        pricing.set_override(b, dict(symbol="USD", on=today(), price="7", reason="测试"))
    pending = preview(http, mode="amount")
    rev = state.vault.ledger.rev
    with state.vault.change(background=True) as b:
        pricing.set_override(b, dict(symbol="USD", on=today(), price="7.2", reason="更新"))
    assert state.vault.ledger.rev == rev
    result = http.post(SEND, json={"ticket": pending["ticket"], "confirm": True})
    assert result.status_code == 409 and "行情" in result.text


def test_demo_and_offline_cannot_send_external_requests(http):
    for service in ("openai", "deepseek"):
        url, protocol, model = ai_settings.PRESETS[service]
        config(http, provider=service, model=model, protocol=protocol, url=url, key=CREDENTIAL)
        packet = preview(http, topic="test", question="不应发送")
        assert not packet["ticket"] and "离线" in packet["blocked"]
        assert "不应发送" not in str(packet["body"]) and CREDENTIAL not in str(packet)
    http.post("/api/lock", json={})
    sign_in(http, "demo", PW, "demo")
    assert not http.get(SETTINGS).json()["providers"]["openai"]["keySet"]
    assert http.post(SETTINGS, json={"provider": "openai"}).status_code == 422
    assert "演示" in preview(http)["blocked"]


def test_lock_during_call_discards_reply_and_does_not_hold_ledger(http, monkeypatch):
    runtime = http.app.state.runtime
    config(http)

    async def complete(item, body):
        assert not runtime.lock._is_owned()
        with runtime.lock:
            runtime.end()
        return "不应返回的内容"

    monkeypatch.setattr(ai_provider, "complete", complete)
    reply = http.post(SEND, json=dict(ticket=preview(http, topic="test")["ticket"], confirm=True))
    assert reply.status_code == 401 and "不应返回" not in reply.text


def mocked_transport(monkeypatch, handler):
    original = httpx.AsyncClient

    def make_client(**kwargs):
        assert not kwargs["follow_redirects"] and not kwargs["trust_env"]
        return original(**kwargs, transport=httpx.MockTransport(handler))

    monkeypatch.setattr(ai_provider.httpx, "AsyncClient", make_client)


@pytest.mark.parametrize("provider", ["openai", "deepseek"])
def test_official_protocols_over_mock_transport(monkeypatch, provider):
    service = ai_settings.defaults()["providers"][provider]
    service["key"] = CREDENTIAL
    calls = []

    def handler(request):
        calls.append(request)
        assert request.headers["authorization"] == "Bearer " + CREDENTIAL
        body = json.loads(request.content)
        assert body["model"] == service["model"] and CREDENTIAL not in str(body)
        if provider == "openai":
            assert str(request.url) == "https://api.openai.com/v1/responses"
            assert body["store"] is False and body["instructions"] == "系统" and body["input"] == "提问"
            return httpx.Response(
                200,
                json={
                    "status": "completed",
                    "output": [
                        {"type": "reasoning", "summary": []},
                        {"type": "message", "content": [{"type": "output_text", "text": "模拟答复"}]},
                    ],
                },
            )
        assert str(request.url) == "https://api.deepseek.com/chat/completions"
        assert body["thinking"] == {"type": "disabled"}
        assert body["messages"] == [
            {"role": "system", "content": "系统"},
            {"role": "user", "content": "提问"},
        ]
        return httpx.Response(
            200, json={"choices": [{"message": {"content": "模拟答复", "reasoning_content": "隐藏"}}]}
        )

    mocked_transport(monkeypatch, handler)
    body = ai_provider.body_for(provider, service, "系统", "提问")
    assert asyncio.run(ai_provider.complete(service, body)) == "模拟答复"
    assert len(calls) == 1


@pytest.mark.parametrize(
    "status",
    [302, 400, 401, 402, 403, 404, 429, 500, "timeout", "invalid", "oversize", "echo", "refused"],
)
def test_errors_never_echo_payload_retry_or_redirect(monkeypatch, status):
    item = ai_settings.defaults()["providers"]["deepseek"]
    item["key"] = CREDENTIAL
    calls = []

    def handler(request):
        calls.append(request)
        if status == "timeout":
            raise httpx.ReadTimeout(CREDENTIAL)
        if status == "invalid":
            return httpx.Response(200, text=CREDENTIAL)
        if status == "oversize":
            return httpx.Response(200, content=b"x" * (ai_provider.LIMIT + 1))
        if status == "echo":
            return httpx.Response(200, json={"choices": [{"message": {"content": CREDENTIAL}}]})
        if status == "refused":
            return httpx.Response(
                200, json={"choices": [{"finish_reason": "length", "message": {"content": CREDENTIAL}}]}
            )
        return httpx.Response(status, text=CREDENTIAL, headers={"location": "https://example.invalid/"})

    mocked_transport(monkeypatch, handler)
    with pytest.raises(Issue) as error:
        asyncio.run(ai_provider.complete(item, {}))
    assert len(calls) == 1 and CREDENTIAL not in str(error.value)
    assert error.value.status == (504 if status == "timeout" else 502)
