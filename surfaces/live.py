# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
What the bar's live pill has to say, besides what the bar knows already.

The pill (ui/livepill.js) shows one thing at a time where the date is: a level a key just changed, a sign-in code, a
timer, listening, a meeting about to start, a task just pinned. Which one is the page's to choose; here is what it chooses from that comes
from elsewhere: the level (osd.py), the code (surfaces.py, `_code_came`) and the events of the day and a half ahead.

The events are read when they may have changed (the calendar shared again, another machine's changes in, the pill's panel
opened) and otherwise every six hours, for the days to roll on. Nothing asks each minute: the page knows when each begins.
"""

from __future__ import annotations

import json
import threading
import time

from PySide6.QtCore import QObject, QTimer, Signal

import followers
from boarddata import view_path
from core import call, get_json, written

#: How long a level shows after the last press of its key (as osd.py's own display), and a sign-in code.
LEVEL_MS = 1400
CODE_MS = 60_000
#: How long the pill is marked after a window was read by a picture; how near a meeting is asked about; and those musings
#: that are for later as much as now, and how long between two said.
PICTURE_MS, COMING_MS = 4000, 10 * 60_000
EXTRA, EXTRA_S = ("promise", "earlier", "belongs"), 600
#: How long a task just pinned is said by name: at least this, and for a long name long enough to scroll by once (bar.js,
#: scrollLive: 45 pixels a second, about 6 characters, and a pause at each end). At most half a minute.
PIN_MS, PIN_LETTER_MS, PIN_MOST_MS = 8000, 170, 40_000
#: How far ahead events are read, and how often if nothing says they changed.
AHEAD_MS = 36 * 3_600_000
AGAIN_MS = 6 * 3_600_000


def said_for(text: str) -> int:
    """How long a name is said, in milliseconds: long enough to scroll by once."""
    return min(PIN_MOST_MS, max(PIN_MS, 3500 + PIN_LETTER_MS * len(text)))


def trimmed(items: list) -> list:
    """The events the pill and its panel show, soonest first, each once: what they need of it, and no more."""
    seen, out = set(), []
    for e in sorted(items, key=lambda e: e.get("start") or 0):
        key = (e.get("title"), e.get("start"))
        if key in seen or not e.get("start"):
            continue
        seen.add(key)
        out.append({"title": e.get("title") or "Busy", "start": e["start"], "end": e.get("end") or e["start"], "allDay": bool(e.get("allDay")),
                    "calendar": e.get("calendar") or "", "uid": e.get("uid") or "",
                    # Declined, it is not coming up.
                    "declined": e.get("mine") == "declined",
                    "words": f"{e.get('location') or ''}\n{e.get('notes') or ''}"[:4000]})
    return out


#: What Morgan offers after saying one: its first button (livepill.js, museDoes) as a question, what she says to a yes, and
#: what is said here if it could not be done.
OFFERS = {
    "task": ("Want me to pin it?", "Okay, pinning it.", "pin the task"),
    "finished": ("Want me to check it off?", "Okay, checking it off.", "check off the task"),
    "promise": ("Want me to make a task for it?", "Okay, making a task.", "make the task"),
    "project": ("Want me to save the page there?", "Okay, saving it there.", "save the page"),
    "note": ("Want me to move it there?", "Okay, moving it there.", "move the note"),
    "belongs": ("Want me to put a shortcut there?", "Okay, putting a shortcut there.", "make the shortcut"),
    "earlier": ("Want me to open it?", "Okay, opening it.", "open it"),
    "coming": ("Want me to open it?", "Okay, opening it.", "open it"),
    "day": ("Want me to open today's note?", "Okay, opening it.", "open today's note"),
    "gut": ("Want me to open today's note?", "Okay, opening it.", "open today's note"),
}


def offer(m: dict) -> tuple[str, str, str] | None:
    """What a yes to a musing does, as Morgan puts it. A note is moved to its project; any other file gets a shortcut there."""
    return OFFERS.get("note" if m.get("kind") == "belongs" and m.get("app") == "Notes" else str(m.get("kind")))


def aloud(m: dict) -> dict | None:
    """A musing as Morgan says it (morgan.py, mention): what it is about, and never more of the words than its name. None for one only shown.
    With `name`, Morgan says that in a few words of her own: a task's is written to be read, and a long title is long to hear."""
    name, kind, why = str(m.get("name") or "").strip().rstrip("."), str(m.get("kind")), str(m.get("why") or "")
    if not name:
        return None
    text = {"task": f"It looks like you're working on {name}.",
            "project": f"This looks like part of {name}.", "belongs": f"This looks like part of {name}.",
            "finished": f"It looks like you're done with {name}.",
            "promise": f"You said you would do something: {name}.",
            "earlier": f"You wrote something like this before: {name}.",
            "coming": f"Before {name}, there's something worth a look.",
            # Asked as it is in print, it would be two questions running.
            "day": why, "gut": "You haven't said how today went." if why.startswith("How did") else "You haven't said how you're doing today."}.get(kind)
    if not text:
        return None
    # Taken up on a word, as by its button here: the answer comes back as Morgan's `answered`. Where what is said of your day
    # is a question already, that is the one she asks.
    asks = {} if text.endswith("?") else dict(zip(("question", "done"), offer(m) or ()))
    brief = {"name": name} if kind in ("task", "finished", "promise", "earlier") or (len(name) > 40 and kind not in ("day", "gut")) else {}
    # Of your health, which Morgan never passes on.
    return {"key": str(m.get("id")), "text": text, **brief, **asks, **({"private": True, "asks": text.endswith("?")} if kind in ("day", "gut") else {})}


def reminder(e: dict) -> dict:
    """An event about to begin, as Morgan says it; in company, only that there is something."""
    at = time.strftime("%-I:%M", time.localtime(e["start"] / 1000)).removesuffix(":00")
    return {"key": f"event:{e['start']}:{e['title']}", "text": f"Don't forget, you have {e['title']} at {at}.", "company": f"Don't forget, you have something at {at}."}


class Live(QObject):
    _events_read = Signal(str)
    _pins_read = Signal(str)
    _musings_read = Signal(str)
    _undone = Signal(str)

    def __init__(self, bar) -> None:
        super().__init__(bar)
        self.bar, self.desktop = bar, bar.desktop
        self.level: dict | None = None
        self.code: dict | None = None
        self.events: list[dict] = []
        #: The tasks pinned today, the latest first; None until first read. And the one just pinned, while it is said.
        self.pins: list[dict] | None = None
        self.pin: dict | None = None
        self._events_read.connect(self._got_events)
        self._level_off = self._timer(LEVEL_MS, self._no_level)
        self._code_off = self._timer(CODE_MS, self.forget_code)
        #: Morgan's Musings waiting in Today (the core's musings.ts), None until first read; the one just made, while it is
        #: said; and those there when Today was last opened, which the badge no longer counts.
        self.musings: list[dict] | None = None
        self.muse: dict | None = None
        self._seen: set[str] = set()
        #: One made while a panel covers the bar, and has no bubble to say it in: said once the panel is gone.
        self._held = self._timer(1000, self._say_muse)
        self._musings_read.connect(self._got_musings)
        self._undone.connect(lambda what: self.desktop.notifications.own("Not done", f"Talaris could not {what}.", [], None))
        self._muse_off = self._timer(PIN_MS, self._no_muse)
        self._extra_at = -EXTRA_S
        self._to_say: dict[str, tuple[float, dict]] = {}  # key → until when, and what Morgan is to say aloud
        link = getattr(self.desktop, "morgan_link", None)
        if link:
            link.said.connect(self._said)
            link.answered.connect(self._answered)
        self._asked: set[int] = set()  # the meetings coming that the core has been asked about, by when they start
        self.seen_by_picture = False
        self._picture_off = self._timer(PICTURE_MS, self._no_picture)
        self._each_minute = QTimer(self)
        self._each_minute.setInterval(60_000)
        self._each_minute.timeout.connect(self.notice)
        self._each_minute.start()
        self._pins_read.connect(self._got_pins)
        self._pin_off = self._timer(PIN_MS, self._no_pin)
        self._pins_soon = self._timer(300, self.read_pins)
        written.tasks.connect(self._pins_soon.start)
        # Answered in Today, or its task done elsewhere: only while there are any.
        self._musings_soon = self._timer(300, self.read_musings)
        written.tasks.connect(lambda: self._musings_soon.start() if self.musings else None)
        self._again = self._timer(AGAIN_MS, self.read_events)
        # Several changes at once (a sync, a calendar read whole) are one reading.
        self._soon = self._timer(2500, self.read_events)
        self._soon.start(6000)

    def _timer(self, ms: int, act) -> QTimer:
        t = QTimer(self)
        t.setSingleShot(True)
        t.setInterval(ms)
        t.timeout.connect(act)
        return t

    # ------------------------------------------------------------ whether it can be seen

    @property
    def on(self) -> bool:
        look = self.desktop.config["bar"]
        return look.get("live", True) is not False and not {"day", "time"} <= set(look.get("hidden", []))

    def seen(self) -> bool:
        """On a bar that is out, with no panel over it: otherwise a level and a code are shown as they were without it."""
        return (self.on and self.bar.surface.placement is not None and self.bar.view.isVisible()
                and not any(getattr(p, "up", False) for p in self.desktop.overlays()))

    # ------------------------------------------------------------ what it is told

    def show_level(self, level: dict) -> bool:
        """A level a key changed; False if the pill is not there to show it."""
        if not self.seen():
            return False
        self.level = level
        self._level_off.start()
        self.bar.changed()
        return True

    def _no_level(self) -> None:
        self.level = None
        self.bar.changed()

    def show_code(self, code: str, sender: str) -> bool:
        """A sign-in code just copied; False if it is not to be shown here (no pill, or notifications held back)."""
        if not self.seen() or not self.desktop.notifications.shown({"app": "Talaris"}):
            return False
        self.code = {"code": code, "sender": sender}
        self._code_off.start()
        self.bar.changed()
        return True

    def forget_code(self) -> None:
        self._code_off.stop()
        self.code = None
        self.bar.changed()

    def events_changed(self) -> None:
        self._soon.start(2500)

    def read_events(self) -> None:
        self._again.start()
        self.read_pins()
        self.read_musings()
        # From the start of today: the panel shows a meeting still on.
        lt = time.localtime()
        day = int(time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday, 0, 0, 0, 0, 0, -1)) * 1000)

        path = view_path(self.desktop.config, day, int(time.time() * 1000) + AHEAD_MS)

        def run() -> None:
            view = get_json(path, None, timeout=10)
            if isinstance(view, dict):
                self._events_read.emit(json.dumps(trimmed(view.get("items") or [])))
        threading.Thread(target=run, daemon=True).start()

    def _got_events(self, text: str) -> None:
        events = json.loads(text)
        if events != self.events:
            self.events = events
            self.bar.changed()

    def read_pins(self) -> None:
        def run() -> None:
            rows = get_json("/tasks/pinned", None, timeout=10)
            if isinstance(rows, list):
                self._pins_read.emit(json.dumps([{"id": r.get("id"), "title": r.get("title") or "Untitled", "at": r.get("pinned") or ""} for r in rows]))
        threading.Thread(target=run, daemon=True).start()

    def _got_pins(self, text: str) -> None:
        pins, had = json.loads(text), self.pins
        if pins == had:
            return
        self.pins = pins
        # New since the last reading, whoever pinned it: said once. Not those found as Talaris starts.
        new = [p for p in pins if had is not None and p["id"] not in {x["id"] for x in had}]
        if new:
            self.pin = new[0]
            self._pin_off.start(said_for(self.pin["title"]))
        elif self.pin and self.pin["id"] not in {p["id"] for p in pins}:
            self._pin_off.stop()
            self.pin = None
        self.bar.changed()

    def _no_pin(self) -> None:
        self.pin = None
        self.bar.changed()

    def read_musings(self) -> None:
        def run() -> None:
            rows = get_json("/musings", None, timeout=10)
            if isinstance(rows, list):
                self._musings_read.emit(json.dumps([{k: r.get(k) for k in ("id", "kind", "name", "title", "app", "at", "why", "due", "quiet")} for r in rows]))
        threading.Thread(target=run, daemon=True).start()

    def _got_musings(self, text: str) -> None:
        now, had = json.loads(text), self.musings
        if now == had:
            return
        self.musings = now
        # Answered, or over: no more to say.
        for key in [k for k in self._to_say if k.startswith("mu_") and k not in {m["id"] for m in now}]:
            del self._to_say[key]
        # Said once, as it is made. Not those found as Talaris starts, nor one Today, already open, is showing.
        new = [m for m in now if had is not None and m["id"] not in {x["id"] for x in had} | self._seen]
        if new:
            said = next((m for m in new if self._may_say(m)), None)
            if said:
                if said["kind"] in EXTRA:
                    self._extra_at = time.monotonic()
                self.muse = said
                self._say_muse()
                if aloud(said):
                    # Of your day, it is worth saying for hours, should you not be there yet; what you are at, for a few minutes.
                    self._to_say[said["id"]] = (time.time() + (3 * 3600 if said["kind"] in ("day", "gut") else 180), aloud(said))
                    self._speak()
        elif self.muse and self.muse["id"] not in {m["id"] for m in now}:
            self._muse_off.stop()
            self._held.stop()
            self.muse = None
        self.bar.changed()

    def _speak(self) -> None:
        """What waits to be said aloud, one at a time, where Morgan sees you (its own to judge): asked again each minute until said, or its time has gone."""
        for key in [k for k, (until, _m) in self._to_say.items() if until <= time.time()]:
            del self._to_say[key]
        snooze = getattr(getattr(self.desktop, "notifications", None), "snooze", None)
        if self._to_say and self.desktop.morgan_link.watching and not (snooze and snooze.by):
            self.desktop.morgan_link.mention(min(self._to_say.values(), key=lambda x: x[0])[1])

    def _said(self, key: str) -> None:
        self._to_say.pop(key, None)

    def _answered(self, key: str, yes: bool) -> None:
        """What you said back to Morgan of one here: taken up, or not this, as if its button had been pressed."""
        m = next((m for m in self.musings or [] if m["id"] == key), None)
        if not m:
            return
        what = (offer(m) or ("", "", "do that"))[2]

        def run() -> None:
            try:
                done = call("POST", f"/musings/{key}", json.dumps({"yes": yes}), timeout=20)[0] < 400
            except OSError:
                done = False
            # She has said she is doing it.
            if yes and not done:
                self._undone.emit(what)
            self.read_musings()
        threading.Thread(target=run, daemon=True).start()

    def _may_say(self, m: dict) -> bool:
        """Whether one is said, or only waits in Today: in a meeting, that meeting's own alone; and those that are more for
        later than for now no oftener than every ten minutes."""
        if m.get("quiet") or (m.get("kind") != "meeting" and getattr(getattr(self.desktop, "listener", None), "up", False)):
            return False
        return m.get("kind") not in EXTRA or time.monotonic() - self._extra_at > EXTRA_S

    def notice(self) -> None:
        """Each minute: what the meeting being listened to is about, and what to look at before the next. The core's to say
        (musings.ts); not while the screen is shared."""
        # Those of a meeting are over with it, whether or not they were answered.
        if any(m.get("kind") in ("coming", "meeting") for m in self.musings or []):
            self.read_musings()
        on = self.desktop.config.get("musings", {})
        self._speak()
        if not followers.reads(self.desktop):
            return
        ask, now = [], int(time.time() * 1000)
        if on.get("meetings", True) is True and getattr(getattr(self.desktop, "listener", None), "up", False):
            ask.append("meeting")
        near = {e["start"] for e in self.events if not e["allDay"] and not e["declined"] and now < e["start"] <= now + COMING_MS} - self._asked
        if on.get("coming", True) is True and near:
            self._asked = near | {s for s in self._asked if s > now}
            ask.append("coming")
            for e in self.events:
                if e.get("title") and e["start"] in near and not e["allDay"] and not e["declined"]:
                    self._to_say[reminder(e)["key"]] = (e["start"] / 1000, reminder(e))
            self._speak()
        # Your day, and its gut check (day-notice.ts): the core looks no further where nothing has changed.
        ask += [k for k in ("day", "gut") if on.get(k, True) is True]
        if not ask:
            return

        def run() -> None:
            made = False
            for what in ask:
                try:
                    status, text = call("POST", f"/musings/{what}", "{}", timeout=150)
                    made = (status < 400 and json.loads(text).get("made") is True) or made
                except (OSError, ValueError):
                    continue
            if made:
                self.read_musings()
        threading.Thread(target=run, daemon=True).start()

    def pictured(self) -> None:
        """A window read from a picture of it, just now (musings.py): marked on the pill."""
        self.seen_by_picture = True
        self._picture_off.start()
        self.bar.changed()

    def _no_picture(self) -> None:
        self.seen_by_picture = False
        self.bar.changed()

    def _say_muse(self) -> None:
        """On the pill; or, a panel being over it, in a thought bubble above that (thought.js); by the pill once it is gone, where it cannot be."""
        if not self.muse:
            return
        up = [p for p in self.desktop.overlays() if getattr(p, "up", False)]
        snooze = getattr(getattr(self.desktop, "notifications", None), "snooze", None)
        if up:
            shown = next((p for p in up if hasattr(p, "mused")), None)
            if shown and not (snooze and snooze.by):
                shown.mused(self.muse)
                self.muse = None
                self.bar.changed()
            else:
                self._held.start()
            return
        self._muse_off.start(said_for(f"“{(self.muse.get('title') or '')[:40]}” in {self.muse.get('app') or ''} looks like part of {self.muse['name']}{self.muse.get('why') or '' if self.muse['kind'] in ('coming', 'day', 'gut') else ''}"))
        self.bar.changed()

    def _no_muse(self) -> None:
        self.muse = None
        self.bar.changed()

    def today_opened(self) -> None:
        """Today shows them all: none is to be said any more. They count until answered, all the same."""
        self._seen = {m["id"] for m in self.musings or []}
        self._muse_off.stop()
        self._held.stop()
        self.muse = None

    def describe(self) -> dict:
        snooze = getattr(getattr(self.desktop, "notifications", None), "snooze", None)
        by = snooze.by if snooze else ""
        return {"on": self.on, "level": self.level,
                # Not while notifications are held back: a code on a shared screen is everyone's.
                "code": None if by else self.code,
                # The screen shared: what is coming, not what it is.
                "private": by == "sharing", "pictured": self.seen_by_picture, "events": self.events, "pins": self.pins or [], "pin": self.pin,
                # Snoozed, a musing is only its dot.
                "muse": None if by else self.muse, "musings": [m["at"] for m in self.musings or []]}
