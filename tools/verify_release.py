"""Inspect the built archive and exercise its packaged executable with a clean data directory."""

from __future__ import annotations

import hashlib
import json
import os
import subprocess
import sys
import tomllib
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "release"
VERSION = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))["project"]["version"]
ARCHIVE = f"Worthline-v{VERSION}-Windows-x64.zip"


def verify(work: Path):
    manifest = (OUTPUT / "SHA256SUMS.txt").read_text(encoding="utf-8").splitlines()
    hashes = {name: digest for digest, name in (line.split("  ", 1) for line in manifest)}
    assert set(hashes) == {"Worthline.exe", ARCHIVE}
    for name, digest in hashes.items():
        assert hashlib.sha256((OUTPUT / name).read_bytes()).hexdigest() == digest
    expected = {"Worthline.exe", "使用说明.txt", "RELEASE.md", "THIRD-PARTY.txt"}

    with ZipFile(OUTPUT / ARCHIVE) as package:
        assert package.testzip() is None
        assert set(package.namelist()) == expected and len(package.namelist()) == len(expected)
        for name in expected:
            data = package.read(name)
            if name in hashes:
                assert hashlib.sha256(data).hexdigest() == hashes[name]
            if name == "使用说明.txt":
                assert data.decode("utf-8-sig") == (ROOT / "docs" / "使用说明.md").read_text(
                    encoding="utf-8"
                )
            if name == "RELEASE.md":
                assert data == (ROOT / "docs" / "RELEASE.md").read_bytes()
            if name == "THIRD-PARTY.txt":
                assert "Python 3." in data.decode("utf-8-sig") and len(data) > 20000
                assert str(ROOT).encode() not in data
            (work / name).write_bytes(data)
    exe = work / "Worthline.exe"
    out = subprocess.check_output([exe, "--version"], cwd=work, timeout=30)
    assert out.strip().decode() == VERSION
    assert json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"] == VERSION
    print(
        f"{ARCHIVE} verified (SHA256, {len(expected)} files, v{VERSION})",
        flush=True,
    )
    if "--browser" in sys.argv:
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
    tmp = ROOT / "tmp"
    tmp.mkdir(exist_ok=True)
    with TemporaryDirectory(prefix="验收 ", dir=tmp) as directory:
        verify(Path(directory))
