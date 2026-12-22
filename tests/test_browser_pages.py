"""Desktop connection lifetimes with fake clocks and a disposable loopback server."""

import asyncio
import socket
import threading
import time
from unittest.mock import AsyncMock, Mock

from worthline import browser_pages
from worthline.__main__ import make_server
from worthline.browser_pages import BrowserPages


def window(closed):
    async def receive():
        await closed.wait()
        return {"type": "http.disconnect"}

    return Mock(receive=receive)


def test_last_window_closes_only_after_grace_and_refresh_cancels_it(monkeypatch):
    clock = Mock()
    clock.monotonic.return_value = 100
    monkeypatch.setattr(browser_pages, "time", clock)
    pages = BrowserPages()
    assert not pages.expired()
    pages.opening()
    assert not pages.expired()

    async def scenario():
        first, second = asyncio.Event(), asyncio.Event()
        one = asyncio.create_task(pages.watch(window(first)))
        two = asyncio.create_task(pages.watch(window(second)))
        await asyncio.sleep(0)
        first.set()
        await one
        clock.monotonic.return_value = 500
        assert not pages.expired()
        second.set()
        await two
        clock.monotonic.return_value += 2
        assert not pages.expired()
        # Another page connects while the old document is reloading.
        resume = asyncio.Event()
        waiting = asyncio.create_task(pages.watch(window(resume)))
        await asyncio.sleep(0)
        clock.monotonic.return_value += 200
        assert not pages.expired()
        waiting.cancel()
        try:
            await waiting
        except asyncio.CancelledError:
            pass
        clock.monotonic.return_value += BrowserPages.GRACE
        assert pages.expired()
        assert (await pages.watch(Mock()))["stopping"]

    asyncio.run(scenario())


def test_failed_startup_and_reopening_grace(monkeypatch):
    clock = Mock()
    clock.monotonic.return_value = 100
    monkeypatch.setattr(browser_pages, "time", clock)
    pages = BrowserPages()
    pages.opening(automatic=False)
    clock.monotonic.return_value += 250
    assert not pages.expired()
    pages.prompt_closed()
    clock.monotonic.return_value += BrowserPages.GRACE
    assert pages.expired()
    pages = BrowserPages()
    asyncio.run(pages.watch(Mock(receive=AsyncMock(return_value={"type": "http.disconnect"}))))
    pages.opening()
    clock.monotonic.return_value += 10
    assert not pages.expired()
    clock.monotonic.return_value += BrowserPages.STARTUP
    assert pages.expired()


def test_browser_disconnect_reaches_launcher_through_local_middleware(tmp_path):
    def wait_until(check):
        until = time.monotonic() + 4
        while not check() and time.monotonic() < until:
            time.sleep(0.02)
        assert check()

    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        address = sock.getsockname()
        server = make_server(tmp_path, address[1], offline=True)
        pages = server.config.app.state.pages = BrowserPages()
        pages.GRACE = 0.05
        worker = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        worker.start()
        try:
            wait_until(lambda: server.started)
            with socket.create_connection(address, timeout=3) as browser:
                browser.sendall(
                    (
                        f"GET /api/window HTTP/1.1\r\nHost: 127.0.0.1:{address[1]}\r\n"
                        "X-Worthline: local\r\n\r\n"
                    ).encode()
                )
                wait_until(lambda: pages._count == 1)
                # Keep the socket open across a server-side timeout. There is
                # no unload message when the browser process itself disappears.
                time.sleep(0.65)
                assert not pages.expired()
            wait_until(pages.expired)
        finally:
            pages.stop()
            server.should_exit = True
            worker.join(5)
        assert not worker.is_alive()
