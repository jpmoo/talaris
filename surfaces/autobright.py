# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
The screen's brightness following the light around it (Settings, Power, "Adjust brightness to the light"), where there
is both a light sensor and a backlight to turn — a laptop, not the deck on its HDMI screen.

**The light** is read every couple of seconds from the sensor's own file (iio, `in_illuminance_raw` × its scale, in
lux), while iio-sensor-proxy is asked to keep it on (`monitor-sensor --light`, its output not read: a claim is all it is
for, and its reports come only on a change, buffered). It is smoothed on a log scale, as eyes take light, so a hand
passing over the sensor moves nothing.

**The level** comes from a curve, about 8% in the dark, a little under half in a dim room, all of it in sunlight, plus
your **lean**: change the brightness yourself — the keys, the bar's slider — and the difference from the curve is
taken as what you like here, kept from then on (and across restarts), not undone a minute later.

**It steps aside** while the idle dimming has the screen (power.py's hypridle says "--bright idle", and "back" as it
restores the level), and for any change it did not make and was not told of: that is yours, and learned.

Changes are faded a point at a time (`FADE_MS` apart), so the screen eases rather than jumps.

**What is on the screen** (Settings, Power, "Dim for bright screens"; off until it is): a screen mostly white — a page,
a document — is dimmed in proportion to the level it would otherwise have, up to `CONTENT_MOST` of it for a screen all
white, since the same level reads brighter there: the same feel at any level. Never brightened
for a dark one. Seen from a capture of the built-in screen so small it is a smudge (grim, a few dozen pixels a side),
averaged and let go at once: nothing of it is kept or logged. Smoothed, so moving between windows does not pump.
Looked at when it can have changed — a window opened, another one or another desktop in front, a panel — and otherwise
now and then (`Looks`): a capture is of the whole screen however small it is made, and one every two seconds was more
than half of what Talaris used at rest (2026-12-24).
"""

from __future__ import annotations

import glob
import json
import math
import os
import shutil
import subprocess
import time

from PySide6.QtCore import QObject, QProcess, QTimer

from views import log

#: How often the light is read and the level considered.
EVERY_MS = 2000
#: How much of each reading goes into the smoothed light (on a log scale): the rest is what it was.
SMOOTH = 0.25
#: Left alone unless the level wanted is this many points away. Small: the
#: light is smoothed already, and a bright screen's dimming at a low level is only a few points (2026-12-14: at 34%, a
#: deadband of 4 swallowed it whole).
DEADBAND = 2
#: The lowest and highest it sets, in percent: never dark, and all of it if the light calls for it.
LOWEST, HIGHEST = 3, 100
#: How far your lean may take it from the curve, either way.
LEAN_MOST = 45
#: Dimmed for a bright screen: from this mean brightness of what is shown (0 black, 1 white) up, by as much as
#: `CONTENT_MOST` of the level for a screen all white (unless Settings, Power's slider says otherwise: `autoBrightDim`, %) — a share, not points, so it feels the same at any level. Looked at
#: as `Looks` says.
CONTENT_FROM, CONTENT_MOST = 0.5, 0.35
#: With nothing said to have changed, looked at this often all the same (a page scrolled, a video), in seconds; and
#: after a window's title changed, no sooner than this since the last: a new page in a browser, or a title that only turns.
CONTENT_REST_S, CONTENT_TITLE_S = 20.0, 8.0
#: Where a screen counts as all white: a page of text with its bars and borders reads about 0.84, so the full dimming
#: comes by here, not at pure white (2026-12-14: at 1.0, a white page had two thirds of it).
CONTENT_FULL = 0.85
#: What is on screen taken as changed only when its brightness moves this much from what was last acted on: selecting,
#: a highlight, the pointer move it a few hundredths, and those are not to be seen in the backlight (2026-12-14: at a
#: strong dimming they were, as a flicker). A window of another kind, a page for an app, moves it more.
CONTENT_HOLD = 0.1
#: Each change faded a point at a time, this far apart, rather than set at once: seen as a dimming, not a jump.
FADE_MS = 80
#: The lean, kept across restarts (this machine's: its screen and its sensor).
STATE = os.path.join(os.environ.get("TALARIS_STATE_DIR") or os.path.join(
    os.environ.get("XDG_STATE_HOME") or os.path.expanduser("~/.local/state"), "talaris"), "brightness.json")


def sensor() -> str | None:
    """The light sensor's folder (iio), if this machine has one."""
    for d in sorted(glob.glob("/sys/bus/iio/devices/iio:device*")):
        if os.path.exists(os.path.join(d, "in_illuminance_raw")):
            return d
    return None


def lux(folder: str) -> float | None:
    """The light now, in lux; None if it cannot be read."""
    def num(name: str, default: float) -> float:
        try:
            with open(os.path.join(folder, name), encoding="utf-8") as f:
                return float(f.read().strip())
        except (OSError, ValueError):
            return default
    raw = num("in_illuminance_raw", float("nan"))
    if math.isnan(raw):
        return None
    return max(0.0, (raw + num("in_illuminance_offset", 0.0)) * num("in_illuminance_scale", 1.0))


def curve(light: float) -> float:
    """The level the light calls for, before your lean: 8% in the dark, about half in a dim room, all of it in sun."""
    return 8 + 26 * math.log10(max(0.0, light) + 1)


def level() -> int | None:
    """The backlight's level now, in percent; None without one."""
    try:
        out = subprocess.run(["brightnessctl", "-m", "-c", "backlight", "info"], capture_output=True, text=True, timeout=3).stdout
    except (OSError, subprocess.SubprocessError):
        return None
    parts = out.strip().split(",")
    pct = parts[3].rstrip("%") if len(parts) >= 4 else ""
    return int(pct) if pct.isdigit() else None


def available() -> bool:
    """A light sensor and a backlight to turn: the only place this does anything."""
    return bool(sensor()) and bool(shutil.which("brightnessctl")) and level() is not None


class Looks:
    """When to look at the screen: at once, and once more to agree, when it has changed; seldom when it has not."""

    def __init__(self) -> None:
        self.left = 2          # looks still to be taken for a change
        self.maybe = False     # a title changed since the last
        self.at = -math.inf    # when it was last looked at

    def changed(self) -> None:
        self.left = 2

    def titled(self) -> None:
        self.maybe = True

    def due(self, now: float, unsettled: bool = False) -> bool:
        """Whether to look at this step, taken as looked at if so; `unsettled`, the last look waiting for another to agree."""
        since = now - self.at
        if not (self.left > 0 or unsettled or since >= CONTENT_REST_S or (self.maybe and since >= CONTENT_TITLE_S)):
            return False
        self.left, self.maybe, self.at = max(0, self.left - 1), False, now
        return True


class AutoBright(QObject):
    def __init__(self, desktop) -> None:
        super().__init__(desktop)
        self.desktop = desktop
        self.folder = sensor()
        self.smoothed: float | None = None   # the light, smoothed, as log10(lux + 1)
        self.made: int | None = None         # the level it last set, to tell its changes from anyone else's
        self.idle = False                    # the idle dimming has the screen
        self.moving_from: int | None = None  # the level an adjustment began at, while it is under way (said once done)
        self.shown: float | None = None      # how bright what is on the screen is, smoothed (0 black, 1 white)
        self.held: float | None = None       # that brightness as last acted on (`CONTENT_HOLD`): what the dimming follows
        self.pending: float | None = None    # a change seen once, acted on if the next reading agrees
        self.looks = Looks()
        ev = desktop.events
        for signal in (ev.changed, ev.focus, ev.fullscreen, ev.layer):
            signal.connect(lambda *_: self.looks.changed())
        ev.windows.connect(self.looks.titled)
        self.looking: QProcess | None = None
        self.lean = self._kept_lean()
        self.claim: QProcess | None = None
        self.timer = QTimer(self)
        self.timer.setInterval(EVERY_MS)
        self.timer.timeout.connect(self._tick)
        # The fade toward the level wanted, a point at a time (`_fade`).
        self.goal: int | None = None
        self.fader = QTimer(self)
        self.fader.setInterval(FADE_MS)
        self.fader.timeout.connect(self._fade)
        self.apply()

    # ------------------------------------------------------------ on or off

    def content_wanted(self) -> bool:
        """Dimming for a bright screen, as Settings says (off until it is)."""
        return bool(self.desktop.config.get("power", {}).get("autoBrightContent", False))

    def _look(self) -> None:
        """A smudge of the built-in screen, its brightness averaged (`_seen`), and nothing of it kept."""
        if self.looking and self.looking.state() != QProcess.ProcessState.NotRunning:
            return
        out = self._built_in()
        if not out or not shutil.which("grim"):
            return
        self.looking = QProcess(self)
        self.looking.setProgram("grim")
        self.looking.setArguments(["-o", out, "-s", "0.03", "-t", "ppm", "-"])
        self.looking.finished.connect(self._seen)
        self.looking.start()

    def _built_in(self) -> str:
        """The laptop's own screen (eDP, DSI, LVDS): the one this backlight lights."""
        try:
            import hypr  # noqa: PLC0415
            mons = json.loads(hypr.ask("j/monitors") or "[]")
        except (OSError, ValueError):
            return ""
        return next((m["name"] for m in mons if str(m.get("name", "")).startswith(("eDP", "DSI", "LVDS"))), "")

    def _seen(self, code: int, _status) -> None:
        data = bytes(self.looking.readAllStandardOutput()) if self.looking else b""
        self.looking = None
        if code != 0 or not data.startswith(b"P6"):
            return
        try:
            head, rest = data.split(b"\n", 3)[:3], data.split(b"\n", 3)[3]
            w, h = map(int, head[1].split())
        except (ValueError, IndexError):
            return
        n = w * h
        if n <= 0 or len(rest) < 3 * n:
            return
        total = sum(0.2126 * rest[i] + 0.7152 * rest[i + 1] + 0.0722 * rest[i + 2] for i in range(0, 3 * n, 3))
        mean = total / n / 255
        self.shown = mean
        # Acted on only once it has really changed — a page for an app, not a selection or the pointer — and stayed so
        # for two readings (a menu's flash is not a change); then taken whole, not eased into, so it is not caught midway.
        if self.held is None:
            self.held = mean
        elif abs(mean - self.held) < CONTENT_HOLD:
            self.pending = None
        elif self.pending is not None and abs(mean - self.pending) < CONTENT_HOLD:
            self.held, self.pending = (self.pending + mean) / 2, None
        else:
            self.pending = mean

    def _content(self) -> float:
        """The share of the level taken off for a bright screen: none to `CONTENT_FROM`, up to `CONTENT_MOST` all white."""
        if not self.content_wanted() or self.held is None or self.held <= CONTENT_FROM:
            return 0.0
        most = self.desktop.config.get("power", {}).get("autoBrightDim")
        most = max(0.05, min(0.8, int(most) / 100)) if isinstance(most, (int, float)) and not isinstance(most, bool) else CONTENT_MOST
        return most * min(1.0, (self.held - CONTENT_FROM) / (CONTENT_FULL - CONTENT_FROM))

    def wanted(self) -> bool:
        return bool(self.desktop.config.get("power", {}).get("autoBright", True)) and bool(self.folder) and available()

    def apply(self) -> None:
        """As Settings says: following the light, or left alone."""
        if self.wanted():
            if not self.timer.isActive():
                self._claim()
                self.made = level()
                self.timer.start()
                log(f"brightness: following the light (lean {self.lean:+d})")
        elif self.timer.isActive():
            self.timer.stop()
            self.fader.stop()
            self._unclaim()
            log("brightness: no longer following the light")

    def _claim(self) -> None:
        """iio-sensor-proxy asked to keep the light sensor on, for as long as this runs (its reports are not read)."""
        if not shutil.which("monitor-sensor") or (self.claim and self.claim.state() != QProcess.ProcessState.NotRunning):
            return
        self.claim = QProcess(self)
        self.claim.setProgram("monitor-sensor")
        self.claim.setArguments(["--light"])
        self.claim.setStandardOutputFile(QProcess.nullDevice())
        self.claim.setStandardErrorFile(QProcess.nullDevice())
        self.claim.start()

    def _unclaim(self) -> None:
        if self.claim and self.claim.state() != QProcess.ProcessState.NotRunning:
            self.claim.terminate()
            self.claim.waitForFinished(2000)
        self.claim = None

    # ------------------------------------------------------------ told

    def dimming(self, idle: bool) -> None:
        """The idle dimming took the screen ("idle"), or gave it back ("back", as it restored the level)."""
        self.idle = idle
        if idle:
            self.fader.stop()
        else:
            self.looks.changed()
            # The level as it was put back is where it stands now: not a change of yours to learn.
            QTimer.singleShot(600, lambda: setattr(self, "made", level()))

    def set_by_you(self) -> None:
        """Changed by you through Talaris (the bar's slider, its keys): what you like, here, is learned now."""
        now = level()
        if now is not None:
            self._learn(now)

    # ------------------------------------------------------------ each step

    def _tick(self) -> None:
        if self.idle or not self.folder:
            return
        if not self.content_wanted():
            self.shown = self.held = self.pending = None
            self.looks.changed()  # looked at as soon as it is wanted
        elif self.looks.due(time.monotonic(), self.pending is not None):
            self._look()
        light = lux(self.folder)
        if light is None:
            return
        x = math.log10(light + 1)
        self.smoothed = x if self.smoothed is None else self.smoothed + SMOOTH * (x - self.smoothed)
        now = level()
        if now is None:
            return
        # Changed by something else since the last step — the keys, bound straight to brightnessctl: yours, learned.
        if self.made is not None and abs(now - self.made) > 1:
            self._learn(now)
            return
        want = self._target()
        if self.fader.isActive():
            # Fading already: toward where it is wanted now.
            self.goal = want
            return
        if abs(want - now) < DEADBAND:
            return
        self.moving_from, self.goal = now, want
        self.fader.start()

    def _fade(self) -> None:
        """A point toward the level wanted; there, the fade stops and the change is said once, in the log."""
        now = level()
        if now is None or self.goal is None or self.idle:
            self.fader.stop()
            return
        # Changed by something else mid-fade (your keys, the idle dimming): the fade gives way.
        if self.made is not None and abs(now - self.made) > 1:
            self.fader.stop()
            return
        if now == self.goal:
            self.fader.stop()
            if self.moving_from is not None and self.moving_from != now:
                log(f"brightness: room {round(10 ** (self.smoothed or 0) - 1)} lux, {self.moving_from}% → {now}%")
            self.moving_from = None
            return
        step = now + (1 if self.goal > now else -1)
        if subprocess.run(["brightnessctl", "-q", "-n2", "set", f"{step}%"], capture_output=True).returncode == 0:
            self.made = level()

    def _target(self) -> int:
        light = 10 ** (self.smoothed or 0) - 1
        return int(round(max(LOWEST, min(HIGHEST, (curve(light) + self.lean) * (1 - self._content())))))

    def _learn(self, now: int) -> None:
        """Your level here, as a lean from the curve: kept, and followed from now on."""
        self.made = now
        if self.smoothed is None:
            return
        # Your lean is from the light's level as the screen's content had it then, so a bright page's dimming is not
        # learned as your liking it dimmer.
        lean = int(round(max(-LEAN_MOST, min(LEAN_MOST, now / (1 - self._content()) - curve(10 ** self.smoothed - 1)))))
        if lean != self.lean:
            self.lean = lean
            self._keep_lean()
            log(f"brightness: you set {now}%; brighter or dimmer than the light alone by {lean:+d}, kept")

    def _kept_lean(self) -> int:
        try:
            with open(STATE, encoding="utf-8") as f:
                return int(json.load(f).get("lean", 0))
        except (OSError, ValueError, TypeError):
            return 0

    def _keep_lean(self) -> None:
        try:
            os.makedirs(os.path.dirname(STATE), exist_ok=True)
            with open(STATE, "w", encoding="utf-8") as f:
                json.dump({"lean": self.lean}, f)
        except OSError:
            pass

    def describe(self) -> dict:
        return {"available": bool(self.folder) and available(), "on": self.timer.isActive(), "lean": self.lean,
                "content": self.content_wanted()}
