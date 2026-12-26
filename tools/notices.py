"""Collect the installed dependencies' license texts without copying local paths."""

import json
import sys
from importlib.metadata import distributions
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
out = ["Worthline - third party software notices\n"]


def add(label, paths):
    out.append("\n\n" + "=" * 78 + "\n" + label + "\n" + "=" * 78 + "\n")
    for path in paths:
        out.append("\n" + path.name + "\n" + path.read_text(encoding="utf-8", errors="replace") + "\n")


licenses = [Path(sys.base_prefix) / "LICENSE.txt", Path(sys.base_prefix) / "LICENSE"]
add("Python " + sys.version.split()[0], [f for f in licenses if f.exists()])
skip = {
    "pytest",
    "pytest-cov",
    "coverage",
    "ruff",
    "pluggy",
    "iniconfig",
    "pefile",
    "altgraph",
    "pyinstaller-hooks-contrib",
    "pywin32-ctypes",
    "pygments",
    "httpx2",
    "pypdf",
}
for dist in sorted(distributions(), key=lambda d: d.name.lower()):
    if dist.name.lower() in skip:
        continue
    texts = [
        dist.locate_file(f)
        for f in dist.files or []
        if f.name.lower().startswith(("licen", "copying", "notice")) and str(f).find(".dist-info") >= 0
    ]
    add(dist.name + " " + dist.version, texts)
    if dist.name.lower() == "pyinstaller":
        out.append("PyInstaller bootloader exception: https://pyinstaller.org/en/stable/license.html\n")
for name in ("react", "react-dom", "scheduler", "lucide-react", "echarts", "zrender", "tslib", "vite"):
    folder = ROOT / "node_modules" / name
    meta = json.loads((folder / "package.json").read_text(encoding="utf-8"))
    texts = [
        f
        for f in folder.iterdir()
        if f.is_file() and f.name.lower().startswith(("license", "notice", "copyright"))
    ]
    if (folder / "licenses").is_dir():
        texts.extend(f for f in (folder / "licenses").iterdir() if f.is_file())
    add(name + " " + meta["version"], texts)
if "--desktop" in sys.argv:
    from zipfile import Path as ArchivePath
    from zipfile import ZipFile

    import build_webview

    with ZipFile(build_webview.sdk()) as sdk:
        add(
            "Microsoft.Web.WebView2 " + build_webview.VERSION,
            [ArchivePath(sdk, name) for name in ("LICENSE.txt", "NOTICE.txt")],
        )
(ROOT / "release" / "THIRD-PARTY.txt").write_text("".join(out), encoding="utf-8-sig")
