#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""Everything on the bar has a menu of its own (bar.py, item_menu): Review and the tray were left out of its names, and had none."""

import json
import os
import re
import sys
import types
import unittest
from unittest import mock

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bar  # noqa: E402
from settings import bar_list  # noqa: E402

PAGE = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "ui", "bar.js"), encoding="utf-8").read()
TOO = json.loads(re.search(r"const MENU_TOO = (\[.*?\]);", PAGE).group(1))
ITEMS = [i for i in bar_list()["items"] if not i.endswith("-n")]


def menu(item, morgan=("idle", False), sensor=True, **look):
    """The menu `item` opens, as the page is told it; and the change choosing an entry of it makes."""
    said, kept = [], []
    b = mock.MagicMock()
    b.popup.kind = ""
    b.desktop.config = {"bar": {"shape": "pills", **look}, "location": {}}
    b.desktop.rotation.describe = lambda: {"auto": True, "locked": True, "sensor": sensor}
    b.popup.bridge.trayMenu.emit = lambda text: said.append(json.loads(text))
    b.describe = lambda: {}
    b.desktop.notifications.unread = lambda: 0
    b.desktop.notifications.snooze.on = False
    b.desktop.news.any_unread = lambda: False
    b.desktop.morgan_link = types.SimpleNamespace(now=morgan[0], muted=morgan[1], hers=False, watching=False, set_muted=kept.append, set_camera=lambda on: kept.append(("camera", on)))
    b.desktop.settings.apply = lambda change: kept.append(change) or ""
    for name in ("ITEM_NAMES", "OPT_IN", "REGROUP", "PERCENT", "BADGES", "TODAY_COUNTS", "NEWS_COUNTS", "WEATHER", "UNITS", "STAYS", "REVIEW", "TRAY", "APPS"):
        setattr(b, name, getattr(bar.Bar, name))
    b._asked_for = types.MethodType(bar.Bar._asked_for, b)
    b._shown = types.MethodType(bar.Bar._shown, b)
    b._set_shown = types.MethodType(bar.Bar._set_shown, b)
    with mock.patch.object(bar, "zoom_of", lambda _w: 1):
        bar.Bar.item_menu(b, item, 10)

    def choose(entry):
        kept.clear()
        bar.Bar.item_chosen(b, item, entry)
        return kept[0] if kept else None
    return (said[0] if said else None), choose


class ItemMenus(unittest.TestCase):
    def test_the_popup_is_not_for_what_morgan_began(self):
        import types
        import morgan
        shown = []
        v = types.SimpleNamespace(_refused=False, up=False, show=lambda: shown.append(1), _linger=types.SimpleNamespace(stop=lambda: None, start=lambda _ms: None),
                                  bridge=types.SimpleNamespace(event=types.SimpleNamespace(emit=lambda _t: None)))
        for state in ("thinking", "speaking", "idle", "listening"):
            morgan.Voice._heard(v, json.dumps({"type": "state", "state": state, "typed": False, "unasked": True}))
        self.assertEqual(shown, [])
        morgan.Voice._heard(v, '{"type": "state", "state": "listening", "typed": false}')
        self.assertEqual(shown, [1])

    def test_everything_has_one_by_its_own_name(self):
        for item in ITEMS + TOO:
            said, _ = menu(item)
            self.assertTrue(said and said["title"] not in ("", "Bar"), item)
            kinds = [e.get("type") for e in said["items"]]
            self.assertFalse(kinds[0] or kinds[-1] or any(a and b for a, b in zip(kinds, kinds[1:])), f"{item}: a rule with nothing by it")
            self.assertNotIn(51, [e.get("id") for e in said["items"]], f"{item}: the whole bar's autohide")
            ids = [e["id"] for e in said["items"] if "id" in e]
            self.assertEqual(len(ids), len(set(ids)), item)

    def test_their_choices(self):
        for item, look, entry, change in (("review", {}, 91, {"reviewShows": "open"}), ("review", {}, 121, {"reviewBadge": "count"}), ("clock", {}, 141, {"todayBadge": "count"}), ("clock", {}, 142, {"todayBadge": "none"}), ("clock", {}, 151, {"todayCounts": "new"}), ("tray", {}, 101, {"trayFold": True}), ("tray", {}, 1, {"tray": False}),
                                          ("apps", {"shown": ["apps"]}, 111, {"appsShow": "here"}), ("apps", {"shown": ["apps"]}, 1, {"shown": []}), ("review", {}, 1, {"hidden": ["review"]})):
            said, choose = menu(item, **look)
            self.assertIn(entry, [e.get("id") for e in said["items"]])
            self.assertEqual(choose(entry), {"bar": change})
        self.assertNotIn(1, [e.get("id") for e in menu("settings")[0]["items"]], "Settings is the way back")

    def test_the_keyboard_and_turning_the_screen_move_and_hide_as_the_rest(self):
        for item, look, change in (("osk", {}, {"hidden": ["osk"]}), ("rotate", {}, {"hidden": ["rotate"]}),
                                   ("rotate", {"sensor": False, "shown": ["rotate"]}, {"shown": []})):
            said, choose = menu(item, **look)
            ids = [e.get("id") for e in said["items"]]
            self.assertTrue({1, 60, 61, 62, 2} <= set(ids), (item, ids))
            self.assertEqual(choose(1), {"bar": change})

    def test_the_date_and_the_time_have_one_menu(self):
        self.assertIn('e.target.closest("#slot, #time") || e.target.id === "clock" ? "clock"', PAGE)
        said, choose = menu("clock")
        self.assertEqual((said["title"], [(e["label"], e["enabled"]) for e in said["items"][:2]]), ("Date and time", [("Hide date", True), ("Hide time", True)]))
        self.assertTrue({60, 61, 62, 2} <= {e.get("id") for e in said["items"]})
        self.assertEqual((choose(130), choose(131)), ({"bar": {"hidden": ["day"]}}, {"bar": {"hidden": ["time"]}}))
        # One hidden: shown again from the other, which stays.
        said, choose = menu("clock", hidden=["day"])
        self.assertEqual([(e["label"], e["enabled"]) for e in said["items"][:2]], [("Show date", True), ("Hide time", False)])
        self.assertEqual(choose(130), {"bar": {"hidden": []}})

    def test_morgan_stops_listening_and_starts(self):
        for (now, muted), label, enabled in ((("idle", False), "Stop listening", True), (("idle", True), "Start listening", True), (("absent", False), "Stop listening", False)):
            said, choose = menu("morgan", (now, muted))
            first = said["items"][0]
            self.assertEqual((first["id"], first["label"], first["enabled"]), (24, label, enabled))
            self.assertEqual(choose(24), not muted)
            self.assertEqual((said["items"][1]["label"], said["items"][1]["enabled"]), ("Turn the camera on", enabled))
            self.assertEqual(choose(25), ("camera", True))

    def test_morgan_says_whether_it_listens(self):
        import morgan  # noqa: PLC0415
        from PySide6.QtCore import QCoreApplication  # noqa: PLC0415
        app = QCoreApplication.instance() or QCoreApplication([])
        with mock.patch.object(morgan.Link, "_follow", lambda _s: None):
            link = morgan.Link()
        told = []
        link.mute.connect(told.append)
        lines = [b'{"type":"muted","on":true,"why":"battery"}\n{"type":"state","state":"idle"}\n']
        link._stream = types.SimpleNamespace(readAll=lambda: lines.pop())
        link._read()
        self.assertEqual((link.muted, link.why, link.now, told), (True, "battery", "idle", [True]))
        # The camera: as it says; held by either of two things until both are over, and told once each way.
        lines.append(b'{"type":"watching","watching":true}\n')
        link._read()
        self.assertTrue(link.watching)
        sent = []
        link._tell = sent.append
        for why, on in (("meeting", True), ("sharing", True), ("meeting", False), ("sharing", False)):
            link.hold_camera(why, on)
        self.assertEqual(sent, ["camera off hold", "camera on hold"])
        # Gone: whether it listens is asked again when it is back, not guessed.
        link._lost()
        self.assertEqual((link.muted, link.now, told), (True, "absent", [True]))
        del app


if __name__ == "__main__":
    unittest.main()
