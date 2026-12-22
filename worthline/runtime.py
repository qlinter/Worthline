"""Single-user session, quote worker and idle-lock lifecycle."""

from __future__ import annotations

import hmac
import os
import secrets
import threading
import time
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from pathlib import Path

from . import demo, markets, pricing, reports
from .common import Issue, check, today, uid
from .locations import LocalSettings
from .store import MAX_SIZE, Vault

IDLE = 15 * 60
DEFAULTS = {"auto": True, "goal": ""}


def settings(book):
    return {**DEFAULTS, **(book.get("settings", "app") or {})}


class Runtime:
    def __init__(self, root: Path, offline=False):
        self.root = root.absolute()
        self.storage_error = ""
        try:
            self.storage = LocalSettings.read(self.root)
        except Issue as exc:
            self.storage_error = exc.message
            self.storage = LocalSettings(self.root)
        self.offline = offline
        self.lock = threading.RLock()
        self.stop = threading.Event()
        self.token = None
        self.vault = None
        self.idle = 0.0
        self.last_seen = 0.0
        self.previews = {}
        self.pins = {}
        self.last_failure = 0.0
        self.failures = 0
        self.feeds = markets.Feeds()
        self.pool = ThreadPoolExecutor(max_workers=3, thread_name_prefix="quotes")
        self.running = set()
        self.next = {}
        self.history = deque()
        self.message = ""
        self.last_day = today()
        self.market_rev = 0

    @property
    def path(self):
        return self.storage.path

    @property
    def has_book(self):
        return bool(self.storage.ledger) or self.path.is_file()

    @property
    def idle_limit(self):
        return IDLE if self.vault and not self.vault.root else self.storage.minutes * 60

    def configure(self, data):
        check(self.vault and self.vault.root, "演示账本不保存本机设置")
        target = data.get("target")
        if target == "idle":
            self.storage = self.storage.set_idle(data.get("minutes"))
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
            if self.last_day != today():
                self.last_day = today()
                try:
                    self.vault.backup("daily")
                except (Issue, OSError):
                    self.vault.backup_warning = "每日备份未完成，请检查备份位置并重新备份"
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
        self.token = None
        self.running.clear()
        self.history.clear()
        self.previews.clear()
        self.pins.clear()
        self.next.clear()
        self.message = ""
        self.market_rev = 0

    def require(self, token):
        self.expire()
        check(
            self.token and token and hmac.compare_digest(self.token.encode(), token.encode()),
            "账本已锁定，请重新解锁",
            401,
        )
        return self.vault

    def attach(self, vault):
        self.end()
        self.vault = vault
        self.storage.apply(vault)
        self.token = secrets.token_urlsafe(32)
        self.idle = self.last_seen = time.monotonic()
        self.last_day = today()
        self.failures = 0
        try:
            vault.backup("daily")
        except (Issue, OSError):
            vault.backup_warning = "无法写入备份文件夹"
        self.queue_recent()
        return {"token": self.token, "demo": not vault.root}

    def auth(self, data):
        check(not self.storage_error, self.storage_error)
        action = data.get("action")
        if action != "demo" and self.storage.ledger:
            check(
                self.path.is_file() and self.path.resolve() == self.path.absolute(),
                "找不到已设置的主数据文件，请连接原存储设备后重试。未创建新账本。",
                409,
            )
            check(action == "unlock", "已有账本，请直接解锁", 409)
        if action == "demo":
            check(not self.vault or self.vault.root is None, "请先锁定当前账本", 409)
            v = Vault.create(None)
            demo.seed(v)
            return self.attach(v)
        self.throttle()
        password = data.get("password", "")
        if action == "create":
            check(
                isinstance(password, str) and password.strip() == password and len(password) >= 8,
                "请使用至少 8 位口令，首尾不要留空格",
            )
            v = Vault.create(self.root, password)
        else:
            check(action == "unlock" and self.path.is_file(), "未找到账本")
            check(self.path.stat().st_size <= MAX_SIZE, "账本超过可加载大小")
            try:
                v = Vault.load(self.root, self.path.read_bytes(), password)
            except Issue:
                self.failures += 1
                self.last_failure = time.monotonic()
                raise
        return self.attach(v)

    def throttle(self):
        check(
            self.failures < 4
            or time.monotonic() - self.last_failure > min(60, 2 ** min(self.failures - 3, 6)),
            "连续解锁失败，请稍后再试",
            429,
        )

    def inspect(self, blob, password):
        self.throttle()
        try:
            candidate = Vault.load(None, blob, password)
        except Issue:
            self.last_failure = time.monotonic()
            self.failures += 1
            raise
        return candidate

    def restore(self, candidate, token, confirm):
        check(confirm == "恢复", "请填写「恢复」确认操作")
        if self.has_book:
            vault = self.require(token)
            check(vault.root, "请先解锁正式账本")
            vault.backup("before-restore")
        candidate.root = self.root
        self.storage.apply(candidate)
        candidate.persist()
        return self.attach(candidate)

    def queue_recent(self):
        b = self.vault.ledger
        if not self.vault.root:
            return
        start = min([p["start"] for p in b.all("position")], default=today())
        dates = {e["on"] for e in b.all("estimate") if e["scope"] == "family"}
        for i in range(1, 8):
            on = (date.fromisoformat(today()) - timedelta(days=i)).isoformat()
            if on >= start and on not in dates and on not in self.history:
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
            results = [self.feeds.fetch(g, on, baseline) for g in (("fx", "coin") if on else (group,))]
            with self.lock:
                if token != self.token:
                    return
                with self.vault.change(background=True) as b:
                    reports_list = [pricing.apply_feed(b, r) for r in results]
                    if on:
                        reports.record_estimate(b, on)
                        n = sum(m["count"] for m in reports_list)
                        notes = [note for m in reports_list for note in m["notes"]]
                        self.message = f"{on} 已补取 {n}/15 个品种" + (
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
