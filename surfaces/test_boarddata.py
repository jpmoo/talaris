# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""The boards' events (boarddata.py): the calendars the calendar shows, and no others. The core is a stand-in."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import boarddata  # noqa: E402

CONFIG = {"calendar": {"hidden": ["feed:a&b"], "muted": ["talaris"]}}


class Calendars(unittest.TestCase):
    def test_those_switched_off_are_not_asked_for_nor_shown(self) -> None:
        asked = []

        def core(path, fallback=None, timeout=10):
            asked.append(path)
            if path.startswith("/calendar/view"):
                return {"calendars": [{"id": "acct", "color": "#111111"}], "items": [{"calendar": "acct", "title": "Staff"}]}
            return [{"calendar": "talaris", "title": "Off"}, {"calendar": "plug", "title": "On"}]
        was, boarddata.get_json = boarddata.get_json, core
        try:
            got = boarddata.read_calendars(CONFIG, 1, 2)
        finally:
            boarddata.get_json = was
        self.assertEqual([(e["title"], e.get("color")) for e in got], [("Staff", "#111111"), ("On", None)])
        self.assertEqual(asked[0], "/calendar/view?from=1&to=2&without=feed%3Aa%26b&without=talaris&untaken=1")

    def test_with_none_off_every_calendar_is_asked_for(self) -> None:
        self.assertEqual(boarddata.view_path({}, 1, 2), "/calendar/view?from=1&to=2")


if __name__ == "__main__":
    unittest.main()
