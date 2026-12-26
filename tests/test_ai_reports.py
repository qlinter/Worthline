"""Saved report selection, deletion, account isolation and encrypted backup round trips."""

import json

import pytest
from ai_helpers import (
    ADDRESS,
    ARCHIVE,
    CREDENTIAL,
    PW,
    SEND,
    USER,
    analysis_request,
    config,
    position,
)
from ai_helpers import ai_client as ai_client
from local_api import sign_in

from worthline import ai_provider, books, ledger


def history(http, scope="main", selected=""):
    result = http.get(ARCHIVE, params=dict(scope=scope, selected=selected))
    assert result.is_success, result.text
    return result.json()


def remove_report(http, report_id, scope="main"):
    return http.post(f"{ARCHIVE}/{report_id}/delete", json={"scope": scope})


@pytest.fixture
def generated(http, monkeypatch):
    """Distinct answers for multiple generations, even within the same second."""
    calls = []

    async def complete(item, body):
        assert "模拟报告" not in str(body)
        calls.append(body)
        return f"模拟报告 {len(calls)}"

    monkeypatch.setattr(ai_provider, "complete", complete)
    with http.app.state.runtime.vault.change() as b:
        position(b)
    config(http, key=CREDENTIAL)

    def generate(**options):
        reply = http.post(SEND, json=analysis_request(http, **options))
        assert reply.is_success, reply.text
        return reply.json()

    return generate


def test_history_scoped_ordered_and_private_after_unlock(http, generated):
    runtime = http.app.state.runtime
    v = runtime.vault
    before = http.get("/api/state").json()
    assert history(http) == {"items": [], "answer": None}
    generated()
    first = history(http)["answer"]
    generated(mode="amount")
    generated(scope="family")
    result = history(http)
    assert [r["mode"] for r in result["items"]] == ["amount", "ratio"]
    latest, oldest = result["items"]
    assert latest["months"] == oldest["months"] == 0
    assert oldest["id"] == first["id"] and latest["id"] != first["id"]
    assert result["answer"] == dict(id=latest["id"], text="模拟报告 2")
    assert history(http, selected=first["id"])["answer"] == first
    assert "模拟报告 1" not in str(result)
    assert history(http, "family", selected=first["id"])["answer"]["text"] == "模拟报告 3"
    assert remove_report(http, first["id"], "family").status_code == 404
    assert latest["model"] == "synthetic" and latest["provider"] == "custom"
    assert latest["scopeName"] == before["bookNames"]["main"] and latest["asOf"] == before["today"]
    assert all(secret not in str(result) for secret in (CREDENTIAL, ADDRESS, "私密"))
    assert all(secret.encode() not in v.ledger.db.serialize() for secret in (CREDENTIAL, ADDRESS))
    assert "模拟报告".encode() not in v.path.read_bytes()
    after = http.get("/api/state").json()
    assert "模拟报告" not in str(after)
    assert after["aiRevision"] == 3 and http.post("/api/ping", json={}).json()["aiRevision"] == 3
    for key in ("current", "rev", "reports", "analysis"):
        assert after[key] == before[key]
    assert http.post("/api/lock", json={}).is_success
    sign_in(http, "第二位用户", PW)
    assert history(http, selected=first["id"])["answer"] is None
    assert remove_report(http, first["id"]).status_code == 404
    http.post("/api/lock", json={})
    sign_in(http, USER, PW, "unlock")
    assert history(http) == result
    assert remove_report(http, latest["id"]).is_success
    assert remove_report(http, latest["id"]).status_code == 404
    assert history(http, selected=latest["id"])["answer"] == first
    assert remove_report(http, first["id"]).is_success
    assert history(http) == {"items": [], "answer": None}
    http.post("/api/lock", json={})
    sign_in(http, USER, PW, "unlock")
    assert history(http)["items"] == []
    image = runtime.vault.ledger.db.serialize()
    assert "模拟报告 1".encode() not in image and "模拟报告 2".encode() not in image
    assert len(runtime.vault.ledger.all("ai_answer")) == 1
    assert history(http, "family")["answer"]["text"] == "模拟报告 3"


def test_report_restore_guard_and_encrypted_backup(http, generated):
    generated()
    original = history(http)
    blob = http.post("/api/backup", json={"password": "local-copy-password"}).content

    def restore(**options):
        meta = dict(mode="current", username=USER, password="local-copy-password", **options)
        return http.post("/api/restore", content=json.dumps(meta).encode() + b"\n" + blob)

    def verify():
        result = restore().json()
        assert result["counts"]["ai_report"] == 1
        return {k: result[k] for k in ("expectedRev", "expectedAiRevision")}

    checked = verify()
    assert remove_report(http, original["answer"]["id"]).is_success
    assert restore(confirm="恢复", **checked).status_code == 409
    assert not history(http)["items"]
    restored = restore(confirm="恢复", **verify())
    assert restored.is_success, restored.text
    http.headers["authorization"] = "Bearer " + restored.json()["token"]
    assert history(http) == original
    assert http.get("/api/state").json()["current"]["net"] == "12345.67"


def test_write_failure_preserves_last_answer_and_does_not_repeat_request(http, generated, monkeypatch):
    generated()
    original = history(http)
    runtime = http.app.state.runtime

    def fail():
        raise OSError("synthetic failure")

    monkeypatch.setattr(runtime.vault, "persist", fail)
    assert generated() == {"text": "模拟报告 2", "unsaved": True}
    assert history(http) == original
    assert remove_report(http, original["answer"]["id"]).status_code == 507
    assert history(http) == original and runtime.ai.revision == 1


def test_report_keeps_original_scope_and_model_if_renamed_during_generation(http, monkeypatch):
    v = http.app.state.runtime.vault
    with v.change() as b:
        key = books.manage(b, dict(name="旧账本"))["id"]
        position(b, book=key)
    config(http)

    async def complete(item, body):
        assert "旧账本" not in str(body)
        with v.change() as b:
            books.manage(b, dict(id=key, name="更名后"))
        return "保留原名"

    monkeypatch.setattr(ai_provider, "complete", complete)
    assert http.post(SEND, json=analysis_request(http, scope=key)).is_success
    config(http, model="other")
    report = history(http, key)["items"][0]
    assert report["scopeName"] == "旧账本" and report["model"] == "synthetic"
    assert report["rev"] < v.ledger.rev
    with v.change() as b:
        ledger.position(b, dict(id=b.all("position")[0]["id"], book="main", confirmCorrection=True))
        books.manage(b, dict(id=key, remove=True))
    assert history(http)["items"] == []
    assert http.get(ARCHIVE, params={"scope": key}).status_code == 422
    assert history(http, "family") == {"items": [report], "answer": None}
    assert history(http, "family", report["id"])["answer"]["text"] == "保留原名"
    assert remove_report(http, report["id"], "family").is_success
