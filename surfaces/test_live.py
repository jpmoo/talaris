#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""What the live pill is told, and when it is not the place to say it (live.py)."""

import os
import sys
import types
import unittest

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from PySide6.QtCore import QCoreApplication, QObject  # noqa: E402

import live as live_mod  # noqa: E402

app = QCoreApplication.instance() or QCoreApplication([])
NS = types.SimpleNamespace


class Bar(QObject):
    def __init__(self):
        super().__init__()
        self.told = 0
        self.surface = NS(placement=object())
        self.view = NS(isVisible=lambda: True)
        self.panel = NS(up=False)
        self.may = True
        self.aloud = []
        self.desktop = NS(config={"bar": {}}, overlays=lambda: [self.panel], morgan_link=NS(mention=lambda m: self.aloud.append(m["text"]), watching=True, said=NS(connect=lambda _f: None), answered=NS(connect=lambda _f: None)),
                          notifications=NS(snooze=NS(by=""), shown=lambda n: self.may))

    def changed(self):
        self.told += 1


class LivePill(unittest.TestCase):
    def setUp(self):
        self.bar = Bar()
        self.live = live_mod.Live(self.bar)
        self.live._soon.stop()

    def test_a_level_is_shown_and_goes(self):
        self.assertTrue(self.live.show_level({"kind": "volume", "level": 60, "muted": False}))
        self.assertEqual(self.live.describe()["level"]["level"], 60)
        self.live._no_level()
        self.assertIsNone(self.live.describe()["level"])
        self.assertEqual(self.bar.told, 2)

    def test_a_musing_under_a_panel_is_a_bubble_over_a_note_or_waits(self):
        import json
        row = lambda i: {"id": i, "kind": "task", "name": "Draft", "title": "Page", "app": "Notes", "at": 1}  # noqa: E731
        self.live._got_musings("[]")
        self.bar.panel.up = True
        self.live._got_musings(json.dumps([row("a")]))
        self.assertTrue(self.live._held.isActive() and not self.live._muse_off.isActive(), "covered: kept until it can be seen")
        self.bar.panel.up = False
        self.live._say_muse()
        self.assertTrue(self.live._muse_off.isActive())
        said = []
        self.bar.panel.up, self.bar.panel.mused = True, said.append
        self.live._got_musings(json.dumps([row("b"), row("a")]))
        self.assertEqual(([m["id"] for m in said], self.live.muse), (["b"], None))
        self.live._held.stop()

    def test_a_musing_is_said_once_then_a_dot_until_it_is_answered(self):
        import json
        row = lambda i: {"id": i, "kind": "task", "name": "Draft", "title": "Page", "at": 1}  # noqa: E731
        self.live._got_musings(json.dumps([row("a")]))
        self.assertEqual((self.live.muse, self.live.describe()["musings"]), (None, [1]), "found as Talaris starts: the dot alone")
        self.live._got_musings(json.dumps([row("b"), row("a")]))
        self.assertEqual(self.live.describe()["muse"]["id"], "b")
        self.bar.desktop.notifications.snooze.by = "you"
        self.assertEqual((self.live.describe()["muse"], len(self.live.describe()["musings"])), (None, 2))
        self.bar.desktop.notifications.snooze.by = ""
        self.live._no_muse()
        self.assertEqual((self.live.describe()["muse"], len(self.live.describe()["musings"])), (None, 2))
        self.live.today_opened()
        self.assertEqual(len(self.live.describe()["musings"]), 2, "looked at, and not answered")
        self.live._got_musings(json.dumps([row("c"), row("a")]))
        self.assertEqual((self.live.muse["id"], len(self.live.describe()["musings"])), ("c", 2))
        self.live._got_musings(json.dumps([row("a")]))
        self.assertIsNone(self.live.muse, "answered: not said any more")

    def test_a_musing_is_handed_to_morgan_to_say(self):
        import json
        row = lambda i, **more: {"id": i, "kind": "task", "name": "Draft the talk.", "title": "A page", "at": 1, **more}  # noqa: E731
        self.live._got_musings("[]")
        self.live._got_musings(json.dumps([row("a")]))
        self.assertEqual(self.bar.aloud, ["It looks like you're working on Draft the talk."])
        # Not said yet (nobody seen there): again, until it is.
        self.live._speak()
        self.assertEqual(len(self.bar.aloud), 2)
        self.live._said("a")
        self.live._speak()
        self.assertEqual(len(self.bar.aloud), 2)
        self.bar.desktop.notifications.snooze.by = "you"
        self.live._got_musings(json.dumps([row("b"), row("a")]))
        self.assertEqual(len(self.bar.aloud), 2, "snoozed, it is only its dot")
        self.assertIsNone(live_mod.aloud(row("c", kind="meeting")), "never into a meeting")
        pin = live_mod.aloud(row("e"))
        self.assertEqual((pin["name"], pin["question"]), ("Draft the talk", "Want me to pin it?"))
        # Each offers what its button does.
        asks = lambda kind, **more: live_mod.aloud(row("f", kind=kind, **more)).get("question")  # noqa: E731
        self.assertEqual(asks("project"), "Want me to save the page there?")
        self.assertEqual(asks("belongs", app="Notes"), "Want me to move it there?")
        self.assertEqual(asks("belongs", app="Writer"), "Want me to put a shortcut there?")
        self.assertEqual(asks("finished"), "Want me to check it off?")
        self.assertEqual(asks("day", why="A short night, and a full day."), "Want me to open today's note?")
        self.assertIsNone(asks("day", why="A short night. How are you holding up?"), "one question at a time")
        gut = live_mod.aloud(row("g", kind="gut", why="You haven't said how you're doing today. How's your energy?"))
        self.assertEqual((gut["text"], gut["question"]), ("You haven't said how you're doing today.", "Want me to open today's note?"))
        day = live_mod.aloud({**row("d", kind="day"), "name": "Short night, full day", "why": "You slept five hours. Want me to move anything?"})
        self.assertEqual((day["text"], day["asks"], day["private"]), ("You slept five hours. Want me to move anything?", True, True))
        import time
        at = time.mktime((2027, 1, 4, 15, 0, 0, 0, 0, -1)) * 1000
        said = live_mod.reminder({"start": at, "title": "Budget review"})
        self.assertEqual((said["text"], said["company"]), ("Don't forget, you have Budget review at 3.", "Don't forget, you have something at 3."))

    def test_what_is_said_back_to_morgan_answers_it(self):
        import json
        import time
        asked, was = [], live_mod.call
        live_mod.call = lambda method, path, body, timeout=0: asked.append((path, json.loads(body))) or (200, "[]")
        try:
            self.live.read_musings = lambda: None
            self.live.musings = [{"id": "mu_1", "kind": "task"}]
            self.live._answered("mu_9", True)
            self.live._answered("mu_1", True)
            for _ in range(50):
                if asked:
                    break
                time.sleep(0.02)
        finally:
            live_mod.call = was
        self.assertEqual(asked, [("/musings/mu_1", {"yes": True})], "only one of those here")

    def test_some_only_wait_in_today(self):
        import json
        row = lambda i, kind, **more: {"id": i, "kind": kind, "name": "Draft", "title": "Page", "at": 1, **more}  # noqa: E731
        rows = []

        def come(r):
            self.live._no_muse()
            rows.insert(0, r)
            self.live._got_musings(json.dumps(rows))
            return self.live.muse and self.live.muse["id"]
        self.live._got_musings("[]")
        self.assertEqual(come(row("a", "earlier")), "a")
        self.assertIsNone(come(row("b", "promise")), "another so soon")
        self.assertEqual(come(row("c", "finished")), "c", "but of what you are at now")
        self.assertIsNone(come(row("d", "task", quiet=True)), "turned down three times running")
        self.bar.desktop.listener = NS(up=True)
        self.assertIsNone(come(row("e", "task")), "in a meeting")
        self.assertEqual(come(row("f", "meeting")), "f", "but that meeting's own")
        self.assertEqual(len(self.live.describe()["musings"]), 6, "all of them in Today")

    def test_meetings_are_asked_about_only_when_there_is_one(self):
        import time
        asked, now = [], int(time.time() * 1000)
        was = live_mod.call, live_mod.threading
        self.addCleanup(lambda: (setattr(live_mod, "call", was[0]), setattr(live_mod, "threading", was[1])))
        live_mod.call = lambda _m, path, _b, timeout=0: (asked.append(path), (200, '{"made": false}'))[1]
        live_mod.threading = NS(Thread=lambda target, daemon: NS(start=target))
        cfg = self.bar.desktop.config
        event = lambda mins, **more: {"start": now + mins * 60_000, "allDay": False, "declined": False, **more}  # noqa: E731
        self.live.events = [event(5), event(30)]
        self.live.notice()
        self.assertEqual(asked, [], "off")
        cfg["musings"] = {"enabled": True}
        self.live.notice()
        self.live.notice()
        self.assertEqual([a for a in asked if a == "/musings/coming"], ["/musings/coming"], "once for each")
        self.assertEqual(asked[1:3], ["/musings/day", "/musings/gut"])
        cfg["musings"] |= {"day": False, "gut": False}
        asked[:] = asked[:1]
        self.bar.desktop.listener = NS(up=True)
        self.live.notice()
        self.assertEqual(asked[1:], ["/musings/meeting"])
        cfg["musings"] = {"enabled": True, "meetings": False, "coming": False, "day": False, "gut": False}
        self.live._asked = set()
        self.live.notice()
        self.assertEqual(len(asked), 2)

    def test_a_task_pinned_is_said_once_and_long_enough(self):
        import json
        row = lambda i, title="Short": {"id": i, "title": title, "at": "2026-12-30T10:00:00Z"}  # noqa: E731
        self.live._got_pins(json.dumps([row("a")]))
        self.assertIsNone(self.live.pin, "found as Talaris starts: not news")
        self.live._got_pins(json.dumps([row("b", "x" * 60), row("a")]))
        self.assertEqual(self.live.describe()["pin"]["id"], "b")
        self.assertEqual(self.live._pin_off.interval(), 3500 + 170 * 60)
        self.live._no_pin()
        self.assertEqual((self.live.describe()["pin"], len(self.live.describe()["pins"])), (None, 2))
        self.live._got_pins(json.dumps([row("c"), row("b", "x" * 60), row("a")]))
        self.assertEqual(self.live._pin_off.interval(), live_mod.PIN_MS)
        self.live._got_pins(json.dumps([row("a")]))
        self.assertIsNone(self.live.describe()["pin"], "unpinned: not said any more")

    def test_not_on_a_bar_that_cannot_be_seen(self):
        self.bar.panel.up = True
        self.assertFalse(self.live.show_level({}))
        self.bar.panel.up = False
        self.bar.surface.placement = None
        self.assertFalse(self.live.show_level({}))

    def test_not_when_turned_off_or_with_no_clock(self):
        for look in ({"live": False}, {"hidden": ["day", "time"]}):
            self.bar.desktop.config["bar"] = look
            self.assertFalse(self.live.show_code("1", ""))
            self.assertFalse(self.live.describe()["on"])

    def test_a_code_is_never_on_a_shared_screen(self):
        self.assertTrue(self.live.show_code("482913", "Bank"))
        self.assertEqual(self.live.describe()["code"]["code"], "482913")
        self.bar.desktop.notifications.snooze.by = "sharing"
        said = self.live.describe()
        self.assertIsNone(said["code"])
        self.assertTrue(said["private"])
        self.bar.may = False
        self.assertFalse(self.live.show_code("2", ""))

    def test_events_once_each_soonest_first(self):
        got = live_mod.trimmed([{"title": "B", "start": 20, "end": 30}, {"title": "A", "start": 10, "mine": "declined"},
                                {"title": "B", "start": 20, "end": 30, "calendar": "x"}, {"title": "none"}])
        self.assertEqual([e["title"] for e in got], ["A", "B"])
        self.assertTrue(got[0]["declined"])


unittest.main()
