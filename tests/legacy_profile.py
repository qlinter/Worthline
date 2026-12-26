"""Build a disposable password-only v0.1 fixture. Not shipped with Worthline."""

import base64
import os
import sys
from pathlib import Path

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.argon2 import Argon2id

from worthline import checklist, crypto_ledger, evidence, ledger, reports
from worthline.store import Vault

PASSWORD = "synthetic-legacy-password"


def legacy_blob(password=PASSWORD, *, with_backup=False, with_trades=False):
    vault = Vault.create(None)
    try:
        with vault.change("合成旧版测试") as book:
            pos = ledger.position(
                book, dict(name="原账户", unit="CNY", category="活期", on="2025-01-01", value="9876.54")
            )
            evidence.add(
                book,
                dict(
                    position=pos["id"],
                    on="2025-01-01",
                    name="sample.pdf",
                    content=base64.b64encode(b"%PDF-1.5\nSynthetic\n%%EOF").decode(),
                ),
            )
            reports.freeze(book, dict(scope="main", on="2025-01-31", items={pos["id"]: {"mode": "keep"}}))
            checklist.save(book, dict(on="2025-02-01", items={pos["id"]: "1234.56"}), draft=True)
            if with_trades:
                for order, sell, sold, buy, bought in [
                    (10, "USD", 100, "BTC", 1),
                    (18, "BTC", 1, "USD", 150),
                ]:
                    row = crypto_ledger.normalize(
                        dict(on="2024-01-02", sell=sell, sold=sold, buy=buy, bought=bought), "main"
                    )
                    row.update(order=order, clock=f"{order}:00:00.000000")
                    crypto_ledger.record(book, row, crypto_ledger.DailyPrices(book))
        if with_backup:
            vault.ledger.put(
                "independent_backup",
                {"exported": "2026-01-01T12:00:00+08:00", "verified": "", "filename": "before.wlb"},
            )
        image = vault.ledger.db.serialize()
    finally:
        vault.close()

    salt, nonce = os.urandom(16), os.urandom(12)
    header = b"WORTHLINE\x01" + salt + nonce
    key = Argon2id(salt=salt, length=32, iterations=3, lanes=4, memory_cost=65536).derive(
        password.encode()
    )
    return header + AESGCM(key).encrypt(nonce, image, header)


if __name__ == "__main__":
    # Playwright always starts a fresh, isolated profile. Never replace an existing file.
    home = Path(sys.argv[1]).resolve()
    if not home.is_relative_to((Path(__file__).resolve().parents[1] / "tmp").resolve()):
        raise SystemExit("Use a new directory under tmp")
    home.mkdir(parents=True, exist_ok=False)
    with (home / "worthline.wlv").open("xb") as stream:
        stream.write(legacy_blob(with_trades=True))
