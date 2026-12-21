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
import urllib.parse
import time

from PySide6.QtCore import QObject, QTimer, Signal, Slot
from PySide6.QtWebEngineCore import QWebEngineProfile

from core import Bridge, get_json
from layershell import KEYBOARD_EXCLUSIVE, OVERLAY, LayerSurface, full_screen
from views import log, make_view

#: How far ahead events are looked for, and how often they and the weather are read again while it is up.
AHEAD_DAYS = 7
EVENTS_EVERY_MS = 5 * 60 * 1000
WEATHER_EVERY_MS = 15 * 60 * 1000


#: The board's grid (board.js, GRID): so many cells each way over the whole screen.
GRID = 24
#: The kinds of widget there are (board.js, KINDS).
KINDS = ("clock", "date", "weather", "events", "health", "tasks")
#: A tasks widget's question of the core (board.js, its menu): `when` as /tasks/find takes it.
TASK_WHENS = ("today", "overdue", "tomorrow", "week", "available", "")


def default_board(d: dict) -> list[dict]:
    """
    The board as the desktop display was before it was one: the clock in the middle, the date under it, and the weather
    and what is coming up side by side below — as Settings, Desktop display had them on or off.
    """
    more = d.get("weather", "today") != "off" or int(d.get("events", 3) or 0) > 0
    out = [{"id": "clock", "kind": "clock", "x": 3, "y": 4 if more else 6, "w": 18, "h": 8 if more else 9, "style": "bare",
            "opts": {"face": d.get("face", "digital"), "seconds": bool(d.get("seconds")), "blink": bool(d.get("blink", True))}}]
    if d.get("date", True):
        out.append({"id": "date", "kind": "date", "x": 5, "y": 12 if more else 15, "w": 14, "h": 2, "style": "bare", "opts": {"year": False}})
    row = []
    if d.get("weather", "today") != "off":
        row.append({"id": "weather", "kind": "weather", "w": 8 if d.get("weather") != "days" else 10, "h": 5, "style": "card",
                    "opts": {"show": d.get("weather", "today")}})
    if int(d.get("events", 3) or 0) > 0:
        row.append({"id": "events", "kind": "events", "w": 9, "h": 5, "style": "card", "opts": {"count": int(d.get("events", 3))}})
    x = (GRID - sum(w["w"] for w in row) - (len(row) - 1)) // 2
    for w in row:
        out.append({**w, "x": x, "y": 15})
        x += w["w"] + 1
    return out


def board_error(board) -> str:
    """Why a board cannot be kept (settings.py), or empty."""
    if board is None:
        return ""
    if not isinstance(board, list) or len(board) > 40:
        return "A board is a list of widgets"
    for w in board:
        if not isinstance(w, dict) or w.get("kind") not in KINDS or not isinstance(w.get("id"), str) \
                or w.get("style", "bare") not in ("bare", "card") or not isinstance(w.get("opts", {}), dict):
            return "Not a widget"
        try:
            x, y, wd, h = (int(w[k]) for k in ("x", "y", "w", "h"))
        except (KeyError, TypeError, ValueError):
            return "A widget has a place and a size"
        if not (0 <= x and 0 <= y and 1 <= wd and 1 <= h and x + wd <= GRID and y + h <= GRID):
            return "A widget is on the screen"
    return ""


class DeskClockBridge(Bridge):
    @Slot()
    def away(self) -> None:
        """A key, a click or a touch on the page: put away."""
        self.owner.close()

    @Slot(str)
    def saveBoard(self, text: str) -> None:  # noqa: N802 — called from the page by this name
        """Arranged, and Done pressed: the widgets as they now are, kept (board.js)."""
        try:
            self.owner.save_board(json.loads(text))
        except ValueError:
            pass

    @Slot(bool)
    def arranging(self, on: bool) -> None:
        """Arranging begun or ended (a long press, or Settings): kept up until it ends, whatever wakes the machine."""
        self.owner.arranging(on)


class DeskClock(QObject):
    #: Events read off the screen's thread: handed back on it.
    _events_read = Signal(str)
    #: Tasks, health, and what a tasks widget's menu offers, read off the screen's thread: handed back on it.
    _more_read = Signal(str)

    def __init__(self, profile: QWebEngineProfile, desktop) -> None:
        super().__init__(desktop)
        self.desktop = desktop
        self.up = False
        #: Being arranged (board.js): opened so from Settings, or by a long press.
        self.arrange = False
        #: Opened by being idle (hypridle), not by hand: then whatever wakes the machine puts it away too.
        self.by_idle = False
        self.weather: dict | None = None
        self.weather_error = ""
        self.events: list = []
        #: Each tasks widget's tasks, by its id; today's health and gut check; the lists and projects to ask of.
        self.tasks: dict = {}
        self.health: dict | None = None
        self.gut: dict = {}
        self.choices: dict = {"lists": [], "projects": []}
        self.stamp = 0
        self.bridge = DeskClockBridge(self, self)
        self.view = make_view(profile, "deskclock", "talaris-ui://ui/deskclock.html", self.bridge, self)
        self.surface = LayerSurface(self.view, "talaris-deskclock", nudge=False)
        self._events_read.connect(self._got_events)
        self._more_read.connect(self._got_more)
        desktop.location.display_weather.connect(self._got_weather)
        self._events_timer = QTimer(self)
        self._events_timer.timeout.connect(self.read_events)
        self._events_timer.timeout.connect(self.read_more)
        self._weather_timer = QTimer(self)
        self._weather_timer.timeout.connect(self.read_weather)

    def settings(self) -> dict:
        return self.desktop.config.get("display", {})

    def board(self) -> list[dict]:
        """The widgets as arranged; never arranged, made from the settings it had before it was a board."""
        given = self.settings().get("board")
        return given if isinstance(given, list) else default_board(self.settings())

    def describe(self) -> dict:
        return {"up": self.up, "theme": self.desktop.config["theme"], "clock": self.desktop.config["clock"],
                "display": self.settings(), "picture": self.stamp, "board": self.board(), "arrange": self.arrange,
                "weather": self.weather, "weatherError": self.weather_error, "events": self.events,
                "tasks": self.tasks, "health": self.health, "gut": self.gut, "choices": self.choices}

    def save_board(self, widgets: list) -> None:
        error = self.desktop.change_config({"display": {"board": widgets}})
        if error:
            log(f"desktop display: the arrangement not kept — {error}")

    def arranging(self, on: bool) -> None:
        self.arrange = on
        if on:
            self.read_more()  # the lists and projects a tasks widget's menu offers
            # Brought by being idle, it would go at the first touch: arranging is being here.
            self.by_idle = False

    def changed(self) -> None:
        self.bridge.state.emit(json.dumps(self.describe()))

    # ------------------------------------------------------------ coming and going

    def open(self, by_idle: bool = False, arrange: bool = False) -> None:
        if self.up:
            if arrange and not self.arrange:
                self.arranging(True)
                self.changed()
            return
        self.by_idle = by_idle and not arrange
        self.arrange = arrange
        self.up = True
        # The picture asked for again each time: a new one chosen since is the one shown.
        self.stamp = int(time.time())
        self.surface.apply(full_screen(KEYBOARD_EXCLUSIVE, layer=OVERLAY, exclusive=-1))
        self.changed()
        self.read_events()
        self.read_weather()
        self.read_more()
        self._events_timer.start(EVENTS_EVERY_MS)
        self._weather_timer.start(WEATHER_EVERY_MS)

    def close(self) -> None:
        if not self.up:
            return
        self.up = False
        self.by_idle = False
        self.arrange = False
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

    def _wanted(self, kind: str) -> list[dict]:
        return [w for w in self.board() if w.get("kind") == kind]

    def read_weather(self) -> None:
        if self._wanted("weather"):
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
        count = max((int((w.get("opts") or {}).get("count", 3) or 3) for w in self._wanted("events")), default=0)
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
        count = max((int((w.get("opts") or {}).get("count", 3) or 3) for w in self._wanted("events")), default=0)
        self.events = out[:count]
        if self.up:
            self.changed()

    def read_more(self) -> None:
        """
        What the tasks and health widgets show: each tasks widget's question asked of the core (a list it names, or when,
        project and tag), today's health and gut check if a health widget is up, and — arranging — the lists and
        projects a tasks widget's menu offers.
        """
        tasks_w, health_w, arranging = self._wanted("tasks"), self._wanted("health"), self.arrange

        def run() -> None:
            out: dict = {"tasks": {}}
            for w in tasks_w:
                o = w.get("opts") or {}
                q = {"limit": str(max(1, min(int(o.get("limit", 6) or 6), 20)))}
                if o.get("list"):
                    q["list"] = str(o["list"])
                else:
                    q["when"] = str(o.get("when", "today")) if o.get("when", "today") in TASK_WHENS else "today"
                    if not q["when"]:
                        q.pop("when")
                        q["status"] = "open"
                    if o.get("project"):
                        q["project"] = str(o["project"])
                    if o.get("tag"):
                        q["tag"] = str(o["tag"])
                rows = get_json("/tasks/find?" + urllib.parse.urlencode(q), None, timeout=10)
                if isinstance(rows, list):
                    out["tasks"][w["id"]] = [{"id": r.get("id"), "title": r.get("title", ""), "due": r.get("due") or "",
                                              "start": r.get("start") or "", "overdue": bool(r.get("overdue")),
                                              "projects": [p.get("title", "") for p in r.get("projects") or []]} for r in rows]
            if health_w:
                out["health"] = get_json("/health/today", None, timeout=10)
                day = time.strftime("%Y-%m-%d")
                gut = get_json(f"/gut?from={day}&to={day}", None, timeout=5)
                out["gut"] = gut.get(day, {}) if isinstance(gut, dict) else {}
            if arranging or tasks_w:
                lists = get_json("/lists?tasks=1", None, timeout=5)
                projects = get_json("/tasks/projects", None, timeout=5)
                out["choices"] = {
                    "lists": [{"id": l.get("id"), "title": l.get("title") or l.get("name") or ""} for l in lists] if isinstance(lists, list) else [],
                    "projects": [{"id": p.get("id"), "title": p.get("title") or ""} for p in projects] if isinstance(projects, list) else []}
            self._more_read.emit(json.dumps(out))
        threading.Thread(target=run, daemon=True).start()

    def _got_more(self, text: str) -> None:
        try:
            got = json.loads(text)
        except ValueError:
            return
        self.tasks = got.get("tasks", {})
        if "health" in got:
            self.health = got["health"] if isinstance(got["health"], dict) else None
            self.gut = got.get("gut") or {}
        if "choices" in got:
            self.choices = got["choices"]
        if self.up:
            self.changed()

    def configured(self) -> None:
        """Settings changed: what is up shows it at once, and reads what it now needs."""
        if self.up:
            self.changed()
            self.read_events()
            self.read_weather()
            self.read_more()

    # What the page's bridge may call on its owner.
    def file_away(self) -> None:
        self.close()

    def left(self) -> None:
        pass

    def touched(self) -> None:
        pass

