"""Desktop-only lifetime. Browser connections are independent from the vault session."""

import asyncio
import threading
import time


class BrowserPages:
    """The HTTP loop observes disconnects, the Tk loop decides when to exit."""

    GRACE = 3.0
    STARTUP = 60.0

    def __init__(self):
        self._lock = threading.Lock()
        self._count = 0
        self._deadline = None
        self._stopping = threading.Event()

    def opening(self, *, automatic=True):
        # A successful browser launch that never loads the page must not leave a
        # hidden process forever. A visible fallback window can be closed by hand.
        with self._lock:
            if not self._count:
                self._deadline = time.monotonic() + self.STARTUP if automatic else None

    def prompt_closed(self):
        with self._lock:
            if not self._count:
                self._deadline = time.monotonic() + self.GRACE

    async def watch(self, request):
        # No bearer token, data or activity heartbeat. Disconnect also works if
        # the browser is closed without running a pagehide handler.
        with self._lock:
            self._count += 1
            self._deadline = None
        try:
            # Read actual ASGI events. A non-blocking is_disconnected() probe
            # can be cancelled before the HTTP middleware forwards the event.
            while not self._stopping.is_set():
                try:
                    async with asyncio.timeout(0.5):
                        if (await request.receive())["type"] == "http.disconnect":
                            break
                except TimeoutError:
                    continue
            return {"stopping": self._stopping.is_set()}
        finally:
            with self._lock:
                self._count -= 1
                if not self._count:
                    self._deadline = time.monotonic() + self.GRACE

    def expired(self):
        with self._lock:
            if self._deadline is None or time.monotonic() < self._deadline:
                return False
            self.stop()
            return True

    def stop(self):
        self._stopping.set()
