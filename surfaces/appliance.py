# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
Morgan Appliance Mode: the whole screen as Morgan's, as a small speaker with a screen is — her face in blocks of
phosphor (heymorgan's pi/screen.py, made for a 320×240 panel, drawn here for a wide one), what the two of you are
saying beside it, and pages to slide between with a finger: the weather, timers, the news, and how she is. Left
alone, a clock.

**How it comes and goes.** From Settings, Modes (beside demo mode), or `talaris-surfaces --appliance`; as Talaris
starts, if Settings says so. It stays until its Exit button (the status page), a long press anywhere, or Escape.

**Over everything**, on the `overlay` layer. While it is up the screen counts as in use (power.py): no dimming, lock,
screen off or sleep. Morgan's popup and passing notifications stay off it, and a finger from an edge or three across
do nothing (surfaces.py): every touch is the page's.

**What it shows is here already**: Morgan's own events (morgan.py), her timers as the bar reads them, the forecast
(location.py) and the stories (news_panel.py). No events, no tasks: it is for a room, not for one person's day.

Its page is made as it opens and let go of as it closes: a machine that never uses it carries nothing for it.
"""

from __future__ import annotations

import json
import socket
import subprocess
import threading

from PySide6.QtCore import QTimer, QObject, Signal, Slot
from PySide6.QtWebEngineCore import QWebEngineProfile

from core import Bridge
from darkness import Darkness
from barred import Barred
from layershell import KEYBOARD_EXCLUSIVE, KEYBOARD_ON_DEMAND, OVERLAY, LayerSurface, full_screen
from morgan import command
from power import on_mains, times
from resting import Resting
from views import forget_view, log, make_view

#: What she is drawn in, chosen on the status page (ui/appliance-pen.js draws them): the phosphors a terminal came in,
#: some it did not, and ink on paper.
COLORS = ("green", "amber", "orange", "red", "pink", "purple", "blue", "cyan", "white", "paper")
#: And how: blocks, as on the small screen; round lamps; a CRT, its scanlines dark; glowing wire, as a Nixie
#: tube's; or drawn smoothly, with real type.
STYLES = ("pixels", "dots", "crt", "nixie", "smooth")
#: The forecast asked for this often while it is up (location.py keeps it a quarter of an hour), and the news while on show.
WEATHER_MS = 15 * 60 * 1000
NEWS_MS = 10 * 60 * 1000
BRAIN_MS = 60 * 1000
#: How many stories its page is given: a room's worth, the most pressing first.
STORIES = 30


def story(s: dict) -> dict:
    """What its page shows of a story (news.py, `told`)."""
    place = s.get("place") or {}
    return {"id": s["id"], "title": s["title"], "summary": s.get("summary", ""), "at": s["at"], "urgency": s.get("urgency", ""),
            "major": bool(s.get("major")), "outlets": [t["outlet"] for t in s.get("told", [])][:4],
            "place": {"name": place["name"], "lat": place["lat"], "lon": place["lon"]} if place else None}


def machine() -> list[list[str]]:
    """This machine, for the status page: its name and address, how hot, and how long it has been up."""
    out = [["Machine", socket.gethostname()]]
    try:
        said = subprocess.run(["hostname", "-I"], capture_output=True, text=True, timeout=3).stdout.split()
        out.append(["Address", said[0] if said else "no network"])
    except (OSError, subprocess.SubprocessError):
        pass
    try:
        with open("/sys/class/thermal/thermal_zone0/temp", encoding="utf-8") as f:
            out.append(["Heat", f"{int(f.read()) / 1000:.0f} °C"])
    except (OSError, ValueError):
        pass
    try:
        with open("/proc/uptime", encoding="utf-8") as f:
            up = int(float(f.read().split()[0]))
        out.append(["Up", f"{up // 86400} d {up % 86400 // 3600} h" if up >= 86400 else f"{up // 3600} h {up % 3600 // 60} min"])
    except (OSError, ValueError):
        pass
    return out


def asked(op: str, args: dict | None = None, timeout: float = 20) -> dict:
    """One of Morgan's `admin` ops, and what she answered."""
    try:
        said = json.loads(command("admin " + json.dumps({"op": op, "args": args or {}}), timeout=timeout))
    except ValueError:
        return {"ok": False, "error": "not an answer"}
    return said if isinstance(said, dict) else {"ok": False}


def timer_buttons() -> bool:
    """Whether her brain sets and moves timers by a button (protocol 1.31): one from before it does not know the word."""
    said = asked("reminders.move", {"id": "", "seconds": 0})
    return "no longer set" in str(said.get("error", ""))


def wakes(text: str) -> bool:
    """Whether one of Morgan's events turns the screen back on: her wake word, or a timer or reminder come due."""
    try:
        e = json.loads(text)
    except ValueError:
        return False
    return e.get("type") == "wake" or (e.get("type") == "reminder" and not e.get("set") and not e.get("cancelled"))


class ApplianceBridge(Bridge):
    #: Morgan's events as they come, each a line of JSON, and her timers as the bar has them (bar.py, `_got_reminders`).
    event = Signal(str)
    reminders = Signal(str)
    weather = Signal(str)
    news = Signal(str)
    status = Signal(str)

    @Slot(result=str)
    def describe(self) -> str:
        return json.dumps(self.owner.describe())

    @Slot()
    def ready(self) -> None:
        """The page is listening: everything it shows, said to it."""
        self.owner.fill()

    @Slot()
    def press(self) -> None:
        """Her face, or the clock, touched: she listens; or, listening, thinking or speaking, stops."""
        self.owner.press()

    @Slot(bool)
    def sleep(self, on: bool) -> None:
        """Asleep, she answers only "wake up" (Morgan's protocol 1.22)."""
        self.owner.tell(f"sleep {'on' if on else 'off'}")

    @Slot(str)
    def showing(self, page: str) -> None:
        """The page now in front: what it needs is read for it."""
        self.owner.showing(page)

    @Slot(int)
    def addTimer(self, seconds: int) -> None:  # noqa: N802 — called from the page by this name
        self.owner.timers("reminders.add", {"seconds": seconds})

    @Slot(str, int)
    def moveTimer(self, ident: str, seconds: int) -> None:  # noqa: N802 — called from the page by this name
        self.owner.timers("reminders.move", {"id": ident, "seconds": seconds})

    @Slot(str)
    def cancelTimer(self, ident: str) -> None:  # noqa: N802 — called from the page by this name
        self.owner.timers("reminders.cancel", {"id": ident})

    @Slot(str, str)
    def look(self, style: str, color: str) -> None:
        """A style or a color chosen on the status page: kept."""
        if style in STYLES and color in COLORS:
            self.owner.desktop.change_config({"appliance": {"style": style, "color": color}}, remembered=True)

    @Slot(bool)
    def resting(self, on: bool) -> None:
        """Its clock up, left alone; or gone again."""
        self.owner.clock(on)

    @Slot()
    def wake(self) -> None:
        """Something done there, by hand or by her: the wait for it to dim begun again."""
        self.owner.darkness.wake()

    @Slot()
    def exit(self) -> None:
        self.owner.leave()

    @Slot(str, result=str)
    def tryPin(self, pin: str) -> str:  # noqa: N802 — called from the page by this name
        """The PIN put in to leave (barred.py): right, it leaves."""
        said = self.owner.barred.tried(pin)
        if said["ok"]:
            QTimer.singleShot(0, self.owner.close)
        return json.dumps(said)


class Appliance(QObject):
    #: Morgan's status read, off Qt's thread.
    _status = Signal(str)
    #: A timer set, moved or cancelled: her list read again, on Qt's thread.
    _timed = Signal()
    #: Her brain reached, or not.
    _reached = Signal(bool)
    #: Up, or put away: Settings draws its button by it.
    changed = Signal()

    def __init__(self, profile: QWebEngineProfile, desktop) -> None:
        super().__init__(desktop)
        self.desktop = desktop
        self.profile = profile
        self.up = False
        self.page = "morgan"
        self.view = self.surface = None
        self.at_rest = False  # its clock up
        self._last_news = ""
        #: Whether the Morgan here reaches her brain: looked at every minute while this is up (`look_for_brain`).
        self.linked = True
        self.bridge = ApplianceBridge(self, self)
        #: What is under it at rest (resting.py), and it dimmed while it is left alone (darkness.py).
        self.rest = Resting(desktop)
        self.darkness = Darkness(desktop, lambda: self.times().get("screenOff", 0))
        self.darkness.changed.connect(self._tell)
        #: Kept to her: the way out behind a PIN, if one is set.
        self.barred = Barred()
        desktop.morgan_link.event.connect(self._heard)
        desktop.morgan_link.state.connect(self._state)
        desktop.morgan_link.mute.connect(lambda _on: self._tell())
        desktop.morgan_link.camera.connect(lambda _on: self._tell())
        desktop.morgan_link.sight.connect(self._tell)
        desktop.bar.popup.bridge.reminders.connect(lambda text: self.up and self.bridge.reminders.emit(text))
        desktop.news.bridge.stories.connect(self._stories)
        desktop.location.appliance_weather.connect(lambda text: self.up and self.bridge.weather.emit(text))
        self._status.connect(self.bridge.status.emit)
        self._timed.connect(desktop.bar.read_reminders)
        self._sky = QTimer(self)
        self._sky.timeout.connect(lambda: desktop.location.forecast("appliance"))
        self._reached.connect(self._reach)
        self._brain = QTimer(self)
        self._brain.timeout.connect(self.look_for_brain)
        self._feeds = QTimer(self)
        self._feeds.timeout.connect(lambda: desktop.news.read(False))

    def settings(self) -> dict:
        return self.desktop.config.get("appliance", {})

    def times(self) -> dict:
        """Talaris's own times, as they are now (power.py): its clock comes where the idle screen would."""
        p = self.desktop.config["power"]
        return {k: int(v) for k, v in times(p, on_mains()).items()} if p.get("managed", True) else {}

    def describe(self) -> dict:
        link = self.desktop.morgan_link
        color, style = self.settings().get("color"), self.settings().get("style")
        return {"up": self.up, "state": link.now, "typed": link.typed, "muted": bool(link.muted), "linked": self.linked, "pin": self.barred.held, "sees": link.sees(),
                "clockAfter": self.times().get("display", 0), "dark": self.darkness.dark,
                "color": color if color in COLORS else "green", "style": style if style in STYLES else "pixels", "clock": self.desktop.config["clock"]}

    def _tell(self) -> None:
        if self.up:
            self.bridge.state.emit(json.dumps(self.describe()))

    def _state(self, now: str) -> None:
        if self.up and now not in ("idle", "absent"):
            self.darkness.wake()
        self._tell()

    def _heard(self, text: str) -> None:
        if self.up:
            # Her wake word, or a timer come due: lit for it.
            if self.darkness.dark and wakes(text):
                self.darkness.wake()
            self.bridge.event.emit(text)

    # ------------------------------------------------------------ what its pages show

    def fill(self) -> None:
        if not self.up:
            return
        self._tell()
        self.desktop.bar.read_reminders()
        self.desktop.location.forecast("appliance")
        self.ask_status()
        self.look_for_brain()

    def showing(self, page: str) -> None:
        self.page = page
        if page == "news":
            self._last_news = ""
        self._follow_news()
        if page == "status":
            self.ask_status()

    def clock(self, on: bool) -> None:
        self.at_rest = on
        self._follow_news()

    def _follow_news(self) -> None:
        """The feeds read while something shows them: the news page, or the clock's headlines going by."""
        if self.page == "news" or self.at_rest:
            self.desktop.news.read(False)
            self._feeds.start(NEWS_MS)
        else:
            self._feeds.stop()

    def _stories(self, text: str) -> None:
        if not self.up or not (self.page == "news" or self.at_rest):
            return
        got = json.loads(text)
        here = self.desktop.location.last() if self.desktop.location.on() else None
        out = json.dumps({"stories": [story(s) for s in got.get("stories", [])[:STORIES]], "error": got.get("error", ""),
                          "here": [here["lat"], here["lon"]] if here else None})
        # Said again with every mark and sorting of the news panel's: only what is new here is drawn.
        if out != self._last_news:
            self._last_news = out
            self.bridge.news.emit(out)

    def look_for_brain(self) -> None:
        def ask() -> None:
            said = asked("client.get", timeout=8)
            self._reached.emit(bool(said.get("ok")) and (said.get("role") != "client" or bool(said.get("connected"))))
        threading.Thread(target=ask, daemon=True).start()

    def _reach(self, now: bool) -> None:
        if now != self.linked:
            self.linked = now
            self._tell()

    def ask_status(self) -> None:
        def ask() -> None:
            try:
                now = json.loads(command("status"))
            except ValueError:
                now = {}
            if not isinstance(now, dict) or not now.get("ok"):
                self._status.emit(json.dumps({"ok": False, "machine": machine()}))
                return
            self._status.emit(json.dumps({"ok": True, "status": now, "machine": machine(), "timers": timer_buttons(), "asleep": bool(now.get("asleep"))}))
            who = asked("oracle.account", timeout=60)
            said = who.get("email") or ("signed in" if who.get("loggedIn") else "not signed in")
            self._status.emit(json.dumps({"account": said}))
        threading.Thread(target=ask, daemon=True).start()

    # ------------------------------------------------------------ what its page asks of Morgan

    def tell(self, line: str) -> None:
        threading.Thread(target=lambda: command(line, timeout=10), daemon=True).start()

    def press(self) -> None:
        link = self.desktop.morgan_link
        if link.now in ("idle", "absent"):
            # Not listening at all (muted): she starts again, as a speaker's own button has it.
            if link.muted:
                link.set_muted(False)
            self.tell("toggle")
        else:
            self.tell("stop")

    def timers(self, op: str, args: dict) -> None:
        def ask() -> None:
            said = asked(op, args)
            if not said.get("ok"):
                log(f"appliance: {op}: {str(said.get('error'))[:150]}")
            self._timed.emit()
        threading.Thread(target=ask, daemon=True).start()

    # ------------------------------------------------------------ coming and going

    def open(self) -> None:
        if self.up:
            return
        self.desktop.file_all()
        self.up = True
        self.page, self.at_rest = "morgan", False
        self.view = make_view(self.profile, "appliance", "talaris-ui://ui/appliance.html", self.bridge, self)
        self.surface = LayerSurface(self.view, "talaris-appliance", nudge=False)
        if self.barred.on():
            self.barred.hold()
        self._place()
        self.desktop.power.keep_awake("Morgan Appliance Mode", key="appliance")
        self.rest.start()
        self.darkness.start()
        self._sky.start(WEATHER_MS)
        self._brain.start(BRAIN_MS)
        log("appliance: up")
        self.changed.emit()

    def close(self) -> None:
        if not self.up:
            return
        self.up = False
        if self.barred.held:
            self.barred.free()
        self.darkness.stop()
        self.rest.stop()
        self._sky.stop()
        self._brain.stop()
        self._feeds.stop()
        self.desktop.power.let_sleep("appliance")
        view, surface = self.view, self.surface
        self.view = self.surface = None
        surface.forget()
        forget_view(view)
        channel = view.page().webChannel() if view.page() is not None else None
        view.close()
        view.deleteLater()
        if channel is not None:
            channel.deleteLater()
        # Put to sleep on its page, she is not left so with nothing on the screen to say it.
        if self.page == "asleep":
            self.tell("sleep off")
        log("appliance: away")
        self.changed.emit()

    def toggle(self) -> None:
        self.leave() if self.up else self.open()

    def leave(self) -> None:
        """By hand. Behind a PIN, its page asks for that (`tryPin`)."""
        if not self.barred.held:
            self.close()

    def placed(self) -> None:
        """The screen is another shape: placed across it again."""
        if self.up:
            self._place()

    def _place(self) -> None:
        # Kept to her, the keyboard is its own: on a window underneath, what was typed went to that, unseen.
        self.surface.apply(full_screen(KEYBOARD_EXCLUSIVE if self.barred.held else KEYBOARD_ON_DEMAND, OVERLAY))

    def rebind(self) -> None:
        """A config reload dropped every key of Talaris's: those put aside, put aside again."""
        if self.barred.held:
            self.barred.hold()

    def resume(self) -> None:
        """At start: up again if it was up and kept as Talaris ended, or if it is to be at every start."""
        if self.barred.left_up() and not self.barred.on():
            self.barred.free()
        if self.barred.left_up() or self.settings().get("start"):
            self.open()

    def choose_pin(self, pin: str) -> str:
        return self.barred.choose(pin)

    # What a page's bridge may call on its owner.
    def file_away(self) -> None:
        self.leave()

    def left(self) -> None:
        pass

    def touched(self) -> None:
        pass
