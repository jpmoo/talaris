# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
The screen off while Morgan Appliance Mode is left alone (appliance.py): never, at night, or after ten minutes
with nothing done — chosen on its status page. hypridle does not do it there: the mode counts as in use, and the screen must
come back for her wake word and a timer as well as for a hand.

Back on with a touch (heard from the touchscreen itself, gestures.py), a key or the mouse (its page says so), "Hey
Morgan", anything she does, a timer come due, and the mode ending. Never off with a timer due within the hour.
"""

from __future__ import annotations

import os
import time

from PySide6.QtCore import QObject, QProcess, QTimer, Signal

import hypr
from power import backlight_off
from views import log

CHOICES = ("never", "night", "idle")
#: Night is from ten until seven; then the clock is left this long before the screen goes. By "idle", ten
#: minutes from the last touch: the clock comes forty seconds after it (ui/appliance.js, `REST`).
NIGHT, NIGHT_AFTER_S, IDLE_AFTER_S = (22, 7), 120, 560
LOOK_MS = 15_000
TIMER_SOON_S = 3600
#: There while the screen is off by this: a Talaris that ended so puts it back on as it starts again.
MARK = os.path.join(os.environ.get("XDG_RUNTIME_DIR", "/tmp"), "talaris-screen-off")


def wanted(how: str, rested: float, hour: int, timer_in: float | None) -> bool:
    """Whether the screen should be off: how it is set, how long the clock has been up (s), the hour, the next timer (s)."""
    if timer_in is not None and timer_in < TIMER_SOON_S:
        return False
    if how == "idle":
        return rested >= IDLE_AFTER_S
    return how == "night" and rested >= NIGHT_AFTER_S and (hour >= NIGHT[0] or hour < NIGHT[1])


class Darkness(QObject):
    changed = Signal()

    def __init__(self, desktop, how) -> None:
        super().__init__(desktop)
        self.desktop = desktop
        self.how = how
        self.dark = False
        self._light = False  # put out by its backlight, and so put back
        self._since: float | None = None  # when the clock came
        self._look = QTimer(self)
        self._look.setInterval(LOOK_MS)
        self._look.timeout.connect(self.look)
        if os.path.exists(MARK):
            self._on(backlight_off(desktop.config["power"]))

    def resting(self, on: bool) -> None:
        """Its page: the clock up, or something done."""
        if on:
            if self._since is None:
                self._since = time.monotonic()
            self._look.start()
        else:
            self.wake()
            self._look.stop()
            self._since = None

    def wake(self) -> None:
        """Something done: on, and the wait begun again."""
        if self._since is not None:
            self._since = time.monotonic()
        self._set(False)

    def look(self) -> None:
        if self._since is None:
            return
        soon = [t["at"] / 1000 - time.time() for t in self.desktop.bar.timers if t.get("at")]
        self._set(wanted(self.how(), time.monotonic() - self._since, time.localtime().tm_hour, min(soon) if soon else None))

    def _set(self, dark: bool) -> None:
        if dark == self.dark:
            return
        self.dark = dark
        if dark:
            with open(MARK, "w", encoding="utf-8"):
                pass
            self._light = backlight_off(self.desktop.config["power"])
            if self._light:
                self.desktop.autobright.dimming(True)
                QProcess.startDetached("brightnessctl", ["-q", "-s", "set", "0"])
            else:
                hypr.ask("/dispatch dpms off")
        else:
            self._on(self._light)
        log(f"appliance: screen {'off' if dark else 'on'}")
        self.changed.emit()

    def _on(self, light: bool) -> None:
        if light:
            QProcess.startDetached("brightnessctl", ["-q", "-r"])
            if getattr(self.desktop, "autobright", None) is not None:
                self.desktop.autobright.dimming(False)
        else:
            hypr.ask("/dispatch dpms on")
        try:
            os.remove(MARK)
        except OSError:
            pass
