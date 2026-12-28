#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""The bar's applications (dock.py, `_tell_bar`), and that they answer as the dock does."""

import json
import os
import sys
import types
import unittest
from unittest import mock

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import dock  # noqa: E402
import hypr  # noqa: E402


def window(address, app, workspace, recent, hidden=False):
    return {"address": address, "class": app, "title": address, "workspace": workspace, "recent": recent, "hidden": hidden, "pid": 1}


NOW = {"active": 1, "activeTarget": "one", "focused": "0xa", "workspaces": [{"id": 1, "name": "boat"}, {"id": 2, "name": "shed"}],
       "windows": [window("0xa", "web", 1, 0), window("0xb", "web", 2, 1), window("0xc", "mail", 2, 2), window("0xd", "note", 9, 3, True)]}


class Fake:
    """A dock with nothing of the screen in it."""

    _gather, _tell_bar, item, press = dock.Dock._gather, dock.Dock._tell_bar, dock.Dock.item, dock.Dock.press

    def __init__(self, shown=("apps",), one=False):
        self.said = []
        self.items, self.bar_items, self.bar_last = {}, {}, "[]"
        bar = types.SimpleNamespace(bridge=types.SimpleNamespace(apps=types.SimpleNamespace(emit=self.said.append)))
        self.desktop = types.SimpleNamespace(config={"dock": {"pinned": ["files"]}, "bar": {"shown": list(shown)}}, project={"id": "boat"}, bar=bar, one_desktop=lambda: one)
        self.apps = types.SimpleNamespace(by_id=lambda i: {"name": i.title(), "icon": i}, lookup=lambda c: {"id": c, "name": c.title(), "icon": c})

    def _project_name(self, key):
        return key.title()

    def clicks(self, _key):
        return {}

    def tell(self):
        self._tell_bar(NOW, lambda i: i["name"])
        return json.loads(self.bar_last)


class OpenApps(unittest.TestCase):
    def setUp(self):
        for name in ("single_window",):
            p = mock.patch.object(dock, name, lambda _c: "bring")
            p.start()
            self.addCleanup(p.stop)

    def test_this_projects_first_then_the_pins_then_the_others(self):
        told = Fake().tell()
        got = {a["key"]: a for a in told}
        # web is open here; files pinned and not open, note hidden: both a press from being here; mail is another project's.
        self.assertEqual([a["key"] for a in told], ["web", "files", "note", "mail"])
        self.assertEqual({k: (a["lit"], a["away"]) for k, a in got.items()},
                         {"web": (True, False), "files": (False, False), "note": (False, False), "mail": (False, True)})
        self.assertEqual(got["web"]["windows"], [{"focused": True, "hidden": False}, {"focused": False, "hidden": False}])
        self.assertEqual(got["files"]["windows"], [])

    def test_one_kept_in_another_project_is_with_the_others(self):
        fake = Fake()
        fake.desktop.config["dock"]["stays"] = {"files": "shed"}
        self.assertEqual([a["key"] for a in fake.tell()], ["web", "note", "files", "mail"])

    def test_on_one_desktop_none_is_lit_over_the_rest(self):
        told = Fake(one=True).tell()
        self.assertFalse(any(a["lit"] or a["away"] for a in told))
        self.assertEqual([a["key"] for a in told], ["files", "mail", "note", "web"])  # the pin first

    def test_off_the_bar_nothing_is_kept_and_nothing_said(self):
        fake = Fake(shown=())
        self.assertEqual((fake.tell(), fake.bar_items, fake.said), ([], {}, []))

    def test_told_only_when_it_changes(self):
        fake = Fake()
        fake.tell()
        fake.tell()
        self.assertEqual(len(fake.said), 1)

    def test_a_press_goes_round_the_windows_here_and_elsewhere_only_with_none_here(self):
        fake, went = Fake(), []
        fake.tell()
        with mock.patch.object(hypr, "focus", went.append), mock.patch.object(hypr, "show", lambda a: went.append(f"show {a}")):
            fake.press("web", bar=True)
            fake.press("mail", bar=True)
            fake.press("note", bar=True)
            fake.press("web")  # not the dock's: nothing
        self.assertEqual(went, ["0xa", "0xc", "show 0xd"])


if __name__ == "__main__":
    unittest.main()
