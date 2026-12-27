"""In-memory SQLite with atomic, authenticated whole-file persistence.

There is one writer. No plaintext database, journal, or password is stored
on disk. All domain changes run within Vault.change under the API mutex.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import sqlite3
import tempfile
import time
import unicodedata
from contextlib import contextmanager
from copy import deepcopy
from datetime import timedelta
from pathlib import Path

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.argon2 import Argon2id

from . import books, evidence
from .accounts import opening_recovery
from .common import Issue, check, dec, dump, now, region_name, stamp, uid

LEGACY_MAGIC = b"WORTHLINE\x01"
MAGIC = b"WORTHLINE\x02"
MAX_SIZE = 96 * 1024 * 1024
SCHEMA = 1
IMPORT_FIELDS = ("id", "filename", "format", "count", "verified", "at", "on", "undone", "comparison")

# The existing daily file tracks the last saved state of the day. Fixed periods
# are separate snapshots and never overwrite that file on a change of schedule.
PERIOD_BACKUPS = {"hourly": "hourly", "daily": "once", "weekly": "weekly", "monthly": "monthly"}
BACKUP_FREQUENCIES = ("rolling", "save", *PERIOD_BACKUPS, "off")
AUTO_SUFFIXES = tuple("-" + reason + ".wlb" for reason in ("daily", "save", *PERIOD_BACKUPS.values()))
AUTO_KEEP = 30
AUTO_RETRY_SECONDS = 60
AUTO_WARNING = "自动备份未完成，请检查备份位置"
ROLLING_WARNING = "每日备份未完成，请检查备份位置"


def period_start(moment, frequency):
    if frequency == "hourly":
        return moment.strftime("%Y-%m-%d-%H0000")
    start = moment.date()
    if frequency == "weekly":
        start -= timedelta(days=start.weekday())
    elif frequency == "monthly":
        start = start.replace(day=1)
    return start.isoformat() + "-000000"


def login_name(value: str) -> str:
    check(isinstance(value, str) and value, "请输入用户名")
    name = unicodedata.normalize("NFC", value)
    check(
        1 <= len(name) <= 32
        and any(c.isalnum() for c in name)
        and all(c.isalnum() or c in "._-@" for c in name),
        "用户名限 1–32 个字符，可用中英文、数字及 . _ - @，至少包含一个字母、汉字或数字",
    )
    return name


def validate_new_password(secret):
    # Existing accounts and v1 archives must still accept their exact original password.
    check(isinstance(secret, str) and secret.strip() == secret, "密码首尾不要留空格")


def derive(secret: str, salt: bytes, username: str | None) -> bytes:
    check(isinstance(secret, str) and 8 <= len(secret) <= 256, "密码须为 8–256 个字符")
    # Only v1 files use the original password-only derivation. The account is
    # Argon2 associated data and is never written to a cleartext file header.
    ad = username.encode("utf-8") if username is not None else None
    return Argon2id(salt=salt, length=32, iterations=3, lanes=4, memory_cost=65536, ad=ad).derive(
        secret.encode("utf-8")
    )


def seal(image: bytes, key: bytes, salt: bytes) -> bytes:
    nonce = os.urandom(12)
    header = MAGIC + salt + nonce
    check(len(image) + len(header) + 16 <= MAX_SIZE, "账本已达大小上限，请先导出备份")
    return header + AESGCM(key).encrypt(nonce, image, header)


def unseal(blob: bytes, password: str, username: str | None):
    check(64 < len(blob) <= MAX_SIZE and blob.startswith((MAGIC, LEGACY_MAGIC)), "无法识别备份格式或版本")
    name = None if blob.startswith(LEGACY_MAGIC) else login_name(username)
    n = len(MAGIC)
    salt = blob[n : n + 16]
    nonce = blob[n + 16 : n + 28]
    key = derive(password, salt, name)
    try:
        image = AESGCM(key).decrypt(nonce, blob[n + 28 :], blob[: n + 28])
    except InvalidTag:
        raise Issue("用户名或密码不正确，或文件已损坏") from None
    return image, key, salt, name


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


def write_backup(path: Path, data: bytes):
    """Publish only verified ciphertext. A failed rolling update leaves the last copy intact."""
    pending = path.with_name(f"pending-{uid()[:8]}-{path.name}")
    try:
        atomic_write(pending, data)
        check(pending.read_bytes() == data, "备份写入校验失败，请检查存储设备", 507)
        os.replace(pending, path)
    finally:
        pending.unlink(missing_ok=True)


def connect():
    db = sqlite3.connect(":memory:", check_same_thread=False, isolation_level=None)
    db.execute("PRAGMA temp_store=MEMORY")
    db.execute("PRAGMA trusted_schema=OFF")
    return db


def decode_record(kind, raw):
    row = json.loads(raw)
    # Translate schema fields only. Never rewrite saved snapshots, names or notes.
    if kind == "crypto_trade":
        row.pop("sheet", None)
        row.pop("line", None)
    if kind == "special" and row.get("kind") == "crypto":
        row.pop("currency", None)
    if kind in ("position", "position_history"):
        if "region" in row:
            row["region"] = region_name(row["region"])
        if row.get("category") == "数字资产":
            row["category"] = "crypto"
        if "capitalBack" in row or "dividends" in row:
            row["recovered"] = dec(opening_recovery(row))
            row.pop("capitalBack", None)
            row.pop("dividends", None)
    if kind == "return_entry" and row.get("field") in ("capitalBack", "dividends"):
        row["field"] = "recovered"
    if kind in ("snapshot", "estimate", "import", "checklist"):
        for item in [*row.get("lines", []), *row.get("rows", []), *row.get("references", {}).values()]:
            if isinstance(item, dict) and item.get("category") == "数字资产":
                item["category"] = "crypto"
    return row


class Ledger:
    """JSON records with an indexed typed key; immutable snapshots are distinct records."""

    def __init__(self, db: sqlite3.Connection):
        self.db = db
        self._snapshot_headers = {}
        self._imports = None

    def close(self):
        self._snapshot_headers.clear()
        self._imports = None
        self.db.close()

    def recent_audit(self):
        rows = self.db.execute("SELECT body FROM records WHERE kind='audit' ORDER BY rowid DESC LIMIT 30")
        return [decode_record("audit", body) for (body,) in rows]

    def for_position(self, kind, pid):
        """Keep insertion order, decoding only records for the selected account."""
        rows = self.db.execute(
            "SELECT body FROM records WHERE kind=? AND json_extract(body,'$.position')=? ORDER BY rowid",
            (kind, pid),
        )
        return [decode_record(kind, body) for (body,) in rows]

    def estimate_points(self, scope, since=""):
        rows = self.db.execute(
            """SELECT json_extract(body,'$.on'), json_extract(body,'$.net') FROM records
               WHERE kind='estimate' AND json_extract(body,'$.scope')=?
               AND json_extract(body,'$.on')>=? ORDER BY rowid""",
            (scope, since),
        )
        return [{"on": on, "net": net} for on, net in rows]

    def _import_index(self):
        """Keep only committed summaries for this unlock. Full batches load on demand."""
        if self._imports is not None:
            return self._imports
        fields = (*IMPORT_FIELDS, "digest")
        paths = ",".join(f"'$.{field}'" for field in fields)
        rows = self.db.execute(
            f"SELECT json_extract(body,{paths}) FROM records WHERE kind='import' ORDER BY rowid"
        )
        index = [dict(zip(fields, json.loads(data), strict=True)) for (data,) in rows]
        if not self.db.in_transaction:
            self._imports = index
        return index

    def import_headers(self):
        return [
            {field: deepcopy(row[field]) for field in IMPORT_FIELDS}
            for row in reversed(self._import_index())
        ]

    def active_import(self, digest):
        for row in self._import_index():
            if row["digest"] == digest and not row["undone"]:
                return {"duplicate": row["id"], "on": row["on"]}
        return None

    def snapshot_headers(self):
        """Read the immutable report index in insertion order, scoped to this unlock."""
        # Query membership even on a cache hit so previews and rollbacks are visible.
        # Only committed IDs can be reused. Never retain line items or file data.
        keys = self.db.execute("SELECT k FROM records WHERE kind='snapshot' ORDER BY rowid")
        result = []
        for (key,) in keys:
            header = self._snapshot_headers.get(key)
            if header is None:
                snap = self.require("snapshot", key)
                header = {
                    k: snap[k]
                    for k in (
                        "id",
                        "scope",
                        "on",
                        "version",
                        "note",
                        "kind",
                        "period",
                        "net",
                        "assets",
                        "debts",
                        "cash",
                        "count",
                        "created",
                        "reason",
                        "previous",
                        "rev",
                    )
                }
                header["bookNames"] = snap.get("bookNames", {})
                if snap["scope"] == "family" and "members" in snap:
                    header["members"] = tuple(snap["members"])
                header["delayedQuotes"] = bool(snap.get("stale"))
                header["evidenceIds"] = tuple(f["id"] for f in snap.get("evidence", []))
                if not self.db.in_transaction:
                    self._snapshot_headers[key] = header
            result.append({**header, "bookNames": header["bookNames"].copy()})
        return result

    def get(self, kind, key, default=None):
        row = self.db.execute("SELECT body FROM records WHERE kind=? AND k=?", (kind, key)).fetchone()
        return decode_record(kind, row[0]) if row else default

    def require(self, kind, key):
        item = self.get(kind, key)
        check(item is not None, "记录不存在或已撤回", 404)
        return item

    def all(self, kind):
        rows = self.db.execute("SELECT body FROM records WHERE kind=? ORDER BY rowid", (kind,))
        return [decode_record(kind, row[0]) for row in rows]

    def put(self, kind, data, *, key=None):
        if kind == "import":
            self._imports = None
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
        if kind == "import":
            self._imports = None
        check(kind not in {"snapshot", "audit"}, "不能删除已确认的版本或操作历史")
        # Deserializing a vault or rolling back a write resets connection pragmas.
        # Clear discarded content before serializing the next encrypted image.
        self.db.execute("PRAGMA secure_delete=ON")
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
    def __init__(
        self, root: Path | None, db: sqlite3.Connection, key: bytes, salt: bytes, username: str | None
    ):
        self.username = username
        self.saved_digest: bytes | None = None
        self.root, self.key, self.salt = root, key, salt
        self.location = None
        self.backup_folder = None
        self.backup_tag = ""
        self.ledger = Ledger(db)
        self.warning = ""
        self.backup_frequency = "rolling"
        self.last_period = ""
        self.backup_retry_at = 0.0

    @property
    def path(self):
        return self.location or (self.root / "worthline.wlv" if self.root else None)

    @classmethod
    def create(cls, root: Path | None, password="", username=None):
        if root:
            check(not (root / "worthline.wlv").exists(), "已有账本，请直接登录", 409)
        salt = os.urandom(16)
        name = login_name(username) if root else "demo"
        if root:
            validate_new_password(password)
        key = derive(password, salt, name) if root else os.urandom(32)
        db = connect()
        db.executescript("""
            CREATE TABLE records(kind TEXT NOT NULL, k TEXT NOT NULL, body TEXT NOT NULL,
                PRIMARY KEY(kind,k));
            CREATE TABLE revision(n INTEGER NOT NULL);
            INSERT INTO revision VALUES(0);
            PRAGMA user_version=1;
        """)
        vault = cls(root, db, key, salt, name)
        try:
            if root:
                books.initialize(vault.ledger)
            vault.persist(creating=True)
        except BaseException:
            vault.close()
            raise
        return vault

    @classmethod
    def load(cls, root: Path | None, blob: bytes, password: str, username=None):
        image, key, salt, name = unseal(blob, password, username)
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
        vault = cls(root, db, key, salt, name)
        vault.saved_digest = hashlib.sha256(blob).digest()
        return vault

    def bind_login(self, username, password):
        """Run only on an independently opened, password-verified legacy candidate."""
        check(self.username is None, "此账本已有登录用户", 409)
        self.set_copy_login(username, password)

    def set_copy_login(self, username, password):
        """Assign credentials to a verified backup copy before publishing it."""
        check(self.root is None or self.username is None, "不能重新绑定现有账本", 409)
        name = login_name(username)
        salt = os.urandom(16)
        key = derive(password, salt, name)
        image = self.ledger.db.serialize()
        blob = seal(image, key, salt)
        check(unseal(blob, password, name)[0] == image, "升级校验失败，原账本未改变", 507)
        self.key, self.salt, self.username = key, salt, name

    def close(self):
        self.ledger.close()
        self.key = b""
        self.username = None

    def bytes(self, password=None, *, image=None):
        check(self.username is not None, "请先为旧账本设置用户名")
        if password is not None:
            validate_new_password(password)
        salt = self.salt if password is None else os.urandom(16)
        key = self.key if password is None else derive(password, salt, self.username)
        return seal(self.ledger.db.serialize() if image is None else image, key, salt)

    def persist(self, *, creating=False, replacing: Vault | None = None):
        if self.path:
            if creating:
                check(
                    not self.path.exists() and not self.path.is_symlink(),
                    "该位置已有账本，请重新打开",
                    409,
                )
            else:
                check(
                    self.path.is_file()
                    and not self.path.is_symlink()
                    and (not self.location or self.path.resolve() == self.path.absolute()),
                    "主数据文件不可用，请检查存储设备后重试",
                    507,
                )
                # A synced file may have the same revision and credentials as the
                # open book. Check the last encrypted image, including on restore.
                expected = (replacing or self).saved_digest
                with self.path.open("rb") as current:
                    check(
                        self.path.stat().st_size <= MAX_SIZE
                        and hashlib.file_digest(current, "sha256").digest() == expected,
                        "磁盘上的账本已变化，未覆盖文件。请锁定后重新登录",
                        409,
                    )
            payload = self.bytes()
            digest = hashlib.sha256(payload).digest()
            atomic_write(self.path, payload)
            self.saved_digest = digest

    @property
    def backup_dir(self):
        return self.backup_folder or self.root / "backups"

    def backups(self):
        if not self.root:
            return []
        folder = self.backup_dir
        tag = self.backup_tag
        pattern = re.compile(
            r"\d{4}-\d\d-\d\d-(?:\d{6}-[a-f0-9]{6}-)?"
            + tag
            + r"(?:daily|hourly|once|weekly|monthly|save|folder|manual|independent|export|report|"
            + r"before-restore|before-move|before-account|before-delete|before-history|before-crypto|import|undo)\.wlb"
        )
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

    def _backup_folder(self):
        folder = self.backup_dir
        if self.backup_tag:
            check(folder.is_dir(), "备份位置不可用，请检查存储设备")
        check(folder.resolve() == folder.absolute(), "请选择实际文件夹")
        return folder

    def clear_backup_retry(self):
        self.backup_retry_at = 0.0
        if self.warning in (AUTO_WARNING, ROLLING_WARNING):
            self.warning = ""

    def try_automatic(self, *, saved=False):
        # The active session retries the latest committed image, never a stale in-memory copy.
        try:
            self.automatic(saved=saved or bool(self.backup_retry_at))
        except (Issue, OSError):
            self.backup_retry_at = time.monotonic() + AUTO_RETRY_SECONDS
            if not self.warning or self.warning in (AUTO_WARNING, ROLLING_WARNING):
                self.warning = ROLLING_WARNING if self.backup_frequency == "rolling" else AUTO_WARNING
        else:
            self.clear_backup_retry()

    def automatic(self, *, saved=False):
        """Called on unlock, period changes and committed user edits. Never on a timer while locked."""
        frequency = self.backup_frequency
        if not self.root or frequency == "off" or (frequency == "save" and not saved):
            return
        moment = now()
        start = period_start(moment, frequency)
        # The cache belongs only to this vault, location and schedule. The filename
        # check below also keeps a fixed period idempotent across process restarts.
        folder = self._backup_folder()
        first = self.last_period != start
        if frequency == "rolling":
            path = folder / (start[:10] + "-" + self.backup_tag + "daily.wlb")
            if saved or (first and not path.exists()):
                write_backup(path, self.bytes())
        elif frequency == "save":
            self.backup("save", moment=moment)
        elif first:
            reason = PERIOD_BACKUPS[frequency]
            suffix = "-" + reason + ".wlb"
            end = moment.strftime("%Y-%m-%d-%H%M%S")
            if not any(n.endswith(suffix) and start <= n[:17] <= end for n in self.backups()):
                self.backup(reason, moment=moment)
        if first or frequency == "save":
            # backups() filters out foreign profile tags and symbolic links.
            copies = [name for name in self.backups() if name.endswith(AUTO_SUFFIXES)]
            for name in copies[AUTO_KEEP:]:
                (folder / name).unlink(missing_ok=True)
            self.last_period = start

    def backup_name(self, reason, moment=None, destination=None, identifier=None):
        tag = self.backup_tag
        if destination is not None and destination != self.backup_dir:
            tag = identifier + "-"
        when = (moment or now()).strftime("%Y-%m-%d-%H%M%S-")
        return when + uid()[:6] + "-" + tag + reason + ".wlb"

    def backup(self, reason, *, blob=None, moment=None, destination=None, identifier=None, filename=None):
        if not self.root:
            return
        if destination is None:
            folder = self._backup_folder()
        else:
            check(
                reason == "export"
                and identifier
                and destination.is_dir()
                and destination.resolve() == destination.absolute(),
                "导出位置不可用，请重新选择本机文件夹",
            )
            folder = destination
        name = filename or self.backup_name(reason, moment, destination, identifier)
        check(Path(name).name == name and not (folder / name).exists(), "备份文件已存在，请重试", 409)
        data = self.bytes() if blob is None else blob
        write_backup(folder / name, data)
        return name

    @contextmanager
    def change(self, action="", *, rev=None, before="", after="", background=False):
        book = self.ledger
        if rev is not None:
            check(rev == book.rev, "账本有新改动，请刷新后核对", 409)
        image = book.db.serialize()
        book.db.execute("BEGIN IMMEDIATE")
        try:
            yield book
            # Invalid or cancelled edits should not clutter the backup folder.
            # Protect the unmodified image before committing any validated change.
            if before and self.root:
                self.backup(before, blob=self.bytes(image=image))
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
        if after:
            try:
                self.backup(after)
            except (OSError, Issue):
                self.warning = "数据已保存，但月报备份未完成。请检查备份位置并重新备份。"
        if not background:
            self.try_automatic(saved=True)
