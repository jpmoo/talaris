# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
The desk: the empty desktop between the windows, as a surface of Talaris's —
a clear one, just above the wallpaper and under every window — so a
right-click on it has somewhere to land. It offers what belongs to the place
itself: this project's wallpaper, or the default.

Clear everywhere, it draws nothing until its menu is out; hyprpaper's
wallpaper shows through it.
"""

from __future__ import annotations

import dataclasses
import json
import os
import re
import threading

from PySide6.QtCore import QObject, QTimer, Signal, Slot
from PySide6.QtWebEngineCore import QWebEngineProfile

import wallpaper
from boarddata import BoardData
import files
import spawn
from core import Bridge
from core import call as core_call
from layershell import BOTTOM, KEYBOARD_EXCLUSIVE, KEYBOARD_NONE, KEYBOARD_ON_DEMAND, TOP, LayerSurface, full_screen
from views import log, make_view


class DeskBridge(Bridge):
    #: A task's right-click (kit.js, taskMenu): whether it is pinned, and pinning it.
    ROUTES = re.compile(r"^/tasks/pinned$|^/tasks/[A-Za-z0-9_.:-]+/pin$")

    @Slot(float)
    def wantDay(self, start: float) -> None:  # noqa: N802 — called from the page by this name
        """An agenda paged to a day beyond what was read (its start, ms): that day read for it."""
        self.owner.data.read_day(int(start))

    #: The widgets come in from a side, "left" or "right" (`Desk.slide_in`).
    slid = Signal(str)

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

    @Slot(str)
    def wallpaperFor(self, scope: str) -> None:  # noqa: N802 — called from the page by this name
        """A picture for this project (its id) or the default (empty), from the desktop's chooser."""
        self.owner.pick(scope)

    @Slot(str)
    def useDefault(self, scope: str) -> None:  # noqa: N802 — called from the page by this name
        if scope:
            self.owner.desktop.set_wallpaper(scope, clear=True)
            self.owner.changed()

    @Slot()
    def wallpaperSettings(self) -> None:  # noqa: N802 — called from the page by this name
        self.owner.desktop.settings.open("look")

    @Slot(bool)
    def showDesktop(self, on: bool) -> None:  # noqa: N802 — called from the page by this name
        """Shown over the windows, or put back (Escape, a click off the widgets, something opened from one)."""
        self.owner.show(on)

    @Slot(bool)
    def arranging(self, on: bool) -> None:
        """Its widgets being arranged (board.js): over the windows while it lasts, under them again after."""
        self.owner.arranging(on)

    @Slot(str)
    def saveBoard(self, text: str) -> None:  # noqa: N802 — called from the page by this name
        """Done: the widgets on this desktop as they now are, kept beside the other projects' own."""
        try:
            self.owner.save_board(json.loads(text))
        except ValueError:
            pass

    @Slot(str)
    def taskDone(self, entity: str) -> None:  # noqa: N802 — called from the page by this name
        """A task's box ticked on the desktop: done, as Tasks does it (a series' next made, its stamp)."""
        self.owner.task_done(entity)


#: The wallpaper's fade as the desktop is shown or put back (desk.html, #wallbg).
FADE_MS = 350


class Desk(QObject):
    def __init__(self, profile: QWebEngineProfile, desktop) -> None:
        super().__init__(desktop)
        self.desktop = desktop
        self.up = False
        self.bridge = DeskBridge(self, self)
        self.view = make_view(profile, "desk", "talaris-ui://ui/desk.html", self.bridge, self)
        self.surface = LayerSurface(self.view, "talaris-desk", nudge=False)
        self.arrange = False
        #: The edges kept clear, as the page was last told (`insets`).
        self._insets: dict = {}
        #: Shown over the windows (Super+Shift+D, `show`): the desktop and its widgets, the windows left where they are.
        self.showing = False
        #: Asked to arrange (`ask_arrange`), counted: the page arranges once for each.
        self.arrange_ask = 0
        #: What its widgets show (boarddata.py): read all the while, as the desk is always there.
        self.data = BoardData(desktop, self.board, lambda: self.arrange, self)
        self.data.updated.connect(self.changed)
        # Begun once everything is made (Location among it), not as the desk is.
        QTimer.singleShot(0, self.data.start)

    def all_widgets(self) -> list[dict]:
        board = self.desktop.config.get("desk", {}).get("board", [])
        return board if isinstance(board, list) else []

    def board(self) -> list[dict]:
        """The widgets on this project's desktop: those on every project's, and its own."""
        here = self.desktop.project.get("id", "")
        return [w for w in self.all_widgets() if w.get("project", "") in ("", here)]

    def describe(self) -> dict:
        here = self.desktop.project
        self._insets = self.insets()
        return {"up": self.up, "insets": self._insets, "beyond": self.kept(), "theme": self.desktop.config["theme"], "clock": self.desktop.config["clock"],
                "project": here.get("id", ""), "name": here.get("name", ""),
                "home": bool(here.get("home")), "own": wallpaper.for_project(self.desktop.config, here.get("id", ""))["own"],
                "board": self.board(), "arrangeAsk": self.arrange_ask,
                "here": {"id": self.desktop.project.get("id", ""), "name": self.desktop.project.get("name", "")}, "showing": self.showing, **self.data.data()}

    def insets(self) -> dict:
        """
        How far in from each edge the widgets keep, in the page's pixels: the bar and the dock themselves, where they do
        not hide. Never what they reserve just now — the carousel's gaps are in that, and whether the dock has anything
        in it, so it is one thing on Home's desktop and another on the next, and widgets laid out in it moved and
        changed size at every switch between them. None while over the windows, where the surface itself keeps clear.
        """
        if self.arrange or self.showing:
            return {"top": 0.0, "right": 0.0, "bottom": 0.0, "left": 0.0}
        return Desk.kept(self)

    def kept(self) -> dict:
        """
        What the bar and the dock themselves take at each edge (the page's pixels). Over the windows the surface stops
        there, and its wallpaper is drawn that much beyond it, so it lies exactly over the real one.
        """
        edges = {"top": 0.0, "right": 0.0, "bottom": 0.0, "left": 0.0}
        desktop, z = self.desktop, self.view.zoomFactor() or 1
        if not desktop.hides("bar"):
            edges[desktop.bar.edge] += desktop.bar.depth() / z
        if desktop.config["dock"].get("enabled", True) and not desktop.hides("dock"):
            edges[desktop.dock.edge] += desktop.dock.thickness() / z
        return edges

    def edges_changed(self) -> None:
        """The bar or the dock moved, hidden or sized: the page told, if that is any different for it."""
        if self.up and self.insets() != self._insets:
            self.changed()

    def reach(self) -> tuple[int, int, int, int]:
        """
        How far the surface reaches past what is reserved, over the windows (left, top, right, bottom; negative, as
        margins): the carousel's gaps, which the spacers and the bar and the dock hold for the windows. Kept clear of,
        the windows' edges and shadows showed in them, a faint frame round the desktop (2026-12-29).
        """
        import spacers  # noqa: PLC0415
        desktop, out = self.desktop, {}
        for edge in ("left", "top", "right", "bottom"):
            out[edge] = spacers.held(edge)
        if not desktop.hides("bar"):
            out[desktop.bar.edge] += desktop.edge_gap("bar")
        if desktop.config["dock"].get("enabled", True) and not desktop.hides("dock") and not desktop.dock.empty:
            out[desktop.dock.edge] += desktop.edge_gap("dock")
        return tuple(-out[edge] for edge in ("left", "top", "right", "bottom"))

    def place(self) -> None:
        """The whole screen, under the windows — over them, clear of the bar and the dock, while arranged or shown."""
        over = self.arrange or self.showing
        # Shown, it holds the keys, so Escape puts it back; arranging, when a field is pressed (a card's own color);
        # under the windows, never.
        keys = KEYBOARD_ON_DEMAND if self.arrange else KEYBOARD_EXCLUSIVE if self.showing else KEYBOARD_NONE
        at = full_screen(keys, layer=TOP if over else BOTTOM, exclusive=0 if over else -1)
        self.surface.apply(dataclasses.replace(at, margins=self.reach()) if over else at)
        self.up = True
        self.changed()

    def arranging(self, on: bool) -> None:
        if on == self.arrange:
            return
        self.arrange = on
        if not on:
            self.showing = False
        self.place()
        if on:
            self.data.read_more()

    def show(self, on: bool | None = None) -> None:
        """The desktop over the windows, or under them again: toggled by Super+Shift+D, put back by Escape or a click off."""
        on = (not self.showing) if on is None else on
        if on == self.showing:
            return
        self.showing = on
        self._shown_on = self.desktop.project.get("id", "")
        if on:
            self.place()
        else:
            # The wallpaper faded out first (desk.html), then under the windows again.
            self.changed()
            QTimer.singleShot(FADE_MS, lambda: self.showing or self.arrange or self.place())

    def ask_arrange(self) -> None:
        """Arranging asked for from outside the page (the command): the page told once."""
        self.arrange_ask += 1
        self.arranging(True)
        self.changed()

    def save_board(self, widgets: list) -> None:
        """This desktop's widgets as arranged, the other projects' own kept as they were."""
        self.arranging(False)
        here = self.desktop.project.get("id", "")
        others = [w for w in self.all_widgets() if w.get("project", "") not in ("", here)]
        error = self.desktop.change_config({"desk": {"board": others + widgets}})
        if error:
            log(f"desk: the arrangement not kept — {error}")
        else:
            log(f"desk: {len(widgets)} widgets kept on {self.desktop.project.get('name', 'this desktop')}")
        self.data.read_all()

    def task_done(self, entity: str) -> None:
        def run() -> None:
            core_call("POST", f"/tasks/{entity}/done", json.dumps({"done": True}))
            self.data.read_more()
        threading.Thread(target=run, daemon=True).start()

    def slide_in(self, side: str) -> None:
        """
        Another project gone to with no window on its desktop or the one left: the widgets slide and fade in from
        `side`, as windows would. With windows to slide, they stay put (see `changed`).
        """
        if not self.showing and not self.arrange:
            self.bridge.slid.emit(side)

    def changed(self) -> None:
        # Another project gone to while shown: its desktop is under its own windows again.
        if self.showing and not self.arrange and self.desktop.project.get("id", "") != getattr(self, "_shown_on", ""):
            self.show(False)
            return
        # Another project's desktop (or its widgets changed): what they show read for them.
        # The project counts too: a widget on every desktop shows "this project's" things, which are another's now.
        shown = [self.desktop.project.get("id", ""), *(w.get("id") for w in self.board())]
        if shown != getattr(self, "_shown", None):
            self._shown = shown
            self.data.read_all()
        self.bridge.state.emit(json.dumps(self.describe()))

    def pick(self, scope: str) -> None:
        now = wallpaper.for_project(self.desktop.config, scope) if scope else wallpaper.current()

        def chosen(path: str) -> None:
            if path:
                error = self.desktop.set_wallpaper(scope, path=path)
                if error:
                    log(f"desk: {error}")
            self.changed()
        wallpaper.pick(self, os.path.dirname(now["path"]), chosen, aside=False)

    def choose_folder(self, widget: str) -> None:
        def chosen(path: str) -> None:
            if path:
                self.bridge.folderChosen.emit(json.dumps({"id": widget, "path": path}))
        files.choose_folder(self, "A folder to show", chosen)

    def step_aside(self) -> None:
        """Out of the chooser's way (files.choose): under the windows while it is open."""
        self.surface.apply(full_screen(KEYBOARD_NONE, layer=BOTTOM, exclusive=0 if self.arrange or self.showing else -1))

    def come_back(self) -> None:
        self.place()

    # What the page's bridge may call on its owner; the desk has no panel to put away.
    def toggle(self) -> None:
        pass

    def file_away(self) -> None:
        pass

    def left(self) -> None:
        pass

    def touched(self) -> None:
        pass
