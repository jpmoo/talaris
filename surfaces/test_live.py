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
        self.desktop = NS(config={"bar": {}}, overlays=lambda: [self.panel],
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

    def test_a_musing_is_said_once_then_a_dot_until_today_is_opened(self):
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
        self.assertEqual(self.live.describe()["musings"], [])
        self.live._got_musings(json.dumps([row("c"), row("a")]))
        self.assertEqual((self.live.muse["id"], len(self.live.describe()["musings"])), ("c", 1))
        self.live._got_musings(json.dumps([row("a")]))
        self.assertIsNone(self.live.muse, "answered: not said any more")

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
