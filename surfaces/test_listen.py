# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""A meeting looked for (listen.py, `MeetingWatch`), PipeWire slow or silent: `python3 surfaces/test_listen.py`, and by `pnpm test`."""

import json
import os
import sys
import time

os.environ["QT_QPA_PLATFORM"] = "offscreen"
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from PySide6.QtCore import QCoreApplication, QObject  # noqa: E402

import hypr  # noqa: E402
import listen  # noqa: E402

failed = 0


def check(name: str, got, want) -> None:
    global failed
    if got != want:
        failed += 1
    print(f"{'ok' if got == want else 'NOT OK'} - {name}" + ("" if got == want else f": {got!r}, not {want!r}"))


class Notes:
    said: list = []

    def own(self, title, *_a, **_k) -> int:
        self.said.append(title)
        return len(self.said)

    def dismiss(self, _n) -> None:
        pass


class Desktop(QObject):
    notifications = Notes()
    power = None


class Listener:
    up = False


app = QCoreApplication([])
MEET = [{"address": "0x1", "class": "google-chrome", "title": "Meet - abc-defg-hij"}]
windows, mic = MEET, lambda: {"google chrome input chrome"}
hypr.ask = lambda _q: json.dumps(windows)
listen.find_meeting.__defaults__ = (lambda: mic(), listen.find_meeting.__defaults__[1])
watch = listen.MeetingWatch(Desktop(), Listener())
watch._timer.stop()


def look() -> float:
    """One look, waited for; how long the thread that asked for it was held."""
    at = time.monotonic()
    watch._look()
    held = time.monotonic() - at
    watch._looking.join()
    app.processEvents()
    return held


look()
check("a Meet begun", watch.what, "Google Meet")


def silent():
    time.sleep(0.5)
    raise listen.NotSaid


mic = silent
check("PipeWire slow: the desktop not held", look() < 0.1, True)
check("PipeWire not answering: the meeting not ended", watch.what, "Google Meet")
watch._look()
first = watch._looking
watch._look()
check("one look at a time", watch._looking is first, True)
first.join()

mic = set
look()
check("the microphone let go of: ended", watch.what, "")
check("said once", Notes.said, ["Google Meet started"])

sys.exit(1 if failed else 0)
