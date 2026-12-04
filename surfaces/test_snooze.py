# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""Notifications snoozed (snooze.py): run with `python3 surfaces/test_snooze.py`, and by `pnpm test`."""

import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from snooze import Snooze, second_display  # noqa: E402

failed = 0


def check(name: str, got, want) -> None:
    global failed
    if got != want:
        failed += 1
    print(f"{'ok' if got == want else 'NOT OK'} - {name}" + ("" if got == want else f": {got!r}, not {want!r}"))


with tempfile.TemporaryDirectory() as d:
    path = os.path.join(d, "s.json")
    s = Snooze(path)
    check("showing at first", s.by, "")
    s.plugged(True, True)
    check("a display in snoozes", s.by, "display")
    check("and after a restart", (Snooze(path).by, Snooze(path).display), ("display", True))
    s.toggle(True)
    s.plugged(True, True)
    check("turned off with it in, told of it again: off", s.by, "")
    check("off after a restart too", Snooze(path).by, "")
    s.toggle(True)
    s.plugged(False, True)
    check("turned on again with it in, it goes with it", s.by, "")
    s.plugged(True, True)
    check("the next display snoozes again", s.by, "display")
    s.plugged(False, True)
    check("out: showing", s.by, "")
    s.toggle(True)
    s.plugged(True, True)
    s.plugged(False, True)
    check("yours outlasts a display", s.by, "you")
    s.toggle(True)
    s.plugged(True, False)
    check("the setting off: a display changes nothing", s.by, "")
    s.configured(True)
    check("turned on with one in", s.by, "display")
    s.configured(False)
    check("and off again", s.by, "")
    s.toggle(False)
    s.configured(False)
    check("yours is not the setting's to end", s.by, "you")

inside, copy, beside, off = {"name": "eDP-1"}, {"name": "HDMI-A-1", "mirrorOf": "0"}, {"name": "DP-1", "mirrorOf": "none"}, {"name": "DP-1", "disabled": True, "mirrorOf": "none"}
check("none", second_display(inside, []), False)
check("a copy", second_display(inside, [copy]), True)
check("beside", second_display(inside, [beside]), True)
check("turned off", second_display(inside, [off]), False)
check("a machine with no screen of its own", second_display(None, [beside]), False)
check("and a second", second_display(None, [beside, copy]), True)
sys.exit(1 if failed else 0)
