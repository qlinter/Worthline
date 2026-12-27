"""Shared names, version checks and user documentation for Windows archives."""

import json
import re
import subprocess
import sys
import tomllib
from dataclasses import dataclass
from datetime import date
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
    "Worthline启动器",
    "launcher.py",
    f"Worthline-Desktop-v{VERSION}-Windows-x64.zip",
    "SHA256SUMS-launcher.txt",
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


def source_revision(root=ROOT):
    """Stamp the binary at build time. Never pick up a snapshot's parent checkout."""
    if not (root / ".git").exists():
        return "unknown"

    def git(*args):
        return subprocess.check_output(
            ["git", "--no-optional-locks", *args], cwd=root, stderr=subprocess.DEVNULL, timeout=10
        ).strip()

    try:
        commit = git("rev-parse", "--short=12", "HEAD").decode("ascii")
        if not re.fullmatch("[0-9a-f]{12,64}", commit):
            return "unknown"
        local = git("status", "--porcelain", "--untracked-files=normal")
        return commit + ("+local" if local else "")
    except (OSError, subprocess.SubprocessError, UnicodeError):
        return "unknown"


def binary_revision(exe):
    """Read the embedded revision even if the ZIP is assembled after another checkout."""
    import pefile

    with pefile.PE(str(exe), fast_load=True) as pe:
        pe.parse_data_directories(directories=[pefile.DIRECTORY_ENTRY["IMAGE_DIRECTORY_ENTRY_RESOURCE"]])
        info = pe.VS_FIXEDFILEINFO[0]
        version = (
            info.FileVersionMS >> 16,
            info.FileVersionMS & 0xFFFF,
            info.FileVersionLS >> 16,
            info.FileVersionLS & 0xFFFF,
        )
        assert version == (*map(int, VERSION.split(".")), 0), version
        strings = next(item for group in pe.FileInfo for item in group if item.Key == b"StringFileInfo")
        revision = strings.StringTable[0].entries[b"SourceRevision"].decode("ascii")
        assert re.fullmatch(r"unknown|[0-9a-f]{12,64}(?:\+local)?", revision), revision
        return revision


def release_line(revision: str, released: date, digest: str):
    label = "无提交信息" if revision == "unknown" else revision.replace("+local", "（含本地修改）")
    return f"发布日期 {released.isoformat()} · 源码提交 {label} · 构建号 {digest[:8]}"


def portable_documents(build_line=""):
    """Build portable notes in both languages from the in-app manuals."""

    def section(manual, title, heading):
        if not manual.startswith(f"# {title}\n\nv{VERSION} "):
            raise ValueError(f"{title} version does not match the executable")
        parts = manual.split(f"\n## {heading}\n")
        if len(parts) != 2 or not (body := parts[1].split("\n## ", 1)[0].strip()):
            raise ValueError(f"{title} requires one '{heading}' section")
        return f"## {heading}\n\n{body}"

    manual = (ROOT / "docs" / "使用说明.md").read_text(encoding="utf-8")
    guide = (ROOT / "docs" / "UserGuide.md").read_text(encoding="utf-8")
    zh = section(manual, "Worthline 使用说明", "启动与升级")
    en = section(guide, "Worthline User Guide", "Starting and upgrading")
    build = f"\n{build_line}" if build_line else ""
    notes = f"# Worthline v{VERSION} · Windows x64{build}\n\n{zh}\n\n{en}\n"
    return {
        "使用说明.txt": manual.encode("utf-8-sig"),
        "UserGuide.txt": guide.encode("utf-8-sig"),
        "RELEASE.md": notes.encode(),
    }
