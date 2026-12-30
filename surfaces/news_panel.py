# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
News (DESIGN, *News*): the world's stories on a map, a panel as the others are (overlay.py).

The feeds are read (news.py) as it is opened, if what is kept is older than ten minutes, and every ten minutes while it
is out; closed, every fifteen while the bar's News wears a badge, and otherwise nothing is asked of anyone. The page (`ui/news.html`) draws the map from the outlines Talaris carries.
"""

from __future__ import annotations

import json
import threading
import time

from PySide6.QtCore import QTimer, Signal, Slot
from PySide6.QtWebEngineCore import QWebEngineProfile

import morgan
import news
import newsread
from core import Bridge, call
from newsplaces import PLACES
from overlay import Overlay
from views import log

FRESH_S = 10 * 60
#: How often the feeds are read for the badge alone, the panel closed.
BADGE_S = 15 * 60
#: How soon they are tried again when none answered: the laptop just woken, its Wi-Fi not yet up.
RETRY_S = 60


class NewsBridge(Bridge):
    #: The stories, as they are read: {stories, headlines, at, missing, sources, muted}, or {error, sources, muted} with none to show.
    stories = Signal(str)
    #: What has been read, by link (newsread.py).
    marks = Signal(str)

    @Slot(str, bool)
    def mark(self, links: str, read: bool) -> None:
        self.owner.read_state.mark(json.loads(links), read)
        self.owner.marked()

    @Slot(str, bool)
    def mute(self, outlet: str, on: bool) -> None:
        self.owner.mute(outlet, on)

    @Slot(str)
    def track(self, story: str) -> None:
        self.owner.track(story)

    @Slot(str)
    def untrack(self, key: str) -> None:
        self.owner.untrack(key)

    @Slot(int)
    def hours(self, hours: int) -> None:
        """The time the page shows, which the badge counts within."""
        self.owner.read_state.within(hours)
        self.owner.desktop.bar.changed()

    @Slot(bool)
    def read(self, afresh: bool) -> None:
        """What is kept, at once; and the feeds, if it is old or `afresh` says to."""
        self.owner.read(afresh)

    @Slot(result=str)
    def places(self) -> str:
        """The names to write on the map: countries, then cities."""
        return json.dumps([[p["name"], p["lat"], p["lon"], int(p["city"])] for p in PLACES.values()])

    @Slot(result=str)
    def here(self) -> str:
        """Where you are (location.py), for the globe to face as it opens; "" with location off, or not known."""
        location = getattr(self.owner.desktop, "location", None)
        at = location.last() if location and location.on() else None
        return json.dumps([at["lat"], at["lon"]]) if at else ""


class News(Overlay):
    NAME = "news"
    LAZY = True
    # Its page let go of a minute after it is put away; the stories are kept here.
    UNLOAD_AFTER_MS = 60_000
    TITLE = "News"
    IDLE_MS = 10 * 60 * 1000
    _got = Signal(str)
    _liked = Signal(str)
    _sorted = Signal(str)
    _shared = Signal(str)

    def __init__(self, profile: QWebEngineProfile, desktop) -> None:
        super().__init__(profile, desktop, "talaris-ui://ui/news.html", NewsBridge(None, None))
        self.bridge.owner = self
        self.bridge.setParent(self)
        self.kept: dict = {}
        self.read_state = newsread.Read()
        #: Who answered when last asked (news.gather).
        self.sources: dict = {}
        self._reading = False
        #: What Morgan made of the headlines (news.sorting), by key; and whether it is being asked.
        self.sorted: dict = {}
        self._sorting = False
        self._stale = False  # an outlet unmuted while the feeds were being read: read again
        self._got.connect(self._keep)
        self._liked.connect(self._know)
        self._sorted.connect(self._put_right)
        self._shared.connect(self._take)
        self._sharing = False
        self._share_again = False
        self._again = QTimer(self)
        self._again.setInterval(FRESH_S * 1000)
        self._again.timeout.connect(lambda: self.read(False))
        self._for_badge = QTimer(self)
        self._for_badge.setInterval(BADGE_S * 1000)
        self._for_badge.timeout.connect(lambda: self.read(False))
        self._retry = QTimer(self)
        self._retry.setSingleShot(True)
        self._retry.setInterval(RETRY_S * 1000)
        self._retry.timeout.connect(self._try_again)
        # Once the desktop is up, not in the middle of it.
        QTimer.singleShot(20_000, self.configured)
        QTimer.singleShot(20_000, self.share)

    def share(self) -> None:
        """What was read, muted and tracked here told to the core, and what was elsewhere taken from it (newsread.py)."""
        if self._sharing:
            self._share_again = True
            return
        self._sharing = True
        threading.Thread(target=lambda: self._shared.emit(json.dumps(self.read_state.tell(call))), daemon=True).start()

    def _take(self, text: str) -> None:
        self._sharing = False
        told = json.loads(text)
        was = set(self.read_state.muted)
        changed = self.read_state.taken(told) if told else set()
        if "links" in changed:
            self.bridge.marks.emit(json.dumps(self.read_state.links))
        if self.kept and changed & {"muted", "tracked"}:
            self._hear()
            self._tell()
            if "tracked" in changed:
                self._measure()
        if changed:
            self.desktop.bar.changed()
        if was - self.read_state.muted:  # one heard again elsewhere: asked
            self._stale = self._reading
            if self.kept:
                self.read(True)
        if self._share_again:
            self._share_again = False
            self.share()

    def _badged(self) -> bool:
        """Whether the bar shows News's badge: on its own item, or on the Talaris menu it is a row of (on one desktop, always there)."""
        look = self.desktop.config["bar"]
        there = bool({"news", "talaris"} & set(look.get("shown", []))) or self.desktop.one_desktop()
        return there and look.get("newsBadge", "dot") != "none"

    def configured(self) -> None:
        """The bar as Settings has it: its badge needs the feeds read, or nothing does."""
        if not self._badged():
            self._for_badge.stop()
        elif not self._for_badge.isActive():
            self._for_badge.start()
            self.read(False)

    def answering(self) -> str:
        """For the bar's icon, as the panel's button: "" all of them, "some" feeds not, or "none"."""
        said = [v for k, v in self.sources.items() if k not in self.read_state.muted]
        return "" if all(n == of for n, of in said) else "some" if any(n for n, _ in said) else "none"

    def unread(self) -> int:
        """What the bar's badge counts."""
        return len(self.read_state.unread(self.kept.get("stories", []), self.desktop.config["bar"].get("newsCounts", "major"))) if self._badged() else 0

    def any_unread(self) -> bool:
        return any(not self.read_state.has(s) for s in self.kept.get("stories", []))

    def read_all(self) -> None:
        """Every story there is, the time shown or not (the bar's menu), as the panel's own button."""
        self.read_state.mark([k for s in self.kept.get("stories", []) if not self.read_state.has(s) for k in newsread.links(s)], True)
        self.marked()

    def mute(self, outlet: str, on: bool) -> None:
        """Muted, what it told goes at once; heard again, it is asked."""
        self.read_state.mute(outlet, on)
        self.share()
        if on and self.kept:
            self._hear()
        elif not on:
            self._stale = self._reading
            self.read(True)
        self._tell()
        self.desktop.bar.changed()

    def _hear(self) -> None:
        muted = self.read_state.muted
        self.kept["stories"] = self.read_state.heard(self.kept.get("stories", []))
        # Of what is heard: an event only the muted made much of is no headline.
        self.kept["headlines"] = news.headlines(self.kept["stories"], self.read_state.tracked, self.kept.get("like"), sorted_=self.sorted)
        self.kept["sources"] = {k: v for k, v in self.kept.get("sources", {}).items() if k not in muted}

    def _tell(self, **more) -> None:
        self.bridge.stories.emit(json.dumps({**{k: v for k, v in (more or self.kept or {"stories": [], "at": 0}).items() if k != "like"}, "muted": sorted(self.read_state.muted)}))

    def track(self, story_id: str) -> None:
        """A story made a headline of: what is like it by its words at once, and by its meaning when that is known."""
        story = next((s for s in self.kept.get("stories", []) if s["id"] == story_id), None)
        if not story:
            return
        self.read_state.track(news.tracks(story))
        self.share()
        self._hear()
        self._tell()
        self._measure()

    def untrack(self, key: str) -> None:
        self.read_state.untrack(key)
        self.share()
        if self.kept:
            self._hear()
            self._tell()

    def _measure(self) -> None:
        """The meanings asked for again, of the stories in hand."""
        stories, tracked = list(self.kept["stories"]), list(self.read_state.tracked)
        threading.Thread(target=lambda: self._liked.emit(json.dumps(news.alike(stories, tracked, call))), daemon=True).start()

    def _know(self, text: str) -> None:
        like = json.loads(text)
        if like and self.kept:
            self.kept["like"] = like
            self._hear()
            self._tell()
        self._sort()

    def _sort(self, again: bool = True) -> None:
        """
        Morgan asked to put the headlines right, if they have changed since it last did: only with the panel out, and never
        waited for — they stand as gathered until it answers, and if it does not.
        """
        if self._sorting or self._reading or not self.kept.get("stories") or not self._again.isActive() or not morgan.installed():
            return
        asks = news.to_sort(self.kept["stories"], self.read_state.tracked, self.kept.get("like"), self.sorted)
        if not asks:
            return
        self._sorting = True
        threading.Thread(target=lambda: self._sorted.emit(json.dumps({"got": news.sort_out(asks, morgan.command), "again": again})), daemon=True).start()

    def _put_right(self, text: str) -> None:
        self._sorting = False
        said = json.loads(text)
        got = {k: v for k, v in said["got"].items() if v}
        if not got or not self.kept:
            return
        kept = {"headline", *(t["id"] for t in self.read_state.tracked)}
        self.sorted = {k: v for k, v in {**self.sorted, **got}.items() if k in kept}
        self._hear()
        self._tell()
        # Changed while it was asked (one tracked, the feeds read): once more, and no more than that.
        if said["again"]:
            self._sort(again=False)

    def marked(self) -> None:
        self.share()
        self.bridge.marks.emit(json.dumps(self.read_state.links))
        self.desktop.bar.changed()

    def read(self, afresh: bool) -> None:
        self.bridge.marks.emit(json.dumps(self.read_state.links))
        if self.kept:
            self._tell()
        if self._reading or (not afresh and self.kept and time.time() - self.kept["at"] < FRESH_S - 30):
            if not self._reading:
                self._sort()
            return
        self._reading = True
        muted, tracked = set(self.read_state.muted), list(self.read_state.tracked)

        def run() -> None:
            try:
                got = news.gather(muted)
                got["like"] = news.alike(got["stories"], tracked, call)
            except Exception as e:  # noqa: BLE001 — said on the page, and the next reading is another chance
                got = {"error": str(e)}
            self._got.emit(json.dumps(got))
        threading.Thread(target=run, daemon=True).start()

    def _try_again(self) -> None:
        """None answered a minute ago: asked again, if anyone is still to see it."""
        if self._again.isActive() or self._for_badge.isActive():
            self.read(True)

    def _keep(self, text: str) -> None:
        self._reading = False
        got = json.loads(text)
        if "sources" in got:
            self.sources = got["sources"]
        self._retry.stop()
        # Every outlet muted: no stories, and nothing wrong.
        if got.get("stories") or got.get("sources") == {}:
            self.kept = got
            self._hear()  # muted since it was asked
            # Tracked since it was asked: its meaning is not among them.
            measure = bool(got.get("like")) and any(t["id"] not in got["like"]["ids"] for t in self.read_state.tracked)
            if measure:
                self._measure()
            if got["missing"]:
                log(f"news: no answer from {', '.join(got['missing'])}")
            self._tell()
            if not measure:
                self._sort()  # else once it is known
            self.desktop.bar.changed()
        else:
            # Nobody answered: said, and what was kept says so too, until they do.
            self.sources = sources = got.get("sources", {k: [0, n] for k, (_, n) in self.sources.items()})
            if self.kept:
                self.kept["sources"] = sources
            self._tell(error="The news could not be read just now", sources=sources)
            self.desktop.bar.changed()
            self._retry.start()
        if self._stale:
            self._stale = False
            self.read(True)

    def opened(self) -> None:
        self._again.start()
        self.share()
        self._sort()
        self.desktop.bar.changed()

    def closed(self) -> None:
        self._again.stop()
        self.desktop.bar.changed()
