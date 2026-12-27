"""Run the desktop server. Local account only. No installer or cloud account."""

import argparse
import os
import sys
import threading
import time
import webbrowser
from contextlib import contextmanager
from pathlib import Path

import uvicorn

from worthline import VERSION
from worthline.api import app_root, create_app

DEFAULT_PORT = 8765


def startup(zh, en):
    """The Windows UI language is available before the browser profile loads."""
    if sys.platform == "win32":
        import ctypes

        if ctypes.windll.kernel32.GetUserDefaultUILanguage() & 0x3FF != 4:
            return en
    return zh


@contextmanager
def exclusive(root):
    root.mkdir(parents=True, exist_ok=True)
    with (root / ".lock").open("a+b") as fh:
        if not fh.tell():
            fh.write(b"0")
            fh.flush()
        fh.seek(0)
        try:
            if os.name == "nt":
                import msvcrt

                msvcrt.locking(fh.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(fh, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise SystemExit(
                startup(
                    "此账本已有实例运行，请使用已打开的窗口。",
                    "This book is already open. Use the existing window.",
                )
            ) from None
        yield


def make_server(root, port, *, offline=False, dev=False):
    app = create_app(root, offline=offline, port=port, dev=dev)
    return uvicorn.Server(
        uvicorn.Config(
            app,
            host="127.0.0.1",
            port=port,
            log_level="warning",
            # A Windows GUI executable has no terminal for Uvicorn's colour detection.
            use_colors=False if sys.stdout is None else None,
            access_log=False,
            proxy_headers=False,
            ws="none",
            loop="asyncio",
            http="h11",
        )
    )


def main():
    parser = argparse.ArgumentParser(prog="Worthline")
    parser.add_argument("--version", action="version", version=VERSION)
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--data", type=Path, default=app_root())
    parser.add_argument("--offline", action="store_true")
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--dev", action="store_true")
    args = parser.parse_args()
    with exclusive(args.data):
        url = f"http://127.0.0.1:{args.port}"
        server = make_server(args.data, args.port, offline=args.offline, dev=args.dev)
        hint = startup(
            "请保持此窗口运行，按 Ctrl+C 安全退出。", "Keep this window open. Press Ctrl+C to quit."
        )
        print(f"\n  Worthline v{VERSION}   {url}\n  {hint}\n", flush=True)
        if not args.no_browser:

            def open_ui():
                for _ in range(100):
                    if server.started:
                        webbrowser.open(url)
                        return
                    time.sleep(0.1)

            threading.Thread(target=open_ui, daemon=True).start()
        server.run()


if __name__ == "__main__":
    main()
