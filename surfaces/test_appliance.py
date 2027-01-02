# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""Morgan Appliance Mode (appliance.py): the styles and colors it keeps are those its page draws, its defaults are among
them, it counts as in use, and a brain without the timer buttons is known for one. `python3 test_appliance.py`."""

import json
import re
import tempfile
from pathlib import Path

from PySide6.QtCore import QCoreApplication, QObject, QTimer, Signal

import appliance
import darkness
import resting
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
used = "".join((here / f).read_text() for f in ("appliance.py", "resting.py", "darkness.py"))
for name in set(re.findall(r"\b(?:desktop|d)\.(\w+)", used)):
    assert re.search(rf"self\.{name}\b[^\n=]*=|def {name}\b", desktop), f"Desktop has no {name}"


# And it is made, opened and closed, its page and surface stood in for.
class Any(QObject):
    sig = Signal(str)
    state = Signal(str)
    event = Signal(str)
    mute = Signal(bool)
    camera = Signal(bool)
    sight = Signal()
    now, typed, muted = "idle", False, False

    def __getattr__(self, name):
        if name.startswith("_"):
            raise AttributeError(name)
        return lambda *a, **k: None


# Nothing of this machine's own PIN or keys.
keys = []
appliance_barred = __import__("barred")
appliance_barred.STATE, appliance_barred.MARK = (str(Path(tempfile.mkdtemp()) / n) for n in ("pin.json", "mark"))
appliance_barred.hypr.ask = lambda line: keys.append(line) or "[]"
app = QCoreApplication.instance() or QCoreApplication([])
link, news, popup, sky = Any(), Any(), Any(), Any()
told = []
fake = Any()
fake.config = {**DEFAULTS, "power": {"managed": True, **{k: {"display": 180, "screenOff": 600} for k in ("ac", "battery")}}}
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
# The core stood in for too.
resting.core.call = lambda *a, **k: (200, "{}")


class View:
    def __init__(self):
        self.shown = True
    def page(self):
        return self
    def setVisible(self, on):  # noqa: N802
        self.shown = on
    def isVisible(self):  # noqa: N802
        return True


class Panel:
    def __init__(self, lazy=False):
        self.LAZY, self._view = lazy, object()
    def _unload(self):
        self._view = None
    def _make(self):
        self._view = object()


def timer():
    t = QTimer()
    t.start(3_600_000)
    return t


def part(**k):
    return type("Part", (), {"__init__": lambda s: s.__dict__.update(k), "__getattr__": lambda _s, _n: lambda *a: None})()


fake.bar.view, fake.bar.timers, fake.bar.read_fitness = View(), [], lambda: None
fake.bar._health_poll, fake.bar._fitness_poll = timer(), timer()
off = QTimer()  # one the bar does not show: stopped already, and left so
fake.bar.info = part(_sample=timer(), _due=off, _sky=timer(), _updates=timer())
fake.dock, fake.desk = part(view=View()), part(view=View(), data=part(_timer=timer(), _weather_timer=timer()))
fake.machine, fake.fullscreen, fake.updates = part(_timer=timer()), part(_watch=timer()), part(_timer=timer())
fake.musings, fake.activity, fake.listener = part(_step=timer()), part(_look=timer()), part(up=True)
fake.launcher, fake.settings, fake.new, fake.shot, fake.listen_panel, fake.meeting = (Panel(i == 1) for i in range(6))
other = Panel()
fake.overlays = lambda: [other, fake.new, fake.shot, fake.listen_panel, fake.meeting]
it = appliance.Appliance(None, fake)
it.open()
it.showing("news")
news.sig.emit(json.dumps({"stories": []}))
# The feeds read while the news is up, or the clock, its headlines going by; not otherwise.
assert it._feeds.isActive()
it.showing("weather")
assert not it._feeds.isActive()
it.bridge.resting(True)
assert it._feeds.isActive()
it.bridge.resting(False)
assert not it._feeds.isActive()
assert it.up and it.describe()["style"] == "pixels"
# The desktop under it at rest; a meeting listened to, and New's words, left alone.
assert not fake.bar.view.shown and not fake.bar._health_poll.isActive() and not fake.musings._step.isActive()
it.rest.let_go()
assert other._view is None and fake.launcher._view is None and fake.meeting._view and fake.new._view
# Left alone long enough, dimmed; lit for her wake word, not for a timer being set. The screen itself is left on.
assert it.describe()["clockAfter"] == 180
it.darkness._since -= 600
it.darkness.look()
assert it.darkness.dark and it.describe()["dark"]
it._heard(json.dumps({"type": "reminder", "set": True}))
assert it.darkness.dark
it._heard(json.dumps({"type": "wake"}))
assert not it.darkness.dark
it.darkness.look()
assert not it.darkness.dark
it.darkness._since -= 600
it.darkness.look()
it.close()
assert not it.darkness.dark
assert fake.bar.view.shown and fake.bar._health_poll.isActive() and not off.isActive()
it.rest._made_again()
assert other._view and fake.launcher._view and fake.settings._view is None
# When: as Talaris's power settings say; never where they say never.
w = darkness.wanted
assert w(420, 420) and not w(420, 419) and not w(0, 9999)
assert not it.up and told == ["awake", "sleep"]
print("ok")

# With a PIN: the desktop's keys put aside, and no way out but by it; Talaris started again, back to it.
assert not keys
assert it.choose_pin("4821") == ""
it.open()
assert json.loads(it.bridge.describe())["pin"] and "/dispatch submap talaris-appliance" in keys
it.toggle(), it.file_away(), it.bridge.exit()
assert it.up
assert json.loads(it.bridge.tryPin("1111")) == {"ok": False} and it.up
it.up = False
it.resume()
assert it.up
assert json.loads(it.bridge.tryPin("4821"))["ok"]
QTimer.singleShot(50, app.quit)
app.exec()
assert not it.up and keys[-1] == "/dispatch submap reset"
it.resume()
assert not it.up
print("ok, and behind a PIN")
