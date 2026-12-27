"""Synthetic profiles only. AI transports are local mocks and never contact a public API."""

import asyncio
import json
from datetime import date, timedelta

import httpx
import pytest
from ai_helpers import (
    ADDRESS,
    ARCHIVE,
    CREDENTIAL,
    DISCARD,
    MODELS,
    PREVIEW,
    PROBE,
    PW,
    SEND,
    SETTINGS,
    USER,
    analysis_options,
    analysis_request,
    config,
    form,
    position,
)
from ai_helpers import ai_client as ai_client
from local_api import sign_in

from worthline import ai_analysis, ai_provider, ai_settings, books, insights, ledger, pricing, reports
from worthline.common import Issue, today


def test_settings_are_local_per_user_and_not_in_backups(http, tmp_path):
    initial = http.get(SETTINGS).json()
    assert set(initial["providers"]) == {"openai", "deepseek", "custom"}
    assert initial["providers"]["openai"]["protocol"] == "responses"
    assert initial["providers"]["deepseek"]["model"] == "deepseek-flash"
    v = http.app.state.runtime.vault
    image = v.ledger.db.serialize()
    reflected = http.post(SETTINGS, json=form(http, key=CREDENTIAL, model="model-" + CREDENTIAL))
    assert reflected.status_code == 422 and CREDENTIAL not in reflected.text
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
    for path in (PROBE, MODELS):
        assert http.post(path, json={}).status_code == 401
    assert http.post(SEND, json={}).status_code == 401
    assert http.get(ARCHIVE, params={"scope": "main"}).status_code == 401
    assert http.post(ARCHIVE + "/x/delete", json={"scope": "main"}).status_code == 401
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
    for scope in ("main", "family"):
        ratio = ai_analysis.summarize(v.ledger, scope, "ratio")
        assert "12345" not in str(ratio) and "私密" not in str(ratio)
        assert ratio["当前估值"]["净资产"] == "99.00"
        assert ratio["按流动性分组的资产"] == {"即时资金": "100.00"}
        assert ratio["未来30天"]["预计期末现金"] == "99.00"
        amount = ai_analysis.summarize(v.ledger, scope, "amount")
        assert amount["当前估值"]["总资产"] == "12345.67"
        assert amount["当前估值"]["净资产"] == "12222.22"
        assert amount["按类别分组的资产组内占比（%）"] == {"活期": "100.00"}
        assert amount["关键比例（%）"]["负债占资产"] == "1.00"
        assert amount["已确认月报"] == []
        assert (
            "私密" not in str(amount) and "332244" not in str(amount) and "secret-id" not in str(amount)
        )
    assert v.ledger.rev == 1


def test_missing_prices_empty_data_and_no_month_never_sent_as_zero(http):
    v = http.app.state.runtime.vault
    with pytest.raises(Issue, match="没有可分析"):
        ai_analysis.summarize(v.ledger, "main", "ratio")
    with v.change() as b:
        position(b, unit="USD")
    with pytest.raises(Issue, match="缺少报价"):
        ai_analysis.summarize(v.ledger, "main", "amount")
    with pytest.raises(Issue):
        ai_analysis.summarize(v.ledger, "bad", "amount")


def test_latest_twelve_confirmed_months_only_without_notes_or_duplicate_versions(http):
    v = http.app.state.runtime.vault
    with v.change() as b:
        position(b, on="2020-01-01")
        assert "暂无" in ai_analysis.summarize(b, "main", "amount")["月报复盘"]
        for n in range(15):
            on = (date(2021 + (1 + n) // 12, (1 + n) % 12 + 1, 1) - timedelta(days=1)).isoformat()
            view = ledger.valuation(b, on, "main")
            key = reports.period_key("main", on, "month")
            saved = reports.record_snapshot(b, view, key, "month", [], [], "月报-私密", "")
            if n == 14:
                reports.record_snapshot(b, view, key, "month", [saved], [], "说明-私密", "修订原因-私密")
    default = ai_analysis.summarize(v.ledger, "main", "ratio")
    assert len(default["已确认月报"]) == 6
    omitted = ai_analysis.summarize(v.ledger, "main", "ratio", months=0)
    assert not omitted["已确认月报"] and "当前较最近月报变化" not in omitted
    result = ai_analysis.summarize(v.ledger, "main", "ratio", months=12)
    assert "私密" not in str(result) and "12345" not in str(result)
    records = result["已确认月报"]
    assert (
        len(records) == 12 and records[0]["日期"] == "2021-04-30" and records[-1]["日期"] == "2022-03-31"
    )
    assert all(r["与上份连续"] for r in records[1:])
    assert result["当前较最近月报变化"]["净资产"] == "0.00"


def test_optional_risk_and_scenario_leave_all_private_values_on_device(http, monkeypatch):
    calls = []

    async def complete(_item, body):
        calls.append(body)
        return "Simulated reply"

    monkeypatch.setattr(ai_provider, "complete", complete)
    state = http.app.state.runtime
    with state.vault.change() as b:
        pid = position(b)
    config(http)
    options = analysis_options(http, language="en")
    default = http.post(PREVIEW, json=options).json()
    assert (
        "Structure and risk" not in default["summary"]
        and "Scenario (hypothetical)" not in default["summary"]
    )
    assert "English" in default["instructions"]
    params = options | {
        "extended": True,
        "scenario": {"institution": "机构-私密", "expense": "123.45", "days": 90},
    }
    preview = http.post(PREVIEW, json=params)
    assert preview.status_code == 200, preview.text
    preview = preview.json()
    assert str(preview["summary"]).isascii(), preview["summary"]
    impact = preview["summary"]["Scenario (hypothetical)"]
    assert impact["Simulated available cash"] == "0.00" and impact["Available cash change"] == "-100.00"
    assert impact["Simulated cash flow"]["Extra expense"] == "1.00"
    assert (
        preview["summary"]["Structure and risk"]["Risk indicators (%)"]["Largest category share"]
        == "100.00"
    )
    for private in ("私密", "123.45", "12345.67", str(pid)):
        assert private not in str(preview)
    packet = dict(params, previewId=preview["previewId"], confirm=True)
    for override in (
        dict(extended=False),
        dict(language="zh"),
        dict(scenario={}),
        dict(scenario=params["scenario"] | {"extra": "ignored"}),
    ):
        assert http.post(SEND, json=packet | override).status_code == 409
    for override in (dict(extended=1), dict(language="user text"), dict(scenario="wrong")):
        assert http.post(SEND, json=packet | override).status_code == 422
    assert not calls
    assert http.post(SEND, json=packet).is_success
    assert http.post(SEND, json=packet).status_code == 409 and len(calls) == 1
    assert json.loads(calls[0]["messages"][1]["content"]) == preview["summary"]
    assert "私密" not in str(calls)
    assert state.vault.ledger.rev == 1


def test_only_confirmed_preview_can_generate_once_and_cannot_be_replaced(http, monkeypatch):
    calls = []

    async def complete(item, body):
        calls.append(body)
        return "模拟答复"

    monkeypatch.setattr(ai_provider, "complete", complete)
    state = http.app.state.runtime
    with state.vault.change() as b:
        position(b)
    config(http)
    params = analysis_options(http)
    assert http.post(SEND, json=params).status_code == 422
    assert http.post(SEND, json=dict(params, confirm=True, previewId="stale")).status_code == 409
    canceled = analysis_request(http)
    assert http.post(DISCARD, json={"previewId": canceled["previewId"]}).is_success
    assert http.post(SEND, json=canceled).status_code == 409
    older = analysis_request(http)
    preview = http.post(PREVIEW, json=params).json()
    assert "私密" not in str(preview)
    packet = dict(params, confirm=True, previewId=preview["previewId"])
    assert http.post(SEND, json=older).status_code == 409
    assert http.post(DISCARD, json={"previewId": older["previewId"]}).is_success
    for changed in (dict(months=12), dict(months=0), dict(mode="amount"), dict(scope="family")):
        assert http.post(SEND, json=packet | changed).status_code == 409
    for wrong in (
        {"topic": "test"},
        {"confirm": False},
        {"confirm": 1},
        {"months": 7},
        {"months": True},
        {"url": ADDRESS + "/other"},
        {"body": "外来输入"},
        {"question": "未授权内容"},
        {"mode": "unknown"},
        {"requestId": ""},
    ):
        assert http.post(SEND, json=packet | wrong).status_code == 422
    assert http.post(PREVIEW, json={}).status_code == 422
    assert http.post(DISCARD, json={}).status_code == 422
    assert not calls
    assert http.post(SEND, json=packet).json() == {"text": "模拟答复"}
    assert http.post(SEND, json=packet).status_code == 409
    assert len(calls) == 1 and state.vault.ledger.rev == 1
    instruction, prompt = calls[0]["messages"]
    assert instruction["content"] == preview["instructions"]
    assert json.loads(prompt["content"]) == preview["summary"]
    assert all(x in instruction["content"] for x in ("资产体检", "现金安排", "月报复盘"))
    assert json.loads(prompt["content"]) == ai_analysis.summarize(state.vault.ledger, "main", "ratio")


def test_changed_data_settings_and_pending_requests_never_send(http, monkeypatch):
    runtime = http.app.state.runtime
    config(http)

    async def reject(*args):
        pytest.fail("A stale request must not be sent")

    monkeypatch.setattr(ai_provider, "complete", reject)
    with runtime.vault.change() as b:
        position(b)
    packet = analysis_request(http)
    for extra in ({"market": 1}, {"rev": -1}, {"on": "2001-01-01"}, {"provider": "deepseek"}):
        assert http.post(SEND, json=packet | extra).status_code == 409
    runtime.market_rev += 1
    assert "行情" in http.post(SEND, json=packet).text
    packet = analysis_request(http)
    with runtime.vault.change() as b:
        position(b, "更新")
    assert "账本" in http.post(SEND, json=packet).text
    old = form(http)
    packet = analysis_request(http)
    config(http, model="second")
    for path, data in ((SEND, packet), (MODELS, old), (PROBE, old)):
        assert http.post(path, json=data).status_code == 409
    runtime.ai.running = True
    for path in (SEND, PREVIEW, PROBE, MODELS):
        assert (
            http.post(
                path, json=analysis_options(http) if path in (SEND, PREVIEW) else form(http)
            ).status_code
            == 409
        )
    runtime.ai.running = False
    assert http.post("/api/lock", json={}).is_success
    assert http.post(SEND, json=packet).status_code == 401


def test_demo_and_offline_cannot_send_external_requests(http):
    for service in ("openai", "deepseek"):
        url, protocol, model = ai_settings.PRESETS[service]
        config(http, provider=service, model=model, protocol=protocol, url=url, key=CREDENTIAL)
        data = form(http, provider=service, model=model, protocol=protocol, url=url)
        for path in (PROBE, MODELS, PREVIEW, SEND):
            response = http.post(path, json=analysis_options(http) if path in (SEND, PREVIEW) else data)
            assert (
                response.status_code == 409
                and "离线" in response.text
                and CREDENTIAL not in response.text
            )
    http.post("/api/lock", json={})
    sign_in(http, "demo", PW, "demo")
    assert not http.get(SETTINGS).json()["providers"]["openai"]["keySet"]
    assert http.post(SETTINGS, json={"provider": "openai"}).status_code == 422
    for path in (SEND, PREVIEW, MODELS, PROBE):
        assert "演示" in http.post(path, json={}).text


@pytest.mark.parametrize("path", [PROBE, MODELS, SEND])
def test_lock_during_call_discards_reply_and_does_not_hold_ledger(http, monkeypatch, path):
    runtime = http.app.state.runtime
    config(http)
    with runtime.vault.change() as b:
        position(b)

    async def complete(*args):
        assert not runtime.lock._is_owned()
        with runtime.lock:
            runtime.end()
        return "不应返回的内容"

    monkeypatch.setattr(ai_provider, "complete", complete)
    monkeypatch.setattr(ai_provider, "list_models", complete)
    reply = http.post(path, json=analysis_request(http) if path == SEND else form(http))
    assert reply.status_code == 401 and "不应返回" not in reply.text


def mocked_transport(monkeypatch, handler):
    original = httpx.AsyncClient
    routes = []

    def make_client(**kwargs):
        assert not kwargs["follow_redirects"] and not kwargs["trust_env"]
        # An explicit proxy creates a separate transport mount. Never let it bypass the mock.
        routes.append(kwargs.pop("proxy", None))
        return original(**kwargs, transport=httpx.MockTransport(handler))

    monkeypatch.setattr(ai_provider.httpx, "AsyncClient", make_client)
    monkeypatch.setattr(ai_provider, "_openai_proxy", lambda: None)
    return routes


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


@pytest.mark.parametrize("service", ["openai", "deepseek", "custom"])
def test_read_models_respects_base_path_and_limits_response(monkeypatch, service):
    item = ai_settings.defaults()["providers"][service]
    item["key"] = CREDENTIAL
    if service == "custom":
        item.update(url=ADDRESS, model="")
    calls = []

    def handler(request):
        calls.append(request)
        assert request.method == "GET" and not request.content
        assert str(request.url) == item["url"] + "/models"
        assert request.headers["authorization"] == "Bearer " + CREDENTIAL
        return httpx.Response(
            200,
            json={
                "data": [
                    {"id": "tool/model:3b", "description": "私密"},
                    {"id": "Example.1"},
                    {"id": "Example.1"},
                    {"id": CREDENTIAL},
                    {"id": "test-" + CREDENTIAL},
                    {},
                    {"id": False},
                    {"id": "x" * 129},
                    {"id": "a b"},
                    {"id": "<style>"},
                ]
            },
        )

    mocked_transport(monkeypatch, handler)
    assert asyncio.run(ai_provider.list_models(item)) == ["Example.1", "tool/model:3b"]
    assert len(calls) == 1


@pytest.mark.parametrize(
    "reply",
    [
        httpx.Response(200, json={"data": []}),
        httpx.Response(200, json={"data": CREDENTIAL}),
        httpx.Response(200, json={"data": [{"id": CREDENTIAL}]}),
        httpx.Response(200, text="not json"),
        httpx.Response(200, content=b"x" * (ai_provider.LIMIT + 1)),
        httpx.Response(404, text=CREDENTIAL),
        httpx.Response(401, text=CREDENTIAL),
        httpx.Response(302, headers={"location": "https://example.invalid"}, text=CREDENTIAL),
    ],
)
def test_list_errors_hide_credentials_and_allow_manual_entry(monkeypatch, reply):
    item = ai_settings.defaults()["providers"]["openai"]
    item["key"] = CREDENTIAL
    calls = []

    def handle(request):
        calls.append(request)
        return reply

    mocked_transport(monkeypatch, handle)
    with pytest.raises(Issue) as error:
        asyncio.run(ai_provider.list_models(item))
    assert error.value.status == 502 and CREDENTIAL not in str(error.value)
    assert len(calls) == 1


@pytest.mark.parametrize("protocol", ["chat", "responses"])
def test_draft_actions_never_save_or_send_ledger_data(http, monkeypatch, tmp_path, protocol):
    runtime = http.app.state.runtime
    with runtime.vault.change() as b:
        position(b)
    before = http.get(SETTINGS).json()
    draft = form(http, protocol=protocol, key=CREDENTIAL)
    calls = []

    def handler(request):
        calls.append(request)
        assert request.headers["authorization"] == "Bearer " + CREDENTIAL
        assert "私密" not in request.content.decode() and b"12345" not in request.content
        if request.method == "GET":
            assert not request.content
            return httpx.Response(200, json={"models": [{"name": "offline:latest"}]})
        body = json.loads(request.content)
        assert body["model"] == "synthetic"
        assert "连接正常" in str(body) and "总资产" not in str(body)
        if protocol == "responses":
            assert body["store"] is False
            return httpx.Response(
                200,
                json={
                    "output": [
                        {"type": "message", "content": [{"type": "output_text", "text": "不展示原文"}]}
                    ]
                },
            )
        return httpx.Response(200, json={"choices": [{"message": {"content": "不展示原文"}}]})

    mocked_transport(monkeypatch, handler)
    assert http.post(MODELS, json={k: v for k, v in draft.items() if k != "model"}).json() == {
        "models": ["offline:latest"]
    }
    assert http.post(PROBE, json=draft | {"model": ""}).status_code == 422
    assert http.post(PROBE, json=draft).json() == {"ok": True}
    assert http.get(SETTINGS).json() == before and not (tmp_path / ai_settings.SETTINGS).exists()
    assert runtime.vault.ledger.rev == 1 and len(calls) == 2
    config(http, key=CREDENTIAL, protocol=protocol)
    saved = form(http, protocol=protocol, key="")
    for path in (MODELS, PROBE):
        assert http.post(path, json=saved).status_code == 200
        assert http.post(path, json=saved | {"url": ADDRESS + "/new"}).status_code == 422
        assert http.post(path, json=draft).status_code == 409
    assert len(calls) == 4 and not runtime.ai.running


@pytest.mark.parametrize("quantity", ["0.00000001", "0.000000001"])
def test_ratios_are_derived_before_currency_rounding_and_history_uses_same_base(book, quantity):
    on = "2024-01-31"
    position(book, category="crypto", value=quantity, unit="BTC", on=on)
    for as_of in (on, today()):
        for symbol, price in (("USD", 7), ("BTC", 100000)):
            pricing.set_override(book, dict(symbol=symbol, price=price, on=as_of, reason="合成报价"))
    historical = ledger.valuation(book, on)
    reports.record_snapshot(
        book, historical, reports.period_key("main", on, "month"), "month", [], [], "私密", ""
    )
    info = ai_analysis.summarize(book, "main", "ratio")
    assert info["按币种分组的资产"] == {"BTC": "100.00"}
    assert info["按流动性分组的资产"] == {"需出售或赎回": "100.00"}
    assert info["关键比例（%）"]["最大单一账户占资产"] == "100.00"
    assert info["当前估值"]["总资产"] == info["已确认月报"][0]["总资产"] == "100.00"
    assert info["当前较最近月报变化"]["净资产"] == "0.00"


def test_forecast_and_ai_summary_use_the_same_per_payment_rounding(book):
    position(book, "可用", value="7.01")
    for name in ("外币甲", "外币乙"):
        position(book, name, "借款", "0.50", unit="USD", due=today())
    pricing.set_override(book, dict(on=today(), symbol="USD", price="7.01", reason="模拟"))
    timeline = reports.cash_outlook(ledger.valuation(book, today()), [])["liquidity"]
    for days, flow in zip((30, 90), timeline, strict=True):
        amounts = ai_analysis.summarize(book, "main", "amount")[f"未来{days}天"]
        ratios = ai_analysis.summarize(book, "main", "ratio")[f"未来{days}天"]
        assert amounts["预计流出"] == "7.02"
        assert amounts["预计期末现金"] == flow["end"] == "-0.01"
        assert amounts["预计缺口"] == flow["gap"] == "0.01"
        assert ratios["首次缺口日期"] == amounts["首次缺口日期"] == flow["first"] == today()


def test_combined_asset_cash_and_month_metrics_use_same_scope(book):
    on = "2025-01-31"
    position(book, "持有-私密", value="1000", share=30, on=on)
    position(book, "外币-私密", value="100", unit="USD", region="Offshore", on=on, use="受限")
    position(book, "信用卡-私密", "信用卡", "900", on=on, due=today())
    pricing.set_override(book, dict(symbol="USD", price="6", on=on, reason="模拟"))
    view = ledger.valuation(book, on)
    reports.record_snapshot(
        book, view, reports.period_key("main", on, "month"), "month", [], [], "私密", ""
    )
    pricing.set_override(book, dict(symbol="USD", price="7", on=today(), reason="模拟"))
    reports.plan_payment(book, dict(name="计划-私密", amount="100", income=True, due=today()))
    due = (date.fromisoformat(today()) + timedelta(days=60)).isoformat()
    position(book, "应收-私密", "应收", "300", due=due)
    info = ai_analysis.summarize(book, "main", "amount")
    assert "私密" not in str(info)
    assert info["按资金限制分组的资产"] == {
        "教育基金归属": "300.00",
        "可自由支配": "1000.00",
        "限制使用": "700.00",
    }
    assert info["按地区分组的资产组内占比（%）"] == {"Offshore": "35.00", "Onshore": "65.00"}
    assert info["关键比例（%）"]["自由现金占资产"] == "35.00"
    assert info["未来30天"]["预计最低现金"] == "-100.00"
    assert info["未来30天"]["首次缺口日期"] == today()
    assert info["未来30天"]["流出中到期债务还款"] == "900.00"
    assert info["未来30天"]["未纳入待核项数"] == 0
    assert info["未来90天"]["未纳入待核项数"] == 1
    assert info["当前较最近月报净资产变化来源"]["汇兑影响"] == "100.00"
    assert info["当前较最近月报净资产变化来源"]["范围与划拨"] == "300.00"
    assert info["当前较最近月报变化"]["净资产"] == "400.00"
    edu = ai_analysis.summarize(book, "edu", "ratio")
    assert "未来30天" not in edu and "不计入" in edu["现金安排"]
    assert edu["按资金限制分组的资产"] == {"教育基金归属": "100.00"}


@pytest.mark.parametrize("scope", ["main", "edu", "family"])
def test_analysis_matches_ledger_and_distribution_for_allocated_cash(book, scope):
    position(book, "划拨", value="200", share=25)
    position(book, "独立", book="edu", value="80")
    position(book, "冻结", use="受限", value="70")
    position(book, "当日赎回", category="理财", redeemDays=0, value="30")
    view = ledger.valuation(book, today(), scope)
    groups = insights.distribution(view)
    summary = ai_analysis.summarize(book, scope, "amount")
    assert summary["含专项现金"] == view["allCash"]
    assert summary["当前估值"]["自由现金"] == view["cash"]
    assert summary["按流动性分组的资产"] == {r["name"]: r["amount"] for r in groups["流动性"]}
    education = next(r for r in groups["资金限制"] if r["name"] == "教育基金")
    assert summary["按资金限制分组的资产"]["教育基金归属"] == education["amount"]


def test_ratio_mode_for_debt_only_no_spurious_infinite_percent(book):
    position(book, "负债", "借款", "100")
    result = ai_analysis.summarize(book, "main", "ratio")
    assert "总负债" in result["单位"]
    assert result["当前估值"]["净资产"] == "-100.00"
    assert result["关键比例（%）"]["负债占资产"] is None
    assert result["未来90天"]["有不确定项目未纳入"]


def test_model_failure_does_not_retry_or_leave_login_busy(http, monkeypatch):
    runtime = http.app.state.runtime
    with runtime.vault.change() as b:
        position(b)
    config(http)
    calls = []

    async def timeout(*args):
        calls.append(1)
        raise Issue("未自动重试", 504)

    monkeypatch.setattr(ai_provider, "complete", timeout)
    payload = analysis_request(http)
    assert http.post(SEND, json=payload).status_code == 504
    assert http.post(SEND, json=payload).status_code == 409
    assert not runtime.ai.running and len(calls) == 1


def test_openai_system_proxy_honors_windows_when_environment_only_has_no_proxy(monkeypatch):
    net = ai_provider.network
    env = {"no": "127.0.0.1,localhost"}
    monkeypatch.setattr(net, "getproxies_environment", lambda: env)
    monkeypatch.setattr(
        net, "getproxies_registry", lambda: {"https": "http://127.0.0.1:14555"}, raising=False
    )
    monkeypatch.setattr(net, "proxy_bypass_registry", lambda host: False, raising=False)
    assert ai_provider._openai_proxy() == "http://127.0.0.1:14555"
    monkeypatch.setattr(net, "proxy_bypass_registry", lambda host: host == "api.openai.com")
    assert ai_provider._openai_proxy() is None
    env.update(https="proxy.invalid:8080")
    assert ai_provider._openai_proxy() == "http://proxy.invalid:8080"
    env.update(no=".openai.com")
    assert ai_provider._openai_proxy() is None
    env.update(no="*", https="socks5://proxy.invalid")
    assert ai_provider._openai_proxy() is None
    env.update(no="")
    with pytest.raises(Issue, match="HTTPS 代理"):
        ai_provider._openai_proxy()


def test_openai_three_actions_use_one_route_no_change_to_custom_or_local(monkeypatch):
    calls = []
    services = ai_settings.defaults()["providers"]
    service = services["openai"]
    service["key"] = CREDENTIAL

    def handler(request):
        calls.append(request)
        if request.method == "GET":
            rows = [
                "gpt-image-1",
                "whisper-1",
                "tts-1",
                "text-embedding-3-small",
                "gpt-realtime",
                "gpt-6-luna",
            ]
            return httpx.Response(200, json={"data": [{"id": name} for name in rows]})
        body = json.loads(request.content)
        assert request.url.path == "/v1/responses" and body["store"] is False
        assert body["reasoning"]["effort"] == ("none" if body["input"] == "测试" else "low")
        return httpx.Response(
            200,
            json={
                "status": "completed",
                "output": [
                    {"type": "reasoning", "summary": []},
                    {"type": "message", "content": [{"type": "output_text", "text": "分析"}]},
                ],
            },
        )

    routes = mocked_transport(monkeypatch, handler)
    proxy = "http://127.0.0.1:14555"
    monkeypatch.setattr(ai_provider, "_openai_proxy", lambda: proxy)
    assert asyncio.run(ai_provider.list_models(service)) == [service["model"]]
    for test in (True, False):
        body = ai_provider.body_for("openai", service, "固定指令", "测试" if test else "汇总", test=test)
        assert asyncio.run(ai_provider.complete(service, body)) == "分析"
    assert routes == [proxy] * 3 and len(calls) == 3
    for other in (
        services["deepseek"],
        dict(services["custom"], url=ADDRESS),
        dict(services["custom"], url="https://api.openai.com.example.invalid/v1"),
    ):
        assert "whisper-1" in asyncio.run(ai_provider.list_models(other))
    assert routes[3:] == [None] * 3
    for name, info in (("openai", dict(service, model="other")), ("custom", dict(service, url=ADDRESS))):
        assert "reasoning" not in ai_provider.body_for(name, info, "固定指令", "测试", test=True)


@pytest.mark.parametrize(
    "problem, expected",
    [
        ("model_not_found", "重新选择"),
        ("insufficient_quota", "额度不足"),
        ("invalid_api_key", "密钥无效"),
        ("rate_limit_exceeded", "过于频繁"),
        ("proxy", "系统代理"),
        ("connect", "连接超时"),
        ("budget", "输出上限"),
    ],
)
def test_openai_actionable_errors_are_sanitized_and_do_not_retry(monkeypatch, problem, expected):
    item = ai_settings.defaults()["providers"]["openai"]
    item["key"] = CREDENTIAL

    def handler(request):
        if problem == "proxy":
            raise httpx.ProxyError(CREDENTIAL)
        if problem == "connect":
            raise httpx.ConnectTimeout(CREDENTIAL)
        if problem == "budget":
            return httpx.Response(
                200,
                json={
                    "status": "incomplete",
                    "incomplete_details": {"reason": "max_output_tokens"},
                    "output": [],
                },
            )
        status = {"model_not_found": 404, "invalid_api_key": 401}.get(problem, 429)
        return httpx.Response(status, json={"error": {"code": problem, "message": CREDENTIAL}})

    routes = mocked_transport(monkeypatch, handler)
    with pytest.raises(Issue, match=expected) as error:
        asyncio.run(ai_provider.complete(item, {}))
    assert len(routes) == 1 and CREDENTIAL not in str(error.value)


def test_openai_login_survives_provider_auth_error_and_can_use_saved_settings(http, monkeypatch):
    """The provider's 401 must not become a Worthline 401 or clear the user's session."""
    runtime = http.app.state.runtime
    with runtime.vault.change() as book:
        position(book)
    url, protocol, model = ai_settings.PRESETS["openai"]
    draft = form(http, provider="openai", url=url, protocol=protocol, model=model, key=CREDENTIAL)
    actions = []

    def handler(request):
        actions.append((request.method, request.url.path))
        assert request.headers["authorization"] == "Bearer " + CREDENTIAL
        if len(actions) == 1:
            return httpx.Response(401, json={"error": {"code": "invalid_api_key", "message": CREDENTIAL}})
        if request.method == "GET":
            return httpx.Response(200, json={"data": [{"id": model}]})
        body = json.loads(request.content)
        assert body["model"] == model and body["store"] is False
        assert CREDENTIAL not in request.content.decode() and "户名-私密" not in request.content.decode()
        if "连接正常" in body["input"]:
            assert "总资产" not in json.dumps(body, ensure_ascii=False)
            text = "连接正常"
        else:
            summary = json.loads(body["input"])
            assert "关键比例（%）" in summary and "12345.67" not in body["input"]
            text = "资产体检\n模拟分析"
        return httpx.Response(
            200,
            json={
                "status": "completed",
                "output": [{"type": "message", "content": [{"type": "output_text", "text": text}]}],
            },
        )

    mocked_transport(monkeypatch, handler)
    # Only enable the mocked provider path, keeping background market sync off.
    monkeypatch.setattr(runtime, "tick", lambda: None)
    monkeypatch.setattr(runtime, "offline", False)
    failure = http.post(PROBE, json=draft)
    assert failure.status_code == 502 and "401" in failure.text and CREDENTIAL not in failure.text
    assert not runtime.ai.running and not http.get(SETTINGS).json()["version"]
    assert http.post(MODELS, json=draft).json() == {"models": [model]}
    assert http.post(PROBE, json=draft).json() == {"ok": True}
    assert http.post(SETTINGS, json=draft).json()["providers"]["openai"]["ready"]
    assert http.post(SEND, json=analysis_request(http)).json() == {"text": "资产体检\n模拟分析"}
    assert actions == [
        ("POST", "/v1/responses"),
        ("GET", "/v1/models"),
        ("POST", "/v1/responses"),
        ("POST", "/v1/responses"),
    ]


def test_local_issue_links_use_the_same_scope_as_ai_and_never_leave_the_book(http):
    with http.app.state.runtime.vault.change() as book:
        books.manage(book, dict(name="划拨私密", education=True))
        imported = ledger.position(
            book,
            dict(
                name="旧表私密",
                institution="境外 / 资产",
                category="活期",
                value="20",
                unit="CNY",
                on=today(),
                share=25,
            ),
            source="Blance Sheet!G10",
        )
        position(book, "有机构私密", value="80")
        position(book, "无余额私密", value="0", institution="")
        debt = position(book, "同名私密", "借款", "10", institution="")
        other = books.manage(book, dict(name="不参与合并私密", included=False))["id"]
        position(book, "其他私密", book=other, value="400", institution="")
        earlier = (date.fromisoformat(today()) - timedelta(days=1)).isoformat()
        reports.plan_payment(book, dict(name="同名私密", due=earlier, amount="300", income=True))
        plan = book.all("plan")[0]
    for scope in ("main", "family"):
        local = http.get("/api/state", params={"scope": scope}).json()
        missing = next(g for g in local["analysis"]["groups"]["机构"] if g["name"] == "未填机构")
        assert imported["id"] in missing["ids"] and debt["id"] not in missing["ids"]
        assert missing["percent"] == "20"
        assert {p["id"]: p["amount"] for p in local["analysis"]["availableParts"]}[imported["id"]] == "15"
        assert local["analysis"]["available"] == {"30": "95.00", "90": "95.00"}
        for window in local["liquidity"]:
            assert [r["name"] for r in window["pending"]] == ["同名私密"] * 2
            due, income = window["pending"]
            assert due["position"] == debt["id"] and due["reasons"] == ["未填到期日"]
            assert income["planId"] == plan["id"] and income["reasons"] == ["收入逾期，到账待核"]
        for mode in ("ratio", "amount"):
            summary = ai_analysis.summarize(book, scope, mode)
            assert summary["关键比例（%）"]["未填机构占资产"] == "20.00"
            assert summary["未来30天"]["未纳入待核项数"] == 2
            assert not any(
                t in str(summary)
                for t in (
                    imported["id"],
                    debt["id"],
                    plan["id"],
                    "私密",
                    "境外 / 资产",
                    "未填到期日",
                    "收入逾期",
                )
            )
    with http.app.state.runtime.vault.change() as book:
        ledger.position(book, dict(id=imported["id"], institution="新机构私密"))
    assert ai_analysis.summarize(book, "main", "amount")["关键比例（%）"]["未填机构占资产"] == "0.00"
