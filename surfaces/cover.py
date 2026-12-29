# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
Black over the screen, faded: the session opening out of black as its bowl swells, and going back to black as the
closing one plays (sounds/make.py, machine.py).

**Up at once.** A login's first thing is this, before the pages load, so what shows while Talaris comes up is black
rather than a desktop assembling itself; it fades as the opening sound plays (`reveal`). Never at a restart of the
surfaces, only once a session (machine.opening_due), and never left up: gone after `GIVE_UP_MS` whatever happens.

**Drawn, not a page.** A plain widget painted black at some opacity: there before any page could be.
"""

from __future__ import annotations

import os

from PySide6.QtCore import QEasingCurve, QObject, Qt, QTimer, QVariantAnimation, Signal
from PySide6.QtGui import QColor, QPainter
from PySide6.QtWidgets import QWidget

from layershell import KEYBOARD_NONE, OVERLAY, LayerSurface, full_screen
from views import log

#: The fade in, as long as the opening bowl's swell to its peak; the fade out, most of the closing sound.
OPEN_MS, CLOSE_MS = 3000, 3400
#: Black left up at a login no longer than this, the opening sound or not.
GIVE_UP_MS = 25_000
#: From the cover asked for to it being on screen: what waits for the black (the wallpaper) waits this much more.
DRAWN_MS = 300

#: The one cover, made by `make`.
current: "Cover | None" = None


class Cover(QWidget):
    #: (ms, to): faded to that much black (1 all, 0 none) over so long — from any thread (machine.py's are its own).
    _fade = Signal(int, float)

    def __init__(self) -> None:
        super().__init__()
        self.setWindowFlag(Qt.WindowType.FramelessWindowHint)
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground)
        self.black = 0.0
        self.surface = LayerSurface(self, "talaris-cover", nudge=False)
        self._anim = QVariantAnimation(self)
        self._anim.setEasingCurve(QEasingCurve.Type.InOutSine)
        self._anim.valueChanged.connect(self._paint)
        self._anim.finished.connect(self._done)
        self._fade.connect(self._start)
        self._give_up = QTimer(self)
        self._give_up.setSingleShot(True)
        self._give_up.timeout.connect(lambda: self._start(OPEN_MS, 0.0))

    def paintEvent(self, _event) -> None:  # noqa: N802 — Qt's
        p = QPainter(self)
        p.fillRect(self.rect(), QColor(0, 0, 0, round(255 * self.black)))

    def _paint(self, value) -> None:
        self.black = float(value)
        self.update()

    def _up(self) -> None:
        if not self.isVisible():
            self.surface.apply(full_screen(KEYBOARD_NONE, OVERLAY))

    def hold(self) -> None:
        """All black now, until `reveal` (or `GIVE_UP_MS`)."""
        self._anim.stop()
        self.black = 1.0
        self._up()
        self.update()
        self._give_up.start(GIVE_UP_MS)

    def _start(self, ms: int, to: float) -> None:
        if to > 0:
            self._up()
        elif not self.isVisible():
            return
        self._give_up.stop()
        self._anim.stop()
        self._anim.setDuration(ms)
        self._anim.setStartValue(self.black)
        self._anim.setEndValue(to)
        self._anim.start()

    def _done(self) -> None:
        # Clear again: taken away, so nothing lies over the screen.
        if self.black <= 0.001:
            self.hide()


def covered() -> None:
    """
    Said once a session (by the Hyprland instance, as machine.py's opening is): the black is over the screen, or there is
    to be none, so the wallpaper may be drawn. bin/talaris-wallpaper-wait holds hyprpaper until then.
    """
    who = os.environ.get("HYPRLAND_INSTANCE_SIGNATURE") or "session"
    try:
        open(os.path.join(os.environ.get("XDG_RUNTIME_DIR") or "/tmp", f"talaris-covered-{who}"), "w").close()
    except OSError as e:
        log(f"cover: not marked as up ({e})")


def make() -> Cover:
    global current
    current = Cover()
    return current


def reveal() -> None:
    """The session's opening: out of black as the bowl swells. Nothing if the cover is not up."""
    if current is not None:
        current._fade.emit(OPEN_MS, 0.0)


def close() -> None:
    """The session ending: to black as the closing sound plays."""
    if current is not None:
        log("cover: to black as the session closes")
        current._fade.emit(CLOSE_MS, 1.0)
