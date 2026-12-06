# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
Notifications snoozed: none shown on the screen, urgent ones too; each still kept and listed under the bell. Listening's
own notices show through it (notifications.py, `through`).

**By you**, from the bell's list or its right-click menu, until you turn it off. **By itself**, each way as Settings,
Notifications says: while a second display is in (`display`), beside this screen or a copy of it, and while the screen
is shared (`sharing`, sharing.py). Turned off by you meanwhile, it stays off for that display or that sharing; the next
snoozes again.

Kept in the runtime directory: a restart of the surfaces changes nothing, logging out ends it.
"""

from __future__ import annotations

import json
import os

KEPT = os.path.join(os.environ.get("XDG_RUNTIME_DIR", f"/run/user/{os.getuid()}"), "talaris-snooze.json")
#: What snoozes by itself, the one said first first.
CAUSES = ("sharing", "display")


def second_display(inside: dict | None, outside: list[dict]) -> bool:
    """Whether a display is in use besides this machine's own screen: one that has none is only using its first."""
    lit = [m for m in outside if not m.get("disabled") or m.get("mirrorOf") not in (None, "", "none")]
    return len(lit) > (0 if inside else 1)


class Snooze:
    def __init__(self, wanted: set[str], path: str = KEPT) -> None:
        self.path = path
        #: Which causes snooze, as Settings says.
        self.wanted = set(wanted)
        #: Snoozed by you; the causes there now; those of them you turned it off for.
        self.yours = False
        self.now: set[str] = set()
        self.waived: set[str] = set()
        try:
            with open(path, encoding="utf-8") as f:
                was = json.load(f)
            self.yours = was.get("yours") is True
            self.now = set(CAUSES) & set(was.get("now") or [])
            self.waived = self.now & set(was.get("waived") or [])
        except (OSError, ValueError, AttributeError, TypeError):
            pass

    @property
    def by(self) -> str:
        """"" showing; else "you", "sharing" or "display"."""
        return next((c for c in CAUSES if c in (self.now & self.wanted) - self.waived), "you" if self.yours else "")

    @property
    def on(self) -> bool:
        return bool(self.by)

    def _keep(self) -> None:
        try:
            with open(self.path, "w", encoding="utf-8") as f:
                json.dump({"yours": self.yours, "now": sorted(self.now), "waived": sorted(self.waived)}, f)
        except OSError:
            pass

    def told(self, cause: str, there: bool) -> None:
        """A cause is there, or is not: told as often as anyone likes, only its coming and going count."""
        if there == (cause in self.now):
            return
        (self.now.add if there else self.now.discard)(cause)
        self.waived.discard(cause)
        self._keep()

    def toggle(self) -> None:
        """Your word. Turned on again while a cause is there, it is the cause's, and goes with it."""
        if self.on:
            self.yours, self.waived = False, set(self.now)
        elif self.now & self.wanted:
            self.waived = set()
        else:
            self.yours = True
        self._keep()
