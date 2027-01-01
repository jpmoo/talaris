# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
The keys that close, while a panel is out: they close the panel, never the window under it.

A panel is a layer, not a window, so Hyprland's `killactive` passes it by and
closes the program beneath (Super+Q with Tasks out closed the browser). While
anything is out, whichever keys the person has on `killactive` are Talaris's;
the moment nothing is, they are given back exactly as they were. Held only
then, so closing a window never waits on Talaris, or on it running at all.

Escape is each page's own — the innermost thing first, then the panel — and is
held here only while a panel is out and the keyboard is elsewhere (on the
window beneath), where the page would never hear it.
"""
from __future__ import annotations

import json
import os

from PySide6.QtCore import QObject, QTimer
from PySide6.QtGui import QGuiApplication

import hypr
from views import log

LAUNCHER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "talaris-surfaces")
MODS = ((64, "SUPER"), (1, "SHIFT"), (4, "CTRL"), (8, "ALT"))
FLAGS = (("locked", "l"), ("release", "r"), ("repeat", "e"), ("non_consuming", "n"))
#: Talaris not running (a crash with a panel out left the key here): the key does what it always did.
CLOSE = f"{LAUNCHER} --put-away || hyprctl dispatch killactive"
#: Spelled unlike a scrolling screenshot's ", Escape" (screenshot.py): Hyprland lets go of a bind only as it was
#: spelled, so neither takes the other's away.
ESCAPE = ", ESCAPE"


def closers(binds: list) -> list[tuple[str, str]]:
    """The keys that close a window, as (keys, flags). One of Talaris's left by a crash counts: it was one."""
    found = []
    for b in binds:
        ours = b.get("dispatcher") == "exec" and "--put-away ||" in str(b.get("arg", ""))
        if not (b.get("dispatcher") == "killactive" or ours) or b.get("submap") or b.get("mouse") or not b.get("key"):
            continue
        mask = int(b.get("modmask", 0))
        if mask & ~sum(bit for bit, _ in MODS):
            continue
        keys = f"{' '.join(name for bit, name in MODS if mask & bit)}, {b['key']}"
        found.append((keys, "".join(f for name, f in FLAGS if b.get(name))))
    return list(dict.fromkeys(found))


class PanelKeys(QObject):
    def __init__(self, desktop) -> None:
        super().__init__(desktop)
        self.desktop = desktop
        #: What is out, the last come last: the one in front.
        self.out: list = []
        self.closers: list[tuple[str, str]] = []
        self.held = False
        self.escape = False
        # Once whatever opened or closed is done: one panel giving way to another is one change, not two.
        self._soon = QTimer(self)
        self._soon.setSingleShot(True)
        self._soon.timeout.connect(self.sync)
        # Where the keyboard is, a moment later: a panel opening is given it just after it is up.
        self._settled = QTimer(self)
        self._settled.setSingleShot(True)
        self._settled.timeout.connect(self.sync_escape)
        QGuiApplication.instance().focusWindowChanged.connect(lambda _w: self.changed())

    def changed(self) -> None:
        """A panel or popup came or went, or the keyboard moved."""
        self._soon.start(0)

    # ------------------------------------------------------------ what is out

    def _all(self) -> list:
        d = self.desktop
        return [*d.overlays(), d.launcher, d.settings, d.bar.popup, d.dock.menu]

    @staticmethod
    def _is_out(x) -> bool:
        if hasattr(x, "up"):
            # Stepped aside for another program's window (a file chooser): that window is what the keys are for.
            return bool(x.up) and not getattr(x, "_aside", False)
        return bool(getattr(x, "kind", "") or getattr(x, "key", ""))

    def _look(self) -> None:
        now = [x for x in self._all() if self._is_out(x)]
        self.out = [x for x in self.out if x in now] + [x for x in now if x not in self.out]

    def _has_keyboard(self) -> bool:
        focused = QGuiApplication.focusWindow()
        if focused is None:
            return False
        return any(x.view.window().windowHandle() is focused for x in self.out)

    # ------------------------------------------------------------ the keys

    def rebind(self) -> None:
        """At start and after a config reload, which puts back the person's own binds and drops Talaris's."""
        self.leave()
        try:
            binds = json.loads(hypr.ask("j/binds") or "[]")
            self.closers = closers(binds)
            if any("--put-away ||" in str(b.get("arg", "")) for b in binds):
                self._give_back()
        except (OSError, ValueError) as e:
            log(f"panel keys: the binds could not be read ({e})")
            self.closers = []
        self.escape = False
        self.sync()
        self.sync_escape()

    def sync(self) -> None:
        self._look()
        want = bool(self.out)
        if want != self.held:
            self.held = want
            if want:
                for keys, _ in self.closers:
                    hypr.ask(f"/keyword unbind {keys}")
                    hypr.ask(f"/keyword bind {keys}, exec, {CLOSE}")
            else:
                self._give_back()
        # Let go of at once; taken only once the keyboard has settled.
        self._settled.start(200 if want else 0)

    def sync_escape(self) -> None:
        self._look()
        escape = bool(self.out) and not self._has_keyboard()
        if escape != self.escape:
            self.escape = escape
            if escape:
                hypr.bind(ESCAPE, f"{LAUNCHER} --put-away")
            else:
                hypr.unbind(ESCAPE)

    def _give_back(self) -> None:
        for keys, flags in self.closers:
            hypr.ask(f"/keyword unbind {keys}")
            hypr.ask(f"/keyword bind{flags} {keys}, killactive,")

    def leave(self) -> None:
        """Talaris going: the person's keys as they were."""
        if self.held:
            self._give_back()
            self.held = False

    def put_away(self) -> None:
        """
        The one in front, put away: one press, one panel. Nothing out — it went as the key was pressed — is nothing
        to do: the key was meant for the panel, never for the window it left showing.
        """
        self._look()
        if not self.out:
            return
        self.out[-1].put_away()
