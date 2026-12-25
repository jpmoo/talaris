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

from PySide6.QtCore import QEvent, QObject, QTimer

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


class Evenly(QObject):
    """Keeps one window to such a size, whatever size it is given."""

    def __init__(self, window) -> None:
        super().__init__(window)
        self.window = window
        self.soon = QTimer(self, singleShot=True, interval=0)
        self.soon.timeout.connect(self.settle)
        window.installEventFilter(self)

    def eventFilter(self, watched, event) -> bool:  # noqa: N802 — Qt's name
        if watched is self.window and event.type() in (QEvent.Type.Resize, QEvent.Type.Show, QEvent.Type.DevicePixelRatioChange):
            self.soon.start()
        return False

    def settle(self) -> None:
        w = self.window
        screen = w.devicePixelRatioF() / QT_SCALE
        size = (even(w.width(), screen), even(w.height(), screen))
        if size != (w.width(), w.height()):
            w.resize(*size)
