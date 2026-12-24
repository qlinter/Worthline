"""Windows launcher checks. Never use the user's data directory or open a browser."""

import sys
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
    ui = Mock(ready=False)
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
