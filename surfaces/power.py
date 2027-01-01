# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
Power: when the screen dims, locks, turns off, and the machine suspends — on
battery and plugged in — and what closing the lid does.

**Borrowed, not built** (DESIGN.md, "What Talaris borrows"): the idle timing
is hypridle's and the lock is hyprlock's. What Talaris adds is the page in
Settings and a hypridle file of its own, `~/.config/talaris/hypridle.conf`,
written from the settings — never the user's own `hypridle.conf` — and a
hypridle it runs with that file, as a child of this process.

**Plugged in or on battery** each have their times. hypridle reads one file
and has no notion of a charger, so Talaris watches the charger
(`/sys/class/power_supply/*/online`, for a supply of type Mains) and, when it
changes, writes the other set and starts hypridle again.

**The lid.** systemd-logind suspends on a closed lid unless something holds a
`handle-lid-switch` inhibitor, which a user in an active session may take
without asking. Talaris holds one (`systemd-inhibit … sleep infinity`, a child
of this process, so it goes when Talaris does) and acts on the lid itself,
through Hyprland's lid switch binds: suspend, lock, turn the screen off, or
nothing — set for plugged in, on battery, and with another screen attached,
which comes first.

**Off until switched on.** Two idle managers fight: each locks, each turns the
screen off. So Talaris runs its hypridle, and holds the lid, only when
Settings says Talaris manages power, and says so if another hypridle is
running alongside.
"""

from __future__ import annotations

import glob
import json
import os
import re
import subprocess

from PySide6.QtCore import QObject, QProcess, QProcessEnvironment, QTimer

import hypr
import spawn


def _slept() -> int | None:
    """How many times the machine has suspended since it started (the kernel's count), or None where it does not say."""
    try:
        with open("/sys/power/suspend_stats/success") as f:
            return int(f.read().strip())
    except (OSError, ValueError):
        return None


def _lid_shut() -> bool:
    """Whether the lid is shut now, as ACPI says; a machine with no lid there is not shut."""
    for path in glob.glob("/proc/acpi/button/lid/*/state"):
        try:
            with open(path) as f:
                if "closed" in f.read():
                    return True
        except OSError:
            pass
    return False
from config import CONFIG
from views import log

IDLE_FILE = os.path.join(os.path.dirname(CONFIG), "hypridle.conf")
#: Talaris, as a command: told after a wake (rotation.py rechecks the tablet switch).
TALARIS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "talaris-surfaces")
#: Away this long, and the core is told it may read files (Settings, Data: Reading files, While idle).
IDLE_READ_SECONDS = 120
LID_ACTIONS = ("suspend", "lock", "screen-off", "nothing")
#: How often the charger is looked at. A file read; nothing to listen to without D-Bus.
WATCH_MS = 5000


def on_mains() -> bool:
    """Plugged in: any mains supply online. No mains supply at all (a desktop) counts as plugged in."""
    mains = [d for d in glob.glob("/sys/class/power_supply/*") if _read(os.path.join(d, "type")) == "Mains"]
    return not mains or any(_read(os.path.join(d, "online")) == "1" for d in mains)


def _read(path: str) -> str:
    try:
        with open(path, encoding="utf-8") as f:
            return f.read().strip()
    except OSError:
        return ""


def times(p: dict, plugged: bool) -> dict:
    """The idle times for now: the set for the charger's state, else the single set there was before."""
    flat = {k: p[k] for k in ("dim", "lock", "screenOff", "suspend") if k in p}
    return {**flat, **p.get("ac" if plugged else "battery", {})}


#: The graphics drivers whose DSI panels do not come back from being switched off (`backlight_off`): Intel's i915, on
#: the mini ("hback porch", 2026-11-14). Another panel left to itself is switched off as any screen is.
DARK_AFTER_OFF = {"i915"}


def _driver(connector: str) -> str:
    """The graphics driver behind a connector Hyprland names ("DSI-1"), as the kernel says it; empty if it does not."""
    for card in glob.glob(f"/sys/class/drm/card*-{connector}"):
        return os.path.basename(os.path.realpath(os.path.join(card, "device", "device", "driver")))
    return ""


def backlight_off(p: dict) -> bool:
    """
    Whether the screen is put out by its light alone rather than switched off. Settings, Power may say
    (`screenOffBy`: "display" or "backlight"); left to itself, a built-in DSI panel on a driver known for it is
    (`DARK_AFTER_OFF`, the mini's): switched off and on again by the display system it never came back — black until a
    wake from sleep set it going — while its light out and back in worked every time.
    """
    how = p.get("screenOffBy", "auto")
    if how in ("display", "backlight"):
        return how == "backlight"
    try:
        mons = json.loads(hypr.ask("j/monitors") or "[]")
    except ValueError:
        return False
    return any(str(m.get("name", "")).startswith("DSI") and _driver(str(m["name"])) in DARK_AFTER_OFF for m in mons)


#: What counts as in use (Settings, Power, "Counts as in use"), unless set: a video call and a shared screen do — no
#: desktop display, dimming, lock or sleep while one is on; listening keeps the machine awake but lets the display come.
ACTIVE = {"listening": False, "meeting": True, "sharing": True}


def _file(p: dict, plugged: bool, awake: bool = False, in_use: bool = False) -> str:
    """
    The hypridle file for these settings: each step only if it has a time (0 is never). `awake` (listening to a
    meeting, listen.py): the desktop display still comes, but nothing dims, locks, goes off or suspends. `in_use` (in
    a meeting, or the screen shared): counted as in use, so not even the desktop display comes.
    """
    t = dict(times(p, plugged))
    if awake or in_use:
        for step in ("dim", "lock", "screenOff", "suspend"):
            t[step] = 0
    if in_use:
        t["display"] = 0
    lines = [
        "# Written by Talaris from Settings, Power; changes here are overwritten.",
        f"# {'Plugged in' if plugged else 'On battery'}.",
        "general {",
        # Its words go nowhere: they went down hypridle's pipe to Talaris, and a new hypridle (the charger in or out as
        # it woke) closed that under it. Its next line ended it, and the locked screen was Hyprland's "oopsie daisy"
        # (the Chuwi, 2026-12-31).
        "    lock_cmd = pidof hyprlock || hyprlock >/dev/null 2>&1",
        "    before_sleep_cmd = loginctl lock-session",
        f"    after_sleep_cmd = hyprctl dispatch dpms on; {TALARIS} --woke",
        "}",
    ]

    def listener(seconds: int, on: str, back: str = "") -> None:
        if seconds > 0:
            lines.extend(["", "listener {", f"    timeout = {seconds}", f"    on-timeout = {on}"]
                         + ([f"    on-resume = {back}"] if back else []) + ["}"])

    # The desktop display first (deskclock.py), if Settings, Power gives it a time: a clock over a picture, put away
    # again by whatever wakes the machine — unless it was opened by hand, which only a key or a touch puts away.
    listener(int(t.get("display", 0)), f"{TALARIS} --display idle", f"{TALARIS} --display back")
    # Dimmed by brightnessctl, which saves the level and puts it back — the brightness that follows the light told
    # first, so it does not take the dimming for a change of yours (autobright.py), and again once the level is back.
    listener(int(t.get("dim", 0)), f"{TALARIS} --bright idle; brightnessctl -s set {int(p.get('dimTo', 20))}%",
             f"brightnessctl -r; {TALARIS} --bright back")
    listener(int(t.get("lock", 0)), "loginctl lock-session")
    # Off: the display switched off — or, for a panel that does not come back from that (backlight_off), only its
    # light put out, which looks the same and leaves the panel running.
    if backlight_off(p):
        dimmed = int(t.get("dim", 0)) > 0
        # The level to come back to is the one saved as it dimmed; with no dimming first, saved here.
        listener(int(t.get("screenOff", 0)), f"{TALARIS} --bright idle; brightnessctl {'' if dimmed else '-s '}set 0",
                 f"brightnessctl -r; {TALARIS} --bright back")
    else:
        listener(int(t.get("screenOff", 0)), "hyprctl dispatch dpms off", "hyprctl dispatch dpms on")
    listener(int(t.get("suspend", 0)), "systemctl suspend")
    # Away two minutes, and back: told to the core, which reads files then if Settings, Data says so ("While idle").
    sock = os.environ.get("TALARIS_SOCKET") or os.path.join(os.environ.get("XDG_RUNTIME_DIR", "/tmp"), "talaris.sock")
    tell = lambda idle: f"curl -s -m 5 --unix-socket {sock} -X POST -H 'content-type: application/json' -d '{{\"idle\":{idle}}}' http://talaris/meaning/idle"  # noqa: E731
    listener(IDLE_READ_SECONDS, tell("true"), tell("false"))
    return "\n".join(lines) + "\n"


# ------------------------------------------------------------ charging

def battery() -> str:
    """The battery's directory in sysfs, or empty."""
    found = [d for d in sorted(glob.glob("/sys/class/power_supply/*")) if _read(os.path.join(d, "type")) == "Battery"]
    return found[0] if found else ""


def charging() -> dict:
    """
    What the battery offers and is set to: its modes (`charge_types`, the
    bracketed one current), its start and stop limits, and whether this user
    may change them — which takes the udev rule in `systemd/`.
    """
    bat = battery()
    if not bat:
        return {"present": False}
    types = _read(os.path.join(bat, "charge_types")).split()
    files = [os.path.join(bat, f) for f in ("charge_types", "charge_control_start_threshold", "charge_control_end_threshold")]
    start, stop = _read(files[1]), _read(files[2])
    return {
        "present": True,
        "modes": [t.strip("[]") for t in types],
        "mode": next((t.strip("[]") for t in types if t.startswith("[")), ""),
        "start": int(start) if start.isdigit() else None,
        "stop": int(stop) if stop.isdigit() else None,
        "writable": all(os.access(f, os.W_OK) for f in files if os.path.exists(f)),
        "level": int(_read(os.path.join(bat, "capacity")) or 0),
    }


def set_charging(mode: str, start: int | None, stop: int | None) -> str:
    """Set the mode, and for Custom the limits. Answers why not, or nothing."""
    now = charging()
    if not now.get("present"):
        return "No battery"
    if not now["writable"]:
        return "Talaris may not change charging yet: install systemd/90-talaris-battery.rules"
    if mode not in now["modes"]:
        return "Not one of the battery's modes"
    bat = battery()
    try:
        if mode == "Custom" and start is not None and stop is not None:
            if not 50 <= start < stop <= 100:
                return "Start below stop, both from 50 to 100 percent"
            # The kernel keeps start below stop at every step: raise stop
            # first when going up, lower start first when going down.
            order = [("charge_control_end_threshold", stop), ("charge_control_start_threshold", start)]
            if stop < (now["stop"] or 100):
                order.reverse()
            for name, value in order:
                with open(os.path.join(bat, name), "w", encoding="utf-8") as f:
                    f.write(str(value))
        with open(os.path.join(bat, "charge_types"), "w", encoding="utf-8") as f:
            f.write(mode)
    except OSError as e:
        return f"The battery refused: {e.strerror}"
    return ""


def others() -> list[int]:
    """hypridle processes that are not Talaris's own."""
    try:
        out = subprocess.run(["pgrep", "-x", "hypridle"], capture_output=True, text=True, timeout=2).stdout
    except (OSError, subprocess.SubprocessError):
        return []
    return [int(pid) for pid in out.split()]


def _monitors() -> int:
    try:
        return len(json.loads(hypr.ask("j/monitors") or "[]"))
    except ValueError:
        return 1


class Power(QObject):
    def __init__(self, desktop) -> None:
        super().__init__(desktop)
        self.desktop = desktop
        self.process: QProcess | None = None
        self.inhibitor: QProcess | None = None
        self.plugged = on_mains()
        self.watch = QTimer(self)
        self.watch.timeout.connect(self._charger)
        #: Kept awake, for each reason (`keep_awake`): "listening", "meeting", "sharing" — and why, in words. What each
        #: does is Settings, Power's "Counts as in use" (`ACTIVE`), read each time, so a switch turned mid-call counts.
        self.holds: dict[str, str] = {}
        self.sleep_block: QProcess | None = None

    def _active(self, key: str) -> bool:
        """Whether this reason counts as in use (Settings, Power; Morgan Appliance Mode always): the screen left alone, the desktop display too."""
        return key == "appliance" or bool({**ACTIVE, **(self.desktop.config["power"].get("active") or {})}.get(key, False))

    def _effective(self) -> list[str]:
        """The reasons holding now: listening always (it must stay awake to listen); a call or sharing only as Settings says."""
        return [k for k in self.holds if k == "listening" or self._active(k)]

    @property
    def awake_for(self) -> str:
        """Why it is kept awake, if it is: the reasons, in words."""
        return "; ".join(self.holds[k] for k in self._effective())

    def keep_awake(self, why: str, key: str = "listening") -> None:
        """
        Awake until `let_sleep(key)`, for this reason among any others: no dimming, lock, screen off or suspend — and,
        whoever manages power, the machine not put to sleep (a sleep block, as systemd-inhibit holds one). Counted as in
        use (Settings, Power), the desktop display does not come either. A call or sharing not counted holds nothing.
        """
        if self.holds.get(key) == why:
            return
        self.holds[key] = why
        self._settle()
        log(f"power: {why}" + (" (counted as in use)" if self._active(key) else " (kept awake)" if key == "listening" else " (not counted)"))

    def let_sleep(self, key: str = "listening") -> None:
        """This reason over: the others still hold; with none left, the settings' own times again, counted from now."""
        if key not in self.holds:
            return
        why = self.holds.pop(key)
        self._settle()
        log(f"power: no longer {why[:1].lower() + why[1:]}" + (f"; still {self.awake_for}" if self._effective() else ""))

    def _settle(self) -> None:
        """The sleep block and hypridle's times as the reasons holding now say: after one comes or goes, or Settings changes."""
        holding = self._effective()
        running = bool(self.sleep_block and self.sleep_block.state() != QProcess.ProcessState.NotRunning)
        if holding and not running:
            self.sleep_block = QProcess(self)
            self.sleep_block.setProgram("systemd-inhibit")
            self.sleep_block.setArguments(["--what=sleep", "--who=Talaris", f"--why={self.awake_for}", "--mode=block", "sleep", "infinity"])
            self.sleep_block.start()
        elif not holding and running:
            self.sleep_block.terminate()
            self.sleep_block.waitForFinished(2000)
            self.sleep_block = None
        if self.desktop.config["power"].get("managed"):
            self._idle(self.desktop.config["power"])

    def apply(self) -> None:
        """Write the file and run Talaris's hypridle, and hold the lid — or let both go, if Talaris does not manage power."""
        p = self.desktop.config["power"]
        if not p.get("managed"):
            self.stop()
            return
        self.plugged = on_mains()
        # Settings may have changed what counts as in use: the sleep block and the times again (writes the file too).
        self._settle()
        self._hold_lid()
        self.watch.start(WATCH_MS)

    def _idle(self, p: dict) -> None:
        os.makedirs(os.path.dirname(IDLE_FILE), exist_ok=True)
        with open(IDLE_FILE, "w", encoding="utf-8") as f:
            holding = self._effective()
            f.write(_file(p, self.plugged, bool(holding), any(self._active(k) for k in holding)))
        # hypridle reads its file once; a change is a new hypridle.
        self._stop_idle()
        self.process = QProcess(self)
        self.process.setProgram("hypridle")
        # Not quiet: when a step fired is worth having in the log ("did the
        # screen go off?" is otherwise unanswerable afterwards).
        self.process.setArguments(["-c", IDLE_FILE])
        # hypridle (0.1.7) looks for a config of its own before it reads the one it is handed, and stops if it finds
        # none (a machine with no ~/.config/hypr/hypridle.conf). The fallback search path is given a folder that has
        # one — Talaris's file — so it finds it, and nothing of the user's is written; what it runs (hyprlock) finds
        # the user's own configs first, as before.
        found = os.path.join(os.path.dirname(IDLE_FILE), "idle-config")
        os.makedirs(os.path.join(found, "hypr"), exist_ok=True)
        link = os.path.join(found, "hypr", "hypridle.conf")
        if not os.path.islink(link):
            if os.path.exists(link):
                os.remove(link)
            os.symlink(IDLE_FILE, link)
        env = QProcessEnvironment.systemEnvironment()
        env.insert("XDG_CONFIG_DIRS", ":".join(x for x in (found, env.value("XDG_CONFIG_DIRS") or "/etc/xdg") if x))
        self.process.setProcessEnvironment(env)
        self.process.setProcessChannelMode(QProcess.ProcessChannelMode.MergedChannels)
        self.process.readyReadStandardOutput.connect(self._heard)
        self.process.finished.connect(self._ended)
        self.process.start()
        log(f"power: hypridle running with Talaris's settings ({'plugged in' if self.plugged else 'on battery'})")

    def _ended(self, code: int, _status) -> None:
        """
        Talaris's hypridle stopped without being asked (killed, crashed): start
        it again — but never beside another hypridle, so two never fire the same
        timeouts. One someone started by hand is theirs; this waits for it to go.
        """
        if self.process is None or not self.desktop.config["power"].get("managed"):
            return
        self.process = None
        log(f"power: hypridle stopped ({code}); starting it again when no other is running")
        QTimer.singleShot(5000, self._again)

    def _again(self) -> None:
        if self.process is not None or not self.desktop.config["power"].get("managed"):
            return
        if subprocess.run(["pgrep", "-x", "hypridle"], capture_output=True).returncode == 0:
            QTimer.singleShot(60_000, self._again)
            return
        self._idle(self.desktop.config["power"])

    def _heard(self) -> None:
        """hypridle's own lines worth keeping: a step run, a return, a refusal."""
        if not self.process:
            return
        text = bytes(self.process.readAllStandardOutput()).decode("utf-8", "replace")
        for line in text.splitlines():
            if re.search(r"running|timeout|resume|inhibit|err|warn", line, re.I):
                log(f"power: hypridle: {line.strip()[:200]}")

    def _charger(self) -> None:
        now = on_mains()
        if now != self.plugged and self.desktop.config["power"].get("managed"):
            self.plugged = now
            self._idle(self.desktop.config["power"])

    # ------------------------------------------------------------ the lid

    def _hold_lid(self) -> None:
        if self.inhibitor and self.inhibitor.state() != QProcess.ProcessState.NotRunning:
            return
        self.inhibitor = QProcess(self)
        self.inhibitor.setProgram("systemd-inhibit")
        self.inhibitor.setArguments(["--what=handle-lid-switch", "--who=Talaris", "--why=Talaris acts on the lid, as Settings says",
                                     "--mode=block", "sleep", "infinity"])
        self.inhibitor.start()
        log("power: holding the lid switch")

    def lid(self, state: str) -> None:
        """The lid closed or opened (Hyprland's switch bind says which)."""
        if not self.holding():
            return
        if state == "open":
            hypr.ask("/dispatch dpms on")
            return
        lid = self.desktop.config["power"].get("lid", {})
        # Another screen first: closing the lid on a desk with a monitor is not leaving.
        which = "docked" if _monitors() > 1 else "ac" if on_mains() else "battery"
        action = lid.get(which, "nothing" if which == "docked" else "suspend")
        log(f"power: lid closed ({which}): {action}")
        if action == "suspend":
            # A meeting still being listened to holds sleep off (keep_awake): the lid shut is leaving, so it ends here,
            # its draft made as any stop makes it, and then the machine sleeps. Left on, on 2026-12-16 — the call over,
            # the listening not — it kept the laptop awake in a bag until the battery was gone.
            listener = getattr(self.desktop, "listener", None)
            if listener is not None and getattr(listener, "up", False):
                log("power: the lid shut while listening to a meeting: listening stopped, its draft kept")
                listener.stop()
                try:
                    self.desktop.notifications.own("Listening stopped", "The lid closed during a meeting. What was heard is kept, for review.", [], None)
                except Exception:  # noqa: BLE001 — a note not shown is no reason not to sleep
                    pass
            self._lid_suspend()
        elif action == "lock":
            spawn.start("loginctl", "lock-session")
        elif action == "screen-off":
            # With another screen, only the laptop's own goes dark.
            internal = next((m["name"] for m in json.loads(hypr.ask("j/monitors") or "[]")
                             if m["name"].startswith(("eDP", "LVDS", "DSI"))), "")
            hypr.ask(f"/dispatch dpms off {internal}" if which == "docked" and internal else "/dispatch dpms off")

    # The lid closed and the suspend asked for, and then checked: on 2026-12-16 a `systemctl suspend` for a closed lid
    # did nothing at all — something held sleep off, and what the command said went nowhere — and the laptop ran shut
    # in a bag until its battery was gone. So what it answers is logged, and a little later, if the lid is still shut
    # and the machine has not slept, who held it off is logged and it is suspended again, past them, each minute while
    # the lid stays shut.
    LID_CHECK_MS = 40_000

    def _lid_suspend(self, insist: bool = False) -> None:
        before = _slept()
        args = ["suspend", *(["--check-inhibitors=no"] if insist else [])]
        proc = QProcess(self)
        proc.setProgram("systemctl")
        proc.setArguments(args)
        proc.finished.connect(lambda code, _status, p=proc: self._said(p, code, insist))
        proc.start()
        QTimer.singleShot(self.LID_CHECK_MS, lambda: self._lid_check(before))

    def _said(self, proc: QProcess, code: int, insist: bool) -> None:
        said = bytes(proc.readAllStandardError()).decode(errors="replace").strip() + bytes(proc.readAllStandardOutput()).decode(errors="replace").strip()
        if code != 0 or said:
            log(f"power: systemctl suspend{' (past inhibitors)' if insist else ''} answered {code}: {said[:300]}")
        proc.deleteLater()

    def _lid_check(self, before: int | None) -> None:
        if not _lid_shut():
            return
        now = _slept()
        if before is not None and now is not None and now > before:
            return
        try:
            held = subprocess.run(["systemd-inhibit", "--list", "--no-pager", "--no-legend"], capture_output=True, text=True, timeout=5).stdout
            blocking = [line.split()[0] for line in held.splitlines() if " block" in line and "sleep" in line]
        except (OSError, subprocess.SubprocessError):
            blocking = []
        log(f"power: the lid is shut and the machine has not slept{f' (held off by {", ".join(blocking)})' if blocking else ''}: suspending past that")
        self._lid_suspend(insist=True)

    def holding(self) -> bool:
        return bool(self.inhibitor and self.inhibitor.state() == QProcess.ProcessState.Running)

    # ------------------------------------------------------------ stopping

    def _stop_idle(self) -> None:
        # Asked to stop: not an ending to recover from.
        process, self.process = self.process, None
        if process and process.state() != QProcess.ProcessState.NotRunning:
            process.finished.disconnect(self._ended)
            process.terminate()
            process.waitForFinished(2000)

    def stop(self) -> None:
        self.watch.stop()
        self._stop_idle()
        if self.inhibitor and self.inhibitor.state() != QProcess.ProcessState.NotRunning:
            self.inhibitor.terminate()
            self.inhibitor.waitForFinished(2000)
            log("power: the lid is logind's again")
        self.inhibitor = None

    def status(self) -> dict:
        mine = int(self.process.processId()) if self.process and self.process.state() == QProcess.ProcessState.Running else 0
        auto = getattr(self.desktop, "autobright", None)
        return {"managed": bool(self.desktop.config["power"].get("managed")), "running": bool(mine),
                "others": [pid for pid in others() if pid != mine], "plugged": on_mains(), "lid": self.holding(),
                # The brightness following the light: whether this machine can (a sensor and a backlight), and is.
                "autoBright": auto.describe() if auto is not None else {"available": False, "on": False}}
