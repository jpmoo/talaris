# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
What the bar's live pill has to say, besides what the bar knows already.

The pill (ui/livepill.js) shows one thing at a time where the date is: a level a key just changed, a sign-in code, a
timer, listening, a meeting about to start. Which one is the page's to choose; here is what it chooses from that comes
from elsewhere: the level (osd.py), the code (surfaces.py, `_code_came`) and the events of the day and a half ahead.

The events are read when they may have changed (the calendar shared again, another machine's changes in, the pill's panel
opened) and otherwise every six hours, for the days to roll on. Nothing asks each minute: the page knows when each begins.
"""

from __future__ import annotations

import json
import threading
import time

from PySide6.QtCore import QObject, QTimer, Signal

from core import get_json

#: How long a level shows after the last press of its key (as osd.py's own display), and a sign-in code.
LEVEL_MS = 1400
CODE_MS = 60_000
#: How far ahead events are read, and how often if nothing says they changed.
AHEAD_MS = 36 * 3_600_000
AGAIN_MS = 6 * 3_600_000


def trimmed(items: list) -> list:
    """The events the pill and its panel show, soonest first, each once: what they need of it, and no more."""
    seen, out = set(), []
    for e in sorted(items, key=lambda e: e.get("start") or 0):
        key = (e.get("title"), e.get("start"))
        if key in seen or not e.get("start"):
            continue
        seen.add(key)
        out.append({"title": e.get("title") or "Busy", "start": e["start"], "end": e.get("end") or e["start"], "allDay": bool(e.get("allDay")),
                    "calendar": e.get("calendar") or "", "uid": e.get("uid") or "",
                    # Declined, it is not coming up.
                    "declined": e.get("mine") == "declined",
                    "words": f"{e.get('location') or ''}\n{e.get('notes') or ''}"[:4000]})
    return out


class Live(QObject):
    _events_read = Signal(str)

    def __init__(self, bar) -> None:
        super().__init__(bar)
        self.bar, self.desktop = bar, bar.desktop
        self.level: dict | None = None
        self.code: dict | None = None
        self.events: list[dict] = []
        self._events_read.connect(self._got_events)
        self._level_off = self._timer(LEVEL_MS, self._no_level)
        self._code_off = self._timer(CODE_MS, self.forget_code)
        self._again = self._timer(AGAIN_MS, self.read_events)
        # Several changes at once (a sync, a calendar read whole) are one reading.
        self._soon = self._timer(2500, self.read_events)
        self._soon.start(6000)

    def _timer(self, ms: int, act) -> QTimer:
        t = QTimer(self)
        t.setSingleShot(True)
        t.setInterval(ms)
        t.timeout.connect(act)
        return t

    # ------------------------------------------------------------ whether it can be seen

    @property
    def on(self) -> bool:
        look = self.desktop.config["bar"]
        return look.get("live", True) is not False and not {"day", "time"} <= set(look.get("hidden", []))

    def seen(self) -> bool:
        """On a bar that is out, with no panel over it: otherwise a level and a code are shown as they were without it."""
        return (self.on and self.bar.surface.placement is not None and self.bar.view.isVisible()
                and not any(getattr(p, "up", False) for p in self.desktop.overlays()))

    # ------------------------------------------------------------ what it is told

    def show_level(self, level: dict) -> bool:
        """A level a key changed; False if the pill is not there to show it."""
        if not self.seen():
            return False
        self.level = level
        self._level_off.start()
        self.bar.changed()
        return True

    def _no_level(self) -> None:
        self.level = None
        self.bar.changed()

    def show_code(self, code: str, sender: str) -> bool:
        """A sign-in code just copied; False if it is not to be shown here (no pill, or notifications held back)."""
        if not self.seen() or not self.desktop.notifications.shown({"app": "Talaris"}):
            return False
        self.code = {"code": code, "sender": sender}
        self._code_off.start()
        self.bar.changed()
        return True

    def forget_code(self) -> None:
        self._code_off.stop()
        self.code = None
        self.bar.changed()

    def events_changed(self) -> None:
        self._soon.start(2500)

    def read_events(self) -> None:
        self._again.start()
        # From the start of today: the panel shows a meeting still on.
        lt = time.localtime()
        day = int(time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday, 0, 0, 0, 0, 0, -1)) * 1000)

        def run() -> None:
            view = get_json(f"/calendar/view?from={day}&to={int(time.time() * 1000) + AHEAD_MS}", None, timeout=10)
            if isinstance(view, dict):
                self._events_read.emit(json.dumps(trimmed(view.get("items") or [])))
        threading.Thread(target=run, daemon=True).start()

    def _got_events(self, text: str) -> None:
        events = json.loads(text)
        if events != self.events:
            self.events = events
            self.bar.changed()

    def describe(self) -> dict:
        snooze = getattr(getattr(self.desktop, "notifications", None), "snooze", None)
        by = snooze.by if snooze else ""
        return {"on": self.on, "level": self.level,
                # Not while notifications are held back: a code on a shared screen is everyone's.
                "code": None if by else self.code,
                # The screen shared: what is coming, not what it is.
                "private": by == "sharing", "events": self.events}
