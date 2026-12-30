#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""X's windows piled as they are drawn (xstack.py, xraise.py): Zoom's sharing bar over its meeting, and nothing moved twice."""

from __future__ import annotations

import os
import sys
import unittest
from pathlib import Path

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
sys.path.insert(0, str(Path(__file__).resolve().parent))
from xraise import moves, pointable  # noqa: E402
from xstack import drawn, kept  # noqa: E402

MEETING, BAR, VIDEO, MENU, DIALOG = (("zoom", t) for t in ("Meeting", "as_toolbar", "video", "menu", "Security"))


def done(pile, todo):
    """The pile once X has done it."""
    pile = list(pile)
    for w, over in todo:
        one = next(p for p in pile if p[0] == w)
        pile.remove(one)
        pile.insert(next(i for i, p in enumerate(pile) if p[0] == over) + 1, one)
    return pile


class Moves(unittest.TestCase):
    def settles(self, pile, order):
        todo = moves(pile, order)
        after = done(pile, todo)
        self.assertEqual(moves(after, order), [])
        return todo, [p[0] for p in after]

    def test_the_bar_goes_over_the_meeting_clicked(self) -> None:
        self.assertEqual(self.settles([(1, *BAR, True), (2, *MEETING, False)], [MEETING, BAR]), ([(1, 2)], [2, 1]))

    def test_nothing_done_where_it_lies_right(self) -> None:
        self.assertEqual(moves([(2, *MEETING, False), (1, *BAR, True)], [MEETING, BAR]), [])

    def test_a_managed_window_is_never_moved_and_never_waited_for(self) -> None:
        # The floating video lies under the meeting: Hyprland's to put up, and it must not be tried again and again.
        self.assertEqual(self.settles([(3, *VIDEO, False), (1, *BAR, True), (2, *MEETING, False)], [MEETING, VIDEO, BAR]),
                         ([(1, 2)], [3, 2, 1]))

    def test_a_dialog_drawn_over_the_bar_stays_over_it(self) -> None:
        self.assertEqual(self.settles([(1, *BAR, True), (2, *MEETING, False), (4, *DIALOG, False)], [MEETING, BAR, DIALOG]),
                         ([(1, 2)], [2, 1, 4]))

    def test_a_menu_stays_over_the_bar(self) -> None:
        todo, after = self.settles([(5, *MENU, True), (1, *BAR, True), (2, *MEETING, False)], [MEETING, BAR, MENU])
        self.assertEqual(after, [2, 1, 5])

    def test_one_hyprland_has_not_named_is_left_alone(self) -> None:
        self.assertEqual(moves([(1, *BAR, True), (9, "zoom", "new menu", True)], [MEETING, BAR]), [])


class Pointable(unittest.TestCase):
    def test_zooms_bar_is_no_longer_a_tooltip(self) -> None:
        kde = "_KDE_NET_WM_WINDOW_TYPE_OVERRIDE"
        now = pointable(["_NET_WM_WINDOW_TYPE_TOOLTIP", kde, "_NET_WM_WINDOW_TYPE_NORMAL"])
        self.assertEqual(now, [kde, "_NET_WM_WINDOW_TYPE_NORMAL"])
        self.assertIsNone(pointable(now))

    def test_one_that_is_only_a_tooltip_is_a_window_after(self) -> None:
        self.assertEqual(pointable(["_NET_WM_WINDOW_TYPE_TOOLTIP"]), ["_NET_WM_WINDOW_TYPE_NORMAL"])

    def test_one_that_says_nothing_is_left(self) -> None:
        self.assertIsNone(pointable([]))

    def test_only_x_windows_carried_are_told(self) -> None:
        bar = {"xwayland": True, "class": "zoom", "title": "as_toolbar", "address": "0x1"}
        self.assertEqual(kept([bar, {**bar, "title": "tip", "address": "0x2"}, {**bar, "xwayland": False, "address": "0x3"}],
                              {"0x1", "0x3"}), [["zoom", "as_toolbar"]])


class Drawn(unittest.TestCase):
    def one(self, title, **over):
        return {"xwayland": True, "mapped": True, "hidden": False, "floating": False, "fullscreen": 0, "pinned": False,
                "class": "zoom", "title": title, "workspace": {"id": 1}, **over}

    def test_away_then_tiled_then_floating(self) -> None:
        got = drawn([self.one("bar", floating=True), self.one("meeting"), self.one("away", floating=True, workspace={"id": -5}),
                     self.one("gone", hidden=True), self.one("native", xwayland=False)], {1})
        self.assertEqual([t for _c, t in got], ["away", "meeting", "bar"])

    def test_nothing_to_do(self) -> None:
        self.assertEqual(drawn([self.one("meeting")], {1}), [])
        self.assertEqual(drawn([self.one("meeting"), self.one("bar", floating=True, workspace={"id": 2})], {1}), [])
        self.assertEqual(drawn([self.one("game", fullscreen=2), self.one("bar", floating=True)], {1}), [])


if __name__ == "__main__":
    unittest.main()
