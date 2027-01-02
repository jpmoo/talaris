# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
Morgan Appliance Mode left alone (appliance.py): dimmed, as long after the last thing done as Talaris's own power settings
would put the screen off (power.py: "screen off", plugged in or on battery). It is not put off there: its page goes on
with what it shows, in a dim color on black (ui/appliance.js), a clock to be seen at night. hypridle does nothing
meanwhile: the mode counts as in use.

Lit again by a touch (heard from the touchscreen itself, gestures.py), a key or the mouse (its page says so), "Hey
Morgan", anything she does, a timer come due, and the mode ending.
"""

from __future__ import annotations

import time

from PySide6.QtCore import QObject, QTimer, Signal

from views import log

LOOK_MS = 5_000


def wanted(after: int, idle: float) -> bool:
    """Whether it should be dim: after how long (s; 0, never), and how long nothing has been done."""
    return after > 0 and idle >= after


class Darkness(QObject):
    changed = Signal()

    def __init__(self, desktop, after) -> None:
        super().__init__(desktop)
        self.after = after
        self.dark = False
        self._since: float | None = None  # when something was last done; None, the mode not up
        self._look = QTimer(self)
        self._look.setInterval(LOOK_MS)
        self._look.timeout.connect(self.look)

    def start(self) -> None:
        self._since = time.monotonic()
        self._look.start()

    def stop(self) -> None:
        self.wake()
        self._look.stop()
        self._since = None

    def wake(self) -> None:
        """Something done: lit, and the wait begun again."""
        if self._since is not None:
            self._since = time.monotonic()
        self._set(False)

    def look(self) -> None:
        if self._since is not None:
            self._set(wanted(self.after(), time.monotonic() - self._since))

    def _set(self, dark: bool) -> None:
        if dark == self.dark:
            return
        self.dark = dark
        log(f"appliance: {'dimmed' if dark else 'lit'}")
        self.changed.emit()
