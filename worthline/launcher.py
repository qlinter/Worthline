"""Double-click entry point for the Windows single-file application."""

import errno
import hashlib
import os
import socket
import sys
import threading
import tkinter as tk
import webbrowser
from contextlib import contextmanager
from pathlib import Path
from tkinter import filedialog, messagebox

from worthline.__main__ import DEFAULT_PORT, exclusive, make_server
from worthline.api import app_root
from worthline.browser_pages import BrowserPages

TITLE = "Worthline · 启动器"


@contextmanager
def launcher_instance(root):
    """Signal the running window in this Windows session without probing any HTTP port."""
    import _winapi

    key = hashlib.sha256(os.fsencode(os.path.normcase(root.resolve()))).hexdigest()
    event = _winapi.CreateEventW(0, False, False, "Local\\Worthline.Open." + key)
    try:
        if _winapi.GetLastError() == _winapi.ERROR_ALREADY_EXISTS:
            _winapi.SetEvent(event)
            yield None
        else:
            yield lambda: _winapi.WaitForSingleObject(event, 0) == _winapi.WAIT_OBJECT_0
    finally:
        _winapi.CloseHandle(event)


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
    def __init__(self, server, sock, reopen):
        self.server = server
        # Only the desktop launcher offers a browser-side exit. The CLI keeps its own lifetime.
        server.config.app.state.exit_launcher = self.request_exit
        server.config.app.state.pick_folder = self.pick_folder
        self.pages = BrowserPages()
        server.config.app.state.pages = self.pages
        self.choosing = threading.Lock()
        self.reopen = reopen
        self.url = f"http://127.0.0.1:{sock.getsockname()[1]}"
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
            body, text="正在启动本机服务…", font=(font, 11, "bold"), bg="white", fg="#11213d"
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
            text="可复制上方地址打开账本。\n关闭最后一个账本页面后将自动退出。",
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
            text="打开账本",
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
            buttons, text="退出程序", command=self.stop, bg="#eef3fa", fg="#293d61", **style
        )
        self.exit_button.pack(side="right", padx=(10, 0))

    def hide_prompt(self):
        self.window.withdraw()
        self.pages.prompt_closed()

    def open_page(self):
        self.pages.opening()
        try:
            opened = webbrowser.open(self.url)
        except (OSError, webbrowser.Error):
            opened = False
        if opened:
            self.status.configure(text="本机服务运行中")
            self.window.withdraw()
        else:
            self.status.configure(text="请复制下方地址，在浏览器中打开")
            self.pages.opening(automatic=False)
            self.window.eval("tk::PlaceWindow . center")
            self.window.deiconify()
            self.window.lift()

    def pick_folder(self, start):
        """Let the Tk main loop handle the native picker, not the HTTP worker."""
        from worthline.common import Issue

        if not self.choosing.acquire(blocking=False):
            raise Issue("已有文件夹选择窗口打开")
        done = threading.Event()
        result = None

        def choose():
            nonlocal result
            try:
                result = filedialog.askdirectory(
                    parent=self.window,
                    title="Worthline · 选择文件夹",
                    initialdir=str(start) if start.is_dir() else "",
                    mustexist=True,
                )
            except (OSError, tk.TclError):
                pass
            finally:
                done.set()

        try:
            self.window.after(0, choose)
            while not done.wait(0.2):
                if self.server.should_exit:
                    return ""
            if result is None:
                raise Issue("无法打开文件夹选择窗口，请手动输入路径")
            return str(Path(result)) if result else ""
        finally:
            self.choosing.release()

    def request_exit(self):
        # Uvicorn waits for the current response. Do not call Tk from the API worker.
        self.pages.stop()
        self.server.should_exit = True

    def stop(self):
        self.request_exit()
        self.status.configure(text="正在安全退出…")
        self.open_button.configure(state="disabled")
        self.exit_button.configure(state="disabled")

    def poll(self):
        if not self.worker.is_alive():
            if not self.server.should_exit:
                messagebox.showerror(TITLE, "本机服务已停止，请重新启动 Worthline。", parent=self.window)
            self.window.destroy()
            return
        if self.server.started and not self.server.should_exit:
            requested = self.reopen()
            if not self.ready or requested:
                self.ready = True
                self.open_button.configure(state="normal")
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
            self.worker.join()


def main():
    root = app_root()
    try:
        with launcher_instance(root) as reopen:
            if reopen is None:
                return
            with exclusive(root), local_socket() as sock:
                server = make_server(root, sock.getsockname()[1], offline="--offline" in sys.argv)
                Launcher(server, sock, reopen).run()
    except SystemExit as exc:
        messagebox.showinfo(TITLE, str(exc))
    except OSError:
        messagebox.showerror(TITLE, "无法启动，请检查账本目录的读写权限及本机端口是否可用。")


if __name__ == "__main__":
    main()
