# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
The canvas and the writing surface: up from the bar, as Morgan's
conversation and the calendar are.

**What were drawers** (until 2026-10-24) — panels that slid from an edge, with
handles, edge sensors and a desktop of their own when expanded — are now what
every bar item is (overlay.py): a panel centered over the dimmed screen, wider
than tall, away on a press off it; or, by its button, an ordinary window that
Hyprland tiles beside the rest.

The page is the drawers' own (`ui/drawer.html?drawer=…`), told it is a panel
by its state: mode `expanded` while out, with the insets that center it, and
`filed` once gone, so that the next time it arrives; loaded as a window
(`?window=1`), it fills the window.
"""

from __future__ import annotations

import json
import re

from PySide6.QtCore import Signal, Slot
from PySide6.QtWebEngineCore import QWebEngineProfile
from PySide6.QtWidgets import QApplication

import hypr
from config import DEFAULTS
from core import Bridge
from overlay import Overlay
from views import TYPE_MAX, TYPE_MIN, type_scale, zoom_of

#: A panel's share of the screen: wider than tall, as a desk is.
WIDE, TALL = 0.86, 0.80
#: …and no wider than this, in the page's pixels.
WIDEST = 1500



class DrawerBridge(Bridge):
    """The canvas's and the writing surface's bridge: the routes they and the canvas inside them use, and no others."""
    ROUTES = re.compile(
        r"^/(projects|entities|tasks|tags|mentionables|people/find)(/|$|\?)"
        r"|^/plugins/actions(\?|$)|^/plugins/links$|^/plugins/[a-z0-9-]+/actions/[a-z0-9-]+$"
        r"|^/files/[0-9a-f]{64}$|^/files/unbacked$|^/meaning(\?|$)"
        # Attach (attach.js): the Library read, and a file moved here or a shortcut made, as the picker asks.
        r"|^/files(\?|$)|^/files/(move|shortcut)$"
        # A daily page's badge: drafts from listening for that day, waiting for review (listen.py).
        r"|^/listenings\?day=\d{4}-\d\d-\d\d$"
        # A daily page's gut check (gutcheck.js): the day's, read and said.
        r"|^/gut\?from=\d{4}-\d\d-\d\d&to=\d{4}-\d\d-\d\d$|^/gut/\d{4}-\d\d-\d\d$"
        # The day's measures with the calendar's suggested effort (scores.ts): what the gauges draw.
        r"|^/health/days\?from=\d{4}-\d\d-\d\d&to=\d{4}-\d\d-\d\d$"
        # Recent (drawer.js): the pages or canvases written in last, in any project.
        r"|^/recent\?kind=(page|canvas)&limit=\d+$"
        # A musing's bubble (drawer.js), answered.
        r"|^/musings/mu_[0-9a-f]{16}$")

    #: What Morgan matched the page you are writing in to, as it is made: the bubble's.
    muse = Signal(str)

    @Slot(str)
    def openListening(self, ident: str) -> None:  # noqa: N802 — called from the page by this name
        """The daily page's badge: listening's review, on that draft (or all of them)."""
        self.owner.desktop.listen_panel.open_on(ident)

    @Slot(float, result=float)
    def typeSize(self, scale: float) -> float:  # noqa: N802 — called from the page by this name
        """Ctrl+= / Ctrl+- / Ctrl+0 on the page: its type at this scale, kept as Settings' size for it. Answers the scale kept."""
        scale = round(min(TYPE_MAX, max(TYPE_MIN, scale)), 2)
        desktop = self.owner.desktop
        # Back at the plain size is Medium again, as Settings says it.
        error = desktop.settings.apply({"text": {self.owner.NAME: "medium" if abs(scale - 1) < 0.001 else scale}})
        return type_scale(self.owner.NAME) if error else scale

    @Slot(bool)
    def zen(self, on: bool) -> None:
        """Zen, on or off: kept, so an autohiding bar or dock stays away meanwhile (surfaces.py, `in_zen`); and as a
        window, the window full screen too, or not. A panel already covers the screen."""
        owner = self.owner
        owner.zen = bool(on)
        owner.desktop.zen_changed()
        if not owner.windowed:
            return
        address = owner._address()
        found = hypr.client(address)
        if not found:
            return
        # Set, never toggled: a window maximized (Super+Shift+F, Hyprland's fullscreen 1) counted as fullscreen, so
        # zen let it be and the bar stayed, and leaving zen toggled it the wrong way. In zen it is fully fullscreen (2);
        # out of it, as it was before.
        now = int(found.get("fullscreen") or 0)
        if on:
            if owner.zen_was is None:
                owner.zen_was = now
            want = 2
        else:
            want = owner.zen_was if owner.zen_was is not None else 0
            owner.zen_was = None
        if now != want:
            hypr.ask(f"/dispatch focuswindow address:{address}")
            hypr.ask(f"/dispatch fullscreenstate {want} -1")

class Workspace(Overlay):
    def __init__(self, name: str, profile: QWebEngineProfile, desktop) -> None:
        self.NAME = name
        self.TITLE = {"canvas": "Canvas", "writing": "Notes"}.get(name, name.title())
        super().__init__(profile, desktop, f"talaris-ui://ui/drawer.html?drawer={name}", DrawerBridge(None, None))
        #: In zen (the page or the canvas alone, full screen): an autohiding bar or dock is not brought out.
        self.zen = False
        #: As a window, its fullscreen before zen (Hyprland's 0, 1 or 2), to go back to after.
        self.zen_was: int | None = None
        self.bridge.owner = self
        self.bridge.setParent(self)

    @property
    def IDLE_MS(self) -> int:  # noqa: N802 — read as the class constant it overrides
        return int(self.desktop.config.get("idleSeconds", DEFAULTS["idleSeconds"])) * 1000

    def _insets(self) -> dict:
        """Where the panel sits in the surface, in the page's pixels: centered, wide, and shorter than the screen."""
        screen = QApplication.primaryScreen().geometry()
        z = zoom_of("interface") or 1
        w, h = screen.width() / z, screen.height() / z
        pw, ph = min(WIDEST, w * WIDE), h * TALL
        x, y = round((w - pw) / 2, 1), round((h - ph) / 2, 1)
        return {"top": y, "bottom": y, "left": x, "right": x}

    def describe(self) -> dict:
        return {
            **super().describe(),
            "drawer": self.NAME,
            "edge": "top",
            "mode": "expanded" if self.up else "filed",
            "project": self.desktop.project,
            "look": self.desktop.config["panels"],
            "typeScale": type_scale(self.NAME),
            "insets": self._insets(),
        }

    def opened(self) -> None:
        self.desktop.bar.changed()

    def closed(self) -> None:
        self.zen = False
        self.zen_was = None
        self.desktop.bar.changed()

    def mused(self, muse: dict) -> None:
        """A musing made while this panel is over the bar: said above it (live.py)."""
        self.bridge.muse.emit(json.dumps(muse))

    def show_target(self, target: dict) -> None:
        """Open on one canvas or one page (the launcher asked)."""
        if not self.is_open:
            self.open()
        elif self.windowed:
            self.focus_window()
        self.bridge.show.emit(json.dumps(target))

