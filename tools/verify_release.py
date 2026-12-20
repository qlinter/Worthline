"""Inspect the built archive and exercise its packaged executable with a clean data directory."""

from __future__ import annotations

import hashlib
import json
import os
import subprocess
import sys
import tomllib
import uuid
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "release"
VERSION = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))["project"]["version"]
ARCHIVE = f"Worthline-v{VERSION}-Windows-x64.zip"
TEMPLATES = {"Worthline-accounts.xlsx": 98, "Worthline-template.xlsx": 31}


def verify_template(data, count):
    wb = load_workbook(BytesIO(data), read_only=True)
    try:
        assert wb.sheetnames == ["持仓", "填写说明"]
        rows = [row for row in wb["持仓"].iter_rows(min_row=2) if row[0].value]
        assert len(rows) == count, len(rows)
        assert all(cell.data_type != "f" for row in rows for cell in row)
        assert all(not any(row[i].value is not None for i in (3, 8, 9, 11)) for row in rows)
    finally:
        wb.close()


def main():
    manifest = (OUTPUT / "SHA256SUMS.txt").read_text(encoding="utf-8").splitlines()
    hashes = {name: digest for digest, name in (line.split("  ", 1) for line in manifest)}
    assert set(hashes) == {"Worthline.exe", ARCHIVE, *TEMPLATES}
    for name, digest in hashes.items():
        assert hashlib.sha256((OUTPUT / name).read_bytes()).hexdigest() == digest
    expected = {"Worthline.exe", *TEMPLATES, "使用说明.txt", "RELEASE.md", "THIRD-PARTY.txt"}
    suffix = uuid.uuid4().hex
    work = ROOT / "tmp" / ("验收 " + suffix)
    work.mkdir(parents=True, exist_ok=False)
    with ZipFile(OUTPUT / ARCHIVE) as package:
        assert package.testzip() is None
        assert set(package.namelist()) == expected and len(package.namelist()) == len(expected)
        for name in expected:
            data = package.read(name)
            if name in hashes:
                assert hashlib.sha256(data).hexdigest() == hashes[name]
            if name in TEMPLATES:
                verify_template(data, TEMPLATES[name])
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
        f"{ARCHIVE} verified (SHA256, {len(expected)} files, {sum(TEMPLATES.values())} blank rows, v{VERSION})",
        flush=True,
    )
    if "--browser" in sys.argv:
        env = {**os.environ, "WL_E2E_EXE": "1", "WL_E2E_LIVE": "0", "WL_E2E_ARCHIVE": suffix}
        subprocess.run(
            ["npm.cmd", "run", "e2e", "--", "--output=tmp/verified-release-tests"],
            env=env,
            cwd=ROOT,
            check=True,
        )


if __name__ == "__main__":
    main()
