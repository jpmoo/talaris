# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
The bar, and the small panel that drops from it.

**The bar** runs along its edge on the `top` layer and reserves its height, so
tiled windows and the drawers keep clear of it. While Noctalia is still running
its own bar holds the same edge; Hyprland stacks reserved space, so this one
sits just inside Noctalia's until Noctalia goes.

**The popup** is a second surface rather than the bar growing taller: a layer
surface changes size only by being made anew, and a bar that blinked every time
a menu opened would read as broken. It hangs from the bar's end, on the
`overlay` layer, and carries every way back a pulled drawer does — Escape, the
bar's button again, the pointer going elsewhere, and a short idle.
"""

from __future__ import annotations

import dataclasses
import json
import sys
import math
import os
import re
import threading
import time
from urllib.parse import quote

from PySide6.QtCore import QObject, QTimer, Signal, Slot
from PySide6.QtWebEngineCore import QWebEngineProfile
from PySide6.QtWidgets import QApplication

import hypr
from barinfo import Info
from live import Live
from core import Bridge, call, get_json, projects as core_projects
from evenly import Evenly
from layershell import (
    ANCHOR_BOTTOM,
    ANCHOR_LEFT,
    ANCHOR_RIGHT,
    ANCHOR_TOP,
    KEYBOARD_NONE,
    KEYBOARD_ON_DEMAND,
    OVERLAY,
    TOP,
    LayerSurface,
    Placement,
    whole,
)
from machine import Machine
from morgan import command as morgan_command
from settings import bar_list
from apps import task_manager
from sysmon import health, monitor
from sensor import Autohide, ClickAway
from views import log, make_view, zoom, zoom_of

#: Room below the bar (or above the dock) for a shadow to fall into.
SHADOW_ROOM = 14

#: The bar's thickness. Enough for 14px type and a 24px control with air round it.
BAR = 34

#: What each popup is, and its size. They hang from the bar's right end, where
#: the readings and the power button are.
#: Each popup's surface: the panel and the clear room round it for the
#: shadow every menu here wears (18 a side, 4 above, 26 below; popup.html).
#: Each popup's surface: the panel, and room round it for its shadow (popup.html .panel's inset).
POPUPS = {"power": (242, 224), "volume": (272, 126), "network": (332, 442), "bluetooth": (332, 422), "tray": (292, 222),
          "trayicons": (252, 102), "battery": (312, 304), "projects": (308, 164), "talaris": (300, 240), "notifications": (388, 464),
          "clipboard": (468, 564), "weather": (376, 484), "display": (292, 200), "brightness": (272, 96),
          "listen": (332, 420), "today": (372, 420), "fitness": (332, 452), "trends": (720, 600)}

#: A popup nobody touches puts itself away — later for the ones where a
#: password is typed or a scan is waited on.
POPUP_IDLE_MS = 12000
#: How often the machine's health is read for the power button's badge.
HEALTH_EVERY_MS = 5000
POPUP_IDLE_LONG_MS = 45000


def floats(look: dict) -> bool:
    """Whether the bar stands off the screen's edges by its margins: whole, or in pills."""
    return look.get("shape") in ("floating", "pills")


def margins(look: dict) -> dict:
    """A floating bar's margins, side by side of the screen: the four set, or `inset` on all of them."""
    inset = int(look.get("inset", 8))
    given = look.get("margins") or {}
    return {side: int(given.get(side, inset)) for side in ("top", "right", "bottom", "left")}



def _keyboard_state() -> dict:
    import keyboard as osk  # noqa: PLC0415
    k = osk.current
    return {"on": bool(k is not None and osk.available()), "up": bool(k is not None and k.up)}

#: What the live pill's panel (today.js) may ask of the core: the day's events and tasks, one done, one made, and the projects one may be made in.
TODAY_ROUTES = re.compile(r"^/calendar/view\?from=\d+&to=\d+$|^/tasks/days\?from=\d{4}-\d\d-\d\d&to=\d{4}-\d\d-\d\d&overdue=1$|"
                          r"^/musings(/mu_[0-9a-f]{16})?$|^/tasks/pinned$|^/tasks/[A-Za-z0-9_.:-]+/(done|pin)$|^/tasks$|^/tasks/projects$")


class BarBridge(Bridge):
    """The drawer's bridge, plus what the bar and its popup may ask."""

    #: Readings for the bar's library (barinfo.py); and an item to go into a pill of its own, or the one beside it.
    info = Signal(str)
    regroup = Signal(str, str)
    #: Pushed to the page: the open applications, while they are on the bar (dock.py, `_tell_bar`).
    apps = Signal(str)

    @Slot(result=str)
    def appsNow(self) -> str:  # noqa: N802 — called from the page by this name
        dock = getattr(self.owner.desktop, "dock", None)
        return dock.bar_last if dock else "[]"

    @Slot(str, str)
    def appPress(self, key: str, mod: str) -> None:  # noqa: N802 — called from the page by this name
        """An open application pressed, with Shift or Ctrl or neither: as on the dock."""
        self.owner.desktop.dock.press(key, mod if mod in ("shift", "ctrl") else "", bar=True)

    @Slot(str, float)
    def appMenu(self, key: str, x: float) -> None:  # noqa: N802 — called from the page by this name
        self.owner.desktop.bar.close_popup()
        self.owner.desktop.dock.menu.open(key, int(x * zoom_of("bar")), bar=True)

    @Slot(str, float, float, float)
    def appPreview(self, key: str, x: float, left: float, right: float) -> None:  # noqa: N802 — called from the page by this name
        """At rest on an open application: its windows' pictures; `left` and `right`, where they all are, as shares of the bar's width."""
        if not self.owner.desktop.bar.popup.kind:
            self.owner.desktop.dock.preview.show(key, x, bar=True, across=(left, right))

    @Slot(str, str, str, str)
    def core(self, ident: str, method: str, path: str, body: str) -> None:
        """The live pill's panel asking the core: answered later, on `coreReply` (core.Bridge.answer_core)."""
        self.answer_core(ident, method, path, body, TODAY_ROUTES, writes=lambda m, p: m == "POST" and p != "/tasks/projects", who="the live pill's panel")

    @Slot(str)
    def todayDo(self, request: str) -> None:  # noqa: N802 — called from the page by this name
        """A press in the live pill's panel: an event or a task opened, the calendar, or the sign-in code copied again or put away."""
        try:
            r = json.loads(request)
        except ValueError:
            return
        d, what = self.owner.desktop, r.get("do")
        live = d.bar.live
        if what == "copy":
            if live.code:
                d.clipboard.copy_secret(live.code["code"])
            return
        if what == "forget-code":
            live.forget_code()
            return
        if what == "listen-menu":
            # In the same place, under the pill.
            d.bar.popup.show("listen")
            d.bar.changed()
            return
        d.bar.close_popup()
        if what == "event":
            d.show_event(str(r.get("calendar", "")), str(r.get("uid", "")), str(r.get("start", "")))
        elif what == "task":
            d.show_task(str(r.get("id", "")))
        elif what == "calendar":
            d.calendar.toggle()
        elif what == "listen" and not d.listener.up:
            d.listener.start()

    @Slot()
    def tuck(self) -> None:
        """Ctrl-clicked: the bar away for now, until the pointer touches its edge."""
        self.owner.desktop.tuck("bar", True)

    #: Pushed to the page: a new reading of the machine.
    machine = Signal(str)
    #: Pushed to the popup: a Wi-Fi or Bluetooth panel's state, `{kind, state, error}`.
    panel = Signal(str)
    #: Pushed to the bar: the tray's items, as Settings lets it show them.
    tray = Signal(str)
    #: Pushed to the popup: a tray item's menu, `{id, items}`.
    trayMenu = Signal(str)

    @Slot(str, str, float)
    def trayDo(self, item: str, verb: str, x: float) -> None:  # noqa: N802 — called from the page by this name
        """A press on a tray icon: `activate`, `secondary` or `menu`, at `x` along the bar (its page's pixels)."""
        self.owner.desktop.bar.tray_do(item, verb, x)

    @Slot(float)
    def trayPane(self, x: float) -> None:  # noqa: N802 — called from the page by this name
        self.owner.desktop.bar.tray_pane(x)

    @Slot(int)
    def trayClick(self, entry: int) -> None:  # noqa: N802 — called from the page by this name
        """An entry chosen in a tray item's menu — or in a bar item's own (`itemMenu`)."""
        popup = self.owner.desktop.bar.popup
        if popup.tray_item.startswith("bar:"):
            self.owner.desktop.bar.item_chosen(popup.tray_item[4:], entry)
        elif popup.tray_item:
            self.owner.desktop.tray.do(do="click", id=popup.tray_item, item=entry)
        popup.close()

    @Slot(result=str)
    def trayItems(self) -> str:  # noqa: N802 — called from the page by this name
        return self.owner.desktop.bar.tray_listing()

    @Slot(int)
    def fit(self, height: int) -> None:
        """The popup's page says how tall its content is, in its own pixels."""
        if hasattr(self.owner, "fit"):
            self.owner.fit(height)

    @Slot(int)
    def fitWidth(self, width: int) -> None:  # noqa: N802 — called from the page by this name
        """The popup's page says how wide its content is (the folded tray's pane), in its own pixels."""
        if hasattr(self.owner, "fit_width"):
            self.owner.fit_width(width)

    @Slot(str, bool)
    def panelRead(self, kind: str, deep: bool) -> None:  # noqa: N802 — called from the page by this name
        self.owner.desktop.machine.panel_read(kind, deep)

    @Slot(float)
    def shownDrawn(self, shown: float) -> None:  # noqa: N802 — called from the page by this name
        """The popup's page drew this showing (two frames after it): not lost."""
        if hasattr(self.owner, "drawn_ok"):
            self.owner.drawn_ok(shown)

    @Slot(str)
    def network(self, request: str) -> None:
        self.owner.desktop.machine.network(json.loads(request))

    @Slot(str)
    def bluetooth(self, request: str) -> None:
        self.owner.desktop.machine.bluetooth(json.loads(request))

    @Slot(result=str)
    def openApps(self) -> str:  # noqa: N802 — called from the page by this name
        """
        The Talaris menu's open applications: every window, its application's name and icon, and its
        title, the one in front first and then most recent — as the launcher's Open windows has them (hypr.windows).
        With each project on its own desktop, the project it is open in too; one the dock hid is "Hidden".
        """
        desktop = getattr(self.owner, "desktop", None)
        now = hypr.windows()
        projects = [] if desktop is None or desktop.one_desktop() else core_projects()
        named = {p["id"]: p["name"] for p in projects}
        home = next((p["id"] for p in projects if p.get("home")), "")
        spaces = {w["id"]: w["name"] for w in now["workspaces"]}

        def project(w: dict) -> str:
            if not projects:
                return ""
            return "Hidden" if w["hidden"] else named.get(hypr.project_of(spaces.get(w["workspace"]), home), "")
        out = []
        for w in sorted(now["windows"], key=lambda w: (w["address"] != now.get("focused"), w.get("recent", 0))):
            app = desktop.apps.lookup(w["class"]) if desktop else {"name": w["class"], "icon": ""}
            out.append({"address": w["address"], "app": app.get("name") or w["class"], "title": w["title"],
                        "icon": app.get("icon", ""), "hidden": w["hidden"], "front": w["address"] == now.get("focused"), "project": project(w)})
        return json.dumps(out)

    @Slot(str)
    def focusApp(self, address: str) -> None:  # noqa: N802 — called from the page by this name
        """One of the menu's open applications chosen: brought forward (hypr.focus), the menu put away."""
        hypr.focus(address)
        if hasattr(self.owner, "close"):
            self.owner.close()

    @Slot(result=str)
    def projects(self) -> str:
        """
        Every project, and which is the current one: for the bar's list to
        switch between — grouped and ordered as Tasks' column is (the core's
        /tasks/column), Home first, and any project Tasks does not show last,
        by name. A group's name comes as `{"group": name}` before its projects.
        """
        listed = [p for p in core_projects() if not p.get("archived")]
        column = get_json("/tasks/column", [])
        column = [x for x in column if isinstance(x, dict)] if isinstance(column, list) else []
        here = self.owner.desktop.project.get("id")
        by_id = {p.get("id"): p for p in listed}
        row = lambda p: {"id": p.get("id"), "name": p.get("name", ""), "code": p.get("code", ""), "current": p.get("id") == here}  # noqa: E731
        out, seen = [], set()
        for p in listed:
            if p.get("home"):
                out.append(row(p))
                seen.add(p.get("id"))
        for x in column:
            members = x.get("projects", []) if x.get("kind") == "group" else [x.get("project", {})]
            # A task project is a desktop by its workspace (`talaris-project`): the folder's id.
            desks = [by_id[m["workspace"]] for m in members if m.get("workspace") in by_id and m["workspace"] not in seen]
            if not desks:
                continue
            if x.get("kind") == "group":
                out.append({"group": x.get("name", "")})
            for p in desks:
                out.append({**row(p), **({"inGroup": True} if x.get("kind") == "group" else {})})
                seen.add(p.get("id"))
        rest = sorted((p for p in listed if p.get("id") not in seen), key=lambda p: p.get("name", "").lower())
        if rest and any("group" in x for x in out):
            out.append({"group": ""})
        out.extend(row(p) for p in rest)
        return json.dumps(out)

    #: Pushed to the popup: the notifications, newest first (the bell's list).
    notices = Signal(str)
    #: Pushed to the popup: Morgan's timers and reminders still to come, as its `reminders` command answers.
    reminders = Signal(str)
    #: Pushed to the bar: a project gone to — its name flashes, so where you are is plain.
    flash = Signal()

    @Slot(result=str)
    def notifications(self) -> str:
        """The bell's list, newest first. Opening it reads none of them: one is read when it is pressed, or all at once."""
        return self.owner.desktop.bar.notification_listing()

    @Slot(int)
    def readNotice(self, nid: int) -> None:  # noqa: N802 — called from the page by this name
        self.owner.desktop.notifications.read(nid)

    @Slot()
    def snoozeNotices(self) -> None:  # noqa: N802 — called from the page by this name
        """None shown on the screen, or shown again (snooze.py)."""
        self.owner.desktop.notifications.toggle_snooze()

    @Slot()
    def readNotices(self) -> None:  # noqa: N802 — called from the page by this name
        self.owner.desktop.notifications.read_all()

    @Slot()
    def remindersRead(self) -> None:  # noqa: N802 — called from the page by this name
        """Morgan's timers and reminders, asked for; the answer comes as `reminders`."""
        self.owner.desktop.bar.read_reminders()

    @Slot(str)
    def cancelReminder(self, rid: str) -> None:  # noqa: N802 — called from the page by this name
        self.owner.desktop.bar.read_reminders(cancel=rid)

    #: Pushed to the popup: the clipboard's history changed (clipboard.py); read it again.
    clips = Signal()

    @Slot()
    def trendsOpen(self) -> None:  # noqa: N802 — called from the page by this name
        """The Health popup's Trends: the graphs, in a wider popup where the Health one was (Health's again from its Back)."""
        bar = self.owner.desktop.bar
        bar.opened_at = time.monotonic()
        bar.popup.show("trends")

    @Slot()
    def healthWindow(self) -> None:  # noqa: N802 — called from the page by this name
        """The popup's expand button: Health in a window of its own, the popup put away."""
        bar = self.owner.desktop.bar
        bar.close_popup()
        bar.health_window()

    @Slot()
    def healthBack(self) -> None:  # noqa: N802 — called from the page by this name
        bar = self.owner.desktop.bar
        bar.opened_at = time.monotonic()
        bar.popup.show("fitness")

    @Slot(str, str, result=str)
    def healthDays(self, start: str, end: str) -> str:  # noqa: N802 — called from the page by this name
        """Each day's health and gut check between two days, for the graphs: what the core keeps, no Google asked."""
        return json.dumps(get_json(f"/health/days?from={start}&to={end}", {}) or {})

    @Slot()
    def fitnessNow(self) -> None:  # noqa: N802 — called from the page by this name
        """The popup's Refresh: Google asked now, not when the last reading is ten minutes old."""
        self.owner.desktop.bar.read_fitness(fresh=True)

    @Slot(result=str)
    def fitness(self) -> str:
        """Today's health for its popup: as the bar has it, the core asked again for anything newer."""
        return json.dumps(get_json("/health/today", {}) or {})

    @Slot(result=str)
    def clipboard(self) -> str:
        """The clipboard's history, pinned first, and which clip is on the clipboard now."""
        listed = get_json("/clipboard", []) or []
        return json.dumps({"clips": listed if isinstance(listed, list) else [], "current": self.owner.desktop.clipboard.current})

    @Slot(str, result=bool)
    def clipCopy(self, cid: str) -> bool:  # noqa: N802 — called from the page by this name
        """A clip put back on the clipboard."""
        return self.owner.desktop.clipboard.put_back(cid)

    @Slot(str, bool)
    def clipPin(self, cid: str, on: bool) -> None:  # noqa: N802 — called from the page by this name
        call("PUT", f"/clipboard/{quote(cid)}/pinned", json.dumps({"pinned": on}))
        self.owner.desktop.clipboard.changed.emit()

    @Slot(str)
    def clipRemove(self, cid: str) -> None:  # noqa: N802 — called from the page by this name
        call("DELETE", f"/clipboard/{quote(cid)}")
        self.owner.desktop.clipboard.removed(cid)

    @Slot()
    def clipClear(self) -> None:  # noqa: N802 — called from the page by this name
        call("DELETE", "/clipboard")
        self.owner.desktop.clipboard.cleared()

    @Slot(int)
    def dismissNotice(self, nid: int) -> None:  # noqa: N802 — called from the page by this name
        self.owner.desktop.notifications.dismiss(nid)

    @Slot()
    def clearNotices(self) -> None:  # noqa: N802 — called from the page by this name
        """Every notification gone: nothing left to look at, so the panel goes with them."""
        self.owner.desktop.notifications.clear()
        self.owner.desktop.bar.close_popup()

    @Slot(int)
    def openNotice(self, nid: int) -> None:  # noqa: N802 — called from the page by this name
        self.owner.desktop.bar.close_popup()
        self.owner.desktop.notifications.open_app(nid)

    @Slot(int, str)
    def actNotice(self, nid: int, key: str) -> None:  # noqa: N802 — called from the page by this name
        self.owner.desktop.notifications.act(nid, key)

    @Slot(str, float)
    def itemMenu(self, item: str, x: float) -> None:  # noqa: N802 — called from the page by this name
        """A bar item right-clicked: its menu, under it — hide it, or the bar's settings."""
        self.owner.desktop.bar.item_menu(item, x)

    @Slot(str)
    def barPills(self, pills: str) -> None:  # noqa: N802 — called from the page by this name
        """Something carried along the bar, or joined or split from its menu: the pills kept, as Settings, Bar keeps them."""
        error = self.owner.desktop.settings.apply({"bar": {"pills": json.loads(pills)}})
        if error:
            log(f"bar: the pills were not kept ({error})")

    @Slot()
    def playPause(self) -> None:  # noqa: N802 — called from the page by this name
        self.owner.desktop.bar.info.play_pause()

    @Slot()
    def screenshot(self) -> None:
        """The bar's camera: the screenshot panel, as Print opens it."""
        self.owner.desktop.bar.close_popup()
        self.owner.desktop.shot.start()

    @Slot()
    def glance(self) -> None:
        """The project menu's "Glance at current project"."""
        self.owner.desktop.bar.close_popup()
        self.owner.desktop.glance.open()

    @Slot()
    def archive(self) -> None:
        """The project menu's "Archive…": the archive's browser."""
        self.owner.desktop.bar.close_popup()
        self.owner.desktop.archive.show("")

    @Slot(str)
    def goProject(self, project: str) -> None:  # noqa: N802 — called from the page by this name
        self.owner.desktop.bar.close_popup()
        # Chosen from the bar's menu, which has gone: the bar's name flashes, as for any other way of going.
        self.owner.desktop.go_to_project(project, announce=True)

    @Slot(str)
    def powerProfile(self, name: str) -> None:  # noqa: N802 — called from the page by this name
        self.owner.desktop.machine.power_profile(name)

    @Slot(str)
    def displayMode(self, mode: str) -> None:  # noqa: N802 — called from the page by this name
        """A display plugged in, beside the screen or a copy of it: kept as the setting (Settings, Look and feel) and applied."""
        if mode in ("extend", "mirror"):
            error = self.owner.desktop.settings.apply({"screen": {"external": mode}})
            if error:
                log(f"displays: {error}")

    @Slot(str)
    def openSettings(self, page: str) -> None:  # noqa: N802 — called from the page by this name
        """A panel's way on: Settings, at its page (the battery's Power, Wi-Fi's own)."""
        self.owner.desktop.bar.close_popup()
        self.owner.desktop.settings.open(page)

    @Slot(str)
    def volume(self, change: str) -> None:
        self.owner.desktop.machine.volume(change)

    @Slot(str)
    def brightness(self, change: str) -> None:
        """Scrolled on the bar's brightness: changed, and the level shown as its keys show it. A level (its popup's
        slider) is changed only: the slider shows it."""
        self.owner.desktop.machine.brightness(change)
        if change[:1] in "+-":
            self.owner.desktop.osd.show("brightness")

    @Slot(result=str)
    def system(self) -> str:
        """How the machine is doing, for the power menu's graphs (sysmon.py): asked each second while it is open."""
        try:
            return json.dumps(monitor.read())
        except OSError as e:
            return json.dumps({"error": str(e)})

    @Slot(str)
    def power(self, verb: str) -> None:
        self.owner.desktop.bar.close_popup()
        if verb == "settings":
            self.owner.desktop.settings.open()
        elif verb == "display":
            # The desktop display (deskclock.py), until a key or a touch puts it away.
            self.owner.desktop.deskclock.open()
        elif verb == "taskmanager":
            # The task manager installed (apps.task_manager): brought here, gone to or started, as the launcher would.
            found = task_manager()
            if found:
                self.owner.desktop.launcher.call_app(found["id"])
        else:
            self.owner.desktop.machine.power(verb)

    @Slot(str)
    def openTool(self, name: str) -> None:  # noqa: N802 — called from the page by this name
        self.owner.desktop.machine.open_tool(name)

    @Slot()
    def calendar(self) -> None:
        self.owner.desktop.calendar.toggle()

    @Slot(str)
    def openPanel(self, name: str) -> None:  # noqa: N802 — called from the page by this name (`panel` is the popups' signal)
        """The canvas, the writing surface or Tasks, from its button or the Talaris menu's row."""
        self.owner.desktop.bar.close_popup()
        if name in ("tasks", "new", "people", "files", "review", "news"):
            getattr(self.owner.desktop, "files_panel" if name == "files" else name).toggle()
            return
        w = self.owner.desktop.workspaces.get(name)
        if w:
            w.toggle()

    @Slot(float)
    def listen(self, x: float = -1) -> None:
        """The listening pill: its menu while listening is on; otherwise what waits for review."""
        d = self.owner.desktop
        if d.listener.up:
            d.bar.toggle_popup("listen", x if x >= 0 else None)
        elif not d.listener.busy:
            d.listen_panel.open_on("")

    @Slot(str)
    def listenDo(self, what: str) -> None:  # noqa: N802 — called from the page by this name
        """Listening's menu: stop, discard and start again, discard, or which earlier meeting this continues."""
        d = self.owner.desktop
        d.bar.close_popup()
        if what == "stop":
            d.listener.stop()
        elif what == "page":
            d.meeting.open()
        elif what == "pause":
            d.listener.pause(not d.listener.paused)
        elif what in ("restart", "discard", "discard-keep"):
            d.listener.cancel(restart=what == "restart", keep_notes=what == "discard-keep")
        elif what.startswith("continue:"):
            d.listener.continues = what[len("continue:"):]
            d.bar.changed()

    @Slot(str)
    def popup(self, kind: str) -> None:
        self.owner.desktop.bar.toggle_popup(kind)

    @Slot()
    def rotate(self) -> None:
        """The screen turned a quarter, clockwise, and held there (rotation.py)."""
        self.owner.desktop.rotation.turn_once()

    @Slot(str)
    def oskPlace(self, rect: str) -> None:  # noqa: N802 — called from the page by this name
        """
        Where the keyboard's button is, in the page's pixels (or null, hidden): kept as the screen's, for a press on
        it under a panel, a drawer or the dim to be known as one (keyboard.py, `pressed_on_button`).
        """
        import keyboard as osk  # noqa: PLC0415
        import layershell  # noqa: PLC0415
        bar = self.owner.desktop.bar
        r = json.loads(rect or "null")
        at = layershell.origin_of(bar.view)
        if not r or at is None:
            osk.bar_button = None
            return
        z = bar.view.zoomFactor() or 1
        osk.bar_button = (at[0] + r[0] * z, at[1] + r[1] * z, r[2] * z, r[3] * z)
        log(f"keyboard: the bar's button at {tuple(round(n) for n in osk.bar_button)}")

    @Slot()
    def keyboardToggle(self) -> None:  # noqa: N802 — called from the page by this name
        """The on-screen keyboard up, or away (keyboard.py)."""
        import keyboard as osk  # noqa: PLC0415
        if osk.current is not None:
            osk.current.show(not osk.current.up)

    @Slot()
    def rotateFollow(self) -> None:  # noqa: N802 — called from the page by this name
        """Following the device's own way up again (rotation.py)."""
        self.owner.desktop.rotation.follow()

    @Slot(str, float)
    def popupAt(self, kind: str, x: float) -> None:  # noqa: N802 — called from the page by this name
        """A popup centered under the button at `x` along the bar (its page's pixels)."""
        self.owner.desktop.bar.toggle_popup(kind, x)

    @Slot(str, float)
    def tip(self, text: str, x: float) -> None:
        """A tooltip under the button at `x` (its page's pixels); empty text puts it away."""
        bar = self.owner.desktop.bar
        # A bar that hides reserves no space; the tip stands off by its height instead.
        off = bar.view.height() if bar.desktop.hides("bar") else 0
        self.owner.desktop.tip.show(text, x * zoom_of("bar"), bar.edge, off, area="bar")

    @Slot(str)
    def launcher(self, mode: str) -> None:
        self.owner.desktop.bar.close_popup()
        self.owner.desktop.launcher.toggle(mode)

    @Slot()
    def settings(self) -> None:
        self.owner.desktop.bar.close_popup()
        self.owner.desktop.settings.toggle()

    @Slot()
    def themeMode(self) -> None:  # noqa: N802 — called from the page by this name
        """Light or dark, the other of the two, through Settings' own keeping (checked and saved as any change is)."""
        theme = self.owner.desktop.config["theme"]
        error = self.owner.desktop.settings.apply({"theme": {"mode": "light" if theme.get("mode", "dark") == "dark" else "dark"}})
        if error:
            log(f"bar: theme not changed: {error}")

    @Slot()
    def morgan(self) -> None:
        self.owner.desktop.bar.close_popup()
        self.owner.desktop.morgan.toggle()

    @Slot(result=str)
    def reading(self) -> str:
        return self.owner.desktop.machine.last


class Popup(QObject):
    def __init__(self, profile: QWebEngineProfile, bar: "Bar") -> None:
        super().__init__(bar)
        self.bar = bar
        self.desktop = bar.desktop
        self.kind = ""
        self.shown_at = 0.0
        # Which tray item's menu is out, and where along the bar its button
        # is (Qt's units), to center a popup under; -1 is at the bar's end.
        self.tray_item = ""
        self.at = -1
        self.closed, self.closed_at, self.closed_item = "", 0.0, ""
        self.bridge = BarBridge(self, self)
        self.profile = profile
        self.view = make_view(profile, "popup", "talaris-ui://ui/popup.html", self.bridge, self)
        self.surface = LayerSurface(self.view, "talaris-popup")
        # Which showing the page has said it drew (`shownDrawn`); one not said is a page not drawing.
        self.drawn_for = 0.0
        self.remade = False
        # A press anywhere off the dropdown puts it away, as the dock's menu (sensor.ClickAway).
        self.away = ClickAway(profile, self.close, self, name="popup-catcher")
        self.idle = QTimer(self)
        self.idle.setSingleShot(True)
        self.idle.timeout.connect(self.close)

    def describe(self) -> dict:
        # `shown`: which showing this is — a popup opened again on the same kind is a new one to its page.
        return {"popup": self.kind, "shown": self.shown_at, "theme": self.desktop.config["theme"], "edge": self.bar.edge,
                "clock": self.desktop.config.get("clock", {}),
                # The power menu's "Task manager…", where one is installed.
                "taskManager": task_manager() if self.kind == "power" else None,
                # The display popup's: what is plugged in, and how it is shown (displays.py).
                "displays": self.desktop.displays.describe() if self.kind == "display" else None,
                # The bell's list: snoozed, by "you", "display" or "sharing" (snooze.py).
                "snoozed": self.desktop.notifications.snooze.by,
                # Listening's menu: which earlier meeting this continues, and the recent ones it could (listen.py).
                "listening": self.desktop.listener.menu() if self.kind == "listen" else None,
                # The Talaris menu's: how many its News row says are unread, unless News is told to show no badge.
                "newsUnread": self._news_unread() if self.kind == "talaris" else 0,
                # The live pill's panel: all of what is on, the pill showing one of them.
                "live": self.bar.live_now() if self.kind == "today" else None}

    def _news_unread(self) -> int:
        news = getattr(self.desktop, "news", None)
        return news.unread() if news and self.desktop.config["bar"].get("newsBadge", "dot") != "none" else 0

    def show(self, kind: str) -> None:
        self.kind = kind
        self.shown_at = self.away.shown()
        w, h = POPUPS[kind]
        anchor = ANCHOR_BOTTOM if self.bar.edge == "bottom" else ANCHOR_TOP
        keys = KEYBOARD_ON_DEMAND
        # Respecting other surfaces' reserved space puts it just clear of the bar.
        if kind in ("tray", "trayicons") or self.at >= 0:
            # Centered under the icon it belongs to.
            screen = QApplication.primaryScreen().geometry()
            left = max(4, min(int(self.at - zoom(w) / 2), screen.width() - zoom(w) - 4))
            self.surface.placement = None
            self.surface.apply(Placement(OVERLAY, anchor | ANCHOR_LEFT, zoom(w), zoom(h), keys, margins=(left, 0, 0, 0)))
        else:
            self.surface.apply(Placement(OVERLAY, anchor | ANCHOR_RIGHT, zoom(w), zoom(h), keys))
        self.bridge.state.emit(json.dumps(self.describe()))
        self.desktop.panel_keys.changed()
        if kind in ("network", "bluetooth", "battery"):
            self.desktop.machine.panel_read(kind)
            # Not on Wi-Fi: what is known shown at once, then looked for again — the list redrawn when the scan is in.
            if kind == "network":
                self.desktop.machine.panel_read(kind, unjoined=True)
        elif kind == "weather":
            # The forecast asked for each time it opens: an hour old is old (location.py).
            self.desktop.location.forecast()
        self.touched()
        shown = self.shown_at
        QTimer.singleShot(1200, lambda: self._check_drawn(kind, shown))

    def drawn_ok(self, shown: float) -> None:
        self.drawn_for = shown

    def _check_drawn(self, kind: str, shown: float) -> None:
        """
        Shown, but never drawn: the engine lost the popup's picture ("Compositor
        returned null texture") and its surface sits there empty, see-through,
        not even going when closed. Twice it came after a while of ordinary use
        and could not be made to come back on demand. So it is noticed and
        mended: the view made anew, and shown again — once, and logged with what
        was out, to learn what brings it on.
        """
        if self.kind != kind or self.shown_at != shown or self.drawn_for == shown:
            self.remade = False
            return
        out = [p.NAME for p in self.desktop.overlays() if getattr(p, "up", False)]
        log(f"popup: {kind} shown but not drawn (out: {', '.join(out) or 'nothing'}); {'made again' if not self.remade else 'still not drawn'}")
        if self.remade:
            return
        self.remade = True
        old = self.view
        self.surface.placement = None
        old.hide()
        self.view = make_view(self.profile, "popup", "talaris-ui://ui/popup.html", self.bridge, self)
        self.surface = LayerSurface(self.view, "talaris-popup")
        old.deleteLater()
        self.kind = ""

        def again(_ok: bool) -> None:
            self.view.page().loadFinished.disconnect(again)
            self.show(kind)
        self.view.page().loadFinished.connect(again)

    #: Popups sized by what is in them, so no text size or typeface cuts them
    #: off or leaves them half empty; the lists scroll, and keep their size.
    FITTED = ("power", "volume", "brightness", "tray", "trayicons", "battery", "projects", "talaris", "display", "fitness", "weather", "today")

    def fit(self, height: int) -> None:
        if self.kind not in self.FITTED or height <= 0:
            return
        want = math.ceil(height * zoom_of("interface"))
        # Never taller than the screen below the bar: what is longer scrolls inside it. The bar's own height, as
        # it is zoomed, and not a guess at it: on the mini, with large text, a fixed allowance left the power menu
        # running off the screen's bottom (2026-11-29).
        screen = QApplication.primaryScreen()
        if screen is not None:
            bar = 0 if self.bar.desktop.hides("bar") else self.bar.view.height() + self.bar.desktop.edge_gap("bar")
            want = min(want, screen.geometry().height() - bar - 4)
        placed = self.surface.placement
        if placed and abs(placed.height - want) > 1:
            # Resized where it stands, not made anew: its list arrives in steps, and each one made anew was a jump
            # and a redraw as it opened — on the mini, the projects popup stuttered (2026-11-15).
            self.surface.asked = dataclasses.replace(self.surface.asked or placed, height=want)
            self.surface.reflow()

    def fit_width(self, width: int) -> None:
        """As wide as asked, and centered again under the button it belongs to."""
        placed = self.surface.placement
        if self.kind != "trayicons" or width <= 0 or not placed:
            return
        want = math.ceil(width * zoom_of("interface"))
        if abs(placed.width - want) <= 1:
            return
        screen = QApplication.primaryScreen().geometry()
        left = max(4, min(int(self.at - want / 2), screen.width() - want - 4))
        self.surface.asked = dataclasses.replace(self.surface.asked or placed, width=want, margins=(left, 0, 0, 0))
        self.surface.reflow()

    def file_away(self) -> None:
        """From the page — Escape, or the pointer gone elsewhere."""
        if self.away.settling():
            return
        self.close()

    def put_away(self) -> None:
        """The closing key pressed (panelkeys.py): at once — `file_away`'s first moment is for the pointer settling."""
        self.close()

    def close(self) -> None:
        if not self.kind:
            return
        self.desktop.panel_keys.changed()
        # Remembered a moment: pressing a popup's own button closes it (the
        # popup loses the keyboard) just before the press arrives, which must
        # not open it again.
        self.closed, self.closed_at, self.closed_item = self.kind, time.monotonic(), self.tray_item
        self.away.gone()
        self.kind = ""
        self.tray_item = ""
        self.idle.stop()
        self.view.hide()
        # Gone, so the next `apply` makes it anew rather than thinking it is up.
        self.surface.placement = None
        self.bar.changed()

    # What a page's bridge calls on its owner.
    def toggle(self) -> None:
        self.close()

    def left(self) -> None:
        pass

    def touched(self) -> None:
        if self.kind:
            self.idle.start(POPUP_IDLE_LONG_MS if self.kind in ("network", "bluetooth", "clipboard", "today") else POPUP_IDLE_MS)


class Bar(QObject):
    #: Morgan's answer about its reminders, from the thread that asked, to the popup on Qt's own thread.
    _reminders = Signal(str)
    _fitness_got = Signal(str)

    def __init__(self, config: dict, profile: QWebEngineProfile, desktop) -> None:
        super().__init__(desktop)
        self.desktop = desktop
        # Top or bottom, for now. A bar standing on a side edge is a vertical
        # layout of its own, and waits until somebody wants one.
        self.edge = config.get("edge", "top") if config.get("edge") in ("top", "bottom") else "top"
        self.bridge = BarBridge(self, self)
        self.view = make_view(profile, "bar", "talaris-ui://ui/bar.html", self.bridge, self, area="bar")
        self.surface = LayerSurface(self.view, "talaris-bar")
        self.popup = Popup(profile, self)
        #: The live pill (live.py): what it can say that the bar does not know already.
        self.live = Live(self)
        self.info = Info(self)
        self.info.sampled.connect(self.bridge.info.emit)
        QTimer.singleShot(2500, self.info.configured)
        #: A fullscreen window covers the top layer: the bar hides, and comes out over it from the edge (fullscreen.py).
        self.covered = False
        #: The clear room it holds below (or above) itself, as last placed (`place`).
        self.room = 0
        #: When a popup was last opened from it: a touch's second click is not taken for a close (`toggle_popup`).
        self.opened_at = 0.0
        self.hider = Autohide(profile, "bar", self.view, self._show, self._hide, slide_out=self._slide_out,
                              busy=lambda: bool(self.popup.kind) or bool(getattr(desktop, "dock", None) and desktop.dock.busy(bar=True)),
                              parent=self, come_back=lambda: self.desktop.tuck("bar", False),
                              quiet=lambda: self.desktop.in_zen())
        desktop.machine.changed.connect(self._reading)
        # Read every few seconds while a popup shows the readings; every so often otherwise (machine.py).
        desktop.machine.watched = lambda: bool(self.popup.kind)
        desktop.machine.panel.connect(self.popup.bridge.panel.emit)
        desktop.tray.items.connect(lambda _text: self.tray_changed())
        desktop.tray.menu.connect(self._tray_menu)
        desktop.tray.activated.connect(self._tray_activated)
        # Morgan's state, from the stream the process follows: the button wears it.
        desktop.morgan_link.state.connect(lambda _now: self.bridge.state.emit(json.dumps(self.describe())))
        desktop.morgan_link.mute.connect(lambda _on: self.bridge.state.emit(json.dumps(self.describe())))
        desktop.morgan_link.camera.connect(lambda _on: self.bridge.state.emit(json.dumps(self.describe())))
        desktop.morgan_link.sight.connect(lambda: self.bridge.state.emit(json.dumps(self.describe())))
        # Morgan's timers and reminders: beside the bell, and in its list. Asked when Morgan says one was set, changed
        # or went off, when its stream comes back, and each minute (one cancelled by voice says nothing).
        self.timers: list[dict] = []
        self._reminders.connect(self._got_reminders)
        desktop.morgan_link.event.connect(self._morgan_event)
        desktop.morgan_link.state.connect(lambda now: self.read_reminders() if now != "absent" and not self.timers_read else None)
        self.timers_read = False
        self._timers_poll = QTimer(self)
        self._timers_poll.setInterval(60_000)
        self._timers_poll.timeout.connect(self.read_reminders)
        self._timers_poll.start()
        QTimer.singleShot(3000, self.read_reminders)
        # The machine's health (sysmon.py), read every few seconds whatever is open: the power button's badge, yellow
        # for a concern and red for trouble. A level is shown once two readings in a row agree, so a moment's spike
        # (a build, a page loading) does not flash it.
        self.health = {"level": 0, "issues": []}
        self._health_seen: list[int] = []
        self._health_poll = QTimer(self)
        self._health_poll.timeout.connect(self._read_health)
        self._health_poll.start(HEALTH_EVERY_MS)
        # Health from a tracker (the core's fitness.ts): the Health item, read from the core every two minutes off Qt's
        # thread; the core answers at once with what it read last and reads Google again behind it when that is old.
        self.fitness: dict = {}
        self._fitness_got.connect(self._got_fitness)
        self._fitness_poll = QTimer(self)
        self._fitness_poll.timeout.connect(self.read_fitness)
        self._fitness_poll.start(120_000)
        QTimer.singleShot(4000, self.read_fitness)

    def went(self) -> None:
        """A project gone to: the bar's name of it flashes — the bar brought out a moment first, if it hides."""
        self.hider.peek(2600)
        self.bridge.flash.emit()

    def place(self) -> None:
        """Along its edge — or, set to hide, away until the edge is touched."""
        if self.covered:
            self.hider.set(True, self.edge, OVERLAY)
            return
        hide = self.desktop.hides("bar")
        self.hider.set(hide, self.edge)
        if not hide:
            self._show()

    def depth(self) -> int:
        """How far in from its edge the bar stands, out or not: itself, and the space off the edge when floating (_show)."""
        look = self.desktop.config["bar"]
        near = margins(look)[self.edge] if floats(look) else 0
        return zoom(BAR + near, "bar")

    def cover(self, covered: bool) -> None:
        """A fullscreen window in front, or none any more: the bar placed for it."""
        if covered != self.covered:
            self.covered = covered
            self.place()

    def _show(self) -> None:
        screen = QApplication.primaryScreen().geometry()
        edge = ANCHOR_BOTTOM if self.edge == "bottom" else ANCHOR_TOP
        hide = self.desktop.hides("bar") or self.covered
        # A hiding bar reserves nothing: the windows keep the space, and it
        # comes out over them.
        look = self.desktop.config["bar"]
        # Floating, the bar stands off the screen's edges: its surface is the
        # bar and the space between it and the edge, and reserves both.
        near = margins(look)[self.edge] if floats(look) else 0
        tall = zoom(BAR + near, "bar")
        # A shadow needs room to fall into: the surface is that much taller
        # than the space it reserves, and the extra is clear.
        room = zoom(SHADOW_ROOM, "bar") if look.get("shadow") else 0
        # The surface on whole pixels from Qt to the screen (layershell.whole):
        # the difference comes out of the clear room where there is any, else
        # out of the bar itself.
        total = whole(tall + room)
        if room:
            room = max(0, total - tall)
        else:
            tall = total
        self.room = room
        self.surface.placement = None
        self.surface.apply(Placement(OVERLAY if self.covered else TOP, edge | ANCHOR_LEFT | ANCHOR_RIGHT, screen.width(), tall + room,
                                     KEYBOARD_ON_DEMAND, exclusive=-1 if hide else tall + self.desktop.edge_gap("bar")))
        self.bridge.state.emit(json.dumps({**self.describe(), "arrived": hide}))

    def _hide(self) -> None:
        self.view.hide()
        self.surface.placement = None

    def _slide_out(self) -> int:
        """Going back into hiding: its page slides it to the edge, as it came out; answers how long that takes (0: no slide)."""
        look = self.desktop.config["bar"]
        if (look.get("motion") or "slide") != "slide" or not self.view.isVisible():
            return 0
        self.bridge.state.emit(json.dumps({**self.describe(), "leaving": True}))
        return round(260 * {"slow": 1.6, "normal": 1, "fast": .6, "fastest": .3}.get(look.get("speed"), 1)) + 30

    @staticmethod
    def _portrait() -> bool:
        screen = QApplication.primaryScreen()
        g = screen.geometry() if screen is not None else None
        return bool(g and g.height() > g.width())

    def _read_health(self) -> None:
        try:
            now = health()
        except OSError:
            return
        self._health_seen = (self._health_seen + [now["level"]])[-2:]
        level = now["level"] if len(set(self._health_seen)) == 1 else self.health["level"]
        shown = {"level": level, "issues": now["issues"] if level else []}
        if shown != self.health:
            if level != self.health["level"]:
                log(f"health: {['fine', 'a concern', 'trouble'][level]}" + (f" ({'; '.join(i['text'] for i in now['issues'])})" if level else ""))
            self.health = shown
            self.bridge.state.emit(json.dumps(self.describe()))

    def describe(self) -> dict:
        # Said first as the bar is placed (Desktop._edges), and again as the later phases make what it shows: what
        # is made after the bar may not be there yet, so it is asked for with getattr.
        return {
            "edge": self.edge,
            # A screen taller than wide (turned, rotation.py): a short date and time, and no numbers beside the icons.
            "portrait": self._portrait(),
            "project": self.desktop.project,
            # Projects on one desktop (DESIGN, One desktop): the Talaris menu in place of the project's name, and the
            # panels it holds off the bar.
            "oneDesktop": self.desktop.one_desktop(),
            # Demo mode (demo.py): the bar says so, so a made-up world is never taken for the real one.
            "demo": bool(os.environ.get("TALARIS_DEMO")),
            # Where you are (location.py): the weather by the clock, and whether anything else is looking.
            "location": self.desktop.location.describe() if getattr(self.desktop, "location", None) else {},
            "theme": self.desktop.config["theme"],
            # The clear room below (or above) the bar, in the page's pixels.
            "room": round(self.room / (zoom_of("bar") or 1), 3),
            "clock": self.desktop.config["clock"],
            "look": {**self.desktop.config["bar"], "margins": margins(self.desktop.config["bar"])},
            "popup": self.popup.kind,
            # Which tray item's menu is out, for its icon to show it.
            "trayItem": self.popup.tray_item,
            # `absent`, `idle`, `listening`, `thinking`… and whether its
            # conversation is out.
            "morgan": self.desktop.morgan_link.now,
            "morganHers": self.desktop.morgan_link.hers and self.desktop.morgan_link.now not in ("idle", "absent"),
            "morganMuted": self.desktop.morgan_link.muted,
            "morganWhy": self.desktop.morgan_link.why,
            "morganSees": self.desktop.morgan_link.watching,
            "morganSight": self.desktop.morgan_link.sees(),
            "morganHere": self.desktop.morgan_here,
            # Turning with the device (rotation.py): its button, and whether the screen is held.
            "rotation": self.desktop.rotation.describe() if getattr(self.desktop, "rotation", None) else {},
            # The on-screen keyboard (keyboard.py): its button, wherever there is one, and whether it is up.
            "keyboard": _keyboard_state(),
            # The power button's badge: 0 none, 1 yellow, 2 red, and why (sysmon.health).
            "health": self.health,
            # Health from a tracker (fitness.ts), and what its item shows (Settings › Health).
            "fitness": {**self.fitness, "shows": (self.desktop.config.get("health") or {}).get("shows", "steps")},
            # Displays plugged in, and how they are shown (displays.py): the display button, while there is one.
            "displays": self.desktop.displays.describe() if getattr(self.desktop, "displays", None) else {"external": []},
            "morganOpen": bool(getattr(self.desktop, "morgan", None) and self.desktop.morgan.is_open),
            "calendarOpen": bool(getattr(self.desktop, "calendar", None) and self.desktop.calendar.is_open),
            # A weekly review open and not done: its button's dot (review_panel.py).
            "reviewWaiting": bool(getattr(getattr(self.desktop, "review", None), "waiting", False)),
            "reviewLeft": int(getattr(getattr(self.desktop, "review", None), "steps_left", 0)),
            "live": self.live.describe(),
            # The library's readings (barinfo.py).
            "info": self.info.describe(),
            # Listening (listen.py): on, since when, being distilled; and drafts waiting for review.
            "listening": {"up": bool(getattr(getattr(self.desktop, "listener", None), "up", False)),
                          "since": int(getattr(getattr(self.desktop, "listener", None), "began", 0) * 1000),
                          "paused": bool(getattr(getattr(self.desktop, "listener", None), "paused", False)),
                          "busy": bool(getattr(getattr(self.desktop, "listener", None), "busy", False)),
                          "continues": str(getattr(getattr(self.desktop, "listener", None), "continues", "")),
                          "held": int(getattr(getattr(self.desktop, "listener", None), "held_s", 0)),
                          "waiting": int(getattr(getattr(self.desktop, "listen_panel", None), "waiting", 0))},
            "launcherOpen": bool(getattr(self.desktop, "launcher", None) and self.desktop.launcher.is_open),
            "settingsOpen": bool(getattr(self.desktop, "settings", None) and self.desktop.settings.is_open),
            # Every panel by its name (surfaces.py, PANELS): out as a panel, or open as a window.
            "panelsOpen": {**{n: w.is_open for n, w in getattr(self.desktop, "workspaces", {}).items()},
                           **{n: bool(p and p.is_open)
                              for n, p in ((n, self.desktop.panel(n)) for n in self._panel_names())},
                           "shot": bool(getattr(self.desktop, "shot", None) and self.desktop.shot.is_open)},
            # Morgan's timers and reminders, soonest first: the bell counts the next one down within the hour.
            "timers": self.timers,
            # The bell's dot: how many notifications have not been seen in its list.
            # The News item's badge (news_panel.py).
            "newsAnswering": self.desktop.news.answering() if getattr(self.desktop, "news", None) else "",
            "newsUnread": self.desktop.news.unread() if getattr(self.desktop, "news", None) else 0,
            "unread": self.desktop.notifications.unread() if getattr(self.desktop, "notifications", None) else 0,
            "snoozed": self.desktop.notifications.snooze.by if getattr(self.desktop, "notifications", None) else "",
        }

    def _panel_names(self):
        """The panels' names, from the table the Desktop's module keeps (surfaces.py runs as __main__)."""
        return sys.modules[type(self.desktop).__module__].PANELS

    def clips_changed(self) -> None:
        """The clipboard's history changed: its list, if it is out, read again."""
        if self.popup.kind == "clipboard":
            self.popup.bridge.clips.emit()

    def notifications_changed(self) -> None:
        """The list of notifications changed: the bell's list, if it is out, drawn again."""
        if self.popup.kind == "notifications":
            self.popup.bridge.notices.emit(self.notification_listing())

    def snoozing_changed(self) -> None:
        """Notifications snoozed or shown again: the bell, and its list if it is out."""
        self.changed()
        if self.popup.kind == "notifications":
            self.popup.bridge.state.emit(json.dumps(self.popup.describe()))

    def health_window(self) -> None:
        """
        Health in a window of its own (ui/health.html): today's figures and the Trends graphs, with room — an ordinary
        window, tiled as the rest, sharing the popup's bridge (its readings, its Refresh). Made once, brought forward
        after; closed as any window is, and made afresh the next time.
        """
        win = getattr(self, "_health_win", None)
        if win is not None and win.isVisible():
            win.raise_()
            win.activateWindow()
            return
        win = make_view(self.popup.profile, "health-window", "talaris-ui://ui/health.html", self.popup.bridge, self)
        win.setWindowTitle("Health")
        win.resize(1000, 680)
        Evenly(win)
        win.show()
        self._health_win = win
        # Its theme, as the popup's state says it: the window's page hears the popup's bridge.
        QTimer.singleShot(900, lambda: self.popup.bridge.state.emit(json.dumps(self.popup.describe())))
        log("bar: health window opened")

    def read_fitness(self, fresh: bool = False) -> None:
        """Today's health (steps, sleep, heart), as the core last read it — or, `fresh`, read from Google now (the popup's
        Refresh), the popup told when it comes."""
        path = "/health/today?fresh=1" if fresh else "/health/today"
        threading.Thread(target=lambda: self._fitness_got.emit(json.dumps({**(get_json(path, {}, timeout=60) or {}), **({"_fresh": True} if fresh else {})})), daemon=True).start()

    def _got_fitness(self, text: str) -> None:
        try:
            now = json.loads(text)
        except ValueError:
            return
        if not isinstance(now, dict):
            return
        if now.pop("_fresh", False):
            self.popup.bridge.panel.emit(json.dumps({"kind": "fitness", "state": now}))
        if now != self.fitness:
            self.fitness = now
            self.changed()
        # Signed in, and the first reading on its way (the core reads Google behind its answer): asked again shortly,
        # not at the next two-minute turn — the item stayed away four minutes after signing in (2026-12-15).
        if isinstance(now, dict) and now.get("reading"):
            QTimer.singleShot(8000, self.read_fitness)

    def read_reminders(self, cancel: str = "") -> None:
        """
        Morgan's timers and reminders, asked for off Qt's thread (a daemon slow
        to answer must not hold the bar), and pushed to the popup — one
        cancelled first, if `cancel` names it. Morgan not running says so.
        """
        def ask() -> None:
            if cancel:
                answer = morgan_command("admin " + json.dumps({"op": "reminders.cancel", "args": {"id": cancel}}), timeout=8)
                log(f"bar: reminder {cancel} cancelled" if '"ok":true' in answer.replace(" ", "") else f"bar: reminder {cancel} not cancelled: {answer[:200]}")
            self._reminders.emit(morgan_command("reminders", timeout=8))
        threading.Thread(target=ask, daemon=True).start()

    def _got_reminders(self, text: str) -> None:
        try:
            answer = json.loads(text)
        except ValueError:
            answer = {}
        if answer.get("ok"):
            self.timers_read = True
            # Morgan's times are on its own clock, a server's maybe, which need not agree with this machine's: moved
            # onto ours by the difference it says (`now`, protocol 1.10), so a two-minute timer counts down from 2:00.
            skew = int(answer["now"] - time.time() * 1000) if isinstance(answer.get("now"), (int, float)) else 0
            for r in answer.get("reminders", []):
                for k in ("at", "made"):
                    if isinstance(r.get(k), (int, float)):
                        r[k] -= skew
            text = json.dumps(answer)
            timers = [{k: r.get(k) for k in ("id", "at", "made", "text")} for r in answer.get("reminders", [])]
            if timers != self.timers:
                self.timers = timers
                self.changed()
        self.popup.bridge.reminders.emit(text)

    def _morgan_event(self, text: str) -> None:
        if '"reminder"' in text:
            try:
                if json.loads(text).get("type") == "reminder":
                    self.read_reminders()
            except ValueError:
                pass

    def notification_listing(self) -> str:
        n = self.desktop.notifications
        return json.dumps([{**x, "canOpen": n.can_open(x)} for x in n.items])

    def changed(self) -> None:
        """Something the bar lights for opened or closed: said again."""
        self.bridge.state.emit(json.dumps(self.describe()))
        if self.popup.kind == "today":
            self.popup.bridge.state.emit(json.dumps(self.popup.describe()))

    def live_now(self) -> dict:
        """What the live pill's panel lists: all that is on, of which the pill shows one."""
        said = self.describe()
        return {**said["live"], "listening": said["listening"], "timers": said["timers"]}

    def _reading(self, text: str) -> None:
        self.bridge.machine.emit(text)
        self.popup.bridge.machine.emit(text)

    # ------------------------------------------------------------ the tray

    def tray_listing(self) -> str:
        """The tray's items as the bar shows them: none if Settings turned it off, less any put away."""
        look = self.desktop.config["bar"]
        hidden = set(look.get("trayHidden", []))
        items = json.loads(self.desktop.tray.last)
        return json.dumps([{**i, "hidden": i.get("appId") in hidden} for i in items] if look.get("tray", True) else [])

    def tray_changed(self) -> None:
        listing = self.tray_listing()
        self.bridge.tray.emit(listing)
        self.popup.bridge.tray.emit(listing)

    def tray_pane(self, x: float) -> None:
        """The folded tray's icon: its pane of icons, under it, out or away."""
        if self.popup.kind == "trayicons":
            self.popup.close()
            return
        if self.just_closed("trayicons"):
            return
        self.popup.tray_item, self.popup.at = "", int(x * zoom_of("bar"))
        self.popup.show("trayicons")
        log("popup: trayicons")
        self.popup.bridge.tray.emit(self.tray_listing())
        self.bridge.state.emit(json.dumps(self.describe()))

    def tray_do(self, item: str, verb: str, x: float) -> None:
        known = self.desktop.tray.known.get(item)
        if not known:
            return
        # Where on the screen, for an item that places something of its own
        # there; from the folded tray's pane (x < 0), where the pane is.
        at = int(x * zoom_of("bar")) if x >= 0 else self.popup.at
        if verb == "activate" and known.get("itemIsMenu"):
            verb = "menu"
        if verb == "menu":
            if self.popup.kind == "tray" and self.popup.tray_item == item:
                self.popup.close()
                return
            if self.just_closed("tray") and self.popup.closed_item == item:
                return
            self.popup.tray_item, self.popup.at = item, at
            if known.get("menu"):
                self.desktop.tray.do(do="menu", id=item)
            else:
                self.desktop.tray.do(do="context", id=item, x=at, y=0)
        else:
            self.popup.close()
            if verb == "activate":
                # Kept until the answer comes: refused, the menu opens here instead (_tray_activated).
                self.popup.tray_item, self.popup.at = item, at
            self.desktop.tray.do(do=verb, id=item, x=at, y=0)

    def _tray_activated(self, item: str, ok: bool) -> None:
        """A press answered. Refused (no Activate), the item's menu instead; taken, its window brought forward —
        an application asked to show itself cannot take the focus under Wayland, so it is given it."""
        known = self.desktop.tray.known.get(item)
        if not known or self.popup.tray_item != item:
            return
        if not ok:
            if known.get("menu"):
                self.desktop.tray.do(do="menu", id=item)
            else:
                self.desktop.tray.do(do="context", id=item, x=self.popup.at, y=0)
            return
        self.popup.tray_item = ""
        QTimer.singleShot(350, lambda: self._tray_window(known, 3))

    def _tray_window(self, known: dict, tries: int) -> None:
        """The tray item's application's own window, focused if it is not already: the item's process, or one running
        the same program (an Electron app's window may be another of its processes). None after a second or so — an
        app that takes the press and does nothing with it, as Claude's does with its window closed — its menu instead."""
        pid, exe = known.get("pid"), known.get("exe")
        try:
            clients = json.loads(hypr.ask("j/clients") or "[]")
            active = json.loads(hypr.ask("j/activewindow") or "{}")
            here = json.loads(hypr.ask("j/activeworkspace") or "{}").get("name")
        except (OSError, ValueError):
            return

        def ours(c: dict) -> bool:
            if c.get("pid") == pid:
                return True
            try:
                return bool(exe) and os.readlink(f"/proc/{c.get('pid')}/exe") == exe
            except OSError:
                return False

        mine = [c for c in clients if c.get("mapped", True) and ours(c)]
        if not mine:
            if tries > 1:
                QTimer.singleShot(400, lambda: self._tray_window(known, tries - 1))
            elif known.get("menu") and not self.popup.kind:
                log(f"tray: {known.get('appId') or known['id']} showed no window; its menu instead")
                self.popup.tray_item = known["id"]
                self.desktop.tray.do(do="menu", id=known["id"])
            return
        # Already in front: the active window, on the workspace shown. (Moved to an empty workspace, Hyprland still
        # names the window left behind as the active one.)
        if not mine or any(c.get("address") == active.get("address") and c.get("workspace", {}).get("name") == here for c in mine):
            return
        # The one used last, as Hyprland counts it.
        win = min(mine, key=lambda c: c.get("focusHistoryID", 99))
        log(f"tray: {known.get('appId') or known['id']}'s window brought forward ({win.get('workspace', {}).get('name')})")
        hypr.focus(win["address"])

    #: What a bar item is called in its menu (Settings, Bar has the same names).
    ITEM_NAMES = {"where": "Project", "ask": "Launcher", "morgan": "Morgan", "new": "New", "tasks": "Tasks", "people": "People",
                  "files": "Library", "canvas": "Canvas", "writing": "Notes", "day": "Date", "time": "Time", "clock": "Date and time", "weather": "Weather",
                  "loc": "Location in use", "shot": "Screenshot", "clipboard": "Clipboard", "theme": "Light/dark", "net": "Wi-Fi",
                  "bt": "Bluetooth", "vol": "Volume", "bat": "Battery", "bat-n": "Battery percent", "bell": "Notifications", "power": "Power",
                  "bright": "Brightness", "fitness": "Health", "review": "Weekly review", "rotate": "Turn the screen", "tray": "Tray",
                  "settings": "Settings", "listening": "Listening", "osk": "Keyboard", "display": "Displays"}
    #: On the bar by themselves, or always: nothing to hide, and (but Settings) no place of their own to move from.
    STAYS = ("settings", "listening", "display")
    ITEM_NAMES.update({k: v["name"] for k, v in bar_list()["library"].items()})
    #: Off until asked for (ui/barlist.js, optIn): shown when `shown` names them.
    OPT_IN = tuple(bar_list()["optIn"])
    #: Where the bar's shape is pills: an item's own, or the one beside it.
    REGROUP = (("own", "Put in its own pill"), ("left", "Join the pill on the left"), ("right", "Join the pill on the right"))
    #: An item's percentage, shown or not from its menu.
    PERCENT = {"net": "net-n", "vol": "vol-n", "bat": "bat-n", "bright": "bright-n"}
    BADGES = (("dot", "Show dot"), ("count", "Show dot and number"), ("none", "Show no badge"))
    TODAY_COUNTS = (("all", "Pinned and new musings"), ("new", "New musings only"))
    NEWS_COUNTS = (("all", "All unread"), ("major", "Major unread"), ("breaking", "Breaking unread"))
    WEATHER = (("sky", "Show conditions"), ("temp", "Show temperature"), ("both", "Show both"))
    #: The weather's units, as Settings, Location has them (location.py).
    UNITS = (("auto", "Units by where you are"), ("c", "°C"), ("f", "°F"))

    #: The weekly review's button, the tray's icons, and which applications: as Settings, Bar has them.
    REVIEW = (("always", "Show always"), ("open", "Show while one is open"))
    TRAY = ((False, "Icons on the bar"), (True, "Folded into one"))
    APPS = (("all", "All applications"), ("here", "Not other projects'"), ("open", "Open ones only"))

    def _asked_for(self, item: str) -> bool:
        """Whether `item` is off until asked for: turning the screen too, where no sensor turns it (ui/barlayout.js, optIn)."""
        return item in self.OPT_IN or (item == "rotate" and not self.desktop.rotation.describe().get("sensor"))

    def _shown(self, item: str) -> bool:
        look = self.desktop.config["bar"]
        return item in look.get("shown", []) if self._asked_for(item) else item not in look.get("hidden", [])

    def _set_shown(self, item: str, on: bool) -> str:
        look = self.desktop.config["bar"]
        if item == "tray":
            return self.desktop.settings.apply({"bar": {"tray": on}})
        if self._asked_for(item):
            shown = set(look.get("shown", []))
            shown.add(item) if on else shown.discard(item)
            return self.desktop.settings.apply({"bar": {"shown": sorted(shown)}})
        hidden = [x for x in look.get("hidden", []) if x != item] + ([] if on else [item])
        return self.desktop.settings.apply({"bar": {"hidden": hidden}})

    def item_menu(self, item: str, x: float) -> None:
        """
        A bar item's own menu, shown as a tray item's is (the same dropdown,
        under it): hide it from the bar, its own choices, or open the bar's
        settings. Settings itself may not go, nor what comes by itself.
        """
        if item and item not in self.ITEM_NAMES:
            return
        key = f"bar:{item}"
        if self.popup.kind == "tray" and self.popup.tray_item == key:
            self.popup.close()
            return
        self.popup.tray_item, self.popup.at = key, int(x * zoom_of("bar"))
        self.popup.show("tray")
        if not item:
            # Nowhere in particular: the bar's own menu.
            self.popup.bridge.trayMenu.emit(json.dumps({"id": key, "title": "Bar", "items": [
                {"id": 50, "label": "Temporarily hide"},
                {"id": 51, "label": "Turn off autohide" if self.desktop.config["bar"].get("autohide") else "Turn on autohide"},
                {"type": "separator"}, {"id": 2, "label": "Bar settings…"}]}))
            self.bridge.state.emit(json.dumps(self.describe()))
            return
        entries = [] if item in self.STAYS else [{"id": 1, "label": "Hide from the bar"}]
        if item == "clock":
            # One menu for both, pressed on either: each hidden or shown by itself, but never both from here, which would leave
            # nothing to press for this.
            day, time_ = self._shown("day"), self._shown("time")
            entries = [{"id": 130, "label": "Hide date" if day else "Show date", "enabled": time_ or not day},
                       {"id": 131, "label": "Hide time" if time_ else "Show time", "enabled": day or not time_}]
        look = self.desktop.config["bar"]
        for name, first, choices, now in (("review", 90, self.REVIEW, look.get("reviewShows", "always")), ("review", 120, self.BADGES, look.get("reviewBadge", "dot")), ("clock", 140, self.BADGES, look.get("todayBadge", "dot")), ("clock", 150, self.TODAY_COUNTS, look.get("todayCounts", "all")), ("tray", 100, self.TRAY, bool(look.get("trayFold"))),
                                          ("apps", 110, self.APPS, look.get("appsShow", "all"))):
            if item == name:
                entries += [{"type": "separator"}] + [{"id": first + i, "label": label, "toggle": "radio", "state": 1 if now == k else 0}
                                                       for i, (k, label) in enumerate(choices)]
        turned = self.desktop.rotation.describe() if item == "rotate" and getattr(self.desktop, "rotation", None) else {}
        if turned.get("auto") and turned.get("locked"):
            entries.insert(0, {"id": 23, "label": "Turn with the screen again"})
        if item in self.PERCENT:
            # On or off: said as what it will do, not marked (a dot is for one of several).
            entries.append({"id": 3, "label": "Hide percentage" if self._shown(self.PERCENT[item]) else "Show percentage"})
        if item == "morgan":
            link = self.desktop.morgan_link
            entries[:0] = [{"id": 24, "label": "Start listening" if link.muted else "Stop listening", "enabled": link.now != "absent"},
                           {"id": 25, "label": "Turn the camera off" if link.watching else "Turn the camera on", "enabled": link.now != "absent"}, {"type": "separator"}]
        if item == "bell":
            badge = self.desktop.config["bar"].get("badge", "dot")
            entries.insert(0, {"id": 20, "label": "Mark all read", "enabled": self.desktop.notifications.unread() > 0})
            entries.insert(1, {"id": 21, "label": "Show notifications" if self.desktop.notifications.snooze.on else "Snooze notifications"})
            entries.insert(2, {"type": "separator"})
            entries += [{"type": "separator"}] + [{"id": 10 + i, "label": label, "toggle": "radio", "state": 1 if badge == key_ else 0}
                                                   for i, (key_, label) in enumerate(self.BADGES)]
        if item == "news":
            look = self.desktop.config["bar"]
            entries = [{"id": 22, "label": "Mark all read", "enabled": self.desktop.news.any_unread()}, {"type": "separator"}, *entries]
            for first, choices, now in ((70, self.BADGES, look.get("newsBadge", "dot")), (80, self.NEWS_COUNTS, look.get("newsCounts", "major"))):
                entries += [{"type": "separator"}] + [{"id": first + i, "label": label, "toggle": "radio", "state": 1 if now == k else 0}
                                                       for i, (k, label) in enumerate(choices)]
        if item == "weather":
            shows = self.desktop.config["bar"].get("weatherShows", "both")
            units = self.desktop.config.get("location", {}).get("units", "auto")
            entries += [{"type": "separator"}] + [{"id": 30 + i, "label": label, "toggle": "radio", "state": 1 if shows == k else 0}
                                                   for i, (k, label) in enumerate(self.WEATHER)]
            entries += [{"type": "separator"}] + [{"id": 40 + i, "label": label, "toggle": "radio", "state": 1 if units == k else 0}
                                                   for i, (k, label) in enumerate(self.UNITS)]
        if self.desktop.config["bar"].get("shape") == "pills" and item not in ("listening", "display"):
            entries += [{"type": "separator"}] + [{"id": 60 + i, "label": label} for i, (_, label) in enumerate(self.REGROUP)]
        entries += [{"type": "separator"}, {"id": 2, "label": "Bar settings…"}]
        # A part with nothing before it needs no rule.
        while entries[0].get("type") == "separator":
            entries.pop(0)
        self.popup.bridge.trayMenu.emit(json.dumps({"id": key, "title": self.ITEM_NAMES[item], "items": entries}))
        self.bridge.state.emit(json.dumps(self.describe()))

    def item_chosen(self, item: str, entry: int) -> None:
        self.popup.close()
        error = ""
        if entry == 1:
            error = self._set_shown(item, False)
        elif entry == 3 and item in self.PERCENT:
            error = self._set_shown(self.PERCENT[item], not self._shown(self.PERCENT[item]))
        elif entry == 20:
            self.desktop.notifications.read_all()
        elif entry == 21:
            self.desktop.notifications.toggle_snooze()
        elif entry == 22:
            self.desktop.news.read_all()
        elif 70 <= entry < 70 + len(self.BADGES):
            error = self.desktop.settings.apply({"bar": {"newsBadge": self.BADGES[entry - 70][0]}})
        elif 80 <= entry < 80 + len(self.NEWS_COUNTS):
            error = self.desktop.settings.apply({"bar": {"newsCounts": self.NEWS_COUNTS[entry - 80][0]}})
        elif entry == 23:
            self.bridge.rotateFollow()
        elif entry in (130, 131):
            part = "day" if entry == 130 else "time"
            error = self._set_shown(part, not self._shown(part))
        elif entry == 24:
            self.desktop.morgan_link.set_muted(not self.desktop.morgan_link.muted)
        elif entry == 25:
            self.desktop.morgan_link.set_camera(not self.desktop.morgan_link.watching)
        elif 90 <= entry < 90 + len(self.REVIEW):
            error = self.desktop.settings.apply({"bar": {"reviewShows": self.REVIEW[entry - 90][0]}})
        elif 120 <= entry < 120 + len(self.BADGES):
            error = self.desktop.settings.apply({"bar": {"reviewBadge": self.BADGES[entry - 120][0]}})
        elif 140 <= entry < 140 + len(self.BADGES):
            error = self.desktop.settings.apply({"bar": {"todayBadge": self.BADGES[entry - 140][0]}})
        elif 150 <= entry < 150 + len(self.TODAY_COUNTS):
            error = self.desktop.settings.apply({"bar": {"todayCounts": self.TODAY_COUNTS[entry - 150][0]}})
        elif 100 <= entry < 100 + len(self.TRAY):
            error = self.desktop.settings.apply({"bar": {"trayFold": self.TRAY[entry - 100][0]}})
        elif 110 <= entry < 110 + len(self.APPS):
            error = self.desktop.settings.apply({"bar": {"appsShow": self.APPS[entry - 110][0]}})
        elif entry == 50:
            # Away for now, as a Ctrl-click puts it: back when the pointer touches its edge — once the menu has gone.
            QTimer.singleShot(150, lambda: self.desktop.tuck("bar", True))
        elif entry == 51:
            error = self.desktop.settings.apply({"bar": {"autohide": not self.desktop.config["bar"].get("autohide")}})
        elif 60 <= entry < 60 + len(self.REGROUP):
            self.bridge.regroup.emit(item, self.REGROUP[entry - 60][0])
        elif 30 <= entry < 30 + len(self.WEATHER):
            error = self.desktop.settings.apply({"bar": {"weatherShows": self.WEATHER[entry - 30][0]}})
        elif 40 <= entry < 40 + len(self.UNITS):
            error = self.desktop.settings.apply({"location": {"units": self.UNITS[entry - 40][0]}})
        elif 10 <= entry < 10 + len(self.BADGES):
            error = self.desktop.settings.apply({"bar": {"badge": self.BADGES[entry - 10][0]}})
        elif entry == 2:
            self.desktop.settings.open("bar-page")
        if error:
            log(f"bar: {item}'s change not kept ({error})")

    def _tray_menu(self, text: str) -> None:
        menu = json.loads(text)
        if menu.get("id") != self.popup.tray_item:
            return
        self.popup.show("tray")
        log(f"popup: tray menu ({len(menu.get('items', []))} entries)")
        menu["title"] = self.desktop.tray.known.get(menu["id"], {}).get("title", "")
        self.popup.bridge.trayMenu.emit(json.dumps(menu))
        self.bridge.state.emit(json.dumps(self.describe()))

    def just_closed(self, kind: str) -> bool:
        """Whether this popup closed a moment ago — as its own button's press arrives."""
        return self.popup.closed == kind and time.monotonic() - self.popup.closed_at < 0.4

    def toggle_popup(self, kind: str, x: float | None = None) -> None:
        if kind not in POPUPS:
            return
        if self.popup.kind == kind:
            # A tap on a touchscreen comes twice — the page's own click, and the one Qt makes of the touch — and
            # the second, a moment after, would close what the first opened: the popup never seen.
            if time.monotonic() - self.opened_at < 0.4:
                return
            self.popup.close()
            return
        if self.just_closed(kind):
            return
        self.opened_at = time.monotonic()
        # Under its button when the page says where that is; else at the bar's end.
        self.popup.at = int(x * zoom_of("bar")) if x is not None else -1
        self.popup.show(kind)
        if kind == "today":
            self.live.today_opened()
            self.live.read_events()
        # Fresh as it opens, not as of the last idle reading.
        self.desktop.machine.refresh()
        self.bridge.state.emit(json.dumps(self.describe()))
        log(f"popup: {kind}")

    def close_popup(self) -> None:
        self.popup.close()
        self.info.tasks_changed()

    # What the bar page's bridge calls on its owner.
    def toggle(self) -> None:
        self.close_popup()

    def file_away(self) -> None:
        self.close_popup()

    def left(self) -> None:
        pass

    def touched(self) -> None:
        pass
