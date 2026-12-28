# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
What of the news has been read (DESIGN, *News*): by its tellings' links, each with when, so a new outlet joining a story
does not make it unread, a little longer than a story is kept; the time the panel shows; and the outlets muted. On this
machine alone.
"""

from __future__ import annotations

import json
import os
import time

STATE = os.path.join(os.environ.get("TALARIS_STATE_DIR") or os.path.join(
    os.environ.get("XDG_STATE_HOME") or os.path.expanduser("~/.local/state"), "talaris"), "news-read.json")
KEEP_S = 4 * 86400
#: What the bar's badge counts (Settings, Bar; its right-click).
COUNTS = ("all", "major", "breaking")


def links(story: dict) -> list[str]:
    """What a story is known by. The page's `links` (ui/news.js) says the same."""
    return [story["id"], *(t["link"].partition("?")[0] for t in story["told"])]


class Read:
    def __init__(self, path: str = STATE) -> None:
        self.path = path
        self.links: dict[str, int] = {}
        #: The time the page shows: the badge counts within it.
        self.hours = 48
        #: Outlets not asked, whose tellings are not shown.
        self.muted: set[str] = set()
        #: Stories tracked as headlines, as `news.tracks` keeps them, the oldest first.
        self.tracked: list[dict] = []
        try:
            with open(path, encoding="utf-8") as f:
                kept = json.load(f)
            self.links = {str(k): int(v) for k, v in kept["links"].items()}
            self.hours = int(kept["hours"])
            self.muted = {str(o) for o in kept.get("muted", [])}
            self.tracked = [t for t in kept.get("tracked", []) if isinstance(t, dict) and {"id", "title", "summary", "place", "links"} <= set(t)]
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            pass

    def _write(self) -> None:
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        with open(self.path + ".new", "w", encoding="utf-8") as f:
            json.dump({"links": self.links, "hours": self.hours, "muted": sorted(self.muted), "tracked": self.tracked}, f)
        os.replace(self.path + ".new", self.path)

    def mark(self, which: list[str], read: bool, now: float | None = None) -> None:
        now = int(now or time.time())
        self.links = {k: at for k, at in self.links.items() if now - at < KEEP_S}
        for link in which:
            if read:
                self.links[link] = now
            else:
                self.links.pop(link, None)
        self._write()

    def within(self, hours: int) -> None:
        if hours != self.hours:
            self.hours = hours
            self._write()

    def mute(self, outlet: str, on: bool) -> None:
        self.muted.add(outlet) if on else self.muted.discard(outlet)
        self._write()

    def track(self, story: dict) -> None:
        """Tracked, as `news.tracks` has it, the last of them; once."""
        self.tracked = [t for t in self.tracked if t["id"] != story["id"]] + [story]
        self._write()

    def untrack(self, key: str) -> None:
        self.tracked = [t for t in self.tracked if t["id"] != key]
        self._write()

    def heard(self, stories: list[dict]) -> list[dict]:
        """The stories without what the muted tell: gone where nobody else does."""
        out = []
        for s in stories:
            told = [t for t in s["told"] if t["outlet"] not in self.muted]
            if told:
                out.append(s if len(told) == len(s["told"]) else {**s, "told": told, "outlets": len({t["outlet"] for t in told})})
        return out

    def unread(self, stories: list[dict], counts: str = "all", now: float | None = None) -> list[dict]:
        """The stories of the time shown not read: all, the major, or the breaking."""
        since = (now or time.time()) - self.hours * 3600
        return [s for s in stories if s["at"] >= since and (counts == "all" or (s["major"] if counts == "major" else s["urgency"] == "breaking"))
                and not any(k in self.links for k in links(s))]
