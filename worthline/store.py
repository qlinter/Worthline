"""In-memory SQLite with atomic, authenticated whole-file persistence.

There is one writer. No plaintext database, journal, or password is stored
on disk. All domain changes run within Vault.change under the API mutex.
"""

from __future__ import annotations

import json
import os
import sqlite3
import tempfile
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.argon2 import Argon2id

from . import evidence
from .common import Issue, check, dump, stamp, today, uid

MAGIC = b"WORTHLINE\x01"
MAX_SIZE = 96 * 1024 * 1024
SCHEMA = 1


def derive(secret: str, salt: bytes) -> bytes:
    check(isinstance(secret, str) and 8 <= len(secret) <= 256, "解锁口令须为 8–256 个字符")
    return Argon2id(salt=salt, length=32, iterations=3, lanes=4, memory_cost=65536).derive(
        secret.encode("utf-8")
    )


def seal(image: bytes, key: bytes, salt: bytes) -> bytes:
    nonce = os.urandom(12)
    header = MAGIC + salt + nonce
    check(len(image) + len(header) + 16 <= MAX_SIZE, "账库已达大小上限，请先导出备份")
    return header + AESGCM(key).encrypt(nonce, image, header)


def unseal(blob: bytes, password: str):
    check(64 < len(blob) <= MAX_SIZE and blob.startswith(MAGIC), "无法识别备份格式或版本")
    n = len(MAGIC)
    salt = blob[n : n + 16]
    nonce = blob[n + 16 : n + 28]
    key = derive(password, salt)
    try:
        image = AESGCM(key).decrypt(nonce, blob[n + 28 :], blob[: n + 28])
    except InvalidTag:
        raise Issue("口令不正确或文件已损坏，未更改账库") from None
    return image, key, salt


def atomic_write(path: Path, data: bytes):
    path.parent.mkdir(parents=True, exist_ok=True)
    f = tempfile.NamedTemporaryFile(dir=path.parent, prefix="pending-", suffix=".tmp", delete=False)
    try:
        with f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(f.name, path)
    finally:
        Path(f.name).unlink(missing_ok=True)


def connect():
    db = sqlite3.connect(":memory:", check_same_thread=False, isolation_level=None)
    db.execute("PRAGMA temp_store=MEMORY")
    db.execute("PRAGMA trusted_schema=OFF")
    return db


class Ledger:
    """JSON records with an indexed typed key; immutable snapshots are distinct records."""

    def __init__(self, db: sqlite3.Connection):
        self.db = db

    def get(self, kind, key, default=None):
        row = self.db.execute("SELECT body FROM records WHERE kind=? AND k=?", (kind, key)).fetchone()
        return json.loads(row[0]) if row else default

    def require(self, kind, key):
        item = self.get(kind, key)
        check(item is not None, "记录不存在或已撤回", 404)
        return item

    def all(self, kind):
        rows = self.db.execute("SELECT body FROM records WHERE kind=? ORDER BY rowid", (kind,))
        return [json.loads(row[0]) for row in rows]

    def put(self, kind, data, *, key=None):
        k = key or data.get("id") or uid()
        row = {**data, "id": k}
        if kind in {"snapshot", "audit"}:
            self.db.execute("INSERT INTO records(kind,k,body) VALUES(?,?,?)", (kind, k, dump(row)))
        else:
            self.db.execute(
                """INSERT INTO records(kind,k,body) VALUES(?,?,?)
                ON CONFLICT(kind,k) DO UPDATE SET body=excluded.body""",
                (kind, k, dump(row)),
            )
        return row

    def remove(self, kind, key):
        check(kind not in {"snapshot", "audit"}, "不能删除已确认的版本或操作历史")
        self.db.execute("DELETE FROM records WHERE kind=? AND k=?", (kind, key))

    @property
    def rev(self):
        return self.db.execute("SELECT n FROM revision").fetchone()[0]

    def audit(self, action, target=""):
        self.put("audit", {"time": stamp(), "action": action, "target": target, "rev": self.rev + 1})

    def counts(self):
        return dict(self.db.execute("SELECT kind,count(*) FROM records GROUP BY kind"))


class Vault:
    def __init__(self, root: Path | None, db: sqlite3.Connection, key: bytes, salt: bytes):
        self.root, self.key, self.salt = root, key, salt
        self.ledger = Ledger(db)
        self.warning = ""
        self.last_daily = ""
        self.last_daily_rev = -1

    @property
    def path(self):
        return self.root / "worthline.wlv" if self.root else None

    @classmethod
    def create(cls, root: Path | None, password=""):
        if root:
            check(not (root / "worthline.wlv").exists(), "已有账库，请直接解锁", 409)
        salt = os.urandom(16)
        key = derive(password, salt) if root else os.urandom(32)
        db = connect()
        db.executescript("""
            CREATE TABLE records(kind TEXT NOT NULL, k TEXT NOT NULL, body TEXT NOT NULL,
                PRIMARY KEY(kind,k));
            CREATE TABLE revision(n INTEGER NOT NULL);
            INSERT INTO revision VALUES(0);
            PRAGMA user_version=1;
        """)
        vault = cls(root, db, key, salt)
        vault.persist()
        return vault

    @classmethod
    def load(cls, root: Path | None, blob: bytes, password: str):
        image, key, salt = unseal(blob, password)
        db = connect()
        try:
            db.deserialize(image)
            check(db.execute("PRAGMA user_version").fetchone()[0] == SCHEMA, "不支持此账库版本")
            check(db.execute("PRAGMA integrity_check").fetchone() == ("ok",), "账库一致性检查失败")
            check(
                {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
                == {"records", "revision"},
                "账库内容异常",
            )
            check(db.execute("SELECT count(*) FROM revision").fetchone()[0] == 1, "版本信息异常")
            check(
                not db.execute("SELECT 1 FROM records WHERE NOT json_valid(body) LIMIT 1").fetchone(),
                "数据格式异常",
            )
            evidence.verify(Ledger(db))
        except Issue:
            db.close()
            raise
        except (sqlite3.DatabaseError, KeyError, TypeError, ValueError):
            db.close()
            raise Issue("备份未通过校验，原账库未改变") from None
        return cls(root, db, key, salt)

    def close(self):
        self.ledger.db.close()
        self.key = b""

    def bytes(self, password=None):
        salt = self.salt if password is None else os.urandom(16)
        key = self.key if password is None else derive(password, salt)
        return seal(self.ledger.db.serialize(), key, salt)

    def persist(self):
        if self.path:
            atomic_write(self.path, self.bytes())

    def backups(self):
        if not self.root:
            return []
        return sorted(
            [p.name for p in (self.root / "backups").glob("*.wlb") if p.is_file()], reverse=True
        )

    def backup(self, reason):
        if not self.root:
            return
        folder = self.root / "backups"
        if reason == "daily":
            if self.last_daily == today() and self.last_daily_rev == self.ledger.rev:
                return
            name = today() + "-daily.wlb"
            if self.last_daily_rev >= 0 or not (folder / name).exists():
                atomic_write(folder / name, self.bytes())
            self.last_daily = today()
            self.last_daily_rev = self.ledger.rev
            for p in sorted(folder.glob("????-??-??-daily.wlb"), reverse=True)[30:]:
                p.unlink(missing_ok=True)
        else:
            name = datetime.now().strftime("%Y-%m-%d-%H%M%S-") + uid()[:6] + "-" + reason + ".wlb"
            atomic_write(folder / name, self.bytes())

    @contextmanager
    def change(self, action="", *, rev=None, before="", after="", background=False):
        book = self.ledger
        if rev is not None:
            check(rev == book.rev, "账本有新改动，请刷新后核对", 409)
        if before:
            self.backup(before)
        image = book.db.serialize()
        book.db.execute("BEGIN IMMEDIATE")
        try:
            yield book
            if action:
                book.audit(action)
            if not background:
                book.db.execute("UPDATE revision SET n=n+1")
            book.db.execute("COMMIT")
            self.persist()
        except BaseException:
            if book.db.in_transaction:
                book.db.execute("ROLLBACK")
            else:
                book.db.deserialize(image)
            raise
        try:
            if after:
                self.backup(after)
            self.backup("daily")
            if not background and after:
                self.warning = ""
        except (OSError, Issue):
            self.warning = "数据已保存，但自动备份未完成。请检查磁盘空间并重新备份。"
