# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
The carousel's sides: the part of the windows either side of the middle one that shows, made a place to press to
bring that window to the middle — and nothing more.

In the carousel a window takes the keys by a click (surfaces.py, follow_mouse 0). Hyprland gives the click that does
it to the window as well, so a press on a side window to bring it over also pressed whatever was under the pointer in
it: a button, a link, a message. So each side that shows a window has a strip over it here, a layer surface on the
top level (over the windows, under every panel, and clear of the bar and the dock, whose space it keeps out of):
transparent, ignoring the pointer passing over, and a click on it (on letting go) slides the carousel one window that way
(tiling.slide). The window comes to the middle untouched; once there, it is pressed as any window is.

Placed again a moment after anything moves: a window focused, opened or closed, a workspace gone to. None in Tiles,
none with a window fullscreen or floating in front, and none on a side with no window there.
"""

from __future__ import annotations

import json
import time

from PySide6.QtCore import QObject, Qt, QTimer
from PySide6.QtGui import QColor, QPainter
from PySide6.QtWidgets import QWidget

import hypr
import layershell
from layershell import ANCHOR_BOTTOM, ANCHOR_LEFT, ANCHOR_RIGHT, ANCHOR_TOP, KEYBOARD_NONE, QT_SCALE, TOP, LayerSurface, Placement

#: Narrower than this, a side is too little to be worth a strip (the gap round the middle window, a sliver).
LEAST = 12


#: Always there, and able to take the keys (a Shift-press on the dock needs them): not panels holding them.
_STANDING = frozenset(("talaris-bar", "talaris-dock"))


#: How long after a window is asked forward it is still the one the keys go to (seconds).
_LATELY = 3.0


def keys_for(active: str, here: int | None, clients: list[dict], asked: tuple[str, float], now: float) -> str:
    """
    Which window the keys go to as a panel goes: the one just asked forward (what the launcher brought: refused them
    while the launcher had them), else the one in use, else the last used of those here ("" for none).

    The one in use only if it is in front of you: gone to an empty desktop, Hyprland still names the window left behind,
    and the keys given to that one brought its desktop back (Home, empty, flipped straight back to Coding, 2026-12-24).
    """
    there = [c for c in clients if c.get("workspace", {}).get("id") == here and c.get("mapped", True) and not c.get("hidden")]
    if now - asked[1] < _LATELY and any(c.get("address") == asked[0] for c in there):
        return asked[0]
    if active and any(c.get("address") == active and (c in there or c.get("pinned") or
                      str(c.get("workspace", {}).get("name", "")).startswith("special")) for c in clients):
        return active
    there.sort(key=lambda c: c.get("focusHistoryID", 1 << 30))
    return there[0]["address"] if there else ""


class _Strip(QWidget):
    def __init__(self, way: int, slide) -> None:
        super().__init__()
        self.way, self.slide = way, slide
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground)
        self.setWindowFlags(Qt.WindowType.FramelessWindowHint)
        self.setCursor(Qt.CursorShape.PointingHandCursor)
        self.surface = LayerSurface(self, f"talaris-side-{'left' if way < 0 else 'right'}", nudge=False)
        self.width_now = 0

    def paintEvent(self, _e) -> None:  # noqa: N802 — Qt's name
        # All but invisible: drawn at all, so the compositor gives it the presses over it.
        p = QPainter(self)
        p.fillRect(self.rect(), QColor(0, 0, 0, 1))

    def mousePressEvent(self, e) -> None:  # noqa: N802 — Qt's name
        # Taken, so nothing below has it; the slide is on letting go, as a button's press is.
        e.accept()
        self._pressed = e.button() == Qt.MouseButton.LeftButton

    def mouseReleaseEvent(self, e) -> None:  # noqa: N802 — Qt's name
        e.accept()
        # Let go over the strip it was pressed on: brought over. Dragged off first: nothing, as a button does.
        if getattr(self, "_pressed", False) and e.button() == Qt.MouseButton.LeftButton and self.rect().contains(e.position().toPoint()):
            self.slide(self.way)
        self._pressed = False

    def place(self, width: int) -> None:
        if width == self.width_now:
            return
        self.width_now = width
        self.surface.placement = None
        if width <= 0:
            self.hide()
            return
        edge = ANCHOR_LEFT if self.way < 0 else ANCHOR_RIGHT
        # Its width set here: the layer surface sizes the widget only when given both sides, and the height is the
        # compositor's (top to bottom); left to Qt it was its default 640.
        self.setFixedWidth(width)
        self.resize(width, max(self.height(), 100))
        # Top to bottom of the space the windows have (exclusive 0: clear of the bar and the dock).
        self.surface.apply(Placement(TOP, edge | ANCHOR_TOP | ANCHOR_BOTTOM, width, 0, KEYBOARD_NONE, exclusive=0))


class Sides(QObject):
    def __init__(self, events, wanted, slide) -> None:
        super().__init__(events)
        self.wanted = wanted
        self.strips = {-1: _Strip(-1, slide), 1: _Strip(1, slide)}
        self._later = QTimer(self)
        self._later.setSingleShot(True)
        # After the carousel has slid (its animation): where the windows came to rest.
        self._later.setInterval(450)
        self._later.timeout.connect(self.place)
        for signal in (events.focus, events.opened, events.closed, events.workspace):
            signal.connect(lambda *_a: self._later.start())
        events.fullscreen.connect(lambda: self._later.start())
        events.layer.connect(self._layer)
        QTimer.singleShot(2000, self.place)

    def _layer(self, name: str, opened: bool) -> None:
        """
        A panel of Talaris's gone (the review, the dock's menu, the launcher): in the carousel, the keys given back to
        the window in the middle. Focus there is by a click (follow_mouse 0), and Hyprland, counting that window as the
        one with the keys all along, did not give them back on a click either: you could not type in it at all.
        Only for a surface that can take the keys: an effect drawn over the windows, or a notification, has none to give.
        """
        if opened or not layershell.takes_keys(name) or not self.wanted():
            return
        QTimer.singleShot(120, self._keys_back)

    def _keys_back(self) -> None:
        # Another panel still up and holding the keys (one closed as the next opened): left to it. Not asked of the
        # compositor, which lists every surface, keys or none, and one gone until it has faded: the effect a window
        # brought here is drawn in with (winfx.py) was taken for a panel, and the window never got the keys (2026-12-03).
        if layershell.keys_held(but=_STANDING):
            return
        try:
            if json.loads(hypr.ask("j/getoption general:layout") or "{}").get("str") != "scrolling":
                return
            w = json.loads(hypr.ask("j/activewindow") or "{}")
            here = json.loads(hypr.ask("j/activeworkspace") or "{}").get("id")
            clients = json.loads(hypr.ask("j/clients") or "[]")
        except ValueError:
            return
        address = keys_for(w.get("address", ""), here, clients, hypr.take_asked_forward(), time.monotonic())
        if address:
            hypr.keys_to(address)

    def passed(self, inside: bool) -> None:
        """
        The pointer on or off the bar or the dock. They take the keys while it is on them, and where focus follows the
        mouse the window has them again as it leaves; in the carousel nothing gave them back, and a click did not.
        """
        if not inside and self.wanted():
            QTimer.singleShot(120, self._keys_back)

    def soon(self) -> None:
        self._later.start()

    def _none(self) -> None:
        for s in self.strips.values():
            s.place(0)

    def place(self) -> None:
        if not self.wanted():
            self._none()
            return
        try:
            if json.loads(hypr.ask("j/getoption general:layout") or "{}").get("str") != "scrolling":
                self._none()
                return
            w = json.loads(hypr.ask("j/activewindow") or "{}")
            mons = json.loads(hypr.ask("j/monitors") or "[]")
            clients = json.loads(hypr.ask("j/clients") or "[]")
        except ValueError:
            return
        if not w or w.get("floating") or w.get("fullscreen"):
            self._none()
            return
        mon = next((m for m in mons if m.get("id") == w.get("monitor")), None)
        if not mon:
            self._none()
            return
        turned = int(mon.get("transform", 0)) % 2 == 1
        width = (mon["height"] if turned else mon["width"]) / (mon.get("scale") or 1)
        # Where the strips can be: inside what the edges reserve (the spacers, the bar, the dock), as layer surfaces are.
        held = (mon.get("reserved") or [0, 0, 0, 0]) + [0, 0, 0, 0]
        left_edge, right_edge = mon["x"] + held[0], mon["x"] + width - held[2]
        x0, x1 = w["at"][0], w["at"][0] + w["size"][0]
        others = [c for c in clients if c.get("workspace", {}).get("id") == w.get("workspace", {}).get("id")
                  and not c.get("floating") and c.get("address") != w.get("address") and c.get("mapped", True) and not c.get("hidden")]
        # A side's strip: where a window shows on that side, up to the middle window's edge.
        left = x0 - left_edge if any(c["at"][0] + c["size"][0] > left_edge and c["at"][0] < x0 for c in others) else 0
        right = right_edge - x1 if any(c["at"][0] < right_edge and c["at"][0] + c["size"][0] > x1 for c in others) else 0
        # A pixel short of the middle window, so no press meant for it is taken.
        to_qt = lambda px: int((px - 1) / QT_SCALE) if px >= LEAST else 0  # noqa: E731
        self.strips[-1].place(to_qt(left))
        self.strips[1].place(to_qt(right))
