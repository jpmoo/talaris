# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
The desktop at rest, while Morgan Appliance Mode covers it (appliance.py).

- **Pages nobody sees.** The bar, the dock and the desktop's widgets stay made, so leaving the mode shows them at once,
  but are told they are hidden: Chromium draws nothing for them and slows their clocks. The panels' pages are let go
  of a minute in (time for one just put away to finish saving) and are made again when next opened, as the heavier
  ones always are (overlay.py, `_unload`).
- **Readings for the bar and the widgets** stop, and are read afresh on the way back.
- **The core** puts off what runs by itself (its rest.ts): files read for search, conversations and linked folders
  looked at; and it syncs every ten minutes. Told again every few minutes, since there it lapses.

Left alone: Morgan, notifications (still listed), calendars, the clipboard's watch and the keyboard, which cost next
to nothing waiting.
"""

from __future__ import annotations

import json
import threading

from PySide6.QtCore import QObject, QTimer

import core
from views import log

UNLOAD_MS = 60_000
#: Well within how long one saying lasts in the core (rest.ts, `LASTS_MS`).
AGAIN_MS = 5 * 60_000


class Resting(QObject):
    def __init__(self, desktop) -> None:
        super().__init__(desktop)
        self.desktop = desktop
        self.on = False
        self._stopped: list[QTimer] = []
        self._unload = QTimer(self)
        self._unload.setSingleShot(True)
        self._unload.setInterval(UNLOAD_MS)
        self._unload.timeout.connect(self.let_go)
        self._again = QTimer(self)
        self._again.setInterval(AGAIN_MS)
        self._again.timeout.connect(self._still)
        # Ended in the mode, and started again out of it: the core is not left at rest until that lapses.
        self._tell(False)

    def _tell(self, on: bool) -> None:
        threading.Thread(target=lambda: core.call("POST", "/rest", json.dumps({"on": on}), timeout=5), daemon=True).start()

    def _under(self) -> list:
        d = self.desktop
        return [d.bar.view, d.dock.view, d.desk.view]

    def _timers(self) -> list[QTimer]:
        d = self.desktop
        info, data = d.bar.info, d.desk.data
        return [d.machine._timer, d.bar._health_poll, d.bar._fitness_poll, info._sample, info._due, info._sky, info._updates,
                data._timer, data._weather_timer, d.fullscreen._watch, d.updates._timer, d.musings._step, d.activity._look]

    def start(self) -> None:
        if self.on:
            return
        self.on = True
        self._stopped = []
        self._quiet()
        self._unload.start()
        self._again.start()
        self._tell(True)
        log(f"resting: {len(self._stopped)} readings stopped")

    def _quiet(self) -> None:
        """Again now and then: begun as Talaris starts, some of these begin only after (updates.py), or are shown again."""
        for t in self._timers():
            if t.isActive():
                t.stop()
                if t not in self._stopped:
                    self._stopped.append(t)
        for view in self._under():
            view.page().setVisible(False)

    def _still(self) -> None:
        self._quiet()
        self._tell(True)

    def _panels(self) -> list:
        return [self.desktop.launcher, self.desktop.settings, *self.desktop.overlays()]

    def let_go(self) -> None:
        """The panels' pages let go of: not those of a meeting being listened to, nor New, which may hold words not yet kept."""
        d = self.desktop
        keep = {d.new, d.shot} | ({d.listen_panel, d.meeting} if d.listener.up else set())
        self._quiet()
        for panel in self._panels():
            if panel not in keep:
                panel._unload()

    def stop(self) -> None:
        if not self.on:
            return
        self.on = False
        self._unload.stop()
        self._again.stop()
        for view in self._under():
            # One that hides until its edge is touched is still away.
            view.page().setVisible(view.isVisible())
        for t in self._stopped:
            t.start()
        self._stopped = []
        self._tell(False)
        d = self.desktop
        d.machine.refresh()
        d.bar.read_fitness()
        d.bar.info.configured()
        d.bar.info.sample()
        d.bar.info.read_due()
        d.desk.data.read_all()
        d.fullscreen.check()
        QTimer.singleShot(1500, self._made_again)
        log("resting: over")

    def _made_again(self) -> None:
        """The panels kept ready for opening at once, ready again, a moment after the desktop is back."""
        for panel in self._panels():
            if not self.on and not panel.LAZY and panel._view is None:
                panel._make()
