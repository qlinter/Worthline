"""One-time setup on Windows, from a trusted checkout with uv-managed Python and npm ci."""

import os
import shutil
import subprocess
import sys
from pathlib import Path

from project_launcher import CACHE, EXE, ROOT, prepare, single_build


def setup():
    target = ROOT / EXE
    if target.exists():
        raise SystemExit("根目录已有启动器，请先退出并将原程序另存，安装不会覆盖已有文件。")
    uv = shutil.which("uv.exe")
    compiler = Path(os.environ["WINDIR"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    if not uv or not compiler.is_file():
        raise SystemExit("需要 uv 和 Windows .NET Framework 4 编译器。")
    CACHE.mkdir(parents=True, exist_ok=True)
    with single_build(CACHE) as acquired:
        if not acquired:
            raise SystemExit("正在构建，请稍后再试。")
        python = CACHE / "python"
        if not python.exists():
            managed = subprocess.check_output(
                [uv, "python", "find", "--system", "--managed-python", "3.13"],
                text=True,
                encoding="utf-8",
            )
            base = Path(managed.strip()).resolve().parent
            if not (base / "pythonw.exe").exists() or CACHE.is_relative_to(base):
                raise SystemExit("未找到独立的 Windows Python 3.13。")
            shutil.copytree(base, python)
        if not (CACHE / "uv.exe").exists():
            shutil.copyfile(uv, CACHE / "uv.exe")
        subprocess.run(["node", "tools/icon.mjs"], cwd=ROOT, check=True)
        entry = CACHE / "entry.exe"
        subprocess.run(
            [
                compiler,
                "/nologo",
                "/target:winexe",
                f"/win32icon:{ROOT / 'build/worthline.ico'}",
                f"/out:{entry}",
                ROOT / "tools/ProjectLauncher.cs",
            ],
            check=True,
        )
        prepare(ROOT, CACHE, print)
        with target.open("xb") as stream:
            stream.write(entry.read_bytes())
        print(target)


if __name__ == "__main__":
    if sys.platform != "win32":
        raise SystemExit("仅支持 Windows")
    setup()
