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


def portable_documents():
    """Build both portable documents from the same manual as in-app help."""
    manual = (ROOT / "docs" / "使用说明.md").read_text(encoding="utf-8")
    if not manual.startswith(f"# Worthline 使用说明\n\nv{VERSION} "):
        raise ValueError("使用说明版本与程序不一致")
    heading = "## 启动与升级"
    parts = manual.split(f"\n{heading}\n")
    if len(parts) != 2:
        raise ValueError("使用说明需要一个启动与升级章节")
    instructions = parts[1].split("\n## ", 1)[0].strip()
    if not instructions:
        raise ValueError("启动与升级不能为空")
    notes = f"# Worthline v{VERSION} · Windows x64\n\n{heading}\n\n{instructions}\n"
    return {"使用说明.txt": manual.encode("utf-8-sig"), "RELEASE.md": notes.encode()}
