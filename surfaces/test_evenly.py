#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""A page's window is a size that comes out even on the screen (evenly.py)."""
import os

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")

from PySide6.QtWidgets import QApplication, QWidget  # noqa: E402

from evenly import QT_SCALE, Evenly, even, near  # noqa: E402

# The sizes seen to lose a column (or not) on the laptop, 1.25 and 1.25.
assert even(1210, 1.25, 1.25) == 1209
assert even(961, 1.25, 1.25) == 960
assert even(960, 1.25, 1.25) == 960
assert even(1229, 1.25, 1.25) == 1229, "the whole screen's width stays"

for qt in (1.0, 1.2, 1.25, 1.5, 2.0):
    for screen in (1.0, 1.25, 4 / 3, 1.5, 1.6, 2.0):
        for units in range(200, 2000):
            u = even(units, screen, qt)
            assert units - 16 < u <= units
            assert near(u * qt * screen) == near(near(u * qt) * screen), (units, qt, screen)
            assert even(u, screen, qt) == u, "settled at once: never resized again and again"
            if qt == 1.0:
                assert u == units

app = QApplication([])
w = QWidget()
keep = Evenly(w)
w.resize(961, 700)
w.show()
keep.settle()
app.processEvents()
assert w.width() == even(961, w.devicePixelRatioF() / QT_SCALE)
print("test_evenly: ok")
