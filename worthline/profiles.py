"""Route a local login to its own home. Only the encrypted file authenticates it."""

from __future__ import annotations

import json
import re
import secrets
from contextlib import contextmanager
from dataclasses import dataclass
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory

from .common import Issue, check, dump
from .store import atomic_write

INDEX = "local-profiles.json"
USERS = "local-users"
INVALID = "本机账户索引异常，请检查 local-profiles.json 和原数据目录。未创建或覆盖账本。"


@dataclass(frozen=True)
class Profiles:
    """The original account stays at the root, including any custom locations.

    The index is written once, after the first successful authentication. Extra
    accounts have deterministic private subdirectories, so adding one never
    rewrites the index or any other profile. No cleartext account list is stored.
    """

    root: Path
    salt: str
    primary: str

    @staticmethod
    def key(salt, name):
        return sha256(bytes.fromhex(salt) + name.encode("utf-8")).hexdigest()[:32]

    @classmethod
    def read(cls, root):
        path = root / INDEX
        users = root / USERS
        try:
            if not path.exists():
                check(not path.is_symlink() and not users.exists() and not users.is_symlink(), INVALID)
                return None
            check(path.is_file() and not path.is_symlink() and path.stat().st_size <= 1024, INVALID)
            raw = json.loads(path.read_text(encoding="utf-8"))
            salt, primary = raw["salt"], raw["primary"]
            check(
                raw["version"] == 1 and all(re.fullmatch("[0-9a-f]{32}", v) for v in (salt, primary)),
                INVALID,
            )
            return cls(root, salt, primary)
        except (OSError, KeyError, TypeError, ValueError):
            raise Issue(INVALID) from None

    @classmethod
    def register(cls, root, name):
        check(cls.read(root) is None, "账户索引已变化，请重新启动", 409)
        salt = secrets.token_hex(16)
        primary = cls.key(salt, name)
        atomic_write(root / INDEX, dump(dict(version=1, salt=salt, primary=primary)).encode())
        return cls(root, salt, primary)

    def identifier(self, name):
        return self.key(self.salt, name)[:12]

    def home(self, name):
        key = self.key(self.salt, name)
        if key == self.primary:
            return self.root
        path = self.root / USERS / key
        check(
            not path.parent.is_symlink() and not path.is_symlink() and path.resolve() == path.absolute(),
            "用户目录异常，请检查存储位置",
            409,
        )
        return path

    @contextmanager
    def new_home(self, name):
        # Publish a complete home in one rename. Failed writes must not reserve
        # the name or make a partially written vault available for login.
        check(self.read(self.root) == self, INVALID, 409)
        target = self.home(name)
        check(target != self.root and not target.exists(), "账户名已使用，请登录或换一个账户名", 409)
        target.parent.mkdir(exist_ok=True, parents=True)
        with TemporaryDirectory(dir=target.parent, prefix=".creating-") as scratch:
            temporary = Path(scratch) / "account"
            yield temporary
            check(not target.exists() and not target.is_symlink(), "账户名已使用，请重新登录", 409)
            temporary.rename(target)
