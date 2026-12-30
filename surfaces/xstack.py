# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
X applications' windows, piled as they are drawn, so the one on top is the one clicked.

There are two piles. Hyprland draws from its own, floating windows over the rest; but where the pointer is over an X
window, Xwayland asks its own pile which window that is, and that one gets the click. Hyprland puts a window on top
there only when it gives it the keys. Zoom's sharing bar is never given them, so once its meeting window was clicked
the bar was drawn over the meeting and lay under it: every click and hover meant for the bar went to the meeting behind
(found 2026-12-29, Hyprland 0.53, where the meeting fills the screen).

And some it never gives the pointer at all. Zoom calls the same bar a tooltip, and where one of those is under the
pointer Hyprland gives the pointer to whatever window has the keys: the bar worked from a Zoom window, and with any other
application in use every click went through it (found the same evening). A window kept on every desktop (pins.py) is
there to be used, whatever it is called, so such a one is told to be an ordinary window. Menus and real tooltips are not
kept, and stay as they are.

So whenever a window opens, closes, moves or is given the keys, X's pile is put in the order drawn (xraise.py). Nothing
is run while no X window floats, which is nearly always.
"""

from __future__ import annotations

import json
import os
import sys

from PySide6.QtCore import QObject, QProcess, QProcessEnvironment, QTimer

import hypr
from views import log

RAISER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "xraise.py")


def drawn(clients: list[dict], showing: set[int]) -> list[list[str]]:
    """
    X's windows as they are drawn, the lowest first (class and title): what is on a desktop not showing under it all (X
    has those where they were, and would give them clicks), then the tiled, then the floating. None where nothing
    floats, or one is fullscreen on a desktop showing: which float over that, Hyprland does not say.
    """
    mine = [c for c in clients if c.get("xwayland") and c.get("mapped", True) and not c.get("hidden")]
    here = [c for c in mine if (c.get("workspace") or {}).get("id") in showing or c.get("pinned")]
    if not any(c.get("floating") for c in here) or any(c.get("fullscreen") for c in here):
        return []
    away = [c for c in mine if c not in here]
    return [[c.get("class", ""), c.get("title", "")]
            for c in away + [c for c in here if not c.get("floating")] + [c for c in here if c.get("floating")]]


def kept(clients: list[dict], carried: set[str]) -> list[list[str]]:
    """X's windows that Talaris carries from desktop to desktop (class and title)."""
    return [[c.get("class", ""), c.get("title", "")]
            for c in clients if c.get("xwayland") and c.get("mapped", True) and c.get("address") in carried]


def showing() -> set[int]:
    """The desktops on a screen now, by id; a special one open over them too."""
    try:
        screens = json.loads(hypr.ask("j/monitors") or "[]")
    except (OSError, ValueError):
        return set()
    return {(m.get(k) or {}).get("id") for m in screens for k in ("activeWorkspace", "specialWorkspace")} - {None, 0}


class XStack(QObject):
    #: Hyprland says a window has the keys as it moves it in X's pile: looked at once it has.
    SETTLE_MS = 80

    def __init__(self, desktop) -> None:
        super().__init__(desktop)
        self.desktop = desktop
        self._soon = QTimer(self, singleShot=True, interval=self.SETTLE_MS)
        self._soon.timeout.connect(self.look)
        self._again = False
        self._told = False
        self._run = QProcess(self)
        env = QProcessEnvironment.systemEnvironment()
        if not env.contains("DISPLAY"):
            env.insert("DISPLAY", ":0")
        self._run.setProcessEnvironment(env)
        self._run.finished.connect(self._done)
        self._run.errorOccurred.connect(lambda _e: self._failed())
        ev = desktop.events
        # Not put off by each new one: windows opening one after another would keep it waiting.
        ev.changed.connect(self.soon)
        ev.focus.connect(lambda _a: self.soon())
        self.soon()

    def soon(self) -> None:
        if not self._soon.isActive():
            self._soon.start()

    def look(self) -> None:
        if self._run.state() != QProcess.ProcessState.NotRunning:
            self._again = True
            return
        clients = hypr.clients()
        order, stay = drawn(clients, showing()), kept(clients, self.desktop.pins.carried)
        if len(order) > 1 or stay:
            self._run.start(sys.executable, ["-I", RAISER, json.dumps(order), json.dumps(stay)])

    def _done(self, code: int, _status) -> None:
        out = bytes(self._run.readAllStandardOutput()).decode("utf-8", "replace").strip()
        err = bytes(self._run.readAllStandardError()).decode("utf-8", "replace").strip()
        if code:
            self._failed(err[-200:])
        elif out:
            moved, renamed = (out.split() + ["0"])[:2]
            if moved != "0":
                log(f"xstack: {moved} put over what they are drawn over")
            if renamed != "0":
                log(f"xstack: {renamed} kept on every desktop, called a tooltip or the like: given the pointer")
        if self._again:
            self._again = False
            self.soon()

    def _failed(self, why: str = "") -> None:
        """Said once: it would be said at every click."""
        if not self._told:
            self._told = True
            log(f"xstack: X's windows can't be put in order: {why or self._run.errorString()}")
