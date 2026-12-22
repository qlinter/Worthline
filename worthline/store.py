"""In-memory SQLite with atomic, authenticated whole-file persistence.

There is one writer. No plaintext database, journal, or password is stored
on disk. All domain changes run within Vault.change under the API mutex.
"""

from __future__ import annotations

import json
import os
import re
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
    check(len(image) + len(header) + 16 <= MAX_SIZE, "账本已达大小上限，请先导出备份")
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
        raise Issue("口令不正确或文件已损坏，未更改账本") from None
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

    @contextmanager
    def preview(self):
        """Run the real write path, then discard only its changes, even on failure."""
        self.db.execute("SAVEPOINT preview")
        try:
            yield
        finally:
            self.db.execute("ROLLBACK TO preview")
            self.db.execute("RELEASE preview")

    def counts(self):
        return dict(self.db.execute("SELECT kind,count(*) FROM records GROUP BY kind"))


class Vault:
    def __init__(self, root: Path | None, db: sqlite3.Connection, key: bytes, salt: bytes):
        self.root, self.key, self.salt = root, key, salt
        self.location = None
        self.backup_folder = None
        self.backup_tag = ""
        self.ledger = Ledger(db)
        self.backup_warning = ""
        self.location_warning = ""
        self.last_daily = ""
        self.last_daily_rev = -1

    @property
    def warning(self):
        return " ".join(filter(None, (self.location_warning, self.backup_warning)))

    @property
    def path(self):
        return self.location or (self.root / "worthline.wlv" if self.root else None)

    @classmethod
    def create(cls, root: Path | None, password=""):
        if root:
            check(not (root / "worthline.wlv").exists(), "已有账本，请直接解锁", 409)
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
            check(db.execute("PRAGMA user_version").fetchone()[0] == SCHEMA, "不支持此账本版本")
            check(db.execute("PRAGMA integrity_check").fetchone() == ("ok",), "账本一致性检查失败")
            check(
                {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
                == {"records", "revision"},
                "账本内容异常",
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
            raise Issue("备份未通过校验，原账本未改变") from None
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
            if self.location:
                check(
                    self.path.is_file() and self.path.resolve() == self.path.absolute(),
                    "主数据文件不可用，请检查存储设备后重试",
                    507,
                )
            atomic_write(self.path, self.bytes())

    @property
    def backup_dir(self):
        return self.backup_folder or self.root / "backups"

    def _backup_pattern(self):
        return re.compile(
            r"\d{4}-\d\d-\d\d-(?:\d{6}-[a-f0-9]{6}-)?"
            + re.escape(self.backup_tag)
            + r"(?:daily|manual|independent|folder|report|before-restore|before-move|import|undo)\.wlb"
        )

    def backups(self):
        if not self.root:
            return []
        folder = self.backup_dir
        pattern = self._backup_pattern()
        try:
            if not folder.is_dir() or folder.resolve() != folder.absolute():
                return []
            files = [
                (p.stat().st_mtime_ns, p.name)
                for p in folder.glob("*.wlb")
                if pattern.fullmatch(p.name) and p.is_file() and not p.is_symlink()
            ]
            return [name for _, name in sorted(files, reverse=True)]
        except OSError:
            return []

    def backup_bytes(self, name):
        check(isinstance(name, str) and name in self.backups(), "备份不存在")
        path = self.backup_dir / name
        check(path.resolve() == path.absolute() and path.stat().st_size <= MAX_SIZE, "备份路径或文件异常")
        return path.read_bytes()

    def backup_name(self, reason, at):
        prefix = datetime.fromisoformat(at).strftime("%Y-%m-%d-%H%M%S-") + uid()[:6]
        if reason == "download":
            return f"Worthline-{prefix}.wlb"
        return f"{prefix}-{self.backup_tag}{reason}.wlb"

    def backup(self, reason, *, blob=None, filename=None):
        if not self.root:
            return
        folder = self.backup_dir
        if self.backup_tag:
            check(folder.is_dir(), "备份位置不可用，请检查存储设备")
        check(folder.resolve() == folder.absolute(), "请选择实际文件夹")
        tag = self.backup_tag
        if reason == "daily":
            if self.last_daily == today() and self.last_daily_rev == self.ledger.rev:
                return
            name = today() + "-" + tag + "daily.wlb"
            if self.last_daily_rev >= 0 or not (folder / name).exists():
                atomic_write(folder / name, self.bytes())
            self.last_daily = today()
            self.last_daily_rev = self.ledger.rev
            daily = [
                p
                for p in folder.glob("????-??-??-" + tag + "daily.wlb")
                if re.fullmatch(r"\d{4}-\d\d-\d\d-" + tag + r"daily\.wlb", p.name)
                and not p.is_symlink()
                and p.is_file()
            ]
            for p in sorted(daily, reverse=True)[30:]:
                p.unlink(missing_ok=True)
        else:
            name = filename or self.backup_name(reason, stamp())
            check(self._backup_pattern().fullmatch(name), "备份文件名无效")
            check(not (folder / name).exists(), "备份文件已存在，请重试", 409)
            data = self.bytes() if blob is None else blob
            atomic_write(folder / name, data)
            if blob is not None or reason in ("manual", "folder"):
                check((folder / name).read_bytes() == data, "备份写入校验失败，请检查存储设备", 507)
            if reason == "manual":
                self.backup_warning = ""
            return name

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
                self.backup_warning = ""
        except (OSError, Issue):
            self.backup_warning = "数据已保存，但自动备份未完成。请检查备份文件夹和磁盘空间后重新备份。"
