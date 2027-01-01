# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
The on-screen keyboard's strip, and its writing block (DESIGN, *Predictive text*).

**The strip** stands on the keyboard, as wide as it is, while it is up: what is being typed, in any program, finished
from the library and from words (core, predict.ts), each to be tapped. What is being typed is the keyboard's to say
(setup/keyboard, talk.h): the program's own text before the cursor where it gives it, else what the keyboard typed. Of
a password's field nothing is said, and nothing is shown.

**The writing block** is the same surface grown down over the letters: written in with a pen or a finger, read as it is
written (core, handwriting.ts), and typed where the cursor is once you have paused. Long strokes stand for the space,
the backspace and the new line, and buttons do too.

Everything it types goes through the keyboard, which can type into any program; but for a mention, which only a field
of Talaris's that takes them is given, by its page (predict.js).
"""

from __future__ import annotations

import json
import os
import threading

from PySide6.QtCore import QObject, QTimer, Signal, Slot
from PySide6.QtNetwork import QLocalSocket
from PySide6.QtWebEngineCore import QWebEngineProfile

import layershell
from core import Bridge, call
from layershell import ANCHOR_BOTTOM, ANCHOR_LEFT, ANCHOR_RIGHT, KEYBOARD_NONE, OVERLAY, LayerSurface, Placement
from views import log, make_view, zoom

#: The strip's height, Qt's pixels at the ordinary text size.
STRIP = 46
#: How long what is being typed rests before it is asked about.
REST_MS = 40
#: The one key besides the new line the block presses (linux/input-event-codes.h).
BACKSPACE = 14

#: Talaris's page whose field with the keys takes mentions, if any does.
_field: Bridge | None = None


def field_is(bridge: Bridge, on: bool) -> None:
    """A field of `bridge`'s page that takes mentions has the keys now, or has them no longer."""
    global _field
    if on:
        _field = bridge
    elif _field is bridge:
        _field = None


def strip_height() -> int:
    return zoom(STRIP)


def room() -> int:
    """What the strip stands in, in the compositor's pixels: kept free above the keyboard (wvkbd, `--room`)."""
    return layershell.to_compositor(strip_height())


def socket_path() -> str:
    return os.path.join(os.environ.get("XDG_RUNTIME_DIR") or f"/run/user/{os.getuid()}", "talaris-keyboard.sock")


def line_of(back: int, text: str) -> bytes:
    """`back` characters taken away and `text` typed, as the keyboard hears it (talk.h)."""
    said = text.replace("\\", "\\\\").replace("\r", "").replace("\n", "\\n")
    return f"C {max(0, min(200, back))} {said}\n".encode()


def unsaid(text: str) -> str:
    """Text as the keyboard says it, as it is."""
    out, at = [], 0
    while at < len(text):
        if text[at] == "\\" and at + 1 < len(text):
            out.append("\n" if text[at + 1] == "n" else text[at + 1])
            at += 2
        else:
            out.append(text[at])
            at += 1
    return "".join(out)


def joined(before: str, text: str) -> str:
    """
    Written words, as they go after `before`: with a space between, where two words meet. What a page draws in place
    of its text (a time list's time) is said as U+FFFC, and has its own gap.
    """
    if not before or not text or before[-1].isspace() or before[-1] in "([{“‘/@#-\ufffc" or text[0] in ".,;:!?)]}”’'%":
        return text
    return f" {text}"


def chosen(before: str, pending: str, typed: int, text: str) -> tuple[int, str]:
    """
    A suggestion tapped, as (characters back, text): `typed` of what comes before it is what it stands in place of —
    first of what is written in the block and not typed yet (`pending`), then of the program's own.
    """
    left = pending[:len(pending) - typed] if typed <= len(pending) else ""
    return max(0, typed - len(pending)), (joined(before, left) + text if left else joined(before, text) if pending and typed <= len(pending) else text)


class StripBridge(Bridge):
    #: Writing read: the ask's number, and the words.
    read = Signal(int, str)

    @Slot(str, str)
    def take(self, what: str, pending: str) -> None:
        """A suggestion tapped; `pending`, what is written and not typed yet."""
        self.owner.take(json.loads(what), pending)

    @Slot(str)
    def wrote(self, text: str) -> None:
        """Words written and read, to be typed."""
        self.owner.wrote(text)

    @Slot(str)
    def mark(self, text: str) -> None:
        """A mark or a space by its button or stroke: typed as it is."""
        self.owner.mark(text)

    @Slot(int)
    def key(self, code: int) -> None:
        self.owner.key(code)

    @Slot(bool)
    def writing(self, on: bool) -> None:
        self.owner.write(on)

    @Slot(str)
    def pending(self, text: str) -> None:
        """What is in the writing block, as read so far: suggested on, before it is typed."""
        self.owner.look(text)

    @Slot(int, int, str)
    def readThis(self, n: int, of: int, image: str) -> None:  # noqa: N802 — called from the page by this name
        """A picture of writing, read (core, handwriting.ts); `of` says which writing, as it grows."""
        def ask() -> None:
            status, text = call("POST", "/handwriting", json.dumps({"image": image, "of": of}), timeout=15)
            try:
                words = str(json.loads(text).get("text") or "") if status == 200 else ""
            except ValueError:
                words = ""
            self.read.emit(n, words)
        threading.Thread(target=ask, daemon=True).start()


class Strip(QObject):
    """Over the on-screen keyboard while it is up (keyboard.py makes it, where the keyboard can be talked with)."""

    _found = Signal(int, str)

    def __init__(self, profile: QWebEngineProfile, desktop, keyboard) -> None:
        super().__init__(desktop)
        self.desktop, self.keyboard = desktop, keyboard
        self.up = False
        self.block = False
        #: Before the cursor, as the keyboard says it; None in a field that is nobody's business.
        self.before: str | None = ""
        self._pending = ""
        self._words: list = []
        self._asked = 0
        self._height = 0
        self.bridge = StripBridge(self, self)
        self.view = make_view(profile, "kbstrip", "talaris-ui://ui/kbstrip.html", self.bridge, self)
        self.surface = LayerSurface(self.view, "talaris-kbstrip", nudge=False)
        self._found.connect(self._answer)
        self._rest = QTimer(self)
        self._rest.setSingleShot(True)
        self._rest.setInterval(REST_MS)
        self._rest.timeout.connect(self._ask)
        self._buffer = b""
        self.socket = QLocalSocket(self)
        self.socket.readyRead.connect(self._heard)
        self.socket.disconnected.connect(self._parted)
        # The keyboard starts after this does, and is started again with each change of look.
        self._join = QTimer(self)
        self._join.setInterval(1500)
        self._join.timeout.connect(self._connect)
        self._join.start()

    # ------------------------------------------------------------ the keyboard

    def _connect(self) -> None:
        if self.socket.state() == QLocalSocket.LocalSocketState.UnconnectedState:
            self.socket.connectToServer(socket_path())

    def _parted(self) -> None:
        self._buffer = b""
        self.show(0)

    def say(self, line: bytes) -> None:
        if self.socket.state() == QLocalSocket.LocalSocketState.ConnectedState:
            self.socket.write(line)
            self.socket.flush()

    def _heard(self) -> None:
        self._buffer += bytes(self.socket.readAll())
        *lines, self._buffer = self._buffer.split(b"\n")
        for raw in lines:
            line = raw.decode("utf-8", "replace")
            if line.startswith("T "):
                before = unsaid(line[2:])
            elif line == "X":
                before = None
            else:
                continue
            if before is None and self.block:
                # A password is not for writing, nor for being read: the letters back.
                self.write(False)
            if before != self.before:
                self.before = before
                self._rest.start()
                self._tell()

    # ------------------------------------------------------------ on the screen

    def show(self, keyboard_height: int) -> None:
        """Stood on a keyboard this high (the compositor's pixels), or put away with it (0)."""
        if keyboard_height <= 0:
            if not self.up:
                return
            self.up = self.block = False
            self._height, self._pending, self._words = 0, "", []
            self.view.hide()
            self.surface.placement = None
            self._tell()
            return
        if self.up and keyboard_height == self._height:
            return
        self._height = keyboard_height
        was, self.up = self.up, True
        self._place()
        self._tell()
        if not was:
            self._rest.start()

    def _place(self) -> None:
        """Over the keyboard's top edge; writing, down over its letters too. Made anew each time, so it is over it."""
        from PySide6.QtWidgets import QApplication  # noqa: PLC0415
        screen = QApplication.primaryScreen()
        if screen is None:
            return
        keys = self._height / layershell.QT_SCALE
        height = strip_height() + (round(keys) if self.block else 0)
        self.surface.placement = None
        self.surface.apply(Placement(OVERLAY, ANCHOR_BOTTOM | ANCHOR_LEFT | ANCHOR_RIGHT, screen.geometry().width(), height, KEYBOARD_NONE,
                                     exclusive=-1, margins=(0, 0, 0, 0 if self.block else int(keys))))

    def write(self, on: bool) -> None:
        if not self.up or on == self.block or (on and self.before is None):
            return
        self.block = on
        self._pending = ""
        if on:
            # Its model takes some seconds to load: begun now, not at the first word.
            threading.Thread(target=lambda: call("POST", "/handwriting/warm", "{}", timeout=60), daemon=True).start()
        self._place()
        self._tell()
        self._rest.start()

    def describe(self) -> dict:
        return {"up": self.up, "writing": self.block, "private": self.before is None, "words": self._words, "theme": self.desktop.config["theme"]}

    def _tell(self) -> None:
        self.bridge.state.emit(json.dumps(self.describe()))

    # ------------------------------------------------------------ suggestions

    def look(self, pending: str) -> None:
        self._pending = pending
        self._rest.start()

    def _ask(self) -> None:
        self._asked += 1
        mine = self._asked
        if not self.up or self.before is None:
            self._answer(mine, "[]")
            return
        said = self.before + joined(self.before, self._pending)

        def ask() -> None:
            status, text = call("POST", "/predict", json.dumps({"before": said[-200:], "strip": True, "limit": 8}), timeout=3)
            self._found.emit(mine, text if status == 200 else "[]")
        threading.Thread(target=ask, daemon=True).start()

    def _answer(self, n: int, text: str) -> None:
        if n != self._asked:
            return  # typed on since
        try:
            words = json.loads(text)
        except ValueError:
            words = []
        self._words = words if isinstance(words, list) else []
        self._tell()

    def take(self, p: dict, pending: str) -> None:
        """One tapped: counted, and put in — as a mention, in a field of Talaris's that takes them."""
        text, typed = str(p.get("text") or ""), int(p.get("typed") or 0)
        if not text or self.before is None:
            return
        self._pending = ""
        bridge, thing = _field, bool(p.get("id") or p.get("place"))
        back, whole = chosen(self.before, pending, typed, text)

        def told() -> None:
            status, answer = call("POST", "/predict/accepted", json.dumps({k: p[k] for k in ("text", "id", "place") if p.get(k)}), timeout=5)
            if bridge is None or not thing:
                return
            try:
                ident = json.loads(answer).get("id") if status == 200 else ""
            except ValueError:
                ident = ""
            lead = whole[:len(whole) - len(text)]
            # Without an entity to name, its words.
            bridge.putIn.emit(back, f"{lead}[@{text}](talaris:{ident}) " if ident else f"{whole} ")
        if bridge is None or not thing:
            self.say(line_of(back, f"{whole} "))
        threading.Thread(target=told, daemon=True).start()

    def wrote(self, text: str) -> None:
        self._pending = ""
        if text and self.before is not None:
            self.say(line_of(0, joined(self.before, text)))
            # Until the program says what it has now: the next word may come first.
            self.before += joined(self.before, text)
            self._rest.start()

    # What is before the cursor is kept as it will be, until the keyboard says: the next word may come sooner.
    def mark(self, text: str) -> None:
        self.say(line_of(0, text))
        if self.before is not None:
            self.before += text
            self._rest.start()

    def key(self, code: int) -> None:
        self.say(f"K {code}\n".encode())
        if self.before is not None:
            self.before = self.before[:-1] if code == BACKSPACE else self.before + "\n"
            self._rest.start()

    def toggle(self) -> None:
        pass

    def left(self) -> None:
        pass

    def touched(self) -> None:
        pass
