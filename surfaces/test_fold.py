# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""A tablet told from a laptop by two accelerometers (fold.py): run with `python3 surfaces/test_fold.py`, and by `pnpm test`."""

import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fold import angle, folded, own_devices, to_silence  # noqa: E402

failed = 0


def check(name: str, ok: bool, said: object = "") -> None:
    global failed
    if not ok:
        failed += 1
        print(f"not ok: {name} {said}")


def held(open_: float, base: float, side: float = 0) -> tuple:
    """Both sensors, open this far, the base's at this angle about the hinge, and the hinge lifted out of level."""
    def v(a: float) -> tuple:
        a, s = math.radians(a), math.radians(side)
        return math.sin(a) * math.cos(s), math.sin(s), math.cos(a) * math.cos(s)
    return v(base + open_), v(base)


for base in (180, 90, 0, -40):
    for want in (30, 95, 124, 180, 270, 350):
        got = angle(*held(want, base))
        check(f"open {want}, base at {base}", got is not None and abs(got - want) < 0.01, got)
check("hinge upright: not told", angle(*held(124, 180, 80)) is None)
check("hinge half lifted: told", abs((angle(*held(124, 180, 45)) or 0) - 124) < 0.01)
check("shaken: not told", angle((0.2, 0, 0.2), (0, 0, -1)) is None)

# As it was read with the machine open on a table, the offset taken off (2026-12-29).
got = angle((-0.689, -0.031, 0.517 + 0.28), (0.007, 0, -1.341 + 0.28))
check("the machine itself, open on a table", got is not None and 110 < got < 150, got)
check("a laptop at 124", not folded(False, 124, False))
check("a tablet at 350", folded(False, 350, False))
check("a tablet all the way round", folded(False, 3, False))
check("shut, and as near", not folded(False, 3, True))
check("between: as it was", folded(True, 200, False) and not folded(False, 200, False))
check("opened again", not folded(True, 170, False))
check("not told: as it was", folded(True, None, False) and not folded(False, None, False))

listed = """I: Bus=0011 Vendor=0001 Product=0001 Version=ab41
N: Name="AT Translated Set 2 keyboard"

I: Bus=0018 Vendor=0911 Product=5288 Version=0100
N: Name="AMR12174:00 0911:5288"

I: Bus=0003 Vendor=046d Product=c077 Version=0111
N: Name="Logitech USB Mouse"
"""
devices = {"keyboards": [{"name": n} for n in ("power-button", "at-translated-set-2-keyboard", "keychron-k2")],
           "mice": [{"name": n} for n in ("amr12174:00-0911:5288", "amr12174:00-0911:5288-1", "logitech-usb-mouse")]}
got = to_silence(devices, own_devices(listed))
check("its own, and no other", got == ["at-translated-set-2-keyboard", "amr12174:00-0911:5288", "amr12174:00-0911:5288-1"], got)

print(f"fold: {failed} failed" if failed else "fold: ok")
sys.exit(1 if failed else 0)
