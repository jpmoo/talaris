# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
The dock: the applications you keep, and what is open.

Along the bottom with its height reserved, like the bar along the top. One row,
in three sections with a rule between (`SECTIONS`): what is **pinned
everywhere**; what is pinned in this project, then what else is open in it;
and, dimmed, what is pinned only in other projects, then what else is open only
there. An item is one application — a dot under it for
each of its windows, a longer bar for the focused one — and a press goes to
the window you were last in, or, for a pin with nothing open, starts it.

**Which windows** is a setting: those on this desktop, or on all of them. When
projects have workspaces (milestone two), "this desktop" becomes "this
project", which is what the setting was asked for.

**Right-click** opens a menu just above the item, on a surface of its own: show
or hide, pin or unpin, a new window, close. Hyprland has no minimizing, so a
hidden window waits on a special workspace nobody summons
(`hypr.HIDDEN`), and its item stays on the dock, dimmed.

**A document** can be pinned too — a spreadsheet, a page in the browser — as
an item of its own beside its application: right-click a window showing it,
"Pin this document…", or drop a file or a link on the dock. It wears its
application's icon with the page's own icon (or a sheet of paper) at its
corner, a press brings forward the window showing it or opens it there, and
its tip says what it is and what it opens in. Which document a window shows is
looked for, not guessed (docs.py); where it cannot be told, nothing is offered.

**Open only in another project**, a press does as its menu says: opens a
new window here, brings its window here, or goes to it — and Shift- and
Ctrl-press each do one of the other two (`clicks`: the app's own choice in its
menu's "When pressed…", else the default in Settings, Dock). Unchosen, an
application whose desktop file has a "new window" action (a browser, a
terminal) opens a new window here; the rest follow the rule in Settings.
Shift and Ctrl do theirs wherever its windows are, here too. The
menu also lists each of its windows on every desktop, with its project, to go
to one, and opens a new window here — and, for one kept in a project, a new
window there (that project gone to).

**Kept in a project**: anything pinned can be (its menu, "Keep in this
project"). Pressed in another project, its project is gone to and it is shown
or opened there, never brought to where you are; the launcher and an app's
own key keep to that as well.

**On the bar too** (`bar_items`, the bar's "Open apps"): every open application, whatever desktop it is on, the ones
in this project lit. The same presses, pictures and menu as here, hung from the bar; only the swelling is the dock's.

**Order** is yours: items are dragged along the dock, and the order is kept in
the settings with the pins.

**Pulled, like everything from the compositor.** An event says the windows
changed; the dock then asks what they are. Events come in bursts — opening a
window is an open, a focus and a title — so it waits a moment and asks once.
"""

from __future__ import annotations

import json
import os
import time

from PySide6.QtCore import QObject, QTimer, Signal, Slot
from PySide6.QtWebEngineCore import QWebEngineProfile
from PySide6.QtWidgets import QApplication

import away
import docs
import hypr
import spawn
from apps import Apps, item_key as _key, keeps_one_window, new_window_command, opens_new_windows
from config import single_window
from core import Bridge, projects as core_projects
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
    keys_let_go,
)
from sensor import Autohide, ClickAway
from thumbs import window_picture
from views import make_view, zoom, zoom_of

#: The dock's thickness beyond its icons: their dots, and room around them.
#: At the 24px icons it starts with, 50.
DOCK_ROOM = 26
#: The item menu's size.
#: The menu's width, and its height before rows: with the room round it for its shadow (dockmenu.html .menu).
MENU = (256, 334)
#: The key a right-click on the dock's empty space opens its menu with: only the dock's own part of it.
BARE = "(dock)"
#: The height of that part: a line between, its heading, and its three.
DOCK_PART = 112
#: An item menu nobody touches puts itself away.
MENU_IDLE_MS = 10000
#: The windows' pictures: each one's room, how many at most, how often the pointer is looked for, how long it may be off them.
PREVIEW_CARD = (188, 164)
#: The line with them: its name, and where it is pinned.
PREVIEW_SAID = 28
#: Where an item stands on the dock and in the bar's applications, in this order.
SECTIONS = ("all", "here", "elsewhere")
PREVIEW_MOST = 6
PREVIEW_LOOK_MS = 120
PREVIEW_GRACE_S = 0.6
#: A press, with Shift, with Ctrl: each does one of `new`, `bring`, `go` (Dock.clicks).
PRESSES = ("click", "shift", "ctrl")
ACTS, LINK_ACTS = ("new", "bring", "go"), ("new", "go")


def valid_clicks(c, acts: tuple) -> bool:
    """Three presses, each a different one of what it can do (`Dock.acts`) — where that is only two, an empty third."""
    if not isinstance(c, dict) or any(not isinstance(c.get(p), str) for p in PRESSES):
        return False
    got = [c[p] for p in PRESSES]
    return sorted(got) == sorted([*acts, "", ""][:3]) and (len(acts) == 3 or got[2] == "")


class DockBridge(Bridge):
    #: Pushed to the page: the items, in order.
    windows = Signal(str)

    @Slot(str)
    def focus(self, address: str) -> None:
        hypr.focus(address)

    @Slot(str)
    def press(self, key: str) -> None:
        self.owner.press(key)

    @Slot()
    def tuck(self) -> None:
        """Ctrl-clicked off its items: the dock away for now, until the pointer touches its edge."""
        self.owner.desktop.tuck("dock", True)

    @Slot(str, str)
    def pressWith(self, key: str, mod: str) -> None:  # noqa: N802 — called from the page by this name
        """A press with Shift or Ctrl held: what that does for it (`clicks`)."""
        self.owner.press(key, mod if mod in ("shift", "ctrl") else "")

    @Slot(str, str)
    def setClicks(self, key: str, clicks: str) -> None:  # noqa: N802 — called from the page by this name
        """The menu's chooser: an app's own clicks, or (empty) back to the default. The menu stays up, to show it."""
        self.owner.set_clicks(key, json.loads(clicks) if clicks else None)

    @Slot(str)
    def order(self, keys: str) -> None:
        self.owner.reorder(json.loads(keys))

    @Slot(str, int)
    def menu(self, key: str, x: int) -> None:
        self.owner.menu.open(key, x)

    @Slot(str, float)
    def tip(self, text: str, x: float) -> None:
        """A tooltip over the item at `x`; empty text puts it away."""
        self.owner.tip(text, x)

    @Slot(str, str)
    def act(self, verb: str, key: str) -> None:
        self.owner.act(verb, key)

    @Slot(str)
    def dropped(self, uris: str) -> None:
        """Files or links let go on the dock: each pinned, to this project."""
        self.owner.dropped(uris)

    @Slot(result=str)
    def listing(self) -> str:
        return self.owner.last

    @Slot(str, float)
    def preview(self, key: str, x: float) -> None:
        """At rest on an item: its windows' pictures (empty: none)."""
        self.owner.preview.show(key, x)

    @Slot()
    def pressedOff(self) -> None:  # noqa: N802 — called from the page by this name
        """A press beside the dock, on its own surface, which is the screen's width."""
        self.owner.hider.away()

    @Slot(float, float)
    def span(self, left: float, right: float) -> None:
        """Where the dock is, as shares of its surface's width: the page's, as it is drawn."""
        self.owner.span(left, right)


class DockMenu(QObject):
    """The right-click menu: a surface of its own, just above the item."""

    def __init__(self, profile: QWebEngineProfile, dock: "Dock") -> None:
        super().__init__(dock)
        self.dock = dock
        self.desktop = dock.desktop
        self.key = ""
        #: Opened from the bar's open applications, not the dock: hung from the bar, with the bar's own part.
        self.bar = False
        self.found: dict | None = None
        self.bridge = DockBridge(self, self)
        self.view = make_view(profile, "dock-menu", "talaris-ui://ui/dockmenu.html", self.bridge, self)
        self.surface = LayerSurface(self.view, "talaris-dock-menu")
        # A press anywhere off the menu puts it away, as the bar's popups (sensor.ClickAway).
        self.away = ClickAway(profile, self.close, self, name="dock-menu-catcher")
        self.idle = QTimer(self)
        self.idle.setSingleShot(True)
        self.idle.timeout.connect(self.close)

    @property
    def last(self) -> str:
        return self.dock.last

    def describe(self) -> dict:
        if self.key == BARE:
            return {"up": True, "bare": True, "item": {}, "edge": self.dock.edge, "theme": self.desktop.config["theme"], "dockAutohide": bool(self.desktop.config["dock"].get("autohide"))}
        item = self.dock.item(self.key, self.bar)
        apps_only = bool(self.key) and not self.key.startswith(("doc:", "class:"))
        return {"up": bool(self.key), "bare": False, "bar": self.bar, "edge": self.dock.edge_of(self.bar),
                "dockAutohide": bool(self.desktop.config["dock"].get("autohide")),
                "appsShow": self.desktop.config["bar"].get("appsShow", "all"), "item": item, "found": self.found, "theme": self.desktop.config["theme"],
                "everywhere": self.everywhere, "elsewhere": self.dock.how(self.key) if apps_only else "",
                "chosen": self.desktop.config["dock"].get("elsewhere", {}).get(self.key, "") if self.key else "",
                # Its three presses, and whether they are its own or the default's (the chooser).
                "clicks": self.dock.clicks(self.key) if self.key else {},
                "clicksOwn": bool(self.key and self.key in self.desktop.config["dock"].get("clicks", {})),
                "acts": list(self.dock.acts(self.key)) if self.key else [],
                # One that opens new windows has more than one to bring: the menu says which ("its last window").
                "manyWindows": bool(self.key and not self.key.startswith(("doc:", "class:")) and opens_new_windows(self.key)),
                # The other projects it is open or kept in, to go to ("Go to Coding").
                "goTo": self._go_to(item),
                # Kept in another project: its name, for "New window in …".
                "keptName": self.dock._project_name(item["keptIn"]) if item.get("keptIn") and not item.get("keptHere") else "",
                # Pinned nowhere, and open: its window can be sent to another project (chosen in the carousel).
                # One pinned anywhere already has a place, and goes by that.
                # Open in another project and not here: its window brought here.
                "canBring": bool(self._to_bring(item)),
                "canSend": not self.desktop.one_desktop() and bool(item) and not item.get("doc") and bool(self.everywhere) and not self._placed(item)}

    #: The item's windows on every desktop, each with its project's name: the menu's list, to go to one.
    everywhere: list = []

    def _go_to(self, item: dict) -> list:
        here = self.desktop.project.get("id", "")
        ids = [w["projectId"] for w in self.everywhere if not w["hidden"] and not w["here"] and w.get("projectId")]
        if item.get("keptIn") and not item.get("keptHere"):
            ids.append(item["keptIn"])
        names = {}
        for pid in ids:
            name = self.dock._project_name(pid)
            if pid != here and name != pid:
                names[pid] = name
        return [{"id": pid, "name": name} for pid, name in names.items()]

    def _placed(self, item: dict) -> bool:
        """
        Pinned in every project, pinned in this one, or kept in one (a stay):
        it has its place, and Send to would fight it. Pinned only in another
        project it has none here — Chrome pinned in Home, open in Coding —
        and may be sent like any other.
        """
        if item.get("pinned"):
            return True
        cfg = self.desktop.config["dock"]
        ident = item.get("id") or item.get("key")
        here = self.desktop.project.get("id", "")
        return (ident in cfg.get("pinned", []) or ident in cfg.get("pinnedIn", {}).get(here, [])
                or ident in cfg.get("stays", {}))

    def _to_bring(self, item: dict) -> str:
        """
        The window Bring here brings: its last used in another project, when it has none here (shown) and is not
        pinned or kept somewhere — that place would only take it back. "" for none.
        """
        if self.desktop.one_desktop() or not item or item.get("doc") or self._placed(item):
            return ""
        if any(w["here"] and not w["hidden"] for w in self.everywhere):
            return ""
        away = [w for w in self.everywhere if not w["here"] and not w["hidden"]]
        return away[0]["address"] if away else ""

    def _window_to_send(self) -> str:
        """The window a Send to moves: the last used here, else the last used anywhere."""
        shown = [w for w in self.everywhere if not w["hidden"]]
        here = [w for w in shown if w["here"]]
        pick = (here or shown or self.everywhere or [None])[0]
        return pick["address"] if pick else ""

    def _everywhere(self, key: str) -> list:
        now = hypr.windows()
        desks = {x["id"]: x["name"] for x in now.get("workspaces", [])}
        out = []
        # Its windows as the launcher finds them too (apps.windows_of).
        for w in self.dock.apps.windows_of(key, now["windows"]):
            out.append({"address": w["address"], "title": w["title"], "hidden": w["hidden"], "here": w["workspace"] == now["active"],
                        "projectId": desks.get(w["workspace"], ""),
                        "project": self.dock._project_name(desks.get(w["workspace"], "")) if desks.get(w["workspace"]) else ""})
        return out

    def open(self, key: str, x: int, bar: bool = False) -> None:
        self.bar = bar
        if key == BARE:
            # On no item: the dock's own part alone (autohide, hide for now, its settings).
            self.key, self.found, self.everywhere = BARE, None, []
            self._place(x, zoom(MENU[0]), zoom(DOCK_PART + 16))
            return
        item = self.dock.item(key, bar)
        if not item:
            return
        self.dock.preview.close()
        self.key = key
        # The document its last-used window shows, if one can be told: offered to pin.
        self.found = None
        self.everywhere = [] if item.get("doc") else self._everywhere(key)
        if not item.get("doc") and item["windows"]:
            w = item["windows"][0]
            self.found = docs.document_of(w, self.dock.apps.lookup(w["class"]))
        # Taller by a row for each window listed (two or more), up to ten.
        # A row for each window listed (two or more), and one for each place they are grouped under.
        places = {"hidden" if x["hidden"] else "here" if x["here"] else x["project"] for x in self.everywhere}
        rows = len(self.everywhere) + len(places) + 1 if len(self.everywhere) > 1 else 0
        rows += len(self._go_to(item))
        rows += 1 if self._to_bring(item) else 0
        w, h = zoom(MENU[0] + (60 if rows else 0)), zoom(MENU[1] + 26 * min(rows, 16) + 120 + DOCK_PART + (56 if bar else 0) + (52 if not item.get("doc") and self.everywhere and not self._placed(item) else 0))
        self._place(x, w, h)

    def _place(self, x: int, w: int, h: int) -> None:
        screen = QApplication.primaryScreen().geometry()
        x = int(x)
        left = max(4, min(int(x) - w // 2, screen.width() - w - 4))
        bottom = self.dock.edge_of(self.bar) == "bottom"
        # Clear of the dock (or the bar): its reserved space does that, unless it is hiding
        # and so reserves none, when the menu stands off by its height.
        off = self.dock.standoff(self.bar)
        anchor = (ANCHOR_BOTTOM if bottom else ANCHOR_TOP) | ANCHOR_LEFT
        margins = (left, 0 if bottom else off, 0, off if bottom else 0)
        self.surface.placement = None
        self.surface.apply(Placement(OVERLAY, anchor, w, h, KEYBOARD_ON_DEMAND, margins=margins))
        self.away.shown()
        self.bridge.state.emit(json.dumps(self.describe()))
        self.idle.start(MENU_IDLE_MS)
        self.desktop.panel_keys.changed()

    def file_away(self) -> None:
        """From the page — Escape, or the pointer gone elsewhere: not while it is still settling (sensor.ClickAway)."""
        if self.away.settling():
            return
        self.close()

    def put_away(self) -> None:
        """The closing key pressed (panelkeys.py): at once — `file_away`'s first moment is for the pointer settling."""
        self.close()

    def close(self) -> None:
        if not self.key:
            return
        self.desktop.panel_keys.changed()
        self.key = ""
        self.idle.stop()
        self.away.gone()
        self.view.hide()
        self.surface.placement = None
        self.bridge.state.emit(json.dumps(self.describe()))

    def act(self, verb: str, key: str) -> None:
        if verb in ("dock-autohide", "dock-tuck", "dock-settings"):
            self.close()
            if verb == "dock-autohide":
                self.desktop.settings.apply({"dock": {"autohide": not self.desktop.config["dock"].get("autohide")}})
            elif verb == "dock-tuck":
                # Away for now, as a Ctrl-click puts it: back when the pointer touches its edge — once the menu has gone.
                QTimer.singleShot(150, lambda: self.desktop.tuck("dock", True))
            else:
                self.desktop.settings.open("bar-page" if self.bar else "dock-page")
            return
        if verb.startswith("bar-apps-"):
            self.close()
            self.desktop.settings.apply({"bar": {"appsShow": verb[len("bar-apps-"):]}})
            return
        if verb == "bar-off":
            self.close()
            self.desktop.bar.item_chosen("apps", 1)
            return
        item = self.dock.item(key, self.bar)
        found = self.found
        address = self._window_to_send() if verb.startswith("send") else self._to_bring(item) if verb == "fetch" else ""
        name = item.get("name", "it")
        self.close()
        if verb in ("send", "send-follow") and address:
            # Which project, asked in the carousel; then its window to that project's desktop — and, following, you with it.
            follow = verb == "send-follow"

            def send(project: str) -> None:
                self.desktop.activity.record("window.send", app=key, to=project)
                hypr.carry(address, self.desktop.workspace_for(project))
                if follow:
                    self.desktop.go_to_project(project, announce=True)
                    hypr.focus(address)

            self.desktop.jump.pick(f"Send {name} and go with it to" if follow else f"Send {name} to", send)
            return
        if verb == "fetch" and address:
            # Its window from the project it is in, to this one, and the keys with it.
            here = self.desktop.project.get("id", "")
            self.desktop.activity.record("window.send", app=key, to=here)
            hypr.carry(address, self.desktop.workspace_for(here))
            QTimer.singleShot(80, lambda: hypr.focus(address))
            return
        if verb.startswith("project:"):
            # One of the projects it is open or kept in, gone to.
            self.desktop.go_to_project(verb[len("project:"):], announce=True)
            return
        if verb.startswith("go:"):
            # One of its windows, chosen from the list: shown, or gone to where it is (its project with it).
            address = verb[3:]
            w = next((x for x in hypr.windows()["windows"] if x["address"] == address), None)
            if w and w["hidden"]:
                hypr.show(address)
            elif w:
                hypr.focus(address)
            return
        if verb in ("doc-here", "doc-all") and found:
            self.dock.pin_doc(found, item.get("id", ""), "here" if verb == "doc-here" else "all")
            return
        self.dock.act(verb, key, self.bar)

    # What a page's bridge may call on its owner.
    def toggle(self) -> None:
        self.close()

    def left(self) -> None:
        pass

    def touched(self) -> None:
        if self.key:
            self.idle.start(MENU_IDLE_MS)

    def press(self, key: str, mod: str = "") -> None:
        pass

    def set_clicks(self, key: str, clicks: dict | None) -> None:
        self.dock.set_clicks(key, clicks)
        # Chosen in the menu: it stays up a while longer, to see it.
        self.idle.start(MENU_IDLE_MS)

    def reorder(self, keys: list) -> None:
        pass

    def dropped(self, uris: str) -> None:
        pass


class PreviewBridge(Bridge):
    @Slot(str)
    def pick(self, address: str) -> None:
        self.owner.pick(address)


class DockPreview(QObject):
    """
    A dock item's windows, wherever they are, as each last looked (thumbs.py):
    a surface of its own, just above the item, while the pointer is on the item
    or on it. A press on one goes to that window or brings it, as `Dock.how`
    says for that application.
    """

    def __init__(self, profile: QWebEngineProfile, dock: "Dock") -> None:
        super().__init__(dock)
        self.dock = dock
        self.desktop = dock.desktop
        self.key = ""
        #: Over the bar's open applications, and where along the bar those are: the pointer on them keeps it.
        self.bar = False
        self.across = (0.0, 1.0)
        self.windows: list = []
        self.said = ""
        self.bridge = PreviewBridge(self, self)
        self.view = make_view(profile, "dock-preview", "talaris-ui://ui/dockpreview.html", self.bridge, self)
        self.surface = LayerSurface(self.view, "talaris-dock-preview")
        self._off = 0.0
        self.watch = QTimer(self)
        self.watch.setInterval(PREVIEW_LOOK_MS)
        self.watch.timeout.connect(self._look)

    def describe(self) -> dict:
        return {"up": bool(self.key), "windows": self.windows, "said": self.said, "edge": self.dock.edge_of(self.bar), "theme": self.desktop.config["theme"],
                "opacity": self.desktop.config["panels"].get("opacity", 100)}

    def show(self, key: str, x: float, bar: bool = False, across: tuple[float, float] = (0.0, 1.0)) -> None:
        if not key:
            self.close()
            return
        if self.dock.menu.key or not self.dock.item(key, bar):
            return
        self.bar, self.across = bar, across
        listed = self.dock.menu._everywhere(key)
        if not listed:
            self.close()
            return
        self.key = key
        self._off = time.monotonic() + PREVIEW_GRACE_S
        item = self.dock.item(key, bar)
        self.said = f"{item['name']} — {item['said']}"
        self.windows = [{**w, "image": window_picture(w["address"])} for w in listed[:PREVIEW_MOST]]
        screen = QApplication.primaryScreen().geometry()
        w, h = zoom(PREVIEW_CARD[0] * len(self.windows) + 16), zoom(PREVIEW_CARD[1] + PREVIEW_SAID + 16)
        left = max(4, min(int(x * (zoom_of("bar") if bar else self.dock.view.zoomFactor())) - w // 2, screen.width() - w - 4))
        look = self.desktop.config["dock"]
        swell = round((int(look.get("iconSize", 24)) + 12) * max(0, int(look.get("magnify", 100)) - 100) / 100)
        off = self.dock.standoff(True) if bar else self.dock.thickness() + swell
        bottom = self.dock.edge_of(bar) == "bottom"
        anchor = (ANCHOR_BOTTOM if bottom else ANCHOR_TOP) | ANCHOR_LEFT
        self.surface.placement = None
        self.surface.apply(Placement(OVERLAY, anchor, w, h, KEYBOARD_NONE, margins=(left, 0 if bottom else off, 0, off if bottom else 0)))
        self.bridge.state.emit(json.dumps(self.describe()))
        self.watch.start()

    def _look(self) -> None:
        """Off both it and the dock (or the bar's applications) for a moment (the pointer crossing from one to the other is not leaving): gone."""
        if away.over("talaris-dock-preview") or (away.over("talaris-bar", self.across) if self.bar else away.over("talaris-dock", self.dock._reach())):
            self._off = time.monotonic() + PREVIEW_GRACE_S / 2
        elif time.monotonic() > self._off:
            self.close()

    def pick(self, address: str) -> None:
        key = self.key
        self.close()
        self.dock.pick_window(key, address)

    def close(self) -> None:
        self.watch.stop()
        if self.key:
            self.key = ""
            self.windows = []
            self.view.hide()
            self.surface.placement = None
            self.bridge.state.emit(json.dumps(self.describe()))

    # What the page's bridge may call on its owner.
    def file_away(self) -> None:
        self.close()

    def toggle(self) -> None:
        pass

    def left(self) -> None:
        pass

    def touched(self) -> None:
        pass


class Dock(QObject):
    def __init__(self, config: dict, profile: QWebEngineProfile, desktop, apps: Apps) -> None:
        super().__init__(desktop)
        self.desktop = desktop
        self.apps = apps
        # The bar's edge is the other one; side edges wait, as the bar's do.
        self.edge = config.get("edge", "bottom") if config.get("edge") in ("top", "bottom") else "bottom"
        self.last = "[]"
        self.items: dict[str, dict] = {}
        #: The bar's open applications, by key, while they are on it; and what its page was last told of them.
        self.bar_items: dict[str, dict] = {}
        self.bar_last = "[]"
        self.bridge = DockBridge(self, self)
        # Its own area, not the interface's: the dock has no text size (views.AREAS), and a zoomed page was cut off by its fixed thickness.
        self.view = make_view(profile, "dock", "talaris-ui://ui/dock.html", self.bridge, self, area="dock")
        self.surface = LayerSurface(self.view, "talaris-dock")
        self.hider = Autohide(profile, "dock", self.view, self._show, self._hide, slide_out=self._slide_out,
                              busy=lambda: self.busy(), parent=self,
                              on_it=lambda: away.over("talaris-dock", self._reach()), come_back=lambda: self.desktop.tuck("dock", False),
                              quiet=lambda: self.desktop.in_zen())
        self.menu = DockMenu(profile, self)
        self.preview = DockPreview(profile, self)
        #: A window covers the screen (a game, a fullscreen video): the dock hides, and comes out over it from the edge (fullscreen.py).
        self.covered = False
        #: Nothing to show — nothing open here, nothing pinned: the dock is not there (refresh).
        self.empty = False
        #: Where the dock is across its surface, as shares of its width (the page's `span`): near it, it does not hide by itself.
        self._span = (0.0, 1.0)
        self._soon = QTimer(self)
        self._soon.setSingleShot(True)
        self._soon.timeout.connect(self.refresh)
        desktop.events.windows.connect(lambda: self._soon.start(80))

    def place(self) -> None:
        """Along its edge — or, set to hide, away until the edge is touched — or, turned off, nowhere."""
        if not self.desktop.config["dock"].get("enabled", True) or self.empty:
            self.hider.set(False, self.edge)
            self.menu.close()
            self._hide()
            # The bar's applications are still this one's to say. Left to the next window opened, they were not on the
            # bar at all where Talaris started with none open (2026-12-29).
            self._soon.start(80)
            return
        if self.covered:
            # Hiding as if set to, its edge above the window: out over it when the pointer reaches the edge.
            self.hider.set(True, self.edge, OVERLAY)
            self.refresh()
            return
        hide = self.desktop.hides("dock")
        self.hider.set(hide, self.edge)
        if not hide:
            self._show()
        self.refresh()

    def cover(self, covered: bool) -> None:
        """A window covering the screen, or none any more: the dock placed for it, as the bar is."""
        if covered != self.covered:
            self.covered = covered
            self.place()

    def tip(self, text: str, x: float) -> None:
        # Clear of the dock (its reserved space, or its height while it hides)
        # and of an icon magnified under the pointer.
        look = self.desktop.config["dock"]
        swell = round((int(look.get("iconSize", 24)) + 12) * (int(look.get("magnify", 100)) - 100) / 100)
        off = (self.thickness() if self.desktop.hides("dock") else 0) + max(0, swell)
        self.desktop.tip.show(text, x * self.view.zoomFactor(), self.edge, off, area="dock")

    def item(self, key: str, bar: bool = False) -> dict:
        """An item as the dock has it, or as the bar's open applications do; {} for none."""
        return (self.bar_items if bar else self.items).get(key, {})

    def busy(self, bar: bool = False) -> bool:
        """Whether a menu or pictures hung from the dock (or from the bar) are out: it does not hide under them."""
        return any(p.key and p.bar == bar for p in (self.menu, self.preview))

    def edge_of(self, bar: bool) -> str:
        return self.desktop.bar.edge if bar else self.edge

    def standoff(self, bar: bool) -> int:
        """How far what hangs from the dock (or the bar) stands off its edge: nothing where the space it reserves does that."""
        if bar:
            return self.desktop.bar.depth() if self.desktop.hides("bar") or self.desktop.bar.covered else 0
        return self.thickness() if self.desktop.hides("dock") else 0

    def thickness(self) -> int:
        """How tall the dock is: its icons at the size Settings gives, and the room round them."""
        return int(self.desktop.config["dock"].get("iconSize", 24)) + DOCK_ROOM

    def _show(self) -> None:
        screen = QApplication.primaryScreen().geometry()
        edge = ANCHOR_TOP if self.edge == "top" else ANCHOR_BOTTOM
        hide = self.desktop.hides("dock") or self.covered
        # Room beyond the space reserved, clear: for a shadow to fall into, and
        # for icons to swell into when magnified (a 36px item at its largest).
        look = self.desktop.config["dock"]
        swell = round((int(look.get("iconSize", 24)) + 12) * (int(look.get("magnify", 100)) - 100) / 100)
        room = max(14 if look.get("shadow") else 0, swell + 6 if swell else 0)
        self.surface.placement = None
        tall = self.thickness()
        # The keyboard on demand: on Wayland a press says nothing of the keys held, and Shift-
        # and Ctrl-press need them — they come with the keyboard. Focus follows the mouse, so
        # it is the dock's while the pointer is on it, and the window's again once it leaves.
        self.surface.apply(Placement(OVERLAY if self.covered else TOP, edge | ANCHOR_LEFT | ANCHOR_RIGHT, screen.width(), tall + room,
                                     KEYBOARD_ON_DEMAND, exclusive=-1 if hide else tall + self.desktop.edge_gap("dock")))
        self.bridge.state.emit(json.dumps({**self.describe(), "arrived": hide}))

    def span(self, left: float, right: float) -> None:
        self._span = (max(0.0, min(left, 1.0)), max(0.0, min(right, 1.0)))

    @property
    def spanned(self) -> tuple[float, float]:
        """Where along its edge the dock is drawn, as shares of the screen's width (its page last said, `span`)."""
        return self._span

    def _reach(self) -> tuple[float, float]:
        """
        Where the pointer counts as on the dock, as shares of its surface's
        width: the surface is the screen's, and takes every press across it (held
        to the dock itself, windows beneath showed through, and icons went dead;
        Qt's mask on a layer surface is not to be relied on). Beside
        the dock, room for magnifying (Settings, Dock): an icon swelling at the
        end pushes past where the dock was drawn before it swelled.
        """
        w = self.view.width()
        if w <= 0:
            return self._span
        look = self.desktop.config["dock"]
        swell = round((int(look.get("iconSize", 24)) + 12) * max(0, int(look.get("magnify", 100)) - 100) / 100)
        pad = (32 + 3 * swell) / w
        return max(0.0, self._span[0] - pad), min(1.0, self._span[1] + pad)

    def pointer_back(self) -> None:
        """
        Out, and still (core.Bridge.drawn): its icons have come to rest under a
        pointer that has not moved, and a page says what is under the pointer
        only on a move — so an icon took no press, and showed no hand, until
        the pointer moved about. The move is made for it, and again a moment
        on, for a page slow to draw that last frame.
        """
        hypr.refocus_pointer()
        QTimer.singleShot(150, hypr.refocus_pointer)

    def _hide(self) -> None:
        self.view.hide()
        self.surface.placement = None

    def _slide_out(self) -> int:
        """Going back into hiding: its page slides it to the edge, as it came out; answers how long that takes (0: no slide)."""
        look = self.desktop.config["dock"]
        if (look.get("motion") or "slide") != "slide" or not self.view.isVisible():
            return 0
        self.bridge.state.emit(json.dumps({**self.describe(), "leaving": True}))
        return round(260 * {"slow": 1.6, "normal": 1, "fast": .6, "fastest": .3}.get(look.get("speed"), 1)) + 30

    def describe(self) -> dict:
        return {"edge": self.edge, "theme": self.desktop.config["theme"], "look": self.desktop.config["dock"]}

    # ------------------------------------------------------------ what is shown

    def _gather(self, now: dict, everywhere: bool) -> dict[str, dict]:
        """
        What is pinned — here, or in other projects (`pinnedIn`, their names) — and what is open, by key: `now`'s windows
        on this desktop, or `everywhere`. Each with its section (`place`) and where it is pinned, in words (`said`).
        """
        cfg = self.desktop.config["dock"]
        # Pinned in every project, then in this one only.
        everywhere_pins = list(cfg.get("pinned", []))
        here = self.desktop.project.get("id", "")
        pinned = everywhere_pins + [k for k in cfg.get("pinnedIn", {}).get(here, []) if k not in everywhere_pins]
        items: dict[str, dict] = {}
        # Documents pinned everywhere, then here: items of their own, before the applications.
        pinned_docs = [d for d in cfg.get("docs", []) if d.get("where") in ("all", here)]
        pinned_docs.sort(key=lambda d: d.get("where") != "all")
        for d in pinned_docs:
            items[f"doc:{d['id']}"] = {**self._doc_item(d), "pinned": True, "pinnedWhere": "all" if d.get("where") == "all" else "here"}
        for key in pinned:
            app = self.apps.by_id(key)
            if app:
                items[key] = {"key": key, "id": key, "name": app["name"], "icon": app["icon"], "pinned": True,
                              "pinnedWhere": "all" if key in everywhere_pins else "here", "windows": []}
        # Pinned in other projects, by their names; not one archived, or since deleted.
        projects = self._other_projects(here)
        others: dict[str, list] = {}
        for pid, name in projects.items():
            for key in cfg.get("pinnedIn", {}).get(pid, []):
                others.setdefault(key, []).append(name)
        for key, names in others.items():
            app = None if key in items else self.apps.by_id(key)
            if app:
                items[key] = {"key": key, "id": key, "name": app["name"], "icon": app["icon"], "pinned": False, "windows": []}
            if key in items:
                items[key]["pinnedIn"] = names
        docs_elsewhere = [d for d in cfg.get("docs", []) if d.get("where") in projects]
        for d in docs_elsewhere:
            items[f"doc:{d['id']}"] = {**self._doc_item(d), "pinned": False, "pinnedIn": [projects[d["where"]]]}
        for w in sorted(now["windows"], key=lambda w: w["recent"]):
            # Hidden windows count wherever they were; the others only on this
            # desktop, unless the dock is set to show every desktop's.
            if not (w["hidden"] or everywhere or w["workspace"] == now["active"]):
                continue
            app = self.apps.lookup(w["class"])
            key = _key(app, w["class"])
            # A window showing a pinned document is that document's; one pinned in another project, only a window there
            # (here, it is its application's, as it would be were the document not pinned at all).
            for d in pinned_docs + ([] if w["hidden"] or w["workspace"] == now["active"] else docs_elsewhere):
                if (d.get("app") == app.get("id") or (d["kind"] == "url" and docs.is_browser(app, w["class"]))) and docs.shows(d, w, app):
                    key = f"doc:{d['id']}"
                    break
            item = items.setdefault(key, {"key": key, "id": app.get("id", ""), "name": app["name"], "icon": app["icon"],
                                          "pinned": False, "windows": []})
            # Most recently focused first, so a press goes to the one you were in.
            item["windows"].append({"address": w["address"], "title": w["title"], "hidden": w["hidden"],
                                    "focused": w["address"] == now["focused"], "class": w["class"], "pid": w["pid"],
                                    "here": w["workspace"] == now["active"], "workspace": w["workspace"]})
        # Its exceptions to the general rule: kept in a project, or always brought — honoured whatever the rule (`how`).
        rule = single_window(self.desktop.config)
        stays, brings = cfg.get("stays", {}), cfg.get("brings", [])
        for item in items.values():
            if not item["pinned"] and not item.get("pinnedIn"):
                continue
            item["rule"] = rule
            if stays.get(item["key"]):
                item["keptIn"] = stays[item["key"]]
                item["keptHere"] = stays[item["key"]] == here
            if item["key"] in brings:
                item["brought"] = True
        # Another project's: kept there, and not open here; or (the dock showing every desktop's) open only on other desktops.
        # Which, by name, for its tip.
        desks = {x["id"]: x["name"] for x in now.get("workspaces", [])}
        for item in items.values():
            shown = [w for w in item["windows"] if not w["hidden"]]
            item["away"] = bool((item.get("keptIn") and not item.get("keptHere") and not any(w["here"] for w in item["windows"]))
                                or (shown and not any(w["here"] for w in shown)))
            # Each window elsewhere says where, for the tip.
            for w in shown:
                if not w["here"] and desks.get(w["workspace"]):
                    w["project"] = self._project_name(desks[w["workspace"]])
            if item["away"]:
                where = [item["keptIn"]] if item.get("keptIn") and not item.get("keptHere") else []
                where += [desks.get(w["workspace"], "") for w in shown]
                item["awayIn"] = list(dict.fromkeys(self._project_name(x) for x in where if x))
            # Its section goes by its pin, wherever it is open; with none, by where it is open.
            if item["pinned"]:
                item["place"] = item["pinnedWhere"]
            else:
                item["place"] = "elsewhere" if item.get("pinnedIn") or (item["away"] and not self.desktop.one_desktop()) else "here"
            item["said"] = self._pinned_said(item)
        return items

    def _doc_item(self, d: dict) -> dict:
        """A pinned document as an item, with none of its windows yet."""
        app = self.apps.by_id(d.get("app", "")) or {"name": d.get("app") or "", "icon": ""}
        return {"key": f"doc:{d['id']}", "id": d.get("app", ""), "name": d["name"], "appName": app["name"], "icon": app["icon"],
                "doc": {"kind": d["kind"], "target": d["target"], "badge": d.get("icon", ""),
                        "missing": d["kind"] == "file" and not os.path.exists(d["target"])}, "windows": []}

    def _pinned_said(self, item: dict) -> str:
        """Where an item is pinned, for its tip and its pictures: "Pinned in Home". And where it is kept, if that is not the same."""
        names = item.get("pinnedIn", [])
        if item["pinned"]:
            said = "Pinned everywhere" if item["pinnedWhere"] == "all" else "Pinned here" + (f" and in {', '.join(names)}" if names else "")
        else:
            said = f"Pinned in {', '.join(names)}" if names else "Not pinned"
        if item.get("keptIn") and not item.get("keptHere"):
            kept = self._project_name(item["keptIn"])
            if kept != item["keptIn"] and names != [kept]:
                said += f", kept in {kept}"
        return said

    @staticmethod
    def _in_sections(items: dict, place) -> list:
        """The items section by section; in each the pinned first, then the rest, both in the order you put them."""
        return sorted(items.values(), key=lambda i: (SECTIONS.index(i["place"]), not (i["pinned"] or i.get("pinnedIn")), place(i)))

    def refresh(self) -> None:
        cfg = self.desktop.config["dock"]
        now = hypr.windows()
        items = self._gather(now, cfg.get("scope") == "all")
        # Your order first; anything never placed goes after, by name, so an
        # icon does not jump about as focus moves.
        rank = {key: i for i, key in enumerate(cfg.get("order", []))}

        def place(item):
            return (rank.get(item["key"], len(rank)), item["name"].lower())
        self.items = items
        text = json.dumps(self._in_sections(items, place))
        if text != self.last:
            self.last = text
            self.bridge.windows.emit(text)
        self._tell_bar(now, place)
        # Nothing open here and nothing pinned: no dock at all, and its space given to windows — back with the first one.
        if (not items) != self.empty:
            self.empty = not items
            self.place()
            # In the carousel, the space it held is held by a spacer while it is gone (surfaces.py, `hold_spaces`).
            self.desktop.hold_spaces()

    def _tell_bar(self, now: dict, place) -> None:
        """
        The bar's applications (Settings, Bar), told to its page where they are on it: the dock's own, in its
        sections and its order, with all that is open in any project, each with whether it is open in this one (`lit`)
        and its windows' marks. Their titles are not sent — a title
        may change every second, and the page has no use for it (the pictures say them).
        """
        on = "apps" in self.desktop.config["bar"].get("shown", [])
        self.bar_items = self._gather(now, True) if on else {}
        # Projects on one desktop: nothing is another project's, so nothing is lit over the rest.
        apart = not self.desktop.one_desktop()
        # Which of them (Settings, Bar; its menus): all, not other projects', or only what is open.
        which = self.desktop.config["bar"].get("appsShow", "all")
        wanted = {"here": lambda i: i["place"] != "elsewhere", "open": lambda i: i["windows"]}.get(which, lambda _i: True)
        told = [{"key": i["key"], "name": i["name"], "appName": i.get("appName", ""), "icon": i["icon"], "doc": i.get("doc"),
                 "lit": apart and any(w["here"] and not w["hidden"] for w in i["windows"]),
                 "place": i["place"], "said": i["said"],
                 "windows": [{"focused": w["focused"], "hidden": w["hidden"]} for w in i["windows"]]}
                for i in self._in_sections(self.bar_items, place) if wanted(i)]
        text = json.dumps(told)
        if text != self.bar_last:
            self.bar_last = text
            self.desktop.bar.bridge.apps.emit(text)

    def _other_projects(self, here: str) -> dict[str, str]:
        """The projects you are not in, by id, with their names; not the archived."""
        return {p["id"]: p.get("name", "") for p in core_projects() if p.get("id") not in ("", None, here) and not p.get("archived")}

    def _project_name(self, key: str) -> str:
        """A project's name, from its id (a desktop is named by its project's id); the key itself for none."""
        return next((p.get("name", key) for p in core_projects() if p.get("id") == key), key)

    # ------------------------------------------------------------ what it does

    def pick_window(self, key: str, address: str) -> None:
        """
        One of its windows, chosen by its picture: shown if hidden, gone to if
        here; elsewhere, brought or gone to as `how` says for it — a new window
        being no answer to a window chosen, the rule in Settings says then.
        """
        now = hypr.windows()
        w = next((x for x in now["windows"] if x["address"] == address), None)
        if not w:
            return
        if w["hidden"]:
            hypr.show(address)
            return
        if w["workspace"] == now["active"]:
            hypr.focus(address)
            return
        how = self.how(key)
        if (single_window(self.desktop.config) if how == "new" else how) == "bring":
            hypr.show(address, now["activeTarget"])
            self.desktop.winfx.arrived(address)
        else:
            hypr.focus(address)

    def how(self, key: str) -> str:
        """
        What calling something open in another project does — a press here,
        the launcher, its key, a plugin's window: `bring` its window here, `go`
        to it, or open a `new` window here. The one rule, for all of them, in
        this order. Its own choice (its menu's). Else its keeping: kept in
        another project, gone to; kept in this one, brought home; on the
        "always brought" list, brought. Else an application its desktop file
        says opens new windows (a "new window" action: a browser, a terminal)
        opens a new one here. Else the rule in Settings (most applications say
        nothing either way, and are taken as keeping one window). A document,
        or a window with no application to know it by, is never `new`.
        """
        cfg = self.desktop.config
        chosen = cfg["dock"].get("elsewhere", {}).get(key, "")
        if chosen in ("bring", "go", "new"):
            return chosen
        kept = cfg["dock"].get("stays", {}).get(key)
        if kept:
            return "go" if kept != self.desktop.project.get("id", "") else "bring"
        if key in cfg["dock"].get("brings", []):
            return "bring"
        if not key.startswith(("doc:", "class:")) and opens_new_windows(key):
            return "new"
        return single_window(cfg)

    def new_window(self, app_id: str) -> None:
        """A new window of an application, here: by its own "new window" action where it has one (a browser's), else started again."""
        fresh = new_window_command(app_id)
        if fresh:
            args = [a for a in fresh if not (a.startswith("%") and len(a) == 2)]
            hypr.launch(*args)
        elif self.apps.is_launchable(app_id):
            hypr.launch("gtk-launch", app_id)

    def clicks(self, key: str) -> dict:
        """
        What a press does, with Shift, with Ctrl: each one of `new` (a new
        window here), `bring` (its last window brought here) and `go` (gone
        to), every one reachable. The app's own (its menu's "When pressed…"),
        else the default in Settings, Dock — an app's older one-choice
        exception still says what a plain press does — else a plain press
        as `elsewhere` says, and the other two in that order. One that keeps
        a single window has no `new`, and a pinned link no `bring`: its third
        is "" (`acts`). {} for a window of no application.
        """
        acts = self.acts(key)
        if not acts:
            return {}
        cfg = self.desktop.config["dock"]

        def whole(first: str, order: list) -> dict:
            can = [a for a in order if a in acts]
            got = [first if first in acts else can[0]]
            got = [*got, *(a for a in can if a != got[0]), "", ""][:3]
            return dict(zip(PRESSES, got))

        own = cfg.get("clicks", {}).get(key)
        if valid_clicks(own, acts):
            return dict(own)
        base = cfg.get("clicksDefault")
        legacy = cfg.get("elsewhere", {}).get(key, "")
        if valid_clicks(base, ACTS):
            order = [base[p] for p in PRESSES]
            return whole(legacy or order[0], order)
        # A link told to be brought, which it cannot be, is gone to.
        return whole(self.how(key), ["go", "new"] if acts == LINK_ACTS else list(ACTS))

    def acts(self, key: str) -> tuple:
        """
        What a press on it can do: all three; not a `new` window for an app that keeps one; not `bring` for a pinned
        link, its browser's window holding other pages too. None for a window with no application to know it by.
        """
        if key.startswith("class:"):
            return ()
        if key.startswith("doc:"):
            doc = next((d for d in self.desktop.config["dock"].get("docs", []) if d["id"] == key[4:]), None)
            return () if doc is None else LINK_ACTS if doc["kind"] == "url" else ACTS
        return ("bring", "go") if keeps_one_window(key) else ACTS

    def set_clicks(self, key: str, clicks: dict | None) -> None:
        cfg = self.desktop.config["dock"]
        mine = {k: v for k, v in cfg.get("clicks", {}).items() if k != key}
        change = {"clicks": mine}
        if clicks is not None:
            if not valid_clicks(clicks, self.acts(key)):
                return
            mine[key] = {p: clicks[p] for p in PRESSES}
            # The older one-choice exception is taken up in it.
            change["elsewhere"] = {k: v for k, v in cfg.get("elsewhere", {}).items() if k != key}
        self.desktop.change_config({"dock": change})
        if self.menu.key == key:
            self.menu.bridge.state.emit(json.dumps(self.menu.describe()))

    def press(self, key: str, mod: str = "", bar: bool = False) -> None:
        """A press: the window last used; again, the next; a pin with nothing open is started. With Shift or Ctrl: as `clicks` says."""
        item = self.item(key, bar)
        if not item:
            return
        windows = item["windows"]
        if bar:
            # The bar lists every project's: those here come first, and are gone round alone, as on the dock.
            windows = [w for w in windows if w["here"] or w["hidden"]] or windows
        if item.get("doc"):
            self.press_doc(item, mod, windows)
            return
        # Shift or Ctrl: its own one of the three, wherever its windows are.
        if mod and item["id"]:
            act = self.clicks(key).get(mod, "")
            if act == "new":
                self.new_window(item["id"])
                return
            if act and self.desktop.launcher.app_windows(item["id"]):
                now = hypr.windows()
                self.desktop.launcher.bring_app(item["id"], (now["active"], now["activeTarget"]), go=act == "go")
                return
        # Open only in another project: as its menu says — a new window here, brought here, or gone to.
        # (A hidden window counts as here: pressed, it is shown.)
        choice = self.clicks(key).get("click", "") if item["id"] else ""
        if choice and item["id"] and not any(w.get("here") or w["hidden"] for w in windows):
            mine = self.desktop.launcher.app_windows(item["id"])
            if mine and choice == "new":
                self.new_window(item["id"])
                return
            if mine:
                now = hypr.windows()
                self.desktop.launcher.bring_app(item["id"], (now["active"], now["activeTarget"]), go=choice == "go")
                return
        # Open nowhere, and kept in another project: started there.
        if not windows and item.get("keptIn") and not item.get("keptHere"):
            self.go_kept(item)
            return
        # Open nowhere, pinned only in another project, and this press goes to it: that project gone to, and it started there.
        if not windows and item["id"] and (self.clicks(key).get(mod or "click") == "go"):
            home = self._pinned_only_in(item)
            if home:
                self.start_in(home, item["id"])
                return
        if not windows:
            if item["id"] and self.apps.is_launchable(item["id"]):
                # Brought, gone to or started, as the launcher would.
                self.desktop.launcher.call_app(item["id"])
            return
        self._go_round(windows)

    @staticmethod
    def _go_round(windows: list) -> None:
        """The window last used brought forward; pressed again, the next."""
        at = next((i for i, w in enumerate(windows) if w["focused"]), -1)
        target = windows[0] if at < 0 else windows[(at + 1) % len(windows)]
        if target["hidden"]:
            hypr.show(target["address"])
        else:
            hypr.focus(target["address"])

    def act(self, verb: str, key: str, bar: bool = False) -> None:
        item = self.item(key, bar)
        if not item:
            return
        self.desktop.activity.record(f"dock.{verb}", app=item.get("id") or key)
        cfg = self.desktop.config["dock"]
        # What of the dock's settings this changes, made at the end in one change.
        change = {}
        if item.get("doc") and verb in ("pin-all", "pin-here", "unpin"):
            # A document: moved between every project and this one, or taken off.
            ident = item["key"][4:]
            here = self.desktop.project.get("id", "") or "all"
            kept = []
            for d in cfg.get("docs", []):
                if d["id"] == ident:
                    if verb == "unpin":
                        continue
                    d = {**d, "where": "all" if verb == "pin-all" else here}
                kept.append(d)
            change["docs"] = kept
        elif verb in ("bring-here", "unbring") and item["pinned"]:
            brings = [k for k in cfg.get("brings", []) if k != key]
            if verb == "bring-here":
                brings.append(key)
            change["brings"] = brings
        elif verb in ("keep-here", "unkeep") and item["pinned"]:
            here = self.desktop.project.get("id", "")
            stays = {k: v for k, v in cfg.get("stays", {}).items() if k != key}
            if verb == "keep-here" and here:
                stays[key] = here
            change["stays"] = stays
        elif verb == "open" and item.get("doc"):
            self.open_doc(item)
        elif verb in ("pin-all", "pin-here", "unpin"):
            if not item["id"]:
                return  # nothing to start it by again, so nothing to pin
            # Taken from wherever it was pinned, then put where it was asked: every
            # project (pinned), or this one (pinnedIn, by the project's id).
            here = self.desktop.project.get("id", "")
            pinned = [k for k in cfg.get("pinned", []) if k != item["id"]]
            within = {p: [k for k in ids if k != item["id"]] for p, ids in cfg.get("pinnedIn", {}).items()}
            if verb == "pin-all":
                pinned.append(item["id"])
            elif verb == "pin-here" and here:
                within.setdefault(here, []).append(item["id"])
            change["pinned"] = pinned
            change["pinnedIn"] = {p: ids for p, ids in within.items() if ids}
        elif verb == "hide":
            for w in item["windows"]:
                if not w["hidden"]:
                    hypr.hide(w["address"])
        elif verb == "show":
            for w in reversed(item["windows"]):
                if w["hidden"]:
                    hypr.show(w["address"])
        elif verb == "close":
            if item["windows"]:
                hypr.close(item["windows"][0]["address"])
        elif verb == "close-all":
            for w in item["windows"]:
                hypr.close(w["address"])
        elif verb == "new" and item["id"]:
            self.new_window(item["id"])
        elif verb == "new-kept" and item["id"] and item.get("keptIn"):
            # A new window in the project it is kept in: that project gone to, and the window opened there.
            self.desktop.go_to_project(item["keptIn"], announce=True)
            self.new_window(item["id"])
        elif verb.startswith("elsewhere-") and item["id"] and not item.get("doc"):
            # Its choice for when it is open in another project; "elsewhere-rule" back to Settings' rule.
            choice = verb[len("elsewhere-"):]
            chosen = {k: v for k, v in cfg.get("elsewhere", {}).items() if k != key}
            if choice in ("bring", "go", "new"):
                chosen[key] = choice
            change["elsewhere"] = chosen
        if verb == "unpin":
            # Unpinned, its exception goes with it.
            change["stays"] = {k: v for k, v in cfg.get("stays", {}).items() if k != key}
            change["brings"] = [k for k in cfg.get("brings", []) if k != key]
        if change:
            self.desktop.change_config({"dock": change})
        self._soon.start(80)

    def _pinned_only_in(self, item: dict) -> str:
        """The other project an application is pinned in (the first of them), if it is not pinned here or everywhere; else ""."""
        if item["pinned"]:
            return ""
        others = self._other_projects(self.desktop.project.get("id", ""))
        pins = self.desktop.config["dock"].get("pinnedIn", {})
        return next((pid for pid in others if item["key"] in pins.get(pid, [])), "")

    def start_in(self, project: str, app_id: str) -> None:
        """An application open nowhere, started on another project's desktop, which is gone to."""
        def there() -> None:
            self.desktop.go_to_project(project, announce=True)
            self.desktop.launcher.call_app(app_id)

        keys_let_go(there)
        log(f"dock: {app_id} started in the project it is pinned in")

    def go_kept(self, item: dict) -> None:
        """A pinned thing kept in another project: shown where it is, or that project gone to and it opened there."""
        if item["id"] and self.desktop.launcher.kept(item["id"]):
            return
        self.desktop.go_to_project(item["keptIn"], announce=True)
        if item["id"] and self.apps.is_launchable(item["id"]):
            hypr.launch("gtk-launch", item["id"])

    def press_doc(self, item: dict, mod: str, windows: list) -> None:
        """
        A press on a pinned document: a window of it here comes forward. Else (or with Shift or Ctrl) as `clicks` says:
        opened here (`new`); or the window showing it, wherever it is, gone to or brought here; shown nowhere, opened —
        to `go`, in the project it is kept or pinned in.
        """
        if not mod and any(w["here"] or w["hidden"] for w in windows):
            self._go_round(windows)
            return
        act = self.clicks(item["key"]).get(mod or "click", "")
        if not act:
            return
        if act == "new":
            self.open_doc(item)
            return
        now = hypr.windows()
        d = {"kind": item["doc"]["kind"], "target": item["doc"]["target"]}
        showing = next((w for w in sorted(now["windows"], key=lambda w: w["recent"]) if docs.shows(d, w, self.apps.lookup(w["class"]))), None)
        if showing and (act == "bring" or showing["hidden"]):
            hypr.show(showing["address"], now["activeTarget"])
        elif showing:
            hypr.focus(showing["address"])
        else:
            home = item["keptIn"] if item.get("keptIn") and not item.get("keptHere") else self._doc_home(item)
            if act == "go" and home:
                def there() -> None:
                    self.desktop.go_to_project(home, announce=True)
                    self.open_doc(item)

                keys_let_go(there)
            else:
                self.open_doc(item)

    def _doc_home(self, item: dict) -> str:
        """The other project a document is pinned in; "" for one pinned here or everywhere."""
        where = next((d.get("where", "") for d in self.desktop.config["dock"].get("docs", []) if d["id"] == item["key"][4:]), "")
        return where if where in self._other_projects(self.desktop.project.get("id", "")) else ""

    # ------------------------------------------------------------ documents

    def open_doc(self, item: dict) -> None:
        """A pinned document, opened in its application — or by whatever opens it, if that is gone."""
        target = item["doc"]["target"]
        if item["doc"]["kind"] == "file" and not os.path.exists(target):
            mid = QApplication.primaryScreen().geometry().width() / 2
            self.desktop.tip.show(f"{item['name']} is not where it was pinned", mid, self.edge, self.thickness(), area="dock")
            QTimer.singleShot(3000, self.desktop.tip.hide)
            return
        # A page in a browser: a new window of its own, here — handed to the browser as it is, it would
        # open as a tab in whichever window the browser already has, in whatever project that is.
        fresh = new_window_command(item["id"]) if item["id"] and item["doc"]["kind"] == "url" else None
        if fresh:
            args = [target if a in ("%u", "%U", "%f", "%F") else a for a in fresh if not (a.startswith("%") and len(a) == 2 and a not in ("%u", "%U", "%f", "%F"))]
            if target not in args:
                # An action that takes no address (Chrome's): told to make a new window, and given it.
                if "--new-window" not in args:
                    args.append("--new-window")
                args.append(target)
            hypr.launch(*args)
        elif item["id"] and self.apps.is_launchable(item["id"]):
            hypr.launch("gtk-launch", item["id"], target)
        else:
            hypr.launch("xdg-open", spawn.web_address(target))

    def pin_doc(self, found: dict, app_id: str, where: str) -> None:
        """A document kept on the dock: here (this project) or everywhere; the page's icon saved to wear."""
        here = self.desktop.project.get("id", "")
        if not app_id or not self.apps.is_launchable(app_id):
            app_id = self.app_for(found["target"])
        ident = docs.doc_id(found["target"])
        icon = ""
        if found["kind"] == "url":
            icon = os.path.basename(docs.page_icon(found["target"]))
        entry = {"id": ident, "kind": found["kind"], "target": found["target"], "name": found["name"],
                 "app": app_id, "icon": icon, "where": "all" if where == "all" or not here else here}
        docs_now = self.desktop.config["dock"].get("docs", [])
        self.desktop.change_config({"dock": {"docs": [d for d in docs_now if d["id"] != ident] + [entry]}})
        self._soon.start(80)

    def app_for(self, target: str) -> str:
        """What opens a file or a link by default, as a launchable desktop id; empty if none is."""
        wanted = docs.default_app(target)
        if self.apps.is_launchable(wanted):
            return wanted
        # A browser set as default by a made-up entry ("userapp-Firefox-XXXX"): found by its name.
        name = wanted.removeprefix("userapp-").rsplit("-", 1)[0].lower()
        return next((a["id"] for a in self.apps.launchable() if name and a["name"].lower() == name), "")

    def dropped(self, uris: str) -> None:
        from urllib.parse import unquote
        for line in uris.splitlines():
            u = line.strip()
            if not u or u.startswith("#"):
                continue
            if u.startswith("file://"):
                path = unquote(u[7:])
                if os.path.exists(path):
                    self.pin_doc({"kind": "file", "target": path, "name": os.path.basename(path.rstrip("/")) or path}, "", "here")
            elif u.startswith(("http://", "https://")):
                self.pin_doc({"kind": "url", "target": u, "name": docs.page_name(u)}, "", "here")

    def reorder(self, keys: list) -> None:
        """The order the items were dragged into, kept."""
        self.desktop.change_config({"dock": {"order": [k for k in keys if isinstance(k, str)]}})

    # What the page's bridge calls on its owner; a dock has no modes.
    def toggle(self) -> None:
        pass

    def file_away(self) -> None:
        self.menu.close()

    def left(self) -> None:
        pass

    def touched(self) -> None:
        pass
