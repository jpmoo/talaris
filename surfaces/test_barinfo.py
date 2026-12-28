#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""What the bar's library is read from (barinfo.py), and what Settings will keep of the pills (settings.py)."""

import copy
import json
import os
import subprocess
import sys
import unittest

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import barinfo  # noqa: E402
import config  # noqa: E402
import settings  # noqa: E402

NET = """Inter-|   Receive  |  Transmit
 face |bytes packets errs drop fifo frame compressed multicast|bytes packets errs drop fifo colls carrier compressed
    lo: 900 1 0 0 0 0 0 0 900 1 0 0 0 0 0 0
  wlo1: 100 1 0 0 0 0 0 0 40 1 0 0 0 0 0 0
docker0: 70 1 0 0 0 0 0 0 70 1 0 0 0 0 0 0
  eth0: 5 1 0 0 0 0 0 0 2 1 0 0 0 0 0 0
"""


class Readings(unittest.TestCase):
    def test_only_real_networks_are_counted(self):
        self.assertEqual(barinfo.network_bytes(NET), (105, 42))

    def test_due_today_and_late(self):
        rows = [{"due": "2026-12-27"}, {"due": "2026-12-20T09:00"}, {"due": "2026-12-20", "complete": True}, {"due": None}, {"due": "2026-12-30"}]
        self.assertEqual(barinfo.due_of(rows, "2026-12-27"), {"today": 1, "late": 1})

    def test_updates_waiting(self):
        self.assertEqual(barinfo.waiting("\n69 updates can be applied immediately.\n63 of these updates are"), 69)
        self.assertEqual(barinfo.waiting("1 update can be applied"), 1)
        self.assertEqual(barinfo.waiting(""), 0)


class Kept(unittest.TestCase):
    def why(self, **bar):
        return settings.merged(copy.deepcopy(config.DEFAULTS), {"bar": bar})[1]

    def test_pills_of_known_items_once_each(self):
        self.assertEqual(self.why(), "")
        self.assertEqual(self.why(shape="pills", spread="fill", between=20, shown=["cpu"], pills={"start": [["clock", "gap1"], ["cpu"]], "end": []}), "")
        for bad in ({"start": [["clock"], ["clock"]]}, {"nowhere": []}, {"start": [["nonsense"]]}, {"start": [["clock", "fill1-up"]]}, {"start": ["clock"]}, {"start": [[1]]}):
            self.assertNotEqual(self.why(pills=bad), "", bad)

    def test_what_the_page_makes_of_a_pill_that_fills_is_kept(self):
        """Made by the page's own code (ui/barlayout.js), as Settings sends it: the two must agree on what a pill may hold."""
        page = """const fs = require("fs"), vm = require("vm"); const L = vm.runInThisContext(["barlist", "barlayout"].map((f) => fs.readFileSync(`${process.argv[1]}/${f}.js`, "utf8")).join("\\n") + "\\n;BarLayout");
        const from = L.pills({ shown: ["apps"] }); console.log(JSON.stringify([...["left", "center", "right"].map((how) => L.filling(from, "apps", how)), L.filling(L.filling(from, "apps", "left"), "clock", "center")]));"""
        ui = os.path.join(os.path.dirname(os.path.abspath(__file__)), "ui")
        for pills in json.loads(subprocess.run(["node", "-e", page, ui], capture_output=True, text=True, check=True).stdout):
            self.assertIn("fill1", json.dumps(pills))
            self.assertEqual(self.why(shape="pills", shown=["apps"], pills=pills), "")

    def test_the_rest(self):
        self.assertNotEqual(self.why(between=99), "")
        self.assertNotEqual(self.why(spread="up"), "")
        self.assertNotEqual(self.why(words="x" * 61), "")


unittest.main()
