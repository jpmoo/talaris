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
    _doc_item, _pinned_said, _in_sections = dock.Dock._doc_item, dock.Dock._pinned_said, staticmethod(dock.Dock._in_sections)

    def __init__(self, shown=("apps",), one=False):
        self.said = []
        self.items, self.bar_items, self.bar_last = {}, {}, "[]"
        bar = types.SimpleNamespace(bridge=types.SimpleNamespace(apps=types.SimpleNamespace(emit=self.said.append)))
        self.desktop = types.SimpleNamespace(config={"dock": {"pinned": ["files"]}, "bar": {"shown": list(shown)}}, project={"id": "boat"}, bar=bar, one_desktop=lambda: one)
        self.apps = types.SimpleNamespace(by_id=lambda i: {"name": i.title(), "icon": i}, lookup=lambda c: {"id": c, "name": c.title(), "icon": c})

    def _project_name(self, key):
        return key.title()

    def _other_projects(self, here):
        return {k: v for k, v in {"boat": "Boat", "shed": "Shed", "home": "Home"}.items() if k != here}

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

    def places(self, fake):
        return [(a["key"], a["place"], a["said"]) for a in fake.tell()]

    def test_three_sections(self):
        fake = Fake()
        fake.desktop.config["dock"]["pinnedIn"] = {"boat": ["ink"], "shed": ["saw"], "home": ["saw"], "gone": ["old"]}
        self.assertEqual(self.places(fake), [
            ("files", "all", "Pinned everywhere"),
            ("ink", "here", "Pinned here"), ("note", "here", "Not pinned"), ("web", "here", "Not pinned"),
            ("saw", "elsewhere", "Pinned in Shed, Home"), ("mail", "elsewhere", "Not pinned")])
        got = {a["key"]: a for a in fake.tell()}
        self.assertEqual([k for k, a in got.items() if a["lit"]], ["web"])
        self.assertEqual(got["web"]["windows"], [{"focused": True, "hidden": False}, {"focused": False, "hidden": False}])

    def test_the_pin_says_the_section_wherever_it_is_open(self):
        fake = Fake()
        fake.desktop.config["dock"].update(pinned=["mail"], pinnedIn={"shed": ["web"]})  # mail is open in the shed, web here
        self.assertEqual(self.places(fake), [("mail", "all", "Pinned everywhere"), ("note", "here", "Not pinned"), ("web", "elsewhere", "Pinned in Shed")])

    def test_pinned_here_and_elsewhere_is_here(self):
        fake = Fake()
        fake.desktop.config["dock"].update(pinned=[], pinnedIn={"boat": ["web"], "shed": ["web"]})
        self.assertIn(("web", "here", "Pinned here and in Shed"), self.places(fake))

    def test_kept_is_said_and_one_pinned_and_kept_elsewhere_starts_there(self):
        fake, went = Fake(), []
        fake.desktop.config["dock"].update(pinnedIn={"shed": ["saw"]}, stays={"files": "shed", "saw": "shed"})
        said = {k: (place, text) for k, place, text in self.places(fake)}
        self.assertEqual((said["files"], said["saw"]), (("all", "Pinned everywhere, kept in Shed"), ("elsewhere", "Pinned in Shed")))
        fake.go_kept = lambda item: went.append(item["key"])
        fake.press("saw", bar=True)
        self.assertEqual(went, ["saw"])

    def test_go_starts_it_where_it_is_pinned(self):
        fake, started = Fake(), []
        fake._pinned_only_in = lambda item: dock.Dock._pinned_only_in(fake, item)
        fake.start_in = lambda project, app: started.append((project, app))
        fake.apps.is_launchable = lambda _i: True
        fake.desktop.launcher = types.SimpleNamespace(call_app=lambda app: started.append(("here", app)), app_windows=lambda _a: [])
        fake.desktop.config["dock"]["pinnedIn"] = {"boat": ["ink"], "shed": ["saw", "ink"]}
        fake.clicks = lambda _k: {"click": "go", "shift": "bring", "ctrl": "new"}
        fake.tell()
        fake.press("saw", bar=True)
        self.assertEqual(started, [("shed", "saw")])
        # Pinned here too, or pressed to have it here: started here.
        fake.press("ink", bar=True)
        fake.press("saw", "shift", bar=True)
        self.assertEqual(started[1:], [("here", "ink"), ("here", "saw")])

    def test_a_site_as_an_application_has_no_program_of_its_own(self):
        import apps  # noqa: PLC0415
        self.assertEqual(apps._program("/bin/true --profile-directory=Default --app=https://example.org/"), "")
        self.assertTrue(apps._program("/bin/true %U"))

    def test_which_of_them(self):
        fake = Fake()
        fake.desktop.config["dock"]["pinnedIn"] = {"shed": ["saw"]}
        keys = lambda: [a["key"] for a in fake.tell()]  # noqa: E731
        self.assertEqual(keys(), ["files", "note", "web", "saw", "mail"])
        fake.desktop.config["bar"]["appsShow"] = "here"
        self.assertEqual(keys(), ["files", "note", "web"])
        fake.desktop.config["bar"]["appsShow"] = "open"
        self.assertEqual(keys(), ["note", "web", "mail"])

    def test_a_document_pinned_elsewhere(self):
        fake = Fake()
        fake.desktop.config["dock"]["docs"] = [{"id": "d", "name": "Plan", "kind": "url", "target": "http://x", "app": "web", "where": "shed"}]
        with mock.patch.object(dock.docs, "shows", lambda _d, w, _a: w["class"] == "web"), mock.patch.object(dock.docs, "is_browser", lambda *_a: True):
            got = {a["key"]: a for a in fake.tell()}
        self.assertEqual((got["doc:d"]["place"], got["doc:d"]["said"]), ("elsewhere", "Pinned in Shed"))
        # Its window there is its own; the one here stays the browser's.
        self.assertEqual((len(got["doc:d"]["windows"]), len(got["web"]["windows"]), got["web"]["lit"]), (1, 1, True))

    def test_on_one_desktop_what_is_open_is_all_here(self):
        told = Fake(one=True).tell()
        self.assertFalse(any(a["lit"] for a in told))
        self.assertEqual([(a["key"], a["place"]) for a in told], [("files", "all"), ("mail", "here"), ("note", "here"), ("web", "here")])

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
