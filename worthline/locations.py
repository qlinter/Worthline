"""Per-installation locations and auto-lock. Never import paths from a restored ledger."""

import json
import os
import re
from dataclasses import dataclass, field, replace
from pathlib import Path

from .common import Issue, check, dump, uid
from .store import MAX_SIZE, atomic_write

MINUTES = (5, 10, 15, 30, 60)
CONFIG = "local-settings.json"


def folder(value, default):
    if value == "":
        return default
    check(isinstance(value, str) and value.strip() and len(value) <= 512, "请填写有效的文件夹路径")
    value = value.strip()
    path = Path(value)
    check(
        path.is_absolute()
        and ".." not in path.parts
        and not value.startswith(("\\\\", "//"))
        and "\x00" not in value,
        "请选择本机文件夹，或填写完整的本机路径",
    )
    if os.name == "nt":
        check(len(path.drive) == 2 and not os.path.isreserved(path), "请选择有效的本机文件夹")
        from ctypes import windll

        check(windll.kernel32.GetDriveTypeW(str(path.anchor)) != 4, "请选择本机磁盘或移动硬盘上的文件夹")
    return path


def prepare(path):
    check(not path.exists() or path.is_dir(), "请填写文件夹路径，不能选择文件")
    check(path.resolve() == path.absolute(), "请直接选择实际文件夹，避免使用链接或重定向目录")
    path.mkdir(exist_ok=True, parents=True)


@dataclass(frozen=True)
class LocalSettings:
    home: Path
    ledger: str = ""
    backup: str = ""
    minutes: int = 15
    identifier: str = field(default_factory=lambda: uid()[:12])

    @classmethod
    def read(cls, home):
        file = home / CONFIG
        if not file.exists():
            return cls(home)
        try:
            check(
                file.is_file() and not file.is_symlink() and file.stat().st_size <= 8192, "设置文件异常"
            )
            saved = json.loads(file.read_text(encoding="utf-8"))
            obj = cls(home, saved["ledger"], saved["backup"], saved["minutes"], saved["identifier"])
            check(
                type(obj.minutes) is int
                and obj.minutes in MINUTES
                and re.fullmatch("[0-9a-f]{12}", obj.identifier),
                "设置无效",
            )
            folder(obj.ledger, home)
            folder(obj.backup, home / "backups")
            return obj
        except (OSError, ValueError, TypeError, KeyError, Issue):
            raise Issue(
                "无法读取本机存储设置，请检查 local-settings.json 和磁盘连接。未切换账本。"
            ) from None

    @property
    def path(self):
        # Keep the profile's single-instance lock in its original directory. Distinct
        # names also isolate two profiles that choose the same destination folder.
        if self.ledger:
            return Path(self.ledger) / f"Worthline-{self.identifier}.wlv"
        return self.home / "worthline.wlv"

    @property
    def backups(self):
        return Path(self.backup) if self.backup else self.home / "backups"

    def apply(self, vault):
        if vault.root:
            vault.location = self.path if self.ledger else None
            vault.backup_folder = self.backups
            vault.backup_tag = self.identifier + "-" if self.backup else ""

    def state(self):
        return {
            "ledger": str(self.path.parent),
            "filename": self.path.name,
            "backup": str(self.backups),
            "defaultLedger": str(self.home),
            "defaultBackup": str(self.home / "backups"),
            "minutes": self.minutes,
            "choices": MINUTES,
        }

    def save(self):
        atomic_write(
            self.home / CONFIG,
            dump(
                dict(
                    ledger=self.ledger,
                    backup=self.backup,
                    minutes=self.minutes,
                    identifier=self.identifier,
                )
            ).encode(),
        )

    def set_idle(self, minutes):
        check(type(minutes) is int and minutes in MINUTES, "请选择有效的自动锁定时间")
        new = replace(self, minutes=minutes)
        new.save()
        return new

    def set_backup(self, vault, value):
        default = self.home / "backups"
        dest = folder(value, default)
        prepare(dest)
        new = replace(self, backup="" if dest == default else str(dest))
        new.apply(vault)
        try:
            # Prove actual write access before the setting becomes persistent.
            vault.backup("folder")
            new.save()
        except BaseException:
            self.apply(vault)
            raise
        vault.last_daily = ""
        vault.last_daily_rev = -1
        vault.backup_warning = ""
        return new

    def relocate(self, vault, value, password, inspect):
        dest = folder(value, self.home)
        check(dest != self.path.parent, "请选择新的主数据文件夹")
        new = replace(self, ledger="" if dest == self.home else str(dest))
        old = self.path
        check(
            old.is_file() and not old.is_symlink() and old.stat().st_size <= MAX_SIZE,
            "当前账本不可用，请检查磁盘连接",
        )
        payload = old.read_bytes()
        test = inspect(payload, password)
        try:
            check(
                test.key == vault.key and test.ledger.rev == vault.ledger.rev,
                "磁盘账本已变化，请重新解锁",
                409,
            )
        finally:
            test.close()
        prepare(dest)
        target = new.path
        check(not target.exists() and not target.is_symlink(), "目标已有同名账本，请选择其他文件夹", 409)
        vault.backup("before-move")
        # Exclusive creation: never replace an existing ledger. Publish the pointer
        # only after a complete, byte-verified copy of the encrypted image exists.
        with target.open("xb") as output:
            try:
                output.write(payload)
                output.flush()
                os.fsync(output.fileno())
            except BaseException:
                output.close()
                target.unlink(missing_ok=True)
                raise
        try:
            check(target.read_bytes() == payload, "账本副本校验失败，仍使用原位置")
            new.save()
        except BaseException:
            target.unlink(missing_ok=True)
            raise
        new.apply(vault)
        vault.location_warning = ""
        try:
            old.rename(old.with_name(f"Worthline-before-move-{uid()}.wlb"))
        except OSError:
            vault.location_warning = "新位置已生效，旧目录仍有原加密账本，请勿继续编辑旧文件。"
        return new
