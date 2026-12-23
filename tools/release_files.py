"""Shared names, version checks and user documentation for Windows archives."""

import json
import sys
import tomllib
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "release"
sys.path.insert(0, str(ROOT))
from worthline import VERSION  # noqa: E402


@dataclass(frozen=True)
class Edition:
    name: str
    entry: str
    archive: str
    manifest: str


CLI = Edition("Worthline", "__main__.py", f"Worthline-v{VERSION}-Windows-x64.zip", "SHA256SUMS.txt")
GUI = Edition(
    "Worthline启动器", "launcher.py", "Worthline启动器-Windows-x64.zip", "SHA256SUMS-launcher.txt"
)


def add_targets(parser):
    target = parser.add_mutually_exclusive_group()
    target.add_argument("--launcher", action="store_true", help="Only the Windows GUI launcher")
    target.add_argument("--both", action="store_true", help="Both the CLI and the Windows GUI launcher")


def editions(flags):
    return (CLI, GUI) if flags.both else (GUI,) if flags.launcher else (CLI,)


def check_versions():
    if not __debug__:
        raise RuntimeError("Release checks require Python assertions. Run without -O.")
    assert (
        tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))["project"]["version"]
        == VERSION
    )
    assert json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"] == VERSION
    lock = json.loads((ROOT / "package-lock.json").read_text(encoding="utf-8"))
    assert lock["version"] == lock["packages"][""]["version"] == VERSION
    packages = tomllib.loads((ROOT / "uv.lock").read_text(encoding="utf-8"))["package"]
    assert [p["version"] for p in packages if p["name"] == "worthline"] == [VERSION]


def guide():
    return (ROOT / "docs" / "使用说明.md").read_text(encoding="utf-8").encode("utf-8-sig")


def release_notes():
    # Keep the archive self-contained without maintaining a duplicate changelog.
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    marker = "\n## 版本说明\n"
    if readme.count(marker) != 1:
        raise ValueError("README.md 需要一个版本说明章节")
    section = readme.split(marker)[1].split("\n## ", 1)[0].strip()
    if not section:
        raise ValueError("版本说明不能为空")
    return f"# Worthline v{VERSION} · Windows x64\n\n{section}\n".encode()


def portable_documents():
    """Both editions ship the same user-facing content from the working tree."""
    return {"使用说明.txt": guide(), "RELEASE.md": release_notes()}
