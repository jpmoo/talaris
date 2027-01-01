# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""Morgan Appliance Mode (appliance.py): the styles and colors it keeps are those its page draws, its defaults are among
them, it counts as in use, and a brain without the timer buttons is known for one. `python3 test_appliance.py`."""

import json
import re
from pathlib import Path

from PySide6.QtCore import QCoreApplication, QObject, Signal

import appliance
from config import DEFAULTS
from power import Power

js = (Path(__file__).parent / "ui/appliance-pen.js").read_text()
assert tuple(json.loads(re.search(r"const STYLES = (\[.*?\]);", js).group(1))) == appliance.STYLES
drawn = re.search(r"const COLORS = \{(.*?)\n  \};", js, re.S).group(1)
assert tuple(re.findall(r"(\w+): \[", drawn)) == appliance.COLORS
assert DEFAULTS["appliance"]["style"] in appliance.STYLES and DEFAULTS["appliance"]["color"] in appliance.COLORS
assert DEFAULTS["appliance"]["start"] is False


class Kept:
    """Only what Power._active reads."""
    class desktop:  # noqa: N801
        config = {"power": {}}


assert Power._active(Kept, "appliance") and not Power._active(Kept, "listening")

said = {}
appliance.command = lambda line, timeout=20: json.dumps(said)
said.update(ok=False, error="that timer is no longer set")
assert appliance.timer_buttons()
said.update(error="unknown: reminders.move")
assert not appliance.timer_buttons()

s = appliance.story({"id": "a", "title": "T", "at": 1, "told": [{"outlet": "BBC"}] * 6, "place": None})
assert s["place"] is None and len(s["outlets"]) == 4
# What it takes from the Desktop is there by that name: one that was not stopped Talaris starting (2027-01-01).
here = Path(__file__).parent
desktop = (here / "surfaces.py").read_text()
for name in set(re.findall(r"\bdesktop\.(\w+)", (here / "appliance.py").read_text())):
    assert re.search(rf"self\.{name}\b[^\n=]*=|def {name}\b", desktop), f"Desktop has no {name}"


# And it is made, opened and closed, its page and surface stood in for.
class Any(QObject):
    sig = Signal(str)
    state = Signal(str)
    event = Signal(str)
    mute = Signal(bool)
    now, typed, muted = "idle", False, False

    def __getattr__(self, name):
        if name.startswith("_"):
            raise AttributeError(name)
        return lambda *a, **k: None


app = QCoreApplication.instance() or QCoreApplication([])
link, news, popup, sky = Any(), Any(), Any(), Any()
told = []
fake = Any()
fake.config = {**DEFAULTS}
fake.morgan_link = link
fake.power = type("P", (), {"keep_awake": lambda _s, *a, **k: told.append("awake"), "let_sleep": lambda _s, *a: told.append("sleep")})()
fake.bar = type("B", (), {"popup": type("Q", (), {"bridge": type("R", (), {"reminders": popup.sig})})})()
fake.bar.read_reminders = lambda *_a: None
fake.news = type("N", (), {"bridge": type("R", (), {"stories": news.sig}), "read": lambda _s, _a: None})()
fake.location = type("L", (), {"appliance_weather": sky.sig, "forecast": lambda _s, _t: None, "on": lambda _s: False, "last": lambda _s: None})()
appliance.make_view = lambda *a, **k: type("V", (), {"page": lambda _s: None, "close": lambda _s: None, "deleteLater": lambda _s: None})()
appliance.LayerSurface = lambda *a, **k: type("S", (), {"apply": lambda _s, _p: None, "forget": lambda _s: None})()
appliance.full_screen = lambda *a, **k: None
appliance.forget_view = lambda _v: None
it = appliance.Appliance(None, fake)
it.open()
it.showing("news")
news.sig.emit(json.dumps({"stories": []}))
assert it.up and it.describe()["style"] == "pixels"
it.close()
assert not it.up and told == ["awake", "sleep"]
print("ok")
