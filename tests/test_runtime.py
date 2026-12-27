"""Server isolation and encrypted recovery on temporary synthetic data."""

import json
from time import monotonic

import pytest
from local_api import client, sign_in

from worthline import backup_status, ledger, reports, store
from worthline.common import Issue, today
from worthline.runtime import IDLE

USER = "本机-test"
PW = "only-for-testing-2026"


@pytest.fixture
def http(tmp_path):
    with client(tmp_path) as session:
        yield session


def create(http):
    return sign_in(http, USER, PW)


def test_state_reads_only_recent_audits_and_public_batch_summaries(http, monkeypatch):
    create(http)
    vault = http.app.state.runtime.vault
    with vault.change() as book:
        for n in range(45):
            book.audit(str(n))
        for n in range(2):
            book.put(
                "import",
                dict(
                    filename=f"{n}.csv",
                    digest=f"digest{n}",
                    on="2025-01-01",
                    comparison={"main": {"diff": "1.00"}},
                    rows=[{"name": "detail only"}],
                ),
                key=f"batch{n}",
            )
    original = book.all

    def no_full_scan(kind):
        assert kind not in ("audit", "import")
        return original(kind)

    monkeypatch.setattr(book, "all", no_full_scan)
    data = http.get("/api/state").json()
    assert [a["action"] for a in data["audit"]] == [str(n) for n in range(44, 14, -1)]
    assert [r["filename"] for r in data["imports"]] == ["1.csv", "0.csv"]
    assert all("rows" not in r and "digest" not in r for r in data["imports"])
    assert data["imports"][0]["verified"] is None
    assert data["imports"][0]["comparison"]["main"] == {"diff": "1.00"}
    assert http.get("/api/batch/batch1").json()["rows"] == [{"name": "detail only"}]


def test_batch_index_ignores_uncommitted_changes_and_refreshes_after_undo(vault):
    book = vault.ledger
    assert book.import_headers() == []
    with vault.change():
        batch = book.put("import", dict(digest="same", on=today(), comparison={"a": [1]}))
    book.import_headers()[0]["comparison"]["a"].clear()
    assert book.import_headers()[0]["comparison"] == {"a": [1]}
    with book.preview():
        book.put("import", {**batch, "undone": "test"})
        assert not book.active_import("same")
        assert book.import_headers()[0]["undone"] == "test"
    assert book.active_import("same") == {"duplicate": batch["id"], "on": today()}
    assert book.import_headers()[0]["undone"] is None
    with vault.change():
        book.put("import", {**batch, "undone": "applied"})
    assert not book.active_import("same")
    assert book.import_headers()[0]["undone"] == "applied"
    with vault.change():
        book.remove("import", batch["id"])
    assert not book.import_headers()


def put(http, on=None):
    data = {
        "rev": 0,
        "name": "SECRET-SYNTHETIC",
        "value": "1357902468.13",
        "category": "活期",
        "unit": "CNY",
        "on": on or today(),
    }
    return http.post("/api/mutate/position", json=data)


def test_balance_history_changes_are_scoped_ordered_and_backed_up(http):
    create(http)
    vault = http.app.state.runtime.vault
    book = vault.ledger

    def change(command, status=200, **data):
        result = http.post("/api/mutate/" + command, json={"rev": book.rev, **data})
        assert result.status_code == status, result.json()
        return result.json()

    first, middle, end = "2024-01-31", "2024-02-01", "2024-02-02"
    pid = change("position", name="甲", category="活期", unit="CNY", on=first, value=100)["id"]
    path = "/api/position/" + pid + "?full=true"
    original = http.get(path).json()["history"][0]
    with vault.change():
        snap = reports.freeze(
            book, dict(scope="main", kind="month", on=first, items={pid: {"mode": "keep"}})
        )
        for date in (first, middle, end):
            reports.record_estimate(book, date)
    change("balance", id=pid, on=end, value=300)
    change("balance", id=pid, on=end, value=400)
    change("balance", id=pid, on=middle, value=200)
    response = http.get(path).json()
    newest, previous, backfill, initial = response["history"]
    assert initial == original and previous["value"] == "300" and newest["value"] == "400"
    other = change("position", name="乙", category="活期", unit="CNY", on=today(), value=1)["id"]
    assert http.get("/api/position/" + pid).json()["history"] == response["history"]
    patch = dict(id=pid, observation=previous["id"], value="310.000000000000001", on=end, note="更正")
    change("correct_balance", 409, **patch, rev=response["rev"])
    for invalid in (
        dict(id=other),
        dict(on=first),
        dict(value="-1"),
        dict(on="2200-01-01"),
        dict(note="a" * 501),
    ):
        change("correct_balance", 422, **(patch | invalid))
    change("correct_balance", **patch)
    assert http.get(path).json()["holding"]["base"] == "400"
    change("correct_balance", id=pid, observation=original["id"], on=first, value=99)
    assert book.require("estimate", "main:" + first)["net"] == "99.00"
    assert book.require("estimate", "main:" + middle)["net"] == "200.00"
    assert book.require("snapshot", snap["id"]) == snap
    delete = dict(id=pid, observation=newest["id"])
    change("delete_balance", 422, **delete)
    assert not any(f.endswith("-before-history.wlb") for f in vault.backups())
    assert len(http.get(path).json()["history"]) == 4
    change("delete_balance", **delete, confirm=True)
    detail = http.get(path).json()
    assert detail["holding"]["base"] == patch["value"]
    assert detail["history"][0]["note"] == "更正"
    assert book.require("estimate", "family:" + end)["net"] == "310.00"
    backup = next(f for f in vault.backups() if f.endswith("-before-history.wlb"))
    old = store.Vault.load(None, vault.backup_bytes(backup), PW, USER)
    try:
        assert ledger.balance(old.ledger, pid, today()) == 400
    finally:
        old.close()
    change("delete_balance", 404, **delete, confirm=True)
    change("delete_balance", id=pid, observation=backfill["id"], confirm=True)
    assert book.require("estimate", "main:" + middle)["net"] == "99.00"
    change("delete_balance", id=pid, observation=initial["id"], confirm=True)
    assert book.get("estimate", "main:" + first) is None
    change("delete_balance", 422, id=pid, observation=previous["id"], confirm=True)
    assert book.require("snapshot", snap["id"]) == snap


def test_history_protection_failure_rolls_back_before_persistence(http, monkeypatch):
    create(http)
    pid = put(http, "2025-01-01").json()["id"]
    vault = http.app.state.runtime.vault
    with vault.change() as book:
        last = ledger.record_balance(book, dict(id=pid, on=today(), value=5))
    before = vault.path.read_bytes()
    rev = book.rev
    original = ledger.balance_history(book, pid)

    def unavailable(reason, *, blob):
        assert reason == "before-history" and blob.startswith(store.MAGIC)
        raise Issue("模拟备份失败")

    monkeypatch.setattr(vault, "backup", unavailable)
    reply = http.post(
        "/api/mutate/delete_balance",
        json=dict(id=pid, observation=last["id"], rev=rev, confirm=True),
    )
    assert reply.status_code == 422
    assert book.rev == rev and ledger.balance_history(book, pid) == original
    assert vault.path.read_bytes() == before


def test_tree_comparisons_require_the_displayed_ledger_day_and_quotes(http):
    params = dict(scope="main", on=today(), rev=0, market=0)

    def load(**changes):
        return http.get("/api/tree-year", params=params | changes)

    assert load().status_code == 401
    create(http)
    assert load().json()["rows"] == {}
    assert load(scope="edu").status_code == 422
    assert load(on="2020-01-01").status_code == 409
    assert put(http, "2020-01-01").is_success
    assert load().status_code == 409
    assert load(rev=1, market=1).status_code == 409
    assert (
        http.post("/api/mutate/tree", json=dict(rev=1, scope="main", order=[], expanded=[])).status_code
        == 422
    )
    state = http.get("/api/state").json()
    response = load(rev=state["rev"], market=state["market"]["revision"])
    row = response.json()["rows"][state["positions"][0]["id"]]
    assert row["beforeCny"] == "1357902468.13" and row["delta"] == "0.00"
    assert http.get("/api/state").json()["rev"] == state["rev"]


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
        store.Vault.load(None, blob, PW, USER)

    def restore(data, confirm=""):
        return http.post(
            "/api/restore",
            content=json.dumps({"username": USER, "password": alternate, "confirm": confirm}).encode()
            + b"\n"
            + data,
        )

    old = (tmp_path / "worthline.wlv").read_bytes()
    assert restore(blob[:-1], "恢复").status_code == 422
    assert (tmp_path / "worthline.wlv").read_bytes() == old
    assert restore(blob).json()["counts"]["position"] == 1
    newdir = tmp_path / "separate"
    with client(newdir) as target:
        res = target.post(
            "/api/restore",
            content=json.dumps({"username": USER, "password": alternate, "confirm": "恢复"}).encode()
            + b"\n"
            + blob,
        )
        assert res.status_code == 200
        target.headers.update({"Authorization": "Bearer " + res.json()["token"]})
        assert target.get("/api/state").json()["current"]["net"] == "1357902468.13"
    assert restore(blob, "恢复").status_code == 200
    assert list((tmp_path / "backups").glob("*-before-restore.wlb"))
    assert http.get("/api/state").status_code == 401


def test_t22_transaction_rollback_on_disk_failure(tmp_path, monkeypatch):
    v = store.Vault.create(tmp_path, PW, USER)
    old = v.path.read_bytes()

    def fail(*a):
        raise OSError("disk full")

    monkeypatch.setattr(store, "atomic_write", fail)
    with pytest.raises(OSError), v.change("x") as b:
        b.put("position", {"name": "temporary"})
    assert v.path.read_bytes() == old
    assert v.ledger.rev == 0 and not v.ledger.all("position")
    v.close()


def test_state_reuses_one_balance_read_but_checks_all_accounts(http, monkeypatch):
    create(http)
    key = http.post("/api/mutate/book", json=dict(rev=0, name="单列", included=False)).json()["id"]
    for rev, owner in enumerate(("main", key), start=1):
        fields = dict(rev=rev, name=owner, book=owner, category="活期", unit="CNY", on=today(), value=100)
        assert http.post("/api/mutate/position", json=fields).is_success

    reads = []
    balances = ledger.balances
    ledger_reads = []
    book = http.app.state.runtime.vault.ledger
    original_read = book.all

    def counted_read(kind):
        ledger_reads.append(kind)
        return original_read(kind)

    def counted(book, on, **kwargs):
        reads.append(on)
        return balances(book, on, **kwargs)

    monkeypatch.setattr(ledger, "balances", counted)
    monkeypatch.setattr(book, "all", counted_read)
    state = http.get("/api/state", params={"scope": "family"}).json()
    assert reads.count(state["today"]) == 1
    for kind in ("position", "observation", "event", "quote", "plan", "category", "use", "custody"):
        assert ledger_reads.count(kind) == 1, kind
    assert state["current"]["net"] == "100.00"
    assert state["checklist"] == {"count": 2, "checked": 2, "drafts": []}
    assert state["owners"][key] == "单列" and key not in state["members"]
    assert set(state["positionBalances"]) == {p["id"] for p in state["positions"]}
    assert all(r["base"] == "100" for r in state["positionBalances"].values())


def test_trend_only_returns_dates_and_totals_for_the_selected_book(http):
    create(http)
    vault = http.app.state.runtime.vault
    with vault.change() as book:
        for scope, net in (("main", "80.00"), ("family", "125.00")):
            book.put("estimate", dict(on="2024-01-08", scope=scope, net=net, count=7, checked=2))
    for scope, net in (("family", "125.00"), ("main", "80.00")):
        state = http.get("/api/state", params={"scope": scope}).json()
        assert state["estimates"] == [{"on": "2024-01-08", "net": net}]
    assert [row["checked"] for row in vault.ledger.all("estimate")] == [2, 2]


def test_editor_detects_a_backfill_even_if_current_value_has_not_changed(http):
    create(http)
    fields = dict(rev=0, name="跨日", category="活期", unit="CNY", on="2024-01-01", value=10)
    pid = http.post("/api/mutate/position", json=fields).json()["id"]
    for rev, on in enumerate(("2024-03-01", "2024-02-01"), start=1):
        data = dict(rev=rev, on=on, value=rev * 100, id=pid)
        assert http.post("/api/mutate/balance", json=data).is_success
        balance = http.get("/api/state").json()["positionBalances"][pid]
        assert balance["checked"] == "2024-03-01" and balance["base"] == "100"
        assert (balance["last"] == balance["observation"]) == (rev == 1)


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


def test_reminder_tracks_both_manual_destinations(http, tmp_path, monkeypatch):
    create(http)
    put(http)

    def status():
        return http.get("/api/state").json()["backupStatus"]

    def verify(blob, password=PW):
        return http.post(
            "/api/restore",
            content=json.dumps({"username": USER, "password": password}).encode() + b"\n" + blob,
        )

    initial = status()
    assert initial["exportDays"] is None and initial["verifyDays"] is None and initial["exportDue"]
    assert http.post("/api/backup", json={"local": True}).status_code == 200
    name = next((tmp_path / "backups").glob("*-manual.wlb")).name
    manual = http.post("/api/backup", json={"name": name}).content
    assert status()["filename"] == name and status()["destination"] == "folder"
    assert not status()["latestVerified"]
    monkeypatch.setattr(backup_status, "stamp", lambda: "2025-01-30T23:55:00+08:00")
    assert verify(manual).json()["matched"] == "latest"
    assert status()["latestVerified"]
    initial = status()
    assert http.post("/api/backup", json={"password": "short"}).status_code == 422
    assert status() == initial
    monkeypatch.setattr(backup_status, "stamp", lambda: "2025-01-31T23:55:00+08:00")
    first = http.post("/api/backup", json={}).content
    assert not status()["latestVerified"]
    assert verify(first, "badpassword").status_code == 422
    assert verify(first[:-5]).status_code == 422
    assert status()["verified"] == initial["verified"] and not status()["latestVerified"]
    monkeypatch.setattr(backup_status, "stamp", lambda: "2025-02-01T00:05:00+08:00")
    assert verify(first).json()["matched"] == "latest"
    vault = http.app.state.runtime.vault
    earlier = backup_status.status(vault.ledger, "2025-03-01")
    assert earlier["exportDays"] == 29 and earlier["verifyDays"] == 28
    assert not earlier["exportDue"] and not earlier["verifyDue"]
    assert backup_status.status(vault.ledger, "2025-03-02")["exportDue"]
    assert backup_status.status(vault.ledger, "2025-03-03")["verifyDue"]
    monkeypatch.setattr(backup_status, "stamp", lambda: today() + "T01:00:00+08:00")
    second = http.post("/api/backup", json={"password": "another-secret"}).content
    assert status()["exportDays"] == 0 and status()["verifyDue"]
    assert verify(first).json()["matched"] == "earlier"
    assert status()["verifyDays"] == 0 and not status()["latestVerified"]
    assert verify(vault.path.read_bytes()).json()["matched"] == "untracked"
    assert verify(second, "another-secret").json()["matched"] == "latest"
    final = status()
    assert final["latestVerified"] and not final["verifyDue"] and not final["exportDue"]
    assert http.get("/api/state").json()["rev"] == 1
    assert http.post("/api/lock", json={}).status_code == 200
    token = http.post("/api/auth", json={"action": "unlock", "username": USER, "password": PW}).json()[
        "token"
    ]
    http.headers.update({"Authorization": "Bearer " + token})
    assert status() == final
    restored = http.post(
        "/api/restore",
        content=json.dumps({"username": USER, "password": "another-secret", "confirm": "恢复"}).encode()
        + b"\n"
        + second,
    )
    http.headers.update({"Authorization": "Bearer " + restored.json()["token"]})
    assert status() == final
    assert http.get("/api/state").json()["current"]["net"] == "1357902468.13"


def test_card_budget_auth_overwrite_delete_conflict_and_backup(http):
    endpoint = "/api/mutate/card_budget"
    export = "/api/card-budget/export"
    data = dict(rev=0, month=today()[:7], budget="420.12", spent="1010.56", note="only cards")
    assert http.post(endpoint, json=data).status_code == 401
    assert http.post(export, json={}).status_code == 401
    create(http)
    assert not http.get("/api/special").json()["sections"][1]["budget"]["rows"]
    assert http.post(endpoint, json=data).json()["rev"] == 1
    assert http.post(endpoint, json={**data, "spent": "0"}).status_code == 409
    assert http.post(endpoint, json={**data, "rev": 1, "spent": "920.12"}).json()["rev"] == 2
    result = http.get("/api/special").json()["sections"][1]
    assert result["budget"]["totalOver"] == "500.00"
    assert result["total"] == "0.00" and "reservedTotal" not in result
    assert result["budget"]["complete"] == 1
    assert http.get("/api/state").json()["current"]["net"] == "0.00"
    assert http.post(export, json={}).content.startswith(b"PK")
    blob = http.post("/api/backup", json={"password": PW}).content
    assert b"only cards" not in blob
    delete = dict(rev=2, month=data["month"], confirm=True)
    assert http.post(endpoint + "_remove", json=delete).status_code == 200
    assert not http.get("/api/special").json()["sections"][1]["budget"]["rows"]
    restore = http.post(
        "/api/restore",
        content=json.dumps({"username": USER, "password": PW, "confirm": "恢复"}).encode() + b"\n" + blob,
    )
    http.headers.update({"Authorization": "Bearer " + restore.json()["token"]})
    assert http.get("/api/special").json()["sections"][1]["budget"] == result["budget"]


def test_budget_total_is_read_only_and_base_rejects_stale_edits(http):
    path = "/api/mutate/"
    change = dict(rev=0, section="cards", month=today()[:7], overBase="100.01")
    assert http.post(path + "budget_base", json=change).status_code == 401
    create(http)
    total = dict(rev=0, month=change["month"], totalOver="999")
    assert http.post(path + "budget_over", json=total).status_code == 422
    assert http.post(path + "budget_base", json={**change, **total}).status_code == 422
    assert http.post(path + "card_budget", json={**total, "spent": 300}).status_code == 422
    assert http.post(path + "budget_base", json=change).json()["rev"] == 1
    assert http.post(path + "budget_base", json={**change, "overBase": "0"}).status_code == 409
    result = http.get("/api/special").json()["sections"][1]["budget"]
    assert result["totalOver"] == result["overBase"] == "100.01"
    assert result["calculatedOver"] == "0.00" and not result["rows"]
    assert http.get("/api/state").json()["current"]["net"] == "0.00"


def test_backfill_queue_skips_existing_consolidated_days_and_duplicates(http, monkeypatch):
    create(http)
    runtime = http.app.state.runtime
    monkeypatch.setattr("worthline.runtime.today", lambda: "2025-02-10")
    with runtime.vault.change() as book:
        ledger.position(book, dict(name="账户", category="活期", unit="CNY", value=1, on="2025-02-05"))
        book.put("estimate", dict(scope="family", on="2025-02-08", net="1.00"))
        book.put("estimate", dict(scope="main", on="2025-02-07", net="1.00"))
    runtime.queue_recent()
    runtime.queue_recent()
    assert list(runtime.history) == ["2025-02-09", "2025-02-07", "2025-02-06", "2025-02-05"]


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


def review_request(http, item):
    create(http)
    put(http)
    packet = http.get("/api/review", params={"on": today(), "scope": "main", "kind": "point"}).json()
    pid = packet["view"]["lines"][0]["id"]
    return {
        "on": today(),
        "scope": "main",
        "kind": "point",
        "rev": packet["rev"],
        "pin": packet["pin"],
        "items": {pid: item},
    }


def test_t17_conflict_and_pinned_quote(http):
    req = review_request(http, {"mode": "keep"})
    res = http.post("/api/mutate/freeze", json=req)
    assert res.status_code == 200 and res.json()["net"] == "1357902468.13"
    assert http.post("/api/mutate/freeze", json=req).status_code == 409
    assert len(http.get("/api/state").json()["reports"]) == 1


def test_exact_preview_never_mutates_state(http, tmp_path):
    req = review_request(http, {"mode": "actual", "value": "12345.125"})
    pid = next(iter(req["items"]))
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


def test_account_and_trade_previews_cannot_replace_or_commit_each_other(http):
    create(http)
    accounts = "账户名称,分类,单位,余额或数量\n日常,活期,CNY,100\n".encode()
    trades = b"Date,Pair,Side,Quantity,Price\n2024/1/1,BTC/USD,BUY,0.01,50000\n"
    upload = "/api/import?filename=test.csv"
    first = http.post(upload, content=accounts).json()
    trade = http.post("/api/crypto/preview?fmt=csv&owner=main", content=trades).json()
    latest = http.post(upload, content=accounts).json()
    assert first["rev"] == trade["rev"] == latest["rev"]
    request = dict(rev=latest["rev"], on=today(), choices={"表格!2": {}})
    for wrong in (first, trade):
        res = http.post("/api/mutate/commit", json=dict(request, id=wrong["id"]))
        assert res.status_code == 422 and "重新预览" in res.text
    crypto = dict(rev=trade["rev"], id=latest["id"], choices={"CSV!2": {}})
    assert http.post("/api/mutate/crypto_import", json=crypto).status_code == 409
    assert not http.get("/api/state").json()["positions"]
    assert http.post("/api/mutate/commit", json=dict(request, id=latest["id"])).is_success
    assert http.get("/api/state").json()["current"]["net"] == "100.00"
    crypto.update(id=trade["id"], rev=latest["rev"] + 1)
    assert http.post("/api/mutate/crypto_import", json=crypto).status_code == 409
    assert not http.get("/api/crypto").json()["rows"]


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
    rt.auth({"action": "create", "username": USER, "password": PW})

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
    pid = put(http, "2025-01-01").json()["id"]
    data = {"on": "2025-01-31", "rev": 1, "items": {pid: "123.125"}}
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
    repeat = {"on": data["on"], "rev": 2, "items": {}}
    assert http.post("/api/monthly-preview", json=repeat).status_code == 409
    assert http.post("/api/monthly-preview", json={**repeat, "on": "2025-02-15"}).status_code == 422
    assert http.get("/api/position/" + pid).json()["history"] == entries
