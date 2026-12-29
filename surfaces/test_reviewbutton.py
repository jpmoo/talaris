#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""The weekly review's button as Talaris starts (review_panel.py, first_look): known at once, or once the core answers."""

import os
import sys
import unittest
from unittest import mock

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import review_panel  # noqa: E402

PANEL = next(v for v in vars(review_panel).values() if isinstance(v, type) and "first_look" in vars(v))
OPEN = {"configured": True, "open": True, "task": {"id": "e"}, "allDone": False}


class ReviewButton(unittest.TestCase):
    def panel(self):
        p = mock.MagicMock(waiting=False, left=0)
        for name in ("_waiting", "first_look", "look", "closed"):
            setattr(p, name, getattr(PANEL, name).__get__(p))
        return p

    def test_asked_until_the_core_answers(self):
        p, answers = self.panel(), [None, None, OPEN]
        with mock.patch.object(review_panel, "get_json", lambda *_a, **_k: answers.pop(0)), mock.patch.object(review_panel.QTimer, "singleShot", lambda _ms, f: f()):
            p.first_look()
        self.assertTrue(p.waiting)
        self.assertEqual((answers, p.desktop.bar.changed.call_count, p.desktop.notifications.own.called), ([], 1, False))

    def test_there_until_marked_complete(self):
        p = self.panel()
        p._waiting({**OPEN, "steps": [{"done": True}, {"done": False}, {"done": False}]})
        self.assertEqual((p.waiting, p.left), (True, 2))
        p._waiting({**OPEN, "steps": [{"done": True}], "allDone": True})
        self.assertEqual((p.waiting, p.left), (True, 0))
        p._waiting({**OPEN, "open": False, "steps": [{"done": False}]})
        self.assertEqual((p.waiting, p.left), (False, 0))

    def test_no_answer_leaves_it(self):
        p = self.panel()
        p.waiting = True
        with mock.patch.object(review_panel, "get_json", lambda *_a, **_k: None):
            p.look()
            p.closed()
        self.assertTrue(p.waiting)


if __name__ == "__main__":
    unittest.main()
