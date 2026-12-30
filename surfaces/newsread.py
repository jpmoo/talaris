# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
What of the news has been read (DESIGN, *News*): by its tellings' links, each with when, so a new outlet joining a story
does not make it unread, a little longer than a story is kept; the outlets muted; the stories tracked; and the time the
panel shows. The core has the first three too, and carries them to the other machines (its newsstate.ts): what is done
here is so at once, waits in `unsent`, and is told to it when it answers (`tell`), whose word is then taken (`taken`).
The time shown is this machine's alone.
"""

from __future__ import annotations

import json
import os
import time
from collections.abc import Callable

STATE = os.path.join(os.environ.get("TALARIS_STATE_DIR") or os.path.join(
    os.environ.get("XDG_STATE_HOME") or os.path.expanduser("~/.local/state"), "talaris"), "news-read.json")
KEEP_S = 5 * 86400
#: Links told to the core at once.
MOST = 2000
#: What the bar's badge counts (Settings, Bar; its right-click).
COUNTS = ("all", "major", "breaking")


def links(story: dict) -> list[str]:
    """What a story is known by. The page's `links` (ui/news.js) says the same."""
    return [story["id"], *(t["link"].partition("?")[0] for t in story["told"])]


class Read:
    def __init__(self, path: str = STATE) -> None:
        """What was kept at `path`; with none, nothing is kept here (the web's, whose state is the core's: news_web.py)."""
        self.path = path
        self.links: dict[str, int] = {}
        #: The time the page shows: the badge counts within it.
        self.hours = 48
        #: Outlets not asked, whose tellings are not shown.
        self.muted: set[str] = set()
        #: Stories tracked as headlines, as `news.tracks` keeps them, the oldest first.
        self.tracked: list[dict] = []
        #: What was done here that the core has not been told, the oldest first, as its `sayNews` takes it.
        self.unsent: list[dict] = []
        if not path:
            return
        try:
            with open(path, encoding="utf-8") as f:
                kept = json.load(f)
            self.links = {str(k): int(v) for k, v in kept["links"].items()}
            self.hours = int(kept["hours"])
            self.muted = {str(o) for o in kept.get("muted", [])}
            self.tracked = [t for t in kept.get("tracked", []) if isinstance(t, dict) and {"id", "title", "summary", "place", "links"} <= set(t)]
            # Kept from before the core had any of it: all of it is news to it.
            self.unsent = kept["unsent"] if isinstance(kept.get("unsent"), list) else self._all()
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            pass

    def _all(self) -> list[dict]:
        every = list(self.links.items())
        return [*({"read": dict(every[i:i + MOST])} for i in range(0, len(every), MOST)),
                *([{"mute": sorted(self.muted)}] if self.muted else []), *({"track": [t]} for t in self.tracked)]

    def tell(self, ask: Callable[[str, str, str | None], tuple[int, str]]) -> dict | None:
        """
        What is unsent told to the core, by `ask` (core.py's `call`), and how it then stands: `{state, sent}` for `taken`,
        or None with the core not answering, or too old to know of this. Not on the screen's thread.
        """
        sent, state = 0, None
        for op in list(self.unsent):
            status, text = ask("POST", "/news/state", json.dumps(op))
            if status not in (200, 400):  # 400: it will not have it, now or later; the rest go on
                return None
            sent, state = sent + 1, text if status == 200 else state
        if state is None:
            status, state = ask("GET", "/news/state", None)
            if status != 200:
                return None
        try:
            return {"state": json.loads(state), "sent": sent}
        except ValueError:
            return None

    def taken(self, told: dict) -> set[str]:
        """The core's word taken, with what was done here since it was asked over it. Says what changed: `links`, `muted`, `tracked`."""
        before = {"links": self.links, "muted": self.muted, "tracked": self.tracked}
        state = told["state"]
        self.unsent = self.unsent[told["sent"]:]
        self.links, self.muted, self.tracked = dict(state["links"]), set(state["muted"]), list(state["tracked"])
        for op in self.unsent:
            self._do(op)
        changed = {k for k, v in before.items() if (v.keys() != self.links.keys() if k == "links" else v != getattr(self, k))}
        if changed or told["sent"]:
            self._write()
        return changed

    def _do(self, op: dict) -> None:
        self.links |= op.get("read", {})
        for link in op.get("unread", []):
            self.links.pop(link, None)
        self.muted = (self.muted | set(op.get("mute", []))) - set(op.get("unmute", []))
        gone = {*op.get("untrack", []), *(t["id"] for t in op.get("track", []))}
        self.tracked = [t for t in self.tracked if t["id"] not in gone] + op.get("track", [])

    def _say(self, op: dict) -> None:
        self._do(op)
        self.unsent.append(op)
        self._write()

    def _write(self) -> None:
        if not self.path:
            return
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        with open(self.path + ".new", "w", encoding="utf-8") as f:
            json.dump({"links": self.links, "hours": self.hours, "muted": sorted(self.muted), "tracked": self.tracked, "unsent": self.unsent}, f)
        os.replace(self.path + ".new", self.path)

    def mark(self, which: list[str], read: bool, now: float | None = None) -> None:
        now = int(now or time.time())
        self.links = {k: at for k, at in self.links.items() if now - at < KEEP_S}
        if which:
            self._say({"read": dict.fromkeys(which, now)} if read else {"unread": which})

    def within(self, hours: int) -> None:
        if hours != self.hours:
            self.hours = hours
            self._write()

    def mute(self, outlet: str, on: bool) -> None:
        self._say({"mute" if on else "unmute": [outlet]})

    def track(self, story: dict) -> None:
        """Tracked, as `news.tracks` has it, the last of them; once."""
        self._say({"track": [story]})

    def untrack(self, key: str) -> None:
        self._say({"untrack": [key]})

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
                and not self.has(s)]

    def has(self, story: dict) -> bool:
        """Whether it has been read."""
        return any(k in self.links for k in links(story))
