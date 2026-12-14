# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""Notifications snoozed (snooze.py, sharing.py): run with `python3 surfaces/test_snooze.py`, and by `pnpm test`."""

import json
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sharing import Streams  # noqa: E402
from snooze import Snooze, second_display  # noqa: E402

failed = 0
BOTH = {"display", "sharing"}


def check(name: str, got, want) -> None:
    global failed
    if got != want:
        failed += 1
    print(f"{'ok' if got == want else 'NOT OK'} - {name}" + ("" if got == want else f": {got!r}, not {want!r}"))


with tempfile.TemporaryDirectory() as d:
    path = os.path.join(d, "s.json")
    s = Snooze(BOTH, path)
    check("showing at first", s.by, "")
    s.told("display", True)
    check("a display in snoozes", s.by, "display")
    check("and after a restart", Snooze(BOTH, path).by, "display")
    s.toggle()
    s.told("display", True)
    check("turned off with it in, told of it again: off", s.by, "")
    check("off after a restart too", Snooze(BOTH, path).by, "")
    s.told("sharing", True)
    check("sharing begun then snoozes", s.by, "sharing")
    s.told("sharing", False)
    check("and ended, it is off again, the display still in", s.by, "")
    s.toggle()
    check("turned on again with it in", s.by, "display")
    s.told("display", False)
    check("it goes with it", s.by, "")
    s.told("display", True)
    s.told("sharing", True)
    check("both: sharing is said", s.by, "sharing")
    s.told("sharing", False)
    check("one ended, the other holds", s.by, "display")
    s.told("sharing", True)
    s.toggle()
    check("turned off with both", s.by, "")
    s.told("sharing", False)
    s.told("sharing", True)
    check("shared again: snoozed again", s.by, "sharing")
    s.told("sharing", False)
    s.told("display", False)
    s.toggle()
    s.told("display", True)
    s.told("display", False)
    check("yours outlasts a display", s.by, "you")
    s.toggle()
    s.wanted = {"sharing"}
    s.told("display", True)
    check("the setting off: a display changes nothing", s.by, "")
    s.toggle()
    check("yours with it in", s.by, "you")
    s.toggle()
    s.told("display", False)
    s.told("display", True)
    s.wanted = BOTH
    check("turned on with one in", s.by, "display")
    s.wanted = set()
    check("and off again", s.by, "")

inside, copy, beside, off = {"name": "eDP-1"}, {"name": "HDMI-A-1", "mirrorOf": "0"}, {"name": "DP-1", "mirrorOf": "none"}, {"name": "DP-1", "disabled": True, "mirrorOf": "none"}
check("none", second_display(inside, []), False)
check("a copy", second_display(inside, [copy]), True)
check("beside", second_display(inside, [beside]), True)
check("turned off", second_display(inside, [off]), False)
check("a machine with no screen of its own", second_display(None, [beside]), False)
check("and a second", second_display(None, [beside, copy]), True)

# As pw-mon writes it: a stream of the portal's, its port (which names it too), and another app's.
m = Streams()


def say(text: str) -> None:
    for line in text.splitlines():
        m.line(line)


NODE = "added:\n\tid: {}\n\tpermissions: rwxm-\n\ttype: PipeWire:Interface:Node (version 3)\n \tproperties:\n \t\tnode.name = \"{}\"\n \t\tobject.id = \"{}\""
say(NODE.format(50, "v4l2_input.camera", 50))
check("a camera is not sharing", m.ids, set())
say(NODE.format(203, "xdph-streaming-FAKE123", 203))
say("added:\n\tid: 213\n\ttype: PipeWire:Interface:Port (version 3)\n \tproperties:\n \t\tobject.path = \"xdph-streaming-FAKE123:capture_0\"")
check("the portal's stream is", m.ids, {"203"})
say("changed:\n\tid: 50\n \tproperties:\n*\t\tnode.name = \"v4l2_input.camera\"\nremoved:\n\tid: 213")
check("until it goes", m.ids, {"203"})
say("removed:\n\tid: 203")
check("gone", m.ids, set())

# Shown through a snooze: listening's start, stop and offers (listen.py, `through=True`) are controls, not news. The
# snooze for a shared screen had hidden "Zoom meeting started — Listen?" in the meetings it was for.
from types import SimpleNamespace  # noqa: E402
import notifications  # noqa: E402

shown = []
with tempfile.TemporaryDirectory() as d:
    notifications.KEPT = os.path.join(d, "kept.json")
    fake = SimpleNamespace(items=[], toasts=SimpleNamespace(show=lambda n: shown.append(n["summary"])),
                           changed=SimpleNamespace(emit=lambda: None), desktop=SimpleNamespace(config={}),
                           settings=lambda: {**notifications.DEFAULTS, "seen": ["talaris"]}, app_key=lambda n: "talaris",
                           snooze=Snooze(BOTH, os.path.join(d, "s.json")))
    fake._keep = lambda: notifications.Notifications._keep(fake)
    fake.shown = lambda n: notifications.Notifications.shown(fake, n)
    fake._saw = lambda key: notifications.Notifications._saw(fake, key)
    fake.snooze.toggle()
    came = notifications.Notifications._came
    came(fake, {"id": -1, "summary": "news"})
    came(fake, {"id": -2, "summary": "Zoom meeting started"}, through=True)
    check("snoozed: news kept, not shown; listening shown", (shown, [n["summary"] for n in fake.items]),
          (["Zoom meeting started"], ["Zoom meeting started", "news"]))

# Zoom's reminders (of meetings, any in the calendar, and of chat) are windows of its own, not notifications: closed and kept while Zoom's would not be shown.
import hypr  # noqa: E402

closed = []
hypr.ask = lambda command: json.dumps([{"address": "0xabc", "class": "zoom", "title": "zoom_linux_float_message_reminder"},
                                       {"address": "0xdef", "class": "zoom", "title": "Meeting"}])
hypr.close = closed.append
with tempfile.TemporaryDirectory() as d:
    notifications.KEPT = os.path.join(d, "kept.json")
    shown.clear()
    fake = SimpleNamespace(items=[], toasts=SimpleNamespace(show=lambda n: shown.append(n["summary"])),
                           changed=SimpleNamespace(emit=lambda: None), desktop=SimpleNamespace(config={}),
                           settings=lambda: {**notifications.DEFAULTS, "seen": ["Zoom"]},
                           app_key=lambda n: notifications.Notifications.app_key(fake, n),
                           snooze=Snooze(BOTH, os.path.join(d, "s.json")))
    fake._keep = lambda: notifications.Notifications._keep(fake)
    fake._came = lambda n, through=False: notifications.Notifications._came(fake, n, through)
    fake.shown = lambda n: notifications.Notifications.shown(fake, n)
    fake._saw = lambda key: notifications.Notifications._saw(fake, key)
    fake.desktop.change_config = lambda patch, remembered=False: fake.desktop.config.setdefault("notifications", {}).update(patch["notifications"])
    fake.settings = lambda: {**notifications.DEFAULTS, **fake.desktop.config.get("notifications", {})}
    window = notifications.Notifications._window
    window(fake, "0xabc")
    check("not snoozed: Zoom's reminder left alone", (closed, len(fake.items)), ([], 0))
    check("and Zoom listed to be muted all the same", fake.settings()["seen"], ["Zoom"])
    fake.snooze.toggle()
    window(fake, "0xabc")
    window(fake, "0xdef")
    check("snoozed: Zoom's reminder closed and kept, unshown; its meeting window untouched",
          (closed, [n["app"] for n in fake.items], shown), (["0xabc"], ["Zoom"], []))
sys.exit(1 if failed else 0)
