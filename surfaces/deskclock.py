# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
The desktop display: the whole screen as a clock — digital or analog — over a
picture (the wallpaper, or one of its own), dimmed and blurred as Settings,
Desktop display says, with the weather and what is coming up if asked for. For
a machine left on a desk: the deck on its stand, a laptop between meetings.

**How it comes and goes.** By hand (Super+Ctrl+D, or the power menu) it stays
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
import time

from PySide6.QtCore import QObject, QTimer, Signal, Slot
from PySide6.QtWebEngineCore import QWebEngineProfile

from boarddata import GRID, BoardData
import files
import spawn
from core import Bridge
from layershell import BOTTOM, KEYBOARD_EXCLUSIVE, KEYBOARD_NONE, OVERLAY, LayerSurface, full_screen
from views import log, make_view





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


#: The fade out as it goes (deskclock.html, body).
FADE_MS = 400


class DeskClockBridge(Bridge):
    @Slot(float)
    def wantDay(self, start: float) -> None:  # noqa: N802 — called from the page by this name
        """An agenda paged to a day beyond what was read (its start, ms): that day read for it."""
        self.owner.data.read_day(int(start))

    #: A folder chosen for a Library widget (`chooseFolder`): {id, path}.
    folderChosen = Signal(str)

    @Slot(str)
    def chooseFolder(self, widget: str) -> None:  # noqa: N802 — called from the page by this name
        """A Library widget's folder, from the desktop's chooser; the page hears it on `folderChosen`."""
        self.owner.choose_folder(widget)

    @Slot(str)
    def openShown(self, key: str) -> None:  # noqa: N802 — called from the page by this name
        """A file a Library widget shows, opened in its application — only one a board lists (boarddata.SHOWN)."""
        import boarddata  # noqa: PLC0415
        path = boarddata.SHOWN.get(key, "")
        if path:
            spawn.open_url(path)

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
    def __init__(self, profile: QWebEngineProfile, desktop) -> None:
        super().__init__(desktop)
        self.desktop = desktop
        self.up = False
        #: Being arranged (board.js): opened so from Settings, or by a long press.
        self.arrange = False
        #: Arranging asked for from outside the page (Settings, the command), counted: the page arranges once for each.
        self.arrange_ask = 0
        #: Opened by being idle (hypridle), not by hand: then whatever wakes the machine puts it away too.
        self.by_idle = False
        self.stamp = 0
        self.bridge = DeskClockBridge(self, self)
        self.view = make_view(profile, "deskclock", "talaris-ui://ui/deskclock.html", self.bridge, self)
        self.surface = LayerSurface(self.view, "talaris-deskclock", nudge=False)
        #: What its widgets show (boarddata.py), read while it is up.
        self.data = BoardData(desktop, self.board, lambda: self.arrange, self)
        self.data.updated.connect(lambda: self.up and self.changed())

    def settings(self) -> dict:
        return self.desktop.config.get("display", {})

    def board(self) -> list[dict]:
        """The widgets as arranged; never arranged, made from the settings it had before it was a board."""
        given = self.settings().get("board")
        return given if isinstance(given, list) else default_board(self.settings())

    def describe(self) -> dict:
        return {"up": self.up, "theme": self.desktop.config["theme"], "clock": self.desktop.config["clock"],
                "display": self.settings(), "picture": self.stamp, "board": self.board(), "arrangeAsk": self.arrange_ask,
                "here": {"id": self.desktop.project.get("id", ""), "name": self.desktop.project.get("name", "")},
                **self.data.data()}

    def save_board(self, widgets: list) -> None:
        self.arranging(False)
        error = self.desktop.change_config({"display": {"board": widgets}})
        if error:
            log(f"desktop display: the arrangement not kept — {error}")
        else:
            log(f"desktop display: {len(widgets)} widgets kept")

    def arranging(self, on: bool) -> None:
        self.arrange = on
        if on:
            self.data.read_more()  # the lists and projects a tasks widget's menu offers
            # Brought by being idle, it would go at the first touch: arranging is being here.
            self.by_idle = False

    def changed(self) -> None:
        self.bridge.state.emit(json.dumps(self.describe()))

    # ------------------------------------------------------------ coming and going

    def open(self, by_idle: bool = False, arrange: bool = False) -> None:
        if arrange:
            self.arrange_ask += 1
        if self.up:
            if arrange:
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
        self.data.start()

    def close(self) -> None:
        if not self.up:
            return
        self.up = False
        self.by_idle = False
        self.arrange = False
        self.data.stop()
        self.changed()
        # Faded out first (deskclock.html), then taken away — unless it has been brought back meanwhile.
        QTimer.singleShot(FADE_MS, self._gone)

    def _gone(self) -> None:
        if self.up:
            return
        self.view.hide()
        self.surface.placement = None

    def toggle(self) -> None:
        if self.up:
            self.close()
        else:
            self.open()

    def idle(self) -> None:
        """hypridle's step: shown, unless something else has the screen (it is up already, or the screen is locked)."""
        if not self.up and not self.desktop.appliance.up:
            self.open(by_idle=True)

    def back(self) -> None:
        """hypridle says the machine is in use again: put away, if being idle is what brought it."""
        if self.up and self.by_idle:
            self.close()

    def configured(self) -> None:
        """Settings changed: what is up shows it at once, and reads what it now needs."""
        if self.up:
            self.changed()
            self.data.read_all()

    def choose_folder(self, widget: str) -> None:
        def chosen(path: str) -> None:
            if path:
                self.bridge.folderChosen.emit(json.dumps({"id": widget, "path": path}))
        files.choose_folder(self, "A folder to show", chosen)

    def step_aside(self) -> None:
        """Out of the chooser's way (files.choose): under the windows while it is open."""
        self.surface.apply(full_screen(KEYBOARD_NONE, layer=BOTTOM, exclusive=0))

    def come_back(self) -> None:
        self.surface.apply(full_screen(KEYBOARD_EXCLUSIVE, layer=OVERLAY, exclusive=-1))

    # What the page's bridge may call on its owner.
    def file_away(self) -> None:
        self.close()

    def left(self) -> None:
        pass

    def touched(self) -> None:
        pass
