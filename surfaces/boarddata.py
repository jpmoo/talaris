# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
What a board of widgets shows (ui/board.js), read for it: the desktop display's (deskclock.py) and the desktop's
(desk.py) alike. Only what its widgets need is read — the weather if one shows it, the calendars if one lists events,
each tasks widget's own question, today's health if a health widget is there — off the screen's thread, and handed
back on it (`updated`).

Also the board's rules (`board_error`), which Settings checks a board against before it is kept.
"""

from __future__ import annotations

import json
import os
import threading
import time
import urllib.parse

from PySide6.QtCore import QObject, QTimer, Signal

from core import get_json

#: The board's grid (board.js, GRID): so many cells each way over the whole screen.
GRID = 24
#: The kinds of widget there are (board.js, KINDS).
KINDS = ("clock", "date", "weather", "events", "health", "tasks", "library")
#: A Library widget's kinds of thing and orders (board.js, its menu), as /files takes them.
LIBRARY_TYPES = ("", "document", "conversation", "canvas", "pdf", "image", "spreadsheet", "presentation", "code", "bookmark")
#: A folder's files, by their ending, in the Library's kinds (files.ts says the same of what it lists).
EXT_TYPES = {**{e: "image" for e in ("png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "heic", "tif", "tiff")},
             **{e: "document" for e in ("md", "txt", "doc", "docx", "odt", "rtf", "html", "htm", "pages")},
             "pdf": "pdf", "url": "bookmark", **{e: "spreadsheet" for e in ("xls", "xlsx", "ods", "csv", "numbers")},
             **{e: "presentation" for e in ("ppt", "pptx", "odp", "key")},
             **{e: "code" for e in ("py", "js", "ts", "json", "sh", "c", "h", "css", "rs", "go", "lua")}}
#: Pictures a page may be shown (`talaris-ui://pic/`): only these kinds, only what a board lists.
PICTURE_TYPES = ("png", "jpg", "jpeg", "gif", "webp", "bmp")
#: Every board's things that may be shown or opened, by key: never a path a page names (surfaces.py, `pic`; desk.py).
SHOWN: dict[str, str] = {}


#: The most a Library widget lists ("All"), and how deep a folder is read for its icon view's folders.
MOST, DEEPEST = 2000, 8


def folder_rows(path: str, limit: int, sort: str) -> list[dict]:
    """
    A folder's files and folders (not hidden ones), down through its folders, as Library rows keyed by their path,
    each saying the folder it is in (`dir`, from the chosen folder; "" for the chosen folder's own).
    """
    rows: list[dict] = []
    root = os.path.abspath(path)
    for here, dirs, names in os.walk(root):
        dirs[:] = sorted(d for d in dirs if not d.startswith("."))
        rel = os.path.relpath(here, root)
        rel = "" if rel == "." else rel
        if rel.count(os.sep) >= DEEPEST:
            dirs[:] = []
        for name in names:
            if name.startswith("."):
                continue
            full = os.path.join(here, name)
            try:
                st = os.stat(full)
            except OSError:
                continue
            ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
            rows.append({"key": f"path:{full}", "name": name, "type": EXT_TYPES.get(ext, "other"), "dir": rel,
                         "mtime": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(st.st_mtime)), "abs": full,
                         "pic": ext in PICTURE_TYPES})
            if len(rows) >= MOST:
                break
        if len(rows) >= MOST:
            break
    rows.sort(key=(lambda r: r["name"].lower()) if sort == "name" else (lambda r: r["mtime"]), reverse=sort != "name")
    return rows[:limit]


def place_of(r: dict) -> list | None:
    """
    Where a page or a canvas opens, as the drawers take it (surfaces.py, open_place): a page in Notes, by its path in
    Writing without `.md`; a canvas on the canvas, by its id. None for anything else.
    """
    st, key = r.get("status") or [], str(r.get("key") or "")
    if "page" in st and str(r.get("path") or "").startswith("Writing/"):
        where = str(r["path"])[len("Writing/"):]
        return ["page", str(r.get("project") or ""), where[:-3] if where.endswith(".md") else where]
    if "canvas" in st and key.startswith("v:") and "/" in key:
        return ["canvas", str(r.get("project") or ""), key.split("/", 1)[1]]
    return None


def with_dirs(rows: list[dict], folders: dict[str, str]) -> list[dict]:
    """
    Each of a project's things its folder (`dir`), for icon view to browse, the project's own folder the top: a file
    there, the folder it is in; a file linked in from elsewhere (a shortcut), the folders it lives in, from where all
    the project's linked files have in common; a page or a conversation, the top.
    """
    def canvas(r) -> bool:
        return "canvas" in (r.get("status") or [])

    def inside(r) -> bool:
        a, top = str(r.get("abs") or ""), folders.get(str(r.get("project") or ""), "")
        return bool(a and top) and "shortcut" not in (r.get("status") or []) and a.startswith(top.rstrip("/") + "/")
    linked = [r for r in rows if r.get("abs") and "shortcut" in (r.get("status") or [])]
    try:
        common = os.path.commonpath([os.path.dirname(str(r["abs"])) for r in linked]) if linked else ""
    except ValueError:
        common = ""
    for r in rows:
        a = str(r.get("abs") or "")
        if canvas(r):
            rel = "Canvases"  # kept by Talaris, not as files: a folder of their own at the top
        elif inside(r):
            rel = os.path.relpath(os.path.dirname(a), folders[str(r.get("project"))])
        elif a and r in linked:
            # In Files beside what was copied in, in the folders it lives in: a link, marked so (board.js).
            rel = os.path.relpath(os.path.dirname(a), common) if common else "."
            rel = "Files" if rel in (".", "") or rel.startswith("..") else os.path.join("Files", rel)
        else:
            rel = ""
        r["dir"] = "" if rel in (".", "") or rel.startswith("..") else rel
    return rows
#: A tasks widget's question of the core (board.js, its menu): `when` as /tasks/find takes it.
TASK_WHENS = ("today", "overdue", "tomorrow", "week", "available", "")
#: How far ahead events are looked for, and how often what is shown is read again while it is up.
AHEAD_DAYS = 7
EVERY_MS = 5 * 60 * 1000
WEATHER_EVERY_MS = 15 * 60 * 1000


def board_error(board, projects: bool = False) -> str:
    """Why a board cannot be kept (settings.py), or empty. `projects`: its widgets may say which project they show on."""
    if board is None:
        return ""
    if not isinstance(board, list) or len(board) > 80:
        return "A board is a list of widgets"
    for w in board:
        if not isinstance(w, dict) or w.get("kind") not in KINDS or not isinstance(w.get("id"), str) \
                or w.get("style", "bare") not in ("bare", "card") or not isinstance(w.get("opts", {}), dict):
            return "Not a widget"
        if projects and not isinstance(w.get("project", ""), str):
            return "A widget shows on every project or on one"
        try:
            x, y, wd, h = (int(w[k]) for k in ("x", "y", "w", "h"))
        except (KeyError, TypeError, ValueError):
            return "A widget has a place and a size"
        if not (0 <= x and 0 <= y and 1 <= wd and 1 <= h and x + wd <= GRID and y + h <= GRID):
            return "A widget is on the screen"
    return ""


def calendars_off(config: dict) -> set[str]:
    """The calendars not on show in the calendar: hidden in Settings, or switched off in its list."""
    cal = config.get("calendar", {})
    return set(cal.get("hidden", [])) | set(cal.get("muted", []))


def view_path(config: dict, start: int, end: int) -> str:
    """The core's shared calendars between two times (ms), without those switched off here."""
    return f"/calendar/view?from={start}&to={end}" + "".join(f"&without={urllib.parse.quote(c, safe='')}" for c in sorted(calendars_off(config)))


def read_calendars(config: dict, start: int, end: int) -> list[dict]:
    """The events between two times as the calendar shows them, each in its calendar's color: the accounts' and the
    feeds', then Talaris's own and the plugins'."""
    off = calendars_off(config)
    items: list = []
    view = get_json(view_path(config, start, end) + "&untaken=1", None, timeout=10)
    if isinstance(view, dict):
        colors = {c.get("id"): c.get("color", "") for c in view.get("calendars", [])}
        items += [{**e, "color": colors.get(e.get("calendar"), "")} for e in view.get("items", [])]
    own = get_json(f"/plugins/calendars/events?from={start}&to={end}", None, timeout=10)
    if isinstance(own, dict):
        own = own.get("items", own.get("events", []))
    return items + [e for e in own or [] if e.get("calendar") not in off]


class BoardData(QObject):
    #: Something new to show.
    updated = Signal()
    _events_read = Signal(str)
    _more_read = Signal(str)
    _day_read = Signal(str, str)  # a day's start as text: ms are past a C int

    def __init__(self, desktop, board, arranging, parent: QObject) -> None:
        """`board()`: the widgets shown now; `arranging()`: whether they are being arranged (a tasks menu's choices)."""
        super().__init__(parent)
        self.desktop = desktop
        self.board = board
        self.arranging = arranging
        self.weather: dict | None = None
        self.weather_error = ""
        self.events: list = []
        #: Every event from a week ago to a week ahead, ended ones too: a calendar widget's agenda, any day of it.
        self.span: list = []
        #: The days `span` covers (ms, from start to end), and days asked for beyond it (an agenda paged far): by start.
        self.span_from = self.span_to = 0
        self.extra: dict[int, list] = {}
        self._reading: set[int] = set()
        #: Each read counted: only the latest's answer is taken. A slower one asked before (the last project's, a
        #: timer's) finished after the one for the project just gone to, and put the last project's things back.
        self._gen = {"events": 0, "more": 0}
        #: Each tasks widget's tasks, by its id; today's health and gut check; the lists and projects to ask of.
        self.tasks: dict = {}
        self.health: dict | None = None
        self.gut: dict = {}
        self.choices: dict = {"lists": [], "projects": [], "collections": [], "places": []}
        #: Each Library widget's things, by its id.
        self.library: dict = {}
        #: The project they were read for: until the one gone to has its own, a board leaves the last one's up (board.js).
        self.library_here: str | None = None
        self._events_read.connect(self._got_events)
        self._more_read.connect(self._got_more)
        self._day_read.connect(self._got_day)
        self._hooked = False
        self._timer = QTimer(self)
        self._timer.timeout.connect(self.read_events)
        self._timer.timeout.connect(self.read_more)
        # Several changes at once (a sync, calendars switched one after another) are one reading.
        self._calendars_soon = QTimer(self)
        self._calendars_soon.setSingleShot(True)
        self._calendars_soon.setInterval(400)
        self._calendars_soon.timeout.connect(self._read_calendars_again)
        self._weather_timer = QTimer(self)
        self._weather_timer.timeout.connect(self.read_weather)

    def data(self) -> dict:
        return {"weather": self.weather, "weatherError": self.weather_error, "events": self.events, "span": self.span + [e for day in self.extra.values() for e in day],
                "spanFrom": self.span_from, "spanTo": self.span_to, "daysHad": sorted(d for d in self.extra if d not in self._reading),
                "tasks": self.tasks, "library": self.library, "libraryHere": self.library_here, "health": self.health, "gut": self.gut, "choices": self.choices}

    def start(self) -> None:
        """Read now, and again every so often until `stop`."""
        self.read_all()
        self._timer.start(EVERY_MS)
        self._weather_timer.start(WEATHER_EVERY_MS)

    def stop(self) -> None:
        self._timer.stop()
        self._weather_timer.stop()

    def read_all(self) -> None:
        self.read_events()
        self.read_weather()
        self.read_more()

    def calendars_changed(self) -> None:
        """A calendar switched on or off, or the calendars read again: the events read afresh, soon."""
        self._calendars_soon.start()

    def _read_calendars_again(self) -> None:
        """The events, and the days paged to beyond them."""
        paged, self.extra = list(self.extra), {}
        self.read_events()
        for day in paged:
            self.read_day(day)

    def _wanted(self, kind: str) -> list[dict]:
        return [w for w in self.board() if w.get("kind") == kind]

    def _count(self) -> int:
        return max((int((w.get("opts") or {}).get("count", 3) or 3) for w in self._wanted("events")), default=0)

    def read_weather(self) -> None:
        # Hooked to the forecast once there is one: the desk is made before Location is (surfaces.py).
        if not self._hooked and getattr(self.desktop, "location", None) is not None:
            self.desktop.location.display_weather.connect(self._got_weather)
            self._hooked = True
        if self._wanted("weather") and self._hooked:
            self.desktop.location.forecast("display")

    def _got_weather(self, text: str) -> None:
        try:
            got = json.loads(text)
        except ValueError:
            return
        self.weather, self.weather_error = got.get("state"), got.get("error", "")
        self.updated.emit()

    def read_events(self) -> None:
        if not self._wanted("events"):
            self.events, self.span = [], []
            return
        # From a week before today: the agenda shows a day's ended events too, and steps back through the week.
        lt = time.localtime()
        now = int(time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday, 0, 0, 0, 0, 0, -1)) * 1000) - AHEAD_DAYS * 86_400_000
        self._gen["events"] += 1
        gen = self._gen["events"]
        to = int(time.time() * 1000) + AHEAD_DAYS * 86_400_000
        self.span_from, self.span_to = now, to
        config = self.desktop.config

        def run() -> None:
            items = read_calendars(config, now, to)
            self._events_read.emit(json.dumps({"gen": gen, "items": items}))
        threading.Thread(target=run, daemon=True).start()

    def _got_events(self, text: str) -> None:
        try:
            got = json.loads(text)
        except ValueError:
            return
        if got.get("gen") != self._gen["events"]:
            return
        items = got.get("items", [])
        now = time.time() * 1000
        seen, out, span = set(), [], []
        # The same meeting once, whichever calendar told of it first; still on or to come for the list, all of today's
        # for the agenda.
        for e in sorted(items, key=lambda e: e.get("start", 0)):
            key = (e.get("uid") or e.get("title"), e.get("start"))
            if key in seen:
                continue
            seen.add(key)
            row = {"title": e.get("title", ""), "start": e.get("start", 0), "end": e.get("end", 0),
                   "allDay": bool(e.get("allDay")), "location": e.get("location", ""), "color": e.get("color", ""),
                   "calendar": e.get("calendar", ""), "uid": e.get("uid", "")}
            span.append(row)
            if row["end"] > now:
                out.append(row)
        self.events = out[: max(self._count(), 1)]
        self.span = span
        self.updated.emit()

    def read_day(self, start: int) -> None:
        """One day's events (from `start`, ms), for an agenda paged beyond the fortnight read: kept beside it."""
        if start in self.extra or len(self.extra) > 60:
            return
        self.extra[start] = []
        self._reading.add(start)
        config = self.desktop.config

        def run() -> None:
            items = read_calendars(config, start, start + 86_400_000)
            self._day_read.emit(str(start), json.dumps(items))
        threading.Thread(target=run, daemon=True).start()

    def _got_day(self, at: str, text: str) -> None:
        start = int(at)
        try:
            items = json.loads(text)
        except ValueError:
            return
        seen, out = set(), []
        for e in sorted(items, key=lambda e: e.get("start", 0)):
            key = (e.get("uid") or e.get("title"), e.get("start"))
            if key in seen:
                continue
            seen.add(key)
            out.append({"title": e.get("title", ""), "start": e.get("start", 0), "end": e.get("end", 0), "allDay": bool(e.get("allDay")),
                        "location": e.get("location", ""), "color": e.get("color", ""), "calendar": e.get("calendar", ""), "uid": e.get("uid", "")})
        self.extra[start] = out
        self._reading.discard(start)
        self.updated.emit()

    def read_more(self) -> None:
        """
        What the tasks and health widgets show: each tasks widget's question asked of the core (a list it names, or when,
        project and tag), today's health and gut check if a health widget is up, and the lists and projects a tasks
        widget's menu offers.
        """
        tasks_w, health_w, arranging = self._wanted("tasks"), self._wanted("health"), self.arranging()
        library_w = self._wanted("library")
        self._gen["more"] += 1
        gen = self._gen["more"]
        here = str((getattr(self.desktop, "project", None) or {}).get("id", ""))

        def run() -> None:
            out: dict = {"tasks": {}, "gen": gen, "here": here}
            for w in tasks_w:
                o = w.get("opts") or {}
                q = {"limit": str(max(1, min(int(o.get("limit", 6) or 6), 50)))}
                if o.get("list"):
                    q["list"] = str(o["list"])
                else:
                    q["when"] = str(o.get("when", "today")) if o.get("when", "today") in TASK_WHENS else "today"
                    if not q["when"]:
                        q.pop("when")
                        q["status"] = "open"
                    if o.get("project"):
                        q["project"] = str(o["project"])
                    if o.get("tag"):
                        q["tag"] = str(o["tag"])
                rows = get_json("/tasks/find?" + urllib.parse.urlencode(q), None, timeout=10)
                if isinstance(rows, list):
                    out["tasks"][w["id"]] = [{"id": r.get("id"), "title": r.get("title", ""), "due": r.get("due") or "",
                                              "start": r.get("start") or "", "overdue": bool(r.get("overdue")),
                                              "projects": [p.get("title", "") for p in r.get("projects") or []]} for r in rows]
            out["library"] = {}
            places_now = get_json("/projects", None, timeout=5) if library_w else None
            project_folders = {str(p.get("id")): str(p.get("folder") or "") for p in places_now if isinstance(p, dict)} \
                if isinstance(places_now, list) else {}
            for w in library_w:
                o = w.get("opts") or {}
                where = str(o.get("where", "here"))
                limit = max(1, min(int(o.get("limit", 30) or 30), MOST))
                q = {"limit": str(limit), "sort": "name" if str(o.get("sort", "")).startswith("name") else "date",
                     "project": here if where == "here" else ("" if where == "all" else where)}
                if o.get("list"):
                    q["list"] = str(o["list"])
                if o.get("type") in LIBRARY_TYPES and o.get("type"):
                    q["type"] = str(o["type"])
                if where == "folder" and o.get("folder"):
                    rows = folder_rows(str(o["folder"]), int(q["limit"]), q["sort"])
                else:
                    if o.get("files"):
                        q["limit"] = "2000"  # narrowed here to files, then cut to the widget's count
                    got = get_json("/files?" + urllib.parse.urlencode(q), None, timeout=10)
                    rows = got.get("rows", []) if isinstance(got, dict) else []
                    if o.get("files"):
                        # Files: what the project holds — on disk in its folder (its Writing pages too), its canvases, and
                        # what is linked into it; not conversations or mail's attachments, which live elsewhere
                        # (the Library's own marks, files.ts).
                        rows = [r for r in rows if set(r.get("status") or []) & {"shortcut", "folder", "page", "canvas"}]
                        rows = rows[:limit]
                    rows = with_dirs(rows, project_folders)
                    for r in rows:
                        a = str(r.get("abs") or "")
                        r["pic"] = r.get("type") == "image" and a.rsplit(".", 1)[-1].lower() in PICTURE_TYPES
                        st = r.get("status") or []
                        # A file (on disk in the project, or linked in) opens in its application; a page, a conversation
                        # or a canvas on its card.
                        r["file"] = bool(a) and ("shortcut" in st or ("folder" in st and "page" not in st))
                for r in rows:
                    if r.get("abs") and r.get("key"):
                        SHOWN[str(r["key"])] = str(r["abs"])
                out["library"][w["id"]] = [{"key": r.get("key"), "name": r.get("name", ""), "type": r.get("type", ""),
                                            "mtime": r.get("mtime", ""), "pic": bool(r.get("pic")), "dir": r.get("dir", ""),
                                            "place": place_of(r), "linked": "shortcut" in (r.get("status") or []),
                                            "file": bool(r.get("file", r.get("type") != "folder" and str(r.get("key", "")).startswith("path:")))}
                                           for r in rows]
            if health_w:
                out["health"] = get_json("/health/today", None, timeout=10)
                day = time.strftime("%Y-%m-%d")
                gut = get_json(f"/gut?from={day}&to={day}", None, timeout=5)
                out["gut"] = gut.get(day, {}) if isinstance(gut, dict) else {}
            if arranging or tasks_w or library_w:
                lists = get_json("/lists", None, timeout=5)
                tlists = get_json("/lists?tasks=1", None, timeout=5)
                projects = get_json("/tasks/projects", None, timeout=5)
                places = get_json("/projects", None, timeout=5)
                title = lambda x: x.get("title") or x.get("name") or ""  # noqa: E731
                out["choices"] = {
                    "lists": [{"id": l.get("id"), "title": title(l)} for l in tlists] if isinstance(tlists, list) else [],
                    "collections": [{"id": l.get("id"), "title": title(l)} for l in lists] if isinstance(lists, list) else [],
                    "projects": [{"id": p.get("id"), "title": title(p)} for p in projects] if isinstance(projects, list) else [],
                    "places": [{"id": p.get("id"), "title": title(p)} for p in places
                               if isinstance(p, dict) and not p.get("archived")] if isinstance(places, list) else []}
            self._more_read.emit(json.dumps(out))
        threading.Thread(target=run, daemon=True).start()

    def _got_more(self, text: str) -> None:
        try:
            got = json.loads(text)
        except ValueError:
            return
        if got.get("gen") != self._gen["more"]:
            return
        self.tasks = got.get("tasks", {})
        self.library = got.get("library", {})
        self.library_here = got.get("here")
        if "health" in got:
            self.health = got["health"] if isinstance(got["health"], dict) else None
            self.gut = got.get("gut") or {}
        if "choices" in got:
            self.choices = got["choices"]
        self.updated.emit()
