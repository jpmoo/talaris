# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
Talaris's surfaces: everything on the screen that is not an application window.

The bar (`bar.py`), the dock (`dock.py`), the launcher (`launcher.py`), and
what opens from the bar: Morgan's conversation (`morgan.py`), the calendar
(`calendar_panel.py`), the canvas and the writing surface (`workspace.py`) —
each a panel over the dimmed screen, or an ordinary window that Hyprland tiles
(`overlay.py`). Until 2026-10-24 the canvas and the writing surface were
drawers, sliding from an edge.

**Every way back exists from the first line.** The first spike pulled a surface
over the screen with no way back but a terminal it had covered, and ended in a
restart. So a panel goes away on a press off it, on Escape, on a compositor
bind, on a command, and by itself after a stretch with no input.

Run through `talaris-surfaces`. Each surface is made a layer surface by itself
(layershell.py), so the process holds ordinary windows too.
"""

from __future__ import annotations

import json
import mimetypes
import os
import re
import sys
import time

# The C allocator: an allocation of 256 KB or more is its own mapping, given back to the system when freed. glibc
# otherwise raises that line after the first large free, and serves the next large ones from its heap, where freed
# memory stays: the screen grabbed (9 MB) at each window opened or closed (thumbs.py) was kept so, ~20 MB a window,
# never given back (2026-11-20, memdebug.py: in use flat, "free in heap" growing). Set before Qt allocates anything.
try:
    import ctypes
    ctypes.CDLL("libc.so.6").mallopt(-3, 256 * 1024)  # M_MMAP_THRESHOLD
except (OSError, AttributeError):
    pass

from PySide6.QtCore import QByteArray, QBuffer, QIODevice, QObject, QProcess, Qt, QTimer, QUrl, QUrlQuery, Signal
from PySide6.QtNetwork import QLocalServer, QLocalSocket
from PySide6.QtWebEngineCore import (
    QWebEngineProfile,
    QWebEngineUrlRequestJob,
    QWebEngineUrlScheme,
    QWebEngineUrlSchemeHandler,
)
from PySide6.QtWidgets import QApplication

import away
import hypr
from apps import Apps
from bar import Bar
from bar import floats as bar_floats, margins as bar_margins
from config import CONFIG, load_config, pace, save_config
from dock import Dock
from launcher import Launcher
from morgan import Link, Panel, Voice
from morgan import installed as morgan_installed
from calendar_panel import Calendar, CalendarService
from tasks_panel import Tasks
from new_panel import New
from screenshot import KEYS as SHOT_KEYS, Shot
from jump_panel import Jump
from people_panel import People
from files_panel import FilesPanel
from glance_panel import Glance
from archive_panel import Archive
from news_panel import News
from review_panel import Review
from listen import Listener, ListenPanel, MeetingWatch
from meeting_panel import Meeting
from webapps import WebApps
from desk import Desk
from appliance import Appliance
from deskclock import DeskClock
from notifications import Notifications
import clipboard
from clipboard import Clipboard
from bluebubbles import Codes
from location import Location
from updates import Updates
import docs
import thumbs
from osd import Osd
from dim import Dim
from fullscreen import Fullscreen
from stall import Stall
from corners import Corners
from activity import Activity
from pins import Pins
from panelkeys import PanelKeys
from tip import Tip
import desktop_api
from followers import Followers
from musings import Musings
import ghostty
import luciole
from tokens import colors
from tray import Tray
from winfx import WindowDraw
import wallpaper
from wallpaper import current as wallpaper_current
from power import Power
from displays import Displays
from rotation import Rotation
from keyboard import Keyboard
import prefsync
from workspace import Workspace
from xstack import XStack
import sensor as sensor_module
import settings as settings_module
from settings import Settings
from machine import Machine
import spawn
from views import AREAS, log, set_zoom, zoom
import core
from core import call
import layershell
from layershell import QT_SCALE, to_compositor

HERE = os.path.dirname(os.path.abspath(__file__))
UI = os.path.join(HERE, "ui")
LAUNCHER = os.path.join(HERE, "talaris-surfaces")
SCHEME = b"talaris-ui"
# A path, not a bare name (which Qt puts in a temporary folder of its own choosing):
# the core's MCP server finds it here to ask what is on the screen (desktop_api.py).
CONTROL = os.path.join(os.environ.get("XDG_RUNTIME_DIR", f"/run/user/{os.getuid()}"), "talaris-surfaces.sock")
# Small on purpose: the handle says "something is here", not "look at me".


#: A Library kind's icon where the ending names no type (a page, a conversation, a canvas, a folder).
KIND_ICONS = {"folder": "folder", "document": "x-office-document", "conversation": "internet-chat", "canvas": "applications-graphics",
              "pdf": "application-pdf", "image": "image-x-generic", "spreadsheet": "x-office-spreadsheet",
              "presentation": "x-office-presentation", "code": "text-x-script", "bookmark": "text-html"}
_FILETYPE: dict[tuple[str, str], bytes] = {}


def _filetype_icon(ext: str, kind: str, size: int = 128) -> bytes | None:
    """The theme's icon for a file of this ending (its type's, then its kind's), as PNG."""
    from PySide6.QtCore import QMimeDatabase  # noqa: PLC0415
    from PySide6.QtGui import QIcon  # noqa: PLC0415
    if (ext, kind) in _FILETYPE:
        return _FILETYPE[(ext, kind)] or None
    names = []
    if ext and re.fullmatch(r"[a-z0-9]{1,12}", ext) and kind != "folder":
        mime = QMimeDatabase().mimeTypeForFile(f"x.{ext}", QMimeDatabase.MatchMode.MatchExtension)
        if not mime.isDefault():
            names += [mime.iconName(), mime.genericIconName()]
    names += [KIND_ICONS.get(kind, ""), "text-x-generic"]
    data = b""
    for name in filter(None, names):
        icon = QIcon.fromTheme(name)
        if icon.isNull():
            continue
        pixmap = icon.pixmap(size, size)
        if pixmap.isNull():
            continue
        buf = QBuffer()
        buf.open(QIODevice.OpenModeFlag.WriteOnly)
        pixmap.save(buf, "PNG")
        data = bytes(buf.data())
        break
    _FILETYPE[(ext, kind)] = data
    return data or None


#: Pictures made small for a board, by path and when the file last changed: kept, so a board drawn again reads none.
_SMALL: dict[tuple[str, float], bytes] = {}


def _small_picture(path: str, side: int = 640) -> bytes | None:
    """A picture no larger than `side` across, as JPEG: what a Library widget's icon or masonry view shows."""
    from PySide6.QtGui import QImageReader  # noqa: PLC0415
    try:
        at = os.path.getmtime(path)
    except OSError:
        return None
    got = _SMALL.get((path, at))
    if got:
        return got
    reader = QImageReader(path)
    reader.setAutoTransform(True)
    size = reader.size()
    if size.isValid() and max(size.width(), size.height()) > side:
        reader.setScaledSize(size.scaled(side, side, Qt.AspectRatioMode.KeepAspectRatio))
    image = reader.read()
    if image.isNull():
        return None
    buf = QBuffer()
    buf.open(QIODevice.OpenModeFlag.WriteOnly)
    image.save(buf, "JPEG", 82)
    data = bytes(buf.data())
    if len(_SMALL) > 300:
        _SMALL.clear()
    _SMALL[(path, at)] = data
    return data


def register_scheme() -> None:
    """Before any profile exists, or Qt quietly gives a scheme with no permissions."""
    scheme = QWebEngineUrlScheme(SCHEME)
    scheme.setSyntax(QWebEngineUrlScheme.Syntax.Host)
    scheme.setFlags(
        QWebEngineUrlScheme.Flag.SecureScheme
        | QWebEngineUrlScheme.Flag.LocalAccessAllowed
        | QWebEngineUrlScheme.Flag.CorsEnabled
        | QWebEngineUrlScheme.Flag.ContentSecurityPolicyIgnored
    )
    QWebEngineUrlScheme.registerScheme(scheme)


#: The project carousel (jump_panel.py), and putting every panel away.
#: How often the pages' garbage is collected in full (Desktop, `_collecting`).
GC_EVERY_MS = 10 * 60 * 1000
PROJECTS_KEYS = "SUPER, TAB"
FILE_ALL_KEYS = "SUPER, ESCAPE"
HIDE_KEYS = "SUPER, H"
SEND_KEYS = "SUPER, G"
SEND_FOLLOW_KEYS = "SUPER CTRL, G"
#: Clipboard history from the bar (clipboard.py); Ctrl+Shift is taken.
CLIP_KEYS = "SUPER, V"
#: The canvas, Notes, Morgan, New and Glance: each bound by these, and listed by them on the Keys page (key_list).
CANVAS_KEYS = "SUPER SHIFT, C"
WRITING_KEYS = "SUPER SHIFT, W"
MORGAN_KEYS = "SUPER SHIFT, M"
NEW_KEYS = "SUPER SHIFT, N"
GLANCE_KEYS = "SUPER SHIFT, G"
#: Every bar panel by a key of its own, as Canvas (C), Notes (W), New (N) and Glance (G) were (UX-AUDIT 2.7): Super+Shift
#: and a letter, said in each button's tip and on the Keys page. Calendar is K, its L being the Library's. The names
#: are the CLI's (`--tasks`…).
#: The desktop display, by hand (deskclock.py).
DISPLAY_KEYS = "SUPER CTRL, D"
#: The desktop shown: its widgets over the windows, the wallpaper behind them (desk.py, `show`); again to put it back.
DESK_KEYS = "SUPER SHIFT, D"
PANEL_KEYS = (("tasks", "SUPER SHIFT, T", "Tasks"), ("people", "SUPER SHIFT, P", "People"), ("files", "SUPER SHIFT, L", "The Library"),
              ("calendar", "SUPER SHIFT, K", "The calendar"), ("review", "SUPER SHIFT, R", "The weekly review"),
              ("news", "SUPER SHIFT, E", "The news"))
#: The panels, by the one name every caller uses — a command, a launcher verb, the MCP, the bar — and the Desktop's
#: attribute that holds each. Said once: each caller kept its own mapping, and they drifted.
PANELS = {"calendar": "calendar", "tasks": "tasks", "people": "people", "files": "files_panel", "glance": "glance",
          "archive": "archive", "news": "news", "review": "review", "new": "new", "morgan": "morgan"}
#: Listening to a meeting, on or off.
LISTEN_KEYS = "SUPER ALT, L"
#: What Super+Alt was once bound to — the project jump, its letters, the old way
#: to put everything away — unbound at start, so a crash's leftovers do not stay.
RETIRED = (*(f"SUPER ALT, {chr(c)}" for c in range(ord("A"), ord("Z") + 1)),
           "SUPER ALT, Alt_L", "SUPER ALT, Alt_R", "SUPER ALT, Super_L", "SUPER ALT, Super_R", "SUPER ALT, ESCAPE", "SUPER ALT, SPACE")

class Files(QWebEngineUrlSchemeHandler):
    """The pages' own files and applications' icons, and nothing else — every one a GET, so no request body is ever touched."""

    def __init__(self, desktop, apps: Apps) -> None:
        super().__init__(desktop)
        self.desktop = desktop
        self.apps = apps

    def requestStarted(self, job: QWebEngineUrlRequestJob) -> None:  # noqa: N802 — Qt's name
        url = job.requestUrl()
        # `talaris-ui://icon/?n=<name>`: an application's icon, which a page has no
        # way to read for itself. Names only — the theme lookup, or the path a
        # `.desktop` file gave — never a path a page made up.
        if url.host() == "icon":
            name = QUrlQuery(url).queryItemValue("n", QUrl.ComponentFormattingOption.FullyDecoded)
            data = self.apps.icon_png(name) if name in self.apps.known_icons() else None
            if not data:
                job.fail(QWebEngineUrlRequestJob.Error.UrlNotFound)
                return
            self._reply(job, data, "image/png")
            return
        # `talaris-ui://docicon/?n=<file>`: a pinned page's icon, saved by docs.py
        # when it was pinned — by its file name in that folder, never a path.
        if url.host() == "docicon":
            got = docs.saved_icon(QUrlQuery(url).queryItemValue("n"))
            if not got:
                job.fail(QWebEngineUrlRequestJob.Error.UrlNotFound)
                return
            self._reply(job, got[0], got[1])
            return
        # `talaris-ui://filetype/?ext=<ending>&kind=<kind>`: the icon theme's icon for a kind of file (a Library widget's
        # icon view) — found from the ending as the desktop's file manager would, never a file read.
        if url.host() == "filetype":
            q = QUrlQuery(url)
            data = _filetype_icon(q.queryItemValue("ext")[:12].lower(), q.queryItemValue("kind")[:16])
            if not data:
                job.fail(QWebEngineUrlRequestJob.Error.UrlNotFound)
                return
            self._reply(job, data, "image/png")
            return
        # `talaris-ui://pic/?key=<key>`: a picture a board's Library widget lists (boarddata.SHOWN), made small — only a
        # thing a board is showing, by its key, never a path a page names.
        if url.host() == "pic":
            import boarddata  # noqa: PLC0415
            path = boarddata.SHOWN.get(QUrlQuery(url).queryItemValue("key", QUrl.ComponentFormattingOption.FullyDecoded), "")
            data = _small_picture(path) if path and path.rsplit(".", 1)[-1].lower() in boarddata.PICTURE_TYPES else None
            if not data:
                job.fail(QWebEngineUrlRequestJob.Error.UrlNotFound)
                return
            self._reply(job, data, "image/jpeg")
            return
        # `talaris-ui://thumb/?project=<id>`: what the project's desktop last
        # looked like (thumbs.py), or its wallpaper if it has not been seen.
        if url.host() == "thumb":
            project = QUrlQuery(url).queryItemValue("project")
            one = self.desktop.one_desktop()
            shot = thumbs.path_for(project) if project and not one else ""
            if shot and os.path.isfile(shot):
                with open(shot, "rb") as f:
                    self._reply(job, f.read(), "image/png")
                return
            config = self.desktop.config
            path = wallpaper.for_project(config, project)["path"] if project else wallpaper_current()["path"]
            if not path or not os.path.isfile(path):
                job.fail(QWebEngineUrlRequestJob.Error.UrlNotFound)
                return
            with open(path, "rb") as f:
                self._reply(job, f.read(), mimetypes.guess_type(path)[0] or "image/jpeg")
            return
        # `talaris-ui://clip/?id=<clip>`: a picture from the clipboard's history, unsealed by the core;
        # `&file=<n>`: the clip's nth file, if it is a picture — only a path the clip holds.
        if url.host() == "clip":
            q = QUrlQuery(url)
            cid, n = q.queryItemValue("id"), q.queryItemValue("file")
            got = None
            if re.fullmatch(r"[0-9a-f-]{36}", cid or ""):
                got = clipboard.file_preview(cid, int(n)) if n.isdigit() else clipboard.picture(f"/clipboard/{cid}/picture")
            if not got:
                job.fail(QWebEngineUrlRequestJob.Error.UrlNotFound)
                return
            self._reply(job, got[0], got[1])
            return
        # `talaris-ui://wallpaper/`: the default wallpaper, or `?project=<id>`
        # one project's — a picture Talaris itself is set to show, never a
        # path a page names — for Settings' previews.
        if url.host() == "wallpaper":
            project = QUrlQuery(url).queryItemValue("project")
            config = self.desktop.config
            path = wallpaper.for_project(config, project)["path"] if project else wallpaper_current()["path"]
            # `?display=1`: the desktop display's own picture (deskclock.py), kept among the wallpapers; else the wallpaper.
            own = str((config.get("display") or {}).get("picture") or "") if QUrlQuery(url).queryItemValue("display") else ""
            if own and os.path.isfile(own):
                path = own
            if not path or not os.path.isfile(path):
                job.fail(QWebEngineUrlRequestJob.Error.UrlNotFound)
                return
            with open(path, "rb") as f:
                self._reply(job, f.read(), mimetypes.guess_type(path)[0] or "image/jpeg")
            return
        rel = url.path().lstrip("/") or "drawer.html"
        full = os.path.realpath(os.path.join(UI, rel))
        if not full.startswith(os.path.realpath(UI) + os.sep) or not os.path.isfile(full):
            job.fail(QWebEngineUrlRequestJob.Error.UrlNotFound)
            return
        with open(full, "rb") as f:
            data = f.read()
        # Read again each time a page loads it. Every page shares one process (--process-per-site), which otherwise hands
        # a new page the script another page already has: a window reopened after a change still ran the old one.
        job.setAdditionalResponseHeaders({QByteArray(b"Cache-Control"): [QByteArray(b"no-store")]})
        self._reply(job, data, mimetypes.guess_type(full)[0] or "application/octet-stream")

    @staticmethod
    def _reply(job: QWebEngineUrlRequestJob, data: bytes, mime: str) -> None:
        buf = QBuffer(job)
        buf.setData(QByteArray(data))
        buf.open(QIODevice.OpenModeFlag.ReadOnly)
        job.reply(mime.encode("ascii"), buf)


class Desktop(QObject):
    #: One finger drawn in from an edge of the touchscreen (gestures.py, on its reader's thread): which edge.
    _edge_swiped = Signal(str)
    #: A finger come down on the touchscreen, where (shares of the screen across and down; gestures.py's thread).
    _finger_down = Signal(float, float)
    #: Every finger off the touchscreen (gestures.py's thread).
    _fingers_up = Signal()

    def __init__(self, app: QApplication) -> None:
        super().__init__(app)
        # Made in phases, each needing only what the ones before it made (each says what). The order was held by
        # comments in one 240-line run (spaghetti audit, 2026-12-14); it is the same order, said by these names.
        self._environment()
        self._system()
        self._edges()
        self._panels()
        self._power_and_place()
        self._workspaces()
        self._touch()
        self._open()

    def _environment(self) -> None:
        """The configuration, Home, the web profile every page shares, and the files it serves. Needs nothing."""
        self.config = load_config()

        # An earlier Talaris set follow_mouse to 2 while a panel was out, which
        # kept the pointer from reaching Settings until it was clicked; if one
        # left it so, it goes back to following the pointer.
        if hypr.option("input:follow_mouse") == 2:
            hypr.keyword("input:follow_mouse", "1")
        #: Focus following the mouse as hyprland.conf has it: what the carousel's click-to-focus gives back (0 is the
        #: carousel's own, so one left by an earlier run is taken as following).
        self._follow_mouse = hypr.option("input:follow_mouse") or 1
        self.project = self._home()
        self.followers = Followers(self)
        # The terminal in the same look, and again as the desktop turns light or dark, where the look goes by that.
        # And the files app (luciole.py).
        for app in (ghostty, luciole):
            app.apply(self.config["theme"])
            QApplication.styleHints().colorSchemeChanged.connect(lambda _s, app=app: app.apply(self.config["theme"]))
        # Started before the core had opened its store (it waits for the keyring), Home was asked for
        # and not answered, and stayed a Home with no id: every drawer then said "Core not answering"
        # until another project was gone to. So it is asked again until it is known (`_learn_home`).
        self._home_asked = QTimer(self)
        self._home_asked.setInterval(2000)
        self._home_asked.timeout.connect(self._learn_home)
        if not self.project.get("id"):
            self._home_asked.start()
        profile = QWebEngineProfile("talaris", self)
        profile.setPersistentStoragePath(
            os.path.join((os.environ.get("XDG_DATA_HOME") or "").strip() or os.path.expanduser("~/.local/share"),
                         "talaris", "web")
        )
        self.apps = Apps()
        self.files = Files(self, self.apps)
        profile.installUrlSchemeHandler(SCHEME, self.files)
        # Misspelled words underlined as they are typed (the engine's own checker, with `dictionaries/`); what they
        # might have been is the drawer's menu's, from spelling.py.
        profile.setSpellCheckEnabled(True)
        profile.setSpellCheckLanguages(["en-US"])
        self.profile = profile
        sensor_module.TARGET.update(self.config["touch"])
        set_zoom(self.text_sizes())

    def _system(self) -> None:
        """What the bar shows the state of: the machine (battery, network…), the tray, and Morgan's link. Before
        the bar."""
        self.machine = Machine(self)
        # Before the bar, which shows its icons.
        self.tray = Tray(self)
        # Morgan's stream, before the bar: the bar's button wears its state.
        self.morgan_link = Link(self)
        # Morgan is a companion, installed on its own: its pieces shown only where it is (morgan.installed),
        # looked for again now and then, and known at once when it connects.
        self.morgan_here = morgan_installed()
        self.morgan_link.state.connect(lambda now: self._morgan_found(True) if now != "absent" else None)
        self._morgan_look = QTimer(self)
        self._morgan_look.timeout.connect(lambda: self._morgan_found(morgan_installed()))
        self._morgan_look.start(120_000)
        # A timer or reminder of Morgan's come due: on screen too, not only said.
        self.morgan_link.event.connect(self._morgan_reminder)

    def _edges(self) -> None:
        """The bar, the dim, Hyprland's events and the dock: the edges every panel keeps clear of. Needs the
        system parts."""
        profile = self.profile
        # The bar first: its reserved space is what the drawers keep clear of.
        #: Tucked away for now by a Ctrl-click, until the pointer touches the edge (`tuck`).
        self.tucked = {"bar": False, "dock": False}
        self.panel_keys = PanelKeys(self)
        self.bar = Bar(self.config["bar"], profile, self)
        self.bar.place()
        # The dim behind every panel, the launcher and Settings: one, the same for all (dim.py).
        self.dim = Dim(profile, self)
        self.events = hypr.Events(self)
        self.dock = Dock(self.config["dock"], profile, self, self.apps)
        self.dock.place()

    def _panels(self) -> None:
        """Every panel — the launcher, Morgan's, the calendar, Tasks, People, the Library, Glance, New, Listen,
        the screenshot, notifications, the clipboard, Settings — and the desk. Needs the bar (each tells it of
        its state)."""
        profile = self.profile
        self.launcher = Launcher(profile, self, self.apps)
        self.morgan = Panel(profile, self, self.morgan_link)
        # The calendar: its data in a process of its own, its panel up from the bar's clock.
        self.calendar_service = CalendarService(self)
        # Today's calendar for a project chat's brief (core.py, Bridge.projectChat).
        core.answer_from_calendar(self.calendar_service.today_text, self.calendar_service.find_people,
                                  self.calendar_service.find_cards)
        self.calendar = Calendar(profile, self, self.calendar_service)
        # The live pill says what is coming up (live.py): read again as the calendar is shared.
        self.calendar_service.shared_out.connect(self._calendars_changed)
        # Tasks: projects and lists, up from the bar's Tasks button.
        self.tasks = Tasks(profile, self)
        # People: everyone, grouped by organization, up from the bar's People button.
        self.people = People(profile, self)
        # Files: every project's files, and what Talaris holds for them, up from the bar's Files button.
        self.files_panel = FilesPanel(profile, self)
        # Glance: the current project, all of it, as a list or a graph (Super+Shift+G).
        self.glance = Glance(profile, self)
        # Plugins' windows: a desktop entry, a key, one window each (webapps.py).
        self.webapps = WebApps(self, LAUNCHER)
        self.archive = Archive(profile, self)
        self.news = News(profile, self)
        # The weekly review (review_panel.py): its panel, and the notification that brings it when it opens.
        self.review = Review(profile, self)
        # New: a task, an event, a person, a note or a project, from Super+Shift+N.
        self.new = New(profile, self, self.calendar_service)
        # Listening to a meeting (listen.py): on only when started, and its review, where a draft waits until approved.
        self.listener = Listener(self)
        self.listener.changed.connect(lambda: self.bar.changed())
        # The calendar's Listen button, kept saying whether it is on.
        self.listener.changed.connect(lambda: self.calendar.bridge.listening.emit(self.listener.up))
        self.listen_panel = ListenPanel(profile, self)
        # The meeting page (meeting_panel.py): notes while it is listened to, and whose voice is whose.
        self.meeting = Meeting(profile, self)
        self.listener.changed.connect(self.meeting.tell)
        # A meeting begun (Zoom, Meet, Teams): listening offered (never started by itself); ended, stopping it offered.
        self.meeting_watch = MeetingWatch(self, self.listener)
        # The project carousel: Super+Tab.
        self.jump = Jump(profile, self)
        # Screenshots, on Print: what to take, then the shot to mark up, keep or copy (screenshot.py).
        self.shot = Shot(profile, self)
        # A window focused on another project's desktop slides in as any change of project does (`_slide_toward`).
        hypr.on_focus(self._slide_toward)
        #: Hyprland's own workspace animations while a slide is ours, and when they are put back (`_slide_once`).
        self._slide_kept = None
        self._slide_back = QTimer(self)
        self._slide_back.setSingleShot(True)
        self._slide_back.timeout.connect(self._slide_restore)
        # Notifications: Talaris's own, in place of mako; the bar's bell lists them.
        self.notifications = Notifications(self, profile)
        self.notifications.changed.connect(self.bar.changed)
        self.notifications.changed.connect(self.bar.notifications_changed)
        self.notifications.snoozing.connect(self.bar.snoozing_changed)
        # Logging out, restarting or shutting down held by an app still open (machine.py): said, not to be missed.
        self.machine.waits.connect(lambda title, body: self.notifications.own(title, body, [], None, prominent=True, through=True))
        # Updates (updates.py): Talaris and Morgan kept up to date, here and on the machines Settings names.
        self.updates = Updates(self)
        # Clipboard history, as Notchnik keeps it: watched here, sealed in the core, listed from the bar (Super+V).
        self.clipboard = Clipboard(self)
        self.clipboard.changed.connect(self.bar.clips_changed)
        self.clipboard.arrived.connect(self._clip_arrived)
        self._clip_told = 0
        # Sign-in codes texted to you, onto the clipboard but not into its history (bluebubbles.py; off until switched on).
        self.codes = Codes(self)
        self.codes.found.connect(self._code_came)
        # The empty desktop, under the windows: its right-click menu (the wallpaper).
        self.desk = Desk(profile, self)
        self.desk.place()
        # A full collection, every ten minutes. Talaris's pages sit idle while changing a little (the clock, the bar's
        # readouts, the dock), and Chromium, judging by how busy a page is, never got round to a full one: what they
        # threw away piled up — 50 MB an hour — until the system put it in swap. One collected 338 MB to 201
        # (2026-11-25). All the pages share one heap, so asking in one page collects them all; `gc` is there by the
        # flag set before the application starts (main).
        self._collecting = QTimer(self)
        self._collecting.setInterval(GC_EVERY_MS)
        self._collecting.timeout.connect(lambda: self.desk.view.page().runJavaScript("typeof gc === 'function' && gc()"))
        self._collecting.start()
        # Each project's likeness, for the project menus.
        self.thumbs = thumbs.Thumbs(self)
        self.thumbs.arrived()
        self.voice = Voice(profile, self, self.morgan_link)
        self.osd = Osd(profile, self)
        self.tip = Tip(self)
        self.settings = Settings(profile, self)

    def _power_and_place(self) -> None:
        """Power, brightness, location and the desktop display. Needs notifications (sharing the screen), the
        bar, the calendar and Settings, which each tells."""
        profile = self.profile
        self.power = Power(self)
        self.power.apply()
        # The brightness following the light, where there is a sensor and a backlight (autobright.py; Settings, Power).
        from autobright import AutoBright  # noqa: PLC0415
        self.autobright = AutoBright(self)
        # The screen shared is in use, as a meeting is: no dimming, lock, sleep or desktop display while it is (power.py).
        self.notifications.sharing.changed.connect(
            lambda on: self.power.keep_awake("Sharing the screen", key="sharing") if on else self.power.let_sleep("sharing"))
        self.notifications.sharing.changed.connect(lambda _on: self.followers.tell())
        # Nor is the camera watched then; and Morgan says nothing unasked while notifications are snoozed.
        self.notifications.sharing.changed.connect(lambda on: self.morgan_link.hold_camera("sharing", on))
        self.notifications.snoozing.connect(lambda: self.morgan_link.hush(bool(self.notifications.snooze.by)))
        # Where you are, and what is done with it — all off until Settings, Location says (location.py).
        self.location = Location(self)
        self.location.changed.connect(lambda: self.bar.changed())
        self.location.changed.connect(self.bar.info.place_changed)
        self.location.bar_weather.connect(self.bar.info.forecast_came)
        self.location.forecast_ready.connect(self.bar.popup.bridge.panel.emit)
        self.location.calendar_weather.connect(self.calendar.bridge.weather.emit)
        # The desktop display: a clock over a picture, by hand or after a while idle (deskclock.py).
        self.deskclock = DeskClock(profile, self)
        # Morgan Appliance Mode: the whole screen as Morgan's (appliance.py). Its page is made only as it opens.
        self.appliance = Appliance(profile, self)
        self.appliance.changed.connect(lambda: self.settings.up and self.settings.bridge.state.emit(json.dumps(self.settings.describe())))
        self.location.changed.connect(lambda: self.settings.up and self.settings.bridge.state.emit(json.dumps(self.settings.describe())))

    def _workspaces(self) -> None:
        """The canvas and Notes, the window effects, pins, fullscreen, the corners, turning and displays. Needs
        the panels and notifications."""
        profile = self.profile
        # The canvas and the writing surface: panels from the bar, as the rest.
        self.workspaces = {name: Workspace(name, profile, self) for name in ("canvas", "writing")}
        self.winfx = WindowDraw(profile, self)
        hypr.fade_hidden()
        self.events.reloaded.connect(self._bind)
        # Home's desktop is the ordinary workspaces: the last one of them, to go back to.
        self._ordinary = "1"
        self.events.workspace.connect(self._workspace_changed)
        # Pinned windows carried from desktop to desktop instead, so they take clicks (pins.py).
        self.pins = Pins(self)
        # X's windows piled as they are drawn, so what is on top takes the clicks: Zoom's sharing bar (xstack.py).
        self.xstack = XStack(self)
        # A window fullscreen in front: logged, and the bar brought out over it from the edge (fullscreen.py).
        self.fullscreen = Fullscreen(self)
        # The main thread held for seconds, written down with where it was (stall.py).
        self.stall = Stall(self)
        # The screen's corners, rounded: four small surfaces over everything (corners.py).
        self.corners = Corners(self)
        # Turning with the device, where it can say which way up it is (rotation.py); off until Settings, Look and feel says.
        self.rotation = Rotation(self)
        # A display plugged in: beside the screen or a copy of it, as Settings says; the bar's display button while one is.
        self.displays = Displays(self)
        self.displays.changed.connect(self._displays_changed)
        self.displays.changed.connect(self.notifications.look_at_displays)

    def _touch(self) -> None:
        """Touch, the pen, the carousel's centering and sides, and the on-screen keyboard. Needs the bar, dock
        and turning."""
        # Three fingers across the touchscreen slide the carousel (gestures.py, tiling.py), where there is one.
        import gestures  # noqa: PLC0415
        import tiling  # noqa: PLC0415
        # One finger in from an edge: a hidden dock or bar there brought out, or in the carousel, from a side, the
        # window that way. Heard on the reader's thread, acted on here. (Three fingers across, its first way, also
        # zoomed a browser, which hears every touch too: not used.)
        self._edge_swiped.connect(self._from_edge)
        # And any finger down, off a dock or bar that is out, puts it away, as a click off it does (sensor.py).
        self._finger_down.connect(self._tapped)
        # A dock or bar a finger brought out goes a while after the finger lifts, not after the swipe began.
        self._slide_on_lift = 0
        self._finger_down_at = 0.0
        self._focus_moved_at = 0.0
        self.events.focus.connect(lambda _a: setattr(self, "_focus_moved_at", time.monotonic()))
        self._fingers_up.connect(self._lifted)
        self.gestures = gestures.Gestures(lambda: False, lambda way: None if self.appliance.up else tiling.slide(way), on_edge=self._edge_swiped.emit, on_down=self._finger_down.emit,
                                          on_lift=self._fingers_up.emit)
        # Which end of the pen is near (setup/pen/talaris-pen writes it): the canvas erases with the eraser end.
        self._pen_end = ""
        self._pen_watch = QTimer(self)
        self._pen_watch.timeout.connect(self._pen_end_now)
        if os.path.isdir("/run/talaris-pen"):
            self._pen_watch.start(60)
        # In the carousel, the window with the keys kept in the middle, however it got them (tiling.py).
        self.centering = tiling.Centering(self.events, self.carousel)
        # Its sides: a press on a window at the side brings it over, and does nothing in it (sides.py).
        import sides  # noqa: PLC0415
        self.sides = sides.Sides(self.events, self.carousel, tiling.slide)
        # The bar and the dock take the keys while the pointer is on them: given back as it leaves.
        for it in (self.bar, self.dock):
            sensor_module.Hover(it.view, self.sides.passed)
        self.rotation.apply()
        # The on-screen keyboard, where there is a touchscreen and Squeekboard: up only when a field's button asks.
        self.keyboard = Keyboard(self)
        # Folded already as Talaris starts (the switch, read just above): the keyboard as a tablet's.
        self.keyboard.set_auto(bool(self.rotation.tablet))

    def _open(self) -> None:
        """Open for business: settings from the other machines, the screens watched, the keys bound, and the
        control socket listening. Last, so a command or a key never finds a part not made yet."""
        # Your settings as the machines agree on them, taken now; or, the first anywhere, these sent (prefsync.py).
        QTimer.singleShot(3000, lambda: prefsync.start(self))
        # Wallpapers set before they were copied in: copied in now, once, so they are Talaris's own and travel.
        QTimer.singleShot(5000, self._keep_wallpapers)
        # The screen a new size — turned, or its mode changed: what spans it is placed across it again.
        self._watched_screen = None
        self._watch_screen()
        # A screen plugged in or taken away (HDMI; the built-in one turned off while docked): once they have settled,
        # every surface made again on the screen there is now (`outputs_changed`).
        self._outputs_soon = QTimer(self)
        self._outputs_soon.setSingleShot(True)
        self._outputs_soon.timeout.connect(self.outputs_changed)
        app = QApplication.instance()
        for signal in (app.screenAdded, app.screenRemoved, app.primaryScreenChanged):
            signal.connect(lambda *_: self._outputs_soon.start(1000))
        # What is done through Talaris, kept as Settings says (activity.py); off until turned on.
        self.activity = Activity(self)
        # A document in a program, for Morgan's Musings; off until turned on, by its own switch.
        self.musings = Musings(self)
        self._go_by_desktop()
        self._bind()

        self.control = QLocalServer(self)
        QLocalServer.removeServer(CONTROL)
        self.control.listen(CONTROL)
        self.control.newConnection.connect(self._command)
        self.appliance.resume()
        # The current project's own wallpaper, once hyprpaper (started beside this) is up.
        QTimer.singleShot(4000, lambda: wallpaper.show(self.config, self.project.get("id", "")))

    def _code_came(self, code: str, sender: str) -> None:
        """A sign-in code texted: on the clipboard, kept out of its history, and said."""
        self.clipboard.copy_secret(code)
        log("codes: a texted code put on the clipboard, not its history")
        # On the bar's live pill where that can be seen, and then only listed under the bell, not popped up as well.
        on_pill = self.bar.live.show_code(code, sender)
        self.notifications.own(f"Code copied: {code}", f"From {sender}." if sender else "From a text.", [], lambda _key: None, quiet=on_pill)

    def _home(self) -> dict:
        home = next((p for p in core.projects() if p.get("home")), None)
        return home or {"id": "", "code": "", "name": "Home"}

    def _learn_home(self) -> None:
        """Home, once the core can say which it is, for a desktop still on the Home it could not name; and said to what is out."""
        if self.project.get("id"):
            self._home_asked.stop()
            return
        home = self._home()
        if not home.get("id"):
            return
        self._home_asked.stop()
        was = self.tiling_mode()
        self.project = home
        self._retile(was)
        for w in self.workspaces.values():
            w.bridge.state.emit(json.dumps(w.describe()))
        self.bar.changed()
        self.dock.refresh()
        self.desk.changed()
        self.followers.tell()
        log(f"project: {home.get('name', 'Home')}, once the core could say")
        # Which desktop it is on was looked at as it started, when no project could be looked up: again, now one can.
        # Without it a Talaris started on a project's desktop beside its core said Home there until you went elsewhere (2026-12-29).
        self._go_by_desktop()

    def _go_by_desktop(self) -> None:
        """The project by the desktop it is on, as it starts: a project's own, that one; an ordinary one is Home's last."""
        try:
            active = str(json.loads(hypr.ask("j/activeworkspace")).get("name", ""))
        except (ValueError, OSError):
            active = ""
        if hypr.is_ordinary(active):
            self._ordinary = active
        elif hypr.project_of(active, "") and not self.one_desktop():
            QTimer.singleShot(0, lambda: self._workspace_changed(active))

    def try_cover(self, arg: str) -> None:
        """`cover open`: from black with the opening bowl; `cover close`: to black with the closing one, and back."""
        import cover  # noqa: PLC0415
        import machine  # noqa: PLC0415
        if cover.current is None:
            return
        if arg == "open":
            cover.current.hold()
            QTimer.singleShot(800, lambda: (cover.reveal(), QProcess.startDetached("pw-play", ["--volume", "0.7", machine.OPEN_SOUND])))
        elif arg == "close":
            cover.close()
            QProcess.startDetached("pw-play", ["--volume", "0.7", machine.CLOSE_SOUND])
            QTimer.singleShot(5500, cover.reveal)

    def _clip_arrived(self, kind: str, machine: str) -> None:
        """A copy from another computer on the clipboard: said in passing, the last such put away. Never its words, which
        may be a password; and as the Clipboard's, to be muted by itself."""
        if self._clip_told:
            self.notifications._gone(self._clip_told)
        self._clip_told = self.notifications.own(f"Copied from {machine or 'another computer'}", f"{'Picture' if kind == 'image' else 'Text'}, ready to paste",
                                                 [("default", "History")], lambda _k: self.bar.toggle_popup("clipboard"), app="Clipboard", passing=True)

    def _calendars_changed(self) -> None:
        """The calendars read again, or one switched on or off: the bar and both boards' widgets follow the calendar."""
        self.bar.live.events_changed()
        self.desk.data.calendars_changed()
        if self.deskclock.up:
            self.deskclock.data.calendars_changed()

    def synced(self, what: str = "") -> None:
        """Changes came from another machine: each panel and drawer, as a panel or a window, told (`talarisSynced`), with
        what they were (the core's sync-folder.ts: `canvas:<id>`, or a kind such as `e:`), so a page reads again only
        what it shows."""
        self._calendars_changed()
        self.bar.info.tasks_changed()
        if "news:" in what:
            self.news.share()
        for p in self.overlays():
            for view in (getattr(p, "_view", None), getattr(p, "view", None), getattr(p, "window", None)):
                page = getattr(view, "page", None) if view is not None else None
                if callable(page):
                    view.page().runJavaScript(f"window.talarisSynced && talarisSynced({json.dumps(what)})")

    def overlays(self) -> list:
        """What opens from the bar, as a panel or a window: Morgan, the calendar, the canvas, the writing surface."""
        # Asked only once the Desktop is made (a command, a page, a change of settings or screens): every one is there.
        return [self.morgan, self.calendar, self.tasks, self.people, self.files_panel, self.glance, self.archive, self.news, self.review,
                self.listen_panel, self.meeting, self.new, self.jump, self.shot, *self.workspaces.values()]

    #: How far the dock's panel stops short of the space it reserves (dock.html:
    #: a 44px panel and a 3px margin in a 50px surface). The gap on the dock's
    #: edge is that much less, so the space you see is the same on every side.
    DOCK_SHORT = 3

    def motion(self, who: str = "") -> dict:
        """
        How the launcher, Morgan and Settings come and go: as windows do, or —
        for the launcher and Morgan, if Settings says so — as the drawers do.
        """
        if who and self.config.get("overlays", {}).get(who) == "drawers":
            theme = self.config["theme"]
            return {"motion": theme.get("motion", "slide"), "speed": theme.get("motionSpeed", "normal")}
        win = self.config["windows"]
        return {"motion": win.get("motion", "pop"), "speed": win.get("speed", "normal")}

    def window_motion(self) -> None:
        """
        How windows open, close and move, as Settings says — Hyprland's own
        animations, set at runtime like the borders, with the pages' curves
        (in quick and settling, out accelerating). Draw has no window form:
        the compositor animates a window, it cannot draw round one.
        """
        win = self.config["windows"]
        motion = win.get("motion", "pop")
        # Hyprland's speeds are tenths of a second; the pages' factors, applied.
        factor = pace(win.get("speed", "normal"))
        ds = lambda base: f"{max(.5, base * factor):.2f}"  # noqa: E731
        hypr.keyword("bezier", "talarisIn,0.2,0.8,0.2,1")
        hypr.keyword("bezier", "talarisOut,0.5,0,0.9,0.4")
        style = {"slide": "slide", "pop": "popin 87%"}.get(motion, "")
        moving = motion != "none"
        opening = motion in ("slide", "pop")
        # Hiding and showing a window fade it (hypr.hide), at the set speed.
        hypr.fades(round(240 * factor) if moving else 0, round(270 * factor))
        if motion == "draw":
            # Drawn over by winfx.py: Hyprland only fades the window, in late
            # and slowly, so it fills in as the lines finish, as a drawer does.
            hypr.keyword("bezier", "talarisLate,0.75,0,0.85,0.7")
            hypr.keyword("animation", f"windows,1,{ds(4.5)},talarisIn")
            hypr.keyword("animation", "windowsIn,0")
            hypr.keyword("animation", "windowsOut,0")
            hypr.keyword("animation", f"windowsMove,1,{ds(4.5)},talarisIn")
            hypr.keyword("animation", f"fadeIn,1,{ds(9)},talarisLate")
            hypr.keyword("animation", f"fadeOut,1,{ds(7)},talarisOut")
            return
        hypr.keyword("animation", f"windows,{int(moving)},{ds(4.5)},talarisIn" + (f",{style}" if style else ""))
        hypr.keyword("animation", f"windowsIn,{int(opening)},{ds(4.5)},talarisIn" + (f",{style}" if style else ""))
        hypr.keyword("animation", f"windowsOut,{int(opening)},{ds(3)},talarisOut" + (f",{style}" if style else ""))
        hypr.keyword("animation", f"windowsMove,{int(moving)},{ds(4.5)},talarisIn")
        # Fading goes with everything but none: the whole of "fade", and under the others.
        hypr.keyword("animation", f"fadeIn,{int(moving)},{ds(2.5)},talarisIn")
        hypr.keyword("animation", f"fadeOut,{int(moving)},{ds(2)},talarisOut")

    def solid_windows(self, before: list | None = None) -> None:
        """
        Applications whose windows are always drawn solid (Settings, Windows:
        Always solid) — whatever hyprland.conf says of windows not in use. A
        sharing bar that never takes focus would otherwise stay see-through.
        Runtime rules, so hyprland.conf is untouched; one taken away cannot be
        taken back while Hyprland runs, so Hyprland reads its own file again,
        and `_bind` puts Talaris's back.
        """
        now = [c for c in self.config["windows"].get("solid", []) if isinstance(c, str) and c]
        if before is not None and set(before) - set(now):
            hypr.ask("/reload")
            return
        added = [cls for cls in now if before is None or cls not in before]
        for cls in added:
            hypr.keyword("windowrule", f"match:class ^({re.escape(cls)})$, opaque on")
        # A rule is read as a window opens: those open already are told directly.
        for w in hypr.windows()["windows"]:
            if w["class"] in added:
                hypr.ask(f"/dispatch setprop address:{w['address']} opaque 1")

    def _pen_end_now(self) -> None:
        """The pen's end, as the helper last said: a change told to the canvas, as a panel and as a window."""
        try:
            end = open("/run/talaris-pen/end").read().strip()
        except OSError:
            return
        if end == self._pen_end:
            return
        self._pen_end = end
        ws = self.workspaces.get("canvas")
        for view in (getattr(ws, "view", None), getattr(ws, "window", None)):
            if view is not None and callable(getattr(view, "page", None)):
                view.page().runJavaScript(f"window.talarisPenEnd && talarisPenEnd({json.dumps(end)})")

    def _lifted(self) -> None:
        """Every finger off the glass: a dock or bar out by a finger counts its time from now; a side swipe goes."""
        self.dock.hider.lifted()
        self.bar.hider.lifted()
        way, self._slide_on_lift = self._slide_on_lift, 0
        # A swipe begun on the next window's sliver at the edge: the touch gave that window the keys already (as a
        # tap does), and going on from it went past the strip's end and back (2026-11-15). Then only centering.
        if way and self._focus_moved_at >= self._finger_down_at - 0.3:
            way = 0
        if way:
            import tiling  # noqa: PLC0415
            QTimer.singleShot(80, lambda: tiling.slide(way))

    def _tapped(self, across: float, down: float) -> None:
        """A finger down somewhere: off the dock or the bar while either is out, it goes (sensor.py, `tapped_at`)."""
        if self.appliance.up:
            self.appliance.darkness.wake()
        self._finger_down_at = time.monotonic()
        try:
            mon = next(iter(json.loads(hypr.ask("j/monitors") or "[]")), None)
        except ValueError:
            return
        if not mon:
            return
        w, h = hypr.seen_size(mon)
        x, y = mon.get("x", 0) + across * w, mon.get("y", 0) + down * h
        self.dock.hider.tapped_at(x, y)
        self.bar.hider.tapped_at(x, y)

    def _from_edge(self, edge: str) -> None:
        """
        A finger in from an edge: the dock or the bar there, if it hides itself, brought out (sensor.py, `swiped`).
        In the carousel, in from a side (where neither is) goes to the window that way: from the right, the next.
        """
        if self.appliance.up:
            return  # every touch is its page's
        if edge in ("left", "right") and self.carousel() and not any(it.edge == edge for it in (self.dock, self.bar)):
            log(f"gestures: in from the {edge} edge: the {'next' if edge == 'right' else 'previous'} window")
            # Gone to once the finger lifts: Hyprland gives the keys back to the window under the pointer as a touch
            # ends, and went to mid-swipe, the window gone to lost them a moment later — the strip bounced back.
            self._slide_on_lift = 1 if edge == "right" else -1
            return
        for it in (self.dock, self.bar):
            if it.edge == edge and it.hider.on:
                log(f"gestures: in from the {edge} edge: the {'dock' if it is self.dock else 'bar'} out")
                it.hider.swiped()
                return

    def hold_spaces(self) -> None:
        """
        In the carousel, a spacer reserving the gap at each edge the bar or the dock does not hold (spacers.py): the
        sides, and the bar's or the dock's edge while it hides or is not there. None in Tiles.
        """
        import spacers  # noqa: PLC0415
        # Asked before the desk is made too (the dock's first listing).
        if getattr(self, "desk", None) is not None:
            self.desk.edges_changed()
        if not self.carousel():
            spacers.hold({})
            return
        gap = round(int(self.config["windows"]["gap"]) / QT_SCALE)
        holds = {}
        # First asked by the dock's first listing (`_edges`, the bar made before it), then once open (`_bind`).
        holds[self.bar.edge] = not self.hides("bar")
        holds[self.dock.edge] = bool(self.config["dock"].get("enabled", True)) and not self.hides("dock") and not self.dock.empty
        spacers.hold({edge: 0 if holds.get(edge) else gap for edge in ("top", "bottom", "left", "right")})

    def one_desktop(self) -> bool:
        """
        Projects on one desktop (Settings, Look and feel, "Projects"; DESIGN, *One desktop*): a project is chosen, not gone
        to. The panels, New, the dock's pins and the wallpaper follow the choice; every window stays where it is,
        laid out as the carousel.
        """
        return self.config.get("projects", {}).get("desktops") == "one"

    def tiling_mode(self, project_id: str | None = None) -> str:
        """
        Tiles or Carousel for a project (the one in front, unless named): its own, if it has one (Settings, Windows,
        "This project"), else the machine's. Hyprland lays out every desktop one way at a time, so the layout is set
        again as each project is gone to (`go_to_project`).
        """
        if self.one_desktop():
            return "carousel"
        win = self.config["windows"]
        pid = self.project.get("id", "") if project_id is None else project_id
        return win.get("tilingIn", {}).get(pid) or win.get("tiling", "tiles")

    def _desktops_changed(self) -> None:
        """
        Projects on one desktop now, or on their own again. To one: every project's windows gathered onto the
        desktop you are on, laid out as the carousel. Back: they stay where they are, and the project you have
        chosen is gone to — its desktop, empty the first time, as any project's is.
        """
        if self.one_desktop():
            here = str(json.loads(hypr.ask("j/activeworkspace") or "{}").get("name", ""))
            if not hypr.is_ordinary(here):
                here = self._ordinary
                hypr.ask(f"/dispatch workspace {hypr.target(here)}")
            now = hypr.windows()
            names = {w["id"]: w["name"] for w in now["workspaces"]}
            for w in now["windows"]:
                name = names.get(w["workspace"], "")
                if not w["hidden"] and name and not hypr.is_special(name) and not hypr.is_ordinary(name):
                    hypr.carry(w["address"], hypr.target(here))
        else:
            self.go_to_project(self.project.get("id", ""))
        self.style_compositor()
        self.bar.place()
        self.dock.place()
        self.dock.refresh()
        self.bar.changed()
        log(f"projects: {'one desktop' if self.one_desktop() else 'own desktops'}")

    def carousel(self) -> bool:
        """Whether the project in front lays its windows out as the carousel (tiling.py), and can."""
        import tiling  # noqa: PLC0415
        return self.tiling_mode() == "carousel" and tiling.available()

    def _retile(self, was: str) -> None:
        """The layout, the gaps and the space the bar and the dock hold, set again when the project in front lays out differently."""
        if self.tiling_mode() == was:
            return
        self.style_compositor()
        self.bar.place()
        self.dock.place()
        self.centering.soon()
        log(f"tiling: {self.tiling_mode()} in {self.project.get('name', 'Home')}")

    def _carousel_clicks(self) -> None:
        """
        While the carousel is shown, a window takes the keys by a click, never by the pointer passing over it
        (follow_mouse 0: the pointer still reaches whatever it is over, a panel's scrolling included — unlike 2,
        which kept it from layer surfaces until clicked). Elsewhere, focus follows the mouse as hyprland.conf says.
        """
        if self.carousel():
            hypr.keyword("input:follow_mouse", "0")
        else:
            hypr.keyword("input:follow_mouse", str(self._follow_mouse))
        # First reached from `_bind`, in `_open`: the sides are made by then (`_touch`).
        self.sides.soon()

    def edge_gap(self, which: str) -> int:
        """
        In the carousel, the space the bar or the dock reserves beyond itself (Qt's units): the windows' gap from it,
        which the scrolling layout keeps clear where it does not keep Hyprland's gaps (tiling.py). None in Tiles.
        """
        if not self.carousel():
            return 0
        gap = int(self.config["windows"]["gap"])
        if which == "dock":
            gap = max(0, gap - to_compositor(self.DOCK_SHORT))
        return round(gap / QT_SCALE)

    def in_zen(self) -> bool:
        """Whether a page or a canvas is in zen, its panel up or its window open: an autohiding bar or dock stays away."""
        return any(w.zen and (w.up or (w.window is not None and w.window.isVisible())) for w in self.workspaces.values())

    def zen_changed(self) -> None:
        """Zen begun: a bar or dock out from its edge goes at once."""
        if self.in_zen():
            for it in (self.bar, self.dock):
                it.hider.withdraw()

    def hides(self, which: str) -> bool:
        """Whether the bar or the dock is away until its edge is touched: set to by Settings, or tucked for now."""
        return bool(self.config[which].get("autohide")) or self.tucked[which]

    def tuck(self, which: str, on: bool) -> bool:
        """
        The bar or the dock tucked away for now (a Ctrl-click on it), or back
        (its edge touched): away as if set to hide, until then. Settings is not
        changed, and a restart brings it back. Says whether anything changed.
        """
        if on == self.tucked[which] or (on and self.config[which].get("autohide")):
            return False
        self.tucked[which] = on
        it = self.bar if which == "bar" else self.dock
        it.place()
        # Pressed at the edge, the pointer is on it already: the edge brings it back only once the pointer has left.
        if on:
            it.hider.sensor.disarm_if_under_pointer()
        self.style_compositor()
        return True

    def style_compositor(self, all_active: bool = False) -> None:
        """
        What Hyprland draws round the windows, made to match Talaris: the
        borders in the theme's accent, and the same space on every side.
        Runtime keywords, so hyprland.conf is untouched; a reload puts its own
        values back, and `_bind` runs this again when it does.

        `all_active`: every window's border as the one in use has it — while a
        screenshot is taken (screenshot.ActiveLook), so that what is in it
        looks as it does while it is being used.
        """
        theme = self.config["theme"]
        accent = theme["accent"].lstrip("#")
        line = colors("light" if theme.get("mode") == "light" else "dark")["line"].lstrip("#")
        win = self.config["windows"]
        outline = win.get("outline", "focus")
        # The outline, as Settings says: the focused window's in the accent and
        # the rest a line, all one or the other, or none (no border at all).
        hypr.keyword("general:border_size", "0" if outline == "none" else str(int(win.get("border", 2))))
        hypr.keyword("general:col.active_border", f"rgba({line}aa)" if outline == "line" else f"rgba({accent}ee)")
        active = f"rgba({line}aa)" if outline == "line" else f"rgba({accent}ee)"
        hypr.keyword("general:col.inactive_border", active if all_active else f"rgba({accent}ee)" if outline == "accent" else f"rgba({line}aa)")
        self.window_motion()
        # How windows are laid out on this machine: Tiles or Carousel (tiling.py). Before the gaps: the scrolling
        # layout takes the gaps round the screen only when they are set after it.
        import tiling  # noqa: PLC0415
        tiling.apply(self.tiling_mode())
        gap = int(self.config["windows"]["gap"])
        sides = {"top": gap, "right": gap, "bottom": gap, "left": gap}
        # A floating bar's margin on the side away from its edge is the space
        # between it and the windows: the window gap on that side.
        bar = self.config["bar"]
        if bar_floats(bar) and not self.hides("bar"):
            sides[self.bar.edge] = zoom(bar_margins(bar)["bottom" if self.bar.edge == "top" else "top"], "bar")
        # Only a dock that reserves its edge stops short of it.
        dock = self.config["dock"]
        if dock.get("enabled", True) and not self.hides("dock"):
            sides[self.dock.edge] = max(0, gap - to_compositor(self.DOCK_SHORT))
        # Commas: at runtime Hyprland reads "10 10 7 10" as one number and the
        # rest is lost; written with commas it takes all four sides.
        # Between two windows Hyprland leaves its inner gap on each side, so the
        # space seen is twice the number: the setting is the space seen.
        hypr.keyword("general:gaps_in", str(round(int(self.config["windows"].get("between", 10)) / 2)))
        # In the carousel the bar and the dock hold the space round the windows (`edge_gap`), and spacers the edges
        # neither holds (`hold_spaces`): no gaps of Hyprland's.
        if self.carousel():
            hypr.keyword("general:gaps_out", "0,0,0,0")
        else:
            hypr.keyword("general:gaps_out", f"{sides['top']},{sides['right']},{sides['bottom']},{sides['left']}")
        self.gaps = sides
        self.hold_spaces()
        self._carousel_clicks()

    def _bind(self) -> None:
        """Compositor binds, so the way back works whatever is covering the screen."""
        away.rebind()
        self.style_compositor()
        self.solid_windows()
        for name, keys in (("canvas", CANVAS_KEYS), ("writing", WRITING_KEYS)):
            hypr.bind(keys, f"{LAUNCHER} --toggle {name}")
        # The forms these were bound as before, gone if a crash left them.
        for keys in ("SUPER, Alt_L", "SUPER, Alt_R", "ALT, Super_L", "ALT, Super_R", *RETIRED):
            hypr.unbind(keys)
        # Super+Tab: the projects, most recent first; again while it is out, the next one.
        hypr.bind(PROJECTS_KEYS, f"{LAUNCHER} --projects")
        hypr.bind(FILE_ALL_KEYS, f"{LAUNCHER} --file-all")
        hypr.bind(HIDE_KEYS, f"{LAUNCHER} --hide-window")
        hypr.bind(SEND_KEYS, f"{LAUNCHER} --send-window")
        hypr.bind(SEND_FOLLOW_KEYS, f"{LAUNCHER} --send-window follow")
        hypr.bind(self.config["launcher"]["keys"], f"{LAUNCHER} --launcher")
        if self.morgan_here:
            hypr.bind(MORGAN_KEYS, f"{LAUNCHER} --morgan")
        else:
            hypr.unbind(MORGAN_KEYS)
        # Listening to a meeting, on or off: after the retired Super+Alt keys are let go of, of which this is one.
        hypr.bind(LISTEN_KEYS, f"{LAUNCHER} --listen")
        hypr.bind(NEW_KEYS, f"{LAUNCHER} --new")
        hypr.bind(GLANCE_KEYS, f"{LAUNCHER} --glance")
        hypr.bind(DISPLAY_KEYS, f"{LAUNCHER} --display")
        hypr.bind(DESK_KEYS, f"{LAUNCHER} --desk show")
        for name, keys, _ in PANEL_KEYS:
            hypr.bind(keys, f"{LAUNCHER} --{name}")
        hypr.bind(CLIP_KEYS, f"{LAUNCHER} --popup clipboard")
        # Print: Talaris's screenshots, in place of whatever the key did before (a config reload puts that back; this runs again then).
        # Hyprland matches a pressed key's name in any case, but takes a bind away only as it was spelled: hyprland.conf's
        # PRINT is let go of too, or both would run.
        hypr.unbind(", PRINT")
        hypr.bind(SHOT_KEYS, f"{LAUNCHER} --screenshot")
        # The lid, for when Talaris holds it (power.py); on the lock screen too.
        hypr.bind(", switch:on:Lid Switch", f"{LAUNCHER} --lid closed", flags="l")
        hypr.bind(", switch:off:Lid Switch", f"{LAUNCHER} --lid open", flags="l")
        self.osd.bind(LAUNCHER)
        # The closing keys, while a panel is out (panelkeys.py).
        self.panel_keys.rebind()
        self.appliance.rebind()
        # A reload dropped plugins' window keys too.
        self.webapps.rebind()

    def leave(self, code: int = 0) -> None:
        """
        Gone, at once: the keys given back, and the process ended — not by
        QApplication.quit, which closes every window first, and so the GL each
        web view draws with while the views still stand: QtWebEngine aborts
        ("Failed to restore OpenGL context after clean-up") and every stop of a
        process that had run a while dumped core. Everything else is kept as it
        changes; nothing is left to tear down.
        """
        try:
            self.unbind()
        except Exception as e:  # noqa: BLE001 — leaving regardless
            log(f"leaving: keys not given back ({e})")
        # The night light taken off: Talaris gone, the screen is not left tinted by it.
        self.location.stop()
        log("down")
        sys.stdout.flush()
        sys.stderr.flush()
        os._exit(code)

    def unbind(self) -> None:
        hypr.unbind_all()
        self.panel_keys.leave()
        self.osd.unbind()
        self.rotation.leave()
        self.webapps.unbind()
        self.power.stop()
        self.tray.stop()
        self.notifications.stop()
        self.clipboard.stop()
        self.machine.stop()
        self.calendar_service.stop()

    # ---------------------------------------------------------------- settings

    def touch_targets(self) -> None:
        """Every edge sensor, made again at the size Settings gives."""
        sensor_module.TARGET.update(self.config["touch"])
        for s in [self.bar.hider.sensor, self.dock.hider.sensor]:
            if s.up:
                s.show()

    def text_sizes(self) -> dict:
        """Each area's text size: its own if set, else the one size there was before areas."""
        every = self.config["theme"].get("fontSize", "medium")
        return {area: self.config.get("text", {}).get(area, every) for area in AREAS}

    def every_surface(self) -> list:
        """Everything that draws a page and wears the theme."""
        return [self.bar, self.bar.popup, self.dock, self.launcher, self.morgan, self.voice,
                self.osd, self.settings, self.desk, *([self.keyboard.strip] if self.keyboard.strip else []), *self.overlays()]

    def _displays_changed(self) -> None:
        """The bar's display button, and its popup if it is out, told what is plugged in now."""
        self.bar.changed()
        if self.bar.popup.kind == "display":
            self.bar.popup.bridge.state.emit(json.dumps(self.bar.popup.describe()))

    def _watch_screen(self) -> None:
        """The primary screen's size followed — the one there is now, not the one there was at start."""
        screen = QApplication.primaryScreen()
        if screen is None or screen is self._watched_screen:
            return
        self._watched_screen = screen
        screen.geometryChanged.connect(lambda _g: QTimer.singleShot(150, self.screen_changed))

    def outputs_changed(self) -> None:
        """Screens come or gone: every surface that was up made again on the screen there is, and placed across it."""
        screens = QApplication.screens()
        names = ", ".join(s.name() or "?" for s in screens)
        if not screens or (len(screens) == 1 and not screens[0].name()):
            # Only Qt's placeholder: nothing to draw on yet; asked again when a screen comes.
            log("screen: none for now")
            return
        self._watch_screen()
        made = layershell.rescreen()
        self.screen_changed()
        self.desk.place()
        self.corners.apply()
        self.hold_spaces()
        log(f"screen: the screens are {names}; {made} surfaces made again on {QApplication.primaryScreen().name()}")

    def screen_changed(self) -> None:
        """The screen is another shape: the bar and the dock, which span it, placed again, and what was open over it put away."""
        self.bar.close_popup()
        self.bar.place()
        self.bar.changed()
        self.dock.place()
        self.appliance.placed()
        log("screen: placed again at its new size")

    def change_config(self, patch: dict, *, remembered: bool = False) -> str:
        """
        The one way the configuration changes — Settings, the dock's menus, a wallpaper chosen: `patch` laid over each
        section it names, checked, kept, and the screen made to match. `remembered`: state kept in the file (a last
        fix, which way the screen was turned), not a setting — kept, unchecked and with nothing moved for it, since
        what keeps it has done its own moving. Why it cannot be, or empty.
        """
        before = self.config
        after, error = settings_module.merged(before, patch, check=not remembered)
        if error:
            log(f"settings: not changed — {error}")
            return error
        save_config(after)
        if remembered:
            self.config = after
        else:
            self.reconfigure(before, after)
        return ""

    def reconfigure(self, before: dict, after: dict) -> None:
        """Make the screen match a new configuration, moving only what changed."""
        self.config = after
        if after.get("activity") != before.get("activity"):
            self.activity.tell_core()
        if after.get("location") != before.get("location"):
            self.location.configured()
        if after.get("screen") != before.get("screen"):
            self.corners.apply()
            self.rotation.apply()
            self.displays.apply()
        if after.get("display") != before.get("display"):
            self.deskclock.configured()
        if after.get("clipboard") != before.get("clipboard"):
            self.clipboard.apply()
            if after.get("clipboard", {}).get("keep") != before.get("clipboard", {}).get("keep"):
                core.call("PUT", "/clipboard/keep", json.dumps({"keep": self.clipboard.keep()}))
        if after.get("notifications") != before.get("notifications") or after["theme"] != before["theme"]:
            self.notifications.toasts._tell()
            self.notifications.configured()
        # What is on the bar and in what order (Settings, Bar; a drag along it; a right-click): its page draws
        # that itself, so the bar is told, not put on the screen again — which made it flash at every drag.
        in_place = ("order", "hidden", "shown", "badge", "newsBadge", "newsCounts", "weatherShows", "reviewShows", "reviewBadge", "todayBadge", "todayCounts", "appsShow", "trayFold", "pills", "spread", "between", "zone", "count", "words")
        if any(after["bar"].get(k) != before["bar"].get(k) for k in after["bar"].keys() | before["bar"].keys() if k not in in_place):
            self.bar.edge = after["bar"]["edge"]
            self.bar.place()
        elif after["bar"] != before["bar"]:
            self.bar.changed()
        if after["bar"] != before["bar"] or after.get("projects") != before.get("projects"):
            self.news.configured()
        if after["bar"] != before["bar"]:
            self.bar.info.configured()
            # The open applications put on the bar, or taken off it: the dock's to say.
            if ("apps" in after["bar"].get("shown", [])) != ("apps" in before["bar"].get("shown", [])) or after["bar"].get("appsShow") != before["bar"].get("appsShow"):
                self.dock.refresh()
            # The tray as Settings now has it (on, off, which icons): said again, not
            # left as it was until an icon next changes.
            if any(after["bar"].get(k) != before["bar"].get(k) for k in ("tray", "trayHidden", "trayFold")):
                self.bar.tray_changed()
        # What is on the dock and how each answers (its menus, a drag): listed again, not put on the screen again.
        kept = ("pinned", "pinnedIn", "docs", "stays", "brings", "order", "clicks", "elsewhere")
        if any(after["dock"].get(k) != before["dock"].get(k) for k in after["dock"].keys() | before["dock"].keys() if k not in kept):
            self.dock.edge = after["dock"]["edge"]
            self.dock.place()
        elif after["dock"] != before["dock"]:
            self.dock.refresh()
        # Tiles or Carousel, or the gap: the space the bar and the dock hold back changes with them (`edge_gap`).
        if after.get("projects") != before.get("projects"):
            self._desktops_changed()
        if any(after["windows"].get(k) != before["windows"].get(k) for k in ("tiling", "tilingIn", "gap")):
            self.bar.place()
            self.dock.place()
            self.centering.soon()
        changed = set_zoom(self.text_sizes())
        if "bar" in changed:
            self.bar.place()
        if "morgan" in changed and self.morgan.up:
            self.morgan.file_away()
            self.morgan.open()
        if "interface" in changed:
            # Larger or smaller text: everything with a fixed size is made again.
            self.bar.close_popup()
            self.dock.menu.close()
            if self.settings.up:
                self.settings.surface.placement = None
                self.settings.up = False
                self.settings.open()
        self.style_compositor()
        self.followers.tell()
        if after["windows"].get("solid", []) != before["windows"].get("solid", []):
            self.solid_windows(before["windows"].get("solid", []))
        if after["panels"] != before["panels"] or changed & {"interface", "writing", "canvas"}:
            # How the canvas and the writing surface look, and their text: told again.
            for w in self.workspaces.values():
                w.bridge.state.emit(json.dumps(w.describe()))
        if after.get("calendar") != before.get("calendar"):
            # Which calendars show: the calendar's page draws again with them.
            self.calendar.bridge.state.emit(json.dumps(self.calendar.describe()))
            # And their reminders: off for those hidden or muted.
            self.calendar_service.quiet()
            self._calendars_changed()
            # One shown again was left out of what this machine shared: read and shared with it.
            if after.get("calendar", {}).get("hidden") != before.get("calendar", {}).get("hidden"):
                self.calendar_service.mirror()
        if after["power"] != before["power"]:
            self.power.apply()
            self.autobright.apply()
        if after["theme"] != before["theme"]:
            # The on-screen keyboard dressed again in the new look (keyboard.py).
            self.keyboard.theme()
            # And the terminal (ghostty.py) and the files app (luciole.py).
            ghostty.apply(after["theme"])
            luciole.apply(after["theme"])
        if after["touch"] != before["touch"]:
            self.touch_targets()
        if after["launcher"]["keys"] != before["launcher"]["keys"]:
            hypr.unbind(before["launcher"]["keys"])
            hypr.bind(after["launcher"]["keys"], f"{LAUNCHER} --launcher")
        # Every surface hears its state again, which carries the theme.
        for surface in self.every_surface():
            surface.bridge.state.emit(json.dumps(surface.describe()))
        log("settings: applied")

    def key_list(self) -> list[dict]:
        """Talaris's keys, as the Keys page lists them."""
        # Said from the keys each is bound by, so the page cannot list a key that does something else.
        names = {"SUPER": "Super", "ALT": "Alt", "CTRL": "Ctrl", "SHIFT": "Shift", "ESCAPE": "Escape", "TAB": "Tab",
                 "PRINT": "Print Screen", "SPACE": "Space"}

        def nice(keys: str) -> str:
            mods, _, key = keys.partition(",")
            return " + ".join(names.get(w.upper(), w.capitalize() if len(w) > 1 else w) for w in [*mods.split(), key.strip()] if w)

        return [
            {"keys": nice(self.config["launcher"]["keys"]), "does": "Find anything, or ask" if self.morgan_here else "Find anything"},
            *([{"keys": nice(MORGAN_KEYS), "does": "Morgan's conversation"}] if self.morgan_here else []),
            {"keys": nice(NEW_KEYS), "does": "New: a task, an event, a person, a note, a project"},
            {"keys": nice(GLANCE_KEYS), "does": "Glance: this project, all of it"},
            {"keys": nice(CLIP_KEYS), "does": "Clipboard history"},
            {"keys": nice(SHOT_KEYS), "does": "A screenshot: a region, scrolling, a window, or the whole screen"},
            {"keys": nice(CANVAS_KEYS), "does": "The canvas"},
            {"keys": nice(WRITING_KEYS), "does": "Notes"},
            *({"keys": nice(keys), "does": does} for _, keys, does in PANEL_KEYS),
            {"keys": nice(LISTEN_KEYS), "does": "Listen to a meeting, or stop"},
            {"keys": nice(DESK_KEYS), "does": "Show the desktop and its widgets (again to go back)"},
            {"keys": nice(DISPLAY_KEYS), "does": "The desktop display"},
            {"keys": nice(PROJECTS_KEYS), "does": "The projects, to go to one (again for the next; Space, Home)"},
            {"keys": "Esc", "does": "Put away the panel in front; so does your key for closing a window, while one is out"},
            {"keys": nice(FILE_ALL_KEYS), "does": "Put everything away; a fullscreen window back in its place"},
            {"keys": nice(HIDE_KEYS), "does": "Hide this window; its dock item brings it back"},
            {"keys": nice(SEND_KEYS), "does": "Send this window to a project"},
            {"keys": nice(SEND_FOLLOW_KEYS), "does": "Send this window to a project, and go with it"},
            {"keys": "Volume, mute, brightness", "does": "Change it, and show the level"},
        ]

    # ---------------------------------------------------------------- what the launcher asks

    def say_where(self, found: dict) -> None:
        """Where you are now, said: the bar's project name flashed — or, with the bar off, the OSD's note."""
        if self.config["bar"].get("enabled", True):
            self.bar.went()
        else:
            self.osd.announce(found.get("name", ""), found.get("code", ""))

    def workspace_for(self, project_id: str) -> str:
        """A project's desktop as a dispatcher names it: Home's, the ordinary one last used; any other, by its id."""
        if project_id == self._home().get("id", ""):
            return hypr.target(self._ordinary)
        return hypr.target(project_id)

    def _morgan_found(self, here: bool) -> None:
        """Morgan installed, or gone: every page told, and its key bound or let go."""
        here = here and not os.environ.get("TALARIS_NO_MORGAN")
        if here == self.morgan_here:
            return
        self.morgan_here = here
        log(f"morgan: {'installed' if here else 'not installed'}; its pieces {'shown' if here else 'hidden'}")
        # Never while the Desktop is made: Morgan is found by its stream's first reading or by a timer, both heard
        # once the event loop runs.
        self._bind()
        self.bar.changed()
        for panel in (self.launcher, self.settings, *self.overlays()):
            if getattr(panel, "up", False):
                panel.bridge.state.emit(json.dumps(panel.describe()))

    def go_to_project(self, project_id: str, move: bool = True, announce: bool = False) -> None:
        """
        The current project changes: the bar says so, the canvas and the
        writing surface open on it, the dock shows its pins, the wallpaper its
        own — and (`move`) the screen goes to its desktop.

        **A project is a desktop** (DESIGN, *Workspace*): Hyprland's workspace
        named by its id, empty the first time it is gone to. **Home is the
        ordinary ones** — the numbered workspaces (or named by you), where the windows of no
        project in particular live — and going Home is going back to the last
        of those. Going to a workspace by other means (its keys, the dock)
        makes its project current in turn (`_workspace_changed`).
        """
        found = next((p for p in core.projects() if p.get("id") == project_id), None)
        if not found:
            return
        if move and not self.one_desktop():
            # Slid in from its side of the carousel's ring, as every change of project is (`_slide_toward`).
            self._slide_toward(found["id"])
            hypr.ask(f"/dispatch workspace {self.workspace_for(found['id'])}")
        # Already there (an app opened, a window focused): nothing to say — the flash is for arriving.
        if found["id"] == self.project.get("id"):
            return
        self.activity.record("project.go", to=found["id"])
        was = self.tiling_mode()
        self.project = found
        self._retile(was)
        self.jump.went(found["id"])
        for w in self.workspaces.values():
            w.bridge.state.emit(json.dumps(w.describe()))
        self.bar.changed()
        # The dock: what is pinned in this project; the wallpaper: its own, or the default.
        self.dock.refresh()
        wallpaper.show(self.config, found["id"])
        self.desk.changed()
        self.thumbs.arrived()
        # Gone to by a key, with nothing on screen to say so: the bar's name of it flashes.
        if announce:
            self.say_where(found)
        self.followers.tell()
        log(f"project: {found['name']}")

    #: How the carousel's change of desktop goes: a slide part of the way, faded as it moves — in that way,
    #: out the same — over half a second, on a curve that changes most at once (the fade is seen as soon as
    #: it moves) and settles gently. Hyprland's tenths of a second.
    SLIDE_STYLE, SLIDE_SPEED, SLIDE_CURVE = "slidefade {side} 30%", 5, "talarisGlide,0.16,1,0.3,1"
    #: How long it may take before the workspaces' own animation is put back.
    SLIDE_BACK_MS = 900

    def _slide_toward(self, target: str) -> None:
        """
        Every change of project, by whatever way — the carousel, the bar's
        menu, the launcher, the dock, a window focused on another desktop —
        slides and fades in from the side of the carousel's ring the project
        sits on, the nearer way round: one routine. `target` is a project's
        id, or a workspace's name (a project's desktop is named by its id;
        the numbered ones are Home's). The same project, or a special
        workspace, is no change, and keeps the workspaces' own animation.
        """
        if not target or hypr.is_special(target):
            return
        ring = self.jump.ordered()
        home = next((p.get("id") for p in ring if p.get("home")), "")
        pid = hypr.project_of(target, home)
        here = self.project.get("id", "")
        ids = [p.get("id") for p in ring]
        if pid == here or pid not in ids or here not in ids:
            return
        n, d = len(ids), ids.index(pid) - ids.index(here)
        if n >= 5:
            if d > n / 2:
                d -= n
            if d < -n / 2:
                d += n
        side = "right" if d > 0 else "left"
        self._slide_once(side)
        # No window on either desktop (an application started in its own project, from an empty one): nothing for the
        # compositor to slide, and the change looked like none. The desk's widgets come in from that side instead.
        if not hypr.any_window_on((here, pid), home):
            self.desk.slide_in(side)

    def _slide_once(self, side: str) -> None:
        """
        The next change of desktop slides and fades in from `side`, and out the
        same way: the workspaces' animations given the carousel's own
        (`SLIDE_*`), and put back as they were once it has played. Hyprland
        follows the side it is told, plain slide and slidefade alike (checked
        2026-10-27: told left and told right, the same two moves went opposite
        ways).
        """
        try:
            now = json.loads(hypr.ask("j/animations") or "[]")
        except ValueError:
            return
        found = [a for g in now for a in (g if isinstance(g, list) else [g])
                 if isinstance(a, dict) and a.get("name") in ("workspaces", "workspacesIn", "workspacesOut")]
        if not found:
            return
        # Kept from the first slide of a run, so a second before the first is put back does not keep the slide as "theirs".
        if not self._slide_kept:
            self._slide_kept = {a["name"]: a for a in found}
        hypr.keyword("bezier", self.SLIDE_CURVE)
        curve = self.SLIDE_CURVE.split(",", 1)[0]
        for name in self._slide_kept:
            hypr.keyword("animation", f"{name},1,{self.SLIDE_SPEED},{curve},{self.SLIDE_STYLE.format(side=side)}")
        self._slide_back.start(self.SLIDE_BACK_MS)

    def _slide_restore(self) -> None:
        for name, a in (self._slide_kept or {}).items():
            style = f",{a['style']}" if a.get("style") else ""
            on = 1 if a.get("enabled") else 0
            hypr.keyword("animation", f"{name},{on},{a.get('speed', 4)},{a.get('bezier', 'default')}{style}")
        self._slide_kept = None

    def _workspace_changed(self, name: str) -> None:
        """A workspace gone to: a project's (by its id), or an ordinary one — numbered, or named by you — which is Home's (hypr.project_of)."""
        if hypr.is_ordinary(name):
            # Home's desktop is the ordinary one last used: going Home goes back to it.
            self._ordinary = name
        # On one desktop a workspace says nothing about the project: that is only ever chosen.
        if self.one_desktop():
            return
        pid = hypr.project_of(name, self._home().get("id", ""))
        if pid and pid != self.project.get("id"):
            self.go_to_project(pid, move=False, announce=True)

    def _keep_wallpapers(self) -> None:
        current = wallpaper.current()
        if current.get("path") and not wallpaper.color_of(current["path"]) and "/talaris/wallpapers/" not in current["path"]:
            if os.path.isfile(current["path"]):
                self.set_wallpaper("", path=current["path"], fit=current.get("fit", "cover"))
        for pid, w in list(self.config.get("wallpaper", {}).get("projects", {}).items()):
            p = (w or {}).get("path", "")
            if p and not wallpaper.color_of(p) and "/talaris/wallpapers/" not in p and os.path.isfile(p):
                self.set_wallpaper(pid, path=p, fit=w.get("fit", "cover"))

    def set_wallpaper(self, scope: str, path: str | None = None, fit: str | None = None, clear: bool = False) -> str:
        """
        The default wallpaper (`scope` empty) or one project's: a new picture,
        a new fit, or (`clear`) the project's own given up for the default.
        Shown at once if it is what the current project shows. Answers why
        not, or nothing.
        """
        here = self.project.get("id", "")
        # A picture chosen is copied into Talaris's own wallpapers first (wallpaper.keep): that copy is the wallpaper.
        if path:
            path = wallpaper.keep(path)
        now = wallpaper.for_project(self.config, scope) if scope else {**wallpaper.current(), "own": False}
        if not scope:
            path, fit = path or now["path"], fit or now["fit"]
            if not path:
                return "No picture yet"
            error = wallpaper.choose(path, fit)
            # The default is hyprpaper's file, not the settings: sent from here (prefsync.py).
            if not error:
                prefsync.sent(self.config)
            # hyprpaper starts again on the default; a project with its own is shown it again after.
            if not error and wallpaper.for_project(self.config, here)["own"]:
                QTimer.singleShot(1500, lambda: wallpaper.show(self.config, here))
            return error
        projects = dict(self.config.get("wallpaper", {}).get("projects", {}))
        if clear:
            projects.pop(scope, None)
        else:
            path, fit = path or (now["path"] if now["own"] else ""), fit or now["fit"]
            if not path:
                # A fit for a project still on the default: it takes the default's picture as its own.
                path = wallpaper.current()["path"]
            error = wallpaper.check(path, fit)
            if error:
                return error
            projects[scope] = {"path": os.path.expanduser(path), "fit": fit}
        error = self.change_config({"wallpaper": {"projects": projects}})
        if error:
            return error
        if scope == here:
            wallpaper.show(self.config, here)
        self.desk.changed()
        return ""

    def _morgan_reminder(self, text: str) -> None:
        """
        A `reminder` event without `set` is one come due (heymorgan, `fire`):
        a desktop notification, as well as Morgan's saying it — heard or not,
        it is there when you look. Urgent, so it stays until it is seen.
        """
        try:
            e = json.loads(text)
        except ValueError:
            return
        if e.get("type") != "reminder" or e.get("set") or e.get("cancelled"):
            return
        said = str(e.get("text") or "")
        title, body = ("Reminder", said) if said and said != "Your timer is up" else ("Timer", "Your timer is up.")
        self.notifications.own(f"Morgan — {title}", body, [], None, prominent=True, app="Morgan", icon="alarm-symbolic")
        log(f"morgan: reminder shown: {body}")

    def open_place(self, kind: str, project: str, where: str) -> None:
        """
        A page or a canvas, opened where you are: the workspace stays, and the
        drawer looks through its project if that is another's, as its menu at
        the top does. `notes` is Home's Pages' old name.
        """
        if kind == "page" and project == "notes":
            project, where = self._home().get("id", ""), f"Pages/{where}"
        self.show_in_drawer("writing" if kind == "page" else "canvas", {"page" if kind == "page" else "canvas": where, "project": project})

    def send_window(self, follow: bool = False) -> None:
        """The window with focus, sent to a project chosen in the carousel; and, following, you with it."""
        if self.one_desktop():
            return
        now = hypr.windows()
        window = next((w for w in now["windows"] if w["address"] == now["focused"]), None)
        if not window:
            return
        address, app = window["address"], window["class"]

        def send(project: str) -> None:
            self.activity.record("window.send", app=app, to=project)
            hypr.carry(address, self.workspace_for(project))
            if follow:
                self.go_to_project(project, announce=True)
                hypr.focus(address)

        name = self.apps.lookup(app)["name"]
        self.jump.pick(f"Send {name} and go with it to" if follow else f"Send {name} to", send)

    def archive_project(self, project_id: str) -> str:
        """A project archived (archive.ts): out of every list, its folder in the archive. Gone from, if it is the current one."""
        if not project_id:
            return "No project"
        status, text = call("POST", f"/projects/{project_id}/archive")
        if status != 200:
            try:
                return json.loads(text).get("error", "It could not be archived")
            except ValueError:
                return "It could not be archived"
        if self.project.get("id") == project_id:
            self.go_to_project(self._home().get("id", ""), announce=True)
        self.bar.changed()
        return ""

    def _ask_page(self, panel, ask: str) -> None:
        """A panel out (or its window forward) and its page asked something — again a moment on,
        as the page may still be loading the first time."""
        panel.open()
        view = panel.window if getattr(panel, "windowed", False) and getattr(panel, "window", None) else panel.view
        view.page().runJavaScript(ask)
        QTimer.singleShot(900, lambda: view.page().runJavaScript(ask))

    def show_task(self, entity: str) -> None:
        """A task, open in Tasks' editor."""
        self._ask_page(self.tasks, f"window.Tasks && Tasks.openTask({json.dumps(entity)})")

    def show_list(self, list_id: str) -> None:
        """A collection, open in Tasks, where every collection is — a matrix or a table drawn as itself."""
        self._ask_page(self.tasks, f"window.Tasks && Tasks.openList({json.dumps(list_id)})")

    def show_event(self, calendar: str, uid: str, start: str) -> None:
        """An event, open in the calendar: its day, and its editor."""
        self._ask_page(self.calendar, f"window.Calendar && Calendar.show({json.dumps({'calendar': calendar, 'uid': uid, 'start': start})})")

    def show_in_drawer(self, name: str, target: dict) -> None:
        """The canvas or the writing surface, open on one canvas or one page."""
        w = self.workspaces.get(name)
        if w:
            w.show_target(target)

    def panel(self, name: str):
        """A panel by its name (PANELS), or None — Morgan only where Morgan is."""
        # getattr: the bar asks while the Desktop is still being made (`_edges`), before the panels are.
        if name not in PANELS or (name == "morgan" and not self.morgan_here):
            return None
        return getattr(self, PANELS[name], None)

    def file_all(self) -> None:
        """Every panel out, put away (windows stay: they are put away as windows are). A window fullscreen in front
        comes back first: the screen is yours again (fullscreen.py). The key's and the launcher's, one way."""
        self.fullscreen.leave()
        self.bar.close_popup()
        self.launcher.file_away()
        self.settings.file_away()
        for panel in self.overlays():
            panel.file_away()
        self.voice.file_away()

    #: What the launcher's verbs do. The power ones were asked twice in the page.
    def verb(self, name: str) -> str:
        if name in self.workspaces:
            self.workspaces[name].toggle()
        elif name == "file-all":
            self.file_all()
        elif name in ("lock", "suspend", "logout", "restart", "shutdown"):
            self.machine.power(name)
        elif name in ("network", "bluetooth"):
            self.bar.toggle_popup(name)
        elif name == "settings":
            self.settings.open()
        elif name == "health":
            # The Health window (bar.py health_window): today's figures and Trends.
            self.bar.health_window()
        elif name == "glance":
            self.glance.open()
        elif name == "archive":
            self.archive.show("")
        elif name == "news":
            self.news.open()
        elif name == "review":
            self.review.open()
        elif name == "listen":
            self.listener.toggle()
        elif name == "meeting":
            self.meeting.open()
        elif name == "listen-review":
            self.listen_panel.open_on("")
        else:
            return "No such thing to do"
        return ""

    def _commands(self) -> dict:
        """What each line on the control socket does with its argument (`talaris-surfaces --<verb> [arg]`, main()).
        The panels' names (PANELS) toggle their panel, and are not here."""
        def toggle(arg: str) -> None:
            if arg in self.workspaces:
                self.workspaces[arg].toggle()

        def grow(arg: str) -> None:
            if arg in self.workspaces:
                self.workspaces[arg].grow()

        def away(_arg: str) -> None:
            # A left click somewhere while something listens for one (away.py).
            self.notifications.toasts.clicked()
            self.voice.clicked()
            # The dock and the bar, out from hiding: put away again (sensor.py, Autohide).
            self.dock.hider.clicked()
            self.bar.hider.clicked()

        def slide(arg: str) -> None:
            # Super+Shift and Left or Right in the carousel (bin/move-or-split): Talaris's own move, centered.
            if arg in ("l", "r"):
                import tiling  # noqa: PLC0415
                tiling.slide(1 if arg == "r" else -1)

        def bright(arg: str) -> None:
            # From hypridle (power.py): the idle dimming has the screen ("idle"), or gave it back ("back").
            if arg in ("idle", "back"):
                self.autobright.dimming(arg == "idle")

        def screenshot(arg: str) -> None:
            # Print: the panel. "done" or "cancel": Enter or Escape while it scrolls a region.
            if arg in ("done", "cancel"):
                self.shot.scroll_key(arg)
            else:
                self.shot.start()

        def projects(_arg: str) -> None:
            # On one desktop there is no switching between places: projects are chosen from the Talaris menu.
            if not self.one_desktop():
                self.jump.carousel()

        def window(arg: str) -> None:
            # A panel as a window, or a window back to a panel: `--window calendar`.
            panel = {p.NAME: p for p in self.overlays()}.get(arg)
            if panel:
                panel.grow()

        def mem(arg: str) -> None:
            # Finding a leak (memdebug.py): `mem start`, then `mem report` after whatever grows it.
            import memdebug  # noqa: PLC0415
            {"start": memdebug.start, "stop": memdebug.stop}.get(arg, memdebug.report)()

        return {
            "toggle": toggle, "grow": grow, "away": away, "slide": slide, "bright": bright,
            "screenshot": screenshot, "projects": projects, "window": window, "mem": mem,
            # Your settings, from another machine (prefsync.py): taken as Settings would.
            "prefs": lambda _a: prefsync.arrived(self),
            # The opening's or closing's fade and sound, to see and hear without logging in or out (cover.py).
            "cover": self.try_cover,
            # The desktop's widgets arranged (desk.py), as its right-click menu does.
            "desk": lambda a: self.desk.ask_arrange() if a == "arrange" else self.desk.show() if a == "show" else None,
            # Changes from another machine (the core's sync): every page out reads what it shows again (surface.js).
            "synced": self.synced,
            # A copy made on another machine has come (the core's clipboard-share.ts).
            "clip": lambda _a: self.clipboard.take(),
            # Back from sleep (hypridle's after_sleep_cmd): a fold or unfold while asleep is never sent.
            "woke": lambda _a: QTimer.singleShot(1500, self.rotation.recheck),
            # The firmware's tablet-mode switch (rotation.py): folded back, or a laptop again.
            "tablet": lambda a: self.rotation.tablet_mode(a == "on"),
            # As the dock's Hide does, for the one with focus.
            "hide-window": lambda _a: hypr.hide(str(hypr.windows()["focused"] or "")),
            "send-window": lambda a: self.send_window(a == "follow"),
            "file-all": lambda _a: self.file_all(),
            # The closing key or Escape, a panel out (panelkeys.py): the one in front.
            "put-away": lambda _a: self.panel_keys.put_away(),
            "settings": lambda a: self.settings.open(a),
            "osd": lambda a: self.osd.show(a),
            "app": lambda a: self.webapps.open(a),
            # By hand (a key, the power menu): up or away. From hypridle (power.py): "idle", and "back" on waking.
            "appliance": lambda a: {"on": self.appliance.open, "off": self.appliance.close}.get(a, self.appliance.toggle)(),
            "display": lambda a: {"idle": self.deskclock.idle, "back": self.screen_back,
                                  "arrange": lambda: self.deskclock.open(arrange=True)}.get(a, self.deskclock.toggle)(),
            "review-remind": lambda _a: self.review.look(now=True),
            # On or off; "review": the drafts waiting (the daily note's badge, the bar's dot).
            "listen": lambda a: {"review": lambda: self.listen_panel.open_on(""), "page": self.meeting.open}.get(a, self.listener.toggle)(),
            "lid": lambda a: self.power.lid(a),
            "launcher": lambda a: self.launcher.toggle(a),
            "popup": lambda a: self.bar.toggle_popup(a),
            "quit": lambda _a: self.leave(),
        }

    def screen_back(self) -> None:
        """
        The screen given back after idling: the desk clock goes, and this machine's own `on-screen-back`, if it has one
        (beside config.json, executable), runs — for what its hardware needs then, which Talaris does not know: a
        touchpad that comes back from the screen going dark unable to scroll, say.
        """
        self.deskclock.back()
        script = os.path.join(os.path.dirname(CONFIG), "on-screen-back")
        if os.access(script, os.X_OK):
            spawn.start(script)
            log("display: on-screen-back run")

    def _command(self) -> None:
        conn = self.control.nextPendingConnection()

        def read() -> None:
            line = bytes(conn.readAll()).decode("utf-8", "replace").strip()
            # A JSON line is the MCP's (desktop_api.py), answered with one.
            if line.startswith("{"):
                try:
                    req = json.loads(line)
                    # Kept open and told as things change (followers.py): the browser's.
                    if isinstance(req, dict) and req.get("do") == "follow":
                        self.followers.add(conn)
                        return
                    reply = desktop_api.answer(self, req) if isinstance(req, dict) else {"ok": False, "error": "a request is an object"}
                except ValueError:
                    reply = {"ok": False, "error": "not JSON"}
                conn.write((json.dumps(reply) + "\n").encode())
                conn.flush()
                conn.disconnectFromServer()
                return
            verb, _, arg = line.partition(" ")
            if self.appliance.barred.held and (verb in PANELS or verb in OPENERS):
                log(f"appliance: {verb} not opened over it")
            elif verb in PANELS:
                panel = self.panel(verb)
                if panel:
                    panel.toggle()
            else:
                act = self._commands().get(verb)
                if act:
                    act(arg)
            conn.write(b"ok\n")
            conn.flush()
            conn.disconnectFromServer()

        conn.readyRead.connect(read)


#: The control socket's verbs besides the panels' names: what main() sends on (Desktop._commands has their actions).
COMMANDS = ("toggle", "grow", "away", "slide", "bright", "screenshot", "projects", "window", "mem", "prefs", "synced", "clip", "woke",
            "tablet", "hide-window", "send-window", "file-all", "put-away", "settings", "osd", "app", "display", "review-remind", "listen",
            "lid", "launcher", "popup", "quit", "cover", "desk", "appliance")


#: Those that bring something of yours out: nothing, while Morgan Appliance Mode is kept to her (barred.py).
OPENERS = ("toggle", "grow", "screenshot", "projects", "window", "settings", "app", "launcher", "popup", "listen", "hide-window", "send-window", "slide", "desk")


def send(command: str) -> int:
    """`talaris-surfaces --toggle canvas`: tell the running process."""
    sock = QLocalSocket()
    sock.connectToServer(CONTROL)
    if not sock.waitForConnected(1000):
        print("talaris-surfaces is not running", file=sys.stderr)
        return 1
    sock.write(command.encode() + b"\n")
    sock.flush()
    sock.waitForReadyRead(1000)
    return 0


def only_one(path: str = f"{CONTROL}.lock", patience: float = 2.0) -> bool:
    """
    Whether this is the only Talaris: a lock held for as long as the process lives, let go by the kernel however it
    ends, so a crash leaves nothing to clear. One just leaving is waited for a moment.
    """
    global _held
    import fcntl  # noqa: PLC0415
    f = open(path, "w")  # noqa: SIM115 — kept open: it is the lock. (Not passed on to what Talaris starts.)
    until = time.monotonic() + patience
    while True:
        try:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            if time.monotonic() >= until:
                f.close()
                return False
            time.sleep(.1)
        else:
            _held = f
            return True


def main() -> int:
    args = sys.argv[1:]
    # A command for the running process: `--<verb> [arg]` sent as "<verb> [arg]" (Desktop._commands, PANELS).
    if args[:1] and args[0].startswith("--"):
        verb = {"listen-review": "listen review"}.get(args[0][2:], args[0][2:])
        if verb in PANELS or verb.split(" ")[0] in COMMANDS:
            return send(" ".join([verb, *args[1:2]]))
    # Anything else is a question or a slip, never a reason to start: `--help` once put a second bar on the screen.
    if args:
        asked = args[0] in ("--help", "-h")
        print("" if asked else f"talaris-surfaces: no command {args[0]}\n", end="", file=sys.stderr)
        print("Talaris's surfaces: started with nothing after it, or told, while running, one of:\n  "
              + "  ".join(f"--{v}" for v in sorted({*PANELS, *COMMANDS})), file=sys.stdout if asked else sys.stderr)
        return 0 if asked else 2
    if not only_one():
        print("talaris-surfaces: already running; not started again", file=sys.stderr)
        return 1

    register_scheme()
    # Where there is an on-screen keyboard: Talaris's surfaces never say to it "a field has the keys" (Wayland's
    # text-input) — Qt's web views said so for a moment whenever they were given the keys, and in a tablet Squeekboard
    # came up with nothing to type in. Talaris's fields ask for it themselves (keyboard.py, `field`), and it types into
    # them as keys; other programs' fields bring it as they say so.
    # With Talaris's wvkbd they do say so: it reads the text before the cursor from it (capitals by itself), and comes up
    # by itself only in a tablet, after the keys have stayed a moment (setup/keyboard).
    import keyboard as _osk  # noqa: PLC0415
    if _osk.available() and not _osk.WVKBD:
        os.environ.setdefault("QT_WAYLAND_DISABLED_INTERFACES",
                              "zwp_text_input_manager_v1,zwp_text_input_manager_v2,zwp_text_input_manager_v3,qt_text_input_method_manager_v1")
    # `gc` for the pages, which Desktop calls every ten minutes: Chromium left to itself let garbage pile up.
    flags = os.environ.get("QTWEBENGINE_CHROMIUM_FLAGS", "")
    if "--expose-gc" not in flags:
        os.environ["QTWEBENGINE_CHROMIUM_FLAGS"] = (flags + " --js-flags=--expose-gc").strip()
    # The engine's spelling dictionaries (Hunspell's, converted: dictionaries/README.md), read once as it starts.
    os.environ.setdefault("QTWEBENGINE_DICTIONARIES_PATH", os.path.join(os.path.dirname(os.path.abspath(__file__)), "dictionaries"))
    app = QApplication(sys.argv)
    # The name Hyprland and the dock know Talaris's ordinary windows by (a
    # panel made a window), rather than python3.
    app.setDesktopFileName("talaris")
    app.setApplicationName("talaris-surfaces")
    app.setQuitOnLastWindowClosed(False)
    # A login: black at once, faded away as the opening bowl swells (cover.py) — not at a restart of the surfaces.
    import cover as _cover  # noqa: PLC0415
    import machine as _machine_early  # noqa: PLC0415
    _cover.make()
    if _machine_early.opening_due():
        _cover.current.hold()
        # Drawn before the rest is made, which keeps the event loop waiting; then the wallpaper may come up behind it.
        shown = time.monotonic()
        while time.monotonic() - shown < _cover.DRAWN_MS / 1000:
            app.processEvents()
            time.sleep(0.01)
    _cover.covered()
    desktop = Desktop(app)
    import signal

    # Stopped (systemd's SIGTERM) or interrupted: left at once, from the event loop (Desktop.leave).
    signal.signal(signal.SIGTERM, lambda *_: QTimer.singleShot(0, desktop.leave))
    signal.signal(signal.SIGINT, lambda *_: QTimer.singleShot(0, lambda: desktop.leave(130)))
    # Signal handlers run between Python bytecodes; a ticking timer gives them some.
    tick = QTimer(app)
    tick.timeout.connect(lambda: None)
    tick.start(250)
    app.aboutToQuit.connect(desktop.unbind)
    log("up")
    # A little chime, once a session (machine.py).
    import machine as _machine  # noqa: PLC0415
    _machine.chime_opening()
    code = app.exec()
    # Only if the loop ended some other way than leave(): nothing torn down, for the same reason.
    desktop.leave(code)


if __name__ == "__main__":
    sys.exit(main())
