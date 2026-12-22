"""Server isolation and encrypted recovery on temporary synthetic data."""

import json
from time import monotonic

import pytest
from fastapi.testclient import TestClient

from worthline import backup_status, reports, store
from worthline.api import create_app
from worthline.common import Issue, today
from worthline.runtime import IDLE

PW = "only-for-testing-2026"
URL = "http://127.0.0.1:8765"
H = {"X-Worthline": "local"}


@pytest.fixture
def http(tmp_path):
    with TestClient(create_app(tmp_path, offline=True), base_url=URL, headers=H) as client:
        yield client


def create(http):
    res = http.post("/api/auth", json={"action": "create", "password": PW})
    assert res.status_code == 200
    http.headers.update({"Authorization": "Bearer " + res.json()["token"]})
    return res.json()["token"]


def put(http):
    data = {
        "rev": 0,
        "name": "SECRET-SYNTHETIC",
        "value": "1357902468.13",
        "category": "活期",
        "unit": "CNY",
        "on": today(),
    }
    return http.post("/api/mutate/position", json=data)


def test_browser_exit_is_launcher_only_and_respects_current_session(http):
    calls = []
    assert not http.get("/api/status").json()["launcher"]
    assert http.post("/api/exit", json={"confirm": True}).status_code == 404
    http.app.state.exit_launcher = lambda: calls.append("exit")
    assert http.get("/api/status").json()["launcher"]
    create(http)
    assert http.post("/api/exit", json={}).status_code == 422
    assert (
        http.post("/api/exit", json={"confirm": True}, headers={"authorization": ""}).status_code == 409
    )
    assert (
        http.post(
            "/api/exit", json={"confirm": True}, headers={"origin": "https://wrong.test"}
        ).status_code
        == 403
    )
    assert not calls
    assert http.post("/api/exit", json={"confirm": True}).status_code == 200
    assert http.app.state.runtime.vault is None and calls == ["exit"]


def test_browser_exit_from_locked_welcome(http):
    calls = []
    http.app.state.exit_launcher = lambda: calls.append("exit")
    assert http.post("/api/exit", json={"confirm": True}).status_code == 200
    assert calls == ["exit"]


def test_t21_local_headers_auth_and_idle(http, tmp_path):
    assert http.get("/api/state").status_code == 401
    assert http.get("/api/status", headers={"Host": "other:8765"}).status_code == 403
    assert (
        http.post("/api/auth", json={}, headers={"origin": "https://unrelated.invalid"}).status_code
        == 403
    )
    assert http.get("/api/status", headers={"X-Worthline": "unknown"}).status_code == 403
    create(http)
    assert put(http).status_code == 200
    assert put(http).status_code == 409
    state = http.get("/api/state")
    assert state.headers["Cache-Control"] == "no-store"
    assert state.json()["current"]["net"] == "1357902468.13"
    assert not any("SECRET" in json.dumps(x) for x in state.json()["audit"])
    for f in tmp_path.rglob("*"):
        if f.is_file():
            assert b"SECRET-SYNTHETIC" not in f.read_bytes()
            assert b"1357902468" not in f.read_bytes()
    http.app.state.runtime.idle = monotonic() - IDLE - 2
    assert http.get("/api/state").status_code == 401
    assert http.app.state.runtime.vault is None


def test_t22_encrypted_recovery_damaged_and_wrong_secret(http, tmp_path):
    create(http)
    put(http)
    alternate = "unrelated-test-password"
    blob = http.post("/api/backup", json={"password": alternate}).content
    with pytest.raises(Issue):
        store.Vault.load(None, blob, PW)

    def restore(data, confirm=""):
        return http.post(
            "/api/restore",
            content=json.dumps({"password": alternate, "confirm": confirm}).encode() + b"\n" + data,
        )

    old = (tmp_path / "worthline.wlv").read_bytes()
    assert restore(blob[:-1], "恢复").status_code == 422
    assert (tmp_path / "worthline.wlv").read_bytes() == old
    assert restore(blob).json()["counts"]["position"] == 1
    newdir = tmp_path / "separate"
    with TestClient(create_app(newdir, offline=True), base_url=URL, headers=H) as target:
        res = target.post(
            "/api/restore",
            content=json.dumps({"password": alternate, "confirm": "恢复"}).encode() + b"\n" + blob,
        )
        assert res.status_code == 200
        target.headers.update({"Authorization": "Bearer " + res.json()["token"]})
        assert target.get("/api/state").json()["current"]["net"] == "1357902468.13"
    assert restore(blob, "恢复").status_code == 200
    assert list((tmp_path / "backups").glob("*-before-restore.wlb"))
    assert http.get("/api/state").status_code == 401


def test_t22_transaction_rollback_on_disk_failure(tmp_path, monkeypatch):
    v = store.Vault.create(tmp_path, PW)
    old = v.path.read_bytes()

    def fail(*a):
        raise OSError("disk full")

    monkeypatch.setattr(store, "atomic_write", fail)
    with pytest.raises(OSError), v.change("x") as b:
        b.put("position", {"name": "temporary"})
    assert v.path.read_bytes() == old
    assert v.ledger.rev == 0 and not v.ledger.all("position")
    v.close()


def test_monthly_checklist_api_rejects_outdated_or_invalid_writes(http):
    on = "2025-01-31"
    url = "/api/checklist?on=" + on
    endpoint = "/api/mutate/checklist"
    assert http.get(url).status_code == 401
    create(http)
    assert not http.get(url).json()["rows"]
    account = dict(name="第一", category="活期", unit="CNY", on="2025-01-01", value=100, rev=0)
    pid = http.post("/api/mutate/position", json=account).json()["id"]
    data = dict(on=on, items={pid: "155.55"}, rev=1)
    assert http.post(endpoint + "_draft", json=data).json()["count"] == 1
    assert http.get(url).json()["items"] == data["items"]
    assert http.post(endpoint, json=data).status_code == 409
    assert http.get("/api/state").json()["current"]["net"] == "100.00"
    assert http.post(endpoint, json={**data, "rev": 2}).json()["count"] == 1
    state = http.get("/api/state").json()
    assert state["current"]["net"] == "155.55"
    assert not state["drafts"] and not state["checklist"]["drafts"]
    assert not http.get(url).json()["items"]
    assert http.post(endpoint + "_discard", json={**data, "rev": 3}).status_code == 404


def test_manual_backup_reminder_uses_one_history_for_saved_and_downloaded_files(
    http, tmp_path, monkeypatch
):
    create(http)
    put(http)

    def status():
        return http.get("/api/state").json()["backupStatus"]

    def verify(blob, password=PW):
        return http.post(
            "/api/restore", content=json.dumps({"password": password}).encode() + b"\n" + blob
        )

    initial = status()
    assert initial["exportDays"] is None and initial["verifyDays"] is None and initial["exportDue"]
    daily = next((tmp_path / "backups").glob("*-daily.wlb"))
    assert verify(daily.read_bytes()).json()["matched"] == "untracked"
    assert status() == initial
    assert http.post("/api/backup", json={"password": "short"}).status_code == 422
    assert status() == initial
    monkeypatch.setattr(backup_status, "stamp", lambda: "2025-01-31T23:55:00+08:00")
    folder = str(tmp_path / "backups")
    name = http.post("/api/backup", json={"toFolder": folder}).json()["name"]
    assert name.endswith("-manual.wlb")
    first = (tmp_path / "backups" / name).read_bytes()
    assert status()["destination"] == "folder" and status()["filename"] == name
    pending = status()
    assert http.post("/api/backup", json={"name": name}).content == first
    assert status() == pending
    assert not status()["latestVerified"]
    assert verify(first, "badpassword").status_code == 422
    assert verify(first[:-5]).status_code == 422
    assert not status()["verified"]
    monkeypatch.setattr(backup_status, "stamp", lambda: "2025-02-01T00:05:00+08:00")
    assert verify(first).json()["matched"] == "latest"
    vault = http.app.state.runtime.vault
    earlier = backup_status.status(vault.ledger, "2025-03-01")
    assert earlier["exportDays"] == 29 and earlier["verifyDays"] == 28
    assert not earlier["exportDue"] and not earlier["verifyDue"]
    assert backup_status.status(vault.ledger, "2025-03-02")["exportDue"]
    assert backup_status.status(vault.ledger, "2025-03-03")["verifyDue"]
    monkeypatch.setattr(backup_status, "stamp", lambda: today() + "T01:00:00+08:00")
    download = http.post("/api/backup", json={"password": "another-secret"})
    second = download.content
    assert status()["destination"] == "download"
    assert status()["filename"] in download.headers["content-disposition"]
    assert status()["filename"].endswith(".wlb")
    assert status()["exportDays"] == 0 and status()["verifyDue"]
    assert verify(first).json()["matched"] == "earlier"
    assert status()["verifyDays"] == 0 and not status()["latestVerified"]
    assert status()["verifiedEarlier"]
    assert verify(vault.path.read_bytes()).json()["matched"] == "untracked"
    assert verify(second, "another-secret").json()["matched"] == "latest"
    final = status()
    assert final["latestVerified"] and not final["verifyDue"] and not final["exportDue"]
    assert not final["verifiedEarlier"]
    assert http.get("/api/state").json()["rev"] == 1
    assert http.post("/api/lock", json={}).status_code == 200
    token = http.post("/api/auth", json={"action": "unlock", "password": PW}).json()["token"]
    http.headers.update({"Authorization": "Bearer " + token})
    assert status() == final
    restored = http.post(
        "/api/restore",
        content=json.dumps({"password": "another-secret", "confirm": "恢复"}).encode() + b"\n" + second,
    )
    http.headers.update({"Authorization": "Bearer " + restored.json()["token"]})
    assert status() == final
    assert http.get("/api/state").json()["current"]["net"] == "1357902468.13"


def test_verifying_an_older_copy_cannot_postpone_latest_verification(http):
    create(http)
    vault = http.app.state.runtime.vault
    with vault.change(background=True) as book:
        book.put(backup_status.KIND, dict(exported="2025-01-01", verified="2025-02-03", digest="older"))
        book.put(backup_status.KIND, dict(exported="2025-01-04", verified="2025-01-04", digest="newer"))
    status = backup_status.status(vault.ledger, "2025-02-03")
    assert status["verifiedEarlier"] and status["verifyDays"] == 0
    assert status["latestVerified"] and status["verifyDue"]


def test_card_budget_auth_overwrite_delete_conflict_and_backup(http):
    endpoint = "/api/mutate/card_budget"
    export = "/api/card-budget/export"
    data = dict(rev=0, month=today()[:7], budget="420.12", spent="1010.56", note="only cards")
    assert http.post(endpoint, json=data).status_code == 401
    assert http.post(export, json={}).status_code == 401
    create(http)
    assert not http.get("/api/special").json()["budget"]["rows"]
    assert http.post(endpoint, json=data).json()["rev"] == 1
    assert http.post(endpoint, json={**data, "spent": "0"}).status_code == 409
    assert http.post(endpoint, json={**data, "rev": 1, "spent": "920.12"}).json()["rev"] == 2
    result = http.get("/api/special").json()
    assert result["budget"]["totalOver"] == "500.00"
    assert result["cardTotal"] == result["reservedTotal"] == "0.00"
    assert result["budget"]["complete"] == 1
    assert http.get("/api/state").json()["current"]["net"] == "0.00"
    assert http.post(export, json={}).content.startswith(b"PK")
    blob = http.post("/api/backup", json={"password": PW}).content
    assert b"only cards" not in blob
    delete = dict(rev=2, month=data["month"], confirm=True)
    assert http.post(endpoint + "_remove", json=delete).status_code == 200
    assert not http.get("/api/special").json()["budget"]["rows"]
    restore = http.post(
        "/api/restore",
        content=json.dumps({"password": PW, "confirm": "恢复"}).encode() + b"\n" + blob,
    )
    http.headers.update({"Authorization": "Bearer " + restore.json()["token"]})
    assert http.get("/api/special").json()["budget"] == result["budget"]


def test_estimates_follow_backdated_balances_but_not_card_spending_or_frozen_history(http):
    create(http)
    start, middle, end = "2025-01-01", "2025-01-02", "2025-01-03"
    vault = http.app.state.runtime.vault
    book = vault.ledger

    def change(command, **data):
        result = http.post("/api/mutate/" + command, json={"rev": book.rev, **data})
        assert result.status_code == 200, result.json()
        return result.json()

    pid = change("position", name="日常", category="活期", value=100, on=start, unit="CNY")["id"]
    with vault.change("盘点"):
        snap = reports.freeze(book, dict(scope="main", on=start, items={pid: {"mode": "keep"}}))
        for on in (start, middle, end):
            reports.record_estimate(book, on)
    previous = book.all("estimate")
    change("card_budget", month="2025-01", budget=100, spent=350)
    assert book.all("estimate") == previous
    change("balance", id=pid, on=middle, value=300)
    assert book.require("estimate", "main:" + start)["net"] == "100.00"
    assert book.require("estimate", "main:" + middle)["net"] == "300.00"
    assert book.require("estimate", "family:" + end)["net"] == "300.00"
    change("balance", id=pid, on=start, value=200)
    assert book.require("estimate", "main:" + start)["net"] == "200.00"
    assert book.require("estimate", "main:" + end)["net"] == "300.00"
    assert book.require("snapshot", snap["id"]) == snap
    change("price", symbol="USD", on=end, price=7, reason="合成")
    change("position", name="美元", category="活期", value=1, on=end, unit="USD")
    assert book.require("estimate", "main:" + end)["net"] == "307.00"
    change("price", symbol="USD", on=end, price="7.01", reason="更正")
    assert book.require("estimate", "main:" + end)["net"] == "307.01"
    change("price", symbol="USD", on=end, remove=True)
    assert book.get("estimate", "main:" + end) is None
    assert book.require("snapshot", snap["id"]) == snap


def test_t17_conflict_and_pinned_quote(http):
    create(http)
    put(http)
    packet = http.get("/api/review", params={"on": today(), "scope": "main", "kind": "point"}).json()
    pid = packet["view"]["lines"][0]["id"]
    req = {
        "on": today(),
        "scope": "main",
        "kind": "point",
        "rev": 1,
        "pin": packet["pin"],
        "items": {pid: {"mode": "keep"}},
    }
    res = http.post("/api/mutate/freeze", json=req)
    assert res.status_code == 200 and res.json()["net"] == "1357902468.13"
    assert http.post("/api/mutate/freeze", json=req).status_code == 409
    assert len(http.get("/api/state").json()["reports"]) == 1


def test_exact_preview_never_mutates_state(http, tmp_path):
    create(http)
    put(http)
    packet = http.get("/api/review", params={"on": today(), "scope": "main", "kind": "point"}).json()
    pid = packet["view"]["lines"][0]["id"]
    req = {
        "on": today(),
        "scope": "main",
        "kind": "point",
        "rev": 1,
        "pin": packet["pin"],
        "items": {pid: {"mode": "actual", "value": "12345.125"}},
    }
    before = (tmp_path / "worthline.wlv").read_bytes()
    assert http.post("/api/review/preview", json=req).status_code == 422
    req["note"] = "合成差额"
    preview = http.post("/api/review/preview", json=req).json()
    assert preview["net"] == "12345.13"
    assert preview["diff"][0]["delta"] == "-1357890123.005"
    assert before == (tmp_path / "worthline.wlv").read_bytes()
    assert http.get("/api/state").json()["reports"] == []
    assert len(http.get("/api/position/" + pid).json()["history"]) == 1
    assert http.post("/api/mutate/freeze", json=req).json()["net"] == preview["net"]
    assert http.post("/api/review/preview", json=req).status_code == 409


def test_only_unlocked_ledger_can_request_templates(http):
    assert http.get("/api/blueprint").status_code == 401
    assert http.get("/api/template").status_code == 401
    create(http)
    for endpoint in ("blueprint", "template"):
        response = http.get("/api/" + endpoint)
        assert response.status_code == 200 and response.content.startswith(b"PK")


def test_demo_does_not_touch_disk(http, tmp_path):
    demo = http.post("/api/auth", json={"action": "demo"}).json()
    http.headers.update({"Authorization": "Bearer " + demo["token"]})
    assert http.get("/api/state").json()["demo"] is True
    assert http.post("/api/backup", json={}).status_code == 422
    assert http.post("/api/lock", json={}).status_code == 200
    assert not list(tmp_path.iterdir())
    create(http)
    assert not http.get("/api/state").json()["positions"]


def test_t08_t12_task_scheduler_and_isolation(tmp_path, monkeypatch):
    from worthline import markets
    from worthline.runtime import Runtime

    rt = Runtime(tmp_path)
    rt.auth({"action": "create", "password": PW})

    def fake(group, on, previous=None):
        assert on is None
        return {"on": today(), "group": group, "rows": [], "notes": [], "received": markets.stamp()}

    monkeypatch.setattr(rt.feeds, "fetch", fake)
    futures = []
    submit = rt.pool.submit

    def collect(*args):
        f = submit(*args)
        futures.append(f)
        return f

    monkeypatch.setattr(rt.pool, "submit", collect)
    try:
        rt.tick()
        rt.tick()
        for future in futures:
            future.result(timeout=5)
        assert len(futures) == 2 and rt.market_rev == 2
        assert len(rt.vault.ledger.all("sync")) == 2
        rt.last_seen = monotonic() - 200
        prior_idle = rt.idle
        rt.seen()
        assert rt.next["coin"] == rt.next["fx"] == 0 and prior_idle == rt.idle
        oldtoken = rt.token
        rt.end()
        rt.auth({"action": "demo"})
        rt._fetch(oldtoken, "fx", None)
        assert not rt.vault.ledger.all("sync")
    finally:
        rt.shutdown()


def test_monthly_confirmation_binds_preview_to_values_revision_and_day(http, tmp_path):
    create(http)
    pid = put(http).json()["id"]
    data = {"on": today(), "rev": 1, "items": {pid: "123.125"}}
    path = tmp_path / "worthline.wlv"
    before = path.read_bytes()
    preview = http.post("/api/monthly-preview", json=data).json()
    assert {s["net"] for s in preview["totals"]} == {"123.13"}
    changed = {**data, "pin": preview["pin"]}
    url = "/api/mutate/reconcile"
    assert http.post(url, json=changed).status_code == 422
    changed["confirm"] = True
    for override in ({"items": {}}, {"items": {pid: "99"}}, {"rev": 0}, {"on": "2025-01-01"}):
        assert http.post(url, json={**changed, **override}).status_code == 409
    assert path.read_bytes() == before
    assert http.get("/api/state").json()["reports"] == []
    result = http.post(url, json=changed).json()
    assert result["count"] == 1 and set(result["reports"]) == {"main", "family"}
    assert result["rev"] == 2 and path.read_bytes() != before
    assert len(list((tmp_path / "backups").glob("*-report.wlb"))) == 1
    assert http.post(url, json=changed).status_code == 409
    assert http.post("/api/monthly-preview", json=data).status_code == 409
    entries = http.get("/api/position/" + pid).json()["history"]
    assert len(entries) == 2
    repeat = {"on": today(), "rev": 2, "items": {}}
    pin = http.post("/api/monthly-preview", json=repeat).json()["pin"]
    assert http.post(url, json={**repeat, "pin": pin, "confirm": True}).status_code == 200
    assert http.get("/api/position/" + pid).json()["history"] == entries
