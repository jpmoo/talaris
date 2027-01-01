# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
What opens from the bar — Morgan's conversation, the calendar — as a panel,
or as a window.

**A panel:** centered over the rest of the screen, which it dims (the page
draws the panel and the dim; `ui/motion.js` plays its coming and going, with
the windows' or the drawers' motion as Settings says), a layer surface over
everything; a press on the dim puts it away (`sensor.Presses`, which hears
what the page may not).

**A window:** the panel's button (the expand corners) makes it an ordinary
window of this process — the same page, loaded again with `?window=1`, sharing
the panel's bridge — which Hyprland tiles beside the rest, and puts full screen
by its own key. A window has one button, close; closed by it or as any window
is closed, it is put away, and the bar opens the panel again next time. What was a desktop of
its own for this (`hypr.DESK`) is not needed: a window is already where windows
are. Layer surfaces and ordinary windows share the process because layer-shell
is attached per window (layershell.py).
"""

from __future__ import annotations

import json
import os

from PySide6.QtCore import QEvent, QObject, Qt, QTimer
from PySide6.QtWebEngineCore import QWebEngineProfile
from PySide6.QtWidgets import QApplication

import hypr
from core import Bridge
from evenly import Evenly
from layershell import KEYBOARD_ON_DEMAND, LayerSurface, Placement, full_screen
from sensor import Presses
from views import log, make_view

def point_at(view) -> None:
    """
    The pointing hand, from Qt, until the page says otherwise. A page sets its
    cursor only after a move it has seen, and one shown for the first time has
    seen none: the pointer, over the dim where the bar's button was, showed an
    arrow until it moved. The dim is a button (a press there closes the panel).
    """
    target = view.focusProxy() or view
    target.setCursor(Qt.CursorShape.PointingHandCursor)


def pointer_back(view) -> None:
    """
    The page has drawn: the pointer given back to it (hypr.refocus_pointer).
    The first time a page shows, it answers that with an arrow — it cannot yet
    say what is under the pointer — so while the pointer has not moved (still
    on the dim, where the bar's button was) the hand is set again, twice.
    """
    try:
        at = json.loads(hypr.ask("j/cursorpos"))
    except ValueError:
        at = None
    hypr.refocus_pointer()

    def again() -> None:
        try:
            if at and json.loads(hypr.ask("j/cursorpos")) == at:
                point_at(view)
        except ValueError:
            pass
    for ms in (120, 400):
        QTimer.singleShot(ms, again)


def viewport(view) -> list:
    """The size a page will be once its surface covers the screen, in its own pixels: arriving waits for it."""
    screen = QApplication.primaryScreen().geometry()
    z = view.zoomFactor() or 1
    return [round(screen.width() / z), round(screen.height() / z)]


#: How long the page has to finish leaving before the surface goes anyway.
LEAVE_LIMIT_MS = 1600
#: A window's size when first made, before Hyprland tiles it.
WINDOW_SIZE = (1000, 720)


class Overlay(QObject):
    #: Who it is: its log's name, its surface's, and its motion's in Settings (`overlays`).
    NAME = ""
    #: Its window's title, which Hyprland and the dock show.
    TITLE = ""
    #: Put away after this long untouched; 0 is never.
    IDLE_MS = 0
    #: Its page made the first time it is wanted, not at start: a page is a renderer's worth of memory,
    #: kept for one opened now and then. False: made at start, for one wanted at once (Morgan, Tasks).
    LAZY = False
    #: The keyboard while it is out: when a field in it is pressed — or its own, for one opened to be
    #: typed into or answered by keys (the launcher, New, the carousel).
    KEYBOARD = KEYBOARD_ON_DEMAND
    #: The pointing hand as it arrives: over the whole screen, the dim under the pointer is a button
    #: (`point_at`). A box in the middle of the screen (Settings) leaves the pointer to its page.
    HAND = True
    #: Its page let go of once it has been away this long (ms), and made again when next wanted: its memory given
    #: back, for one opened now and then whose page is heavy (Settings). 0: kept. Only for a LAZY one.
    UNLOAD_AFTER_MS = 0
    #: Its surface gives the pointer back once the compositor shows it (layershell's nudge). A page that
    #: says when it has drawn (`pointer_back`) is given it back then instead: nudged before, it showed an arrow.
    NUDGE = False

    def __init__(self, profile: QWebEngineProfile, desktop, url: str, bridge: Bridge, area: str = "interface") -> None:
        super().__init__(desktop)
        self.desktop = desktop
        self.profile, self.url, self.area = profile, url, area
        self.up = False
        self.leaving = False
        self.bridge = bridge
        self._view = None
        self._surface = None
        if not self.LAZY:
            self._make()
        # The same page as an ordinary window, made the first time it is wanted.
        self.window = None
        self.windowed = False
        self.idle = QTimer(self)
        self.idle.setSingleShot(True)
        self.idle.timeout.connect(self._idle)
        self._unload_soon = QTimer(self)
        self._unload_soon.setSingleShot(True)
        self._unload_soon.timeout.connect(self._unload)

    def _make(self) -> None:
        self._view = make_view(self.profile, self.NAME, self.url, self.bridge, self, area=self.area)
        self._surface = LayerSurface(self._view, f"talaris-{self.NAME}", nudge=self.NUDGE)
        Presses(self._view, dead=self._dead)

    @property
    def view(self):
        """Its page: made now, if it never has been."""
        if self._view is None:
            self._make()
        return self._view

    @property
    def surface(self):
        if self._surface is None:
            self._make()
        return self._surface

    def pointer_back(self) -> None:
        """Its page has drawn and is arriving (core.Bridge.drawn): the screen behind darkened with it (dim.py), the pointer given back."""
        if self.up and not getattr(self, "_aside", False):
            self.desktop.dim.deepen(self)
        if self.HAND:
            pointer_back(self.view)
        else:
            hypr.refocus_pointer()

    @property
    def is_open(self) -> bool:
        """Out as a panel or open as a window: one meaning of open, for the bar's lights and anything else asking."""
        return self.up or self.windowed

    def describe(self) -> dict:
        # The clock as Settings has it (12 or 24 hours), so any time a page shows reads the same as the bar's.
        return {"up": self.up, "theme": self.desktop.config["theme"], "windowed": self.windowed,
                "motion": self.desktop.motion(self.NAME), "viewport": viewport(self._view) if self._view is not None else None,
                "clock": self.desktop.config.get("clock", {}),
                # Morgan installed on this machine: its pieces shown (morgan.installed).
                "morganHere": bool(getattr(self.desktop, "morgan_here", True))}

    def placement(self) -> Placement:
        """Where it goes: the whole screen, the page drawing the panel in it. A box in the middle (Settings) says otherwise."""
        return full_screen(self.KEYBOARD)

    def _place(self) -> None:
        self.surface.placement = None
        self.surface.apply(self.placement())
        self.bridge.state.emit(json.dumps(self.describe()))

    def mused(self, muse: dict) -> None:
        """A musing made while this panel covers the bar: said in a thought bubble above it (thought.js, live.py)."""
        ui = os.path.join(os.path.dirname(os.path.abspath(__file__)), "ui")
        parts = []
        for name in ("livepill.js", "thought.js"):
            with open(os.path.join(ui, name), encoding="utf-8") as f:
                parts.append(f.read())
        # In a function: a page that has livepill.js of its own would refuse it twice.
        self.view.page().runJavaScript("(() => {" + "\n".join(parts) + f"\nThought.show({json.dumps(muse)});}})()", 0)

    # What a subclass adds to coming and going.
    def opened(self) -> None:
        pass

    def closed(self) -> None:
        pass

    def open(self) -> None:
        if self.windowed:
            self.focus_window()
            return
        self.leaving = False
        self._unload_soon.stop()
        if not self.up:
            self.up = True
            if self.HAND:
                point_at(self.view)
            # The dim every panel has (dim.py): up and clear now, darkened as the page arrives —
            # not while another program's window is in front of it (`step_aside`).
            if not getattr(self, "_aside", False):
                self.desktop.dim.hold(self)
            self._place()
            log(f"{self.NAME}: open")
            self.desktop.panel_keys.changed()
            self.opened()
        self.view.setFocus()
        self.touched()

    def toggle(self) -> None:
        """The bar's button: the panel out or away — or, when it is a window, that window brought forward."""
        if self.windowed:
            self.focus_window()
        elif self.up:
            self.file_away()
        else:
            self.open()

    # ------------------------------------------------------------ a window

    def grow(self) -> None:
        """The panel's button: a window. The window's: a panel again."""
        if self.windowed:
            self.to_panel()
        else:
            self.to_window()

    # Where the page is — its page, its selection — carried across, so a panel made a window (or a window made a panel
    # again) opens where it was. A page says it with `window.talarisPlace()` (anything JSON) and goes to one with
    # `window.talarisGoTo(place)`; a page with neither opens as it would.
    PLACE_JS = "window.talarisPlace ? JSON.stringify(window.talarisPlace()) : ''"

    def _carry(self, source, target, fresh: bool) -> None:
        def go(place) -> None:
            if not place:
                return
            script = f"window.talarisGoTo && window.talarisGoTo({place})"
            # A page still loading is given it once loaded (the page holds it until its bridge is there).
            if fresh and target.page().isLoading():
                def loaded(ok: bool) -> None:
                    target.loadFinished.disconnect(loaded)
                    if ok:
                        target.page().runJavaScript(script, 0)
                target.loadFinished.connect(loaded)
            else:
                target.page().runJavaScript(script, 0)
        source.page().runJavaScript(self.PLACE_JS, 0, go)

    def to_window(self) -> None:
        fresh = self.window is None
        if self.window is None:
            sep = "&" if "?" in self.url else "?"
            self.window = make_view(self.profile, f"{self.NAME}-window", f"{self.url}{sep}window=1", self.bridge, self, area=self.area)
            self.window.setWindowTitle(self.TITLE or self.NAME.title())
            self.window.resize(*WINDOW_SIZE)
            self.window.installEventFilter(self)
            Evenly(self.window)
        # The panel goes at once — the window is where it went.
        if self.up:
            self.up = False
            self.leaving = False
            self.idle.stop()
            self.desktop.dim.release(self)
            self.view.hide()
            self.surface.placement = None
            self.desktop.panel_keys.changed()
        self._carry(self.view, self.window, fresh)
        self.windowed = True
        self.window.show()
        self.bridge.state.emit(json.dumps(self.describe()))
        self.opened()
        log(f"{self.NAME}: a window")
        QTimer.singleShot(250, self.focus_window)

    def to_panel(self) -> None:
        self.windowed = False
        if self.window is not None:
            self._carry(self.window, self.view, False)
            self.window.hide()
            # After the place is carried across (it is asked of the window's page).
            QTimer.singleShot(1000, self._let_window_go)
        self.open()

    def _let_window_go(self) -> None:
        """A window closed, or made a panel again: its page let go of, made afresh if it is wanted again. Kept, a
        closed window held a whole second copy of its page all day (the Tasks window: 300 MB, 2026-11-24)."""
        window = self.window
        if window is None or self.windowed:
            return
        from views import forget_view  # noqa: PLC0415
        self.window = None
        window.removeEventFilter(self)
        forget_view(window)
        channel = window.page().webChannel() if window.page() is not None else None
        window.deleteLater()
        if channel is not None:
            channel.deleteLater()
        log(f"{self.NAME}: window let go of")

    def _address(self) -> str:
        """This window's address in Hyprland: this process's window with its title."""
        try:
            clients = json.loads(hypr.ask("j/clients") or "[]")
        except ValueError:
            return ""
        title = self.window.windowTitle() if self.window is not None else ""
        return next((c["address"] for c in clients if c.get("pid") == os.getpid() and c.get("title") == title), "")

    def focus_window(self) -> None:
        address = self._address()
        if address:
            hypr.focus(address)

    def close_window(self) -> None:
        """The window's close button: closed as any window is (the event filter hears it)."""
        if self.window is not None:
            self.window.close()

    def eventFilter(self, watched, event) -> bool:  # noqa: N802 — Qt's name
        # Closed as any window is closed (Hyprland's key, say): put away, a window no longer.
        if watched is self.window and event.type() == QEvent.Type.Close:
            self.windowed = False
            self.bridge.state.emit(json.dumps(self.describe()))
            self.closed()
            log(f"{self.NAME}: window closed")
            QTimer.singleShot(0, self._let_window_go)
        return False

    # ------------------------------------------------------------ out of the way

    def step_aside(self) -> None:
        """
        Another program's window is coming (a file chooser): ordinary windows
        open under a panel's layer and could not be reached. The panel goes,
        its page as it was, until `come_back`.
        """
        self.idle.stop()
        self.desktop.dim.release(self)
        if self.up and not getattr(self, "_aside", False):
            self._aside = True
            self.view.hide()
            self.surface.placement = None
            self.desktop.panel_keys.changed()

    def come_back(self) -> None:
        if not getattr(self, "_aside", False):
            return
        self._aside = False
        if self.up:
            self.desktop.dim.hold(self)
            self.desktop.dim.deepen(self)
            self._place()
            self.view.setFocus()
            self.touched()
            self.desktop.panel_keys.changed()

    # ------------------------------------------------------------ going

    def put_away(self) -> None:
        """The closing key pressed (panelkeys.py)."""
        self.file_away()

    def file_away(self) -> None:
        # A window stays: it is put away as windows are.
        if not self.up:
            return
        # What put it away, said: a panel going by itself is otherwise a mystery (the keyboard's button, 2026-11-14).
        import traceback  # noqa: PLC0415
        by = " < ".join(f"{os.path.basename(f.filename)}:{f.name}" for f in traceback.extract_stack(limit=4)[:-1][::-1])
        log(f"{self.NAME}: put away ({by})")
        self.up = False
        self.idle.stop()
        self.desktop.dim.release(self)
        self.desktop.panel_keys.changed()
        self.closed()
        # The page plays its leaving, then says so (`left`); then the surface goes.
        self.leaving = True
        self.bridge.leave.emit()
        QTimer.singleShot(LEAVE_LIMIT_MS, self.left)

    def left(self) -> None:
        if not self.leaving:
            return
        self.leaving = False
        self.view.hide()
        self.surface.placement = None
        # Gone, said: a page that arrives only from away (the canvas's, the
        # writing's) hears that it is away, so that the next time it arrives.
        self.bridge.state.emit(json.dumps(self.describe()))
        if self.UNLOAD_AFTER_MS and self.LAZY:
            self._unload_soon.start(self.UNLOAD_AFTER_MS)

    def _unload(self) -> None:
        """Away a while: its page let go of — view, page, channel and surface — to be made afresh when next wanted."""
        if self.up or self.leaving or self.windowed or getattr(self, "_aside", False) or self._view is None:
            return
        from views import forget_view  # noqa: PLC0415
        view, surface = self._view, self._surface
        self._view = self._surface = None
        if surface is not None:
            surface.forget()
        forget_view(view)
        channel = view.page().webChannel() if view.page() is not None else None
        view.close()
        view.deleteLater()
        if channel is not None:
            channel.deleteLater()
        log(f"{self.NAME}: page let go of, away")

    def _dead(self) -> None:
        """Its page did not get far enough to put it away itself (Presses): put away from here."""
        if self.up and not self.windowed:
            log(f"{self.NAME}: its page is not answering; put away")
            self.file_away()

    #: Its own idle time, not the panels' one: the launcher and the project switcher, which are pickers, not panels.
    OWN_IDLE = False

    def idle_ms(self) -> int:
        """How long it stays out untouched: the panels' one setting (Settings, Panels, Put away), or its own; 0 is never."""
        if self.OWN_IDLE or not self.IDLE_MS:
            return self.IDLE_MS
        return int(self.desktop.config.get("idleSeconds", 300)) * 1000

    def touched(self) -> None:
        if self.up and self.idle_ms():
            self.idle.start(self.idle_ms())

    def busy(self) -> bool:
        """Something under way that idling must not interrupt."""
        return False

    #: Asked of the page before it is put away: a page may say it is busy (`talarisBusy()`), and a field with the
    #: keys — text being typed — always is.
    BUSY_JS = ("(() => { try { if (window.talarisBusy && window.talarisBusy()) return true; } catch (e) {} "
               "const a = document.activeElement; return !!(a && a.closest && a.closest('input, textarea, select, [contenteditable=\"\"], [contenteditable=true]')); })()")

    def _idle(self) -> None:
        if self.busy():
            self.touched()
            return
        view = self.window if (self.windowed and self.window) else self._view
        if view is None:
            self.file_away()
            return

        def answered(busy) -> None:
            if busy:
                self.touched()
            elif self.up and not self.windowed:
                self.file_away()
        view.page().runJavaScript(self.BUSY_JS, 0, answered)
