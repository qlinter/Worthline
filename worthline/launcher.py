"""Double-click entry point for the Windows single-file application."""

import errno
import hashlib
import os
import socket
import sys
import tempfile
import threading
import time
import tkinter as tk
import webbrowser
from contextlib import contextmanager
from functools import cache
from pathlib import Path
from tkinter import messagebox

from worthline import desktop
from worthline.__main__ import DEFAULT_PORT, exclusive, make_server, startup
from worthline.api import app_root
from worthline.browser_pages import BrowserPages

TITLE = startup("Worthline · 启动器", "Worthline · Launcher")


@cache
def build_id():
    """The project names its binaries by input digest. Standalone editions may be renamed."""
    if not getattr(sys, "frozen", False):
        return "source"
    exe = Path(sys.executable)
    if len(exe.stem) == 64 and all(c in "0123456789abcdef" for c in exe.stem):
        return exe.stem
    with exe.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def _event_exists(name, *, signal=False):
    """Do not hold a handle while waiting. That would keep the old instance's event alive."""
    import _winapi

    try:
        modify_state = 0x0002  # EVENT_MODIFY_STATE
        event = _winapi.OpenEventW(modify_state if signal else _winapi.SYNCHRONIZE, False, name)
    except FileNotFoundError:
        return False
    if event is None:
        return False
    try:
        if signal:
            _winapi.SetEvent(event)
        return True
    finally:
        _winapi.CloseHandle(event)


def wait_for_previous(name, marker):
    """Keep the user's unsaved work open and start this build only after the other one exits."""
    window = tk.Tk()
    window.withdraw()
    window.title(TITLE)
    window.resizable(False, False)
    if getattr(sys, "frozen", False):
        window.iconbitmap(sys.executable)
    body = tk.Frame(window, bg="white", padx=26, pady=23)
    body.pack()
    font = "Microsoft YaHei UI"
    tk.Label(
        body,
        text=startup("新版本已就绪", "Update ready"),
        font=(font, 15, "bold"),
        bg="white",
        fg="#11213d",
    ).pack(anchor="w")
    tk.Label(
        body,
        text=startup(
            "另一个版本的 Worthline 仍在运行。\n请先保存修改，再关闭原窗口或所有 Worthline 标签页。\n退出后将自动打开新版。",
            "Another version of Worthline is running.\nSave your work and close the previous window or all Worthline tabs.\nThe updated app will open automatically.",
        ),
        font=(font, 10),
        bg="white",
        fg="#405372",
        justify="left",
    ).pack(anchor="w", pady=(12, 18))
    row = tk.Frame(body, bg="white")
    row.pack(fill="x")
    style = dict(font=(font, 10), relief="flat", cursor="hand2", padx=15, pady=7)
    ready = False

    def check():
        nonlocal ready
        if not _event_exists(name) or _event_exists(marker):
            ready = True
            window.destroy()
        else:
            window.after(350, check)

    tk.Button(
        row,
        text=startup("返回原窗口保存", "Go back to save"),
        command=lambda: _event_exists(name, signal=True),
        bg="#255ddd",
        fg="white",
        **style,
    ).pack(side="left")
    tk.Button(
        row,
        text=startup("稍后再打开", "Open later"),
        command=window.destroy,
        bg="#edf3ff",
        fg="#24365a",
        **style,
    ).pack(side="right")
    window.eval("tk::PlaceWindow . center")
    window.deiconify()
    window.lift()
    window.after(150, check)
    window.mainloop()
    return ready


@contextmanager
def launcher_instance(root):
    """Retain the original per-directory event for older builds. Reopen only a matching build."""
    import _winapi

    key = hashlib.sha256(os.fsencode(os.path.normcase(root.resolve()))).hexdigest()
    name = "Local\\Worthline.Open." + key
    marker = name + "." + build_id()
    while True:
        event = _winapi.CreateEventW(0, False, False, name)
        try:
            if _winapi.GetLastError() != _winapi.ERROR_ALREADY_EXISTS:
                owner = _winapi.CreateEventW(0, False, False, marker)
                try:

                    def reopen(handle=event):
                        return _winapi.WaitForSingleObject(handle, 0) == _winapi.WAIT_OBJECT_0

                    yield reopen
                finally:
                    _winapi.CloseHandle(owner)
                return
            if _event_exists(marker):
                _winapi.SetEvent(event)
                yield None
                return
        finally:
            _winapi.CloseHandle(event)
        if not wait_for_previous(name, marker):
            yield None
            return


@contextmanager
def local_socket(port=DEFAULT_PORT):
    """Keep the selected port reserved until Uvicorn takes over the same socket."""
    with socket.socket() as sock:
        if os.name == "nt":
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        try:
            sock.bind(("127.0.0.1", port))
        except OSError as exc:
            if exc.errno not in (errno.EADDRINUSE, errno.EACCES):
                raise
            sock.bind(("127.0.0.1", 0))
        yield sock


class Launcher:
    def __init__(self, server, sock, reopen, *, profile=None):
        self.server = server
        # Only the desktop launcher offers a browser-side exit. The CLI keeps its own lifetime.
        server.config.app.state.exit_launcher = self.request_exit
        server.config.app.state.build = build_id()[:8]
        self.pages = BrowserPages()
        server.config.app.state.pages = self.pages
        self.reopen = reopen
        self.port = sock.getsockname()[1]
        self.url = f"http://127.0.0.1:{self.port}"
        self.profile = profile
        self.desktop = None
        self.worker = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, name="Worthline")
        self.ready = False
        self.window = w = tk.Tk()
        w.withdraw()
        w.title(TITLE)
        w.resizable(False, False)
        w.configure(bg="#ffffff")
        if getattr(sys, "frozen", False):
            w.iconbitmap(sys.executable)
        else:
            icon = Path(__file__).resolve().parents[1] / "build" / "worthline.ico"
            if icon.is_file():
                w.iconbitmap(str(icon))
        w.protocol("WM_DELETE_WINDOW", self.hide_prompt)

        body = tk.Frame(w, bg="#ffffff", padx=24, pady=20)
        body.pack()
        font = "Microsoft YaHei UI"
        tk.Label(body, text="Worthline", font=("Segoe UI", 19, "bold"), bg="white", fg="#255ddd").pack(
            anchor="w"
        )
        self.status = tk.Label(
            body,
            text=startup("正在启动本机服务…", "Starting local service…"),
            font=(font, 11, "bold"),
            bg="white",
            fg="#11213d",
        )
        self.status.pack(anchor="w", pady=(12, 4))
        address = tk.Entry(
            body, font=("Consolas", 11), fg="#255ddd", readonlybackground="#eff4ff", relief="flat"
        )
        address.insert(0, self.url)
        address.configure(state="readonly")
        address.pack(fill="x", ipady=6)
        tk.Label(
            body,
            text=startup(
                "可复制上方地址打开账本。\n关闭最后一个账本页面后将自动退出。",
                "Copy the address above to open your book.\nClosing the last book tab will quit Worthline.",
            ),
            justify="left",
            font=(font, 10),
            fg="#51627e",
            bg="white",
        ).pack(anchor="w", pady=12)
        buttons = tk.Frame(body, bg="white")
        buttons.pack(fill="x")
        style = dict(font=(font, 10), relief="flat", cursor="hand2", padx=16, pady=6)
        self.open_button = tk.Button(
            buttons,
            text=startup("打开账本", "Open book"),
            command=self.open_page,
            state="disabled",
            bg="#255ddd",
            fg="white",
            activebackground="#1647b8",
            activeforeground="white",
            **style,
        )
        self.open_button.pack(side="left", fill="x", expand=True)
        self.exit_button = tk.Button(
            buttons,
            text=startup("退出程序", "Quit"),
            command=self.stop,
            bg="#eef3fa",
            fg="#293d61",
            **style,
        )
        self.exit_button.pack(side="right", padx=(10, 0))

    def hide_prompt(self):
        self.window.withdraw()
        self.pages.prompt_closed()

    def start_view(self):
        self.ready = True
        self.open_button.configure(state="normal")
        if self.profile is not None:
            try:
                self.desktop = desktop.Window(self.port, self.profile)
                return
            except OSError:
                pass
        self.open_page()

    def poll_window(self, requested):
        status = self.desktop.status()
        if status == "running":
            if requested:
                self.desktop.activate()
        elif status == "fallback":
            self.desktop.close()
            self.desktop = None
            self.open_page()
        else:
            self.request_exit()
            if status == "failed":
                messagebox.showerror(
                    TITLE,
                    startup(
                        "桌面窗口已意外关闭，请重新启动 Worthline。",
                        "The desktop window closed unexpectedly. Restart Worthline.",
                    ),
                    parent=self.window,
                )

    def open_page(self):
        self.pages.opening()
        try:
            opened = webbrowser.open(self.url)
        except (OSError, webbrowser.Error):
            opened = False
        if opened:
            self.status.configure(text=startup("本机服务运行中", "Local service running"))
            self.window.withdraw()
        else:
            self.status.configure(
                text=startup("请复制下方地址，在浏览器中打开", "Copy the address below into your browser")
            )
            self.pages.opening(automatic=False)
            self.window.eval("tk::PlaceWindow . center")
            self.window.deiconify()
            self.window.lift()

    def request_exit(self):
        # Uvicorn waits for the current response. Do not call Tk from the API worker.
        self.pages.stop()
        self.server.should_exit = True

    def stop(self):
        self.request_exit()
        self.status.configure(text=startup("正在安全退出…", "Closing safely…"))
        self.open_button.configure(state="disabled")
        self.exit_button.configure(state="disabled")

    def poll(self):
        if not self.worker.is_alive():
            if not self.server.should_exit:
                messagebox.showerror(
                    TITLE,
                    startup(
                        "本机服务已停止，请重新启动 Worthline。",
                        "Local service stopped. Restart Worthline.",
                    ),
                    parent=self.window,
                )
            self.window.destroy()
            return
        if self.server.started and not self.server.should_exit:
            requested = self.reopen()
            if not self.ready:
                self.start_view()
            elif self.desktop is not None:
                self.poll_window(requested)
            elif requested:
                self.open_page()
            elif self.pages.expired():
                self.request_exit()
        self.window.after(200, self.poll)

    def run(self):
        self.worker.start()
        try:
            self.window.after(100, self.poll)
            self.window.mainloop()
        finally:
            self.request_exit()
            try:
                if self.desktop is not None:
                    self.desktop.close()
            finally:
                self.worker.join()


def check_build(*, window=False):
    """Isolated release probe. Never fall back to a browser or touch the regular profile."""
    bundle = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parents[1]))
    if not (bundle / "dist/index.html").is_file():
        raise RuntimeError(startup("应用构建不完整", "The application build is incomplete."))
    desktop.check_build()
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder, local_socket(0) as sock:
        port = sock.getsockname()[1]
        server = make_server(Path(folder) / "data", port, offline=True)
        if not window:
            return
        server.config.app.state.exit_launcher = lambda: setattr(server, "should_exit", True)
        worker = threading.Thread(target=server.run, kwargs={"sockets": [sock]})
        worker.start()
        try:
            deadline = time.monotonic() + 10
            while not server.started:
                if not worker.is_alive() or time.monotonic() >= deadline:
                    raise SystemExit(3)
                time.sleep(0.05)
            host = desktop.Window(port, Path(folder) / "WebView2")
            try:
                while not host.ready.wait(0.1):
                    if host.status() != "running":
                        raise SystemExit(4)
            finally:
                host.close()
            if host.process.returncode:
                raise SystemExit(5)
        finally:
            server.should_exit = True
            worker.join()


def main():
    if "--check-build" in sys.argv or "--check-window" in sys.argv:
        check_build(window="--check-window" in sys.argv)
        return
    root = app_root()
    try:
        with launcher_instance(root) as reopen:
            if reopen is None:
                return
            with exclusive(root), local_socket() as sock:
                server = make_server(root, sock.getsockname()[1], offline="--offline" in sys.argv)
                profile = None if "--browser" in sys.argv else root.with_name("Worthline.WebView2")
                Launcher(server, sock, reopen, profile=profile).run()
    except SystemExit as exc:
        messagebox.showinfo(TITLE, str(exc))
    except OSError:
        messagebox.showerror(
            TITLE,
            startup(
                "无法启动，请检查账本目录的读写权限及本机端口是否可用。",
                "Cannot start. Check access to the data folder and availability of the local port.",
            ),
        )


if __name__ == "__main__":
    main()
