# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
The machine, as the bar shows it: volume, network, Bluetooth, battery.

Read from the tools already here — `wpctl`, `nmcli`, `bluetoothctl` and
`/sys` — rather than from D-Bus libraries that would each be a dependency and
a binding to keep working. A poll every few seconds, off the GUI thread, is
what that costs; each read is a few milliseconds of a small process.

And what the bar can do to it: the volume, the power menu, and Wi-Fi and
Bluetooth — joining a network, connecting a device — still through `nmcli`
and `bluetoothctl` rather than rebuilt. Anything those panels cannot say (an
enterprise network's certificates, a device that wants a PIN confirmed) goes
to the full tool in a terminal, as everything did in the first pass.
"""

from __future__ import annotations

import glob
import ipaddress
import json
import os
import re
import time
import shutil
import signal
import subprocess
import threading

from PySide6.QtCore import QObject, QProcess, QRunnable, QThreadPool, QTimer, Signal

from power import charging, on_mains
import cover
import spawn
from views import log

#: How often the bar's readings are refreshed while one of its popups is open (Wi-Fi, sound, battery…)…
POLL_MS = 3000
#: How often plugging in is looked for: reading a few small files, so cheap, and soon enough to be heard as the plug goes in.
PLUG_MS = 1500
#: …and while none is: each reading starts several small programs, and the bar's icons can be a few seconds behind.
IDLE_S = 15
#: After NetworkManager says something changed: read once its burst of changes settles, and again when the signal is known.
NET_SOON_MS, NET_AFTER_MS = 300, 3000
#: Played when power is plugged in.
PLUG_SOUND = os.path.join(os.path.dirname(os.path.abspath(__file__)), "sounds", "plug.wav")
#: …and when it is taken away: the same notes, coming down.
UNPLUG_SOUND = os.path.join(os.path.dirname(os.path.abspath(__file__)), "sounds", "unplug.wav")
OPEN_SOUND = os.path.join(os.path.dirname(os.path.abspath(__file__)), "sounds", "open.wav")
#: Played on coming back from the lock screen: the opening, short.
UNLOCK_SOUND = os.path.join(os.path.dirname(os.path.abspath(__file__)), "sounds", "unlock.wav")
#: How often the lock screen is looked for (hyprlock's process), while it is up and while it is not.
LOCK_UP_MS, LOCK_DOWN_MS = 700, 2000
#: Played as the session ends (log out, restart, shut down): the opening, coming down.
CLOSE_SOUND = os.path.join(os.path.dirname(os.path.abspath(__file__)), "sounds", "close.wav")


def _opened_mark() -> str:
    run = os.environ.get("XDG_RUNTIME_DIR") or "/tmp"
    who = os.environ.get("HYPRLAND_INSTANCE_SIGNATURE") or "session"
    return os.path.join(run, f"talaris-opened-{who}")


def opening_due() -> bool:
    """Whether this start is a session's first (a login), and not behind the lock screen: the opening plays now."""
    return not os.path.exists(_opened_mark()) and not _hyprlock()


def chime_opening() -> None:
    """
    Talaris come up (sounds/make.py, `opening`): once a session — once each time Hyprland starts, which is a login —
    not at every restart of the surfaces. Marked by the Hyprland instance, so a session folder kept alive (an SSH
    login) does not keep the next login silent.
    """
    mark = _opened_mark()
    global _open_on_unlock
    if os.path.exists(mark):
        return
    try:
        open(mark, "w").close()
    except OSError:
        return
    # The session begun behind the lock screen (a login that locks at once): the opening waits for the unlock, and is
    # that unlock's sound — one chime, not the opening now and the short one after (Machine._lock_check).
    if _hyprlock():
        _open_on_unlock = True
        return
    threading.Thread(target=_play_opening, daemon=True).start()


#: How long the opening waits for somewhere to be heard (`_play_opening`), and how often it looks.
OPEN_WAIT_S, OPEN_LOOK_S = 20.0, 0.5


def _speaker_ready() -> bool:
    """Whether the sound has a real output to go to: not PipeWire's silent stand-in (auto_null, "Dummy Output")."""
    out = _run("wpctl", "inspect", "@DEFAULT_AUDIO_SINK@")
    return bool(out.strip()) and "auto_null" not in out and "Dummy Output" not in out


def _play_opening() -> None:
    """
    The opening, once it can be heard. On a machine whose sound goes out over HDMI (the deck's screen) the output
    appears only once the screen has woken and said it takes sound, seconds after Talaris starts: played at once,
    the chime went to the silent stand-in. Waited for, then a moment more, as a screen's speakers take that to wake.
    """
    waited = 0.0
    if not _speaker_ready():
        while waited < OPEN_WAIT_S and not _speaker_ready():
            time.sleep(OPEN_LOOK_S)
            waited += OPEN_LOOK_S
        if not _speaker_ready():
            log("opening chime: no speaker came up; not played")
            cover.reveal()
            return
        time.sleep(1.0)
    # Out of black as the bowl swells (cover.py).
    cover.reveal()
    _run("pw-play", "--volume", "0.7", OPEN_SOUND, timeout=7.0)


#: The session's opening chime held for the first unlock (chime_opening).
_open_on_unlock = False


def locked() -> bool:
    """Whether the lock screen is up now."""
    return _hyprlock() is not None


def _hyprlock() -> int | None:
    """The lock screen's process (hyprlock), if it is up: read from /proc, nothing started to ask."""
    try:
        names = os.listdir("/proc")
    except OSError:
        return None
    uid = os.getuid()
    for d in names:
        if not d.isdigit():
            continue
        try:
            if os.stat(f"/proc/{d}").st_uid != uid:
                continue
            with open(f"/proc/{d}/comm") as f:
                if f.read().strip() == "hyprlock":
                    return int(d)
        except OSError:
            continue
    return None


#: Color codes, and carriage returns: bluetoothctl 5.85 colors its lines even when they are read by a program.
_ANSI = re.compile(r"\x1b\[[0-9;]*m|\r")


def _run(*cmd: str, timeout: float = 2.0) -> str:
    try:
        return _ANSI.sub("", subprocess.run(cmd, capture_output=True, text=True, timeout=timeout).stdout)
    except (OSError, subprocess.SubprocessError):
        return ""


def _volume() -> dict:
    out = _run("wpctl", "get-volume", "@DEFAULT_AUDIO_SINK@")
    m = re.search(r"Volume:\s*([\d.]+)", out)
    if not m:
        return {"present": False}
    return {"present": True, "level": round(float(m.group(1)) * 100), "muted": "[MUTED]" in out}


def plug_gain(level: int) -> float:
    """
    How much of itself the plug's sound plays at, by the volume (0 to 100): 0.4 from 40% up, kept quiet for the dogs'
    sake. Turned lower than that it was hardly heard (a volume is cubed: 15% is 25 dB below 40%), so it makes up what it can there —
    never louder than it is at 40%.
    """
    return min(1.0, 0.4 * max(1.0, (40 / max(1, level)) ** 3))


def _plug_sound(plugged: bool) -> None:
    """Through the default output: silent if that is muted. Said in the log, with how loud, as it is easily missed."""
    v = _volume()
    level = v.get("level", 100)
    gain = plug_gain(level)
    log(f"power: {'plugged in' if plugged else 'unplugged'}; its sound at {gain:.2f}, the volume {level}%{', muted' if v.get('muted') else ''}")
    _run("pw-play", "--volume", f"{gain:.2f}", PLUG_SOUND if plugged else UNPLUG_SOUND, timeout=5.0)


def _network() -> dict:
    kind, name = "", ""
    for line in _run("nmcli", "-t", "-f", "TYPE,STATE,CONNECTION", "device").splitlines():
        parts = line.split(":")
        if len(parts) >= 3 and parts[1] == "connected" and parts[0] in ("wifi", "ethernet"):
            kind, name = parts[0], ":".join(parts[2:])
            if kind == "ethernet":
                break
    signal = None
    if kind == "wifi":
        for line in _run("nmcli", "-t", "-f", "IN-USE,SIGNAL", "dev", "wifi", "list", "--rescan", "no").splitlines():
            if line.startswith("*:"):
                try:
                    signal = int(line.split(":")[1])
                except ValueError:
                    pass
                break
    return {"kind": kind or "none", "name": name, "signal": signal}


def _bluetooth() -> dict:
    show = _run("bluetoothctl", "show")
    if not show:
        return {"present": False}
    powered = bool(re.search(r"Powered:\s*yes", show))
    connected = []
    if powered:
        for line in _run("bluetoothctl", "devices", "Connected").splitlines():
            parts = line.split(" ", 2)
            if len(parts) == 3 and parts[0] == "Device":
                connected.append(parts[2])
    return {"present": True, "powered": powered, "connected": connected}


def _battery() -> dict:
    found = sorted(glob.glob("/sys/class/power_supply/BAT*"))
    if not found:
        return {"present": False}

    def read(name: str) -> str:
        try:
            with open(os.path.join(found[0], name), encoding="ascii") as f:
                return f.read().strip()
        except OSError:
            return ""

    try:
        level = int(read("capacity"))
    except ValueError:
        return {"present": False}
    # Plugged in, whether or not it is charging: held at a charge limit, it is
    # plugged in and "not charging", and the bar says so.
    return {"present": True, "level": level, "state": read("status").lower(), "plugged": on_mains()}


def battery_state() -> dict:
    """The battery at length, for its panel: upower's reading, the charging mode and limits, the power mode."""
    # The machine's own battery (BAT…): a pen's or a mouse's is listed apart (`devices`).
    found = [p for p in _run("upower", "-e").splitlines() if "battery_bat" in p.lower()] \
        or [p for p in _run("upower", "-e").splitlines() if "battery" in p.lower() and "hid" not in p.lower()]
    info = {}
    for line in (_run("upower", "-i", found[0]) if found else "").splitlines():
        key, sep, value = line.partition(":")
        if sep:
            info[key.strip()] = value.strip()
    num = lambda key: float(re.sub(r"[^0-9.]", "", info.get(key, "")) or 0)  # noqa: E731
    full, design = num("energy-full"), num("energy-full-design")
    profiles = []
    if shutil.which("powerprofilesctl"):
        current = _run("powerprofilesctl", "get").strip()
        for line in _run("powerprofilesctl", "list").splitlines():
            m = re.match(r"\s*(\*?)\s*([a-z-]+):$", line)
            if m:
                profiles.append({"name": m.group(2), "on": m.group(2) == current})
    return {
        **_battery(), "charging": charging(),
        "upowerState": info.get("state", ""), "untilFull": info.get("time to full", ""), "untilEmpty": info.get("time to empty", ""),
        "rate": round(num("energy-rate"), 1), "health": round(100 * full / design) if design else None,
        "cycles": int(num("charge-cycles")) or None, "profiles": profiles,
        "devices": device_batteries(),
    }


def device_batteries() -> list[dict]:
    """
    The batteries of things that are not the machine: a screen pen (its HID battery, read while it is near and has
    said), a mouse, a keyboard — as the kernel lists them (scope Device). A touchscreen's is its pen's.
    """
    out = []
    for d in sorted(glob.glob("/sys/class/power_supply/*")):
        read = lambda name: (open(os.path.join(d, name)).read().strip() if os.path.exists(os.path.join(d, name)) else "")  # noqa: E731
        try:
            if read("type") != "Battery" or read("scope") != "Device":
                continue
            model = read("model_name")
            level = read("capacity")
        except OSError:
            continue
        name = "Pen" if re.search(r"touch\s*screen|stylus|pen", model, re.I) else (model or "Device")
        # A touchscreen that carries no pen battery still says it has one, and says 1% (the mini's ELAN: the pen's report
        # has the field and always sends 1, whatever the charge, as many ELAN screens do). Such a pen is left out.
        if name == "Pen" and level.isdigit() and int(level) <= 1:
            continue
        out.append({"name": name, "level": int(level) if level.isdigit() else None, "status": read("status").lower()})
    return out


def _brightness() -> dict:
    """The screen's backlight, as brightnessctl reads it (`-m`: device,class,current,percent,max); none without one."""
    parts = _run("brightnessctl", "-m", "-c", "backlight", "info").strip().split(",")
    pct = parts[3].rstrip("%") if len(parts) >= 4 else ""
    return {"present": True, "level": int(pct)} if pct.isdigit() else {"present": False}


def read_all() -> dict:
    return {"volume": _volume(), "network": _network(), "bluetooth": _bluetooth(), "battery": _battery(), "brightness": _brightness()}


class _Read(QRunnable):
    def __init__(self, machine: "Machine") -> None:
        super().__init__()
        self.machine = machine

    def run(self) -> None:
        self.machine.read.emit(json.dumps(read_all()))


#: The power menu's verbs, and what each one runs. The bar asks for the first
#: three again before acting; locking and suspending lose nothing.
POWER = {
    "lock": ("loginctl", "lock-session"),
    "suspend": ("systemctl", "suspend"),
    "logout": ("hyprctl", "dispatch", "exit"),
    "restart": ("systemctl", "reboot"),
    "shutdown": ("systemctl", "poweroff"),
}

#: The verbs that end the session: before them, every app is asked to quit, so each saves itself.
ENDING = {"logout", "restart", "shutdown"}
#: How long apps are given to quit when asked, then to close a window when asked that.
QUIT_S, CLOSE_S = 10.0, 5.0


def _apps() -> list[dict]:
    """Every app window but Talaris's own (this process's, and its own windows)."""
    import hypr
    try:
        clients = json.loads(hypr.ask("j/clients"))
    except (OSError, ValueError):
        return []
    me = os.getpid()
    return [c for c in clients if c.get("pid", 0) > 1 and c["pid"] != me and c.get("mapped", True)
            and not str(c.get("class") or c.get("initialClass") or "").startswith("talaris")]


def _gone(wait: float) -> list[dict]:
    """The app windows still open after waiting up to `wait` seconds for them to go."""
    until = time.monotonic() + wait
    left = _apps()
    while left and time.monotonic() < until:
        time.sleep(0.3)
        left = _apps()
    return left


def end_session(verb: str) -> list[str]:
    """
    Every app asked to quit before the session ends — log out, restart, shut
    down — so it saves itself as it does when quit by hand: a browser its
    windows and tabs, an editor its state. Ending the session under them
    (`hyprctl dispatch exit`, `systemctl poweroff`) took the display away
    first, and each went down as a crash, saving nothing.

    First each app as a whole, by its process (SIGTERM: a browser's Quit, all
    its windows together, where closing them one by one would drop all but
    the last from what it brings back); then any window still open, asked to
    close as its × does. One still there after both is waiting on a question
    (unsaved changes): the session is not ended under it — its name is
    answered, and the person deals with it and asks again.
    """
    import hypr
    for pid in {c["pid"] for c in _apps()}:
        try:
            os.kill(pid, signal.SIGTERM)
        except OSError:
            pass
    left = _gone(QUIT_S)
    for c in left:
        hypr.ask(f"/dispatch closewindow address:{c['address']}")
    left = _gone(CLOSE_S) if left else []
    if left:
        return sorted({str(c.get("class") or c.get("title") or "an app") for c in left})
    # Every app gone: the session's closing sound, heard to its end before anything else goes (sounds/make.py), the
    # screen going to black as it plays (cover.py).
    cover.close()
    _run("pw-play", "--volume", "0.7", CLOSE_SOUND, timeout=5.0)
    # The wallpaper and the password prompt stopped while the display is still there: left to the end, each lost the
    # display under it and aborted (an assertion in their toolkit), and Ubuntu reported a crash at every restart
    # (the mini, 2026-11-14).
    try:
        subprocess.run(["systemctl", "--user", "stop", "hyprpaper.service", "hyprpolkitagent.service"], capture_output=True, timeout=5, check=False)
    except (OSError, subprocess.SubprocessError):
        pass
    spawn.start(*POWER[verb])
    return []


#: The settings the bar hands off rather than rebuilds.
#: Morgan's command, for signing the Oracle in and out where it can ask in a terminal.
_HEYMORGAN = shutil.which("heymorgan") or os.path.expanduser("~/.local/bin/heymorgan")
TOOLS = {"bluetooth": ("bluetoothctl",),
         "morgan-login": (_HEYMORGAN, "login"), "morgan-logout": (_HEYMORGAN, "logout")}


# ---------------------------------------------------------------- Wi-Fi and Bluetooth

def _fields(line: str) -> list[str]:
    """One line of `nmcli -t`: colon-separated, with colons inside a value escaped."""
    out, cur, esc = [], "", False
    for ch in line:
        if esc:
            cur += ch
            esc = False
        elif ch == "\\":
            esc = True
        elif ch == ":":
            out.append(cur)
            cur = ""
        else:
            cur += ch
    out.append(cur)
    return out


def wifi_state(rescan: bool = False) -> dict:
    on = _run("nmcli", "radio", "wifi").strip() == "enabled"
    if not on:
        return {"on": False, "networks": []}
    known = {}
    active = None
    # Every network this machine remembers, in range or not: Settings lists
    # them, with whether each is joined by itself.
    saved = []
    for line in _run("nmcli", "-t", "-f", "NAME,UUID,TYPE,AUTOCONNECT,DEVICE", "connection", "show").splitlines():
        f = _fields(line)
        if len(f) >= 5 and f[2] == "802-11-wireless":
            known[f[0]] = True
            saved.append({"name": f[0], "uuid": f[1], "autoconnect": f[3] == "yes", "active": bool(f[4])})
            if f[4]:
                active = f[0]
    seen: dict[str, dict] = {}
    rows = _run("nmcli", "-t", "-f", "IN-USE,SSID,SIGNAL,SECURITY", "dev", "wifi", "list",
                # NetworkManager scans by itself every so often; only Rescan asks it to now.
                "--rescan", "yes" if rescan else "no", timeout=20 if rescan else 4).splitlines()
    for line in rows:
        f = _fields(line)
        if len(f) < 4 or not f[1]:
            continue
        ssid, security = f[1], f[3].strip()
        try:
            signal = int(f[2])
        except ValueError:
            signal = 0
        n = seen.get(ssid)
        # One row per name: the strongest of its access points.
        if n and n["signal"] >= signal and not f[0] == "*":
            continue
        seen[ssid] = {
            # Enhanced Open (OWE, and OWE-TM, its transition mode) is encrypted but has no password: joined as an open one is.
            "ssid": ssid, "signal": signal, "secure": any(x not in ("--", "OWE", "OWE-TM") for x in security.split()),
            # A network this panel cannot join with a password alone.
            "enterprise": "802.1X" in security, "known": ssid in known,
            "connected": f[0] == "*" or (n or {}).get("connected", False),
        }
    networks = sorted(seen.values(), key=lambda n: (not n["connected"], not n["known"], -n["signal"]))
    for s in saved:
        s["inRange"] = s["name"] in seen
        s["signal"] = seen.get(s["name"], {}).get("signal")
    saved.sort(key=lambda s: (not s["active"], not s["inRange"], s["name"].lower()))
    return {"on": True, "active": active, "networks": networks, "saved": saved}


#: The sign-ins an 802.1X network may ask for: the outer method, and the inner one it carries the password in.
EAP = {"peap": ("peap", "mschapv2"), "ttls-pap": ("ttls", "pap"), "ttls-mschapv2": ("ttls", "mschapv2")}


def _join_enterprise(ssid: str, inner: tuple[str, str], username: str, password: str) -> str:
    """Saved, then joined; a sign-in that fails is not kept, to be tried again rather than found later as a dud."""
    eap, phase2 = inner
    # The password goes into NetworkManager's own file for the network, as any saved password does.
    error = _ran("nmcli", "connection", "add", "type", "wifi", "con-name", ssid, "ssid", ssid,
                 "wifi-sec.key-mgmt", "wpa-eap", "802-1x.eap", eap, "802-1x.phase2-auth", phase2,
                 "802-1x.identity", username, "802-1x.password", password,
                 # Most such networks' certificates are their own, which a system's store does not hold.
                 "802-1x.system-ca-certs", "no")
    if error:
        return error
    error = _ran("nmcli", "connection", "up", "id", ssid, timeout=45)
    if error:
        _ran("nmcli", "connection", "delete", "id", ssid)
    return error


def wifi_addressing(uuid: str) -> dict:
    """A saved network's addressing: automatic, or an address of its own; and the DNS servers it is told to use."""
    out = _run("nmcli", "-t", "-g", "ipv4.method,ipv4.addresses,ipv4.gateway,ipv4.dns", "connection", "show", "uuid", uuid)
    lines = out.splitlines()
    if len(lines) < 4:
        return {}
    method, address, gateway, dns = (x.strip() for x in lines[:4])
    return {"manual": method == "manual", "address": address.split(",")[0].strip(), "gateway": gateway,
            "dns": ", ".join(d.strip() for d in dns.split(",") if d.strip())}


def _set_addressing(uuid: str, r: dict) -> str:
    """A saved network's addressing changed, checked first; joined again if it is the one in use, to take effect."""
    manual = bool(r.get("manual"))
    address, gateway = str(r.get("address", "")).strip(), str(r.get("gateway", "")).strip()
    dns = [d for d in re.split(r"[,\s]+", str(r.get("dns", ""))) if d]
    if manual:
        address = address if "/" in address else address + "/24"
    checks = [(d, ipaddress.ip_address) for d in dns]
    if manual:
        checks += [(address, ipaddress.ip_interface)] + ([(gateway, ipaddress.ip_address)] if gateway else [])
    for value, check in checks:
        try:
            check(value)
        except ValueError:
            return f"Not an address: {value}"
        args = ["ipv4.method", "manual", "ipv4.addresses", address, "ipv4.gateway", gateway]
    else:
        args = ["ipv4.method", "auto", "ipv4.addresses", "", "ipv4.gateway", ""]
    # DNS of your own replaces the network's, rather than being asked after it.
    args += ["ipv4.dns", ",".join(dns), "ipv4.ignore-auto-dns", "yes" if dns and not manual else "no"]
    error = _ran("nmcli", "connection", "modify", "uuid", uuid, *args)
    if error:
        return error
    active = uuid in _run("nmcli", "-t", "-f", "UUID", "connection", "show", "--active").split()
    return _ran("nmcli", "connection", "up", "uuid", uuid, timeout=45) if active else ""


def _bt_info(mac: str) -> dict:
    info = _run("bluetoothctl", "info", mac)
    get = lambda key: (re.search(rf"^\s*{key}:\s*(.+)$", info, re.M) or [None, ""])[1].strip()
    battery = re.search(r"Battery Percentage:.*\((\d+)\)", info)
    return {"connected": get("Connected") == "yes", "icon": get("Icon"), "trusted": get("Trusted") == "yes",
            "battery": int(battery.group(1)) if battery else None}


def _bt_devices(which: str = "") -> list[tuple[str, str]]:
    found = []
    for line in _run("bluetoothctl", "devices", *([which] if which else [])).splitlines():
        parts = line.split(" ", 2)
        if len(parts) == 3 and parts[0] == "Device":
            found.append((parts[1], parts[2]))
    return found


_MAC = re.compile(r"^[0-9A-F]{2}(:[0-9A-F]{2}){5}$", re.I)


def bluetooth_state(scan_seconds: int = 0) -> dict:
    show = _run("bluetoothctl", "show")
    if not show:
        return {"present": False}
    on = bool(re.search(r"Powered:\s*yes", show))
    visible = bool(re.search(r"Discoverable:\s*yes", show))
    alias = (re.search(r"^\s*Alias:\s*(.+)$", show, re.M) or [None, ""])[1].strip()
    if not on:
        return {"present": True, "on": False, "visible": False, "alias": alias, "paired": [], "nearby": []}
    if scan_seconds:
        _run("bluetoothctl", "--timeout", str(scan_seconds), "scan", "on", timeout=scan_seconds + 5)
    paired = [{"mac": mac, "name": name, **_bt_info(mac)} for mac, name in _bt_devices("Paired")]
    taken = {d["mac"] for d in paired}
    # Nearby: what a scan turned up and is not already yours. A device with
    # no name shows its address as its name, and is not worth a row.
    # One row a name: a device that keeps its address private (most keyboards and mice on Bluetooth Low Energy) takes a
    # new one each time it is put in pairing mode, and bluetoothd remembers the old for a while. Pairing finds it by
    # name as it is now (_bt_pair), so which of its addresses the row carries does not matter.
    named = {}
    for mac, name in _bt_devices():
        if mac not in taken and name.replace("-", ":").upper() != mac.upper():
            named[name] = mac
    paired_names = {d["name"] for d in paired}
    nearby = [{"mac": mac, "name": name} for name, mac in named.items() if name not in paired_names]
    return {"present": True, "on": True, "visible": visible, "alias": alias, "paired": paired, "nearby": nearby}


_DEVICE_LINE = re.compile(r"Device ((?:[0-9A-F]{2}:){5}[0-9A-F]{2})\s*(.*)$", re.I)


def _bt_pair(mac: str, name: str, tell=lambda _said: None, look: float = 30) -> str:
    """
    Pair a device as it is now, in one bluetoothctl session: looked for until it is heard — at the address the panel
    showed, or by its name at another (a keyboard on Bluetooth Low Energy takes a new address each time it is put in
    pairing mode, and the one the panel had may be gone) — then the looking stopped and that address paired at once,
    trusted so it may come back by itself, and connected. Pairing a remembered address with nothing looking failed
    as "not available"; looking while pairing, on the Pi's radio, broke the link as it formed.
    A code to type on the device is said through `tell`. Answers the reason it failed, or empty.
    """
    try:
        p = subprocess.Popen(["bluetoothctl"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                             text=True, bufsize=1)
    except OSError as e:
        return str(e)
    import queue
    lines: queue.Queue = queue.Queue()
    threading.Thread(target=lambda: [lines.put(_ANSI.sub("", ln)) for ln in p.stdout], daemon=True).start()

    def say(command: str) -> None:
        try:
            p.stdin.write(command + "\n")
            p.stdin.flush()
        except (OSError, ValueError):
            pass

    names = {m.upper(): n for m, n in _bt_devices()}
    for command in ("agent KeyboardDisplay", "default-agent", "pairable on", "scan on"):
        say(command)
    target, paired, reason = "", False, "It was not heard: is it in pairing mode?"
    end = time.monotonic() + look
    try:
        while time.monotonic() < end:
            try:
                line = lines.get(timeout=0.5)
            except queue.Empty:
                continue
            m = _DEVICE_LINE.search(line)
            if not target and m:
                addr, rest = m.group(1).upper(), m.group(2).strip()
                if "[NEW]" in line and rest and not rest.startswith(("RSSI", "TxPower", "ManufacturerData")):
                    names[addr] = rest
                heard = "[NEW]" in line or "RSSI" in line
                if heard and (addr == mac.upper() or (name and names.get(addr) == name)):
                    target = addr
                    say("scan off")
                    time.sleep(1)
                    say(f"pair {target}")
                    end = time.monotonic() + 45
                continue
            code = re.search(r"(?:Passkey|PIN code):?\s*(\d{4,6})", line, re.I)
            if target and code:
                tell(f"Type {code.group(1)} on it, then Enter")
            if target and not paired and ("Pairing successful" in line or "AlreadyExists" in line):
                paired = True
                say(f"trust {target}")
                say(f"connect {target}")
                end = time.monotonic() + 15
            elif target and not paired and "Failed to pair" in line:
                reason = line.split("Failed to pair:", 1)[-1].strip().removeprefix("org.bluez.Error.")
                break
            elif paired and ("Connection successful" in line or "Connected: yes" in line):
                return ""
        return "" if paired else reason
    finally:
        say("scan off")
        say("quit")
        try:
            p.wait(timeout=5)
        except subprocess.TimeoutExpired:
            p.kill()


class _Panel(QRunnable):
    """A panel's slow work — a scan, a connection — off the screen's thread."""

    def __init__(self, machine: "Machine", kind: str, work) -> None:
        super().__init__()
        self.machine, self.kind, self.work = machine, kind, work

    def run(self) -> None:
        error = ""
        try:
            error = self.work() or ""
        except Exception as e:  # noqa: BLE001 — whatever went wrong is shown, not raised
            error = str(e)
        state = {"network": wifi_state, "bluetooth": bluetooth_state, "battery": battery_state}[self.kind]()
        self.machine.panel.emit(json.dumps({"kind": self.kind, "state": state, "error": error}))
        self.machine.refresh()


def _wifi_on_and_look() -> str:
    """
    Wi-Fi turned on, and the networks in reach looked for at once: the radio takes a moment to come up (the device
    "unavailable", then "disconnected"), and a list read before then is empty until something scans.
    """
    said = _ran("nmcli", "radio", "wifi", "on")
    if said:
        return said
    for _ in range(20):
        states = _run("nmcli", "-t", "-f", "TYPE,STATE", "device")
        if any(line.startswith("wifi:") and "unavailable" not in line for line in states.splitlines()):
            break
        time.sleep(0.4)
    wifi_state(rescan=True)
    return ""


def _ran(*cmd: str, timeout: float = 30) -> str:
    """Run it; answer the tool's own complaint if it failed, empty if it did not."""
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        return "That took too long"
    except OSError as e:
        return str(e)
    if r.returncode == 0 and "failed" not in r.stdout.lower():
        return ""
    text = (r.stderr or r.stdout).strip().splitlines()
    # nmcli says "Error: …"; the last line is the reason.
    return (text[-1] if text else "It did not work").removeprefix("Error: ")


_GL43: bool | None = None


TERMINALS = ("ghostty", "kitty", "foot", "alacritty")


def terminal() -> str | None:
    """The terminal to open a window of the user's in: $TERMINAL, else the first of TERMINALS installed — Ghostty only
    where it can draw (`_opengl_43`). One list, for every place that opens one (location.py had a copy without the
    check, and would have opened Ghostty's "Render error" on a Pi)."""
    return os.environ.get("TERMINAL") or next(
        (t for t in TERMINALS if shutil.which(t) and (t != "ghostty" or _opengl_43())), None)


def _opengl_43() -> bool:
    """Whether this machine draws with OpenGL 4.3, which Ghostty needs: a Raspberry Pi's has 3.1, and Ghostty opened
    there shows only "Render error". Asked of the graphics once."""
    global _GL43
    if _GL43 is None:
        from PySide6.QtGui import QOffscreenSurface, QOpenGLContext, QSurfaceFormat
        f = QSurfaceFormat()
        f.setRenderableType(QSurfaceFormat.RenderableType.OpenGL)
        f.setVersion(4, 3)
        f.setProfile(QSurfaceFormat.OpenGLContextProfile.CoreProfile)
        surface = QOffscreenSurface()
        surface.setFormat(f)
        surface.create()
        context = QOpenGLContext()
        context.setFormat(f)
        _GL43 = context.create() and not context.isOpenGLES() and context.format().version() >= (4, 3)
        surface.destroy()
    return _GL43


class Machine(QObject):
    """One reading of the machine, shared by every surface that shows it."""

    #: The latest reading, as JSON — emitted from a worker, delivered on the GUI thread.
    read = Signal(str)
    #: A reading that differs from the one before: what the pages are told, so an unchanged one wakes nothing.
    changed = Signal(str)
    #: A panel's state after it was read or acted on: `{kind, state, error}`.
    panel = Signal(str)
    #: The session not ended, and why (`power`): a title and a body, for a notification of Talaris's own.
    waits = Signal(str, str)

    def __init__(self, desktop) -> None:
        super().__init__(desktop)
        self.desktop = desktop
        self.last = "{}"
        self.read.connect(self._keep)
        self._pool = QThreadPool(self)
        self._pool.setMaxThreadCount(1)
        self._panels = QThreadPool(self)
        self._panels.setMaxThreadCount(2)
        #: Whether something is showing the readings closely (a bar popup): set by the desktop.
        self.watched = lambda: False
        self._read_at = 0.0
        #: Asked for while a reading was under way: read again after it, or what changed meanwhile waits for the poll.
        self._again = False
        # A network joined or lost by itself (on waking, say), shown as it happens rather than at the next poll.
        self._net: QProcess | None = None
        self._net_soon = QTimer(self)
        self._net_soon.setSingleShot(True)
        self._net_soon.setInterval(NET_SOON_MS)
        self._net_soon.timeout.connect(self.refresh)
        self._net_after = QTimer(self)
        self._net_after.setSingleShot(True)
        self._net_after.setInterval(NET_AFTER_MS)
        self._net_after.timeout.connect(self.refresh)
        self._watch_net()
        self._timer = QTimer(self)
        self._timer.timeout.connect(self._tick)
        self._timer.start(POLL_MS)
        # Plugging in, heard: looked at on its own, since the readings above grow sparse when nothing shows them.
        self._plugged = on_mains()
        self._plug_timer = QTimer(self)
        self._plug_timer.timeout.connect(self._plug_check)
        self._plug_timer.start(PLUG_MS)
        # Back from the lock screen, heard (`_lock_check`): hyprlock however it was started — a key, idle, sleep.
        self._lock_pid = _hyprlock()
        self._lock_timer = QTimer(self)
        self._lock_timer.timeout.connect(self._lock_check)
        self._lock_timer.start(LOCK_UP_MS if self._lock_pid else LOCK_DOWN_MS)
        self.refresh()

    def _lock_check(self) -> None:
        """The lock screen gone, after being up: unlocked — the opening's short chime (sounds/make.py, `unlocking`)."""
        if self._lock_pid:
            if os.path.exists(f"/proc/{self._lock_pid}"):
                return
            global _open_on_unlock
            self._lock_pid = None
            self._lock_timer.setInterval(LOCK_DOWN_MS)
            # The session's first unlock, its opening held for it (chime_opening): the opening, and only that.
            sound, _open_on_unlock = (OPEN_SOUND if _open_on_unlock else UNLOCK_SOUND), False
            threading.Thread(target=_run, args=("pw-play", "--volume", "0.7", sound), kwargs={"timeout": 5.0}, daemon=True).start()
            return
        self._lock_pid = _hyprlock()
        if self._lock_pid:
            self._lock_timer.setInterval(LOCK_UP_MS)

    def _plug_check(self) -> None:
        now = on_mains()
        if now == self._plugged:
            return
        self._plugged = now
        self.refresh()
        # Talaris' own (sounds/make.py): plugged in, up; on the battery again, down.
        threading.Thread(target=_plug_sound, args=(now,), daemon=True).start()

    def _watch_net(self) -> None:
        """NetworkManager's own word of each change (`nmcli monitor`): nothing runs but a process asleep until there is one."""
        if not shutil.which("nmcli"):
            return
        self._net = QProcess(self)
        self._net.readyReadStandardOutput.connect(self._net_changed)
        self._net.finished.connect(self._net_ended)
        self._net.start("nmcli", ["monitor"])

    def _net_changed(self) -> None:
        if self._net is not None:
            self._net.readAllStandardOutput()
        self._net_soon.start()
        self._net_after.start()

    def _net_ended(self, *_args) -> None:
        """Gone: started again a while later. The poll goes on meanwhile."""
        if self._net is not None:
            self._net.deleteLater()
            self._net = None
        QTimer.singleShot(10_000, self._watch_net)

    def stop(self) -> None:
        """Talaris ending: its watch on NetworkManager with it."""
        if self._net is not None:
            self._net.finished.disconnect(self._net_ended)
            self._net.kill()
            self._net.waitForFinished(500)
            self._net = None

    def _tick(self) -> None:
        if self.watched() or time.monotonic() - self._read_at >= IDLE_S:
            self.refresh()

    def _keep(self, text: str) -> None:
        if self._again:
            self._again = False
            QTimer.singleShot(50, self.refresh)
        if text == self.last:
            return
        self.last = text
        self.changed.emit(text)

    def refresh(self) -> None:
        # One reading at a time: a slow nmcli must not pile up readers behind it.
        if self._pool.activeThreadCount() == 0:
            self._read_at = time.monotonic()
            self._pool.start(_Read(self))
        else:
            self._again = True

    def volume(self, change: str) -> None:
        """`+5`, `-5`, a level like `40`, or `mute` to flip it."""
        if change == "mute":
            _run("wpctl", "set-mute", "@DEFAULT_AUDIO_SINK@", "toggle")
        elif re.fullmatch(r"[+-]\d{1,3}", change):
            _run("wpctl", "set-volume", "-l", "1.0", "@DEFAULT_AUDIO_SINK@",
                 f"{change[1:]}%{change[0]}")
        elif re.fullmatch(r"\d{1,3}", change):
            _run("wpctl", "set-volume", "-l", "1.0", "@DEFAULT_AUDIO_SINK@", f"{min(int(change), 100)}%")
        self.refresh()

    def brightness(self, change: str) -> None:
        """`+5` or `-5`: the backlight changed, as its keys change it (osd.py), never to nothing; or a level like `40`
        (the popup's slider), at least 1."""
        if re.fullmatch(r"[+-]\d{1,3}", change):
            _run("brightnessctl", "-e4", "-n2", "set", f"{change[1:]}%{change[0]}")
        elif re.fullmatch(r"\d{1,3}", change):
            # Without -e: the level is the reading the bar shows (`_brightness`), so the slider stays where it is let go.
            _run("brightnessctl", "-n2", "set", f"{min(max(int(change), 1), 100)}%")
        # Yours: the brightness that follows the light learns how much brighter or dimmer you like it here (autobright.py).
        auto = getattr(self.desktop, "autobright", None)
        if auto is not None:
            auto.set_by_you()
        self.refresh()

    def power(self, verb: str) -> None:
        if verb not in POWER:
            return
        if verb not in ENDING:
            spawn.start(*POWER[verb])
            return
        # Apps first (end_session), off the screen's thread; one that will not go is said, and nothing ends.
        def run() -> None:
            held = end_session(verb)
            if held:
                word = {"logout": "Log out", "restart": "Restart", "shutdown": "Shut down"}[verb]
                self.waits.emit(f"{word} waits",
                                f"Still open: {', '.join(held)} — it may be asking to save. Close it, then {word.lower()} again.")
        threading.Thread(target=run, daemon=True).start()

    def open_tool(self, name: str) -> None:
        """A setting handed off: its own tool, in the user's terminal."""
        if name not in TOOLS:
            return
        found = terminal()
        if found:
            # A window of yours: apart from Talaris (spawn.py), so a restart of Talaris leaves it.
            spawn.start(found, "-e", *TOOLS[name])

    # ------------------------------------------------------------ the panels

    def panel_read(self, kind: str, deep: bool = False, unjoined: bool = False) -> None:
        """Read a panel's state — `deep` rescans Wi-Fi, or scans for Bluetooth devices; `unjoined` rescans Wi-Fi
        only if no Wi-Fi network is joined (the menu opened when there is one to find)."""
        def work() -> str:
            # The scan's own result is read again by `_Panel`; this only makes it happen.
            if kind == "network" and (deep or (unjoined and _network().get("kind") != "wifi")):
                wifi_state(rescan=True)
            elif deep and kind == "bluetooth":
                bluetooth_state(scan_seconds=8)
            return ""

        if kind in ("network", "bluetooth", "battery"):
            self._panels.start(_Panel(self, kind, work))

    def power_profile(self, name: str) -> None:
        """Balanced, performance or power saver — where the machine has power-profiles-daemon."""
        if re.fullmatch(r"[a-z-]+", name) and shutil.which("powerprofilesctl"):
            self._panels.start(_Panel(self, "battery", lambda: _ran("powerprofilesctl", "set", name)))

    def network(self, r: dict) -> None:
        verb, ssid = r.get("verb"), str(r.get("ssid", ""))
        if verb == "power":
            work = _wifi_on_and_look if r.get("on") else (lambda: _ran("nmcli", "radio", "wifi", "off"))
        elif verb == "join" and ssid:
            password = str(r.get("password", ""))
            if r.get("known"):
                work = lambda: _ran("nmcli", "connection", "up", "id", ssid, timeout=45)
            elif password:
                # nmcli takes the password as an argument; it is on this machine's
                # process list for the moment the join takes, and nowhere else.
                work = lambda: _ran("nmcli", "device", "wifi", "connect", ssid, "password", password, timeout=45)
            else:
                work = lambda: _ran("nmcli", "device", "wifi", "connect", ssid, timeout=45)
        elif verb == "leave" and ssid:
            work = lambda: _ran("nmcli", "connection", "down", "id", ssid)
        elif verb == "forget" and (ssid or r.get("uuid")):
            # By its uuid where Settings has one: two saved networks may share a name.
            uuid = str(r.get("uuid", ""))
            work = (lambda: _ran("nmcli", "connection", "delete", "uuid", uuid)) if uuid else (lambda: _ran("nmcli", "connection", "delete", "id", ssid))
        elif verb == "enterprise" and ssid and r.get("username"):
            # A school's or a workplace's network: a name and password, checked by its own server (802.1X).
            inner = EAP.get(str(r.get("method", "")), EAP["peap"])
            username, password = str(r["username"]), str(r.get("password", ""))
            work = lambda: _join_enterprise(ssid, inner, username, password)
        elif verb == "hidden" and ssid:
            password = str(r.get("password", ""))
            work = lambda: _ran("nmcli", "device", "wifi", "connect", ssid, *(("password", password) if password else ()),
                                "hidden", "yes", timeout=45)
        elif verb == "addressing" and r.get("uuid"):
            uuid = str(r["uuid"])
            work = lambda: _set_addressing(uuid, r)
        elif verb == "auto" and r.get("uuid"):
            uuid = str(r["uuid"])
            work = lambda: _ran("nmcli", "connection", "modify", "uuid", uuid, "connection.autoconnect", "yes" if r.get("on") else "no")
        else:
            return
        self._panels.start(_Panel(self, "network", work))

    def bluetooth(self, r: dict) -> None:
        verb, mac = r.get("verb"), str(r.get("mac", ""))
        if verb == "power":
            work = lambda: _ran("bluetoothctl", "power", "on" if r.get("on") else "off")
        elif verb == "visible":
            # Seen by other devices looking to pair, for as long as bluetoothd allows (three minutes, usually).
            work = lambda: _ran("bluetoothctl", "discoverable", "on" if r.get("on") else "off")
        elif mac and _MAC.match(mac) and verb in ("trust", "untrust"):
            work = lambda: _ran("bluetoothctl", verb, mac)
        elif mac and _MAC.match(mac) and verb in ("connect", "disconnect", "forget", "pair"):
            if verb == "pair":
                # Found as it is now, then paired, trusted and connected (_bt_pair); a code to type is said on the panel.
                name = str(r.get("name", ""))[:248]
                tell = lambda said: self.panel.emit(json.dumps({"kind": "bluetooth", "state": bluetooth_state(), "error": said}))
                work = lambda: _bt_pair(mac, name, tell)
            elif verb == "forget":
                work = lambda: _ran("bluetoothctl", "remove", mac)
            else:
                work = lambda: _ran("bluetoothctl", "--timeout", "15", verb, mac, timeout=20)
        else:
            return
        self._panels.start(_Panel(self, "bluetooth", work))
