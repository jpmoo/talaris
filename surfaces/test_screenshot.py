# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""Choosing a region for a screenshot (screenshot.py, Picker): on a blank picture, no screen taken."""

from __future__ import annotations

import os
import sys
import time
import types
import unittest
from pathlib import Path

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
sys.path.insert(0, str(Path(__file__).resolve().parent))
from PIL import Image  # noqa: E402
from PySide6.QtCore import QEvent, QPointF, QRect, Qt  # noqa: E402
from PySide6.QtGui import QKeyEvent, QMouseEvent  # noqa: E402
from PySide6.QtWidgets import QApplication  # noqa: E402

import screenshot  # noqa: E402

APP = QApplication.instance() or QApplication([])
LEFT, RIGHT = Qt.MouseButton.LeftButton, Qt.MouseButton.RightButton


class Region(unittest.TestCase):
    def setUp(self) -> None:
        self.p = screenshot.Picker(Image.new("RGB", (800, 600)), "region", [])
        self.p.resize(800, 600)
        self.p.show()
        self.got: list = []
        self.p.picked.connect(lambda r: self.got.append((r.left(), r.top(), r.right(), r.bottom())))
        self.p.cancelled.connect(lambda: self.got.append("cancelled"))

    def tearDown(self) -> None:
        self.p.deleteLater()

    def send(self, kind, x, y, button):
        at = QPointF(x, y)
        APP.sendEvent(self.p, QMouseEvent(kind, at, at, button, button, Qt.KeyboardModifier.NoModifier))

    def press(self, x, y, button=LEFT):
        self.send(QEvent.Type.MouseButtonPress, x, y, button)

    def move(self, x, y):
        self.send(QEvent.Type.MouseMove, x, y, Qt.MouseButton.NoButton)

    def release(self, x, y, button=LEFT):
        self.send(QEvent.Type.MouseButtonRelease, x, y, button)

    def click(self, x, y, button=LEFT):
        self.press(x, y, button)
        self.release(x, y, button)

    def settle(self):
        until = time.monotonic() + screenshot.DROPPED_MS / 1000 + 0.08
        while time.monotonic() < until:
            APP.processEvents()
            time.sleep(0.005)

    def test_dragged(self):
        self.press(100, 100)
        self.move(300, 200)
        self.release(300, 200)
        self.settle()
        self.assertEqual(self.got, [(100, 100, 300, 200)])

    def test_two_corners_clicked_either_way_round(self):
        self.click(300, 200)
        self.move(150, 150)
        self.p.grab()
        self.click(100, 100)
        self.settle()
        self.assertEqual(self.got, [(100, 100, 300, 200)])

    def test_the_first_corner_clicked_twice_waits_for_the_other(self):
        self.click(100, 100)
        self.click(101, 100)
        self.assertEqual(self.got, [])
        self.click(300, 200)
        self.settle()
        self.assertEqual(self.got, [(100, 100, 300, 200)])

    def test_a_drag_dropped_goes_on(self):
        self.press(100, 100)
        self.move(200, 150)
        self.release(200, 150)
        self.press(205, 150)
        self.move(400, 300)
        self.release(400, 300)
        self.settle()
        self.assertEqual(self.got, [(100, 100, 400, 300)])

    def test_a_drag_dropped_with_the_pointer_still_going_waits_for_a_click(self):
        self.press(100, 100)
        self.move(200, 150)
        self.release(200, 150)
        self.move(320, 240)
        self.settle()
        self.assertEqual(self.got, [])
        self.click(400, 300)
        # Marked for a moment first: moving on, or a click more, changes nothing.
        self.assertEqual((self.got, self.p.marked), ([], True))
        self.move(500, 500)
        self.click(500, 500)
        self.settle()
        self.assertEqual(self.got, [(100, 100, 400, 300)])

    def test_a_second_finger_does_not_end_a_drag(self):
        self.press(100, 100)
        self.move(200, 150)
        self.click(200, 150, RIGHT)
        self.move(300, 200)
        self.release(300, 200)
        self.settle()
        self.assertEqual(self.got, [(100, 100, 300, 200)])

    def test_right_click_starts_over_then_cancels(self):
        self.click(100, 100)
        self.click(200, 200, RIGHT)
        self.assertEqual((self.got, self.p.start), ([], None))
        self.click(200, 200, RIGHT)
        self.assertEqual(self.got, ["cancelled"])

    def test_escape_cancels_a_region_just_let_go(self):
        self.press(100, 100)
        self.move(300, 200)
        self.release(300, 200)
        APP.sendEvent(self.p, QKeyEvent(QEvent.Type.KeyPress, Qt.Key.Key_Escape, Qt.KeyboardModifier.NoModifier))
        self.settle()
        self.assertEqual(self.got, ["cancelled"])


class Scrolled(unittest.TestCase):
    def test_a_region_on_a_screen_that_stands_turned_is_the_one_drawn(self):
        """A Chuwi MiniBook X's: 1200 by 1920 as Hyprland says it, 1280 by 800 as it is seen."""
        for mon, want in (({"width": 1200, "height": 1920, "scale": 1.5, "transform": 3, "x": 0, "y": 0}, "80,40 960x400"),
                          ({"width": 1920, "height": 1200, "scale": 1.5, "transform": 0, "x": 0, "y": 0}, "80,40 960x400")):
            took, surface = [], screenshot.LayerSurface
            screen = APP.primaryScreen().geometry()
            f = screen.width() / 1280
            shot = types.SimpleNamespace(_scroll=lambda geometry, r, s: took.append(geometry), _windows=screenshot.Shot._windows, look=None)
            screenshot.LayerSurface = lambda *_a, **_k: types.SimpleNamespace(apply=lambda _p: None)
            try:
                screenshot.Shot._pick(shot, Image.new("RGB", (1920, 1200)), "scroll", mon)
            finally:
                screenshot.LayerSurface = surface
            shot.picker.picked.emit(QRect(round(80 * f), round(40 * f), round(960 * f), round(400 * f)))
            got = [int(v) for v in took[0].replace(" ", ",").replace("x", ",").split(",")]
            for a, b in zip(got, [int(v) for v in want.replace(" ", ",").replace("x", ",").split(",")]):
                self.assertAlmostEqual(a, b, delta=2)


if __name__ == "__main__":
    unittest.main()
