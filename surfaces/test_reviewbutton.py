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
        p = mock.MagicMock(waiting=False, steps_left=0)
        for name in ("_waiting", "first_look", "look", "closed"):
            setattr(p, name, getattr(PANEL, name).__get__(p))
        return p

    def test_no_panel_hides_what_a_panel_does(self):
        """A count named as one of the panel's own steps (`left`) kept the review on the screen, unseen, taking every click."""
        import ast
        import overlay
        panel = next(v for v in vars(overlay).values() if isinstance(v, type) and "file_away" in vars(v))
        does = {k for k, v in vars(panel).items() if callable(v) and not k.startswith("__")}
        here = os.path.dirname(os.path.abspath(__file__))
        for name in sorted(n for n in os.listdir(here) if n.endswith(".py") and not n.startswith("test_") and n != "overlay.py"):
            with open(os.path.join(here, name), encoding="utf-8") as f:
                tree = ast.parse(f.read())
            for cls in (n for n in ast.walk(tree) if isinstance(n, ast.ClassDef) and any(getattr(b, "id", getattr(b, "attr", "")) == panel.__name__ for b in n.bases)):
                own = {t.id for n in cls.body if isinstance(n, (ast.Assign, ast.AnnAssign)) for t in (n.targets if isinstance(n, ast.Assign) else [n.target]) if isinstance(t, ast.Name)}
                own |= {n.attr for n in ast.walk(cls) if isinstance(n, ast.Attribute) and isinstance(n.ctx, ast.Store) and getattr(n.value, "id", "") == "self"}
                self.assertEqual(own & does, set(), f"{name}: {cls.name}")

    def test_asked_until_the_core_answers(self):
        p, answers = self.panel(), [None, None, OPEN]
        with mock.patch.object(review_panel, "get_json", lambda *_a, **_k: answers.pop(0)), mock.patch.object(review_panel.QTimer, "singleShot", lambda _ms, f: f()):
            p.first_look()
        self.assertTrue(p.waiting)
        self.assertEqual((answers, p.desktop.bar.changed.call_count, p.desktop.notifications.own.called), ([], 1, False))

    def test_there_until_marked_complete(self):
        p = self.panel()
        p._waiting({**OPEN, "steps": [{"done": True}, {"done": False}, {"done": False}]})
        self.assertEqual((p.waiting, p.steps_left), (True, 2))
        p._waiting({**OPEN, "steps": [{"done": True}], "allDone": True})
        self.assertEqual((p.waiting, p.steps_left), (True, 0))
        p._waiting({**OPEN, "open": False, "steps": [{"done": False}]})
        self.assertEqual((p.waiting, p.steps_left), (False, 0))

    def test_no_answer_leaves_it(self):
        p = self.panel()
        p.waiting = True
        with mock.patch.object(review_panel, "get_json", lambda *_a, **_k: None):
            p.look()
            p.closed()
        self.assertTrue(p.waiting)


if __name__ == "__main__":
    unittest.main()
