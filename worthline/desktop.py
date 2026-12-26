"""Private control pipe for the optional Windows window. The ledger stays in the parent."""

import os
import subprocess
import sys
import threading
import time
from pathlib import Path

STARTUP_SECONDS = 30


def executable():
    bundle = getattr(sys, "_MEIPASS", None)
    base = Path(bundle) if bundle else Path(__file__).resolve().parents[1] / "build"
    return base / "desktop" / "Worthline.Desktop.exe"


def check_build():
    subprocess.run([executable(), "--check-build"], check=True, timeout=20)


class Window:
    """A ready byte means React reached the local service, not just that a process exists."""

    def __init__(self, port, profile):
        exe = executable()
        env = {
            key: value
            for key, value in os.environ.items()
            if not key.upper().startswith(("WEBVIEW2_", "WORTHLINE_", "OPENAI_", "DEEPSEEK_"))
        }
        self.process = subprocess.Popen(
            [exe, str(port), str(profile)],
            cwd=exe.parent,
            env=env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        self.deadline = time.monotonic() + STARTUP_SECONDS
        self.ready = threading.Event()
        self.reader = threading.Thread(target=self._watch, daemon=True, name="Worthline window")
        self.reader.start()

    def _watch(self):
        with self.process.stdout as pipe:
            if pipe.read(1) == b"\x01":
                self.ready.set()

    def status(self):
        code = self.process.poll()
        if code is None:
            if not self.ready.is_set() and time.monotonic() >= self.deadline:
                return "fallback"
            return "running"
        if code == 0:
            return "closed"
        self.reader.join(timeout=0.5)
        # Never reopen a signed-in or crashed session in a different viewer.
        return "failed" if self.ready.is_set() else "fallback"

    def activate(self):
        try:
            self.process.stdin.write(b"show\n")
            self.process.stdin.flush()
        except OSError:
            pass  # A close raced this signal. The next poll observes the exit.

    def close(self):
        try:
            self.process.stdin.close()
        except OSError:
            pass
        try:
            self.process.wait(timeout=4)
        except subprocess.TimeoutExpired:
            # Only this launcher's own unresponsive child, after the service has stopped.
            self.process.kill()
            self.process.wait(timeout=5)
        self.reader.join(timeout=1)
