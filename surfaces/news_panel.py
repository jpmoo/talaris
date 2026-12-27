# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
News (DESIGN, *News*): the world's stories on a map, a panel as the others are (overlay.py).

The feeds are read (news.py) as it is opened, if what is kept is older than ten minutes, and every ten minutes while it
is out; closed, nothing is asked of anyone. The page (`ui/news.html`) draws the map from the outlines Talaris carries.
"""

from __future__ import annotations

import json
import threading
import time

from PySide6.QtCore import QTimer, Signal, Slot
from PySide6.QtWebEngineCore import QWebEngineProfile

import news
from core import Bridge
from newsplaces import PLACES
from overlay import Overlay
from views import log

FRESH_S = 10 * 60


class NewsBridge(Bridge):
    #: The stories, as they are read: {stories, at, missing}, or {error} with none to show.
    stories = Signal(str)

    @Slot(bool)
    def read(self, afresh: bool) -> None:
        """What is kept, at once; and the feeds, if it is old or `afresh` says to."""
        self.owner.read(afresh)

    @Slot(result=str)
    def places(self) -> str:
        """The names to write on the map: countries, then cities."""
        return json.dumps([[p["name"], p["lat"], p["lon"], int(p["city"])] for p in PLACES.values()])


class News(Overlay):
    NAME = "news"
    LAZY = True
    # Its page let go of a minute after it is put away; the stories are kept here.
    UNLOAD_AFTER_MS = 60_000
    TITLE = "News"
    IDLE_MS = 10 * 60 * 1000
    _got = Signal(str)

    def __init__(self, profile: QWebEngineProfile, desktop) -> None:
        super().__init__(profile, desktop, "talaris-ui://ui/news.html", NewsBridge(None, None))
        self.bridge.owner = self
        self.bridge.setParent(self)
        self.kept: dict = {}
        self._reading = False
        self._got.connect(self._keep)
        self._again = QTimer(self)
        self._again.setInterval(FRESH_S * 1000)
        self._again.timeout.connect(lambda: self.read(False))

    def read(self, afresh: bool) -> None:
        if self.kept:
            self.bridge.stories.emit(json.dumps(self.kept))
        if self._reading or (not afresh and self.kept and time.time() - self.kept["at"] < FRESH_S - 30):
            return
        self._reading = True

        def run() -> None:
            try:
                got = news.gather()
            except Exception as e:  # noqa: BLE001 — said on the page, and the next reading is another chance
                got = {"error": str(e)}
            self._got.emit(json.dumps(got))
        threading.Thread(target=run, daemon=True).start()

    def _keep(self, text: str) -> None:
        self._reading = False
        got = json.loads(text)
        if got.get("stories"):
            self.kept = got
            if got["missing"]:
                log(f"news: no answer from {', '.join(got['missing'])}")
            self.bridge.stories.emit(text)
        else:
            self.bridge.stories.emit(json.dumps({"error": "The news could not be read just now"}))

    def opened(self) -> None:
        self._again.start()
        self.desktop.bar.changed()

    def closed(self) -> None:
        self._again.stop()
        self.desktop.bar.changed()
