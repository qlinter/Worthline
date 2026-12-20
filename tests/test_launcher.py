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
    launcher.Launcher.stop(ui)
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
    ui.window.iconify.assert_called_once()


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
