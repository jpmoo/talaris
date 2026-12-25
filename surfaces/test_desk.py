#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""The desktop's widgets keep one place whichever desktop is gone to (desk.py, `insets`)."""
import os
import types

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")

from desk import Desk  # noqa: E402


def desk(carousel=False, empty=False, hidden=(), dock=True, over=False, zoom=1.0):
    bar = types.SimpleNamespace(edge="top", depth=lambda: 34)
    dock_ = types.SimpleNamespace(edge="bottom", thickness=lambda: 46, empty=empty)
    desktop = types.SimpleNamespace(bar=bar, dock=dock_, config={"dock": {"enabled": dock}}, hides=lambda which: which in hidden,
                                    edge_gap=lambda which: 8 if carousel else 0)
    return types.SimpleNamespace(desktop=desktop, arrange=over, showing=False, view=types.SimpleNamespace(zoomFactor=lambda: zoom))


def insets(**k):
    e = Desk.insets(desk(**k))
    return (e["top"], e["right"], e["bottom"], e["left"])


assert insets() == (34, 0, 46, 0)
assert insets(carousel=True) == insets(), "the carousel's gaps are the windows', not the widgets'"
assert insets(empty=True) == insets(), "a desktop with nothing on its dock is laid out as the rest"
assert insets(hidden=("dock",)) == (34, 0, 0, 0)
assert insets(hidden=("bar", "dock")) == (0, 0, 0, 0)
assert insets(dock=False) == (34, 0, 0, 0)
assert insets(zoom=2.0) == (17, 0, 23, 0), "in the page's own pixels"
assert insets(over=True) == (0, 0, 0, 0), "over the windows, the surface keeps clear by itself"
print("test_desk: ok")
