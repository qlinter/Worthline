"""Drive changes against disposable profiles only."""

import json
from time import monotonic

import pytest
from fastapi.testclient import TestClient

from worthline import backup_status, locations, store
from worthline.api import create_app
from worthline.common import Issue, today

PW = "synthetic-storage-pass"


def client(home):
    return TestClient(
        create_app(home, offline=True), headers={"X-Worthline": "local"}, base_url="http://127.0.0.1:8765"
    )


def sign_in(http, action="create"):
    auth = http.post("/api/auth", json={"action": action, "password": PW})
    assert auth.status_code == 200, auth.text
    http.headers.update({"Authorization": "Bearer " + auth.json()["token"]})


def storage(http):
    return http.get("/api/state").json()["storage"]


def set_location(http, target, path, password=PW):
    return http.post("/api/storage", json={"target": target, "folder": str(path), "password": password})


def add_account(http, name="synthetic"):
    rev = http.get("/api/state").json()["rev"]
    return http.post(
        "/api/mutate/position",
        json=dict(rev=rev, name=name, value="147.11", unit="CNY", category="活期", on=today()),
    )


def test_backup_choice_is_real_isolated_and_used_after_restart(tmp_path):
    home = tmp_path / "app"
    shared = tmp_path / "自定 目录"
    with client(home) as http:
        assert set_location(http, "backup", shared).status_code == 401
        sign_in(http)
        assert storage(http)["backup"] == str(home / "backups")
        assert set_location(http, "backup", shared).status_code == 200
        assert len(list(shared.glob("*-folder.wlb"))) == 1
        assert not http.get("/api/state").json()["backupStatus"]["exported"]
        assert add_account(http).status_code == 200
        assert list(shared.glob("*-daily.wlb"))
        assert http.post("/api/backup", json={"local": True}).status_code == 200
        state = http.get("/api/state").json()
        assert state["backupStatus"]["destination"] == "folder"
        assert state["backupStatus"]["exported"] and state["backupStatus"]["verifyDue"]
        names = state["backups"]
        assert len(names) == 3
        name = names[0]
        assert "manual" in name
        payload = http.post("/api/backup", json={"name": name}).content
        assert payload == (shared / name).read_bytes()
        with pytest.raises(Issue, match="口令"):
            store.Vault.load(None, payload, "incorrect-key")
        backup = store.Vault.load(None, payload, PW)
        assert len(backup.ledger.all("position")) == 1
        backup.close()
        assert PW.encode() not in (home / locations.CONFIG).read_bytes()
        assert b"synthetic" not in payload
    unrelated = shared / "2025-01-01-daily.wlb"
    unrelated.write_bytes(b"unrelated")
    with client(tmp_path / "other") as other:
        sign_in(other)
        assert set_location(other, "backup", shared).status_code == 200
        assert len(other.get("/api/state").json()["backups"]) == 1
        assert other.post("/api/backup", json={"name": name}).status_code == 422
    with client(home) as http:
        sign_in(http, "unlock")
        assert storage(http)["backup"] == str(shared)
        assert set(names) == set(http.get("/api/state").json()["backups"])
        for invalid in ("../" + name, unrelated.name, "..\\worthline.wlv"):
            assert http.post("/api/backup", json={"name": invalid}).status_code == 422
        assert set_location(http, "backup", home / "backups").status_code == 200
        assert list((home / "backups").glob("*-folder.wlb"))
        assert (shared / name).read_bytes() == payload and unrelated.read_bytes() == b"unrelated"


def test_relocation_keeps_full_data_and_restore_keeps_this_devices_paths(tmp_path):
    home = tmp_path / "home"
    destination = tmp_path / "新 账库"
    backups = tmp_path / "备份"
    with client(home) as http:
        sign_in(http)
        assert add_account(http).status_code == 200
        portable = http.post("/api/backup", json={}).content
        assert set_location(http, "backup", backups).status_code == 200
        old = home / "worthline.wlv"
        before = old.read_bytes()
        assert set_location(http, "ledger", destination, "wrong-password").status_code == 422
        assert old.read_bytes() == before and not destination.exists()
        assert set_location(http, "ledger", destination).status_code == 200
        active = destination / storage(http)["filename"]
        assert active.read_bytes() == before and not old.exists()
        assert next(home.glob("Worthline-before-move*.wlb")).read_bytes() == before
        assert list(backups.glob("*-before-move.wlb"))
        assert add_account(http, "second").status_code == 200
        assert active.read_bytes() != before
        assert storage(http)["ledger"] == str(destination)
    with client(home) as http:
        assert http.get("/api/status").json()["exists"]
        sign_in(http, "unlock")
        assert len(http.get("/api/state").json()["positions"]) == 2
        meta = json.dumps({"password": PW, "confirm": "恢复"}).encode()
        result = http.post("/api/restore", content=meta + b"\n" + portable)
        assert result.status_code == 200
        http.headers.update({"Authorization": "Bearer " + result.json()["token"]})
        assert len(http.get("/api/state").json()["positions"]) == 1
        assert storage(http)["ledger"] == str(destination)
        assert storage(http)["backup"] == str(backups)
        assert not old.exists() and list(backups.glob("*-before-restore.wlb"))
        old.write_bytes(b"untouched")
        assert set_location(http, "ledger", home).status_code == 409
        assert old.read_bytes() == b"untouched"
        old.rename(home / "unrelated")
        assert set_location(http, "ledger", home).status_code == 200
        assert old.is_file() and not active.exists()
    with client(home) as http:
        sign_in(http, "unlock")
        assert len(http.get("/api/state").json()["positions"]) == 1


def test_invalid_paths_demo_and_failed_settings_write_leave_defaults(tmp_path, monkeypatch):
    home = tmp_path / "home"
    with client(home) as http:
        sign_in(http, "demo")
        assert storage(http) is None
        assert set_location(http, "backup", tmp_path / "bad").status_code == 422
        assert not home.exists()
        http.post("/api/lock", json={})
        sign_in(http)
        prior = storage(http)
        for value in ("relative", r"\\server\share", home / "worthline.wlv", home / ".." / "bad"):
            assert set_location(http, "backup", value).status_code == 422
        monkeypatch.setattr(
            locations, "atomic_write", lambda *a: (_ for _ in ()).throw(OSError("disk error"))
        )
        for kind in ("backup", "ledger"):
            assert set_location(http, kind, tmp_path / "distinct").status_code == 507
            assert storage(http) == prior
        assert not list((tmp_path / "distinct").glob("*.wlv"))
        assert not (home / locations.CONFIG).exists()
        assert add_account(http).status_code == 200


def test_unavailable_target_never_creates_empty_vault(tmp_path):
    home = tmp_path / "home"
    dest = tmp_path / "other"
    with client(home) as http:
        sign_in(http)
        assert set_location(http, "ledger", dest).status_code == 200
        active = dest / storage(http)["filename"]
        active.rename(dest / "absent")
        assert add_account(http).status_code == 507
        assert not active.exists()
        assert not http.get("/api/state").json()["positions"]
    with client(home) as http:
        assert http.get("/api/status").json()["exists"]
        for action in ("unlock", "create"):
            assert http.post("/api/auth", json=dict(action=action, password=PW)).status_code == 409
        assert not (home / "worthline.wlv").exists()


def test_program_picker_and_idle_lock(tmp_path):
    with client(tmp_path) as http:
        calls = []
        http.app.state.pick_folder = lambda d: calls.append(d) or str(tmp_path)
        route = "/api/storage/folder"
        params = {"action": "pick", "target": "ledger"}
        assert http.post(route, json=params).status_code == 401 and not calls
        sign_in(http)
        assert http.post(route, json=params).json() == {"folder": str(tmp_path)}
        assert calls == [tmp_path]
        assert storage(http)["minutes"] == 15
        for value in [False, None, "5", 0, 4, 999, 10.0, []]:
            assert http.post("/api/storage", json={"target": "idle", "minutes": value}).status_code == 422
        assert http.post("/api/storage", json={"target": "idle", "minutes": 5}).is_success
        assert http.get("/api/status").json()["idle"] == 300
        runtime = http.app.state.runtime
        runtime.idle = monotonic() - 290
        assert http.get("/api/state").status_code == 200
        runtime.idle = monotonic() - 301
        assert http.get("/api/state").status_code == 401
    with client(tmp_path) as http:
        sign_in(http, "unlock")
        assert storage(http)["minutes"] == 5
        assert http.post("/api/storage", json=dict(target="idle", minutes=60)).is_success
        http.app.state.runtime.idle = monotonic() - 950
        assert http.get("/api/state").status_code == 200


def test_manual_backup_saves_only_to_current_folder_and_requires_verification(tmp_path):
    target = tmp_path / "自定备份位置"
    password = "another-export-passphrase"
    with client(tmp_path / "profile") as http:
        sign_in(http)
        export = dict(toFolder=str(target), password=password)
        assert http.post("/api/backup", json=export).status_code == 409
        assert not target.exists()
        assert set_location(http, "backup", target).is_success
        assert not http.get("/api/state").json()["backupStatus"]["exported"]
        assert http.post("/api/backup", json=dict(toFolder=str(tmp_path))).status_code == 409
        assert add_account(http).is_success
        target.rename(tmp_path / "detached")
        assert http.post("/api/backup", json=export).status_code == 422
        runtime = http.app.state.runtime
        runtime.last_day = "1970-01-01"
        runtime.tick()
        assert "每日备份" in runtime.vault.warning
        assert not http.get("/api/state").json()["backupStatus"]["exported"]
        assert not target.exists()
        assert http.post("/api/backup", json={}).is_success
        assert "自动备份未完成" in runtime.vault.warning
        (tmp_path / "detached").rename(target)
        runtime.vault.location_warning = "旧账本仍在原处"
        result = http.post("/api/backup", json=export)
        assert result.is_success
        assert http.get("/api/state").json()["warning"] == "旧账本仍在原处"
        name = result.json()["name"]
        assert name.endswith("-manual.wlb")
        data = (target / name).read_bytes()
        assert data == http.post("/api/backup", json=dict(name=name)).content
        with pytest.raises(Issue, match="口令"):
            store.Vault.load(None, data, PW)
        status = http.get("/api/state").json()["backupStatus"]
        assert status["exported"] and not status["latestVerified"]
        meta = json.dumps(dict(password=password)).encode()
        checked = http.post("/api/restore", content=meta + b"\n" + data)
        assert checked.json()["matched"] == "latest"
        assert http.get("/api/state").json()["backupStatus"]["latestVerified"]
        assert http.post("/api/backup", json={}).content.startswith(store.MAGIC)
        assert len(list(target.glob("*-manual.wlb"))) == 1


def test_corrupt_local_settings_do_not_fall_back_to_new_book(tmp_path):
    (tmp_path / locations.CONFIG).write_text("{", encoding="utf-8")
    with client(tmp_path) as http:
        status = http.get("/api/status").json()
        assert status["exists"] and "设置" in status["storageError"]
        assert http.post("/api/auth", json={"action": "create", "password": PW}).status_code == 422
        assert not (tmp_path / "worthline.wlv").exists()


def test_old_local_and_portable_backup_files_still_open(tmp_path):
    """Both historical filenames are usable, but only a matching digest verifies the latest backup."""
    from hashlib import sha256

    from worthline.common import stamp

    with client(tmp_path) as http:
        sign_in(http)
        assert add_account(http).is_success
        vault = http.app.state.runtime.vault
        manual = vault.backup("manual")
        with vault.change(background=True) as book:
            row = book.put("independent_backup", dict(exported=stamp(), verified=""))
            old = vault.bytes()
            name = vault.backup("independent", blob=old)
            book.put("independent_backup", {**row, "digest": sha256(old).hexdigest()})
        status = http.get("/api/state").json()
        assert {manual, name}.issubset(status["backups"])
        assert status["backupStatus"]["exported"] and not status["backupStatus"]["filename"]
        meta = json.dumps(dict(password=PW)).encode() + b"\n"
        local = http.post("/api/backup", json={"name": manual}).content
        assert http.post("/api/restore", content=meta + local).json()["matched"] == "untracked"
        assert not http.get("/api/state").json()["backupStatus"]["latestVerified"]
        assert http.post("/api/backup", json={"name": name}).content == old
        assert http.post("/api/restore", content=meta + old).json()["matched"] == "latest"
        assert http.get("/api/state").json()["backupStatus"]["latestVerified"]
        saved = http.post("/api/backup", json={"toFolder": storage(http)["backup"]}).json()["name"]
        assert saved not in (manual, name)
        assert http.post("/api/restore", content=meta + old).json()["matched"] == "earlier"
        assert not http.get("/api/state").json()["backupStatus"]["latestVerified"]
        assert http.post(
            "/api/restore", content=json.dumps(dict(password=PW, confirm="恢复")).encode() + b"\n" + local
        ).is_success
        sign_in(http, "unlock")
        assert http.get("/api/state").json()["current"]["net"] == "147.11"


@pytest.mark.parametrize("to_folder", [True, False], ids=["folder", "download"])
@pytest.mark.parametrize("password", [PW, "secondary-passphrase"], ids=["same-password", "own-password"])
def test_one_file_restores_in_a_fresh_profile(tmp_path, to_folder, password, monkeypatch):
    # Two exports in the same second must remain distinguishable when archived together.
    monkeypatch.setattr(backup_status, "stamp", lambda: today() + "T16:30:00+08:00")
    with client(tmp_path / "original") as http:
        sign_in(http)
        assert add_account(http).is_success
        params = {"toFolder": storage(http)["backup"]} if to_folder else {}
        if password != PW:
            params["password"] = password
        assert http.post("/api/backup", json=params).is_success
        first = http.get("/api/state").json()["backupStatus"]
        response = http.post("/api/backup", json=params)
        assert response.is_success
        info = http.get("/api/state").json()["backupStatus"]
        assert info["filename"] != first["filename"] and info["exported"] == first["exported"]
        assert info["destination"] == ("folder" if to_folder else "download")
        if to_folder:
            assert response.json()["name"] == info["filename"]
            blob = (tmp_path / "original" / "backups" / info["filename"]).read_bytes()
        else:
            assert info["filename"] in response.headers["content-disposition"]
            blob = response.content
        assert add_account(http, "after-export").is_success

    with client(tmp_path / "new") as other:
        request = json.dumps(dict(password=password, confirm="恢复")).encode() + b"\n" + blob
        restored = other.post("/api/restore", content=request)
        assert restored.is_success
        other.headers.update({"Authorization": "Bearer " + restored.json()["token"]})
        state = other.get("/api/state").json()
        assert state["current"]["net"] == "147.11"
        assert state["storage"]["backup"] == str(tmp_path / "new" / "backups")
        assert state["backupStatus"]["filename"] == info["filename"]
        assert state["backupStatus"]["latestVerified"]
        verified = other.post(
            "/api/restore", content=json.dumps(dict(password=password)).encode() + b"\n" + blob
        )
        assert verified.json()["matched"] == "latest"


def test_manual_backup_failed_creation_never_marks_success(tmp_path, monkeypatch):
    with client(tmp_path) as http:
        sign_in(http)
        folder = storage(http)["backup"]
        saved = http.post("/api/backup", json={"toFolder": folder}).json()["name"]
        snapshot = http.get("/api/state").json()
        prior = (tmp_path / "backups" / saved).read_bytes()
        for payload in [{"toFolder": str(tmp_path / "other")}, {"toFolder": folder, "password": "short"}]:
            assert http.post("/api/backup", json=payload).status_code in (409, 422)
        monkeypatch.setattr(store, "atomic_write", lambda *a: (_ for _ in ()).throw(OSError("disk full")))
        assert http.post("/api/backup", json={"toFolder": folder}).status_code == 507
        state = http.get("/api/state").json()
        assert (
            state["backupStatus"] == snapshot["backupStatus"] and state["backups"] == snapshot["backups"]
        )
        assert (tmp_path / "backups" / saved).read_bytes() == prior
