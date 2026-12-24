# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""Which window the keys go to as a panel goes, in the carousel (sides.py, `keys_for`): `python3 surfaces/test_sides.py`, and by `pnpm test`."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sides import keys_for  # noqa: E402

failed = 0


def check(name: str, got, want) -> None:
    global failed
    if got != want:
        failed += 1
    print(f"{'ok' if got == want else 'NOT OK'} - {name}" + ("" if got == want else f": {got!r}, not {want!r}"))


HOME, CODING = 1, -1337
NONE = ("", 0.0)


def win(address: str, ws: int, used: int, name: str = "", **more) -> dict:
    return {"address": address, "workspace": {"id": ws, "name": name or str(ws)}, "focusHistoryID": used, "mapped": True, **more}


away = [win("0xc1", CODING, 0), win("0xc2", CODING, 1)]
here = [win("0xh1", HOME, 3), win("0xh2", HOME, 2)]
check("an empty desktop gone to: none, not the window left behind", keys_for("0xc1", HOME, away, NONE, 10.0), "")
check("a desktop gone to with windows: the last used there", keys_for("0xc1", HOME, away + here, NONE, 10.0), "0xh2")
check("the one in use, here", keys_for("0xh1", HOME, away + here, NONE, 10.0), "0xh1")
check("the one in use, pinned from another desktop", keys_for("0xp", HOME, [win("0xp", CODING, 0, pinned=True)], NONE, 10.0), "0xp")
check("the one in use, in a scratchpad over this desktop", keys_for("0xs", HOME, here + [win("0xs", -98, 0, "special:x")], NONE, 10.0), "0xs")
check("one just asked forward, here", keys_for("0xh2", HOME, here, ("0xh1", 9.0), 10.0), "0xh1")
check("one asked forward on another desktop: not it", keys_for("0xh1", HOME, away + here, ("0xc1", 9.0), 10.0), "0xh1")
check("none in use: the last used here", keys_for("", HOME, away + here, NONE, 10.0), "0xh2")

sys.exit(1 if failed else 0)
