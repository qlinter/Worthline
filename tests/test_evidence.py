"""Optional encrypted evidence, versions and file integrity. All fixtures are synthetic."""

import base64
import json

import pytest
from local_api import client, sign_in

from worthline import books, evidence, ledger, reports, store
from worthline.common import Issue, today


def attach(b, pid, content=b"%PDF-1.5\nSYNTHETIC-EVIDENCE\n%%EOF"):
    return evidence.add(
        b, dict(position=pid, on=today(), name="receipt.pdf", content=base64.b64encode(content).decode())
    )


def test_backup_with_frozen_evidence_and_later_additions(tmp_path):
    phrase = "synthetic-passphrase"
    v = store.Vault.create(tmp_path, phrase, "example")
    with v.change() as b:
        p = ledger.position(b, dict(category="活期", unit="CNY", name="账户 A", value="123", on=today()))
        item = attach(b, p["id"])
    with v.change() as b:
        snap = reports.freeze(b, dict(on=today(), scope="main", items={p["id"]: {"mode": "keep"}}))
    with v.change() as b:
        new = attach(b, p["id"], b"%PDF-1.5\nother\n%%EOF")
    assert b.require("snapshot", snap["id"])["evidence"] == [item]
    with pytest.raises(Issue, match="保留原件"), v.change():
        evidence.remove(b, item["id"])
    with v.change():
        evidence.remove(b, new["id"])
    with pytest.raises(Issue, match="同一附件"), v.change():
        attach(b, p["id"])
    backup = v.bytes()
    assert b"SYNTHETIC-EVIDENCE" not in backup
    v.close()
    other = store.Vault.load(None, backup, phrase, "example")
    assert b"SYNTHETIC-EVIDENCE" in evidence.read(other.ledger, item["id"])[0]
    other.ledger.remove("file", item["id"])
    with pytest.raises(Issue, match="索引"):
        store.Vault.load(None, other.bytes(), phrase, "example")
    other.close()


def test_reject_non_document_and_oversize(vault, book, monkeypatch):
    p = ledger.position(book, dict(category="活期", unit="CNY", name="A", value="2", on=today()))
    with pytest.raises(Issue, match="不一致"), vault.change():
        attach(book, p["id"], b"not a pdf")
    monkeypatch.setattr(evidence, "FILE_LIMIT", 6)
    with pytest.raises(Issue, match="最多"), vault.change():
        attach(book, p["id"])
    assert not book.all("evidence") and not book.all("file")


def test_archive_indexes_versions_and_keeps_deleted_accounts_separate_after_restore(tmp_path):
    name, password = "合成用户", "synthetic-backup-password"
    url = "/api/evidence"
    first_raw, other_raw = b"%PDF-1.5\nfrozen", b"%PDF-1.5\nlater"
    with client(tmp_path / "source") as http:
        assert http.get(url).status_code == 401
        sign_in(http, name, password)
        assert http.get(url).json() == {"items": [], "accounts": {}}
        vault = http.app.state.runtime.vault
        with vault.change() as b:
            owner = books.manage(b, dict(name="单独账本"))["id"]
            fields = dict(name="同名存款", category="活期", unit="CNY", on=today(), value="60")
            old = ledger.position(b, {**fields, "book": owner})["id"]
            first = attach(b, old, first_raw)
            data = dict(on=today(), scope=owner, items={old: {"mode": "keep"}})
            v1 = reports.freeze(b, data)
            v2 = reports.freeze(b, dict(**data, baseId=v1["id"], reason="修订"))
            later = attach(b, old, other_raw)
            ledger.record_balance(b, dict(on=today(), id=old, value=0))
            ledger.close_position(b, old)
            ledger.remove_closed(b, dict(id=old, confirm=True))
            books.manage(b, dict(id=owner, remove=True))
            current = ledger.position(b, fields)["id"]
            fresh = attach(b, current, other_raw)
        revision = b.rev
        archive = http.get(url).json()
        assert b.rev == revision and "content" not in json.dumps(archive)
        assert set(archive["accounts"]) == {old, current}
        assert archive["accounts"][old]["deleted"] and archive["accounts"][old]["book"] == owner
        assert not archive["accounts"][current]["deleted"]
        assert {r["id"]: r["reports"] for r in archive["items"]} == {
            first["id"]: [v2["id"], v1["id"]],
            later["id"]: [],
            fresh["id"]: [],
        }
        for item in (first, later):
            reply = http.post("/api/mutate/remove_evidence", json={"id": item["id"], "rev": revision})
            assert reply.status_code == 422
        assert b.rev == revision and b.require("snapshot", v1["id"]) == v1
        blob = http.post("/api/backup", json={}).content
    with client(tmp_path / "restored") as restored:
        params = dict(username=name, password=password, confirm="恢复")
        token = restored.post("/api/restore", content=json.dumps(params).encode() + b"\n" + blob).json()[
            "token"
        ]
        restored.headers.update({"Authorization": "Bearer " + token})
        assert restored.get(url).json() == archive
        assert restored.get(url + "/" + first["id"]).content == first_raw
        assert restored.get(url + "/" + later["id"]).content == other_raw
        assert restored.get("/api/position/" + old).status_code == 404
        restored.post("/api/lock", json={})
        assert restored.get(url).status_code == 401
        assert restored.get(url + "/" + later["id"]).status_code == 401
