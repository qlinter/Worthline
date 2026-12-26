"""Windows launcher checks. Never use the user's data directory or open a browser."""

import sys
from io import BytesIO
from unittest.mock import Mock

import pytest

if sys.platform != "win32":
    pytest.skip("Windows desktop launcher", allow_module_level=True)

from worthline import launcher


def test_double_click_signals_only_the_same_directory(tmp_path):
    root = tmp_path / "模拟 账本"
    with launcher.launcher_instance(root) as first:
        assert not first()
        with launcher.launcher_instance(tmp_path / "other") as other:
            assert not other()
            with launcher.launcher_instance(root) as second:
                assert second is None
            assert first() and not first() and not other()
    with launcher.launcher_instance(root) as restarted:
        assert not restarted()


def test_different_build_waits_without_reopening_or_discarding_work(tmp_path, monkeypatch):
    cancel = Mock(return_value=False)
    monkeypatch.setattr(launcher, "wait_for_previous", cancel)
    with launcher.launcher_instance(tmp_path) as previous:
        monkeypatch.setattr(launcher, "build_id", lambda: "updated")
        with launcher.launcher_instance(tmp_path) as pending:
            assert pending is None
        cancel.assert_called_once()
        name, marker = cancel.call_args.args
        assert not previous()
        assert launcher._event_exists(name) and not launcher._event_exists(marker)
        assert launcher._event_exists(name, signal=True)
        assert previous()
    assert not launcher._event_exists(name)
    assert not launcher._event_exists(name, signal=True)


def test_legacy_window_can_close_before_new_build_opens(tmp_path, monkeypatch):
    import _winapi
    import hashlib
    import os

    key = hashlib.sha256(os.fsencode(os.path.normcase(tmp_path.resolve()))).hexdigest()
    root_event = "Local\\Worthline.Open." + key
    legacy = _winapi.CreateEventW(0, False, False, root_event)

    def finish(name, marker):
        nonlocal legacy
        assert name == root_event
        assert _winapi.WaitForSingleObject(legacy, 0) == _winapi.WAIT_TIMEOUT
        _winapi.CloseHandle(legacy)
        legacy = None
        assert not launcher._event_exists(name)
        return True

    monkeypatch.setattr(launcher, "wait_for_previous", finish)
    try:
        with launcher.launcher_instance(tmp_path) as updated:
            assert updated and not updated()
            with launcher.launcher_instance(tmp_path) as duplicate:
                assert duplicate is None
            assert updated()
    finally:
        if legacy is not None:
            _winapi.CloseHandle(legacy)


def test_busy_port_stays_local_and_is_released():
    with launcher.local_socket(0) as busy:
        busy.listen()
        port = busy.getsockname()[1]
        with launcher.local_socket(port) as fallback:
            host, actual = fallback.getsockname()
            assert host == "127.0.0.1" and actual != port and actual != 0
    with launcher.local_socket(port) as preferred:
        assert preferred.getsockname() == ("127.0.0.1", port)


def test_no_browser_until_ready_and_reopen_on_demand():
    ui = Mock(ready=False, desktop=None, profile=None)
    ui.start_view.side_effect = lambda: launcher.Launcher.start_view(ui)
    ui.pages.expired.return_value = False
    ui.worker.is_alive.return_value = True
    ui.server.should_exit = ui.server.started = False
    ui.reopen.return_value = False
    launcher.Launcher.poll(ui)
    ui.open_page.assert_not_called()
    ui.server.started = True
    launcher.Launcher.poll(ui)
    launcher.Launcher.poll(ui)
    ui.open_page.assert_called_once()
    ui.reopen.return_value = True
    launcher.Launcher.poll(ui)
    assert ui.open_page.call_count == 2
    launcher.Launcher.request_exit(ui)
    assert ui.server.should_exit
    launcher.Launcher.poll(ui)
    assert ui.open_page.call_count == 2
    ui.worker.is_alive.return_value = False
    launcher.Launcher.poll(ui)
    ui.window.destroy.assert_called_once()


def test_desktop_owns_lifetime_and_reopen_activates_the_same_window(tmp_path, monkeypatch):
    window = Mock()
    start = Mock(return_value=window)
    monkeypatch.setattr(launcher.desktop, "Window", start)
    ui = Mock(ready=False, port=32100, profile=tmp_path, desktop=None)
    ui.start_view.side_effect = lambda: launcher.Launcher.start_view(ui)
    ui.poll_window.side_effect = lambda requested: launcher.Launcher.poll_window(ui, requested)
    ui.server.should_exit = False
    ui.server.started = ui.worker.is_alive.return_value = True
    ui.reopen.side_effect = [False, False, True, False]
    window.status.side_effect = ["running", "running", "closed"]
    for _ in range(4):
        launcher.Launcher.poll(ui)
    start.assert_called_once_with(32100, tmp_path)
    window.activate.assert_called_once()
    ui.open_page.assert_not_called()
    ui.pages.expired.assert_not_called()
    ui.request_exit.assert_called_once()


def test_browser_fallback_only_before_a_working_window(tmp_path, monkeypatch):
    ui = Mock(port=32100, profile=tmp_path, desktop=None)
    monkeypatch.setattr(launcher.desktop, "Window", Mock(side_effect=OSError()))
    launcher.Launcher.start_view(ui)
    ui.open_page.assert_called_once()
    ui.open_page.reset_mock()
    ui.desktop = window = Mock()
    window.status.return_value = "fallback"
    launcher.Launcher.poll_window(ui, False)
    window.close.assert_called_once()
    assert ui.desktop is None
    ui.open_page.assert_called_once()
    ui.open_page.reset_mock()
    ui.desktop = window = Mock()
    window.status.return_value = "failed"
    monkeypatch.setattr(launcher.messagebox, "showerror", Mock())
    launcher.Launcher.poll_window(ui, False)
    ui.open_page.assert_not_called()
    ui.request_exit.assert_called_once()
    launcher.messagebox.showerror.assert_called_once()


@pytest.mark.parametrize(
    "signal,code,expected",
    [
        (b"", None, "fallback"),
        (b"", 2, "fallback"),
        (b"", 0, "closed"),
        (b"\x01", 2, "failed"),
        (b"\x01", None, "running"),
        (b"\x01", 0, "closed"),
    ],
)
def test_window_readiness_timeout_and_exit(tmp_path, monkeypatch, signal, code, expected):
    desktop = launcher.desktop
    child = Mock(stdout=BytesIO(signal), stdin=BytesIO())
    child.poll.return_value = code
    spawn = Mock(return_value=child)
    monkeypatch.setattr(desktop.subprocess, "Popen", spawn)
    for name in (
        "WEBVIEW2_USER_DATA_FOLDER",
        "WORTHLINE_TWELVE_KEY",
        "OPENAI_API_KEY",
        "DEEPSEEK_API_KEY",
    ):
        monkeypatch.setenv(name, "synthetic-only")
    host = desktop.Window(32123, tmp_path)
    host.reader.join(1)
    assert spawn.call_args.args[0][1:] == ["32123", str(tmp_path)]
    assert "synthetic-only" not in spawn.call_args.kwargs["env"].values()
    host.deadline = 0
    assert host.status() == expected
    if expected == "running":
        host.activate()
        assert child.stdin.getvalue() == b"show\n"
    host.close()
    assert child.stdin.closed and child.stdout.closed
    child.kill.assert_not_called()


@pytest.mark.parametrize("browser", [True, False])
def test_launcher_preference_uses_sibling_profile_or_forces_browser(tmp_path, monkeypatch, browser):
    root = tmp_path / "Worthline"
    start = Mock()
    monkeypatch.setattr(launcher, "app_root", lambda: root)
    monkeypatch.setattr(launcher, "Launcher", start)
    monkeypatch.setattr(launcher, "make_server", Mock())
    monkeypatch.setattr(sys, "argv", ["launcher", "--offline"] + (["--browser"] if browser else []))
    launcher.main()
    assert start.call_args.kwargs["profile"] == (None if browser else tmp_path / "Worthline.WebView2")
    assert launcher.make_server.call_args.kwargs["offline"]
    start.return_value.run.assert_called_once()


def test_browser_failure_keeps_the_address_visible(monkeypatch):
    ui = Mock(url="http://127.0.0.1:12345")
    browser = Mock(side_effect=[OSError("unavailable"), False, True])
    monkeypatch.setattr(launcher.webbrowser, "open", browser)
    launcher.Launcher.open_page(ui)
    launcher.Launcher.open_page(ui)
    assert ui.window.deiconify.call_count == 2
    ui.window.iconify.assert_not_called()
    launcher.Launcher.open_page(ui)
    browser.assert_called_with(ui.url)
    ui.window.iconify.assert_not_called()
    ui.window.withdraw.assert_called_once()


def test_startup_and_close_never_minimize_to_taskbar(tmp_path, monkeypatch):
    import tkinter as tk

    browser = Mock(return_value=True)
    monkeypatch.setattr(launcher.webbrowser, "open", browser)
    with launcher.local_socket(0) as sock:
        server = Mock(should_exit=False)
        try:
            gui = launcher.Launcher(server, sock, lambda: False)
        except tk.TclError as exc:
            pytest.skip(str(exc))
        try:
            gui.window.update()
            assert gui.window.state() == "withdrawn"
            gui.open_page()
            gui.window.update()
            assert gui.window.state() == "withdrawn"
            gui.window.eval(gui.window.protocol("WM_DELETE_WINDOW"))
            assert not server.should_exit
            server.config.app.state.exit_launcher()
            assert server.should_exit
        finally:
            gui.window.destroy()


def test_existing_cli_lock_does_not_create_a_second_server(tmp_path, monkeypatch):
    message = Mock()
    build = Mock()
    monkeypatch.setattr(launcher, "app_root", lambda: tmp_path)
    monkeypatch.setattr(launcher, "make_server", build)
    monkeypatch.setattr(launcher.messagebox, "showinfo", message)
    with launcher.exclusive(tmp_path):
        launcher.main()
    message.assert_called_once()
    build.assert_not_called()
    assert not (tmp_path / "worthline.wlv").exists()
