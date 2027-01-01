# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
The on-screen keyboard, for a machine with a touchscreen.

**Borrowed, not built**: wvkbd draws and types, with Talaris's patch
(setup/keyboard: Shift on by itself at the start of a sentence, the keys in
capitals while it is, in any program that says what is before the cursor),
built into ~/.local/bin by setup/keyboard/build.sh. Where it has not been
built, Squeekboard (what a Linux phone uses), as before.

**Only when asked.** Squeekboard would come up by itself whenever a text field
has focus; on a machine that is also a laptop that is a keyboard over half the
screen for every search box. Talaris turns that off and asks for it instead:
a field with focus wears a small keyboard button (surface.js), and a press on
it is `show(True)`; leaving the field puts it away.

**Above everything.** Squeekboard is a layer on the `top` level, under
Talaris's panels (`overlay`), which cover the screen: a tap on the keyboard
landed on the panel — outside its box — and put the panel away. While the
keyboard is up, every panel is placed clear of it (layershell.set_keyboard),
so the keyboard is the panel's neighbor rather than under it.
"""

from __future__ import annotations

import json
import os
import shutil
import signal
import subprocess
import time

from PySide6.QtCore import QObject, QPointF, QTimer

import hypr
import kbstrip
import layershell
from tokens import colors
from views import log

#: The one keyboard, for the bridge's slot every page has (core.Bridge.keyboard).
current: "Keyboard | None" = None

#: Where the bar's keyboard button is on the screen (x, y, w, h, Qt's pixels), as the bar last said; None if hidden.
bar_button: tuple[float, float, float, float] | None = None


def pressed_on_button(widget, x: float, y: float) -> bool:
    """
    A press on `widget` at (x, y), its own pixels, that is really on the bar's keyboard button — under a panel, a
    drawer or the dim, which lie over the bar while they are out and took it as a press off themselves, putting
    themselves away (2026-11-14). Taken here, the keyboard is brought (or put away) and the press goes no further.
    """
    if bar_button is None or current is None:
        return False
    # The surface it is part of (the press may be on the engine's own widget, inside the view), and where that is.
    w, at = widget, None
    while w is not None and at is None:
        at = layershell.origin_of(w)
        if at is None:
            pos = w.mapToParent(QPointF(x, y).toPoint()) if w.parentWidget() is not None else None
            if pos is not None:
                x, y = pos.x(), pos.y()
            w = w.parentWidget()
    if at is None:
        return False
    bx, by, bw, bh = bar_button
    sx, sy = at[0] + x, at[1] + y
    if not (bx <= sx <= bx + bw and by <= sy <= by + bh):
        return False
    current.show(not current.up)
    return True

#: Talaris's grays (ui/tokens.css), and a raised one for the keys that change what the keyboard shows.
_dark = colors("dark")
DARK = {**{k: _dark[k] for k in ("desk", "surface", "line", "text", "muted")}, "raised": _dark["paper"]}
LIGHT = {"desk": "#d9dcdf", "surface": "#eceef0", "raised": "#e1e4e7", "line": "#c3c8cd", "text": "#25292d", "muted": "#6c7277"}
BEGIN = "/* >>> Talaris: the on-screen keyboard's look (keyboard.py) — written from Settings, Look and feel; replaced whole */"
END = "/* <<< Talaris */"

#: Talaris's build of wvkbd (setup/keyboard/build.sh), where it was made; else Squeekboard.
WVKBD = next((p for p in (shutil.which("wvkbd-mobintl"), os.path.expanduser("~/.local/bin/wvkbd-mobintl"))
              if p and os.access(p, os.X_OK)), None)


def _talks() -> bool:
    """Whether the wvkbd there is one that talks (setup/keyboard, `--talk`): one built before that stops at the word."""
    try:
        with open(WVKBD, "rb") as f:
            return b"--talk" in f.read()
    except (OSError, TypeError):
        return False


#: With a strip of suggestions and a writing block on it (kbstrip.py).
TALKS = _talks()
#: Its layer's name in Hyprland, either way.
NAMESPACE = "wvkbd" if WVKBD else "osk"

OSK = ["gdbus", "call", "--session", "--dest", "sm.puri.OSK0", "--object-path", "/sm/puri/OSK0", "--method", "sm.puri.OSK0.SetVisible"]


def _touchscreen() -> bool:
    try:
        return bool(json.loads(hypr.ask("j/devices") or "{}").get("touch"))
    except ValueError:
        return False


def available() -> bool:
    """Whether this machine has what it takes: a keyboard (wvkbd built, or Squeekboard installed), and a touchscreen."""
    return bool(WVKBD or shutil.which("squeekboard")) and _touchscreen()


def _pids(name: str) -> list[int]:
    out = subprocess.run(["pgrep", "-x", name], capture_output=True, text=True).stdout.split()
    return [int(p) for p in out if p.isdigit()]


class Keyboard(QObject):
    def __init__(self, desktop) -> None:
        super().__init__(desktop)
        global current
        current = self
        self.desktop = desktop
        self.up = False
        self._room = QTimer(self)
        self._room.setSingleShot(True)
        self._room.timeout.connect(self._measure)
        # While it is up, measured again now and then: it changes size with the screen turned (283 high in landscape,
        # 466 in portrait), and nothing says so. Kept clear of the landscape height in portrait, the panels lay over
        # its top rows and took their taps as a press off the panel (2026-11-14).
        self._again = QTimer(self)
        self._again.setInterval(1000)
        self._again.timeout.connect(self._measure)
        #: Folded back into a tablet (rotation.py): the keyboard comes up by itself in a field, as there is no other.
        self.auto = False
        #: Its suggestions and its writing block (kbstrip.py), where it can be talked with.
        self.strip = kbstrip.Strip(desktop.profile, desktop, self) if TALKS and available() else None
        # However it came up — asked by a button, or by itself in a tablet — panels keep clear of it.
        desktop.events.layer.connect(self._layer)
        if available():
            self._start()
            self.theme()

    def set_auto(self, on: bool) -> None:
        """
        A tablet (the keyboard up by itself in a field of Talaris's), or a laptop again (only from a button).

        Both ways in a tablet: Squeekboard's own, for other programs' fields (it comes as they say a field has the
        keys), and Talaris's fields asking (`field`) — Talaris's surfaces say nothing of their fields to it
        (surfaces.py, no text-input), since Qt's web views said so for a moment whenever they were given the keys,
        and choosing the canvas brought the keyboard up with nothing to type in (the mini, 2026-11-15).
        """
        if not available() or on == self.auto:
            return
        self.auto = on
        if WVKBD:
            # wvkbd's own coming up (`--auto`), for any program's field — Talaris's too, which say so to it (surfaces.py):
            # after 300 ms with the keys (Talaris's patch), so a page given the keys for an instant does not bring it.
            self._wvkbd(restart=True)
            if not on and self.up:
                self.show(False)
            log(f"keyboard: {'up by itself in a field (a tablet)' if on else 'only from a field’s button'}")
            return
        # Squeekboard's own coming up, for other programs' fields: Talaris's surfaces no longer tell it of theirs
        # (surfaces.py: no text-input), so it comes only where a field really has the keys.
        subprocess.run(["gsettings", "set", "org.gnome.desktop.a11y.applications", "screen-keyboard-enabled", "true" if on else "false"],
                       capture_output=True, timeout=3, check=False)
        if not on and self.up:
            self.show(False)
        log(f"keyboard: {'up by itself in a field (a tablet)' if on else 'only from a field’s button'}")

    def field(self, focused: bool) -> None:
        """A field of Talaris's taken (or left), in a tablet: the keyboard up (or away) by itself."""
        if self.auto and not WVKBD:  # wvkbd hears Talaris's fields itself, as any program's
            self.show(focused)

    def _layer(self, namespace: str, opened: bool) -> None:
        if namespace != NAMESPACE:
            return
        # Up or away however it went — asked here, or by itself in a tablet — as the bar's button shows it.
        if opened != self.up:
            self.up = opened
            self._tell_bar()
        if opened:
            # Measured once it has stayed up a moment: in a tablet it comes and goes by itself as the keys move from
            # field to field, and kept clear of at once, every panel rose and fell with it — the screen's bottom
            # lifting for a keyboard that never came (2026-11-15). Gone again by then, nothing moves (`_measure`).
            self._room.start(450)
        else:
            self._room.stop()
            self._again.stop()
            self._clear(0)

    def theme(self) -> None:
        """
        The keyboard in Talaris's look: its grays, accent and font, dark or light, as Settings, Look and feel has them.
        Squeekboard is a GTK 3 program drawn as `sq_view` and `sq_button`, names no other program uses, so a
        block for them in the user's GTK stylesheet dresses it and nothing else. Talaris owns only its marked
        block; the rest of the file is left as it is. Squeekboard reads it as it starts, so it is started again.
        """
        if not available():
            return
        if WVKBD:
            self._wvkbd()
            return
        t = self.desktop.config.get("theme", {})
        light = t.get("mode") == "light"
        accent = (t.get("accentLight") if light else t.get("accentDark")) or t.get("accent") or "#c98a5b"
        c = LIGHT if light else DARK
        font = t.get("font") or "Barlow Semi Condensed"
        block = f"""{BEGIN}
sq_view {{ background-color: {c['desk']}; box-shadow: inset 0 1px 0 0 {c['line']}; font-family: '{font}', sans-serif; }}
sq_button {{ color: {c['text']}; background: {c['surface']}; border: 1px solid {c['line']}; border-radius: 8px; box-shadow: none; }}
sq_button:active, sq_button.locked, sq_button.latched {{ background: {accent}; color: {c['desk']}; border-color: {accent}; }}
sq_button.subtle-highlight, sq_button.subtle-highlight-2, sq_button.change-view, sq_button.change-view-2,
sq_button.change-view-3, sq_button.emoji-group, sq_button.character-group {{ background: {c['raised']}; color: {c['muted']}; border: 1px solid {c['line']}; }}
{END}
"""
        path = os.path.expanduser("~/.config/gtk-3.0/gtk.css")
        try:
            text = open(path, encoding="utf-8").read()
        except OSError:
            text = ""
        if BEGIN in text and END in text:
            head, _, rest = text.partition(BEGIN)
            _, _, tail = rest.partition(END)
            new = head + block.rstrip("\n") + tail
        else:
            new = (text.rstrip("\n") + "\n\n" if text.strip() else "") + block
        if new == text:
            return
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            f.write(new)
        self._restart()

    def _restart(self) -> None:
        """Squeekboard started again, to read its look: signalled by its pid, then started by Hyprland."""
        out = subprocess.run(["pgrep", "-x", "squeekboard"], capture_output=True, text=True).stdout.split()
        for pid in out:
            try:
                os.kill(int(pid), signal.SIGTERM)
            except (OSError, ValueError):
                pass
        QTimer.singleShot(600, lambda: hypr.launch("squeekboard"))
        self.up = False
        layershell.set_keyboard(0)
        log("keyboard: dressed in Talaris's look")

    def _wvkbd_args(self) -> list[str]:
        """wvkbd as Talaris has it: hidden until asked, capitals by itself, in Talaris's grays, accent and font."""
        t = self.desktop.config.get("theme", {})
        light = t.get("mode") == "light"
        accent = ((t.get("accentLight") if light else t.get("accentDark")) or t.get("accent") or "#c98a5b").lstrip("#")
        c = {k: v.lstrip("#") for k, v in (LIGHT if light else DARK).items()}
        font = t.get("font") or "Barlow Semi Condensed"
        return [WVKBD, "--hidden", "--autocap", *(["--auto"] if self.auto else []),
                *(["--talk", kbstrip.socket_path(), "--room", str(kbstrip.room())] if TALKS else []), "-R", "8", "--fn", f"{font} 17",
                # Squeekboard's heights, which fit a finger (its own 120 in landscape did not): portrait, landscape.
                "-H", "420", "-L", "270",
                "--bg", c["desk"], "--fg", c["surface"], "--fg-sp", c["raised"], "--press", accent, "--press-sp", accent,
                "--swipe", accent, "--swipe-sp", accent, "--text", c["text"], "--text-sp", c["muted"],
                "--text-press", c["desk"], "--text-press-sp", c["desk"]]

    def _wvkbd(self, restart: bool = False) -> None:
        """
        wvkbd running as `_wvkbd_args` says: started by Hyprland (a restart of Talaris leaves it), and started again
        when what it was started with is not that — the look changed, a tablet now, or one left from before.
        """
        want = self._wvkbd_args()
        # Asked again before the one just started has come (`_start`, then `theme`, as Talaris starts): two were run.
        if not restart and getattr(self, "_launched", None) == want and time.monotonic() - self._launched_at < 5:
            return
        running = _pids("wvkbd-mobintl")
        same = False
        for pid in running:
            try:
                with open(f"/proc/{pid}/cmdline", "rb") as f:
                    same = f.read().split(b"\0")[:-1] == [a.encode() for a in want]
            except OSError:
                pass
        if running and same and not restart:
            return
        for pid in running:
            try:
                os.kill(pid, signal.SIGTERM)
            except OSError:
                pass
        if self.up:
            self.up = False
            self._tell_bar()
            self._clear(0)
        self._launched, self._launched_at = want, time.monotonic()
        QTimer.singleShot(400 if running else 0, lambda: hypr.launch(*want))
        log("keyboard: wvkbd started" + (" again" if running else ""))

    def _start(self) -> None:
        if WVKBD:
            # Squeekboard would hold the input method wvkbd needs (one to a seat), and come up beside it.
            for pid in _pids("squeekboard"):
                try:
                    os.kill(pid, signal.SIGTERM)
                except OSError:
                    pass
            self._wvkbd()
            return
        # Never by itself: only when a field's button asks (see above).
        subprocess.run(["gsettings", "set", "org.gnome.desktop.a11y.applications", "screen-keyboard-enabled", "false"],
                       capture_output=True, timeout=3, check=False)
        if subprocess.run(["pgrep", "-x", "squeekboard"], capture_output=True).returncode != 0:
            # Started by Hyprland, not as a child of this process: a restart of Talaris leaves it running.
            hypr.launch("squeekboard")
            log("keyboard: Squeekboard started")

    def show(self, on: bool) -> None:
        """The keyboard up (a field's button) or away (the field left)."""
        log(f"keyboard: asked {'up' if on else 'away'}{'' if available() else ' — none here'}{' (already)' if on == self.up else ''}")
        if not available() or on == self.up:
            return
        self.up = on
        self._tell_bar()
        if WVKBD:
            # Its signals: SIGUSR2 shows it, SIGUSR1 hides it.
            for pid in _pids("wvkbd-mobintl"):
                try:
                    os.kill(pid, signal.SIGUSR2 if on else signal.SIGUSR1)
                except OSError:
                    pass
        else:
            subprocess.Popen([*OSK, "true" if on else "false"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        if on:
            # Its height, once it is on screen: what the panels keep clear of.
            self._room.start(250)
        else:
            self._room.stop()
            self._clear(0)

    def _clear(self, height: int) -> None:
        """Kept clear of: the keyboard this high, and the strip on it; or neither (0)."""
        if self.strip is not None:
            self.strip.show(height)
        layershell.set_keyboard(height + (kbstrip.room() if height and self.strip is not None else 0))

    def _tell_bar(self) -> None:
        bar = getattr(self.desktop, "bar", None)
        if bar is not None:
            bar.changed()

    def _measure(self) -> None:
        try:
            layers = json.loads(hypr.ask("j/layers") or "{}")
        except ValueError:
            return
        for monitor in layers.values():
            for level in monitor.get("levels", {}).values():
                for layer in level:
                    if layer.get("namespace") == NAMESPACE:
                        self._clear(int(layer.get("h", 0)))
                        self._again.start()
                        return
        if self.up:
            self._room.start(250)
        else:
            # Gone without a word (its layer's closing missed): nothing kept clear of it any more.
            self._again.stop()
            self._clear(0)
