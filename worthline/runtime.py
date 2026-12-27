"""Independent local profiles, one active session, quote worker and idle lock."""

from __future__ import annotations

import hmac
import os
import secrets
import threading
import time
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import date, timedelta
from pathlib import Path

from . import backup_status, currencies, demo, markets, pricing, reports
from .ai_session import AnalysisSession
from .common import Issue, check, now, today, uid
from .locations import CONFIG, LocalSettings
from .profiles import Profiles
from .store import LEGACY_MAGIC, MAX_SIZE, Vault, login_name

IDLE = 15 * 60
DEFAULTS = {"auto": True, "goal": ""}


def settings(book):
    return {**DEFAULTS, **(book.get("settings", "app") or {})}


class Runtime:
    def __init__(self, root: Path, offline=False):
        self.root = root.absolute()
        self.storage_error = ""
        self.profiles = None
        self.storage = LocalSettings(self.root)
        try:
            self.profiles = Profiles.read(self.root)
            if not self.profiles:
                # An unindexed installation may already have a relocated book.
                self.storage = LocalSettings.read(self.root)
        except Issue as exc:
            self.storage_error = exc.message
        self.offline = offline
        self.lock = threading.RLock()
        self.stop = threading.Event()
        self.token = None
        self.vault = None
        self.idle = 0.0
        self.last_seen = 0.0
        # One preview per import command. Each document binds its own ID and revision.
        self.previews = {}
        self.pins = {}
        self.ai = AnalysisSession()
        self.last_failure = 0.0
        self.failures = 0
        self.feeds = markets.Feeds()
        self.pool = ThreadPoolExecutor(max_workers=3, thread_name_prefix="quotes")
        self.running = set()
        self.next = {}
        self.history = deque()
        self.message = ""
        self.last_day = today()
        self.last_hour = now().hour
        self.market_rev = 0

    @property
    def path(self):
        return self.storage.path

    @property
    def has_book(self):
        return (
            bool(self.profiles or self.storage.ledger or (self.vault and self.vault.root))
            or self.path.is_file()
        )

    @property
    def idle_limit(self):
        return IDLE if self.vault and not self.vault.root else self.storage.minutes * 60

    def configure(self, data):
        check(self.vault and self.vault.root, "演示账本不保存本机设置")
        target = data.get("target")
        if target == "idle":
            self.storage = self.storage.set_idle(data.get("minutes"))
        elif target == "frequency":
            self.storage = self.storage.set_frequency(self.vault, data.get("frequency"))
            self.vault.try_automatic()
        elif target == "backup":
            self.storage = self.storage.set_backup(self.vault, data.get("folder"))
        elif target == "ledger":
            self.storage = self.storage.relocate(
                self.vault, data.get("folder"), data.get("password"), self.inspect
            )
            self.failures = 0
        else:
            raise Issue("未知设置")
        self.heart(True)
        return {"ok": True, "warning": self.vault.warning}

    def start(self):
        threading.Thread(target=self._loop, name="idle-lock", daemon=True).start()

    def shutdown(self):
        self.stop.set()
        with self.lock:
            self.end()
        self.pool.shutdown(wait=False, cancel_futures=True)

    def _loop(self):
        while not self.stop.wait(2):
            try:
                self.tick()
            except Exception:
                self.message = "后台任务未完成，可手动刷新或检查存储空间"

    def tick(self):
        with self.lock:
            self.expire()
            if not self.vault:
                return
            moment = now()
            day_changed = self.last_day != moment.date().isoformat()
            hour_changed = self.last_hour != moment.hour
            self.last_hour = moment.hour
            retry = self.vault.backup_retry_at
            if (
                day_changed
                or (hour_changed and self.vault.backup_frequency == "hourly")
                or (retry and time.monotonic() >= retry)
            ):
                self.vault.try_automatic()
            if day_changed:
                self.last_day = moment.date().isoformat()
                self.queue_recent()
            if not self.offline and settings(self.vault.ledger)["auto"]:
                for group in ("fx", "coin"):
                    self.schedule(group)
                if self.history and not self.running and time.time() >= self.next.get("history", 0):
                    self.backfill(self.history.popleft())

    def expire(self):
        if self.vault and time.monotonic() - self.idle >= self.idle_limit:
            self.end()

    def end(self):
        if self.vault:
            self.vault.close()
        self.vault = None
        if self.profiles:
            self.storage = LocalSettings(self.root)
        self.token = None
        self.running.clear()
        self.history.clear()
        self.previews.clear()
        self.pins.clear()
        self.ai = AnalysisSession()
        self.next.clear()
        self.message = ""
        self.market_rev = 0

    def require(self, token):
        self.expire()
        check(
            self.token and token and hmac.compare_digest(self.token.encode(), token.encode()),
            "账本已锁定，请重新登录",
            401,
        )
        return self.vault

    def attach(self, vault, storage=None):
        check(vault.username is not None, "请先为旧账本设置用户名")
        self.end()
        self.vault = vault
        if storage is not None:
            self.storage = storage
        self.storage.apply(vault)
        self.token = secrets.token_urlsafe(32)
        self.idle = self.last_seen = time.monotonic()
        self.last_day = today()
        self.last_hour = now().hour
        if vault.root:
            self.failures = 0
        self.vault.try_automatic()
        self.queue_recent()
        return {"token": self.token, "demo": not vault.root}

    @property
    def needs_account(self):
        """Only disclose whether upgrading is required, never the login name."""
        if self.profiles or self.storage_error or not self.path.is_file() or self.path.is_symlink():
            return False
        try:
            with self.path.open("rb") as source:
                return source.read(len(LEGACY_MAGIC)) == LEGACY_MAGIC
        except OSError:
            return False

    def register_first(self, vault):
        # The vault is already durable. Even on a full disk, the original
        # sign-in must still work and can retry indexing at the next unlock.
        try:
            self.profiles = Profiles.register(self.root, vault.username)
            if not (self.root / CONFIG).exists():
                return replace(self.storage, identifier=self.profiles.identifier(vault.username))
        except (Issue, OSError):
            vault.warning = "账本可用，暂时无法新增用户。请检查数据目录后重新登录。"
        return self.storage

    def allow_new(self):
        self.expire()
        check(not self.storage_error, self.storage_error)
        check(not self.vault or not self.vault.root, "请先锁定正在使用的账本", 409)
        check(self.profiles or not self.has_book, "请先登录原账本一次，再切换用户", 409)

    def new_account(self, username, password, candidate=None):
        self.allow_new()
        vault = candidate

        def create(home):
            if candidate is None:
                return Vault.create(home, password, username)
            candidate.root = home
            candidate.persist(creating=True)
            return candidate

        try:
            if self.profiles:
                with self.profiles.new_home(username) as temporary:
                    vault = create(temporary)
                home = self.profiles.home(username)
                vault.root = home
                storage = LocalSettings(home, identifier=self.profiles.identifier(username))
            else:
                vault = create(self.root)
                storage = self.register_first(vault)
            return self.attach(vault, storage)
        finally:
            if candidate is None and vault and self.vault is not vault:
                vault.close()

    def auth(self, data, *, english=False):
        self.expire()
        check(not self.storage_error, self.storage_error)
        action = data.get("action")
        if action == "demo":
            check(not self.vault or self.vault.root is None, "请先锁定当前账本", 409)
            v = Vault.create(None)
            demo.seed(v, english=english)
            return self.attach(v)
        self.throttle()
        username = login_name(data.get("username"))
        password = data.get("password", "")
        if action == "create":
            return self.new_account(username, password)
        check(action in ("unlock", "bind"), "登录操作无效")
        check(not self.profiles or action != "bind", "账本登录方式已变化，请刷新页面", 409)
        if self.vault and self.vault.root:
            check(username == self.vault.username, "请先锁定正在使用的账本", 409)

        storage = self.storage
        if self.profiles:
            home = self.profiles.home(username)
            if not home.exists():
                self.failed()
                raise Issue("用户名或密码不正确，或文件已损坏")
            storage = LocalSettings.read(home, default_id=self.profiles.identifier(username))
        path = storage.path
        check(
            path.is_file()
            and not path.is_symlink()
            and (not storage.ledger or path.resolve() == path.absolute()),
            "找不到已设置的主数据文件，请连接原存储设备后重试。未创建新账本。",
            409,
        )
        check(path.stat().st_size <= MAX_SIZE, "账本超过可加载大小")
        blob = path.read_bytes()
        upgrading = blob.startswith(LEGACY_MAGIC)
        check(upgrading == (action == "bind"), "账本登录方式已变化，请刷新页面", 409)
        v = self.inspect(blob, password, username)
        try:
            v.root = storage.home
            if upgrading:
                storage.apply(v)
                v.bind_login(username, password)
                backup_status.mark_legacy(v.ledger)
                # Keep the exact encrypted original, even when a custom location is in use.
                v.backup("before-account", blob=blob)
                v.persist()
            if not self.profiles:
                storage = self.register_first(v)
            return self.attach(v, storage)
        finally:
            if self.vault is not v:
                v.close()

    def failed(self):
        self.last_failure = time.monotonic()
        self.failures += 1

    def throttle(self):
        check(
            self.failures < 4
            or time.monotonic() - self.last_failure > min(60, 2 ** min(self.failures - 3, 6)),
            "连续验证失败，请稍后再试",
            429,
        )

    def inspect(self, blob, password, username):
        self.throttle()
        try:
            return Vault.load(None, blob, password, username)
        except Issue:
            self.failed()
            raise

    def restore_current(self, candidate, token):
        current = self.require(token)
        check(current.root and candidate.username == current.username, "只能恢复当前登录用户的备份", 409)
        current.backup("before-restore")
        # The portable file can have its own password. Restore its records,
        # preserving the signed-in user's credentials and device settings.
        candidate.key, candidate.salt = current.key, current.salt
        candidate.root = current.root
        self.storage.apply(candidate)
        candidate.persist(replacing=current)
        return self.attach(candidate, self.storage)

    def queue_recent(self):
        b = self.vault.ledger
        if not self.vault.root:
            return
        current = date.fromisoformat(today())
        start = min((p["start"] for p in b.all("position")), default=current.isoformat())
        since = max(start, (current - timedelta(days=7)).isoformat())
        if since >= current.isoformat():
            return
        dates = {e["on"] for e in b.estimate_points("family", since)}
        for i in range(1, 8):
            on = (current - timedelta(days=i)).isoformat()
            if on >= since and on not in dates and on not in self.history:
                self.history.append(on)

    def heart(self, active):
        self.idle = time.monotonic()
        if active:
            self.seen()

    def seen(self):
        now = time.monotonic()
        if now - self.last_seen >= 90:
            self.next["coin"] = self.next["fx"] = 0
        self.last_seen = now

    def status(self):
        return {
            "busy": sorted(self.running),
            "message": self.message,
            "revision": self.market_rev,
            "checkedMinute": int(time.time() // 60),
            "offline": self.offline,
            "minute": bool(os.environ.get("WORTHLINE_TWELVE_KEY")),
            "sources": self.vault.ledger.all("sync"),
        }

    def schedule(self, group, force=False):
        if self.offline or group in self.running:
            return
        if not force and time.time() < self.next.get(group, 0):
            return
        if time.time() < self.next.get(group + "limit", 0):
            return
        self.next[group + "limit"] = time.time() + 15
        self.running.add(group)
        self.pool.submit(self._fetch, self.token, group, None)

    def backfill(self, on):
        check(not self.offline, "当前为离线模式")
        check(on < today(), "请选择过去的日期")
        check(
            "history" not in self.running and time.time() >= self.next.get("history", 0),
            "正在补取历史数据，请稍后再试",
            409,
        )
        self.running.add("history")
        self.pool.submit(self._fetch, self.token, "history", on)

    def _fetch(self, token, group, on):
        try:
            with self.lock:
                if token != self.token or not self.vault:
                    return
                previous = pricing.latest(self.vault.ledger, on or today())
                # The feeds use only already public prices for anomaly checks.
                baseline = {
                    s: {k: q[k] for k in ("kind", "at", "price")}
                    for s, q in previous.items()
                    if q["kind"] in ("crypto", "bank", "minute", "reference")
                }
            results = []
            for g in ("fx", "coin") if on else (group,):
                result = self.feeds.fetch(g, on, baseline)
                with self.lock:
                    if token != self.token or not self.vault:
                        return
                    selected = currencies.subscriptions(self.vault.ledger, g)
                currencies.extend(self.feeds, result, selected, on)
                results.append(result)
            with self.lock:
                if token != self.token:
                    return
                with self.vault.change(background=True) as b:
                    for result in results:
                        active = currencies.subscriptions(b, result["group"])
                        if result.get("symbols"):
                            result["rows"] = [
                                r
                                for r in result["rows"]
                                if r["symbol"] in markets.SYMBOLS or r["symbol"] in active
                            ]
                            result["symbols"] = sorted(active.keys() & set(result["symbols"]))
                    reports_list = [pricing.apply_feed(b, r) for r in results]
                    if on:
                        reports.record_estimate(b, on)
                        n = sum(m["count"] for m in reports_list)
                        notes = [note for m in reports_list for note in m["notes"]]
                        count = len(markets.SYMBOLS) + sum(len(r.get("symbols", [])) for r in results)
                        self.message = f"{on} 已补取 {n}/{count} 个品种" + (
                            " · " + " · ".join(notes) if notes else ""
                        )
                self.market_rev += 1
        except Exception:
            if token == self.token:
                self.message = "行情更新未完成，保留最近可用数据"
        finally:
            with self.lock:
                if token == self.token:
                    self.running.discard(group)
                    active = time.monotonic() - self.last_seen < 90
                    wait = {"history": 15, "fx": 60 if active else 3600, "coin": 45 if active else 900}[
                        group
                    ]
                    self.next[group] = time.time() + wait

    def pin(self, prices, on, scope):
        key = uid()
        self.pins[key] = (prices, on, scope, self.vault.ledger.rev, time.monotonic())
        while len(self.pins) > 12:
            self.pins.pop(next(iter(self.pins)))
        return key

    def pinned(self, data):
        val = self.pins.get(data["pin"])
        check(
            val
            and val[1:4] == (data["on"], data["scope"], self.vault.ledger.rev)
            and time.monotonic() - val[4] < 1800,
            "预览已过期或账本已变动，请重新核对",
            409,
        )
        return {k: {**q, "stale": q["stale"] or markets.stale(q, data["on"])} for k, q in val[0].items()}
