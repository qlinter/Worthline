"""Inspect the built archive and exercise its packaged executable with a clean data directory."""

from __future__ import annotations

import argparse
import hashlib
import os
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

import pefile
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


def verify_version(exe: Path):
    # Read the GUI resource without launching a browser against the user's profile.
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


def verify(work: Path, edition: Edition):
    exe_name = edition.name + ".exe"
    archive = edition.archive
    manifest = (OUTPUT / edition.manifest).read_text(encoding="utf-8").splitlines()
    hashes = {name: digest for digest, name in (line.split("  ", 1) for line in manifest)}
    assert len(manifest) == 2 and set(hashes) == {exe_name, archive}
    for name, digest in hashes.items():
        assert hashlib.sha256((OUTPUT / name).read_bytes()).hexdigest() == digest
    expected = {exe_name, "使用说明.txt", "RELEASE.md", "THIRD-PARTY.txt"}

    with ZipFile(OUTPUT / archive) as package:
        assert package.testzip() is None
        assert set(package.namelist()) == expected and len(package.namelist()) == len(expected)
        for name in expected:
            data = package.read(name)
            if name in hashes:
                assert hashlib.sha256(data).hexdigest() == hashes[name]
            if name == "使用说明.txt":
                assert data == guide()
            if name == "RELEASE.md":
                assert data == release_notes()
            if name == "THIRD-PARTY.txt":
                assert "Python 3." in data.decode("utf-8-sig") and len(data) > 20000
                assert str(ROOT).encode() not in data
            (work / name).write_bytes(data)
    exe = work / exe_name
    verify_version(exe)
    if edition is not GUI:
        out = subprocess.check_output([exe, "--version"], cwd=work, timeout=30)
        assert out.strip().decode() == VERSION
    print(f"{archive} verified (SHA256, {len(expected)} files, v{VERSION})", flush=True)


def browser(work: Path):
    env = {
        **os.environ,
        "WL_E2E_EXE": "1",
        "WL_E2E_LIVE": "0",
        "WL_E2E_ARCHIVE": work.name.removeprefix("验收 "),
    }
    subprocess.run(
        ["npm.cmd", "run", "e2e", "--", "--output=tmp/verified-release-tests"],
        env=env,
        cwd=ROOT,
        check=True,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    add_targets(parser)
    parser.add_argument("--browser", action="store_true", help="Run Playwright against the packaged CLI")
    flags = parser.parse_args()
    if flags.browser and flags.launcher:
        parser.error("--browser requires the CLI archive, use --both to also check the launcher")
    check_versions()
    tmp = ROOT / "tmp"
    tmp.mkdir(exist_ok=True)
    with TemporaryDirectory(prefix="验收 ", dir=tmp) as directory:
        work = Path(directory)
        for edition in editions(flags):
            target = work / "图形版" if edition is GUI else work
            target.mkdir(exist_ok=True)
            verify(target, edition)
        if flags.browser:
            browser(work)
