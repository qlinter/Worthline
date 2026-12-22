"""Reproducible Windows release assembly. Run from repository root after uv sync & npm ci."""

import argparse
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from worthline import VERSION  # noqa: E402

LAUNCHER = "Worthline启动器"


def run(*cmd):
    subprocess.run(cmd, check=True, cwd=ROOT)


def build(*, launcher=False):

    parts = tuple(int(i) for i in VERSION.split(".")) + (0,)
    name = LAUNCHER if launcher else "Worthline"
    entry = "launcher.py" if launcher else "__main__.py"
    vf = ROOT / "build" / ("launcher-version.txt" if launcher else "version.txt")
    vf.write_text(
        f"""VSVersionInfo(ffi=FixedFileInfo(filevers={parts},prodvers={parts},mask=0x3f,flags=0x0,OS=0x40004,fileType=0x1,subtype=0x0,date=(0,0)),kids=[
    StringFileInfo([StringTable('040904B0',[
    StringStruct('FileDescription','Worthline - Personal Finance'),StringStruct('FileVersion','{VERSION}'),
    StringStruct('InternalName','{name}'),StringStruct('OriginalFilename','{name}.exe'),
    StringStruct('ProductName','Worthline'),StringStruct('ProductVersion','{VERSION}')])]),
    VarFileInfo([VarStruct('Translation',[1033,1200])])])""",
        encoding="utf-8",
    )
    run(
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--onefile",
        "--noupx",
        "--windowed" if launcher else "--console",
        "--name",
        name,
        "--icon",
        str(ROOT / "build" / "worthline.ico"),
        "--version-file",
        str(vf),
        "--distpath",
        "release",
        "--workpath",
        "build/pyinstaller",
        "--specpath",
        "build",
        "--paths",
        str(ROOT),
        "--add-data",
        str(ROOT / "dist") + os.pathsep + "dist",
        "--add-data",
        str(ROOT / "docs" / "legacy-cells.csv") + os.pathsep + "docs",
        "--hidden-import",
        "uvicorn.logging",
        "--hidden-import",
        "uvicorn.loops.asyncio",
        "--hidden-import",
        "uvicorn.protocols.http.h11_impl",
        "--hidden-import",
        "uvicorn.lifespan.on",
        "--collect-data",
        "certifi",
        "--collect-submodules",
        "defusedxml",
        "--log-level",
        "WARN",
        str(ROOT / "worthline" / entry),
    )


def release(*, launcher):
    dst = ROOT / "release"
    name = LAUNCHER if launcher else "Worthline"
    exe = dst / f"{name}.exe"
    stem = name if launcher else f"{name}-v{VERSION}"
    archive = dst / f"{stem}-Windows-x64.zip"
    if not launcher:
        result = subprocess.run([exe, "--version"], check=True, capture_output=True, text=True)
        assert result.stdout.strip() == VERSION, result.stdout

    guide = (ROOT / "docs" / "使用说明.md").read_text(encoding="utf-8").encode("utf-8-sig")
    with ZipFile(archive, "w", compression=ZIP_DEFLATED, compresslevel=6) as package:
        package.write(exe, exe.name)
        package.writestr("使用说明.txt", guide)
        if not launcher:
            package.write(ROOT / "docs" / "RELEASE.md", "RELEASE.md")
        package.write(dst / "THIRD-PARTY.txt", "THIRD-PARTY.txt")
    with ZipFile(archive) as package:
        assert package.testzip() is None
        assert package.read(exe.name) == exe.read_bytes()
        assert package.read("使用说明.txt") == guide
    hashes = "".join(
        f"{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.name}\n" for path in (exe, archive)
    )
    if not launcher:
        (dst / "SHA256SUMS.txt").write_text(hashes, encoding="utf-8")
    print(hashes, end="")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    step = ap.add_mutually_exclusive_group()
    step.add_argument("--exe-only", action="store_true")
    step.add_argument("--zip-only", action="store_true")
    target = ap.add_mutually_exclusive_group()
    target.add_argument("--launcher", action="store_true", help="Build the Windows GUI launcher")
    target.add_argument(
        "--both", action="store_true", help="Build the CLI and launcher from one UI build"
    )
    flags = ap.parse_args()
    variants = (False, True) if flags.both else (flags.launcher,)
    assert json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"] == VERSION
    if not flags.zip_only:
        run("npm.cmd", "run", "build")
        run("node", "tools/icon.mjs")
        for launcher in variants:
            build(launcher=launcher)
    if not flags.exe_only:
        run(sys.executable, str(ROOT / "tools" / "notices.py"))
        for launcher in variants:
            release(launcher=launcher)
