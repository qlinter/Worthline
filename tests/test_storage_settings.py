"""Drive changes against disposable profiles only."""

import json
from time import monotonic

import pytest
from local_api import client
from local_api import sign_in as login

from worthline import locations, store
from worthline.common import Issue, today

USER = "test-storage"
PW = "synthetic-storage-pass"


def sign_in(http, action="create"):
    return login(http, USER, PW, action)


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
        assert add_account(http).status_code == 200
        assert list(shared.glob("*-daily.wlb"))
        assert http.post("/api/backup", json={"local": True}).status_code == 200
        state = http.get("/api/state").json()
        assert state["backupStatus"]["exported"]
        names = state["backups"]
        assert len(names) == 3
        name = names[0]
        assert "manual" in name
        payload = http.post("/api/backup", json={"name": name}).content
        assert payload == (shared / name).read_bytes()
        with pytest.raises(Issue, match="账户名或密码"):
            store.Vault.load(None, payload, "incorrect-key", USER)
        backup = store.Vault.load(None, payload, PW, USER)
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
        meta = json.dumps({"username": USER, "password": PW, "confirm": "恢复"}).encode()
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
            assert (
                http.post("/api/auth", json=dict(action=action, username=USER, password=PW)).status_code
                == 409
            )
        assert not (home / "worthline.wlv").exists()


def test_program_picker_and_idle_lock(tmp_path):
    with client(tmp_path) as http:
        route = "/api/storage/folder"
        params = {"action": "browse", "target": "ledger"}
        assert http.post(route, json=params).status_code == 401
        sign_in(http)
        (tmp_path / "子目录").mkdir()
        info = http.post(route, json=params).json()
        assert info["folder"] == str(tmp_path) and "子目录" in info["entries"]
        assert "worthline.wlv" not in info["entries"]
        assert http.post(route, json={**params, "folder": ""}).json()["entries"]
        for path in ["../", "//server/share", str(tmp_path / "missing")]:
            assert http.post(route, json={**params, "folder": path}).status_code == 422
        assert not (tmp_path / "missing").exists()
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


def test_manual_backup_writes_only_to_current_folder_and_requires_verification(tmp_path):
    target = tmp_path / "自定导出备份"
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
        (tmp_path / "detached").rename(target)
        result = http.post("/api/backup", json=export)
        assert result.is_success
        name = result.json()["name"]
        assert name.endswith("-manual.wlb")
        data = (target / name).read_bytes()
        assert data == http.post("/api/backup", json=dict(name=name)).content
        with pytest.raises(Issue, match="账户名或密码"):
            store.Vault.load(None, data, PW, USER)
        status = http.get("/api/state").json()["backupStatus"]
        assert status["exported"] and not status["latestVerified"]
        meta = json.dumps(dict(username=USER, password=password)).encode()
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
        assert (
            http.post(
                "/api/auth", json={"action": "create", "username": USER, "password": PW}
            ).status_code
            == 422
        )
        assert not (tmp_path / "worthline.wlv").exists()


def test_missing_default_vault_never_silently_recreates_itself(tmp_path):
    with client(tmp_path) as http:
        sign_in(http)
        primary = tmp_path / "worthline.wlv"
        primary.rename(tmp_path / "detached.wlv")
        assert add_account(http).status_code == 507
        assert not primary.exists()
        assert http.get("/api/state").json()["positions"] == []


def test_replaced_ledger_cannot_be_overwritten_by_an_open_session(tmp_path):
    with client(tmp_path) as http:
        sign_in(http)
        active = tmp_path / "worthline.wlv"
        backup = http.post("/api/backup", json={}).content
        # The restored copy is valid, and can have the same revision and login.
        old = active.read_bytes()
        active.write_bytes(backup)
        assert add_account(http).status_code == 409
        assert not http.get("/api/state").json()["positions"]
        assert set_location(http, "ledger", tmp_path / "other").status_code == 409
        request = json.dumps({"username": USER, "password": PW, "confirm": "恢复"}).encode() + b"\n" + old
        assert http.post("/api/restore", content=request).status_code == 409
        assert active.read_bytes() == backup
        http.post("/api/lock", json={})
        sign_in(http, "unlock")
        assert add_account(http).status_code == 200


def set_frequency(http, frequency):
    return http.post("/api/storage", json=dict(target="frequency", frequency=frequency))


def test_automatic_schedule_is_local_and_backwards_compatible(tmp_path, monkeypatch):
    with client(tmp_path) as http:
        assert set_frequency(http, "weekly").status_code == 401
        sign_in(http)
        assert storage(http)["backupFrequency"] == "rolling"
        assert http.post("/api/storage", json=dict(target="idle", minutes=10)).is_success
        config = tmp_path / locations.CONFIG
        old = json.loads(config.read_text())
        del old["frequency"]
        config.write_text(json.dumps(old))
    with client(tmp_path) as http:
        sign_in(http, "unlock")
        prior = storage(http)
        assert prior["backupFrequency"] == "rolling"
        for value in (None, True, {}, [], -1, "monthlyy", "manual"):
            assert set_frequency(http, value).status_code == 422
        before = config.read_bytes()
        with monkeypatch.context() as m:
            m.setattr(locations, "atomic_write", lambda *a: (_ for _ in ()).throw(OSError("failure")))
            assert set_frequency(http, "off").status_code == 507
        assert storage(http) == prior and config.read_bytes() == before
        assert set_frequency(http, "weekly").is_success
        raw = http.post("/api/backup", json={}).content
        assert set_frequency(http, "off").is_success
        meta = json.dumps({"username": USER, "password": PW, "confirm": "恢复"}).encode()
        result = http.post("/api/restore", content=meta + b"\n" + raw)
        assert result.is_success
        http.headers.update({"Authorization": "Bearer " + result.json()["token"]})
        assert storage(http)["backupFrequency"] == "off"
        assert list((tmp_path / "backups").glob("*-before-restore.wlb"))
    with client(tmp_path) as http:
        sign_in(http, "unlock")
        assert storage(http)["backupFrequency"] == "off" and storage(http)["minutes"] == 10
        assert http.post("/api/lock", json={}).is_success
        other = http.post("/api/auth", json=dict(action="create", username="second", password=PW))
        http.headers.update({"Authorization": "Bearer " + other.json()["token"]})
        assert storage(http)["backupFrequency"] == "rolling"


@pytest.mark.parametrize(
    "frequency, suffix, begin, boundary",
    [
        ("hourly", "hourly", "2026-11-25T15:00:00", "2026-11-25T16:00:00"),
        ("daily", "once", "2026-11-26T08:00:00", "2026-11-27T00:00:00"),
        ("weekly", "weekly", "2026-11-23T15:10:33", "2026-11-30T00:00:00"),
        ("monthly", "monthly", "2026-12-01T10:05:12", "2027-01-01T00:00:00"),
    ],
)
def test_fixed_backup_periods_tick_once_and_survive_restart(
    tmp_path, monkeypatch, frequency, suffix, begin, boundary
):
    from datetime import datetime, timedelta

    from worthline import runtime

    moment = datetime.fromisoformat(begin)
    monkeypatch.setattr(store, "now", lambda: moment)
    monkeypatch.setattr(runtime, "now", lambda: moment)
    monkeypatch.setattr(runtime, "today", lambda: moment.date().isoformat())
    folder = tmp_path / "backups"
    pattern = "*-" + suffix + ".wlb"
    with client(tmp_path) as http:
        sign_in(http)
        assert add_account(http).is_success
        assert set_frequency(http, frequency).is_success
        first = next(folder.glob(pattern))
        initial = first.read_bytes()
        assert add_account(http, "稍后").is_success
        assert first.read_bytes() == initial
    with client(tmp_path) as http:
        moment = datetime.fromisoformat(boundary) - timedelta(seconds=1)
        sign_in(http, "unlock")
        assert storage(http)["backupFrequency"] == frequency
        assert list(folder.glob(pattern)) == [first]
        assert first.read_bytes() == initial
        moment += timedelta(seconds=1)
        rt = http.app.state.runtime
        rt.tick()
        rt.tick()
        assert len(list(folder.glob(pattern))) == 2
        after = next(p for p in folder.glob(pattern) if p != first)
        other = store.Vault.load(None, after.read_bytes(), PW, USER)
        try:
            assert len(other.ledger.all("position")) == 2
        finally:
            other.close()
        assert not http.get("/api/state").json()["backupStatus"]["exported"]
        http.post("/api/lock", json={})
        moment += timedelta(days=35)
        rt.tick()
        assert len(list(folder.glob(pattern))) == 2
        sign_in(http, "unlock")
        assert len(list(folder.glob(pattern))) == 3


def test_rolling_save_off_and_retention_are_distinct(tmp_path):
    with client(tmp_path / "profile") as http:
        sign_in(http)
        shared = tmp_path / "shared"
        assert set_location(http, "backup", shared).is_success
        assert add_account(http).is_success
        daily = next(shared.glob("*-daily.wlb"))
        before = daily.read_bytes()
        assert add_account(http, "second").is_success
        assert daily.read_bytes() != before and len(list(shared.glob("*-daily.wlb"))) == 1
        assert set_frequency(http, "off").is_success
        before = daily.read_bytes()
        assert add_account(http, "third").is_success
        assert daily.read_bytes() == before
        assert http.post("/api/backup", json={"local": True}).is_success
        assert len(list(shared.glob("*-manual.wlb"))) == 1
        assert set_frequency(http, "save").is_success
        assert http.post("/api/backup", json={"toFolder": str(shared)}).is_success
        assert not list(shared.glob("*-save.wlb"))
        foreign = shared / "2024-01-01-111111-aaaaaa-ffffffffffff-save.wlb"
        foreign.write_bytes(b"other account")
        vault = http.app.state.runtime.vault
        for i in range(32):
            with vault.change("synthetic test") as book:
                book.put("test", {"number": i})
        names = vault.backups()
        assert len([n for n in names if n.endswith("-save.wlb")]) == 30
        assert len([n for n in names if n.endswith("-manual.wlb")]) == 2
        assert len([n for n in names if n.endswith("-folder.wlb")]) == 1
        assert not daily.exists() and foreign.read_bytes() == b"other account"
        assert http.post("/api/backup", json={"name": foreign.name}).status_code == 422


def test_storage_preflight_never_creates_files_and_checks_missing_backup(tmp_path):
    home = tmp_path / "home"
    dest = tmp_path / "future"
    with client(home) as http:
        sign_in(http)
        route = "/api/storage/folder"
        check = dict(action="check", folder=str(dest), target="ledger")
        assert http.post(route, json=check).is_success
        assert not dest.exists()
        backup = tmp_path / "backup"
        assert set_location(http, "backup", backup).is_success
        backup.rename(tmp_path / "disconnected")
        assert "先更改自动备份位置" in http.post(route, json=check).json()["error"]
        assert http.post(route, json={**check, "target": "backup"}).is_success
        assert not dest.exists() and storage(http)["ledger"] == str(home)


def test_corrupt_before_move_copy_aborts_relocation(tmp_path, monkeypatch):
    home = tmp_path / "home"
    with client(home) as http:
        sign_in(http)
        original = store.atomic_write

        def damage(path, blob):
            original(path, b"corrupt" if path.name.endswith("-before-move.wlb") else blob)

        monkeypatch.setattr(store, "atomic_write", damage)
        assert set_location(http, "ledger", tmp_path / "new").status_code == 507
        assert storage(http)["ledger"] == str(home)
        assert (home / "worthline.wlv").exists() and not list((tmp_path / "new").glob("*.wlv"))


def test_custom_export_is_one_off_and_legacy_copies_remain_verifiable(tmp_path):
    home = tmp_path / "home"
    auto = tmp_path / "auto"
    external = tmp_path / "other folder"
    external.mkdir()
    secret = "synthetic-export-password"
    with client(home) as http:
        sign_in(http)
        assert add_account(http).is_success
        assert set_location(http, "backup", auto).is_success
        api = "/api/backup"
        legacy = http.post(api, json={"toFolder": str(auto)}).json()["name"]
        before = http.get("/api/state").json()["backupStatus"]
        for invalid in ["", "relative", "//remote/share", str(tmp_path / "absent"), str(auto / legacy)]:
            assert http.post(api, json={"exportFolder": invalid}).status_code == 422
        assert http.get("/api/state").json()["backupStatus"] == before
        name = http.post(api, json={"exportFolder": str(external), "password": secret}).json()["name"]
        assert name.endswith("-export.wlb") and USER not in name
        assert storage(http)["backup"] == str(auto)
        assert name not in http.get("/api/state").json()["backups"]
        latest = http.post(api, json={"local": True}).json()["name"]
        assert len(list(auto.glob("*-manual.wlb"))) == 2
        for path, password, matched in [
            (auto / legacy, PW, "earlier"),
            (external / name, secret, "earlier"),
            (auto / latest, PW, "latest"),
        ]:
            meta = json.dumps(dict(username=USER, password=password)).encode()
            data = path.read_bytes()
            assert http.post("/api/restore", content=meta + b"\n" + data).json()["matched"] == matched
        assert http.get("/api/state").json()["backupStatus"]["latestVerified"]
        saved = http.post(api, json={"exportFolder": str(auto)}).json()["name"]
        assert saved in http.get("/api/state").json()["backups"]
        assert http.post(api, json={"name": saved}).content == (auto / saved).read_bytes()


@pytest.mark.parametrize(
    ("frequency", "suffix"), [("rolling", "daily"), ("save", "save"), ("weekly", "weekly")]
)
def test_backup_readback_keeps_previous_and_retries_while_unlocked(
    tmp_path, monkeypatch, frequency, suffix
):
    with client(tmp_path) as http:
        sign_in(http)
        rt = http.app.state.runtime
        folder = tmp_path / "backups"
        pattern = f"*-{suffix}.wlb"
        old = {p.name: p.read_bytes() for p in folder.glob(pattern)}
        write = store.atomic_write

        def damage(path, payload):
            write(path, payload[:-1] if path.name.endswith(f"-{suffix}.wlb") else payload)

        with monkeypatch.context() as patch:
            patch.setattr(store, "atomic_write", damage)
            if frequency != "rolling":
                assert set_frequency(http, frequency).is_success
            assert add_account(http).is_success
            assert {p.name: p.read_bytes() for p in folder.glob(pattern)} == old
            assert not list(folder.glob("pending-*"))
            assert rt.vault.backup_retry_at > monotonic()
            assert "备份未完成" in http.post("/api/ping", json={}).json()["warning"]
            assert http.get("/api/state").json()["current"]["net"] == "147.11"
        rt.tick()
        assert {p.name: p.read_bytes() for p in folder.glob(pattern)} == old
        rt.vault.backup_retry_at = monotonic() - 1
        rt.tick()
        rt.tick()
        assert rt.vault.backup_retry_at == 0
        assert not http.post("/api/ping", json={}).json()["warning"]
        files = list(folder.glob(pattern))
        assert len(files) == 1 and files[0].read_bytes() != old.get(files[0].name)
        recovered = store.Vault.load(None, files[0].read_bytes(), PW, USER)
        try:
            assert len(recovered.ledger.all("position")) == 1
        finally:
            recovered.close()


def test_disabling_or_locking_stops_backup_retry(tmp_path):
    with client(tmp_path) as http:
        sign_in(http)
        rt = http.app.state.runtime
        vault = rt.vault
        vault.backup_retry_at = monotonic() - 1
        vault.warning = store.AUTO_WARNING
        assert set_frequency(http, "off").is_success
        assert vault.backup_retry_at == 0 and not vault.warning
        assert set_frequency(http, "save").is_success
        vault.backup_retry_at = monotonic() - 1
        assert http.post("/api/lock", json={}).is_success
        rt.tick()
        assert not list((tmp_path / "backups").glob("*-save.wlb"))
