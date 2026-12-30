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


def insets_of(d):
    return Desk.insets(d)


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

# Over the windows: out past the carousel's gaps to the bar and the screen's edges, nothing of a window left in them.
import spacers  # noqa: E402

for carousel, gaps, wanted in ((False, {}, (0, 0, 0, 0)), (True, {"left": 10, "right": 10}, (-10, -8, -10, -8)),
                               (True, {"left": 10, "right": 10, "bottom": 10}, (-10, -8, -10, -10))):
    spacers.held = lambda edge, gaps=gaps: gaps.get(edge, 0)
    assert Desk.reach(desk(carousel=carousel, dock="bottom" not in gaps)) == wanted, (carousel, gaps)
assert Desk.kept(desk(over=True)) == insets_of(desk()), "its wallpaper is drawn over the real one, as the widgets keep in from it"

# The widgets slide in only where no window does (surfaces.py, `_slide_toward`), and not while shown over the windows.
import hypr  # noqa: E402

there = [{"mapped": True, "workspace": {"name": "prj_b"}}, {"mapped": True, "workspace": {"name": hypr.HIDDEN}}]
hypr.clients = lambda: there
assert hypr.any_window_on(("prj_home", "prj_b"), "prj_home")
assert not hypr.any_window_on(("prj_home", "prj_c"), "prj_home"), "a hidden window, or another project's, is not seen"
there.append({"mapped": True, "workspace": {"name": "2"}})
assert hypr.any_window_on(("prj_home", "prj_c"), "prj_home"), "a numbered desktop is Home's"

slid = []
fake = desk()
fake.bridge = types.SimpleNamespace(slid=types.SimpleNamespace(emit=slid.append))
Desk.slide_in(fake, "left")
fake.showing = True
Desk.slide_in(fake, "right")
assert slid == ["left"]
print("test_desk: ok")
