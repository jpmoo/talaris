# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
Notifications snoozed: none shown on the screen, urgent ones too; each still kept and listed under the bell.

**By you**, from the bell's list or its right-click menu, until you turn it off. **By a display** (Settings,
Notifications, "Snooze on a second display"), beside this screen or a copy of it, from when it is plugged in until it
is taken out. Turned off by you while it is in, it stays off until a display is next plugged in.

Kept in the runtime directory: a restart of the surfaces changes nothing, logging out ends it.
"""

from __future__ import annotations

import json
import os

KEPT = os.path.join(os.environ.get("XDG_RUNTIME_DIR", f"/run/user/{os.getuid()}"), "talaris-snooze.json")


def second_display(inside: dict | None, outside: list[dict]) -> bool:
    """Whether a display is in use besides this machine's own screen: one that has none is only using its first."""
    lit = [m for m in outside if not m.get("disabled") or m.get("mirrorOf") not in (None, "", "none")]
    return len(lit) > (0 if inside else 1)


class Snooze:
    def __init__(self, path: str = KEPT) -> None:
        self.path = path
        #: "" showing, "you" or "display" snoozed, and by what.
        self.by = ""
        self.display = False
        try:
            with open(path, encoding="utf-8") as f:
                was = json.load(f)
            self.by = was["by"] if was.get("by") in ("you", "display") else ""
            self.display = bool(was.get("display"))
        except (OSError, ValueError, AttributeError):
            pass

    @property
    def on(self) -> bool:
        return bool(self.by)

    def _is(self, by: str, display: bool) -> bool:
        """Kept, if it differs; whether it does."""
        if (by, display) == (self.by, self.display):
            return False
        self.by, self.display = by, display
        try:
            with open(self.path, "w", encoding="utf-8") as f:
                json.dump({"by": by, "display": display}, f)
        except OSError:
            pass
        return True

    def plugged(self, display: bool, wanted: bool) -> bool:
        """A second display is in, or is not (told as often as anyone likes: only its coming and going count)."""
        if display == self.display:
            return False
        if display:
            return self._is(self.by or ("display" if wanted else ""), True)
        return self._is("" if self.by == "display" else self.by, False)

    def configured(self, wanted: bool) -> bool:
        """The setting changed, with a display in or not."""
        if wanted and self.display and not self.by:
            return self._is("display", True)
        if not wanted and self.by == "display":
            return self._is("", self.display)
        return False

    def toggle(self, wanted: bool) -> None:
        """Your word. Turned on again while a display is in, it is the display's, and goes with it."""
        self._is("" if self.by else ("display" if self.display and wanted else "you"), self.display)
