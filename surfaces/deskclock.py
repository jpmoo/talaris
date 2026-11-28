# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
The desktop display: the whole screen as a clock — digital or analog — over a
picture (the wallpaper, or one of its own), dimmed and blurred as Settings,
Desktop display says, with the weather and what is coming up if asked for. For
a machine left on a desk: the deck on its stand, a laptop between meetings.

**How it comes and goes.** By hand (Super+Shift+D, or the power menu) it stays
until a key, a click or a touch puts it away. After a while idle (Settings,
Power: "Desktop display", before the dimming; power.py writes hypridle's step)
it comes by itself, and goes again with whatever wakes the machine.

**Over everything**, on the `overlay` layer, holding the keyboard while it is
up, so the key that puts it away goes nowhere else.

**What it shows comes from what is here already**: the forecast the calendar
reads (location.py), and the calendars as the core has them — the accounts'
view a desktop machine shared (calendar-view.ts, so a machine with no accounts
has them too) and Talaris's own calendar.
"""

from __future__ import annotations

import json
import threading
import time

from PySide6.QtCore import QObject, QTimer, Signal, Slot
from PySide6.QtWebEngineCore import QWebEngineProfile

from core import Bridge, get_json
from layershell import KEYBOARD_EXCLUSIVE, OVERLAY, LayerSurface, full_screen
from views import make_view

#: How far ahead events are looked for, and how often they and the weather are read again while it is up.
AHEAD_DAYS = 7
EVENTS_EVERY_MS = 5 * 60 * 1000
WEATHER_EVERY_MS = 15 * 60 * 1000


class DeskClockBridge(Bridge):
    @Slot()
    def away(self) -> None:
        """A key, a click or a touch on the page: put away."""
        self.owner.close()


class DeskClock(QObject):
    #: Events read off the screen's thread: handed back on it.
    _events_read = Signal(str)

    def __init__(self, profile: QWebEngineProfile, desktop) -> None:
        super().__init__(desktop)
        self.desktop = desktop
        self.up = False
        #: Opened by being idle (hypridle), not by hand: then whatever wakes the machine puts it away too.
        self.by_idle = False
        self.weather: dict | None = None
        self.weather_error = ""
        self.events: list = []
        self.stamp = 0
        self.bridge = DeskClockBridge(self, self)
        self.view = make_view(profile, "deskclock", "talaris-ui://ui/deskclock.html", self.bridge, self)
        self.surface = LayerSurface(self.view, "talaris-deskclock", nudge=False)
        self._events_read.connect(self._got_events)
        desktop.location.display_weather.connect(self._got_weather)
        self._events_timer = QTimer(self)
        self._events_timer.timeout.connect(self.read_events)
        self._weather_timer = QTimer(self)
        self._weather_timer.timeout.connect(self.read_weather)

    def settings(self) -> dict:
        return self.desktop.config.get("display", {})

    def describe(self) -> dict:
        return {"up": self.up, "theme": self.desktop.config["theme"], "clock": self.desktop.config["clock"],
                "display": self.settings(), "picture": self.stamp,
                "weather": self.weather, "weatherError": self.weather_error, "events": self.events}

    def changed(self) -> None:
        self.bridge.state.emit(json.dumps(self.describe()))

    # ------------------------------------------------------------ coming and going

    def open(self, by_idle: bool = False) -> None:
        if self.up:
            return
        self.by_idle = by_idle
        self.up = True
        # The picture asked for again each time: a new one chosen since is the one shown.
        self.stamp = int(time.time())
        self.surface.apply(full_screen(KEYBOARD_EXCLUSIVE, layer=OVERLAY, exclusive=-1))
        self.changed()
        self.read_events()
        self.read_weather()
        self._events_timer.start(EVENTS_EVERY_MS)
        self._weather_timer.start(WEATHER_EVERY_MS)

    def close(self) -> None:
        if not self.up:
            return
        self.up = False
        self.by_idle = False
        self._events_timer.stop()
        self._weather_timer.stop()
        self.view.hide()
        self.surface.placement = None
        self.changed()

    def toggle(self) -> None:
        if self.up:
            self.close()
        else:
            self.open()

    def idle(self) -> None:
        """hypridle's step: shown, unless something else has the screen (it is up already, or the screen is locked)."""
        if not self.up:
            self.open(by_idle=True)

    def back(self) -> None:
        """hypridle says the machine is in use again: put away, if being idle is what brought it."""
        if self.up and self.by_idle:
            self.close()

    # ------------------------------------------------------------ what it shows

    def read_weather(self) -> None:
        if self.settings().get("weather", "today") != "off":
            self.desktop.location.forecast("display")

    def _got_weather(self, text: str) -> None:
        try:
            got = json.loads(text)
        except ValueError:
            return
        self.weather, self.weather_error = got.get("state"), got.get("error", "")
        if self.up:
            self.changed()

    def read_events(self) -> None:
        count = int(self.settings().get("events", 3) or 0)
        if count <= 0:
            self.events = []
            return
        now = int(time.time() * 1000)
        to = now + AHEAD_DAYS * 86_400_000

        def run() -> None:
            items: list = []
            view = get_json(f"/calendar/view?from={now}&to={to}", None, timeout=10)
            if isinstance(view, dict):
                colors = {c.get("id"): c.get("color", "") for c in view.get("calendars", [])}
                items += [{**e, "color": colors.get(e.get("calendar"), "")} for e in view.get("items", [])]
            own = get_json(f"/plugins/calendars/events?from={now}&to={to}", None, timeout=10)
            if isinstance(own, list):
                items += own
            elif isinstance(own, dict):
                items += own.get("items", own.get("events", []))
            self._events_read.emit(json.dumps(items))
        threading.Thread(target=run, daemon=True).start()

    def _got_events(self, text: str) -> None:
        try:
            items = json.loads(text)
        except ValueError:
            return
        now = time.time() * 1000
        seen, out = set(), []
        # Still on, or still to come; the same meeting once, whichever calendar told of it first.
        for e in sorted(items, key=lambda e: e.get("start", 0)):
            key = (e.get("uid") or e.get("title"), e.get("start"))
            if e.get("end", 0) <= now or key in seen:
                continue
            seen.add(key)
            out.append({"title": e.get("title", ""), "start": e.get("start", 0), "end": e.get("end", 0),
                        "allDay": bool(e.get("allDay")), "location": e.get("location", ""), "color": e.get("color", "")})
        self.events = out[: int(self.settings().get("events", 3) or 0)]
        if self.up:
            self.changed()

    def configured(self) -> None:
        """Settings changed: what is up shows it at once, and reads what it now needs."""
        if self.up:
            self.changed()
            self.read_events()
            self.read_weather()

    # What the page's bridge may call on its owner.
    def file_away(self) -> None:
        self.close()

    def left(self) -> None:
        pass

    def touched(self) -> None:
        pass

