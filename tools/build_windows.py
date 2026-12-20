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
from worthline.exports import blank  # noqa: E402
from worthline.template import blueprint  # noqa: E402

LAUNCHER = "Worthline启动器"


def run(*cmd):
    subprocess.run(cmd, check=True, cwd=ROOT)


def build(*, launcher=False):
    run("npm.cmd", "run", "build")
    run("node", "tools/icon.mjs")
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


def launcher_release():
    dst = ROOT / "release"
    exe = dst / f"{LAUNCHER}.exe"
    archive = dst / f"{LAUNCHER}-Windows-x64.zip"
    guide = (ROOT / "docs" / "使用说明.md").read_text(encoding="utf-8")
    with ZipFile(archive, "w", compression=ZIP_DEFLATED, compresslevel=6) as package:
        package.write(exe, exe.name)
        package.writestr("Worthline-accounts.xlsx", blueprint())
        package.writestr("Worthline-template.xlsx", blank())
        package.writestr("使用说明.txt", guide.encode("utf-8-sig"))
        package.write(dst / "THIRD-PARTY.txt", "THIRD-PARTY.txt")
    with ZipFile(archive) as package:
        assert package.testzip() is None and package.read(exe.name) == exe.read_bytes()
    for path in (exe, archive):
        print(f"{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.name}")


def release():
    dst = ROOT / "release"
    assert json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"] == VERSION
    exe = dst / "Worthline.exe"
    result = subprocess.run([exe, "--version"], check=True, capture_output=True, text=True)
    assert result.stdout.strip() == VERSION, result.stdout
    (dst / "Worthline-accounts.xlsx").write_bytes(blueprint())
    (dst / "Worthline-template.xlsx").write_bytes(blank())
    zipname = dst / f"Worthline-v{VERSION}-Windows-x64.zip"
    files = [exe, dst / "Worthline-accounts.xlsx", dst / "Worthline-template.xlsx"]
    userguide = ROOT / "docs" / "使用说明.md"
    with ZipFile(zipname, "w", compression=ZIP_DEFLATED, compresslevel=6) as z:
        for f in files:
            z.write(f, f.name)
        z.writestr("使用说明.txt", userguide.read_text(encoding="utf-8").encode("utf-8-sig"))
        z.write(ROOT / "docs" / "RELEASE.md", "RELEASE.md")
        z.write(dst / "THIRD-PARTY.txt", "THIRD-PARTY.txt")
    with ZipFile(zipname, "r") as z:
        assert z.testzip() is None
    hashes = "".join(
        f"{hashlib.sha256(f.read_bytes()).hexdigest()}  {f.name}\n" for f in [*files, zipname]
    )
    (dst / "SHA256SUMS.txt").write_text(hashes, encoding="utf-8")
    print(hashes)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--exe-only", action="store_true")
    ap.add_argument("--zip-only", action="store_true")
    ap.add_argument(
        "--launcher", action="store_true", help="Assemble the standalone Windows GUI launcher"
    )
    flags = ap.parse_args()
    if not flags.zip_only:
        build(launcher=flags.launcher)
    if not flags.exe_only:
        run(sys.executable, str(ROOT / "tools" / "notices.py"))
        if flags.launcher:
            launcher_release()
        else:
            release()
