# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
Settings: one place for the whole shell — not a Talaris panel beside a Morgan
panel. Appearance, where things go, the keys, and Morgan.

**A change applies the moment it is made.** The theme reaches every surface
at once; an edge or a size re-places the surfaces it moves; the launcher's key
is bound again. There is no Apply button, because there is nothing a change
waits for — except Morgan's, which can restart Morgan, and so are saved
together with a button that says so.

**Morgan's settings are Morgan's.** This page reads and writes them through
Morgan's own admin calls (`config.get`, `config.set`, `voice.list`,
`voice.preview` — its `docs/protocol.md`, §4) and keeps no copy.

A panel in the middle of the screen on the `overlay` layer, taking the
keyboard when a field is pressed. Its ways back: Escape, Done, `--file-all`,
and an idle of a few minutes.
"""

from __future__ import annotations

import copy
import json
from pathlib import Path
import subprocess
import base64
import os
import shutil
import re
import threading
import time

import shiboken6
from PySide6.QtCore import QProcess, QTimer, Signal, Slot
from PySide6.QtWebEngineCore import QWebEngineProfile

import hypr
import accounts
import keyboard
import bluebubbles
import power
import settings_io
import rotation
import spawn
import wallpaper
from power import LID_ACTIONS
from config import DEFAULTS, PACE, settle_accent, settle_opacity, single_window
from core import Bridge, call, get_json, projects as core_projects
from files import choose
from machine import wifi_addressing
from layershell import OVERLAY, Placement
from morgan import command
from overlay import Overlay
from views import TYPE_AREAS, TYPE_MAX, TYPE_MIN, ZOOMS, log, zoom

#: What Settings may ask the core for.
SETTINGS_ROUTES = re.compile(r"^/(vault|backups|entities|entity-types|projects|plugins|tasks/statuses|meaning|health)(/|$|\?)"
                             # The Sync page's two readings: the machines, and what was replaced. It never had them, and
                             # showed nothing past "This machine" until 2026-11-26.
                             r"|^/sync(/replaced)?(\?|$)")

#: The panel and the room round it for its shadow (ui/settings.html #win's inset): 860 × 620 of panel.
SIZE = (888, 648)

FONTS = ["Barlow Semi Condensed", "Rajdhani", "Saira Semi Condensed", "Exo 2"]
EDGES = ("top", "bottom", "left", "right")
LAUNCHER_KEYS = ("SUPER, SPACE",)
DATE_STYLES = ("full", "weekday-month-day", "weekday-day-month", "month-day", "day-month", "iso", "off")

#: The Morgan calls this page may make, and nothing else.
#: What the Morgan page may ask of Morgan (heymorgan's `admin`; docs/protocol.md): the device
#: answers the "where its brain is" ones and the voices heard here itself, and hands the rest to
#: its brain, on this computer or another.
MORGAN_OPS = {
    "config.get", "config.set", "client.get", "client.set", "client.listen", "client.watch", "client.watch.install", "client.watch.teach", "faces.list", "faces.mine", "faces.forget", "log.recent",
    "devices.list", "devices.add", "devices.remove",
    "voice.list", "voice.preview", "voices.status", "voices.enroll", "voices.forget",
    "ollama.models", "oracle.account",
    "memory.list", "memory.note.add", "memory.note.set", "memory.note.delete", "memory.note.move",
    "memory.topic.add", "memory.topic.rename", "memory.topic.delete",
    "memory.document.get", "memory.document.delete", "memory.picture.view", "memory.picture.delete",
    "memory.garden.report", "memory.garden.run", "memory.garden.undo",
    "reminders.list", "reminders.cancel",
    "mcp.list", "mcp.add", "mcp.remove", "mcp.allow", "mcp.tool", "mcp.reconnect",
    # This machine's own servers (client.json), answered by the Morgan here whatever its role.
    "client.mcp.list", "client.mcp.add", "client.mcp.remove", "client.mcp.allow", "client.mcp.tool",
}
#: Ops that may take Morgan a long while (tidying its memory, a server's restart): waited for longer.
MORGAN_SLOW = {"memory.garden.run", "client.set", "config.set", "ollama.models", "mcp.add", "mcp.reconnect", "client.mcp.add", "client.mcp.remove"}



_BAR_LIST: dict | None = None


def bar_list() -> dict:
    """What the bar can show (ui/barlist.js), read as the pages read it: the JSON after its "=". One list, so Settings
    cannot refuse an item the bar has."""
    global _BAR_LIST
    if _BAR_LIST is None:
        text = (Path(__file__).parent / "ui" / "barlist.js").read_text()
        _BAR_LIST = json.loads(text[text.index("=", text.index("const BAR_LIST")) + 1:text.rindex(";")])
    return _BAR_LIST

def merged(before: dict, wanted: dict, check: bool = True) -> tuple[dict, str]:
    """`wanted` laid over a copy of `before`, section by section, and why that cannot be (empty when it can)."""
    after = copy.deepcopy(before)
    # Every section the configuration has (config.py, DEFAULTS), not a list of them kept here: one kept here fell
    # behind, and Updates' changes were thrown away while the page was told they were saved (2026-12-14).
    for key in (k for k, v in DEFAULTS.items() if isinstance(v, dict)):
        after.setdefault(key, copy.deepcopy(DEFAULTS.get(key, {})))
        after[key].update(wanted.get(key, {}))
    if "idleSeconds" in wanted:
        after["idleSeconds"] = int(wanted["idleSeconds"])
    # An accent picked is the mode in force's; a mode changed brings its own.
    settle_accent(after["theme"], wanted.get("theme", {}).get("accent"))
    settle_opacity(after)
    return after, _checked(after) if check else ""


def _checked(c: dict) -> str:
    """Why a configuration cannot be, or empty when it can."""
    t = c["theme"]
    if t.get("mode") not in ("dark", "light"):
        return "Mode is dark or light"
    if not all(re.fullmatch(r"#[0-9a-fA-F]{6}", str(t.get(k, ""))) for k in ("accent", "accentDark", "accentLight")):
        return "An accent is a color like #c98a5b"
    if t.get("font") not in FONTS:
        return "Not one of the typefaces"
    if t.get("motion") not in ("slide", "chaos", "none"):
        return "Motion is slide, draw or none"
    k = c["clock"]
    if k.get("hours") not in ("12", "24") or k.get("date") not in DATE_STYLES or not isinstance(k.get("seconds"), bool):
        return "Not a clock setting"
    if c["bar"]["edge"] not in ("top", "bottom") or c["dock"]["edge"] not in ("top", "bottom"):
        return "The bar and the dock go on the top or the bottom"
    if c["dock"].get("groups", "one") not in ("one", "pills"):
        return "One dock, or pills"
    if c["bar"]["edge"] == c["dock"]["edge"]:
        return "The bar and the dock need an edge each"
    p, b, d = c["panels"], c["bar"], c["dock"]
    speeds = tuple(PACE)  # config.py: the speeds there are, and what each is
    # Writing's and the canvas's type may also be a scale of its own (Ctrl+= and Ctrl+- on the page), within reason.
    def _size_ok(area: str, v) -> bool:
        if v in ZOOMS:
            return True
        return area in TYPE_AREAS and isinstance(v, (int, float)) and not isinstance(v, bool) and TYPE_MIN <= v <= TYPE_MAX
    if t.get("fontSize", "medium") not in ZOOMS or not all(_size_ok(a, v) for a, v in c.get("text", {}).items()):
        return "Text is small, medium, large or extra large"
    bar = bar_list()
    # What is off until asked for (ui/barlist.js, optIn): the turn button too, where no sensor turns the screen.
    if not all(x in bar["items"] for x in c["bar"].get("hidden", [])) or not all(x in (*bar["optIn"], "rotate") for x in c["bar"].get("shown", [])):
        return "Not something the bar shows"
    if c["bar"].get("weatherShows", "both") not in ("sky", "temp", "both"):
        return "The weather shows its conditions, its temperature, or both"
    if c["bar"].get("reviewShows", "always") not in ("always", "open"):
        return "The weekly review's button shows always, or while a review is open"
    if c["bar"].get("appsShow", "all") not in ("all", "here", "open"):
        return "The bar's applications are all, this project's, or those open"
    if not isinstance(c["bar"].get("live", True), bool):
        return "The live pill is on or off"
    if c["bar"].get("badge", "dot") not in ("dot", "count", "none"):
        return "The notifications' badge is a dot, a dot and a number, or none"
    if c["bar"].get("reviewBadge", "dot") not in ("dot", "count", "none"):
        return "The weekly review's badge is a dot, a dot and a number, or none"
    if c["bar"].get("todayBadge", "dot") not in ("dot", "count", "none"):
        return "The date's badge is a dot, a dot and a number, or none"
    if c["bar"].get("todayCounts", "all") not in ("all", "new"):
        return "The date's badge counts what is pinned and new musings, or new musings alone"
    if c["bar"].get("newsBadge", "dot") not in ("dot", "count", "none") or c["bar"].get("newsCounts", "major") not in ("all", "major", "breaking"):
        return "The news's badge is a dot, a dot and a number, or none, for all, major or breaking stories"
    # The order of each region (ui/barlist.js): only its own items, each once.
    regions = bar["regions"]
    order = c["bar"].get("order") or {}
    if not isinstance(order, dict) or any(r not in regions or not isinstance(ids, list) or len(set(ids)) != len(ids)
                                          or not all(i in regions[r] for i in ids) for r, ids in order.items()):
        return "Not an order of the bar's items"
    # Pills (ui/barlayout.js): lists of items in each region, any item in any, each once; `gap1` and so on are
    # spaces, and `fill1-center` the mark of a pill that fills the open beside it.
    pills = c["bar"].get("pills") or {}
    units = {i for ids in regions.values() for i in ids} | set(bar["library"])
    lists = [p for r in pills.values() for p in r] if isinstance(pills, dict) and set(pills) <= set(regions) and all(isinstance(r, list) for r in pills.values()) else None
    held = [i for p in lists for i in p] if lists is not None and all(isinstance(p, list) for p in lists) else None
    if held is None or len(set(map(str, held))) != len(held) or not all(isinstance(i, str) and (i in units or re.fullmatch(r"gap\d{1,2}|fill\d{1,2}-(left|center|right)", i)) for i in held):
        return "Not an arrangement of the bar's items"
    if c["bar"].get("spread", "sides") not in ("sides", "fill", "even", "left", "right"):
        return "The bar's pills go left, middle and right, fill it, spread evenly, or go to one side"
    if not 0 <= int(c["bar"].get("between", 8)) <= 60:
        return "The space between pills is 0 to 60"
    count = c["bar"].get("count") or {}
    if not isinstance(count, dict) or not all(isinstance(v, str) and len(v) <= 60 for v in [c["bar"].get("zone", ""), c["bar"].get("words", ""), *count.values()]):
        return "The bar's own words are 60 letters or fewer"
    if not 0 <= int(c["bar"].get("spacing", 4)) <= 24:
        return "Spacing on the bar is 0 to 24"
    if c["bar"].get("project", "both") not in ("name", "code", "both"):
        return "The bar shows the project's name, its code, or both"
    if not isinstance(c["bar"].get("trayFold", False), bool) or not isinstance(c["bar"].get("tray", True), bool) or not all(isinstance(x, str) for x in c["bar"].get("trayHidden", [])):
        return "Not a tray setting"
    if not all(isinstance(x, str) for k in ("hidden", "muted") for x in c.get("calendar", {}).get(k, [])):
        return "Not a calendar"
    if any(c.get("overlays", {}).get(k, "windows") not in ("windows", "drawers") for k in ("launcher", "new", "jump", "people", "files", "glance", "archive", "news", "review", "shot", "morgan", "settings", "calendar", "tasks", "canvas", "writing")):
        return "What opens from the bar moves as windows or as panels"
    backups = c.get("data", {})
    if backups.get("schedule", "off") not in ("off", "daily", "weekly") or not 1 <= int(backups.get("keep", 7)) <= 60 \
            or not isinstance(backups.get("backupFolder", ""), str):
        return "Backups are off, daily or weekly, keeping one to sixty"
    if not 16 <= int(c["dock"].get("iconSize", 24)) <= 48:
        return "The dock's icons are 16 to 48 pixels"
    if t.get("motionSpeed", "normal") not in speeds or any(x.get("speed", "normal") not in speeds for x in (b, d)):
        return "Speed is slow, normal, fast or very fast"
    if p.get("outline") not in ("focus", "line", "none") or not isinstance(p.get("shadow"), bool) or not isinstance(p.get("paperFollows", True), bool):
        return "Not a drawer outline or shadow"
    if not all(30 <= int(x.get("opacity", 100)) <= 100 for x in (p, b, d)):
        return "Opacity is 30 to 100 percent"
    if not isinstance(d.get("enabled", True), bool):
        return "The dock is on or off"
    if not 100 <= int(d.get("magnify", 100)) <= 200:
        return "Magnifying is 100 to 200 percent"
    if d.get("scope") not in ("desktop", "all"):
        return "The dock shows this project's windows or all of them"
    for x in (b, d):
        if x.get("outline") not in ("accent", "line", "none") or not isinstance(x.get("shadow"), bool) or x.get("motion") not in ("slide", "none"):
            return "Not a bar or dock outline, shadow or motion"
    if b.get("shape") not in ("strip", "floating", "pills") or not all(0 <= int(v) <= 40 for v in (b.get("margins") or {}).values()):
        return "The bar is a strip, floating or pills, its margins up to 40 pixels"
    pw = c["power"]
    if not isinstance(pw.get("managed"), bool) or not 1 <= int(pw.get("dimTo", 20)) <= 100 \
            or any(not 0 <= int(pw.get(s, {}).get(k, 0)) <= 7200 for s in ("ac", "battery") for k in ("display", "dim", "lock", "screenOff", "suspend")):
        return "Not a power setting"
    dp = c.get("display", {})
    if dp.get("face") not in ("digital", "analog") or dp.get("weather") not in ("off", "today", "days") \
            or not all(isinstance(dp.get(k), bool) for k in ("seconds", "blink", "date")) \
            or not 0 <= int(dp.get("dim", 0)) <= 90 or not 0 <= int(dp.get("blur", 0)) <= 40 or not 0 <= int(dp.get("events", 0)) <= 8 \
            or not (dp.get("color", "") == "" or re.fullmatch(r"#[0-9a-fA-F]{6}", str(dp.get("color")))) or not isinstance(dp.get("picture", ""), str):
        return "Not a desktop display setting"
    from boarddata import board_error  # noqa: PLC0415 — the board's own rules, beside the board
    if board_error(dp.get("board")):
        return board_error(dp.get("board"))
    if board_error(c.get("desk", {}).get("board", []), projects=True):
        return board_error(c.get("desk", {}).get("board", []), projects=True)
    if not isinstance(pw.get("autoBright", True), bool) or not isinstance(pw.get("autoBrightContent", False), bool) \
            or not 10 <= int(pw.get("autoBrightDim", 35)) <= 80:
        return "Following the light is on or off"
    if not all(k in ("listening", "meeting", "sharing") and isinstance(v, bool) for k, v in (pw.get("active") or {}).items()):
        return "What counts as in use is listening, a video call or sharing, each on or off"
    if any(v not in LID_ACTIONS for v in pw.get("lid", {}).values()):
        return "The lid suspends, locks, turns the screen off or does nothing"
    if not (2 <= int(c["touch"]["thick"]) <= 30 and 10 <= int(c["touch"]["length"]) <= 100):
        return "A touch target is 2 to 30 thick and 10 to 100 percent of its edge"
    if not 0 <= int(c["windows"]["gap"]) <= 40:
        return "The space round windows is 0 to 40 pixels"
    if not 0 <= int(c["windows"].get("between", 10)) <= 40:
        return "The space between windows is 0 to 40 pixels"
    if c["windows"].get("outline", "focus") not in ("focus", "accent", "line", "none") or not 1 <= int(c["windows"].get("border", 2)) <= 6:
        return "A window's outline is the accent, a line or none, 1 to 6 pixels wide"
    if not all(isinstance(x, str) and re.fullmatch(r"[A-Za-z0-9._ -]{1,120}", x) for x in c["windows"].get("solid", [])):
        return "Not an application's window class"
    within = c["windows"].get("tilingIn", {})
    if not isinstance(within, dict) or not all(isinstance(k, str) and v in ("tiles", "carousel") for k, v in within.items()):
        return "A project's tiling is Tiles or Carousel"
    if c["windows"].get("motion", "pop") not in ("slide", "pop", "fade", "draw", "none") or c["windows"].get("speed", "normal") not in speeds:
        return "Windows slide, pop, fade or neither"
    if int(c["idleSeconds"]) != 0 and not 30 <= int(c["idleSeconds"]) <= 3600:
        return "Panels are put away after between 30 seconds and an hour, or never"
    n = c.get("notifications", {})
    if n.get("animation", "slide") not in ("slide", "pop", "fade", "draw") or n.get("outline", "line") not in ("line", "accent", "none"):
        return "Not a notification look"
    if not 2 <= int(n.get("seconds", 6)) <= 60 or not 20 <= int(n.get("opacity", 100)) <= 100:
        return "Notifications stay 2 to 60 seconds, and are 20% to 100% solid"
    if not isinstance(n.get("snoozeOnDisplay", True), bool) or not isinstance(n.get("snoozeOnShare", True), bool):
        return "A second display, and sharing, snooze notifications or don't"
    u = c.get("updates", {})
    if not isinstance(u.get("auto", True), bool) or not isinstance(u.get("machines", []), list) \
            or not all(isinstance(h, str) and h and not h.startswith("-") and " " not in h for h in u.get("machines", [])):
        return "Updates are checked for or not, and machines are their ssh names"
    a = c.get("activity", {})
    if not isinstance(a.get("enabled", False), bool) or a.get("grain", "actions") not in ("actions", "focus", "titles") \
            or int(a.get("keep", 90)) not in (30, 90, 365) or a.get("suggest", "morgan") not in ("morgan", "notify", "asked") \
            or a.get("share", "summary") not in ("summary", "raw", "local"):
        return "Not an activity setting"
    mu = c.get("musings", {})
    if not isinstance(mu.get("enabled", False), bool) or not all(isinstance(mu.get(k, False), bool) for k in ("documents", "finished", "promises", "earlier", "belongs", "meetings", "coming", "day", "gut", "pictures")) \
            or not all(isinstance(mu.get(k, []), list) and all(isinstance(x, str) and len(x) <= 200 for x in mu.get(k, [])) for k in ("never", "pictureApps", "keywords")):
        return "Musings are on or off, with the sites never read, the applications read by picture and what applications are for"
    if c.get("projects", {}).get("desktops", "own") not in ("own", "one"):
        return "Projects are on their own desktops or on one"
    if c.get("screen", {}).get("external", "extend") not in ("extend", "mirror"):
        return "A display plugged in is beside the screen or a copy of it"
    if not 0 <= int(c.get("screen", {}).get("corners", 0)) <= 32:
        return "Screen corners are 0 to 32 pixels"
    cb = c.get("clipboard", {})
    if not isinstance(cb.get("enabled", True), bool) or not 10 <= int(cb.get("keep", 50)) <= 500:
        return "The clipboard keeps 10 to 500 clips"
    if not isinstance(cb.get("codes", False), bool):
        return "Codes from texts are on or off"
    if not isinstance(cb.get("share", False), bool):
        return "The clipboard is shared or not"
    # Health (the core's fitness.ts): what its bar item shows.
    if (c.get("health") or {}).get("shows", "steps") not in ("steps", "sleep", "heart", "icon"):
        return "The Health item shows steps, sleep, heart rate, or just its icon"
    loc = c.get("location", {})
    if not all(isinstance(loc.get(k, False), bool) for k in ("on", "weather", "zone", "sunTheme", "nightLight", "morgan")) \
            or loc.get("units", "auto") not in ("auto", "c", "f") or not 2500 <= int(loc.get("warmth", 4000)) <= 6000 \
            or not 1 <= int(loc.get("hoursAhead", 12)) <= 48 \
            or not all(v in ("allow", "deny") for v in loc.get("apps", {}).values()) \
            or loc.get("by", "auto") not in ("auto", "hand") \
            or not (loc.get("place") is None or (isinstance(loc["place"], dict) and isinstance(loc["place"].get("lat"), (int, float))
                                                 and isinstance(loc["place"].get("lon"), (int, float)))) \
            or not isinstance(loc.get("places", []), list) \
            or not (isinstance(loc.get("ignored", []), list) and all(isinstance(x, str) for x in loc.get("ignored", []))) \
            or not all(isinstance(p, dict) and isinstance(p.get("ssid"), str) and isinstance(p.get("bssids"), list)
                       and isinstance(p.get("lat"), (int, float)) and isinstance(p.get("lon"), (int, float)) for p in loc.get("places", [])):
        return "Not a location setting"
    if c["launcher"]["keys"] not in LAUNCHER_KEYS:
        return "Not one of the launcher's keys"
    if single_window(c) not in ("bring", "go"):
        return "Bring it here, or go to it"
    meaning = c.get("meaning", {})
    if not isinstance(meaning.get("on", False), bool) or not isinstance(meaning.get("model", ""), str) \
            or not re.fullmatch(r"(https?://[^\s]{1,200})?", meaning.get("url", "") or ""):
        return "Search by meaning needs an http(s) address and a model's name"
    if meaning.get("scan", "change") not in ("change", "idle", "schedule", "manual") or not re.fullmatch(r"\d{2}:\d{2}", meaning.get("at", "03:00") or ""):
        return "Files are read as they change, while idle, once a day at a time, or only when asked"
    if not isinstance(meaning.get("describe", True), bool):
        return "Describing pictures is on or off"
    shown = c.get("shown", {})
    if not isinstance(shown.get("done", False), bool) or not isinstance(shown.get("archived", False), bool) \
            or shown.get("olderThan", 0) not in (0, 30, 90, 180, 365, 730):
        return "Not a choice of what is shown"
    stays = c["dock"].get("stays", {})
    if not isinstance(stays, dict) or not all(isinstance(k, str) and isinstance(v, str) and v.startswith("prj_") for k, v in stays.items()):
        return "Something kept in a project names the project"
    presses = c["dock"].get("clicksDefault")
    if presses is not None and (not isinstance(presses, dict) or sorted(presses.get(p, "") for p in ("click", "shift", "ctrl")) != ["bring", "go", "new"]):
        return "Each press does a different one of the three"
    if not isinstance(c["dock"].get("brings", []), list):
        return "Not a list of things brought"
    return ""


class SettingsBridge(Bridge):
    # ---- Activity (activity.py): what is kept, and what it suggests — read off the screen's thread, answered on `activityState`
    activityState = Signal(str)

    @Slot()
    def activityRead(self) -> None:  # noqa: N802 — called from the page by this name
        act = self.owner.desktop.activity

        def read() -> None:
            summary = get_json(f"/activity/summary?days={int(act.settings()['keep'])}", None)
            found = act.suggestions() if act.on() else []
            act.last_found = {x["key"]: x for x in found}
            self.activityState.emit(json.dumps({"total": (summary or {}).get("total", 0), "from": (summary or {}).get("from"),
                                                 "suggestions": [{"key": x["key"], "text": x["text"]} for x in found]}))
        threading.Thread(target=read, daemon=True).start()

    @Slot(str)
    def activityDo(self, key: str) -> None:  # noqa: N802 — called from the page by this name
        act = self.owner.desktop.activity
        found = getattr(act, "last_found", {}).get(key)
        if found:
            act.do(found)
        self.activityRead()

    #: Places found by name, for setting where you are by hand (location.py, find_places).
    locationFound = Signal(str)

    @Slot(str)
    def locationFind(self, query: str) -> None:  # noqa: N802 — called from the page by this name
        """Places by that name, found off the screen's thread and answered on `locationFound`."""
        import location
        threading.Thread(target=lambda: self.locationFound.emit(json.dumps(location.find_places(query))), daemon=True).start()

    @Slot(str)
    def locationPin(self, place: str) -> None:  # noqa: N802 — called from the page by this name
        """The Wi-Fi in use named as this place ({name, lat, lon}): there, Talaris takes you to be there."""
        self.owner.desktop.location.pin_network(json.loads(place))

    @Slot(str, bool)
    def locationIgnore(self, ssid: str, on: bool) -> None:  # noqa: N802 — called from the page by this name
        """A network that tells nothing of where you are (a plane's), or no longer."""
        self.owner.desktop.location.ignore_network(ssid, on)

    @Slot(int)
    def locationUnpin(self, index: int) -> None:  # noqa: N802 — called from the page by this name
        self.owner.desktop.location.unpin_network(index)

    @Slot()
    def locationSetUp(self) -> None:  # noqa: N802 — called from the page by this name
        """Set up, for apps to ask and the zone to follow: a password window (location.py, set_up)."""
        self.owner.desktop.location.set_up()

    @Slot(str, str)
    def locationApp(self, app: str, how: str) -> None:  # noqa: N802 — called from the page by this name
        """An app's location: allowed, not allowed, or (empty) forgotten — it asks again next time."""
        loc = self.owner.desktop.location
        loc.decide(app, how) if how else loc.forget(app)

    @Slot(str)
    def activityDismiss(self, key: str) -> None:  # noqa: N802 — called from the page by this name
        self.owner.desktop.activity.dismiss(key)
        self.activityRead()

    @Slot()
    def activityClear(self) -> None:  # noqa: N802 — called from the page by this name
        threading.Thread(target=lambda: (call("DELETE", "/activity"), self.activityRead()), daemon=True).start()

    @Slot(result=str)
    def openWindows(self) -> str:  # noqa: N802 — called from the page by this name
        """The applications with a window open now, by class and name: for choosing which are always solid."""
        seen = {}
        for w in hypr.windows()["windows"]:
            if w["class"] and w["class"] not in seen:
                seen[w["class"]] = self.owner.desktop.apps.lookup(w["class"])["name"]
        return json.dumps([{"class": k, "name": v} for k, v in sorted(seen.items(), key=lambda x: x[1].lower())])

    @Slot(result=str)
    def applications(self) -> str:
        """Every application a menu would show: for choosing one to keep in a project."""
        return json.dumps([{"id": a["id"], "name": a["name"]} for a in self.owner.desktop.apps.launchable()])

    # ---- demo mode (demo.py): a made-up world to show Talaris off; each of these starts Talaris again
    @Slot(str, result=str)
    def syncCarriers(self, folder: str) -> str:  # noqa: N802 — called from the page by this name
        """The devices carrying the sync folder, where Syncthing does (syncthing.py): for Settings, Sync."""
        import syncthing  # noqa: PLC0415
        return json.dumps(syncthing.share(folder))

    @Slot(result=str)
    def demo(self) -> str:
        import demo
        return json.dumps({"on": demo.on(), "root": demo.ROOT})

    @Slot(str)
    def demoMode(self, verb: str) -> None:  # noqa: N802 — called from the page by this name
        import demo
        {"enter": demo.enter, "leave": demo.leave, "reset": demo.reset}.get(verb, lambda: None)()

    @Slot(result=str)
    def config(self) -> str:
        return json.dumps({"config": self.owner.desktop.config, "fonts": FONTS,
                           "defaults": DEFAULTS})

    @Slot(str, result=str)
    def save(self, text: str) -> str:
        try:
            return self.owner.apply(json.loads(text))
        except Exception as e:  # noqa: BLE001 — said on the page, not lost: a save that fails silently looks like a dead control
            log(f"settings: save failed: {e!r}")
            return f"That cannot be saved ({e})"

    @Slot(str, result=str)
    def morgan(self, request: str) -> str:
        try:
            r = json.loads(request)
        except ValueError:
            return json.dumps({"ok": False, "error": "Not a request"})
        if r.get("op") not in MORGAN_OPS:
            return json.dumps({"ok": False, "error": "Not a setting this page changes"})
        return command("admin " + json.dumps({"op": r["op"], "args": r.get("args", {})}))

    #: Morgan's answer to `morganAsk`: {id, reply}.
    morganReply = Signal(str)
    #: Morgan stopped listening on this machine, or started again: by the bar, the battery or here.
    morganHearing = Signal()
    #: Its camera turned on, held or let go elsewhere.
    morganSeeing = Signal()

    @Slot(str, str)
    def morganAsk(self, ident: str, request: str) -> None:  # noqa: N802 — called from the page by this name
        """One of Morgan's `admin` ops, answered later (`morganReply`): some take minutes, and the page must not wait on them."""
        try:
            r = json.loads(request)
        except ValueError:
            r = {}
        op = r.get("op")

        def run() -> None:
            if op not in MORGAN_OPS:
                reply = {"ok": False, "error": "Not something this page asks of Morgan"}
            else:
                text = command("admin " + json.dumps({"op": op, "args": r.get("args", {})}), timeout=300 if op in MORGAN_SLOW else 45)
                try:
                    reply = json.loads(text)
                except ValueError:
                    reply = {"ok": False, "error": text.strip() or "No answer"}
                # A picture from memory: the page cannot read a file, so it is given the picture itself.
                if op == "memory.picture.view" and reply.get("ok") and reply.get("path") and not reply.get("data"):
                    try:
                        with open(reply["path"], "rb") as f:
                            reply["data"] = base64.b64encode(f.read()).decode()
                    except OSError:
                        pass
            self.morganReply.emit(json.dumps({"id": ident, "reply": reply}))
        threading.Thread(target=run, daemon=True).start()

    @Slot()
    def testNotification(self) -> None:  # noqa: N802 — called from the page by this name
        """One notification, drawn as any is: to see the look just chosen."""
        self.owner.desktop.notifications.own("A test notification", "This is how they look now. It goes when its bar runs out.", [], None)

    # ---- Applications (software.py): the list, what removing one means, and removing it — each off the screen's thread.
    softwareListed = Signal(str)
    softwarePlanned = Signal(str)
    softwareRemoved = Signal(str)

    def _software_item(self, app_id: str) -> dict | None:
        """An application by its id, from the list this page was given — never what the page says it is."""
        return next((x for x in getattr(self, "_software", []) if x["id"] == app_id), None)

    @Slot()
    def softwareList(self) -> None:  # noqa: N802 — called from the page by this name
        import software  # noqa: PLC0415
        apps = self.owner.desktop.apps.launchable()

        def run() -> None:
            self._software = software.catalog(apps)
            self.softwareListed.emit(json.dumps(self._software))
        threading.Thread(target=run, daemon=True).start()

    @Slot(str)
    def softwarePlan(self, app_id: str) -> None:  # noqa: N802 — called from the page by this name
        import software  # noqa: PLC0415
        item = self._software_item(app_id)

        def run() -> None:
            got = software.plan(item) if item else {"ok": False, "refused": "Not in the list any more"}
            self.softwarePlanned.emit(json.dumps({"id": app_id, **got}))
        threading.Thread(target=run, daemon=True).start()

    @Slot(str, bool)
    def softwareRemove(self, app_id: str, purge: bool) -> None:  # noqa: N802 — called from the page by this name
        import software  # noqa: PLC0415
        item = self._software_item(app_id)

        def run() -> None:
            got = software.remove(item, purge) if item else {"ok": False, "error": "Not in the list any more"}
            log(f"applications: {item['title'] if item else app_id} ({item['kind'] + ' ' + item['name'] if item else '?'}) "
                f"{'removed' if got.get('ok') else 'not removed: ' + str(got.get('error'))}")
            self.softwareRemoved.emit(json.dumps({"id": app_id, "title": item["title"] if item else app_id, **got}))
        threading.Thread(target=run, daemon=True).start()

    # ---- Updates (updates.py): read by the page while it is open, as often as it likes — no machine is asked by reading
    @Slot(result=str)
    def updatesState(self) -> str:  # noqa: N802 — called from the page by this name
        return json.dumps(self.owner.desktop.updates.state())

    @Slot()
    def updatesCheck(self) -> None:  # noqa: N802 — called from the page by this name
        self.owner.desktop.updates.check()

    @Slot(str)
    def updatesApply(self, host: str) -> None:  # noqa: N802 — called from the page by this name
        """Every machine with something to update ("*"), or the one named ("" this one)."""
        self.owner.desktop.updates.update(None if host == "*" else host)

    @Slot()
    def updatesRestart(self) -> None:  # noqa: N802 — called from the page by this name
        self.owner.desktop.updates.restart_held()

    @Slot(str)
    def morganAccount(self, verb: str) -> None:  # noqa: N802 — called from the page by this name
        """Signing the Oracle's Claude account in or out: `heymorgan login` / `logout`, in a terminal, where it asks."""
        if verb in ("login", "logout"):
            self.owner.desktop.machine.open_tool(f"morgan-{verb}")

    #: Pushed to the page: the wallpaper changed — `{path, fit, error}`.
    wallpaperChanged = Signal(str)
    #: Pushed to the page: a picture chosen for the desktop display — `{error, changed}`.
    displayPicked = Signal(str)
    #: Pushed to the page: Wi-Fi's or Bluetooth's state after a read or a change, `{kind, state, error}`.
    panel = Signal(str)

    @Slot(str, bool)
    def panelRead(self, kind: str, deep: bool) -> None:  # noqa: N802 — called from the page by this name
        self.owner.desktop.machine.panel_read(kind, deep)

    @Slot(str, result=str)
    def wifiAddressing(self, uuid: str) -> str:  # noqa: N802 — called from the page by this name
        """A saved network's addressing and DNS, for its details in the Wi-Fi page."""
        return json.dumps(wifi_addressing(uuid))

    @Slot(str)
    def network(self, request: str) -> None:
        self.owner.desktop.machine.network(json.loads(request))

    @Slot(str)
    def bluetooth(self, request: str) -> None:
        self.owner.desktop.machine.bluetooth(json.loads(request))

    @Slot(str, result=str)
    def wallpaper(self, scope: str) -> str:
        """The default's (`scope` empty) or a project's wallpaper, with every project's say: {path, fit, own, projects}."""
        return json.dumps(self.owner.wallpapers(scope))

    @Slot(str)
    def chooseWallpaper(self, scope: str) -> None:  # noqa: N802 — called from the page by this name
        self.owner.choose_wallpaper(scope)

    @Slot(str, str)
    def fitWallpaper(self, scope: str, fit: str) -> None:  # noqa: N802 — called from the page by this name
        error = self.owner.desktop.set_wallpaper(scope, fit=fit)
        self.wallpaperChanged.emit(json.dumps({**self.owner.wallpapers(scope), "error": error}))

    @Slot(str, str)
    def colorWallpaper(self, scope: str, color: str) -> None:  # noqa: N802 — called from the page by this name
        """A solid color for the wallpaper: a picture of it, filling the screen."""
        path = wallpaper.color_picture(color)
        error = self.owner.desktop.set_wallpaper(scope, path=path, fit="fill") if path else "A color is like #1e2328"
        self.wallpaperChanged.emit(json.dumps({**self.owner.wallpapers(scope), "error": error, "changed": not error}))

    @Slot(str)
    def defaultWallpaper(self, scope: str) -> None:  # noqa: N802 — called from the page by this name
        """A project's own wallpaper given up: it shows the default again."""
        error = self.owner.desktop.set_wallpaper(scope, clear=True) if scope else ""
        self.wallpaperChanged.emit(json.dumps({**self.owner.wallpapers(scope), "error": error}))

    @Slot()
    def chooseDisplayPicture(self) -> None:  # noqa: N802 — called from the page by this name
        """The desktop display's own picture (deskclock.py), from the desktop's chooser."""
        self.owner.choose_display_picture()

    @Slot(str, result=str)
    def appliancePin(self, pin: str) -> str:  # noqa: N802 — called from the page by this name
        """The PIN to leave Morgan Appliance Mode (barred.py), set; "" takes it away. What is wrong with it, or ""."""
        error = self.owner.desktop.appliance.choose_pin(pin)
        self.state.emit(json.dumps(self.owner.describe()))
        return error

    @Slot()
    def appliance(self) -> None:
        """Into Morgan Appliance Mode, now (appliance.py); Settings is put away for it."""
        QTimer.singleShot(0, self.owner.desktop.appliance.open)

    @Slot()
    def showDisplay(self) -> None:  # noqa: N802 — called from the page by this name
        """The desktop display, now: to see what the settings look like."""
        self.owner.desktop.deskclock.open()

    @Slot()
    def arrangeDisplay(self) -> None:  # noqa: N802 — called from the page by this name
        """The desktop display, now, being arranged (board.js): its widgets moved, sized and chosen there."""
        self.owner.desktop.deskclock.open(arrange=True)

    #: Pushed to the page: the accounts changed (one was added in its window, say).
    accountsChanged = Signal()

    @Slot(result=str)
    def accounts(self) -> str:
        return json.dumps(accounts.listing())

    @Slot(str, str)
    def calendarColor(self, calendar: str, color: str) -> None:  # noqa: N802 — called from the page by this name
        self.owner.desktop.calendar_service.send({"do": "color", "req": 0, "calendar": calendar, "color": color})

    @Slot(result=str)
    def calendars(self) -> str:
        """The calendars Evolution has, each with its account's name, and those plugins bring: for showing or hiding, by account."""
        try:
            real = json.loads(self.owner.desktop.calendar_service.last_calendars or "[]")
        except ValueError:
            real = []
        return json.dumps(real + (get_json("/plugins/calendars", []) or []))

    @Slot(str, str, bool, result=str)
    def accountSwitch(self, path: str, what: str, on: bool) -> str:  # noqa: N802 — called from the page by this name
        return accounts.switch(path, what, on)

    @Slot(str, result=str)
    def accountRemove(self, path: str) -> str:  # noqa: N802 — called from the page by this name
        return accounts.remove(path)

    @Slot(str, result=str)
    def accountSignIn(self, path: str) -> str:  # noqa: N802 — called from the page by this name
        return accounts.sign_in_again(path)

    @Slot()
    def accountAdd(self) -> None:  # noqa: N802 — called from the page by this name
        self.owner.add_account()

    @Slot(result=str)
    def trayItems(self) -> str:  # noqa: N802 — called from the page by this name
        """Every tray item there is now, shown on the bar or not."""
        return self.owner.desktop.tray.last

    @Slot(result=str)
    def charging(self) -> str:
        return json.dumps(power.charging())

    @Slot(str, result=str)
    def setCharging(self, wanted: str) -> str:  # noqa: N802 — called from the page by this name
        w = json.loads(wanted)
        return power.set_charging(str(w.get("mode", "")), w.get("start"), w.get("stop"))

    @Slot(result=str)
    def power(self) -> str:
        return json.dumps(self.owner.desktop.power.status())

    # ------------------------------------------------------------ data

    #: A plugin was enabled, stopped, set or removed: said from the worker thread, heard on Qt's.
    pluginsTouched = Signal()
    #: A folder or a backup file chosen: {kind, path}.
    picked = Signal(str)

    @Slot(str, str, str, str)
    def core(self, ident: str, method: str, path: str, body: str) -> None:
        """
        The entity store's routes, for the Data page. Answered later
        (`coreReply`, core.Bridge.answer_core): a backup or a revival takes
        seconds, and the page must not freeze meanwhile. Only the store's own
        routes: this is not a door to the rest of the core.
        """
        plugins = path.startswith("/plugins")

        def then(_status: int) -> None:
            # A plugin enabled, stopped, set or gone: its windows, keys and entries follow.
            if plugins and method.upper() != "GET":
                self.pluginsTouched.emit()
        # A revival or a backup of a large store takes a while; so does cloning a plugin.
        self.answer_core(ident, method, path, body, SETTINGS_ROUTES, who="the Data page", then=then,
                         timeout=600 if path.startswith("/backups") else 180 if plugins else 30)

    @Slot(str)
    def choose(self, kind: str) -> None:
        """A folder for backups, or a backup to revive, in the desktop's own chooser."""
        self.owner.choose_path(kind)

    @Slot(bool, result=str)
    def settingsFiles(self, with_hypr: bool) -> str:  # noqa: N802 — called from the page by this name
        """What an export would take (settings_io): Talaris's files, and the Hyprland folder's."""
        return json.dumps({"talaris": [n for n in settings_io.TALARIS_FILES if os.path.isfile(os.path.join(settings_io.CONFIG, n))],
                           "hypr": settings_io.hypr_files() if with_hypr else []})

    @Slot(str, bool, result=str)
    def exportSettings(self, path: str, with_hypr: bool) -> str:  # noqa: N802 — called from the page by this name
        try:
            return json.dumps(settings_io.export(path, with_hypr))
        except (OSError, ValueError) as e:
            return json.dumps({"error": str(e)})

    @Slot(str, result=str)
    def importLook(self, path: str) -> str:  # noqa: N802 — called from the page by this name
        """What a settings file holds, before anything is done with it."""
        try:
            return json.dumps(settings_io.read(path))
        except ValueError as e:
            return json.dumps({"error": str(e)})

    @Slot(str, bool, result=str)
    def importSettings(self, path: str, with_hypr: bool) -> str:  # noqa: N802 — called from the page by this name
        """
        Its settings written (what they replace copied aside first), Hyprland
        reloaded if its files were, and Talaris restarted a moment later to
        take the rest — the core and then the surfaces, from outside this
        process, which is one of the things restarted.
        """
        try:
            done = settings_io.restore(path, with_hypr)
        except (OSError, ValueError, KeyError) as e:
            return json.dumps({"error": str(e)})
        log(f"settings: imported {done['talaris'] + done['hypr']} from {path}; the old ones are in {done['aside']}")
        if done["hypr"]:
            hypr.ask("/reload")
        QTimer.singleShot(1500, lambda: subprocess.Popen(
            ["systemd-run", "--user", "--collect", "--quiet", "sh", "-c",
             "systemctl --user restart talaris-core.service; systemctl --user restart talaris-surfaces.service"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True))
        return json.dumps(done)

    @Slot(str)
    def copyText(self, text: str) -> None:  # noqa: N802 — called from the page by this name
        """Onto the clipboard (the recovery key, to put in a password manager) — and not into its history."""
        self.owner.desktop.clipboard.copy_secret(text)

    @Slot(result=str)
    def keys(self) -> str:
        return json.dumps(self.owner.desktop.key_list())


class Settings(Overlay):
    """
    A panel as the others are (overlay.py) — its coming and going, its dim,
    its idle, its stepping aside — but a box in the middle of the screen,
    not the whole of it, and never a window.
    """

    NAME = "settings"
    TITLE = "Settings"
    LAZY = True
    # Heavy (its page held ~185 MB) and opened now and then: let go of a little after it is put away, and loaded
    # again (about a second) when next opened. It keeps nothing of its own: each change is applied as it is made,
    # and it opens on Look each time anyway.
    UNLOAD_AFTER_MS = 10_000
    IDLE_MS = 3 * 60 * 1000
    # Its own box, so the pointer is its page's, and given back as the compositor shows it.
    HAND = False
    NUDGE = True

    def __init__(self, profile: QWebEngineProfile, desktop) -> None:
        super().__init__(profile, desktop, "talaris-ui://ui/settings.html", SettingsBridge(None, None))
        self.bridge.owner = self
        self.bridge.setParent(self)
        # A page asked for — Morgan's settings button asks for its own — sent
        # once with the next state, then forgotten, so a later state (the
        # theme changing) does not pull the page back to it.
        self.page = ""
        # Its windows, keys and launcher entries follow a plugin's change, once it has started or stopped.
        self.bridge.pluginsTouched.connect(lambda: QTimer.singleShot(1500, self.desktop.webapps.refresh))
        # Wi-Fi and Bluetooth: the same readings and changes as the bar's panels.
        desktop.machine.panel.connect(self.bridge.panel.emit)
        desktop.morgan_link.mute.connect(lambda _on: self.bridge.morganHearing.emit())
        desktop.morgan_link.camera.connect(lambda _on: self.bridge.morganSeeing.emit())

    def placement(self) -> Placement:
        # No anchors: the compositor puts it in the middle of the screen. Exclusive 0: clear of the bar and the dock.
        return Placement(OVERLAY, 0, zoom(SIZE[0]), zoom(SIZE[1]), self.KEYBOARD)

    def describe(self) -> dict:
        # Its size in its page's pixels, for arriving to wait for — once it has a page.
        z = (self._view.zoomFactor() or 1) if self._view is not None else 1
        return {**super().describe(), "page": self.page, "pageAsked": getattr(self, "page_asked", 0), "viewport": [round(zoom(SIZE[0]) / z), round(zoom(SIZE[1]) / z)],
                # Whether the BlueBubbles app here is signed in to a server: codes from texts need it.
                "blueBubbles": bluebubbles.server() is not None,
                # Whether this machine can say which way up it is: Look's "Turn with the device" only where it can.
                "canRotate": rotation.available(),
                # Whether there is a built-in screen the bar's button can turn, sensor or not (Settings, Bar).
                "canTurn": rotation.can_turn(),
                # An on-screen keyboard to bring up (keyboard.py), for its place on the bar.
                "canType": keyboard.available(),
                # Whether leaving Morgan Appliance Mode asks for a PIN (barred.py).
                "appliancePin": self.desktop.appliance.barred.on(),
                # Whether Carousel can be had here (tiling.py): the scrolling layout's plugin installed.
                "canCarousel": __import__("tiling").available(),
                # The project in front: its own tiling is set beside the machine's default.
                "project": {"id": self.desktop.project.get("id", ""), "name": self.desktop.project.get("name", "Home")},
                # Where you are, as Settings, Location shows it (location.py).
                **({"location": self.desktop.location.describe()} if getattr(self.desktop, "location", None) else {})}

    def open(self, page: str = "") -> None:
        # The page asked for, kept until it is opened again, and numbered: its page goes there once for each number.
        # Cleared at once, it was gone by the time a page made for this opening (Settings is made when first wanted)
        # asked what to show, and it showed Look.
        self.page = page
        self.page_asked = getattr(self, "page_asked", 0) + 1
        # Already out, as a panel or a window: the page asked for is said all the same.
        if self.up or self.windowed:
            self.bridge.state.emit(json.dumps(self.describe()))
        super().open()

    def opened(self) -> None:
        self.desktop.bar.changed()

    def closed(self) -> None:
        self.desktop.bar.changed()

    def add_account(self) -> None:
        """GNOME Online Accounts' own window, beside Settings: the provider's sign-in, then the account is here."""
        if getattr(self, "_adder", None) or not shutil.which(accounts.ADDER):
            return
        adder = QProcess(self)
        # In a place of its own: the browser it opens to sign in is its child, and Talaris restarted would close it.
        program, *rest = spawn.scoped(accounts.ADDER)
        adder.setProgram(program)
        adder.setArguments(rest)

        def done(_code: int, _status) -> None:
            # Ended as Talaris itself shuts down: Settings may be gone already.
            if not shiboken6.isValid(self) or not shiboken6.isValid(adder):
                return
            self._adder = None
            adder.deleteLater()
            self.come_back()
            self.bridge.accountsChanged.emit()

        adder.finished.connect(done)
        self._adder = adder
        self.step_aside()
        adder.start()

    def wallpapers(self, scope: str) -> dict:
        """What Settings shows: one wallpaper (the default, or a project's), and every project's state."""
        desktop = self.desktop
        projects = core_projects()
        here = desktop.project.get("id", "")
        mine = wallpaper.for_project(desktop.config, scope) if scope else {**wallpaper.current(), "own": False}
        return {**mine, "color": wallpaper.color_of(mine.get("path", "")), "scope": scope, "here": here,
                "projects": [{"id": p["id"], "name": p.get("name", ""), "home": bool(p.get("home")),
                              "own": wallpaper.for_project(desktop.config, p["id"])["own"]} for p in projects]}

    def choose_wallpaper(self, scope: str = "") -> None:
        """A picture, chosen in the desktop's own chooser beside the surface, not inside it."""
        now = wallpaper.for_project(self.desktop.config, scope) if scope else wallpaper.current()

        def chosen(path: str) -> None:
            if path:
                error = self.desktop.set_wallpaper(scope, path=path)
                self.bridge.wallpaperChanged.emit(json.dumps({**self.wallpapers(scope), "error": error, "changed": not error}))

        wallpaper.pick(self, os.path.dirname(now["path"]), chosen)

    def choose_display_picture(self) -> None:
        """
        A picture for the desktop display, kept among the wallpapers (wallpaper.keep) so it is there whatever becomes
        of the original, and saved as Settings saves anything; the page hears it as any change (`displayPicked`).
        """
        now = self.desktop.config.get("display", {}).get("picture") or wallpaper.current()["path"]

        def chosen(path: str) -> None:
            error = self.apply({"display": {"picture": wallpaper.keep(path)}}) if path else ""
            self.bridge.displayPicked.emit(json.dumps({"error": error, "changed": bool(path) and not error}))

        wallpaper.pick(self, os.path.dirname(now) if now else "", chosen)

    def choose_path(self, kind: str) -> None:
        if kind == "folder":
            args = ["--directory", "--title=A folder for backups"]
        elif kind == "plugin":
            args = ["--directory", "--title=A plugin's folder (it has a plugin.toml)"]
        elif kind == "export":
            name = time.strftime("Talaris settings %Y-%m-%d.talaris-settings")
            args = ["--save", "--confirm-overwrite", "--title=Export Talaris's settings",
                    f"--filename={os.path.join(os.path.expanduser('~/Documents'), name)}",
                    "--file-filter=Talaris settings | *.talaris-settings"]
        elif kind == "import":
            args = ["--title=Talaris settings to import", f"--filename={os.path.expanduser('~/Documents')}/",
                    "--file-filter=Talaris settings | *.talaris-settings"]
        else:
            start = self.desktop.config.get("data", {}).get("backupFolder") or os.path.expanduser("~/.local/share/talaris/backups")
            args = ["--title=A backup to revive", f"--filename={os.path.expanduser(start)}/",
                    "--file-filter=Talaris backups | *.talaris-backup"]
        choose(self, args, lambda path: path and self.bridge.picked.emit(json.dumps({"kind": kind, "path": path})))

    def apply(self, wanted: dict) -> str:
        """Take a whole configuration, check it, keep it, and make the screen match it (Desktop.change_config)."""
        return self.desktop.change_config(wanted)
