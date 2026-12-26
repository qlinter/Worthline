"""Reproducible Windows release assembly. Run from repository root after uv sync & npm ci."""

import argparse
import hashlib
import os
import subprocess
import sys
from datetime import datetime
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

import build_webview
from release_files import (
    GUI,
    OUTPUT,
    ROOT,
    VERSION,
    Edition,
    add_targets,
    binary_revision,
    check_versions,
    editions,
    portable_documents,
    release_line,
    source_revision,
)


def run(*cmd):
    subprocess.run(cmd, check=True, cwd=ROOT)


def build(edition: Edition):
    launcher = edition is GUI
    desktop = build_webview.build() if launcher else []
    parts = tuple(int(i) for i in VERSION.split(".")) + (0,)
    name = edition.name
    vf = ROOT / "build" / ("launcher-version.txt" if launcher else "version.txt")
    vf.write_text(
        f"""VSVersionInfo(ffi=FixedFileInfo(filevers={parts},prodvers={parts},mask=0x3f,flags=0x0,OS=0x40004,fileType=0x1,subtype=0x0,date=(0,0)),kids=[
    StringFileInfo([StringTable('040904B0',[
    StringStruct('FileDescription','Worthline - Personal Finance'),StringStruct('FileVersion','{VERSION}'),
    StringStruct('InternalName','{name}'),StringStruct('OriginalFilename','{name}.exe'),
    StringStruct('SourceRevision','{source_revision()}'),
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
        *(arg for path in desktop for arg in ("--add-data", str(path) + os.pathsep + "desktop")),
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

    released = datetime.now()
    digest = hashlib.sha256(exe.read_bytes()).hexdigest()
    documents = portable_documents(release_line(binary_revision(exe), released.date(), digest))
    with ZipFile(archive, "w", compression=ZIP_DEFLATED, compresslevel=6) as package:
        package.write(exe, exe.name)
        for name, content in documents.items():
            info = ZipInfo(name, released.timetuple()[:6])
            package.writestr(info, content, compress_type=ZIP_DEFLATED, compresslevel=6)
        package.write(OUTPUT / "THIRD-PARTY.txt", "THIRD-PARTY.txt")
    with ZipFile(archive) as package:
        assert package.testzip() is None
        assert package.read(exe.name) == exe.read_bytes()
        for name, content in documents.items():
            assert package.read(name) == content, name
    archive_digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    hashes = f"{digest}  {exe.name}\n{archive_digest}  {archive.name}\n"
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
        run(
            sys.executable,
            str(ROOT / "tools" / "notices.py"),
            *(["--desktop"] if GUI in variants else []),
        )
        for edition in variants:
            release(edition)
