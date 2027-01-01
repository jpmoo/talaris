# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
Folded back into a tablet, told by two accelerometers: one in the screen, one under the keyboard.

For a convertible whose firmware says nothing of it to Linux (the Chuwi MiniBook X; the mini's does, rotation.py).
Each sensor says which way is down; between them that is how far the screen has been opened. The second sensor is not
set up by Linux itself: setup/fold/install.sh sees to that, and says which is which (udev's ACCEL_LOCATION).

**The keys and the touchpad go too.** Folded back they are under the fingers that hold it. The mini's firmware turns
them off itself; here Hyprland is asked to. Only the machine's own (KEYS): a keyboard plugged in goes on working. A
config reload puts them back on, so they are asked for again after one, and they are on again when Talaris leaves.
"""

from __future__ import annotations

import glob
import json
import math
import os
import re

from PySide6.QtCore import QObject, QTimer, Signal

import hypr
from views import log

#: A tablet from this far open, and a laptop again under that: between them, whichever it was. Closed is 0, folded flat
#: against its back 360.
TABLET, LAPTOP = 215.0, 185.0
#: So nearly closed, or all the way round: the sensors cannot tell those apart. The lid's own switch can once it is
#: shut; being shut slowly is told by it not lasting (LOOKS_ROUND).
SHUT = 40.0
#: How often it is looked at, and for how many looks running the answer must be the same.
EVERY_MS, LOOKS, LOOKS_ROUND = 400, 2, 6
#: Both of these sensors say this much too little away from the keys and the glass, in shares of gravity: lying level,
#: the base's says 1.34 (measured 2026-12-29; others with this machine found the same of theirs).
Z_OFF = -0.28
#: The hinge stood nearly upright (a tablet held in portrait) shows the sensors no angle: under this share of gravity
#: across the hinge, what it was stands.
ENOUGH = 0.35
#: Being moved: more or less than gravity by this share, not read.
STILL = 0.25
G = 9.80665
#: The buses a machine's own keyboard and touchpad are on, as the kernel numbers them: PS/2 and I2C. One plugged in is
#: on USB (3) or Bluetooth (5).
OWN = ("0011", "0018")
KEYBOARD = "at-translated-set-2-keyboard"


def _where(device: str) -> str:
    """`display` or `base`, as udev was told of this sensor (setup/fold); empty where it was not."""
    try:
        # Filed by its device number, as everything with one is.
        number = open(f"{device}/dev", encoding="utf-8").read().strip()
        with open(f"/run/udev/data/c{number}", encoding="utf-8") as f:
            return next((line.strip().split("=", 1)[1] for line in f if line.startswith("E:ACCEL_LOCATION=")), "")
    except OSError:
        return ""


def sensors() -> tuple[str, str] | None:
    """The screen's sensor and the base's, by their folders; None unless both are there."""
    found = {_where(d): d for d in glob.glob("/sys/bus/iio/devices/iio:device*") if os.path.exists(f"{d}/in_accel_x_raw")}
    return (found["display"], found["base"]) if "display" in found and "base" in found else None


def available() -> bool:
    return sensors() is not None


def read(device: str) -> tuple[float, float, float] | None:
    """Which way is down for this sensor, in shares of gravity."""
    try:
        scale = float(open(f"{device}/in_accel_scale").read()) / G
        x, y, z = (float(open(f"{device}/in_accel_{a}_raw").read()) * scale for a in "xyz")
    except (OSError, ValueError):
        return None
    return x, y, z - Z_OFF


def lid_shut() -> bool:
    try:
        return any("closed" in open(p).read() for p in glob.glob("/proc/acpi/button/lid/*/state"))
    except OSError:
        return False


def angle(screen: tuple[float, float, float], base: tuple[float, float, float]) -> float | None:
    """
    How far open, 0 to 360, or None where it cannot be told. The hinge runs along each sensor's y: what is left, x and
    z, turns about it. Shut, the two sensors point opposite ways; opened by an angle, the screen's has turned by it.
    """
    for v in (screen, base):
        if abs(math.sqrt(sum(a * a for a in v)) - 1) > STILL or math.hypot(v[0], v[2]) < ENOUGH:
            return None
    a, b = (math.degrees(math.atan2(v[0], v[2])) for v in (screen, base))
    return (a - b) % 360


def folded(was: bool, at: float | None, shut: bool) -> bool:
    """A tablet or not, from how far open it is and what it was."""
    if shut:
        return False
    if at is None:
        return was
    if at < SHUT:
        return True  # not shut, says the lid: so all the way round
    if at >= TABLET:
        return True
    return was if at > LAPTOP else False


class Fold(QObject):
    """Looks at the two sensors, and says when it becomes a tablet or a laptop again."""

    changed = Signal(bool)

    def __init__(self, parent=None) -> None:
        super().__init__(parent)
        #: None until it has been looked at: what it is at first is said too, a laptop as much as a tablet.
        self.tablet: bool | None = None
        self._next: bool | None = None
        self._same = 0
        self._at = sensors()
        self._timer = QTimer(self)
        self._timer.setInterval(EVERY_MS)
        self._timer.timeout.connect(self.look)

    def start(self) -> None:
        if self._at and not self._timer.isActive():
            # Left off by a Talaris that ended while it was folded: on, and off again in a moment if it still is.
            keys(True)
            self._timer.start()
            log("fold: two accelerometers, one in the screen and one in the base")

    def look(self) -> None:
        screen, base = (read(d) for d in self._at) if self._at else (None, None)
        if screen is None or base is None:
            # Not there for a moment (a wake), or numbered anew: found again.
            self._at = sensors() or self._at
            return
        at = angle(screen, base)
        now = folded(bool(self.tablet), at, lid_shut())
        self._same = self._same + 1 if now == self._next else 1
        self._next = now
        needed = LOOKS_ROUND if at is not None and at < SHUT else LOOKS
        if now != self.tablet and self._same >= needed:
            self.tablet = now
            self.changed.emit(now)


def own_devices(listed: str) -> set[str]:
    """The names of what is built in, from the kernel's list of inputs, as Hyprland writes them."""
    out = set()
    for block in listed.split("\n\n"):
        bus, name = re.search(r"Bus=(\w+)", block), re.search(r'Name="(.*)"', block)
        if bus and name and bus.group(1) in OWN:
            out.add(name.group(1).lower().replace(" ", "-"))
    return out


def to_silence(devices: dict, own: set[str]) -> list[str]:
    """
    Of Hyprland's keyboards and pointers, the machine's own. By bus, not by name: this touchpad's two halves have one
    name and neither says touchpad (the second is told apart by a number put after it). The touchscreen is on the same
    bus, and is not among the pointers. Of the keyboards only the one with the letters: the power button is one too.
    """
    plain = lambda n: n if n in own else re.sub(r"-\d+$", "", n)  # noqa: E731
    names = [d.get("name", "") for d in devices.get("keyboards", []) if plain(d.get("name", "")) == KEYBOARD]
    return names + [d.get("name", "") for d in devices.get("mice", []) if plain(d.get("name", "")) in own]


def keys(on: bool) -> None:
    """The machine's own keyboard and touchpad, on or off."""
    try:
        with open("/proc/bus/input/devices", encoding="utf-8", errors="replace") as f:
            names = to_silence(json.loads(hypr.ask("j/devices") or "{}"), own_devices(f.read()) | {KEYBOARD})
    except (OSError, ValueError):
        return
    for name in names:
        hypr.keyword(f"device[{name}]:enabled", "true" if on else "false")
    log(f"fold: {', '.join(names) or 'no keyboard of its own'} {'on' if on else 'off'}")
