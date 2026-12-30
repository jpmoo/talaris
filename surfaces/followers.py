# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
Those told of what the desktop is on as it changes (docs/DESIGN.md, *The browser*): a connection to the control socket
that asked to `follow` is kept open and written a JSON line — the project in front, whether projects share one desktop,
the theme, and whether the browser is to read what you settle on (Musings) — at once, and again whenever one of them is different. The browser's helper (browser/host.py) follows, so
Firefox changes its tabs and its colors with Talaris rather than asking over and over whether it should.
"""

from __future__ import annotations

import json


#: How long a page is in front before it is what you are at, in seconds (docs/MUSINGS.md).
SETTLED_S = 20


def reads(desktop) -> int:
    """After how many seconds the browser reads the page in front by itself; 0, never: Musings off, or the screen shared."""
    sharing = getattr(getattr(desktop, "notifications", None), "sharing", None)
    return SETTLED_S if desktop.config.get("musings", {}).get("enabled") is True and not (sharing and sharing.on) else 0


def also(desktop) -> list[str]:
    """What else is noticed of what you are at, besides which task or project it is: each by its own switch."""
    on = desktop.config.get("musings", {})
    return [k for k in ("finished", "promises", "earlier", "belongs") if on.get(k, True) is True]


def said(desktop) -> dict:
    """What a follower is told."""
    p, theme = desktop.project, desktop.config["theme"]
    return {
        "project": {"id": p.get("id", ""), "name": p.get("name", ""), "home": bool(p.get("home"))},
        "oneDesktop": desktop.one_desktop(),
        "reads": reads(desktop),
        "also": also(desktop),
        "never": list(desktop.config.get("musings", {}).get("never", [])),
        "theme": {k: theme.get(k) for k in ("mode", "accent", "font")},
    }


class Followers:
    def __init__(self, desktop) -> None:
        self.desktop = desktop
        self.held: list = []
        self.last = ""

    def add(self, conn) -> None:
        self.held.append(conn)
        conn.disconnected.connect(lambda: self._gone(conn))
        self._write(conn, self._line())

    def _gone(self, conn) -> None:
        if conn in self.held:
            self.held.remove(conn)
            conn.deleteLater()

    def _line(self) -> str:
        return json.dumps(said(self.desktop))

    @staticmethod
    def _write(conn, line: str) -> None:
        conn.write(line.encode() + b"\n")
        conn.flush()

    def tell(self) -> None:
        """Said to each, if it is not what was said last."""
        line = self._line()
        if line == self.last:
            return
        self.last = line
        for conn in list(self.held):
            self._write(conn, line)
