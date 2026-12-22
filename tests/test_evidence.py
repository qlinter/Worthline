"""Optional encrypted evidence, versions and file integrity. All fixtures are synthetic."""

import base64

import pytest

from worthline import evidence, ledger, reports, store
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
