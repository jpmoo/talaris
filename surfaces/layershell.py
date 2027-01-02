# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
A window as a wlr-layer-shell surface, through LayerShellQt.

LayerShellQt has a C++ API and no Python bindings, so `Window::get(QWindow*)`
is called through ctypes and everything else is set through the Qt property
system on the object it returns. What the spike learned, and this follows:

- **Per window, before it is first shown** (layer-shell-qt 6): the widget's
  native window made (`winId()`), then `get()`, then the properties set, then
  shown. That window is a layer surface; every other window of the process is
  an ordinary one, which Hyprland tiles — how a panel becomes a window
  (overlay.py). The spike's first finding, that one window of an ordinary
  process fell back to an ordinary window, was `get()` called before the
  native window existed: an orphan the surface never read. Until 2026-10-24
  the whole process ran with `QT_WAYLAND_SHELL_INTEGRATION=layer-shell` instead.
- **A layer, a size or an anchor change needs a new surface.** Setting them on
  a live one did nothing, so `apply` always ends in a hide and show. The page
  inside keeps its state across it.
"""

from __future__ import annotations

import ctypes
import weakref
import dataclasses
import json
import math
import os
from dataclasses import dataclass

import shiboken6
from PySide6.QtCore import QEvent, QMargins, QObject, QTimer
from PySide6.QtWidgets import QApplication, QWidget

import hypr
from evenly import even_up

_LIB = ctypes.CDLL("libLayerShellQtInterface.so.6")
_get = _LIB._ZN12LayerShellQt6Window3getEP7QWindow
_get.restype = ctypes.c_void_p
_get.argtypes = [ctypes.c_void_p]

# Enum values from LayerShellQt's window.h.
BACKGROUND, BOTTOM, TOP, OVERLAY = 0, 1, 2, 3
ANCHOR_TOP, ANCHOR_BOTTOM, ANCHOR_LEFT, ANCHOR_RIGHT = 1, 2, 4, 8
KEYBOARD_NONE, KEYBOARD_EXCLUSIVE, KEYBOARD_ON_DEMAND = 0, 1, 2

# Qt draws every surface QT_SCALE_FACTOR times larger than its size in Qt's
# units, but hands the exclusive zone to the compositor as given. At 1.25 the
# 34px bar was drawn 43px tall and reserved 34, so windows ran under it.
QT_SCALE = float(os.environ.get("QT_SCALE_FACTOR") or 1)


def to_compositor(px: float) -> int:
    """A length in Qt's units, as the compositor measures it — rounded up, as Qt draws a part pixel whole."""
    return math.ceil(px * QT_SCALE - 1e-9)


def whole(units: int) -> int:
    """
    The nearest length to `units` that lands on whole pixels all the way to the
    screen. Qt draws a surface QT_SCALE_FACTOR times its size, and the
    compositor shows that at the monitor's scale; at 1.25 and 1.25 the bar's
    49 units were 61.25 and then 76.56 pixels, and the bar came out squeezed
    from top to bottom — every bottom edge on it fainter than its top. 48 is
    60 and then 75.
    """
    import json

    import hypr
    try:
        monitors = json.loads(hypr.ask("j/monitors") or "[]")
        scale = next((m["scale"] for m in monitors if m.get("focused")), monitors[0]["scale"] if monitors else 1)
    except (ValueError, KeyError, IndexError):
        scale = 1
    whole_at = lambda q, f: abs(q * f - round(q * f)) < 1e-6  # noqa: E731
    step = next((q for q in range(1, 65) if whole_at(q, QT_SCALE) and whole_at(q, QT_SCALE * scale)), 1)
    return max(step, round(units / step) * step)


EDGE_ANCHOR = {"top": ANCHOR_TOP, "bottom": ANCHOR_BOTTOM, "left": ANCHOR_LEFT, "right": ANCHOR_RIGHT}
# The two edges a surface stretches between when it runs along an edge.
EDGE_SPAN = {
    "left": ANCHOR_TOP | ANCHOR_BOTTOM,
    "right": ANCHOR_TOP | ANCHOR_BOTTOM,
    "top": ANCHOR_LEFT | ANCHOR_RIGHT,
    "bottom": ANCHOR_LEFT | ANCHOR_RIGHT,
}


@dataclass(frozen=True)
class Placement:
    """Where a surface is: everything about it that takes a new surface to change."""

    layer: int
    anchors: int
    width: int
    height: int
    keyboard: int = KEYBOARD_NONE
    # -1 asks other surfaces' exclusive zones to be ignored; 0 respects them
    # (a drawer stays clear of the bar); a positive number reserves space.
    exclusive: int = 0
    # Distance from the anchored edges (left, top, right, bottom), in Qt's
    # units: how a menu is put just above the dock item it belongs to.
    margins: tuple[int, int, int, int] = (0, 0, 0, 0)


def _reserved() -> tuple[float, float, float, float]:
    """What the bar and the dock hold back on the focused screen (left, top, right, bottom), in Qt's units."""
    try:
        mons = json.loads(hypr.ask("j/monitors") or "[]")
        mon = next((m for m in mons if m.get("focused")), mons[0] if mons else None)
        r = (mon or {}).get("reserved", [0, 0, 0, 0])
        return (r[0] / QT_SCALE, r[1] / QT_SCALE, r[2] / QT_SCALE, r[3] / QT_SCALE)
    except (OSError, ValueError, TypeError, IndexError):
        return (0, 0, 0, 0)


#: Room kept around a surface made smaller to fit, so it is not drawn against the screen's edges.
FIT_GAP = 8


#: The on-screen keyboard's height while it is up (keyboard.py), in the compositor's pixels: panels keep clear of it.
_keyboard = 0
#: Every surface, to be placed again when the keyboard comes or goes.
_surfaces: "weakref.WeakSet[LayerSurface]" = weakref.WeakSet()


def set_keyboard(height: int) -> None:
    """The on-screen keyboard up (its height) or away (0): every panel out placed again, clear of it."""
    global _keyboard
    if height == _keyboard:
        return
    _keyboard = height
    for surface in list(_surfaces):
        if surface.asked is not None and surface.placement is not None and surface.widget.isVisible():
            surface.reflow()


def rescreen() -> int:
    """
    The screens changed (one plugged in or taken away, the built-in one turned off for it): every surface that was up
    made anew on the screen Qt now calls primary. A screen gone takes its surfaces with it — Qt moves their windows
    to a placeholder with no output, and nothing brings them back — so the bar and the dock were lost until a restart
    (2026-11-20, HDMI). Answers how many were made again.
    """
    screen = QApplication.primaryScreen()
    if screen is None:
        return 0
    n = 0
    for surface in list(_surfaces):
        if surface.asked is None or surface.placement is None:
            continue
        handle = surface.widget.windowHandle()
        if handle is not None and handle.screen() is not screen:
            surface.widget.hide()
            handle.setScreen(screen)
        surface.placement = None
        surface.apply(surface.asked)
        n += 1
    return n


def fitted(placement: Placement) -> Placement:
    """
    No larger than the screen it is on. Sizes are fixed lengths times the
    area's text size (views.zoom), and on a small screen at Extra large a
    panel ran off the bottom: it is made as large as there is room for, and
    its page scrolls. Room is the screen less the surface's margins, and less
    what the bar and the dock hold back when it keeps clear of them
    (`exclusive` 0).
    """
    if not (placement.width and placement.height):
        return placement
    screen = QApplication.primaryScreen()
    if screen is None:
        return placement
    g = screen.geometry()
    left, top, right, bottom = placement.margins
    rl, rt, rr, rb = _reserved() if placement.exclusive == 0 else (0, 0, 0, 0)
    room_w = int(g.width() - left - right - rl - rr - FIT_GAP * 2)
    room_h = int(g.height() - top - bottom - rt - rb - FIT_GAP * 2)
    w, h = min(placement.width, max(room_w, 200)), min(placement.height, max(room_h, 200))
    if (w, h) == (placement.width, placement.height):
        return placement
    return dataclasses.replace(placement, width=w, height=h)


def clear_of_keyboard(placement: Placement) -> Placement:
    """
    A panel — on the overlay level, taking keys — kept above the on-screen keyboard while it is up: anchored to the
    bottom, it stops at the keyboard's top; floating in the middle, it is placed in the middle of what is left.
    What takes no keys (the corners, the dim) is left where it is.
    """
    room = _keyboard / QT_SCALE
    # What covers the screen top to bottom — a panel's dim, a popup's catcher — stops there too, keys or none, and
    # on whatever level it is: the dim is on `top`, beside the keyboard, and over it took the taps meant for it,
    # which put the panel away (2026-11-14). The corners and the like are left where they are.
    tall = bool(placement.anchors & ANCHOR_TOP and placement.anchors & ANCHOR_BOTTOM)
    if not room or (not tall and (placement.layer != OVERLAY or placement.keyboard == KEYBOARD_NONE)):
        return placement
    left, top, right, bottom = placement.margins
    if placement.anchors & ANCHOR_BOTTOM:
        return dataclasses.replace(placement, margins=(left, top, right, int(bottom + room)))
    screen = QApplication.primaryScreen()
    if screen is None or not placement.height:
        return placement
    if placement.anchors & ANCHOR_TOP:
        # Hung from the top (Morgan's conversation): no longer than reaches the keyboard. Its lower part over the
        # keyboard took the taps on it as a press off the panel, and put it away.
        free = screen.geometry().height() - room - top - FIT_GAP
        h = min(placement.height, max(int(free), 200))
        return placement if h == placement.height else dataclasses.replace(placement, height=h)
    free = screen.geometry().height() - room
    h = min(placement.height, max(int(free - FIT_GAP * 2), 200))
    return dataclasses.replace(placement, anchors=placement.anchors | ANCHOR_TOP, height=h,
                               margins=(left, int(max(FIT_GAP, (free - h) / 2)), right, bottom))


def full_screen(keyboard: int = KEYBOARD_NONE, layer: int = OVERLAY, exclusive: int = -1) -> Placement:
    """
    Over the whole screen, anchored to every edge: a panel and its dim, the
    launcher, a clear layer that hears a press off a dropdown. By default over
    the bar and the dock too (`exclusive` -1); 0 keeps clear of what they reserve.
    """
    screen = QApplication.primaryScreen().geometry()
    return Placement(layer, ANCHOR_TOP | ANCHOR_BOTTOM | ANCHOR_LEFT | ANCHOR_RIGHT,
                     screen.width(), screen.height(), keyboard, exclusive=exclusive)


class _Exposed(QObject):
    """Hears the compositor put a surface on screen (Qt's expose), and gives the pointer back then."""

    def eventFilter(self, watched, event) -> bool:  # noqa: N802 — Qt's name
        if event.type() == QEvent.Type.Expose and watched.isExposed():
            # Again later too: the first time, the page inside may not have
            # drawn yet, and a page that has not drawn does not set its cursor.
            # Each looks where the pointer is then, so a moving one is not pulled back.
            for ms in (20, 300, 700):
                QTimer.singleShot(ms, hypr.refocus_pointer)
        return False


def origin_of(widget: QWidget) -> tuple[float, float] | None:
    """Where a surface's widget is on the screen, in Qt's pixels, from the edges it holds to; None if not placed."""
    for surface in list(_surfaces):
        if surface.widget is widget:
            return surface.origin()
    return None


def takes_keys(scope: str) -> bool | None:
    """Whether the surface of this name, as last placed, can take the keys; None if none here goes by it."""
    found = [s for s in list(_surfaces) if s.scope == scope and s.asked is not None]
    return any(s.asked.keyboard != KEYBOARD_NONE for s in found) if found else None


def keys_held(but: frozenset[str] = frozenset()) -> bool:
    """
    Whether a surface that can take the keys is up now, leaving out those named in `but`. Told from the surfaces
    themselves: the compositor lists one that is gone until it has faded.
    """
    return any(s.placement is not None and s.placement.keyboard != KEYBOARD_NONE and s.widget.isVisible()
               for s in list(_surfaces) if s.scope not in but)


#: How long the compositor is given to hear that the keys were let go of (`keys_let_go`).
LET_GO_MS = 80


def keys_let_go(then) -> None:
    """
    `then` done with no panel holding the keyboard to itself: each that is lets go of it, and `then` follows once the
    compositor has heard; at once, if none is. For whatever a panel's choice does that goes to another desktop.

    While a surface has the keyboard to itself Hyprland moves its focus nowhere, so the window in use on the desktop
    left behind stayed the one it knew; and as the panel's surface went, Hyprland focused that window again — and
    brought its desktop back, a fifth of a second after it was left (an empty Home flipped to Coding, 2026-12-24).
    """
    held = [s for s in list(_surfaces) if s.placement is not None and s.placement.keyboard == KEYBOARD_EXCLUSIVE and s.widget.isVisible()]
    for s in held:
        s.let_go_keys()
    if held:
        QTimer.singleShot(LET_GO_MS, then)
    else:
        then()


def evened(placement: Placement) -> Placement:
    """
    A size that comes out even on the screen (evenly.py), a unit or three larger: the popup under the bell, 299 across,
    was drawn 468 pixels wide and shown in 467, and an "n" on the column left out had one thin leg (2027-01-02). What
    is stretched between two edges has the screen's size, and is left at it.
    """
    screen = QApplication.primaryScreen()
    if screen is None:
        return placement
    scale, a = screen.devicePixelRatio() / QT_SCALE, placement.anchors
    w, h = placement.width, placement.height
    if w and not (a & ANCHOR_LEFT and a & ANCHOR_RIGHT):
        w = even_up(w, scale)
    if h and not (a & ANCHOR_TOP and a & ANCHOR_BOTTOM):
        h = even_up(h, scale)
    return placement if (w, h) == (placement.width, placement.height) else dataclasses.replace(placement, width=w, height=h)


class LayerSurface:
    """One widget, drawn as a layer surface, re-placed on demand."""

    def __init__(self, widget: QWidget, scope: str, nudge: bool = True) -> None:
        self.widget = widget
        self.scope = scope
        # A page that says when it has drawn (a panel's) gives the pointer back
        # then (core.Bridge.drawn): nudged before, it answered with an arrow.
        self.nudge = nudge
        self._window: QObject | None = None
        self._exposed = None
        self.placement: Placement | None = None
        #: The placement asked for, before it is fitted to the screen and kept clear of the keyboard.
        self.asked: Placement | None = None
        _surfaces.add(self)

    def forget(self) -> None:
        """Its widget is about to be let go of (a panel's page unloaded, overlay.py): never placed or re-placed again."""
        _surfaces.discard(self)
        self._window = None
        self._exposed = None
        self.placement = None

    def let_go_keys(self) -> None:
        """The keyboard no longer its own, where it stands; put anywhere again (`apply`), it is as that asks."""
        self._attach().setProperty("keyboardInteractivity", KEYBOARD_NONE)
        self.placement = dataclasses.replace(self.placement, keyboard=KEYBOARD_NONE)
        # Heard by the compositor with the surface's next frame: one asked for.
        self.widget.update()

    def _attach(self) -> QObject:
        if self._window is None:
            ptr = _get(shiboken6.getCppPointer(self.widget.windowHandle())[0])
            self._window = shiboken6.wrapInstance(ptr, QObject)
        return self._window

    def origin(self) -> tuple[float, float] | None:
        """Its top-left on the screen, in Qt's pixels: placed at the edges it holds to, or centered between them."""
        placed = self.placement
        screen = QApplication.primaryScreen()
        if placed is None or screen is None:
            return None
        g = screen.geometry()
        ml, mt, mr, mb = placed.margins
        w, h = self.widget.width(), self.widget.height()
        a = placed.anchors
        if a & ANCHOR_LEFT:
            x = ml
        elif a & ANCHOR_RIGHT:
            x = g.width() - mr - w
        else:
            x = (g.width() - w) / 2
        if a & ANCHOR_TOP:
            y = mt
        elif a & ANCHOR_BOTTOM:
            y = g.height() - mb - h
        else:
            y = (g.height() - h) / 2
        return (x, y)

    def reflow(self) -> None:
        """
        Placed again where it is, the keyboard come or gone: its edges and size changed on the surface as it stands.
        Made anew (`apply`), each was a new surface — the field in it lost its focus, which sent the keyboard away,
        which placed them all again, and back: everything blinked, and at last went (2026-11-14).
        """
        if self.asked is None or self.placement is None:
            return
        placement = evened(clear_of_keyboard(fitted(self.asked)))
        if placement == self.placement:
            return
        if (placement.layer, placement.keyboard) != (self.placement.layer, self.placement.keyboard):
            self.placement = None
            self.apply(self.asked)
            return
        window = self._attach()
        window.setProperty("anchors", placement.anchors)
        window.setProperty("margins", QMargins(*(to_compositor(m) for m in placement.margins)))
        window.setProperty("exclusionZone", to_compositor(placement.exclusive) if placement.exclusive > 0 else placement.exclusive)
        if placement.width and placement.height:
            self.widget.resize(placement.width, placement.height)
        self.placement = placement

    def apply(self, placement: Placement) -> None:
        """Put the surface where `placement` says, by making it anew there."""
        self.asked = placement
        placement = evened(clear_of_keyboard(fitted(placement)))
        if placement == self.placement and self.widget.isVisible():
            return
        # Sized before it is shown, so the compositor is never handed Qt's
        # 640×480 default for a frame before the real size arrives.
        if placement.width and placement.height:
            self.widget.resize(placement.width, placement.height)
        # The native window first, and layer-shell attached to it, before it is ever shown.
        self.widget.winId()
        window = self._attach()
        window.setProperty("scope", self.scope)
        window.setProperty("layer", placement.layer)
        window.setProperty("anchors", placement.anchors)
        window.setProperty("keyboardInteractivity", placement.keyboard)
        window.setProperty("margins", QMargins(*(to_compositor(m) for m in placement.margins)))
        window.setProperty("exclusionZone", to_compositor(placement.exclusive) if placement.exclusive > 0 else placement.exclusive)
        self.widget.hide()
        self.widget.show()
        self.placement = placement
        # Hyprland let go of the pointer when this appeared; it is given back
        # (hypr.py) once the compositor has put the surface on screen — which
        # the first time, a page and its drawing made, takes longer than any
        # guess — heard as Qt's expose.
        if self._exposed is None and self.nudge:
            self._exposed = _Exposed(self.widget)
            self.widget.windowHandle().installEventFilter(self._exposed)
