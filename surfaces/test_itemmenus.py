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


def menu(item, **look):
    """The menu `item` opens, as the page is told it; and the change choosing an entry of it makes."""
    said, kept = [], []
    b = mock.MagicMock()
    b.popup.kind = ""
    b.desktop.config = {"bar": {"shape": "pills", **look}, "location": {}}
    b.desktop.rotation.describe = lambda: {"auto": True, "locked": True}
    b.popup.bridge.trayMenu.emit = lambda text: said.append(json.loads(text))
    b.describe = lambda: {}
    b.desktop.notifications.unread = lambda: 0
    b.desktop.notifications.snooze.on = False
    b.desktop.news.any_unread = lambda: False
    b.desktop.settings.apply = lambda change: kept.append(change) or ""
    for name in ("ITEM_NAMES", "OPT_IN", "REGROUP", "PERCENT", "BADGES", "NEWS_COUNTS", "WEATHER", "UNITS", "STAYS", "REVIEW", "TRAY", "APPS"):
        setattr(b, name, getattr(bar.Bar, name))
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
        for item, look, entry, change in (("review", {}, 91, {"reviewShows": "open"}), ("review", {}, 121, {"reviewBadge": "count"}), ("tray", {}, 101, {"trayFold": True}), ("tray", {}, 1, {"tray": False}),
                                          ("apps", {"shown": ["apps"]}, 111, {"appsShow": "here"}), ("apps", {"shown": ["apps"]}, 1, {"shown": []}), ("review", {}, 1, {"hidden": ["review"]})):
            said, choose = menu(item, **look)
            self.assertIn(entry, [e.get("id") for e in said["items"]])
            self.assertEqual(choose(entry), {"bar": change})
        self.assertNotIn(1, [e.get("id") for e in menu("settings")[0]["items"]], "Settings is the way back")


if __name__ == "__main__":
    unittest.main()
