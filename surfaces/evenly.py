# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
A page in a window of its own, kept to a size that comes out even on the screen.

Qt draws a window QT_SCALE_FACTOR times its size, and the compositor shows that
at the monitor's scale. Each rounds, and at 1.25 and 1.25 they disagree by a
pixel at about four widths in ten: a window 1512 across was drawn 1891 pixels
wide and shown in 1890, and the one left out was a column down its middle —
whatever letters stood on it came out thin (Notes, 2026-12-18). A window given
such a size takes the nearest smaller one that does not; the compositor carries
its edge across the pixel or two left over.
"""
from __future__ import annotations

import math
import os

from PySide6.QtCore import QEvent, QObject

QT_SCALE = float(os.environ.get("QT_SCALE_FACTOR") or 1)


def near(x: float) -> int:
    """Rounded as Qt rounds: a half up."""
    return math.floor(x + 0.5)


def even(units: int, screen: float, qt: float = QT_SCALE) -> int:
    """The longest length up to `units` drawn at as many pixels as it is shown in, at the monitor's scale `screen`."""
    for u in range(units, max(units - 16, 0), -1):
        shown = near(u * qt)
        # Never past the room it was given: a part unit over is squeezed as well.
        if shown <= u * qt + 1e-6 and near(u * qt * screen) == near(shown * screen):
            return u
    return units


def even_up(units: int, screen: float, qt: float = QT_SCALE) -> int:
    """The shortest such length from `units` on: for what is sized by what is in it, which a shorter one would cut."""
    return next((u for u in range(units, units + 16) if even(u, screen, qt) == u), units)


class Evenly(QObject):
    """
    Keeps one window to such a size, whatever size it is given. A size that is not is answered at once with one that
    is, and kept from the window's page, which is laid out once: told of both, it was laid out twice at every size the
    compositor gave (and it gives one at each change of focus).
    """

    def __init__(self, window) -> None:
        super().__init__(window)
        self.window = window
        # Heard at the native window, before the widget is given the size: the widget lays its page out before any
        # filter on it is asked. Made here, that there is one to listen to.
        window.winId()
        self.native = window.windowHandle()
        self.settling = False
        self.native.installEventFilter(self)

    def eventFilter(self, watched, event) -> bool:  # noqa: N802 — Qt's name
        if watched is self.native and event.type() == QEvent.Type.Resize and not self.settling:
            return self.settle()
        return False

    def settle(self) -> bool:
        """The window made such a size; whether it was not one."""
        w = self.native
        screen = self.window.devicePixelRatioF() / QT_SCALE
        size = (even(w.width(), screen), even(w.height(), screen))
        if size == (w.width(), w.height()):
            return False
        self.settling = True
        try:
            w.resize(*size)
        finally:
            self.settling = False
        return True
