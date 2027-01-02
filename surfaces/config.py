# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
Talaris's settings, as a file: `~/.config/talaris/config.json`.

What is not in the file is the default below, so the file holds only what was
chosen and a new default reaches everyone who never chose otherwise. Settings
(`settings.py`) writes it; the process reads it at start and applies a change
the moment it is made.
"""

from __future__ import annotations

import json
import os
import tempfile

# The core's folder for it when it has one (demo mode: the demo's own; talaris-surfaces says so).
CONFIG = os.path.join(
    (os.environ.get("TALARIS_CONFIG_DIR") or "").strip()
    or os.path.join((os.environ.get("XDG_CONFIG_HOME") or "").strip() or os.path.expanduser("~/.config"), "talaris"),
    "config.json",
)

DEFAULTS = {
    "theme": {"mode": "dark", "accent": "#c98a5b", "font": "Barlow Semi Condensed", "motion": "slide"},
    # shape: "strip" runs edge to edge; "floating" stands off the screen's
    # edges by `margins` (top, right, bottom, left; with none, `inset` on every
    # side), its corners rounded; "pills" stands off the same, each of its
    # three regions a panel of its own. opacity is the panel's, in percent.
    # outline: "line" or "none"; shadow under it; motion as it comes out from
    # hiding: "slide" or "none".
    "bar": {"edge": "top", "autohide": False, "shape": "strip", "inset": 8, "opacity": 100,
            "outline": "line", "shadow": False, "motion": "slide", "speed": "normal",
            # The tray: running applications' icons; trayHidden lists the ones put away, by id.
            # trayFold: gathered behind one icon on the bar, which opens a pane of them.
            "tray": True, "trayHidden": [], "trayFold": False,
            # The project on the bar: its "name", its "code", or "both".
            "project": "both",
            # What the bar leaves out, by item (ui/bar.js BAR_ITEMS), and the
            # space between its items in the page's pixels. Settings is never
            # hidden: it is the way back.
            # The screenshot button is off until it is asked for: Print does the same. `shown`: what is off until
            # it is asked for whatever `hidden` says (ui/barlayout.js, OPT_IN). The bell's badge: dot, count, none.
            "hidden": ["shot"], "shown": [], "badge": "dot",
            # The News item's badge, as the bell's, and which unread stories it counts: all, major, breaking.
            "newsBadge": "dot", "newsCounts": "major", "weatherShows": "both", "reviewShows": "always", "spacing": 4,
            # The weekly review's badge, as the bell's; its number, the steps left.
            "reviewBadge": "dot",
            # The date's, and what it counts: the tasks pinned today and Morgan's musings not yet answered, or those alone ("new").
            "todayBadge": "dot",
            "todayCounts": "all",
            # Which applications the Applications item has: "all", not other projects' ("here"), or only those "open".
            "appsShow": "all",
            # The live pill (ui/livepill.js): what is happening said where the date is; off, the date alone.
            "live": True,
            # Pills (ui/barlayout.js): what stands with what, once arranged. spread: how they lie along the bar ("sides",
            # by region; "fill", "even", "left", "right"); between: the space between two, in the page's pixels.
            "pills": {}, "spread": "sides", "between": 8,
            # The library's own: the second clock's time zone, the countdown's name and day, and your words.
            "zone": "", "count": {}, "words": ""},
    # The bar's clock: 12- or 24-hour, seconds or not, and how the date reads.
    "clock": {"hours": "12", "seconds": False, "date": "weekday-month-day"},
    # Super+Space while Noctalia holds it; Talaris takes it when Noctalia goes.
    # singleWindow: an application that keeps one window, open in another
    # project and started from the launcher in this one — brought here
    # ("bring"), or gone to where it is ("go"). Shift+Enter does the other.
    "launcher": {"keys": "SUPER, SPACE", "singleWindow": "bring"},
    # Whose motion each thing from the bar comes and goes with: the windows'
    # ("windows") or the panels' ("drawers", the theme's motion, as it was named).
    "overlays": {"launcher": "windows", "morgan": "windows", "settings": "windows", "calendar": "windows", "tasks": "windows", "people": "windows", "files": "windows", "glance": "windows", "new": "windows", "jump": "windows", "archive": "windows", "news": "windows", "review": "windows", "shot": "windows",
                 "canvas": "drawers", "writing": "drawers"},
    # Wallpapers of their own, by project id ({path, fit}); a project without
    # one shows the default, which is hyprpaper's own file (wallpaper.py).
    "wallpaper": {"projects": {}},
    # Notifications (notifications.py): shown at all; their motion ("slide",
    # "pop", "fade", "draw"), shadow, opacity and outline; how long one stays,
    # in seconds; the applications muted (kept and listed, not popped up), and
    # every application seen sending one, to mute from Settings; and whether a
    # second display, and sharing the screen, snooze them all (snooze.py).
    "notifications": {"enabled": True, "animation": "slide", "shadow": True, "opacity": 100, "outline": "line",
                      "seconds": 6, "muted": [], "seen": [], "snoozeOnDisplay": True, "snoozeOnShare": True},
    # Updates (updates.py, bin/talaris-update): checked for by themselves, and the other machines kept up to date
    # from this one, by their ssh names (the servers, from the laptop). Not synced: each machine's own.
    "updates": {"auto": True, "machines": []},
    # Clipboard history (clipboard.py): watched at all, and how many clips are
    # kept besides the pinned ones (10 to 500; Notchnik's 50); and whether the
    # latest copy is shared with your other machines.
    "clipboard": {"enabled": True, "keep": 50, "share": False},
    # The screen's own corners, rounded by Talaris (corners.py): their radius in
    # the screen's pixels, 0 square. In place of a screen shader, which left
    # half-drawn corners behind.
    # rotate: turn with the device, where it has an accelerometer (rotation.py); rotateLocked: held where it started
    # (the bar's button), kept across restarts.
    "screen": {"corners": 12, "rotate": False, "rotateLocked": False, "external": "mirror"},
    # What is done through Talaris, kept for suggestions about how you work
    # (activity.py): off until turned on; each choice is yours (Settings, Activity).
    "activity": {"enabled": False, "grain": "actions", "keep": 90, "suggest": "morgan", "share": "summary"},
    # Morgan's Musings (docs/MUSINGS.md): the page you have settled on in the browser read by itself, and matched to your
    # tasks and projects. Off until turned on, on this machine; never: sites not read, besides those that never are.
    # documents: those in other programs too (musings.py).
    # Each other kind of thing noticed, by itself, while they are on: finished (a task's work looks done), promises (what
    # you wrote you will do), earlier (something written before), belongs (a note in no project), meetings (what the one
    # listened to is about), coming (what to look at before the next), day (your health and gut check
    # beside how full the day is), gut (the gut check still to do). pictures: a window whose words can't be had read
    # from a picture of it, for the programs named in pictureApps alone, and only ever if turned on.
    "musings": {"enabled": False, "never": [], "documents": False, "finished": True, "promises": True, "earlier": True, "belongs": True,
                "meetings": True, "coming": True, "day": True, "gut": True, "pictures": False, "pictureApps": [],
                # What a program is for, where its title does not say: "Artisan: coffee, roasting".
                "keywords": []},
    # Health from a tracker (the core's fitness.ts, Settings › Health): what the bar's Health item shows — steps,
    # sleep, heart (resting heart rate) or icon. The Google client and its sign-in are in the keyring, never here.
    "health": {"shows": "steps"},
    # Where you are (location.py): nothing at all until `on`; then each use as it says.
    "location": {"on": False, "apps": {}, "weather": True, "units": "auto", "zone": True, "sunTheme": False,
                 "hoursAhead": 12, "nightLight": False, "warmth": 4000, "morgan": False, "ignored": []},
    # The calendar: the calendars not shown (Evolution's ids), whichever
    # account they belong to — set in Settings, Accounts; the calendar shows only the rest.
    # muted: set aside in the calendar's list (a press on a swatch), its events not on show.
    # Either way, its reminders are off (calendard.py, quiet).
    "calendar": {"hidden": [], "muted": []},
    # pinned: launcher ids pinned in every project; pinnedIn: {project id: ids}
    # pinned in that project only; order: every item's place, as dragged;
    # scope: the windows of "desktop" (this one) or "all"; docs: documents pinned
    # ({id, kind, target, name, app, icon, where: "all" or a project id}); stays:
    # {item key: project id}, a pinned thing kept in a project — gone to there
    # when called, never brought; brings: item keys always brought where you
    # are. Both whatever the rule (launcher.singleWindow); an app's own choice
    # (elsewhere) comes first (dock.Dock.how).
    "dock": {"enabled": True, "edge": "bottom", "autohide": False, "opacity": 100, "pinned": [], "pinnedIn": {}, "docs": [], "stays": {}, "brings": [], "order": [], "scope": "desktop", "groups": "one",
             "outline": "line", "shadow": False, "motion": "slide", "speed": "normal",
             # Icons swell as the pointer passes: their largest size, in
             # percent of their own; 100 is off. iconSize: the icons at rest, in px.
             "magnify": 100, "iconSize": 24},
    # How the panels look — the canvas, the writing surface, and what follows
    # them: their outline (in the accent while in use, a plain line, or none),
    # a shadow, and their opacity in percent.
    "panels": {"outline": "focus", "shadow": True, "opacity": 100,
               # Whether the writing page and the canvas follow the opacity too,
               # or stay solid inside a see-through frame.
               "paperFollows": True},
    # The edge you touch to bring out a hidden bar or dock, or a drawer set to
    # touch-to-show: how thick (Qt units) and how much of the edge (percent).
    "touch": {"thick": 6, "length": 100},
    # Left out of Glance, a thing's connections and its suggestions (the core's
    # shown.ts): finished tasks, archived things, and what has not changed in
    # this many days (0: no limit). Found still by the launcher, @ and search.
    "shown": {"done": False, "archived": False, "olderThan": 0},
    # Text size per area (small, medium or large): interface, dock, launcher,
    # morgan, writing, canvas. One not set takes theme.fontSize.
    "text": {},
    # When the screen dims, locks, turns off and the machine suspends, in
    # seconds (0 is never), run by a hypridle of Talaris's own — only when
    # `managed`, so it never runs alongside the user's own. dimTo is percent.
    # Plugged in (`ac`) and on battery each have their times. `lid` is what
    # closing it does — suspend, lock, screen-off or nothing — plugged in, on
    # battery, and with another screen attached (`docked`), which comes first.
    # The entity store's backups (DESIGN, Entities): sealed to the recovery key,
    # written to `backupFolder` ("" is ~/.local/share/talaris/backups) daily,
    # weekly or never, keeping the newest `keep`. Read by talaris-core.
    "data": {"backupFolder": "", "schedule": "off", "keep": 7},
    # Search by meaning (the core's meaning.ts): on or off, and the model server
    # and embedding model it uses — Morgan's, unless chosen otherwise.
    "meaning": {"on": False, "url": "", "model": ""},
    "power": {"managed": False, "dimTo": 20,
              # display: the desktop display (deskclock.py) shown after this long idle, before the dimming; 0 never.
              "ac": {"display": 0, "dim": 0, "lock": 600, "screenOff": 900, "suspend": 0},
              "battery": {"display": 0, "dim": 120, "lock": 300, "screenOff": 420, "suspend": 1200},
              "lid": {"ac": "suspend", "battery": "suspend", "docked": "nothing"},
              # What counts as in use, so the screen is left alone (no desktop display, dimming, lock or sleep) while it
              # lasts (power.py, ACTIVE): a video call and a shared screen do; listening keeps it awake but lets the display come.
              "active": {"listening": False, "meeting": True, "sharing": True},
              # The brightness following the light, where there is a sensor and a backlight (autobright.py).
              "autoBright": True,
              # And a little dimmer while the screen is mostly white (autobright.py); off until it is turned on.
              "autoBrightContent": False,
              # How much an all-white screen dims then, as a share of the level, in percent (Settings' slider).
              "autoBrightDim": 35},
    # The space between the windows and whatever is round them — the bar, the
    # dock, the screen's edge — the same on every side.
    # outline: the focused window's border in the accent and the rest a line
    # ("focus"), all "accent", all "line", or "none"; border is its width in px.
    # motion: how windows open and close — "slide", "pop", "fade", "draw" or "none" —
    # at a speed, as everything else comes and goes.
    # solid: window classes always drawn solid, whatever Hyprland does to windows not in use.
    # Each project its own desktop ("own"), or all of them on one ("one": DESIGN, *One desktop*).
    "projects": {"desktops": "own"},
    # The desktop display (deskclock.py): a clock over a picture, with the weather and what is coming up.
    # picture: "" for the wallpaper, or a picture kept among the wallpapers; dim and blur over it (%, px).
    # face: "digital" or "analog"; seconds; blink (the digital clock's colon); date; color: "" for the text's own.
    # weather: "off", "today" or "days" (five); events: how many coming up (0 for none).
    # The desktop's widgets (desk.py, board.js): each on every project's desktop (`project` "") or on one's.
    "desk": {"board": []},
    "display": {"picture": "", "dim": 35, "blur": 0, "face": "digital", "seconds": False, "blink": True, "date": True,
                "color": "", "weather": "today", "events": 3},
    # Morgan Appliance Mode (appliance.py): the whole screen as Morgan's. start: up as Talaris starts.
    # style and color: how she is drawn, chosen on its status page (appliance.py, STYLES and COLORS).
    # When its clock comes and the screen goes off is "power"'s to say, as on the desktop.
    "appliance": {"start": False, "style": "pixels", "color": "green"},
    "windows": {"gap": 10, "between": 10, "outline": "focus", "border": 2, "motion": "pop", "speed": "normal", "solid": [], "tiling": "tiles", "tilingIn": {}},
    # A pulled drawer files itself after this long with no input. Idle, not a
    # deadline: a fixed timeout fired mid-scroll in the spike.
    # How long a panel stays out untouched, every panel alike (overlay.py, `idle_ms`); 0 is never. A panel in use —
    # a field being typed in, a page saying it is busy — is never put away (UX-AUDIT 1.3).
    "idleSeconds": 300,
}


#: How much longer or shorter than "normal" each motion speed Settings offers takes: the pages' factors,
#: and so Hyprland's window animations and the window drawing (winfx.py) the same.
PACE = {"slow": 1.6, "normal": 1, "fast": .6, "fastest": .3}


def pace(speed: str) -> float:
    return PACE.get(speed, 1)


def single_window(config: dict) -> str:
    """The general rule for an application open in another project (Settings, Keys): `bring` it here, or `go` to it."""
    return config.get("launcher", {}).get("singleWindow", DEFAULTS["launcher"]["singleWindow"])


def load_config() -> dict:
    config = json.loads(json.dumps(DEFAULTS))
    try:
        with open(CONFIG, encoding="utf-8") as f:
            mine = json.load(f)
    except (OSError, ValueError):
        return config
    for key, value in mine.items():
        if isinstance(value, dict) and isinstance(config.get(key), dict):
            for k, v in value.items():
                if isinstance(v, dict) and isinstance(config[key].get(k), dict):
                    config[key][k].update(v)
                else:
                    config[key][k] = v
        else:
            config[key] = value
    settle_accent(config["theme"])
    settle_opacity(config)
    # The old "Always bring here" list, become each app's own choice (its dock menu's "Brings it here"); written so
    # with the next change kept.
    dock = config["dock"]
    for key in dock.get("brings", []):
        dock.setdefault("elsewhere", {}).setdefault(key, "bring")
    dock["brings"] = []
    # Super+Alt is retired (Super+Tab is the projects): a launcher kept on Super+Alt+Space moves to Super+Space.
    if config["launcher"].get("keys") != "SUPER, SPACE":
        config["launcher"]["keys"] = "SUPER, SPACE"
    return config


def settle_opacity(config: dict) -> None:
    """
    How see-through what opens from the bar is (Settings, Panels), carried with
    the theme as `panelOpacity` so every page has it where it reads its colors.
    Not kept in the file under the theme: Panels' `opacity` is the one setting.
    """
    config["theme"]["panelOpacity"] = int(config.get("panels", {}).get("opacity", 100))


def settle_accent(theme: dict, chosen: str | None = None) -> None:
    """
    An accent for each mode — `accentDark`, `accentLight` — and `accent`, the
    one in use, which is what everything else reads (the pages, the windows'
    borders). A theme from before there were two has its one accent for both.
    `chosen`, an accent just picked, is the mode's in force.
    """
    base = theme.get("accent") or DEFAULTS["theme"]["accent"]
    theme.setdefault("accentDark", base)
    theme.setdefault("accentLight", base)
    key = "accentLight" if theme.get("mode") == "light" else "accentDark"
    if chosen:
        theme[key] = chosen
    theme["accent"] = theme[key]


def _differences(mine: dict, base: dict) -> dict:
    """What `mine` says that `base` does not — what the file needs to hold."""
    out = {}
    for key, value in mine.items():
        if isinstance(value, dict) and isinstance(base.get(key), dict):
            inner = _differences(value, base[key])
            if inner:
                out[key] = inner
        elif base.get(key) != value:
            out[key] = value
    return out


def save_config(config: dict) -> None:
    """Write what differs from the defaults, atomically: a crash leaves the old file or the new one."""
    os.makedirs(os.path.dirname(CONFIG), exist_ok=True)
    kept = json.loads(json.dumps(config))
    kept.get("theme", {}).pop("panelOpacity", None)
    text = json.dumps(_differences(kept, DEFAULTS), indent=2) + "\n"
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(CONFIG), prefix=".config.")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(text)
    os.replace(tmp, CONFIG)
    # What of yours changed, to the other machines (prefsync.py). Imported here: it imports this module.
    try:
        import prefsync  # noqa: PLC0415
        prefsync.sent(config)
    except Exception:  # noqa: BLE001 — a setting saved here stays saved whatever sync makes of it
        pass
