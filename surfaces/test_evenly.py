#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""A page's window is a size that comes out even on the screen (evenly.py)."""
import os

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")

from PySide6.QtWidgets import QApplication, QWidget  # noqa: E402

import layershell  # noqa: E402
from evenly import QT_SCALE, Evenly, even, even_up, near  # noqa: E402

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
            up = even_up(units, screen, qt)
            assert units <= up < units + 16 and even(up, screen, qt) == up, (units, qt, screen)

app = QApplication([])
w = QWidget()
keep = Evenly(w)
w.resize(961, 700)
w.show()
keep.settle()
app.processEvents()
assert w.width() == even(961, w.devicePixelRatioF() / QT_SCALE)
# The popup under the bell, 299 across, and so every panel: a little larger, never smaller; what is stretched, left.
assert even_up(299, 1.25, 1.25) == 300
from unittest import mock  # noqa: E402
with mock.patch.object(layershell, "QT_SCALE", 1.25), mock.patch.object(layershell, "even_up", lambda u, screen: even_up(u, 1.25, 1.25)):
    P, A = layershell.Placement, layershell
    got = layershell.evened(P(A.OVERLAY, A.ANCHOR_TOP | A.ANCHOR_RIGHT, 299, 668))
    assert got.width == 300 and got.height == even_up(668, 1.25, 1.25)
    bar = P(A.OVERLAY, A.ANCHOR_TOP | A.ANCHOR_LEFT | A.ANCHOR_RIGHT, 299, 0)
    assert layershell.evened(bar) is bar
print("test_evenly: ok")
