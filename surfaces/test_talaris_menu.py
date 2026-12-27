# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""The Talaris menu's open applications (bar.py, openApps): which project each is open in, on made-up windows."""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import bar  # noqa: E402

W = lambda a, ws, recent, hidden=False: {"address": a, "class": a, "title": a, "workspace": ws, "recent": recent, "hidden": hidden}  # noqa: E731
NOW = {"windows": [W("a", -5, 1), W("b", 1, 0), W("c", -9, 2, True), W("d", -7, 3)], "focused": "b",
       "workspaces": [{"id": -5, "name": "prj_1"}, {"id": 1, "name": "1"}, {"id": -7, "name": "prj_gone"}]}
PROJECTS = [{"id": "prj_h", "name": "Home", "home": True}, {"id": "prj_1", "name": "Coding"}]


class OpenApps(unittest.TestCase):
    def said(self, one: bool) -> list:
        desk = SimpleNamespace(one_desktop=lambda: one, apps=SimpleNamespace(lookup=lambda c: {"name": c}))
        with mock.patch.object(bar.hypr, "windows", lambda: NOW), mock.patch.object(bar, "core_projects", lambda: PROJECTS):
            return [(a["app"], a["project"]) for a in json.loads(bar.BarBridge.openApps(SimpleNamespace(owner=SimpleNamespace(desktop=desk))))]

    def test_each_says_its_project(self) -> None:
        self.assertEqual(self.said(False), [("b", "Home"), ("a", "Coding"), ("c", "Hidden"), ("d", "")])

    def test_on_one_desktop_none_does(self) -> None:
        self.assertEqual([p for _, p in self.said(True)], [""] * 4)


if __name__ == "__main__":
    unittest.main()
