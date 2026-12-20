"""Server isolation and encrypted recovery on temporary synthetic data."""

import json
from time import monotonic

import pytest
from fastapi.testclient import TestClient

from worthline import store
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
