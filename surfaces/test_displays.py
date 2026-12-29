# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""A mirror in the built-in screen's shape (displays.py, `mirror_mode`): `python3 surfaces/test_displays.py`, and by `pnpm test`."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from displays import _shape_ok, external, mirror_mode  # noqa: E402

failed = 0


def check(name: str, got, want) -> None:
    global failed
    if got != want:
        failed += 1
    print(f"{'ok' if got == want else 'NOT OK'} - {name}" + ("" if got == want else f": {got!r}, not {want!r}"))


laptop = {"width": 1920, "height": 1200}
tv = {"width": 1920, "height": 1080, "availableModes": ["1920x1080@60.00Hz", "4096x2160@24.00Hz", "1600x1200@60.00Hz",
                                                       "1680x1050@59.88Hz", "1680x1050@59.95Hz", "1280x800@60.00Hz"]}
check("a 16:9 TV mirrors a 16:10 laptop at its largest 16:10 mode, nearest 60 Hz", mirror_mode(tv, laptop), "1680x1050@59.95")
check("one with no mode of that shape, at its preferred", mirror_mode({"availableModes": ["1920x1080@60.00Hz"]}, laptop), "preferred")
check("a portrait panel turned to landscape (a Chuwi MiniBook X): as it is seen", mirror_mode(tv, {"width": 1200, "height": 1920, "transform": 3}), "1680x1050@59.95")
check("at 1920x1080 it is not yet in shape", _shape_ok(tv, "1680x1050@59.95"), False)
check("at 1680x1050 it is", _shape_ok({"width": 1680, "height": 1050}, "1680x1050@59.95"), True)
# A machine with no built-in screen (the deck on an HDMI panel): its one screen is its own, not plugged in beside it.
check("a lone HDMI screen is not external", external([{"name": "HDMI-A-1", "id": 0}]), [])
check("a second one is", [m["name"] for m in external([{"name": "HDMI-A-1", "id": 0}, {"name": "HDMI-A-2", "id": 1}])], ["HDMI-A-2"])
check("beside a built-in screen, HDMI is external", [m["name"] for m in external([{"name": "eDP-1", "id": 0}, {"name": "HDMI-A-1", "id": 1}])], ["HDMI-A-1"])
sys.exit(1 if failed else 0)

