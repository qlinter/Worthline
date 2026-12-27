"""Build a private desktop executable when local application inputs change."""

import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import traceback
from contextlib import contextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".local" / "launcher"
EXE = "Worthline启动器.exe"
LOCKS = ("pyproject.toml", "uv.lock", "package.json", "package-lock.json")
FILES = (
    *LOCKS,
    "index.html",
    "vite.config.ts",
    "tsconfig.json",
    "tools/build_windows.py",
    "tools/build_webview.py",
    "tools/DesktopWindow.cs",
    "tools/release_files.py",
    "tools/icon.mjs",
    "docs/使用说明.md",
    "docs/UserGuide.md",
    "docs/legacy-cells.csv",
)
# The private build's tsconfig includes only files present in this snapshot.
# Browser tests and Playwright remain part of the full checkout's npm run check.
TREES = {
    "worthline": {".py"},
    "ui": {".tsx", ".ts", ".css", ".svg", ".png", ".woff2"},
    "public": {".svg", ".ico", ".png", ".woff2", ".webp"},
}


def startup(zh, en):
    # The fixed stub uses isolated Python before any application modules are available.
    if sys.platform == "win32":
        import ctypes

        if ctypes.windll.kernel32.GetUserDefaultUILanguage() & 0x3FF != 4:
            return en
    return zh


def fingerprint(root, output=None):
    """Only copy build inputs. Never traverse ledger, export or worktree directories."""
    files = [root / n for n in FILES]
    for folder, suffixes in TREES.items():
        files.extend(
            p for p in (root / folder).rglob("*") if p.suffix.lower() in suffixes and p.is_file()
        )
    digest = hashlib.sha256()
    for path in sorted(files):
        if path.resolve() != path.absolute():
            raise ValueError("不支持链接到其他位置的构建文件")
        rel = path.relative_to(root)
        data = path.read_bytes()
        digest.update(rel.as_posix().encode() + b"\0" + hashlib.sha256(data).digest())
        if output:
            target = output / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
    return digest.hexdigest()


def checksum(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def active(cache):
    try:
        record = json.loads((cache / "active.json").read_text(encoding="utf-8"))
        key = record["source"]
        if not isinstance(key, str) or len(key) != 64 or any(c not in "0123456789abcdef" for c in key):
            return None
        exe = cache / (key + ".exe")
        if exe.resolve() == exe.absolute() and checksum(exe) == record["sha256"]:
            return key, exe
    except (OSError, KeyError, ValueError, TypeError):
        pass
    return None


def build(src, cache, progress):
    env = dict(
        os.environ,
        PYTHONUTF8="1",
        PYTHONNOUSERSITE="1",
        WORTHLINE_TWELVE_KEY="",
        UV_PROJECT_ENVIRONMENT=str(cache / ".venv"),
        WORTHLINE_SDK_CACHE=str(cache / "sdk"),
        PYINSTALLER_CONFIG_DIR=str(cache / "installer"),
    )
    for var in ("PYTHONPATH", "PYTHONHOME", "VIRTUAL_ENV", "NODE_OPTIONS"):
        env.pop(var, None)
    python = cache / ".venv/Scripts/python.exe"
    node = shutil.which("node.exe")
    if not node:
        raise RuntimeError("找不到 Node.js")
    env["PATH"] = str(cache / "node_modules/.bin") + os.pathsep + env["PATH"]
    with (cache / "build.log").open("wb") as log:

        def run(*cmd, cwd=src):
            subprocess.run(
                cmd,
                cwd=cwd,
                env=env,
                stdout=log,
                stderr=subprocess.STDOUT,
                stdin=subprocess.DEVNULL,
                check=True,
                creationflags=subprocess.CREATE_NO_WINDOW,
            )

        progress(startup("正在检查构建环境…", "Checking the build environment…"))
        npm_changed = any(
            not (cache / f).exists() or checksum(src / f) != checksum(cache / f) for f in LOCKS[2:]
        )
        if (
            npm_changed
            or not (cache / "node_modules/.bin/vite.cmd").is_file()
            or (cache / "installing").exists()
        ):
            (cache / "installing").touch()
            for name in LOCKS[2:]:
                shutil.copyfile(src / name, cache / name)
            run("npm.cmd", "ci", "--no-fund", "--no-audit", cwd=cache)
            (cache / "installing").unlink()
        run(cache / "uv.exe", "sync", "--locked", "--python", cache / "python/python.exe")
        progress(
            startup(
                "正在检查账本服务并构建新版，首次更新可能需要几分钟…",
                "Building Worthline. This may take a few minutes…",
            )
        )
        run(
            python,
            "-c",
            "import worthline.launcher; from worthline.api import create_app; "
            "create_app(root='build/check', offline=True)",
        )
        run(python, "tools/build_windows.py", "--launcher", "--exe-only")
        progress(startup("正在验证新版程序…", "Verifying the update…"))
        run(src / "release" / EXE, "--check-build")
    target = src / "release" / EXE
    with target.open("rb") as stream:
        if stream.read(2) != b"MZ" or target.stat().st_size < 1024 * 1024:
            raise ValueError("构建结果不完整")
    return target


def prepare(root, cache, progress, builder=build):
    current = active(cache)
    key = fingerprint(root)
    if current and current[0] == key:
        return current[1]
    progress(startup("发现项目更新，正在准备新版本…", "Preparing a project update…"))
    with tempfile.TemporaryDirectory(dir=cache, prefix="src-", ignore_cleanup_errors=True) as name:
        snapshot = Path(name)
        if fingerprint(root, snapshot) != key:
            raise RuntimeError("复制期间代码发生变化，请重新启动")
        candidate = builder(snapshot, cache, progress)
        if fingerprint(root) != key:
            raise RuntimeError("构建期间代码发生变化，请重新启动")
        exe = cache / (key + ".exe")
        record = {"source": key, "sha256": checksum(candidate)}
        candidate.replace(exe)
        if checksum(exe) != record["sha256"]:
            raise RuntimeError("新版程序写入校验失败")
        pending = cache / "active.tmp"
        pending.write_text(json.dumps(record), encoding="utf-8")
        pending.replace(cache / "active.json")
    # Keep one prior build. Windows will also protect a still-running image.
    for old in cache.glob("*.exe"):
        if (
            len(old.stem) == 64
            and all(c in "0123456789abcdef" for c in old.stem)
            and old != exe
            and (not current or old != current[1])
        ):
            try:
                old.unlink()
            except OSError:
                pass
    return exe


@contextmanager
def single_build(cache):
    import msvcrt

    with (cache / "build.lock").open("a+b") as f:
        f.seek(0)
        try:
            msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError:
            yield False
        else:
            try:
                yield True
            finally:
                msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)


def main():
    if "--build-only" in sys.argv:
        with single_build(CACHE) as acquired:
            if not acquired:
                raise RuntimeError(startup("正在构建", "Build in progress"))
            print(prepare(ROOT, CACHE, print))
        return 0
    import ctypes
    import queue
    import threading
    import tkinter as tk
    from tkinter import messagebox, ttk

    # Sample Shift before a potentially long build. Existing root stubs only forward --offline.
    browser = "--browser" in sys.argv or bool(ctypes.windll.user32.GetAsyncKeyState(0x10) & 0x8000)
    window = tk.Tk()
    window.withdraw()
    window.title(startup("Worthline · 更新", "Worthline · Update"))
    window.resizable(False, False)
    window.protocol("WM_DELETE_WINDOW", window.iconify)
    window.configure(bg="white")
    tk.Label(window, text="Worthline", fg="#18366b", bg="white", font=("Segoe UI", 18, "bold")).pack(
        anchor="w", padx=24, pady=(18, 6)
    )
    status = tk.Label(window, width=48, anchor="w", bg="white", font=("Microsoft YaHei UI", 10))
    status.pack(padx=24)
    bar = ttk.Progressbar(window, mode="indeterminate")
    bar.pack(fill="x", padx=24, pady=20)
    window.eval("tk::PlaceWindow . center")
    events = queue.Queue()

    def worker():
        try:
            events.put(prepare(ROOT, CACHE, events.put))
        except Exception as error:
            try:
                (CACHE / "error.log").write_text(traceback.format_exc(), encoding="utf-8")
            finally:
                events.put(error)

    with single_build(CACHE) as acquired:
        if not acquired:
            messagebox.showinfo(
                "Worthline",
                startup(
                    "新版正在准备中，完成后会自动打开。",
                    "An update is being prepared. Worthline will open when it is ready.",
                ),
                parent=window,
            )
            return 0
        threading.Thread(target=worker, daemon=True).start()
        while True:
            try:
                result = events.get(timeout=0.05)
            except queue.Empty:
                window.update()
                continue
            if isinstance(result, str):
                status.configure(text=result)
                window.deiconify()
                bar.start(12)
                window.update()
                continue
            window.withdraw()
            if isinstance(result, Exception):
                current = active(CACHE)
                msg = startup(
                    f"更新未完成。请检查 {CACHE} 下的 build.log 和 error.log。",
                    f"Update failed. See build.log and error.log in {CACHE}.",
                )
                if not current:
                    messagebox.showerror("Worthline", msg, parent=window)
                    return 2
                if not messagebox.askyesno(
                    "Worthline",
                    msg + startup("\n\n是否打开上次成功构建的版本？", "\n\nOpen the last working build?"),
                    default="no",
                    parent=window,
                ):
                    return 2
                result = current[1]
            args = ["--offline"] if "--offline" in sys.argv else []
            if browser:
                args.append("--browser")
            subprocess.Popen([result, *args], cwd=ROOT)
            return 0


if __name__ == "__main__":
    sys.exit(main())
