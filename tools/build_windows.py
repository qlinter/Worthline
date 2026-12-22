"""Reproducible Windows release assembly. Run from repository root after uv sync & npm ci."""

import argparse
import hashlib
import os
import subprocess
import sys
from zipfile import ZIP_DEFLATED, ZipFile

from release_files import (
    GUI,
    OUTPUT,
    ROOT,
    VERSION,
    Edition,
    add_targets,
    check_versions,
    editions,
    guide,
    release_notes,
)


def run(*cmd):
    subprocess.run(cmd, check=True, cwd=ROOT)


def build(edition: Edition):
    launcher = edition is GUI
    parts = tuple(int(i) for i in VERSION.split(".")) + (0,)
    name = edition.name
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
        str(ROOT / "worthline" / edition.entry),
    )


def release(edition: Edition):
    exe = OUTPUT / f"{edition.name}.exe"
    archive = OUTPUT / edition.archive
    if edition is not GUI:
        result = subprocess.run([exe, "--version"], check=True, capture_output=True, text=True)
        assert result.stdout.strip() == VERSION, result.stdout

    manual = guide()
    notes = release_notes()
    with ZipFile(archive, "w", compression=ZIP_DEFLATED, compresslevel=6) as package:
        package.write(exe, exe.name)
        package.writestr("使用说明.txt", manual)
        package.writestr("RELEASE.md", notes)
        package.write(OUTPUT / "THIRD-PARTY.txt", "THIRD-PARTY.txt")
    with ZipFile(archive) as package:
        assert package.testzip() is None
        assert package.read(exe.name) == exe.read_bytes()
        assert package.read("使用说明.txt") == manual
        assert package.read("RELEASE.md") == notes
    hashes = "".join(
        f"{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.name}\n" for path in (exe, archive)
    )
    (OUTPUT / edition.manifest).write_text(hashes, encoding="utf-8")
    print(hashes, end="")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    step = ap.add_mutually_exclusive_group()
    step.add_argument("--exe-only", action="store_true")
    step.add_argument("--zip-only", action="store_true")
    add_targets(ap)
    flags = ap.parse_args()
    check_versions()
    variants = editions(flags)
    if not flags.zip_only:
        run("npm.cmd", "run", "build")
        run("node", "tools/icon.mjs")
        for edition in variants:
            build(edition)
    if not flags.exe_only:
        run(sys.executable, str(ROOT / "tools" / "notices.py"))
        for edition in variants:
            release(edition)
