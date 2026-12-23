"""Local sign-in and conversion of password-only books, always on synthetic data."""

import json
from pathlib import Path

import pytest
from legacy_profile import PASSWORD, legacy_blob
from local_api import client

from worthline import profiles, store
from worthline.locations import LocalSettings

NAME = "本地.Café-01@测试"
ALTERNATE = "synthetic-backup-2026"


def auth(http, action="unlock", username=NAME, password=PASSWORD):
    return http.post("/api/auth", json={"action": action, "username": username, "password": password})


def attach(http, response):
    assert response.status_code == 200, response.text
    http.headers["authorization"] = "Bearer " + response.json()["token"]
    return http.get("/api/state").json()


def restore(http, blob, **meta):
    return http.post("/api/restore", content=json.dumps(meta).encode() + b"\n" + blob)


@pytest.fixture(scope="module")
def legacy():
    return legacy_blob()


def test_no_missing_or_invalid_name_or_password(tmp_path):
    with client(tmp_path) as http:
        assert http.post("/api/auth", json={"action": "create", "password": PASSWORD}).status_code == 422
        for name in (
            None,
            False,
            123,
            [],
            {},
            "",
            " ",
            ".-_@",
            " 甲",
            "a b",
            "a/b",
            "a\nb",
            "a\u200db",
            "甲" * 33,
        ):
            assert auth(http, "create", name).status_code == 422
        for password in (None, 123, "", "short", "        ", " password", "password ", "a" * 257):
            assert auth(http, "create", NAME, password).status_code == 422
        assert http.get("/api/status").json()["exists"] is False
        assert not (tmp_path / "worthline.wlv").exists()
        assert http.get("/api/state").status_code == 401


def test_both_fields_required_and_never_returned_to_locked_page(tmp_path):
    with client(tmp_path) as http:
        first = auth(http, "create")
        state = attach(http, first)
        assert state["storage"]["username"] == NAME
        assert PASSWORD not in json.dumps(state)
        path = tmp_path / "worthline.wlv"
        initial = path.read_bytes()
        assert initial.startswith(store.MAGIC)
        assert NAME.encode() not in initial and PASSWORD.encode() not in initial
        assert http.post("/api/lock", json={}).status_code == 200
        status = http.get("/api/status")
        assert not status.json()["needsAccount"] and "username" not in status.text
        assert NAME not in status.text and NAME not in first.text
        assert http.post("/api/auth", json={"action": "unlock", "password": PASSWORD}).status_code == 422
        assert http.post("/api/auth", json={"action": "unlock", "username": NAME}).status_code == 422
        wrong_name = auth(http, username=NAME.lower())
        wrong_password = auth(http, password="another-password")
        assert wrong_name.status_code == wrong_password.status_code == 422
        assert wrong_name.json() == wrong_password.json()
        assert http.get("/api/state").status_code == 401
        assert auth(http, "bind", "rebind").status_code == 409
        assert path.read_bytes() == initial
        second = auth(http, username=NAME.replace("é", "e\u0301"))
        assert http.get("/api/state").status_code == 401
        assert attach(http, second)["storage"]["username"] == NAME
        assert first.json()["token"] != second.json()["token"]
        assert auth(http, "demo").status_code == 409


def test_failed_logins_remain_throttled_across_demo_and_unrelated_verifications(tmp_path, legacy):
    with client(tmp_path) as http:
        rt = http.app.state.runtime
        attach(http, auth(http, "create"))
        assert http.post("/api/lock", json={}).status_code == 200
        for _ in range(3):
            assert auth(http, username="wrong").status_code == 422
        attach(http, auth(http, "demo"))
        assert http.post("/api/lock", json={}).status_code == 200
        other = rt.inspect(legacy, PASSWORD, None)
        other.close()
        assert auth(http, password="bad-password").status_code == 422
        assert auth(http).status_code == 429
        rt.last_failure -= 61
        attach(http, auth(http))
        assert rt.failures == 0


def test_independent_backup_requires_original_name_and_its_own_password(tmp_path):
    with client(tmp_path / "original") as http:
        attach(http, auth(http, "create"))
        for invalid in (False, [], " " * 9, " leading-space"):
            assert http.post("/api/backup", json={"password": invalid}).status_code == 422
        result = http.post("/api/backup", json={"password": ALTERNATE})
        assert result.status_code == 200
        blob = result.content
        assert blob.startswith(store.MAGIC) and NAME.encode() not in blob
    with client(tmp_path / "destination") as target:
        for username, password in (("", ALTERNATE), ("wrong", ALTERNATE), (NAME, PASSWORD)):
            assert (
                restore(target, blob, username=username, password=password, confirm="恢复").status_code
                == 422
            )
        assert not target.get("/api/status").json()["exists"]
        checked = restore(target, blob, username=NAME, password=ALTERNATE)
        assert not checked.json()["needsAccount"]
        assert not target.get("/api/status").json()["exists"]
        result = restore(
            target, blob, username=NAME, password=ALTERNATE, newUsername="ignored", confirm="恢复"
        )
        assert attach(target, result)["storage"]["username"] == NAME
        target.post("/api/lock", json={})
        assert auth(target).status_code == 422
        assert auth(target, password=ALTERNATE).status_code == 200


def test_legacy_custom_location_upgrades_only_once_and_preserves_all_records(tmp_path, legacy):
    home, data, copies = (tmp_path / name for name in ("本机", "主数据", "自动备份"))
    data.mkdir()
    copies.mkdir()
    settings = LocalSettings(home, ledger=str(data), backup=str(copies))
    settings.save()
    settings.path.write_bytes(legacy)
    before = store.Vault.load(None, legacy, PASSWORD)
    image = before.ledger.db.serialize()
    before.close()
    with client(home) as http:
        assert http.get("/api/status").json()["needsAccount"]
        assert auth(http, "unlock").status_code == 409
        assert auth(http, "bind", password=ALTERNATE).status_code == 422
        assert auth(http, "bind", username="").status_code == 422
        assert settings.path.read_bytes() == legacy and not list(copies.iterdir())
        state = attach(http, auth(http, "bind"))
        assert state["storage"]["username"] == NAME
        assert state["current"]["net"] == "9876.54"
        assert state["rev"] == 1 and len(state["reports"]) == 1
        assert not http.get("/api/status").json()["needsAccount"]
        (backup,) = copies.glob("*-before-account.wlb")
        assert backup.read_bytes() == legacy
        assert http.app.state.runtime.vault.ledger.db.serialize() == image
        assert not (home / "worthline.wlv").exists()
        assert NAME.encode() not in (home / "local-settings.json").read_bytes()
    with client(home) as http:
        assert auth(http, "bind", username="another").status_code == 409
        assert auth(http, username="another").status_code == 422
        assert attach(http, auth(http))["current"]["net"] == "9876.54"
        assert http.app.state.runtime.vault.ledger.db.serialize() == image
        assert len(list(copies.glob("*-before-account.wlb"))) == 1


@pytest.mark.parametrize("failure", ["backup", "readback", "persist", "external"])
def test_legacy_upgrade_fails_closed_without_overwriting(tmp_path, monkeypatch, legacy, failure):
    path = tmp_path / "worthline.wlv"
    path.write_bytes(legacy)
    write = store.atomic_write

    def faulty_write(dest, data):
        if dest.name.endswith("-before-account.wlb"):
            if failure == "backup":
                raise OSError("disk full")
            if failure == "readback":
                data = data[:-1]
            if failure == "external":
                path.write_bytes(b"changed externally")
        if dest == path and failure == "persist":
            raise OSError("unavailable")
        write(dest, data)

    monkeypatch.setattr(store, "atomic_write", faulty_write)
    with client(tmp_path) as http:
        assert auth(http, "bind").status_code == (409 if failure == "external" else 507)
        assert http.get("/api/state").status_code == 401
        assert http.app.state.runtime.vault is None
    assert path.read_bytes() == (b"changed externally" if failure == "external" else legacy)


def test_old_backup_verification_never_binds_and_restore_requires_an_explicit_name(tmp_path, legacy):
    with client(tmp_path) as http:
        checked = restore(http, legacy, password=PASSWORD)
        assert checked.json()["needsAccount"]
        counts = checked.json()["counts"]
        assert counts["position"] == counts["snapshot"] == counts["evidence"] == 1
        assert restore(http, legacy, username=NAME, password=PASSWORD, confirm="恢复").status_code == 422
        assert not (tmp_path / "worthline.wlv").exists()
        result = restore(http, legacy, password=PASSWORD, newUsername=NAME, confirm="恢复")
        state = attach(http, result)
        assert state["storage"]["username"] == NAME
        assert state["current"]["net"] == "9876.54"
        assert (tmp_path / "worthline.wlv").read_bytes().startswith(store.MAGIC)
        http.post("/api/lock", json={})
        assert auth(http, username="wrong").status_code == 422
        assert attach(http, auth(http))["current"]["net"] == "9876.54"


def test_legacy_password_with_edge_spaces_still_opens_after_upgrade(tmp_path):
    old = " old-pass "
    (tmp_path / "worthline.wlv").write_bytes(legacy_blob(old))
    with client(tmp_path) as http:
        attach(http, auth(http, "bind", password=old))
        http.post("/api/lock", json={})
        assert auth(http, password=old.strip()).status_code == 422
        assert auth(http, password=old).status_code == 200


SECOND = "小李.02"
SECOND_PASSWORD = "another-local-synthetic-pass"


def lock(http):
    assert http.post("/api/lock", json={}).status_code == 200
    assert http.get("/api/state").status_code == 401


def put_balance(http, amount, label):
    rev = http.get("/api/state").json()["rev"]
    res = http.post(
        "/api/mutate/position",
        json=dict(rev=rev, name=label, value=amount, unit="CNY", category="活期", on="2025-01-01"),
    )
    assert res.status_code == 200, res.text


def test_original_named_ledger_is_indexed_only_after_success(tmp_path):
    initial = store.Vault.create(tmp_path, PASSWORD, NAME)
    initial.close()
    original = (tmp_path / "worthline.wlv").read_bytes()
    with client(tmp_path) as http:
        status = http.get("/api/status").json()
        assert status["exists"] and not status["canAddAccount"] and not status["needsAccount"]
        assert auth(http, "create", SECOND).status_code == 409
        assert auth(http, username=SECOND).status_code == 422
        assert not (tmp_path / profiles.INDEX).exists()
        assert attach(http, auth(http))["storage"]["username"] == NAME
        assert (tmp_path / "worthline.wlv").read_bytes() == original
        lock(http)
        assert http.get("/api/status").json()["canAddAccount"]
        assert auth(http, "create", NAME.replace("é", "e\u0301")).status_code == 409
        attach(http, auth(http, "create", SECOND))
    index = (tmp_path / profiles.INDEX).read_text(encoding="utf-8")
    assert NAME not in index and SECOND not in index and PASSWORD not in index
    assert (tmp_path / "worthline.wlv").read_bytes() == original
    assert all(SECOND not in p.name for p in tmp_path.rglob("*"))


def test_two_profiles_have_separate_settings_data_sessions_and_backup_reminders(tmp_path):
    with client(tmp_path) as http:
        first = attach(http, auth(http, "create"))
        token = http.headers["authorization"]
        rt = http.app.state.runtime
        put_balance(http, "50.31", "仅甲持有")
        rt.previews["old"] = "private"
        rt.pins["old"] = "private"
        assert http.post("/api/storage", json=dict(target="idle", minutes=5)).is_success
        download = http.post("/api/backup", json=dict(password=ALTERNATE))
        filename = download.headers["content-disposition"]
        assert first["storage"]["backupTag"] in filename and NAME not in filename
        daily = http.post("/api/backup", json={"name": first["backups"][0]})
        assert daily.content.startswith(store.MAGIC)
        assert first["storage"]["backupTag"] in daily.headers["content-disposition"]
        assert auth(http, "create", SECOND).status_code == 409
        assert (
            restore(
                http,
                download.content,
                mode="new",
                username=NAME,
                password=ALTERNATE,
                newUsername=SECOND,
                confirm="恢复",
            ).status_code
            == 409
        )
        lock(http)
        assert not rt.previews and not rt.pins
        status = http.get("/api/status")
        assert NAME not in status.text and status.json()["idle"] == 900
        assert auth(http, "create").status_code == 409
        second = attach(http, auth(http, "create", SECOND, SECOND_PASSWORD))
        assert second["storage"]["minutes"] == 15 and not second["positions"]
        assert second["storage"]["backupTag"] != first["storage"]["backupTag"]
        assert not second["backupStatus"]["exported"] and second["backupStatus"]["exportDue"]
        assert first["storage"]["ledger"] != second["storage"]["ledger"]
        assert first["storage"]["backup"] != second["storage"]["backup"]
        assert auth(http).status_code == 409
        for route in ("backup", "lock", "storage"):
            assert (
                http.post("/api/" + route, json={}, headers={"authorization": token}).status_code == 401
            )
        assert http.get("/api/state", headers={"authorization": token}).status_code == 401
        put_balance(http, "72.33", "仅乙持有")
        assert http.post("/api/storage", json=dict(target="idle", minutes=60)).is_success
        before = rt.path.read_bytes()
        for confirm in ("", "恢复"):
            cross = restore(
                http, download.content, username=NAME, password=ALTERNATE, mode="current", confirm=confirm
            )
            assert cross.status_code == 409 and "仅甲持有" not in cross.text
        assert before == rt.path.read_bytes()
        assert not http.get("/api/state").json()["backupStatus"]["verified"]
        assert not any("before-restore" in x for x in rt.vault.backups())
        lock(http)
        assert auth(http, username=SECOND).status_code == 422
        assert auth(http, username="不存在").json() == auth(http, password=SECOND_PASSWORD).json()
        assert (
            restore(
                http, download.content, username=NAME, password=ALTERNATE, mode="current", confirm="恢复"
            ).status_code
            == 401
        )
        assert (
            restore(
                http, download.content, username=NAME, password=ALTERNATE, mode="new", confirm="恢复"
            ).status_code
            == 409
        )
    with client(tmp_path) as http:
        state = attach(http, auth(http))
        assert state["storage"]["minutes"] == 5 and state["current"]["net"] == "50.31"
        assert state["storage"]["backupTag"] == first["storage"]["backupTag"]
        assert (
            restore(http, download.content, username=NAME, password=ALTERNATE).json()["matched"]
            == "latest"
        )
        lock(http)
        state = attach(http, auth(http, username=SECOND, password=SECOND_PASSWORD))
        assert state["storage"]["minutes"] == 60 and state["current"]["net"] == "72.33"
        assert state["storage"]["backupTag"] == second["storage"]["backupTag"]
        assert not state["backupStatus"]["exported"]


def test_shared_locations_and_restore_keep_current_user_password_and_paths(tmp_path):
    root, shared = tmp_path / "本机", tmp_path / "共享"
    with client(root) as http:
        states = []
        for name, amount in [(NAME, "50.00"), (SECOND, "75.00")]:
            attach(http, auth(http, "create", name))
            put_balance(http, amount, name + "的测试")
            for target in ("backup", "ledger"):
                assert http.post(
                    "/api/storage", json=dict(target=target, folder=str(shared), password=PASSWORD)
                ).is_success
            assert http.post("/api/backup", json={"local": True}).is_success
            state = http.get("/api/state").json()
            states.append(state)
            lock(http)
        for state in states:
            tag = state["storage"]["backupTag"]
            assert tag in state["storage"]["filename"]
            assert all(tag in name for name in state["backups"])
        assert states[0]["storage"]["filename"] != states[1]["storage"]["filename"]
        assert set(states[0]["backups"]).isdisjoint(states[1]["backups"])
        primary = shared / states[0]["storage"]["filename"]
        original = primary.read_bytes()
        attach(http, auth(http, username=SECOND))
        for foreign in states[0]["backups"]:
            assert http.post("/api/backup", json=dict(name=foreign)).status_code == 422
        copy = http.post("/api/backup", json=dict(password=ALTERNATE)).content
        put_balance(http, "9.90", "应被还原")
        old_token = http.headers["authorization"]
        result = restore(http, copy, username=SECOND, password=ALTERNATE, confirm="恢复", mode="current")
        state = attach(http, result)
        assert http.headers["authorization"] != old_token
        assert state["current"]["net"] == "75.00" and state["storage"] == states[1]["storage"]
        assert state["backupStatus"]["latestVerified"]
        saved = next(name for name in state["backups"] if name.endswith("-before-restore.wlb"))
        data = http.post("/api/backup", json=dict(name=saved)).content
        before = store.Vault.load(None, data, PASSWORD, SECOND)
        assert len(before.ledger.all("position")) == 2
        before.close()
        assert primary.read_bytes() == original
        lock(http)
    with client(root) as http:
        assert auth(http, username=SECOND, password=ALTERNATE).status_code == 422
        assert attach(http, auth(http, username=SECOND))["current"]["net"] == "75.00"
        lock(http)
        assert attach(http, auth(http))["current"]["net"] == "50.00"


def test_restore_new_copy_preserves_original_and_starts_its_own_backup_history(tmp_path, legacy):
    with client(tmp_path) as http:
        attach(http, auth(http, "create"))
        put_balance(http, "42.55", "写入备份")
        blob = http.post("/api/backup", json=dict(password=ALTERNATE)).content
        put_balance(http, "3.00", "原账本独有")
        assert restore(http, legacy, password=PASSWORD, mode="current", confirm="恢复").status_code == 409
        lock(http)
        original = (tmp_path / "worthline.wlv").read_bytes()
        opts = dict(mode="new", username=NAME, password=ALTERNATE)
        checked = restore(http, blob, **opts)
        assert checked.is_success and not checked.json()["needsAccount"] and checked.json()["nameInUse"]
        assert not (tmp_path / profiles.USERS).exists()
        assert restore(http, blob, **opts, newUsername=NAME, confirm="恢复").status_code == 409
        copy = attach(http, restore(http, blob, **opts, newUsername=SECOND, confirm="恢复"))
        assert copy["storage"]["username"] == SECOND
        assert copy["current"]["net"] == "42.55" and copy["backupStatus"]["exportDue"]
        assert not copy["backupStatus"]["verified"]
        assert not any("before-restore" in name for name in copy["backups"])
        assert not restore(http, blob, username=NAME, password=ALTERNATE).is_success
        lock(http)
        restored = attach(
            http,
            restore(http, legacy, mode="new", password=PASSWORD, newUsername="迁移副本", confirm="恢复"),
        )
        assert restored["current"]["net"] == "9876.54" and len(restored["reports"]) == 1
        lock(http)
        assert (tmp_path / "worthline.wlv").read_bytes() == original
    with client(tmp_path) as http:
        assert attach(http, auth(http, username=SECOND, password=ALTERNATE))["current"]["net"] == "42.55"
        lock(http)
        assert attach(http, auth(http))["current"]["net"] == "45.55"


def test_failed_new_user_write_does_not_reserve_a_name_or_replace_anything(tmp_path, monkeypatch):
    with client(tmp_path) as http:
        attach(http, auth(http, "create"))
        lock(http)
        original = (tmp_path / "worthline.wlv").read_bytes()
        with monkeypatch.context() as patch:
            patch.setattr(store, "atomic_write", lambda *a: (_ for _ in ()).throw(OSError("full")))
            assert auth(http, "create", SECOND).status_code == 507
        assert not list((tmp_path / profiles.USERS).iterdir())
        assert original == (tmp_path / "worthline.wlv").read_bytes()
        attach(http, auth(http, "create", SECOND))
        lock(http)
        assert auth(http, "create", SECOND).status_code == 409


def test_offline_or_damaged_profile_never_switches_target(tmp_path):
    with client(tmp_path) as http:
        attach(http, auth(http, "create"))
        lock(http)
        second = attach(http, auth(http, "create", SECOND))
        home = Path(second["storage"]["defaultLedger"])
        lock(http)
        (home / "worthline.wlv").rename(home / "offline.wlv")
        assert auth(http, username=SECOND).status_code == 409
        assert auth(http, "create", SECOND).status_code == 409
        assert not (home / "worthline.wlv").exists()
        (home / "local-settings.json").write_text("broken")
        assert auth(http, username=SECOND).status_code == 422
        assert attach(http, auth(http))["storage"]["username"] == NAME
        lock(http)
        (tmp_path / "local-settings.json").write_text("invalid")
        (home / "offline.wlv").rename(home / "worthline.wlv")
        (home / "local-settings.json").unlink()
    with client(tmp_path) as http:
        assert auth(http).status_code == 422
        assert attach(http, auth(http, username=SECOND))["storage"]["username"] == SECOND
    (tmp_path / profiles.INDEX).rename(tmp_path / "old-index")
    with client(tmp_path) as http:
        assert http.get("/api/status").json()["storageError"]
        assert auth(http, "create", "third").status_code == 422
        assert not (tmp_path / profiles.INDEX).exists()


def test_changed_ledger_or_bad_safety_copy_blocks_in_place_restore(tmp_path, monkeypatch):
    with client(tmp_path) as http:
        attach(http, auth(http, "create"))
        put_balance(http, "13.14", "原值")
        blob = http.post("/api/backup", json={}).content
        opts = dict(mode="current", username=NAME, password=PASSWORD)
        rev = restore(http, blob, **opts).json()["expectedRev"]
        put_balance(http, "52.00", "验证后新增")
        current = (tmp_path / "worthline.wlv").read_bytes()
        stale = restore(http, blob, **opts, confirm="恢复", expectedRev=rev)
        assert stale.status_code == 409 and "重新验证" in stale.text
        assert (tmp_path / "worthline.wlv").read_bytes() == current
        rev = restore(http, blob, **opts).json()["expectedRev"]
        current = (tmp_path / "worthline.wlv").read_bytes()
        write = store.atomic_write

        def truncate(dest, data):
            write(dest, data[:-1] if dest.name.endswith("-before-restore.wlb") else data)

        monkeypatch.setattr(store, "atomic_write", truncate)
        assert restore(http, blob, **opts, confirm="恢复", expectedRev=rev).status_code == 507
        assert (tmp_path / "worthline.wlv").read_bytes() == current
        assert http.get("/api/state").json()["current"]["net"] == "65.14"


def test_missing_index_write_can_be_retried_without_recreating_the_vault(tmp_path, monkeypatch):
    with client(tmp_path) as http:
        with monkeypatch.context() as patch:
            patch.setattr(profiles, "atomic_write", lambda *a: (_ for _ in ()).throw(OSError("full")))
            state = attach(http, auth(http, "create"))
            assert "暂时无法新增用户" in state["warning"]
            put_balance(http, "333.33", "旧设备")
            lock(http)
            assert auth(http, "create", SECOND).status_code == 409
            assert not http.get("/api/status").json()["canAddAccount"]
        state = attach(http, auth(http))
        assert state["current"]["net"] == "333.33" and not state["warning"]
        lock(http)
        assert http.get("/api/status").json()["canAddAccount"]
        attach(http, auth(http, "create", SECOND))
        lock(http)
        assert attach(http, auth(http))["current"]["net"] == "333.33"


def test_shared_daily_retention_only_prunes_current_account(tmp_path):
    from datetime import date, timedelta

    shared = tmp_path / "shared"
    with client(tmp_path / "data") as http:
        tags = []
        for user in (NAME, SECOND):
            attach(http, auth(http, "create", user))
            assert http.post("/api/storage", json=dict(target="backup", folder=str(shared))).is_success
            tags.append(http.get("/api/state").json()["storage"]["backupTag"])
            lock(http)
        for tag in tags:
            for offset in range(32):
                day = date(2023, 1, 1) + timedelta(days=offset)
                (shared / f"{day}-{tag}-daily.wlb").write_bytes(b"old synthetic placeholder")
        state = attach(http, auth(http, username=SECOND))
        assert len(list(shared.glob(f"*-{tags[0]}-daily.wlb"))) == 32
        assert len(list(shared.glob(f"*-{tags[1]}-daily.wlb"))) == 30
        assert all(tags[1] in n for n in state["backups"])


def test_binding_preserves_old_files_without_counting_them_as_named_backups(tmp_path):
    original = legacy_blob(with_backup=True)
    (tmp_path / "worthline.wlv").write_bytes(original)
    with client(tmp_path) as http:
        state = attach(http, auth(http, "bind"))
        assert state["backupStatus"]["exportDue"] and not state["backupStatus"]["filename"]
        assert next((tmp_path / "backups").glob("*-before-account.wlb")).read_bytes() == original
        previous = http.app.state.runtime.vault.ledger.all("independent_backup")[0]
        assert previous["beforeLogin"] and previous["filename"] == "before.wlb"
        name = http.post("/api/backup", json={"toFolder": state["storage"]["backup"]}).json()["name"]
        assert http.get("/api/state").json()["backupStatus"]["filename"] == name


@pytest.mark.parametrize("dest", ["default", "other", "download"])
@pytest.mark.parametrize("password", [PASSWORD, ALTERNATE])
def test_portable_backup_matrix(tmp_path, dest, password):
    other = tmp_path / "other"
    other.mkdir()
    with client(tmp_path / "original") as http:
        state = attach(http, auth(http, "create"))
        put_balance(http, "12.34", "测试")
        request = {} if password == PASSWORD else {"password": password}
        if dest == "default":
            request["toFolder"] = state["storage"]["backup"]
        elif dest == "other":
            request["exportFolder"] = str(other)
        response = http.post("/api/backup", json=request)
        assert response.is_success
        info = http.get("/api/state").json()["backupStatus"]
        name = info["filename"]
        assert name.endswith(".wlb") and NAME not in name and not info["latestVerified"]
        if dest == "download":
            assert name in response.headers["content-disposition"]
            blob = response.content
        else:
            folder = other if dest == "other" else Path(state["storage"]["backup"])
            blob = (folder / name).read_bytes()
    with client(tmp_path / "new") as http:
        state = attach(
            http, restore(http, blob, username=NAME, password=password, mode="new", confirm="恢复")
        )
        assert state["current"]["net"] == "12.34"
        assert state["backupStatus"]["filename"] == name and state["backupStatus"]["latestVerified"]
