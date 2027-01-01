# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
Where you are, and what Talaris does with it — **all off until Location is on**
(Settings, Location), and each use a switch of its own.

- **Applications asking** (locationd.py, GeoClue's agent): an application
  wanting your location asks Talaris, and Talaris asks you — Allow once,
  Always, Don't allow — remembered per application, each one taken back in
  Settings. While anything but Talaris is looking, the bar shows it.
- **Talaris's own fix**, at a city's accuracy, every half hour while on: kept
  rounded to about a kilometre, and only on this machine (config.json).
- **Light and dark by the sun**: the theme set dark at sunset and light at
  sunrise, worked out here (sun.py).
- **Night light**: the screen warmed at sunset and back at sunrise, by gammastep
  setting the display's gamma (setup: `apt install gammastep`). One gammastep,
  left running, and its own fade: a few seconds, each way.
- **Weather by the clock**: sky and temperature, from Open-Meteo — asked with
  the rounded fix and nothing else, no account and no key.
- **The time zone, kept**: the zone where you are (Open-Meteo says it with the
  weather) made the system's when it changes — and the calendar, the core and
  Morgan told. Setting the system's zone needs, once, the rule
  setup/location.sh adds; without it, each change would ask for a password.
- **Morgan may know** roughly where you are, when switched on: through
  Talaris's MCP, to Morgan's own client only, and never passed to the Oracle.
"""

from __future__ import annotations

import json
import locale
import math
import os
import shutil
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone

from PySide6.QtCore import QObject, QProcess, QTimer, Signal

import core
import hypr
import spawn
from sun import is_day
from views import log

HERE = os.path.dirname(os.path.abspath(__file__))
SETUP = os.path.join(os.path.dirname(HERE), "setup", "location.sh")
#: What set up writes first: there, and the setup has been done (however it was run).
AGENT_CONF = "/etc/geoclue/conf.d/90-talaris.conf"
DEFAULTS = {"on": False, "apps": {}, "weather": True, "units": "auto", "zone": True,
            "hoursAhead": 12, "sunTheme": False, "nightLight": False, "warmth": 4000, "morgan": False,
            # Where Talaris takes you to be: found ("auto"), or a place you chose ("hand": `place`).
            "by": "auto", "place": None,
            # Places known by their Wi-Fi: on one of these networks, that place — exactly, where a guess cannot be.
            "places": [],
            # Networks on the move (a plane's, a train's): where the internet says they are is no guide to where you are.
            "ignored": []}
#: How often the Wi-Fi in use is looked at, for a known place arrived at or left.
NETWORK_EVERY_MS = 2 * 60 * 1000
#: A fix this rough came from the internet address, not from Wi-Fi: said so, not taken as a distance.
COARSE_M = 15000
#: How far a rough fix may be from the last place Talaris was sure of: this, and as far as a car goes in the time since.
#: Farther is the internet address's guess, not a journey — GeoClue put this laptop in Louisiana from home in New Jersey
#: at every wake, and asked to change the clock to Chicago each time (2026-11-16).
SURE_SLACK_KM = 80
TRAVEL_KMH = 130
FIX_EVERY_MS = 30 * 60 * 1000
WEATHER_EVERY_MS = 20 * 60 * 1000
TICK_MS = 60 * 1000
#: Where the sun is when night light changes (sun.py's sunset and sunrise), so close together that it is a change, for gammastep to fade.
SUN_HIGH, SUN_LOW = -0.83, -0.84
#: gammastep's settings for that, which it takes only from a file.
GAMMA_CONF = os.path.join(os.environ.get("XDG_RUNTIME_DIR", f"/run/user/{os.getuid()}"), "talaris-gammastep.conf")
#: Where the night light warmed the screen before gammastep: a screen shader of Hyprland's, which 0.53 applies only
#: to what it redraws — the pointer warm while it moved, tooltips flashing orange as they drew. Cleared if left on.
OLD_SHADER = os.path.join(os.environ.get("XDG_RUNTIME_DIR", f"/run/user/{os.getuid()}"), "talaris-night.frag")
#: Countries whose weather is told in Fahrenheit.
FAHRENHEIT = {"US", "LR", "MM", "BS", "KY", "PW", "FM", "MH"}
ACCURACY = {1: "your country", 4: "your city", 5: "your neighbourhood", 6: "your street", 8: "exactly where you are"}

#: WMO weather codes (Open-Meteo's): what the sky is doing, and the bar's icon for it.
SKY = {0: ("Clear", "clear"), 1: ("Mostly clear", "clear"), 2: ("Partly cloudy", "partly"), 3: ("Cloudy", "cloud"),
       45: ("Fog", "fog"), 48: ("Fog", "fog"), 51: ("Drizzle", "rain"), 53: ("Drizzle", "rain"), 55: ("Drizzle", "rain"),
       56: ("Freezing drizzle", "rain"), 57: ("Freezing drizzle", "rain"), 61: ("Light rain", "rain"), 63: ("Rain", "rain"),
       65: ("Heavy rain", "rain"), 66: ("Freezing rain", "rain"), 67: ("Freezing rain", "rain"), 71: ("Light snow", "snow"),
       73: ("Snow", "snow"), 75: ("Heavy snow", "snow"), 77: ("Snow grains", "snow"), 80: ("Showers", "rain"),
       81: ("Showers", "rain"), 82: ("Heavy showers", "rain"), 85: ("Snow showers", "snow"), 86: ("Snow showers", "snow"),
       95: ("Thunderstorm", "storm"), 96: ("Thunderstorm, hail", "storm"), 99: ("Thunderstorm, hail", "storm")}


def weather_json(params: dict) -> dict:
    """
    Open-Meteo's forecast for these parameters — or, when it is down (it answers "overloaded", or not at all), the
    National Weather Service's for the same place, in Open-Meteo's shape (nws.py). Raises when neither answers.
    """
    q = urllib.parse.urlencode(params)
    try:
        with urllib.request.urlopen(f"https://api.open-meteo.com/v1/forecast?{q}", timeout=15) as reply:
            got = json.loads(reply.read().decode("utf-8"))
        if not got.get("error"):
            return got
        why = str(got.get("reason") or "an error")
    except Exception as e:  # noqa: BLE001 — down, or offline: the fallback is tried either way
        why = type(e).__name__
    import nws
    try:
        got = nws.forecast(float(params["latitude"]), float(params["longitude"]), params.get("temperature_unit") == "fahrenheit")
    except Exception as e:  # noqa: BLE001
        raise RuntimeError(f"Open-Meteo ({why}) and the National Weather Service ({type(e).__name__}) both failed") from e
    log(f"location: Open-Meteo failed ({why}); the weather from the National Weather Service")
    return got


def _die_with_parent() -> None:
    """In the child, before gammastep runs: ended with Talaris, so a crash never leaves the screen warmed."""
    import ctypes
    import signal
    ctypes.CDLL("libc.so.6", use_errno=True).prctl(1, signal.SIGTERM)  # PR_SET_PDEATHSIG


_named: dict[tuple, str] = {}


def place_name(lat: float, lon: float) -> str:
    """
    A fix's town, for the weather popup to say where it is for: OpenStreetMap's
    Nominatim, asked at a town's detail with the rounded fix, and remembered —
    asked once a place. "" when it cannot say.
    """
    key = (round(lat, 2), round(lon, 2))
    if key in _named:
        return _named[key]
    q = urllib.parse.urlencode({"lat": key[0], "lon": key[1], "format": "jsonv2", "zoom": 10, "accept-language": "en"})
    try:
        request = urllib.request.Request(f"https://nominatim.openstreetmap.org/reverse?{q}", headers={"User-Agent": "Talaris (desktop weather)"})
        with urllib.request.urlopen(request, timeout=10) as reply:
            a = json.loads(reply.read().decode("utf-8")).get("address", {})
    except Exception:  # noqa: BLE001 — offline, or the service down: no name
        return ""
    town = a.get("city") or a.get("town") or a.get("village") or a.get("hamlet") or a.get("suburb") or a.get("county", "")
    state = a.get("state", "") if a.get("country_code") == "us" else a.get("country", "")
    _named[key] = ", ".join(x for x in (town, state) if x)
    return _named[key]


def _fingerprint() -> bool:
    """A finger enrolled for you (fprintd): polkit's password windows then wait for it before a password."""
    try:
        listed = subprocess.run(["fprintd-list", os.environ.get("USER", "")], capture_output=True, text=True, timeout=5).stdout
    except (OSError, subprocess.SubprocessError):
        return False
    return " - #" in listed


#: US states by their postal abbreviations, for "Clinton, NJ".
STATES = dict(zip("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(),
                  ["Alabama", "Alaska", "Arizona", "Arkansas", "California", "Colorado", "Connecticut", "Delaware", "District of Columbia", "Florida",
                   "Georgia", "Hawaii", "Idaho", "Illinois", "Indiana", "Iowa", "Kansas", "Kentucky", "Louisiana", "Maine", "Maryland", "Massachusetts",
                   "Michigan", "Minnesota", "Mississippi", "Missouri", "Montana", "Nebraska", "Nevada", "New Hampshire", "New Jersey", "New Mexico",
                   "New York", "North Carolina", "North Dakota", "Ohio", "Oklahoma", "Oregon", "Pennsylvania", "Rhode Island", "South Carolina",
                   "South Dakota", "Tennessee", "Texas", "Utah", "Vermont", "Virginia", "Washington", "West Virginia", "Wisconsin", "Wyoming"]))


def find_places(query: str) -> list[dict]:
    """
    Places by name, for where you are: Open-Meteo's geocoding, told only what
    was typed. It finds by the name alone and ranks by size, so a small town
    sits behind bigger ones of its name: asked for a hundred, and what comes
    after a comma ("Clinton, NJ", "Clinton, Hunterdon", "Paris, France")
    keeps those it names. Each said with its county, so two of a name in one
    state are told apart.
    """
    name, _, rest = query.strip()[:120].partition(",")
    wants = [w.strip().lower() for w in rest.split(",") if w.strip()]
    wants = [STATES.get(w.upper(), w).lower() for w in wants]
    q = urllib.parse.urlencode({"name": name.strip(), "count": 100, "language": "en", "format": "json"})
    try:
        with urllib.request.urlopen(f"https://geocoding-api.open-meteo.com/v1/search?{q}", timeout=12) as reply:
            got = json.loads(reply.read().decode("utf-8")).get("results") or []
    except Exception:  # noqa: BLE001 — offline, or the service down: nothing found
        return []

    def says(p: dict) -> list[str]:
        county = p.get("admin2", "")
        county = county if not county or county.endswith(("County", "Parish", "Borough")) or p.get("country_code") != "US" else f"{county} County"
        return [x for x in (p.get("name"), county, p.get("admin1"), p.get("country")) if x]

    def named(p: dict) -> bool:
        held = " ".join(says(p) + [p.get("country_code", ""), p.get("admin2", "")]).lower()
        return all(w in held for w in wants)
    found = [p for p in got if "latitude" in p and named(p)][:8]
    return [{"name": ", ".join(says(p)), "lat": round(float(p["latitude"]), 2), "lon": round(float(p["longitude"]), 2)} for p in found]


def _km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """The distance between two places on the ground, in kilometres."""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    return 6371 * 2 * math.asin(math.sqrt(a))


def _system_zone() -> str:
    try:
        return os.path.realpath("/etc/localtime").split("zoneinfo/", 1)[1]
    except (OSError, IndexError):
        return ""


class Location(QObject):
    #: Something the bar or Settings shows changed: the weather, in use, the agent, a fix.
    changed = Signal()
    _fetched = Signal(str)
    #: The forecast for the weather popup, as its page takes it ({"kind": "weather", "state", "error"}).
    forecast_ready = Signal(str)
    #: The whole forecast, for the calendar's days and hours ({"state", "error"}).
    calendar_weather = Signal(str)
    #: The forecast for the desktop display (deskclock.py): {state, error}, as the calendar's.
    display_weather = Signal(str)
    #: The forecast for the bar's library (barinfo.py): {state, error}, as the calendar's.
    bar_weather = Signal(str)
    #: The same, for Morgan Appliance Mode (appliance.py).
    appliance_weather = Signal(str)
    _forecast_fetched = Signal(str, str)
    _set_up = Signal(int, str)
    _finger = Signal()
    _network_seen = Signal(str)
    _zone_set = Signal(str, str)

    def __init__(self, desktop) -> None:
        super().__init__(desktop)
        self.desktop = desktop
        #: GeoClue's agent: "on", "refused" (setup/location.sh not run), "absent" (no GeoClue), or "" not yet known.
        self.agent = ""
        self.in_use = False
        self.locating = False
        self.weather: dict | None = None
        #: gammastep warming the screen by the sun: the gamma is the display's, so every pixel is warmed, pointer
        #: and all, whatever is redrawn — and it lasts only while gammastep runs, so it is never left behind.
        self._gamma: subprocess.Popen | None = None
        #: What it was started with, (warmth, latitude, longitude): started again only when that changes.
        self._gamma_for: tuple | None = None
        #: One told to go, fading the screen back as it does.
        self._gamma_going: subprocess.Popen | None = None
        self._clear_old_shader()
        #: The sun up or down at the last look, for the theme: set as it changes, not every minute — a mode you
        #: choose yourself stands until the next sunrise or sunset.
        self._sun_was: bool | None = None
        self.process: QProcess | None = None
        self._buffer = b""
        self._restarts = 0
        self._fetched.connect(self._got_weather)
        self._zone_set.connect(self._zone_done)
        self._set_up.connect(self._setup_done)
        self._finger.connect(lambda: self.desktop.notifications.own(
            "Touch the fingerprint reader", "The password window is waiting for your finger first.", [], lambda _k: None))
        self._forecast_fetched.connect(self._fetched_forecast)
        #: The Wi-Fi in use and the routers in reach, as last looked at (look_at_network).
        self.network: dict = {"ssid": "", "bssids": [], "online": False}
        #: Whether the Wi-Fi has been looked at since starting. Until it has, where you are is not acted on: a fix, or
        #: the last one kept, came before the known place it is on — and on the mini GeoClue put it in Louisiana, so
        #: the time zone went to Chicago and back at every start (2026-11-15).
        self.network_checked = False
        self._network_seen.connect(self._got_network)
        self._outlook: dict | None = None
        self._start()
        self._fixes = QTimer(self)
        self._fixes.timeout.connect(self.locate)
        self._fixes.start(FIX_EVERY_MS)
        self._weathers = QTimer(self)
        self._weathers.timeout.connect(self.fetch)
        self._weathers.start(WEATHER_EVERY_MS)
        self._tick = QTimer(self)
        self._tick.timeout.connect(self.daylight)
        self._tick.start(TICK_MS)
        self._networks = QTimer(self)
        self._networks.timeout.connect(lambda: self.on() and self.look_at_network())
        self._networks.start(NETWORK_EVERY_MS)
        QTimer.singleShot(4000, self.configured)

    # ------------------------------------------------------------ settings

    def settings(self) -> dict:
        return {**DEFAULTS, **self.desktop.config.get("location", {})}

    def on(self) -> bool:
        return bool(self.settings()["on"])

    def last(self) -> dict | None:
        """
        Where you are, as Talaris takes it: the place you chose, set by hand;
        else the place you named for the Wi-Fi in use; else the last fix.
        """
        s = self.settings()
        place = s.get("place")
        if s.get("by") == "hand" and isinstance(place, dict) and "lat" in place:
            return {"lat": place["lat"], "lon": place["lon"], "accuracy": 1000, "at": place.get("at", 0), "name": place.get("name", ""), "hand": True}
        known = self.known_place()
        if known:
            return {"lat": known["lat"], "lon": known["lon"], "accuracy": 1000, "at": int(time.time()), "name": known.get("name", ""), "known": True}
        fix = self.desktop.config.get("location", {}).get("last")
        if not isinstance(fix, dict) or "lat" not in fix:
            return None
        # A rough fix kept from before this was looked for (Louisiana, from New Jersey): where you surely were instead.
        sure = s.get("sure")
        if float(fix.get("accuracy") or 0) >= COARSE_M and isinstance(sure, dict) and "lat" in sure and self._too_far(float(fix["lat"]), float(fix["lon"])):
            return {"lat": sure["lat"], "lon": sure["lon"], "accuracy": 1000, "at": sure.get("at", 0), "name": "", "sure": True}
        return fix

    def _keep(self, **values) -> None:
        self.desktop.change_config({"location": values}, remembered=True)

    def configured(self) -> None:
        """The settings, as they now are: the helper told, a fix asked for, the sun and the weather as they say."""
        s = self.settings()
        self._send({"do": "on", "on": s["on"]})
        if s["on"]:
            self.look_at_network()
        # Possibly somewhere else now (set by hand, or back to found): the forecast asked anew.
        self._outlook = None
        if s["on"]:
            if not self.last():
                self.locate()
            else:
                self.fetch()
        else:
            self.weather = None
        self._tell_morgan()
        self.daylight()
        self.changed.emit()

    # ------------------------------------------------------------ the helper

    def _start(self) -> None:
        p = QProcess(self)
        p.setProgram(sys.executable)
        p.setArguments(["-W", "ignore::DeprecationWarning", os.path.join(HERE, "locationd.py")])
        p.readyReadStandardOutput.connect(self._read)
        p.readyReadStandardError.connect(lambda: log("location: " + bytes(p.readAllStandardError()).decode("utf-8", "replace").strip()[:300]))
        p.finished.connect(self._ended)
        p.start()
        self.process = p
        # Started again: told what it was told.
        QTimer.singleShot(500, lambda: self._send({"do": "on", "on": self.on()}))

    def _ended(self, code: int, _status) -> None:
        log(f"location: the helper ended ({code})")
        if self._restarts < 3:
            self._restarts += 1
            QTimer.singleShot(3000, self._start)

    def _send(self, msg: dict) -> None:
        if self.process and self.process.state() == QProcess.ProcessState.Running:
            self.process.write((json.dumps(msg) + "\n").encode())

    def _read(self) -> None:
        self._buffer += bytes(self.process.readAllStandardOutput())
        *lines, self._buffer = self._buffer.split(b"\n")
        for line in lines:
            try:
                msg = json.loads(line)
            except ValueError:
                continue
            if "agent" in msg:
                if msg["agent"] != self.agent:
                    log(f"location: agent {msg['agent']}" + (f" ({msg.get('why', '')})" if msg["agent"] != "on" else ""))
                became = msg["agent"] == "on" and self.agent != "on"
                self.agent = msg["agent"]
                self.changed.emit()
                if became:
                    # The agent now: a fix by the way it is meant to come (GeoClue asking Talaris), at once.
                    self.locate()
            elif "ask" in msg:
                self._asked(int(msg["ask"]), str(msg.get("app", "")), int(msg.get("accuracy", 4)))
            elif "inUse" in msg:
                self.in_use = bool(msg["inUse"])
                self.changed.emit()
            elif "fix" in msg:
                self.locating = False
                if msg["fix"]:
                    self._fixed(msg["fix"])
                else:
                    log(f"location: no fix ({msg.get('why', '')})")
                self.changed.emit()

    def stop(self) -> None:
        self._restarts = 3
        self._night(None, at_once=True)

    # ------------------------------------------------------------ applications asking

    def app_name(self, desktop_id: str) -> str:
        app = self.desktop.apps.lookup(desktop_id) or self.desktop.apps.lookup(desktop_id.removesuffix(".desktop")) or {}
        return app.get("name") or desktop_id or "An application"

    def _asked(self, ident: int, app: str, accuracy: int) -> None:
        decided = self.settings()["apps"].get(app)
        if decided in ("allow", "deny"):
            self._send({"do": "answer", "id": ident, "allow": decided == "allow", "accuracy": accuracy})
            return
        name = self.app_name(app)

        def answered(key: str) -> None:
            if key in ("always", "no"):
                apps = dict(self.settings()["apps"])
                apps[app] = "allow" if key == "always" else "deny"
                self._keep(apps=apps)
            self._send({"do": "answer", "id": ident, "allow": key in ("once", "always"), "accuracy": accuracy})
        self.desktop.notifications.own(f"{name} wants your location", f"To know {ACCURACY.get(accuracy, 'where you are')}.",
                                       [("once", "Allow once"), ("always", "Always"), ("no", "Don't allow")], answered)

    def set_up(self) -> None:
        """
        setup/location.sh, run as root through pkexec — a password window, no
        terminal (Settings, Location's Set up): Talaris listed as GeoClue's
        agent, and the time zone settable without a password. Then the helper
        becomes the agent at once.
        """
        def run() -> None:
            # A finger enrolled: polkit waits for it first (pam_fprintd), and the password window does not say
            # so — it shows only a password box, and a password typed then goes nowhere. So Talaris says it.
            if _fingerprint():
                self._finger.emit()
            try:
                done = subprocess.run(["pkexec", SETUP], capture_output=True, text=True, timeout=300)
                self._set_up.emit(done.returncode, done.stderr.strip()[-200:])
            except (OSError, subprocess.SubprocessError) as e:
                self._set_up.emit(-1, str(e)[:200])
        threading.Thread(target=run, daemon=True).start()

    def _setup_done(self, code: int, said: str) -> None:
        if code == 0:
            log("location: set up (setup/location.sh)")
            self._send({"do": "agent"})
            self.desktop.notifications.own("Location is set up", "Apps can ask for your location, and the time zone follows you.", [], lambda _k: None)
        elif code in (126, 127):
            # pkexec: the window dismissed (126), or not authorized (127) — which is also what it says when the
            # password window itself fails to hand the password on (hyprpolkitagent with polkit 127: "conversation
            # failed"). Either way, offered the way that does not need it: sudo, in a terminal.
            log(f"location: set up not done (pkexec {code}: {said or 'dismissed, or the password window failed'})")
            self.desktop.notifications.own("Location isn't set up", "The password window didn't finish (with a fingerprint enrolled, it waits for your finger). Set it up in a terminal instead?",
                                           [("terminal", "Use a terminal")], lambda key: self.set_up_in_terminal() if key == "terminal" else None)
        else:
            log(f"location: set up failed ({code}: {said})")
            self.desktop.notifications.own("Location not set up", said or f"It stopped ({code}).", [], lambda _k: None)
        self.changed.emit()

    def set_up_in_terminal(self) -> None:
        """setup/location.sh with sudo, in your terminal (a window of yours); watched for, so it takes at once."""
        from machine import terminal as find_terminal  # here: machine is heavy, and this is seldom
        terminal = find_terminal()
        if not terminal:
            self.desktop.notifications.own("No terminal found", f"Run {SETUP} with sudo.", [], lambda _k: None)
            return
        spawn.start(terminal, "-e", "bash", "-c", f'sudo "{SETUP}"; echo; read -rp "Press Enter to close. "')
        self._watch_setup = getattr(self, "_watch_setup", None) or QTimer(self)
        self._watch_setup.setInterval(3000)
        tries = {"n": 0}

        def look() -> None:
            tries["n"] += 1
            if os.path.exists(AGENT_CONF):
                self._watch_setup.stop()
                self._setup_done(0, "")
            elif tries["n"] > 200:  # ten minutes: given up looking
                self._watch_setup.stop()
        try:
            self._watch_setup.timeout.disconnect()
        except (RuntimeError, TypeError):
            pass
        self._watch_setup.timeout.connect(look)
        self._watch_setup.start()

    def forget(self, app: str) -> None:
        apps = {k: v for k, v in self.settings()["apps"].items() if k != app}
        self._keep(apps=apps)
        self.changed.emit()

    def decide(self, app: str, how: str) -> None:
        if how not in ("allow", "deny"):
            return
        apps = dict(self.settings()["apps"])
        apps[app] = how
        self._keep(apps=apps)
        self.changed.emit()

    def others_looking(self) -> bool:
        """Something other than Talaris looking for your location now: the bar shows it."""
        return self.on() and self.in_use and not self.locating

    # ------------------------------------------------------------ Talaris's own fix

    # ------------------------------------------------------------ places known by their Wi-Fi

    def known_place(self) -> dict | None:
        """The place named for the Wi-Fi in use: its name, and one of its routers in reach — so another network called the same is not it."""
        net = self.network
        if not net.get("ssid"):
            return None
        for p in self.settings().get("places") or []:
            # Its name and a router of its in reach — or its name alone when the scan saw no routers at all: one came
            # back empty now and then, and the laptop left home for GeoClue's guess, in Louisiana (2026-11-15).
            if p.get("ssid") == net["ssid"] and (set(p.get("bssids") or []) & set(net.get("bssids") or []) or not net.get("bssids")):
                return p
        return None

    def look_at_network(self) -> None:
        """The Wi-Fi in use, and the routers in reach (nmcli), read off the screen's thread; a known place come or gone, said."""
        def run() -> None:
            try:
                out = subprocess.run(["nmcli", "-t", "-f", "IN-USE,SSID,BSSID", "dev", "wifi", "list"], capture_output=True, text=True, timeout=15).stdout
            except (OSError, subprocess.SubprocessError):
                out = ""
            ssid, bssids = "", []
            for line in out.splitlines():
                # BSSIDs come with their colons escaped (\:): split on the others.
                parts = line.replace("\\:", "\x00").split(":")
                if len(parts) < 3:
                    continue
                bssid = parts[-1].replace("\x00", ":").lower()
                bssids.append(bssid)
                if parts[0] == "*":
                    ssid = ":".join(parts[1:-1]).replace("\x00", ":")
            try:
                online = subprocess.run(["nmcli", "-t", "-f", "CONNECTIVITY", "general"], capture_output=True, text=True, timeout=10).stdout.strip()
            except (OSError, subprocess.SubprocessError):
                online = ""
            # Online by any way (Wi-Fi, a cable, a phone): "full" or "limited" (a portal); "none" is not, nor unknown.
            self._network_seen.emit(json.dumps({"ssid": ssid, "bssids": bssids, "online": online in ("full", "limited", "portal")}))
        threading.Thread(target=run, daemon=True).start()

    def ignoring(self) -> bool:
        """Whether the Wi-Fi in use is one you said tells nothing of where you are: on it, no fix is taken."""
        ssid = self.network.get("ssid")
        return bool(ssid) and ssid in (self.settings().get("ignored") or [])

    def ignore_network(self, ssid: str, on: bool) -> None:
        """
        A network marked (Settings, Location) or no longer. Marked once it has
        already moved you, you go back to where you were before you joined it.
        """
        ignored = [x for x in (self.settings().get("ignored") or []) if x != ssid]
        if on and ssid:
            ignored.append(ssid)
            last, before = self.desktop.config.get("location", {}).get("last"), self.desktop.config.get("location", {}).get("before")
            if isinstance(last, dict) and last.get("net") == ssid and isinstance(before, dict) and "lat" in before:
                self._keep(last=before)
        self.desktop.settings.apply({"location": {"ignored": ignored}})

    def _got_network(self, text: str) -> None:
        was = (self.known_place() or {}).get("name")
        ignored = self.ignoring()
        before = self.network
        self.network = json.loads(text)
        # Not connected (asleep, waking, Wi-Fi off): nowhere new, so still where you were. Dropping the known place here
        # fell back to a fix kept from an earlier unconnected moment — Louisiana — and the clock went to Chicago (2026-11-16).
        if not self.network.get("online") and before.get("ssid"):
            self.network = before
            if not self.network_checked:
                self.network_checked = True
                self.fetch()
            return
        now = (self.known_place() or {}).get("name")
        # Left a known place only when two looks running say so: one scan missing its routers, on the same network,
        # is a scan, not a journey.
        if was and not now and self.network.get("ssid") == before.get("ssid"):
            self._missed = getattr(self, "_missed", 0) + 1
            if self._missed < 2:
                self.network = before
                return
        self._missed = 0
        if now:
            known = self.known_place() or {}
            if "lat" in known:
                self._keep_sure(float(known["lat"]), float(known["lon"]))
        first = not self.network_checked
        self.network_checked = True
        # The first look since starting: where you are, acted on now — known place or not.
        if first and now == was:
            self.fetch()
        # Online and at no known place: a fix asked now (one that came before this look was not kept, being unconnected).
        if first and self.network.get("online") and not now:
            self.locate()
        # Off a network that told nothing: where you are, asked at once.
        if ignored and not self.ignoring():
            self.locate()
        if now != was:
            log(f"location: {'at a known place' if now else 'no known place'} by its Wi-Fi")
            self._outlook = None
            self.fetch()
            self.daylight()
            self._tell_morgan()
            self.changed.emit()

    def pin_network(self, place: dict) -> None:
        """The Wi-Fi in use named as this place (Settings, Location): kept with its routers in reach now."""
        net = self.network
        if not net.get("ssid") or not isinstance(place, dict) or "lat" not in place:
            return
        places = [p for p in (self.settings().get("places") or []) if p.get("ssid") != net["ssid"] or not set(p.get("bssids") or []) & set(net["bssids"])]
        places.append({"ssid": net["ssid"], "bssids": sorted(set(net["bssids"]))[:40], "name": str(place.get("name", ""))[:120],
                       "lat": round(float(place["lat"]), 2), "lon": round(float(place["lon"]), 2)})
        self.desktop.settings.apply({"location": {"places": places}})

    def unpin_network(self, index: int) -> None:
        places = list(self.settings().get("places") or [])
        if 0 <= index < len(places):
            places.pop(index)
            self.desktop.settings.apply({"location": {"places": places}})

    def _keep_sure(self, lat: float, lon: float) -> None:
        """Where Talaris was last sure you were — a known place, one set by hand, a close fix — and when: what a rough fix is held against."""
        was = self.settings().get("sure") or {}
        lat, lon = round(lat, 2), round(lon, 2)
        # Written when it moves, or a quarter of an hour on: not at every look at the Wi-Fi.
        if was.get("lat") == lat and was.get("lon") == lon and time.time() - float(was.get("at") or 0) < 15 * 60:
            return
        self._keep(sure={"lat": lat, "lon": lon, "at": int(time.time())})

    def _too_far(self, lat: float, lon: float) -> bool:
        """Whether a place is farther from where you last surely were than you could have gone since."""
        s = self.settings()
        place = s.get("place")
        if s.get("by") == "hand" and isinstance(place, dict) and "lat" in place:
            sure = {"lat": place["lat"], "lon": place["lon"], "at": int(time.time())}
        else:
            sure = s.get("sure")
        if not isinstance(sure, dict) or "lat" not in sure:
            return False
        hours = max(0.0, (time.time() - float(sure.get("at") or 0)) / 3600)
        return _km(lat, lon, float(sure["lat"]), float(sure["lon"])) > SURE_SLACK_KM + TRAVEL_KMH * hours

    def locate(self) -> None:
        # Set by hand: nothing to find.
        if not self.on() or self.locating or self.settings().get("by") == "hand":
            return
        self.locating = True
        # Told it is on first: asked for a fix the moment the helper starts, it may not have heard yet.
        self._send({"do": "on", "on": True})
        self._send({"do": "locate"})
        # Never answered (the helper gone): not locating for ever.
        QTimer.singleShot(60_000, lambda: setattr(self, "locating", False))

    def _fixed(self, fix: dict) -> None:
        if self.ignoring():
            return
        # Not connected: GeoClue has nothing to go on but what it had, and such a fix is not where you are. Not kept.
        if not self.network.get("online"):
            log("location: a fix while not connected, not kept")
            return
        rough = float(fix.get("accuracy") or 0) >= COARSE_M
        if rough and self._too_far(float(fix["lat"]), float(fix["lon"])):
            log("location: a rough fix far from where you last surely were, not kept")
            return
        if not rough:
            self._keep_sure(float(fix["lat"]), float(fix["lon"]))
        # Kept to about a kilometre: all the sun and the weather need, and no more.
        net = self.network.get("ssid", "")
        kept = {"lat": round(float(fix["lat"]), 2), "lon": round(float(fix["lon"]), 2),
                "accuracy": round(float(fix.get("accuracy", 0))), "at": int(time.time()), "net": net}
        moved = (self.last() or {}).get("lat") != kept["lat"] or (self.last() or {}).get("lon") != kept["lon"]
        # Where you were on the network before this one: to go back to, if this one turns out to tell nothing.
        had = self.desktop.config.get("location", {}).get("last")
        if isinstance(had, dict) and had.get("net") != net:
            self._keep(before=had)
        self._keep(last=kept)
        if moved:
            log(f"location: a fix, to about {kept['accuracy'] // 1000 or 1} km")
            self._outlook = None  # somewhere else: its forecast is not this one
        self.fetch()
        self.daylight()
        self._tell_morgan()

    # ------------------------------------------------------------ weather, and the zone with it

    def units(self) -> str:
        u = self.settings()["units"]
        if u in ("c", "f"):
            return u
        country = (locale.getlocale()[0] or os.environ.get("LANG", "")).split(".")[0].split("_")[-1].upper()
        return "f" if country in FAHRENHEIT else "c"

    def fetch(self) -> None:
        """The weather where you are, and its time zone: asked of Open-Meteo off the screen's thread."""
        if not self.network_checked:
            return  # asked again once the Wi-Fi has been looked at (`_got_network`)
        s = self.settings()
        fix = self.last()
        if not s["on"] or not fix or not (s["weather"] or s["zone"]):
            return
        q = {"latitude": fix["lat"], "longitude": fix["lon"], "timezone": "auto",
             "current": "temperature_2m,weather_code,is_day",
             "temperature_unit": "fahrenheit" if self.units() == "f" else "celsius"}

        def run() -> None:
            try:
                self._fetched.emit(json.dumps(weather_json(q)))
            except Exception as e:  # noqa: BLE001 — offline, or both services down: the last weather stands, then none
                log(f"location: no weather ({e})")
        threading.Thread(target=run, daemon=True).start()

    def forecast(self, to: str = "popup") -> None:
        """
        The forecast — every hour of the next 10 days, and the days — for the
        weather popup (`to` "popup": the hours ahead Settings says), the calendar
        ("calendar": all of it) or the desktop display ("display"). Asked of Open-Meteo off the screen's thread,
        with the rounded fix and nothing else; kept a quarter of an hour, so
        the popup and the calendar share one asking.
        """
        fix = self.last()
        if not self.on() or not fix:
            self._forecast_out(to, None, "Location is off" if not self.on() else "Not found yet")
            return
        unit = self.units()
        kept = self._outlook
        if kept and kept["unit"] == ("°F" if unit == "f" else "°C") and time.time() - kept["fetched"] < 15 * 60:
            self._forecast_out(to, kept, "")
            return
        q = {"latitude": fix["lat"], "longitude": fix["lon"], "timezone": "auto",
             "current": "temperature_2m,weather_code,is_day,apparent_temperature,wind_speed_10m,relative_humidity_2m",
             "hourly": "temperature_2m,weather_code,is_day,precipitation_probability",
             "daily": "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset",
             "wind_speed_unit": "mph" if unit == "f" else "kmh",
             "forecast_days": 10, "temperature_unit": "fahrenheit" if unit == "f" else "celsius"}

        def run() -> None:
            try:
                got = weather_json(q)
                sky = lambda code: SKY.get(int(code if code is not None else -1), ("", "cloud"))  # noqa: E731
                h, d, c = got["hourly"], got["daily"], got["current"]
                state = {
                    "unit": "°F" if unit == "f" else "°C", "fetched": time.time(),
                    # Where it is now, in the place's own zone (Open-Meteo's): the hour the popup starts from.
                    "hour": str(c.get("time", ""))[:13],
                    "now": {"temp": round(c["temperature_2m"]), "feels": round(c.get("apparent_temperature", c["temperature_2m"])),
                            "sky": sky(c["weather_code"])[0], "icon": sky(c["weather_code"])[1], "day": bool(c.get("is_day", 1))},
                    "hours": [{"at": t, "temp": round(tt), "icon": sky(code)[1], "sky": sky(code)[0], "day": bool(dd), "rain": rain or 0}
                              for t, tt, code, dd, rain in zip(h["time"], h["temperature_2m"], h["weather_code"], h["is_day"],
                                                               h.get("precipitation_probability") or [0] * len(h["time"]))
                              if tt is not None],
                    "days": [{"at": t, "hi": round(hi), "lo": round(lo), "icon": sky(code)[1], "sky": sky(code)[0], "rain": rain or 0}
                             for t, code, hi, lo, rain in zip(d["time"], d["weather_code"], d["temperature_2m_max"], d["temperature_2m_min"],
                                                              d.get("precipitation_probability_max") or [0] * len(d["time"]))
                             if hi is not None and lo is not None],
                }
                # The wind, the damp, and the sun's hours: Open-Meteo's only (the National Weather Service's has none of them).
                if c.get("wind_speed_10m") is not None:
                    state["now"]["wind"] = f"{round(c['wind_speed_10m'])} {'mph' if unit == 'f' else 'km/h'}"
                if c.get("relative_humidity_2m") is not None:
                    state["now"]["humidity"] = round(c["relative_humidity_2m"])
                if d.get("sunrise") and d.get("sunset"):
                    state["sun"] = [str(d["sunrise"][0])[11:16], str(d["sunset"][0])[11:16]]
                # Where it is for: the place chosen (by hand, or by its Wi-Fi), else the fix's town, roughly.
                state["place"] = fix.get("name") or place_name(fix["lat"], fix["lon"])
                state["rough"] = not (fix.get("hand") or fix.get("known")) and fix.get("accuracy", 0) >= COARSE_M
                self._forecast_fetched.emit(to, json.dumps(state))
            except Exception as e:  # noqa: BLE001 — offline, or the service down
                self._forecast_fetched.emit(to, "")
                log(f"location: no forecast ({e})")
        threading.Thread(target=run, daemon=True).start()

    def _fetched_forecast(self, to: str, text: str) -> None:
        if not text:
            self._forecast_out(to, None, "No forecast just now")
            return
        self._outlook = json.loads(text)
        self._forecast_out(to, self._outlook, "")

    def _forecast_out(self, to: str, state: dict | None, error: str) -> None:
        if to == "calendar":
            self.calendar_weather.emit(json.dumps({"state": state, "error": error}))
            return
        if to == "bar":
            self.bar_weather.emit(json.dumps({"state": state, "error": error}))
            return
        if to == "appliance":
            self.appliance_weather.emit(json.dumps({"state": state, "error": error}))
            return
        if to == "display":
            self.display_weather.emit(json.dumps({"state": state, "error": error}))
            return
        if state:
            # The popup: from this hour, as many ahead as Settings says.
            hours = [h for h in state["hours"] if h["at"][:13] >= state.get("hour", "")][:int(self.settings()["hoursAhead"]) + 1]
            state = {**state, "hours": hours}
        self.forecast_ready.emit(json.dumps({"kind": "weather", "state": state, "error": error}))

    def _got_weather(self, text: str) -> None:
        try:
            got = json.loads(text)
            now = got["current"]
        except (ValueError, KeyError):
            return
        code = int(now.get("weather_code", -1))
        sky, icon = SKY.get(code, ("", "cloud"))
        self.weather = {"temp": round(float(now.get("temperature_2m", 0))), "unit": "°F" if self.units() == "f" else "°C",
                        "sky": sky, "icon": icon, "day": bool(now.get("is_day", 1)), "at": int(time.time())}
        self.changed.emit()
        if self.settings()["zone"] and got.get("timezone"):
            zone = str(got["timezone"])
            fix = self.last() or {}
            # A place you set or named is sure; so is a close fix. A coarse one is a guess from the network's address —
            # GeoClue put this laptop in Louisiana, on HOME5 and on the phone's hotspot alike, and the clock went to
            # Chicago (2026-11-16). On a guess the zone is asked, never changed.
            sure = fix.get("hand") or fix.get("known") or 0 < float(fix.get("accuracy") or 0) < COARSE_M
            if sure:
                self._zone(zone)
            else:
                self._ask_zone(zone, fix)

    def _ask_zone(self, zone: str, fix: dict) -> None:
        """A coarse fix in another zone: asked once (a "no" kept for that guess), never changed unasked."""
        if not zone or zone in ("GMT", "UTC") or zone == _system_zone() or getattr(self, "_asking_zone", "") == zone:
            return
        # A "keep" is for that zone, whatever rough guess put you in it: GeoClue's wanders, and asked again it was.
        guess = {"zone": zone, "lat": fix.get("lat"), "lon": fix.get("lon")}
        declined = self.settings().get("declined_zone")
        if isinstance(declined, dict) and declined.get("zone") == zone:
            return
        self._asking_zone = zone

        def answered(key: str) -> None:
            self._asking_zone = ""
            if key == "change":
                self._zone(zone)
            elif key == "keep":
                self._keep(declined_zone=guess)
        where = (fix.get("name") or "").strip()
        self.desktop.notifications.own(
            f"Change the time zone to {zone.replace('_', ' ')}?",
            f"Your location is only a rough guess{f' ({where})' if where else ''}, about {round(float(fix.get('accuracy') or 0) / 1000)} km.",
            [("change", "Change it"), ("keep", f"Keep {_system_zone().replace('_', ' ')}")], answered)

    def _zone(self, zone: str) -> None:
        """The zone where you are made the system's, if it is not already: off the screen's thread (timedated)."""
        if not zone or zone in ("GMT", "UTC") or zone == _system_zone():
            return
        was = _system_zone()

        def run() -> None:
            done = subprocess.run(["timedatectl", "set-timezone", zone], capture_output=True, text=True, timeout=30)
            self._zone_set.emit(zone if done.returncode == 0 else "", was if done.returncode == 0 else done.stderr.strip()[:200])
        threading.Thread(target=run, daemon=True).start()

    def _zone_done(self, zone: str, said: str) -> None:
        if not zone:
            log(f"location: time zone not changed ({said})")
            return
        log(f"location: time zone {said} → {zone}")
        # This process's own clock, and everything told: the core's dates, the calendar, Morgan.
        os.environ.pop("TZ", None)
        time.tzset()
        core.call("PUT", "/time/zone", json.dumps({"zone": zone}))
        calendar = getattr(self.desktop, "calendar_service", None)
        if calendar is not None and hasattr(calendar, "zone_changed"):
            calendar.zone_changed()
        if getattr(self.desktop, "morgan_here", False):
            import morgan
            threading.Thread(target=lambda: morgan.command("config.set " + json.dumps({"values": {"timeZone": zone}})), daemon=True).start()
        self.desktop.notifications.own("Time zone changed", f"{zone.replace('_', ' ')}, where you are now.", [], lambda _k: None)
        self.changed.emit()

    # ------------------------------------------------------------ the sun: light and dark, and the night light

    def daylight(self) -> None:
        s = self.settings()
        fix = self.last()
        if not s["on"] or not fix:
            self._night(None)
            return
        now = datetime.now(timezone.utc)
        up = is_day(now, fix["lat"], fix["lon"])
        if s["sunTheme"] and up != self._sun_was:
            mode = "light" if up else "dark"
            if self.desktop.config["theme"].get("mode") != mode:
                log(f"location: the sun {'up' if up else 'down'}: {mode}")
                self.desktop.settings.apply({"theme": {"mode": mode}})
        self._sun_was = up if s["sunTheme"] else None
        self._night((int(s["warmth"]), round(fix["lat"]), round(fix["lon"])) if s["nightLight"] else None)

    def _night(self, wanted: tuple | None, at_once: bool = False) -> None:
        """
        The screen warmed at sunset and back at sunrise, at (warmth, latitude,
        longitude), or (None) left alone. Started once and left to run, fading
        by itself as the sun crosses. Turned off, it fades back and then ends.
        `at_once`, or starting another, it ends now: one gamma per screen at a
        time. The place is held to a degree, so moving about town starts nothing.
        """
        if wanted == self._gamma_for:
            return
        self._gamma_for = wanted
        if self._gamma is not None:
            if wanted is None and not at_once:
                self._gamma.terminate()
                self._gamma_going = self._gamma
            else:
                self._end_gamma(self._gamma)
            self._gamma = None
        if at_once and self._gamma_going is not None:
            self._end_gamma(self._gamma_going)
            self._gamma_going = None
        if wanted is None:
            return
        if self._gamma_going is not None:
            self._end_gamma(self._gamma_going)
            self._gamma_going = None
        if not shutil.which("gammastep"):
            log("location: no night light — gammastep is not installed")
            return
        warmth, lat, lon = wanted
        try:
            with open(GAMMA_CONF, "w", encoding="utf-8") as f:
                f.write(f"[general]\nelevation-high={SUN_HIGH}\nelevation-low={SUN_LOW}\nfade=1\n")
            self._gamma = subprocess.Popen(["gammastep", "-c", GAMMA_CONF, "-m", "wayland", "-P", "-l", f"{lat}:{lon}", "-t", f"6500:{warmth}"],
                                           stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                           preexec_fn=_die_with_parent)
        except OSError as e:
            log(f"location: no night light ({e})")

    @staticmethod
    def _end_gamma(gamma: subprocess.Popen) -> None:
        gamma.kill()
        gamma.wait(2)

    @staticmethod
    def _clear_old_shader() -> None:
        """A screen shader left by a Talaris before gammastep, and the software pointer it asked for, put back."""
        if hypr.option("decoration:screen_shader") == OLD_SHADER:
            hypr.keyword("decoration:screen_shader", "[[EMPTY]]")
            hypr.keyword("cursor:no_hardware_cursors", "2")  # Hyprland's own default; hyprland.conf sets none

    # ------------------------------------------------------------ Morgan

    def _tell_morgan(self) -> None:
        """Where you are, roughly, for Morgan (Talaris's MCP): only while it may know; forgotten otherwise."""
        s = self.settings()
        fix = self.last()
        if s["on"] and s["morgan"] and fix:
            body = {"lat": fix["lat"], "lon": fix["lon"], "accuracy": fix.get("accuracy", 0), "zone": _system_zone(),
                    **({"weather": self.weather} if self.weather else {})}
        else:
            body = None

        def tell() -> None:
            # The town by name, so Morgan need not guess one from the numbers (it said Larchmont for Clinton):
            # the place chosen or named for the Wi-Fi, else the fix's town, looked up off the main thread.
            if body is not None:
                try:
                    name = fix.get("name") or place_name(fix["lat"], fix["lon"])
                except Exception:  # noqa: BLE001 — offline: the numbers alone
                    name = ""
                if name:
                    body["name"] = name
            core.call("PUT", "/location", json.dumps(body))
        threading.Thread(target=tell, daemon=True).start()

    # ------------------------------------------------------------ for the bar and Settings

    def describe(self) -> dict:
        s = self.settings()
        fix = self.last()
        return {"on": s["on"], "agent": self.agent, "setUp": os.path.exists(AGENT_CONF), "looking": self.others_looking(),
                "weather": self.weather if s["on"] and s["weather"] else None,
                # Rounded as kept (about a kilometre): for Settings' map, which is drawn on this machine.
                "fix": {"lat": fix["lat"], "lon": fix["lon"], "accuracy": fix.get("accuracy", 0), "at": fix.get("at", 0),
                        "name": fix.get("name", ""), "hand": bool(fix.get("hand")), "known": bool(fix.get("known")),
                        # Not from Wi-Fi: from the internet address, which places the provider, not you.
                        "coarse": not fix.get("hand") and not fix.get("known") and fix.get("accuracy", 0) >= COARSE_M} if fix else None,
                # The Wi-Fi in use (its name only), and the places named for networks: for Settings to name this one, or forget one.
                "network": self.network.get("ssid", ""),
                "places": [{"ssid": p.get("ssid", ""), "name": p.get("name", "")} for p in (s.get("places") or [])],
                "here": (self.known_place() or {}).get("name", ""),
                "ignored": list(s.get("ignored") or []),
                "ignoring": self.ignoring(),
                "zone": _system_zone(), "units": self.units(),
                "apps": [{"id": a, "name": self.app_name(a), "how": h} for a, h in sorted(s["apps"].items())]}
