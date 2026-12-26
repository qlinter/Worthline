"""Inspect the built archive and exercise its packaged executable with a clean data directory."""

from __future__ import annotations

import argparse
import hashlib
import os
import subprocess
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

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
)


def verify(work: Path, edition: Edition):
    exe_name = edition.name + ".exe"
    archive = edition.archive
    manifest = (OUTPUT / edition.manifest).read_text(encoding="utf-8").splitlines()
    hashes = {name: digest for digest, name in (line.split("  ", 1) for line in manifest)}
    assert len(manifest) == 2 and set(hashes) == {exe_name, archive}
    for name, digest in hashes.items():
        assert hashlib.sha256((OUTPUT / name).read_bytes()).hexdigest() == digest
    with ZipFile(OUTPUT / archive) as package:
        released = date(*package.getinfo("RELEASE.md").date_time[:3])
        line = release_line(binary_revision(OUTPUT / exe_name), released, hashes[exe_name])
        documents = portable_documents(line)
        expected = {exe_name, "THIRD-PARTY.txt", *documents}
        assert package.testzip() is None
        assert set(package.namelist()) == expected and len(package.namelist()) == len(expected)
        for name in expected:
            data = package.read(name)
            if name in hashes:
                assert hashlib.sha256(data).hexdigest() == hashes[name]
            if name in documents:
                assert data == documents[name], name
            if name == "THIRD-PARTY.txt":
                assert "Python 3." in data.decode("utf-8-sig") and len(data) > 20000
                assert str(ROOT).encode() not in data
                if edition is GUI:
                    assert b"Microsoft.Web.WebView2 " in data
            (work / name).write_bytes(data)
    exe = work / exe_name
    if edition is not GUI:
        out = subprocess.check_output([exe, "--version"], cwd=work, timeout=30)
        assert out.strip().decode() == VERSION
    else:
        subprocess.run([exe, "--check-build"], cwd=work, check=True, timeout=60)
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
    parser.add_argument(
        "--window", action="store_true", help="Open and close a temporary offline WebView2"
    )
    flags = parser.parse_args()
    if flags.browser and flags.launcher:
        parser.error("--browser requires the CLI archive, use --both to also check the launcher")
    if flags.window and not (flags.launcher or flags.both):
        parser.error("--window requires --launcher or --both")
    check_versions()
    tmp = ROOT / "tmp"
    tmp.mkdir(exist_ok=True)
    with TemporaryDirectory(prefix="验收 ", dir=tmp) as directory:
        work = Path(directory)
        for edition in editions(flags):
            target = work / "图形版" if edition is GUI else work
            target.mkdir(exist_ok=True)
            verify(target, edition)
            if flags.window and edition is GUI:
                subprocess.run(
                    [target / (edition.name + ".exe"), "--check-window"],
                    cwd=target,
                    check=True,
                    timeout=75,
                )
                print("WebView2 opened the offline interface and exited cleanly", flush=True)
        if flags.browser:
            browser(work)
