# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
What the bar's library (ui/barlist.js, `library`; ui/baritems.js) needs read for it: this computer, the forecast,
the sun, tasks due, what is playing, and updates waiting. Each is read only while an item that shows it is on the bar,
and this computer only while the bar can be seen; with none of them there, nothing here runs.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import threading
import time
from datetime import date, datetime, timedelta, timezone
from glob import glob
from pathlib import Path

from PySide6.QtCore import QObject, QProcess, QTimer, Signal

from core import get_json
from sun import is_day, next_change
from sysmon import _cpu, _meminfo, temperature

#: Items that show a reading of this computer, taken every few seconds.
SAMPLED = {"cpu", "mem", "temp", "disk", "speed", "left", "watts", "fan", "load"}
FORECAST = {"feels", "rain", "hilo", "tomorrow"}
SAMPLE_MS = 5000
#: The core is told of a change of tasks made elsewhere, not of one made here: looked at again this often too.
DUE_MS = 10 * 60_000
FORECAST_MS = 30 * 60_000
UPDATES_MS = 60 * 60_000
UPDATES = "/var/lib/update-notifier/updates-available"


def _number(path: str) -> float | None:
    try:
        return float(Path(path).read_text().strip())
    except (OSError, ValueError):
        return None


def network_bytes(text: str) -> tuple[int, int]:
    """Bytes in and out of every real network device in /proc/net/dev: not the loopback, nor what only passes them on."""
    down = up = 0
    for line in text.splitlines()[2:]:
        name, _, rest = line.partition(":")
        f = rest.split()
        if len(f) > 8 and not re.match(r"lo$|docker|veth|br-|virbr|tun|tap|wg|tailscale", name.strip()):
            down, up = down + int(f[0]), up + int(f[8])
    return down, up


def battery() -> dict | None:
    """Power drawn or taken in (watts), and hours left at that rate, to empty or to full."""
    for b in sorted(glob("/sys/class/power_supply/BAT*")):
        read = lambda k, b=b: _number(f"{b}/{k}")  # noqa: E731
        volts = (read("voltage_now") or 0) / 1e6
        watts = read("power_now")
        watts = watts / 1e6 if watts is not None else (read("current_now") or 0) / 1e6 * volts
        now, full = read("energy_now"), read("energy_full")
        if now is None:
            now, full = [(read(k) or 0) * volts for k in ("charge_now", "charge_full")]
        try:
            state = Path(b, "status").read_text().strip().lower()
        except OSError:
            continue
        charging = state == "charging"
        hours = ((full or 0) - now if charging else now) / 1e6 / watts if watts > .3 and state in ("charging", "discharging") else None
        return {"watts": round(watts, 1), "charging": charging, "hours": round(hours, 2) if hours is not None else None}
    return None


def due_of(rows: list, day: str) -> dict:
    """How many open tasks are due on `day`, and how many before it."""
    days = [str(t["due"])[:10] for t in rows if isinstance(t, dict) and t.get("due") and not t.get("complete")]
    return {"today": sum(d == day for d in days), "late": sum(d < day for d in days)}


def waiting(text: str) -> int:
    """How many updates Ubuntu says are waiting (update-notifier's own count, kept by the system)."""
    m = re.search(r"(\d+) updates? can be", text)
    return int(m.group(1)) if m else 0


class Info(QObject):
    #: Readings of this computer, for the bar's page.
    sampled = Signal(str)
    _got = Signal(str)

    def __init__(self, bar) -> None:
        super().__init__(bar)
        self.bar, self.desktop = bar, bar.desktop
        self.now: dict = {"booted": int((time.time() - float(Path("/proc/uptime").read_text().split()[0])) * 1000)}
        self._wanted: set[str] = set()
        self._cpu_was: tuple[int, int] | None = None
        self._net_was: tuple[float, int, int] | None = None
        self._player: QProcess | None = None
        self._got.connect(self._keep)
        self._sample = self._timer(SAMPLE_MS, self.sample)
        self._due = self._timer(DUE_MS, self.read_due)
        self._due_soon = self._timer(1500, self.read_due, once=True)
        self._sky = self._timer(FORECAST_MS, self.read_forecast)
        self._updates = self._timer(UPDATES_MS, self.read_updates)
        self._sun = self._timer(1000, self.read_sun, once=True)

    def _timer(self, ms: int, act, once: bool = False) -> QTimer:
        t = QTimer(self)
        t.setSingleShot(once)
        t.setInterval(ms)
        t.timeout.connect(act)
        return t

    def configured(self) -> None:
        """What is on the bar may have changed: what it needs begun, and what nothing shows any more ended."""
        wanted = set(self.desktop.config["bar"].get("shown") or [])
        new, self._wanted = wanted - self._wanted, wanted
        for timer, items, act in ((self._sample, SAMPLED, self.sample), (self._due, {"due"}, self.read_due),
                                  (self._sky, FORECAST, self.read_forecast), (self._updates, {"updates"}, self.read_updates)):
            if not wanted & items:
                timer.stop()
                continue
            if not timer.isActive():
                timer.start()
            if new & items:
                act()
        if "sun" in new:
            self.read_sun()
        elif "sun" not in wanted:
            self._sun.stop()
        self._listen("music" in wanted)

    def _keep(self, text: str) -> None:
        said = json.loads(text)
        if any(self.now.get(k) != v for k, v in said.items()):
            self.now.update(said)
            self.bar.changed()

    def _off(self, read) -> None:
        """`read` off Qt's thread: what it answers is kept."""
        def run() -> None:
            got = read()
            if got is not None:
                self._got.emit(json.dumps(got))
        threading.Thread(target=run, daemon=True).start()

    # ------------------------------------------------------------ this computer

    def sample(self) -> None:
        if self.bar.surface.placement is None or not self.bar.view.isVisible():
            return
        w, out = self._wanted, {}
        try:
            if "cpu" in w:
                total, idle = _cpu()
                if self._cpu_was and total > self._cpu_was[0]:
                    out["cpu"] = round(max(0.0, 100 * (1 - (idle - self._cpu_was[1]) / (total - self._cpu_was[0]))), 1)
                self._cpu_was = (total, idle)
            if "mem" in w:
                m = _meminfo()
                out["mem"] = {"used": m.get("MemTotal", 0) - m.get("MemAvailable", 0), "total": m.get("MemTotal", 0)}
            if "temp" in w:
                t = temperature()
                out["temp"] = t[0] if t else None
                out["unit"] = self.desktop.location.units() if getattr(self.desktop, "location", None) else "c"
            if "disk" in w:
                d = shutil.disk_usage(Path.home())
                out["disk"] = {"free": d.free, "total": d.total}
            if "speed" in w:
                down, up = network_bytes(Path("/proc/net/dev").read_text())
                at, was = time.monotonic(), self._net_was
                if was and at > was[0]:
                    out["speed"] = {"down": max(0, down - was[1]) / (at - was[0]), "up": max(0, up - was[2]) / (at - was[0])}
                self._net_was = (at, down, up)
            if w & {"left", "watts"}:
                out["battery"] = battery()
            if "fan" in w:
                fans = [n for n in map(_number, glob("/sys/class/hwmon/hwmon*/fan*_input")) if n is not None]
                out["fan"] = int(max(fans)) if fans else None
            if "load" in w:
                out["load"] = round(os.getloadavg()[0], 2)
        except OSError:
            return
        self.now.update(out)
        self.sampled.emit(json.dumps(out))
        if len(out) < len(w & {"cpu", "speed"}):
            # The first of a reading that is a difference: the second soon, not a whole turn later.
            QTimer.singleShot(1000, self.sample)

    # ------------------------------------------------------------ the rest

    def tasks_changed(self) -> None:
        if "due" in self._wanted:
            self._due_soon.start()

    def read_due(self) -> None:
        day = date.today().isoformat()

        def read() -> dict | None:
            rows = get_json(f"/tasks/days?from={day}&to={day}&overdue=1", None, timeout=10)
            return {"due": due_of(rows, day)} if isinstance(rows, list) else None
        self._off(read)

    def read_forecast(self) -> None:
        if getattr(self.desktop, "location", None):
            self.desktop.location.forecast("bar")

    def forecast_came(self, text: str) -> None:
        state = json.loads(text).get("state")
        if state:
            self._keep(json.dumps({"forecast": {"unit": state["unit"], "now": state["now"], "days": state["days"][:2],
                                                "hours": [h for h in state["hours"] if h["at"][:13] >= state["hour"]][:12]}}))

    def place_changed(self) -> None:
        """Somewhere else, or found at last: the sun and the forecast are that place's."""
        if "sun" in self._wanted:
            self.read_sun()
        if self._wanted & FORECAST and "forecast" not in self.now:
            self.read_forecast()

    def read_sun(self) -> None:
        fix = self.desktop.location.last() if getattr(self.desktop, "location", None) else None
        now = datetime.now(timezone.utc)
        at = next_change(now, fix["lat"], fix["lon"]) if fix else None
        self._keep(json.dumps({"sun": {"at": int(at.timestamp() * 1000), "up": is_day(now, fix["lat"], fix["lon"])} if at else None}))
        if at:
            # Again once it has risen or set. No longer than a day: a timer holds no more than a few weeks.
            self._sun.start(int(min((at - now + timedelta(seconds=30)).total_seconds(), 86400) * 1000))

    def read_updates(self) -> None:
        def read() -> dict:
            try:
                return {"updates": waiting(Path(UPDATES).read_text())}
            except OSError:
                return {"updates": None}
        self._off(read)

    def _listen(self, on: bool) -> None:
        """What is playing, told by playerctl as it changes; it runs only while the bar shows it."""
        if on == (self._player is not None) or (on and not shutil.which("playerctl")):
            return
        if not on:
            player, self._player = self._player, None
            player.kill()
            player.waitForFinished(500)
            return
        p = self._player = QProcess(self)
        p.readyReadStandardOutput.connect(self._played)
        p.start("playerctl", ["--follow", "metadata", "--format", "{{status}}\t{{artist}}\t{{title}}"])

    def _played(self) -> None:
        if self._player is None:
            return
        lines = bytes(self._player.readAllStandardOutput()).decode("utf-8", "replace").split("\n")
        # The last whole line; an empty one is the last player gone.
        line = lines[-2] if len(lines) > 1 else lines[-1]
        status, artist, title = (line.split("\t") + ["", "", ""])[:3]
        self._keep(json.dumps({"music": {"playing": status == "Playing", "artist": artist, "title": title} if title and status != "Stopped" else None}))

    def play_pause(self) -> None:
        QProcess.startDetached("playerctl", ["play-pause"])

    def stop(self) -> None:
        self._listen(False)

    def describe(self) -> dict:
        return self.now
