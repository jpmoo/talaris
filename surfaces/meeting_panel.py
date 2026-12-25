# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
The meeting page (DESIGN, *The meeting page*): a window beside the meeting while it is listened to — your notes on the
left, each line with the time it was begun; down the side, who is there and whose voice is whose, and the agenda.

Always a window, never a panel: a panel dims what is behind it, and what is behind it is the meeting. Opened by you
(the bar's red dot, the notification as listening begins, the launcher), never by itself. The page does its work against
the core (live.ts), which keeps what was heard and never tells its words.
"""

from __future__ import annotations

import json
import re

from PySide6.QtCore import QEvent, QTimer, Slot
from PySide6.QtWebEngineCore import QWebEngineProfile

from core import Bridge
from evenly import Evenly
from overlay import WINDOW_SIZE, Overlay
from views import log, make_view

#: What the page may ask of the core: the meeting and Morgan's answers (never what was heard: that route is the listener's), and what `@` needs.
ALLOWED = re.compile(r"^/live(/ask)?$|^/listenings/choices$|^/(mentionables|people/find|entities|tags)(/|$|\?)")


class MeetingBridge(Bridge):
    @Slot(str, str, str, str)
    def core(self, ident: str, method: str, path: str, body: str) -> None:
        """Answered later, on `coreReply` (core.Bridge.answer_core)."""
        # Morgan answering a question takes as long as the brain's model does.
        self.answer_core(ident, method, path, body, ALLOWED, timeout=120 if path == "/live/ask" else 30, who="the meeting page")

    @Slot(str)
    def listen(self, what: str) -> None:
        """The page's own buttons: start, pause, go on, stop."""
        listener = self.owner.desktop.listener
        if what == "start":
            listener.start()
        elif what in ("pause", "on"):
            listener.pause(what == "pause")
        elif what == "stop":
            listener.stop()


class Meeting(Overlay):
    NAME = "meeting"
    LAZY = True
    TITLE = "Meeting"

    def __init__(self, profile: QWebEngineProfile, desktop) -> None:
        super().__init__(profile, desktop, "talaris-ui://ui/meeting.html", MeetingBridge(None, None))
        self.bridge.owner = self
        self.bridge.setParent(self)
        #: Being closed, its notes saved: closed for good this time.
        self._saved = False

    def describe(self) -> dict:
        listener = self.desktop.listener
        # Its page is only ever the window's: a panel's view is not made for saying so.
        return {"up": self.up, "windowed": self.windowed, "theme": self.desktop.config["theme"], "motion": self.desktop.motion(self.NAME), "viewport": None,
                "clock": self.desktop.config.get("clock", {}),
                "listening": {"up": listener.up, "paused": listener.paused, "busy": listener.busy, "since": int(listener.began * 1000), "held": int(listener.held_s)}}

    def open(self) -> None:
        if self.windowed:
            self.focus_window()
            return
        if self.window is None:
            self.window = make_view(self.profile, f"{self.NAME}-window", f"{self.url}?window=1", self.bridge, self, area=self.area)
            self.window.setWindowTitle(self.TITLE)
            self.window.resize(*WINDOW_SIZE)
            self.window.installEventFilter(self)
            Evenly(self.window)
        self.windowed = True
        self.window.show()
        self.tell()
        log(f"{self.NAME}: a window")
        QTimer.singleShot(250, self.focus_window)

    def toggle(self) -> None:
        self.open()

    def grow(self) -> None:
        """Only ever a window."""

    def tell(self) -> None:
        if self.window is not None:
            self.bridge.state.emit(json.dumps(self.describe()))

    def flush(self) -> None:
        """Whatever was typed a moment ago, saved now."""
        if self.window is not None:
            self.window.page().runJavaScript("window.talarisFlush && talarisFlush()", 0)

    def eventFilter(self, watched, event) -> bool:  # noqa: N802 — Qt's name
        # Closed, its page is gone at once, and whatever was typed in the last moment with it: saved first, then closed.
        if watched is self.window and event.type() == QEvent.Type.Close and not self._saved:
            event.ignore()
            self._saved = True
            self.flush()
            QTimer.singleShot(400, self.close_window)
            return True
        done = super().eventFilter(watched, event)
        if watched is self.window and event.type() == QEvent.Type.Close:
            self._saved = False
        return done

    def over(self) -> None:
        """The meeting stopped, or let go of: the page goes, after the last of its notes has."""
        if self.windowed:
            QTimer.singleShot(1500, lambda: self.close_window() if self.windowed and not self.desktop.listener.up else None)
