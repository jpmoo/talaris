# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
Hyprland, as the first compositor backend.

DESIGN.md: nothing outside a backend talks to the compositor. This is the
Hyprland one, and so far it answers four questions — is the current workspace
empty, what windows are open and where, tell me when either might have
changed, and bind these keys. And it does one thing: focus a window.

**Pulled, not pushed.** The event socket says *that* something happened;
what is true now is asked for. Anything that arrives only by event also has to
be established at startup, or after a restart the state is simply missing until
the next event happens to come — Talaria learned that from Rift.
"""

from __future__ import annotations

import json
import os
import shlex
import socket
import time

from PySide6.QtCore import QObject, QTimer, Signal
from PySide6.QtNetwork import QLocalSocket


def _socket_dir() -> str:
    runtime = os.environ.get("XDG_RUNTIME_DIR", f"/run/user/{os.getuid()}")
    sig = os.environ.get("HYPRLAND_INSTANCE_SIGNATURE", "")
    if not sig:
        # A user service may start without the variable; the newest instance
        # directory is the session we are in.
        base = os.path.join(runtime, "hypr")
        found = sorted(
            (d for d in os.listdir(base) if os.path.exists(os.path.join(base, d, ".socket.sock"))),
            key=lambda d: os.path.getmtime(os.path.join(base, d)),
        ) if os.path.isdir(base) else []
        sig = found[-1] if found else ""
    return os.path.join(runtime, "hypr", sig)


def ask(command: str) -> str:
    """One request on the command socket — what `hyprctl` does, without a process."""
    s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    s.settimeout(2)
    try:
        s.connect(os.path.join(_socket_dir(), ".socket.sock"))
        s.sendall(command.encode())
        chunks = []
        while True:
            data = s.recv(65536)
            if not data:
                break
            chunks.append(data)
        return b"".join(chunks).decode("utf-8", "replace")
    finally:
        s.close()


def launch(*cmd: str) -> None:
    """
    A program started by the compositor, not by Talaris (spawn.py's other way): it starts with the session's
    environment, on the workspace in front of you as it was asked, and is no child of Talaris's to end with it.
    Each word quoted, since Hyprland hands the line to a shell.
    """
    ask("/dispatch exec " + " ".join(shlex.quote(c) for c in cmd))


def clients() -> list[dict]:
    """Every window Hyprland has, as it says them; none when it cannot be asked (a reload, the socket gone)."""
    try:
        return json.loads(ask("j/clients") or "[]")
    except (OSError, ValueError):
        return []


def client(address: str) -> dict | None:
    """One window by its address, or None."""
    return next((c for c in clients() if c.get("address") == address), None)


def windows() -> dict:
    """Every window on a regular workspace, with the workspaces and what has focus."""
    try:
        clients = json.loads(ask("j/clients"))
        spaces = json.loads(ask("j/workspaces"))
        active = json.loads(ask("j/activeworkspace"))
        focused = json.loads(ask("j/activewindow") or "{}")
    except (OSError, ValueError):
        return {"windows": [], "workspaces": [], "active": None, "focused": None}
    # Special workspaces are scratchpads summoned by a key, not places you go —
    # except Talaris's own, where the dock puts a window it hides.
    # A project's desktop is a named workspace, and Hyprland gives those negative
    # ids as it does special ones: told apart by name, not by the sign.
    ordinary = lambda w: not is_special(w.get("name", "")) and w.get("id", 0) != 0
    regular = [c for c in clients if c.get("mapped", True) and (ordinary(c.get("workspace", {}))
                                                                 or c.get("workspace", {}).get("name") == HIDDEN)]
    return {
        "windows": [
            {"address": c["address"], "class": c.get("class") or c.get("initialClass") or "",
             "title": c.get("title", ""), "workspace": c["workspace"]["id"],
             "hidden": c["workspace"].get("name") == HIDDEN,
             "recent": c.get("focusHistoryID", 999), "pid": c.get("pid", 0)}
            for c in regular
        ],
        "workspaces": [{"id": w["id"], "name": w.get("name", str(w["id"]))} for w in spaces if ordinary(w)],
        "active": active.get("id"),
        # The active workspace as a dispatcher names it (`target`).
        "activeTarget": target(active) if active else "1",
        "activeName": active.get("name", ""),
        "focused": (focused or {}).get("address"),
    }


#: Where the dock puts a window it hides: a special workspace nobody summons.
HIDDEN = "special:talaris-hidden"
#: How a project's desktop is named: by its project's id, which starts so.
PROJECT = "prj_"


def is_special(name) -> bool:
    """A special workspace — a scratchpad summoned by a key, or where the dock hides a window: no place you go."""
    name = str(name or "")
    return name == "special" or name.startswith("special:")


def is_ordinary(name) -> bool:
    """One of Home's desktops: a numbered workspace, or one you named — not a project's, not a special one."""
    name = str(name or "")
    return bool(name) and not is_special(name) and not name.startswith(PROJECT)


def project_of(name, home: str) -> str:
    """
    The project a workspace is the desktop of, by its name: a project's
    desktop is named by its id; the ordinary ones are Home's (`home`, its id);
    a special one is nobody's (""). The one rule, wherever it is asked.
    """
    name = str(name or "")
    if name.startswith(PROJECT):
        return name
    return home if is_ordinary(name) else ""


def any_window_on(projects: tuple, home: str) -> bool:
    """Whether a window is to be seen on the desktop of any of these projects (`home`, Home's id)."""
    return any(project_of(c.get("workspace", {}).get("name", ""), home) in projects
               for c in clients() if c.get("mapped", True))


def _address(address: str) -> bool:
    return address.startswith("0x") and all(c in "0123456789abcdefx" for c in address.lower())


#: How long a window takes to fade as it is hidden or shown; 0, not at all (Desktop.window_motion: Settings, Windows).
fade_ms = 0
#: How long the windows round one coming back take to make room, before it fades in (Desktop.window_motion).
settle_ms = 0


def fades(fade: int, settle: int) -> None:
    """How long hiding and showing a window take (`fade_ms`, `settle_ms`), as Settings, Windows has it."""
    global fade_ms, settle_ms
    fade_ms, settle_ms = fade, settle


#: How many steps a fade goes in. Hyprland animates a window's opening and closing, not this, so Talaris steps it.
FADE_STEPS = 12
#: A window's three opacities, which Hyprland has no way to unset: what a hidden one had, to have again.
_OPACITIES = ("opacity", "opacity_inactive", "opacity_fullscreen")
_opaque_as: dict[str, list[float]] = {}
_fading: set[str] = set()


def _opacities(address: str) -> list[float]:
    out = []
    for prop in _OPACITIES:
        try:
            out.append(float(ask(f"/getprop address:{address} {prop}").split()[0]))
        except (OSError, ValueError, IndexError):
            out.append(1.0)
    return out


def _set_opacities(address: str, values: list[float]) -> None:
    for prop, value in zip(_OPACITIES, values):
        ask(f"/dispatch setprop address:{address} {prop} {value:.3f}")


def _fade(address: str, start: list[float], end: list[float], then=None) -> None:
    """From one set of opacities to another, a step at a time; then `then`."""
    def step(n: int) -> None:
        share = n / FADE_STEPS
        _set_opacities(address, [a + (b - a) * share for a, b in zip(start, end)])
        if n < FADE_STEPS:
            QTimer.singleShot(fade_ms // FADE_STEPS, lambda: step(n + 1))
        elif then:
            then()
    step(1)


def hide(address: str) -> None:
    """
    To the hidden workspace, faded out first. To Hyprland that is a move, not a
    close, so its own closing never plays; the fade is the real window's, and
    it stays faded while hidden, so that `show` fades it back in.
    """
    if not _address(address) or address in _fading:
        return

    def gone() -> None:
        _fading.discard(address)
        ask(f"/dispatch movetoworkspacesilent {HIDDEN},address:{address}")

    if not fade_ms:
        gone()
        return
    # Faded already (hidden, and brought back by other means, say): none of that is what it should go back to.
    was = [v or 1.0 for v in _opacities(address)]
    _opaque_as[address] = was
    _fading.add(address)
    _fade(address, was, [0.0, 0.0, 0.0], gone)


def fade_hidden() -> None:
    """At the start: hidden windows faded as `hide` leaves them, however they got there, so that each fades in when shown."""
    try:
        clients = json.loads(ask("j/clients") or "[]")
    except (OSError, ValueError):
        return
    for c in clients:
        if c.get("workspace", {}).get("name") == HIDDEN and 0.0 not in _opacities(c["address"]):
            _opaque_as[c["address"]] = _opacities(c["address"])
            _set_opacities(c["address"], [0.0, 0.0, 0.0])


def _unfaded(address: str) -> None:
    """
    Its opacity back, if `hide` took it, faded in where that is wanted. Asked of
    the window as well: a Talaris started since has no record, and 0 is never meant.

    Hiding backwards: the windows round it make room, and then it fades in. Fading
    while they moved, it was lost under their moving, and looked as if it just came.
    """
    if address in _fading:
        return
    was = _opaque_as.pop(address, None)
    if was is None and 0.0 in _opacities(address):
        was = [1.0, 1.0, 1.0]
    if not was:
        return
    if fade_ms:
        _fading.add(address)
        QTimer.singleShot(settle_ms, lambda: _fade(address, [0.0, 0.0, 0.0], was, lambda: _fading.discard(address)))
    else:
        _set_opacities(address, was)


def target(workspace: dict | str) -> str:
    """
    How a dispatcher names a workspace — given as `j/workspaces` has it, or by
    its name alone. By name for a named one (a project's desktop): its id is
    negative, and a dispatcher reads "-1337" as "that many workspaces back".
    """
    if isinstance(workspace, str):
        return workspace if workspace.isdigit() else f"name:{workspace}"
    wid = workspace.get("id", 1)
    return str(wid) if isinstance(wid, int) and wid > 0 else f"name:{workspace.get('name', '')}"


def show(address: str, to: str | None = None) -> None:
    """Back from hiding (or from another desktop), onto the workspace in front of you — or `to` — and focused; fading in, if it was hidden."""
    if not _address(address):
        return
    if to is None:
        try:
            to = target(json.loads(ask("j/activeworkspace")))
        except (OSError, ValueError):
            to = "1"
    ask(f"/dispatch movetoworkspacesilent {to},address:{address}")
    focus(address)


#: Where an expanded drawer is the desktop: a workspace of its own, empty but
#: for it, so the windows left behind keep their layout untouched.
DESK = "talaris-desk"


def go(workspace) -> None:
    """To a workspace: a number, or a name."""
    target = f"name:{workspace}" if isinstance(workspace, str) else str(int(workspace))
    ask(f"/dispatch workspace {target}")


def bring(address: str, workspace: int) -> None:
    """A window to a workspace, without following it."""
    if _address(address):
        ask(f"/dispatch movetoworkspacesilent {int(workspace)},address:{address}")


def restore(address: str, workspace: int) -> None:
    """Back from hiding onto the workspace it was on."""
    if _address(address):
        ask(f"/dispatch movetoworkspacesilent {int(workspace)},address:{address}")


def toggle_pin(address: str) -> None:
    if _address(address):
        ask(f"/dispatch pin address:{address}")


def carry(address: str, to: str) -> None:
    """A window to a workspace (as a dispatcher names it), without going there or taking focus."""
    if _address(address):
        ask(f"/dispatch movetoworkspacesilent {to},address:{address}")
        # A hidden one sent elsewhere (the dock's Send to) is seen when it is gone to.
        _unfaded(address)


#: Told a window's workspace (as `j/clients` gives it) just before `focus` goes to it — the desktop's one way of
#: seeing a change of project coming, whoever brought it (surfaces.py, `_slide_toward`). None: nothing told.
before_focus = None


#: The window last asked forward, and when (time.monotonic). Hyprland refuses a window the keys while a surface holds
#: them for itself (the launcher), so what the launcher brought is given them once it has gone (sides.py).
asked_forward: tuple[str, float] = ("", 0.0)


def on_focus(told) -> None:
    """`told(workspace)` just before `focus` goes to a window (`before_focus`)."""
    global before_focus
    before_focus = told


def take_asked_forward() -> tuple[str, float]:
    """The window last asked forward, once: gone to another since, the keys are that one's."""
    global asked_forward
    taken, asked_forward = asked_forward, ("", 0.0)
    return taken


def focus(address: str) -> None:
    """Bring a window forward, going to its workspace if it is on another."""
    if address.startswith("0x") and all(c in "0123456789abcdefx" for c in address.lower()):
        global asked_forward
        asked_forward = (address, time.monotonic())
        if before_focus is not None:
            try:
                found = next((c for c in json.loads(ask("j/clients") or "[]") if c.get("address") == address), None)
                if found:
                    before_focus(found.get("workspace", {}).get("name", ""))
            except (OSError, ValueError):
                pass
        ask(f"/dispatch focuswindow address:{address}")
        # A hidden one reached this way (the launcher's list of windows) comes back to be seen.
        _unfaded(address)


def close(address: str) -> None:
    if address.startswith("0x") and all(c in "0123456789abcdefx" for c in address.lower()):
        ask(f"/dispatch closewindow address:{address}")


def option(name: str):
    """One of Hyprland's settings as it is now: its number, or its text."""
    try:
        found = json.loads(ask(f"j/getoption {name}"))
    except (OSError, ValueError):
        return None
    for key in ("int", "float", "str", "custom"):
        if key in found:
            return found[key]
    return None


def refocus_pointer() -> None:
    """
    The cursor nudged and put back where it was. A surface appearing makes
    Hyprland let go of what the pointer was over — the cursor falls back to an
    arrow, and a press goes nowhere — until the pointer moves; this is that move.
    """
    try:
        at = json.loads(ask("j/cursorpos"))
        x, y = int(at["x"]), int(at["y"])
        # A pixel over and back: a page sets its cursor (the pointing hand on a
        # button) only on a move it sees, and a move to the same place is none.
        ask(f"/dispatch movecursor {x + 1} {y}")
        ask(f"/dispatch movecursor {x} {y}")
    except (OSError, ValueError, KeyError):
        pass


def seen_size(monitor: dict) -> tuple[float, float]:
    """
    A monitor's width and height as it is seen, in the compositor's pixels: what windows, the pointer and grim go by.
    Hyprland gives the panel's own, which are the other way round for one that stands turned a quarter (a Chuwi MiniBook
    X's always does, a tablet's held upright).
    """
    scale = float(monitor.get("scale") or 1)
    w, h = monitor.get("width", 0) / scale, monitor.get("height", 0) / scale
    return (h, w) if int(monitor.get("transform", 0)) % 2 else (w, h)


def near_edge(edge: str, within: float) -> bool:
    """Whether the pointer is within `within` (compositor pixels) of an edge of the monitor it is on."""
    try:
        cursor = json.loads(ask("j/cursorpos"))
        x, y = cursor["x"], cursor["y"]
        for m in json.loads(ask("j/monitors")):
            mw, mh = seen_size(m)
            if m["x"] <= x < m["x"] + mw and m["y"] <= y < m["y"] + mh:
                return {"left": x - m["x"], "right": m["x"] + mw - x, "top": y - m["y"], "bottom": m["y"] + mh - y}[edge] <= within
    except (OSError, ValueError, KeyError):
        pass
    return False


def keys_to(address: str) -> None:
    """The keys given to a window in front of you, the pointer left where it is (`focuswindow` puts it in the window's middle)."""
    if not _address(address):
        return
    try:
        was = int(json.loads(ask("j/getoption cursor:no_warps") or "{}").get("int", 0))
    except (OSError, ValueError):
        was = 0
    ask(f"[[BATCH]]/keyword cursor:no_warps 1;/dispatch focuswindow address:{address};/keyword cursor:no_warps {was}")


def keyword(name: str, value: str) -> None:
    """One of Hyprland's settings, changed while it runs. A config reload puts it back; `Events` says when."""
    ask(f"/keyword {name} {value}")


#: Every key bound here and not unbound since: what `unbind_all` takes away on quitting.
_bound: set[str] = set()


def bind(keys: str, command: str, flags: str = "") -> None:
    """
    A runtime bind, replacing whatever the key did. A config reload drops it;
    `Events` says when. `flags` are Hyprland's: `e` repeats while held, `l`
    works on the lock screen — what volume keys want.
    """
    ask(f"/keyword unbind {keys}")
    ask(f"/keyword bind{flags} {keys}, exec, {command}")
    _bound.add(keys)


def unbind(keys: str) -> None:
    ask(f"/keyword unbind {keys}")
    _bound.discard(keys)


def unbind_all() -> None:
    """Every key bound here, unbound — what was bound, not a list of it kept elsewhere: one kept by hand left Listen's
    key bound after quitting (2026-12-14)."""
    for keys in list(_bound):
        unbind(keys)


class Events(QObject):
    """The event socket, read on Qt's loop."""

    #: Something that can change what is on the current workspace happened.
    changed = Signal()
    #: The config was reloaded, which drops runtime binds.
    reloaded = Signal()
    #: A display plugged in or taken away (displays.py).
    monitors = Signal()
    #: Something the dock shows changed: a window, its title, focus, a workspace.
    windows = Signal()
    #: The workspace gone to, by name: "3", or a project's id.
    workspace = Signal(str)
    #: A window asked to be brought forward (an application started again raises the one it has): its address.
    urgent = Signal(str)
    #: The window with the keys, by address (0x…): any way it got them — a click, a key, a new window (tiling.py).
    focus = Signal(str)
    #: A window opened, or closed: its address (as `j/clients` writes it, 0x…).
    opened = Signal(str)
    closed = Signal(str)
    #: A window pinned (shown on every workspace) or unpinned: its address, and whether it now is.
    pinned = Signal(str, bool)
    #: The workspace in front gained or lost a fullscreen window (which, and how, is asked: fullscreen.py).
    fullscreen = Signal()
    #: A layer surface opened or closed: its namespace, and whether it is open now (the on-screen keyboard's, keyboard.py).
    layer = Signal(str, bool)

    WATCH = ("workspace", "openwindow", "closewindow", "movewindow", "focusedmon", "activespecial")
    WINDOWS = WATCH + ("activewindow", "windowtitle", "renameworkspace", "createworkspace", "destroyworkspace")

    def __init__(self, parent: QObject | None = None) -> None:
        super().__init__(parent)
        self._buffer = b""
        self._sock = QLocalSocket(self)
        self._sock.readyRead.connect(self._read)
        self._sock.connectToServer(os.path.join(_socket_dir(), ".socket2.sock"))

    def _read(self) -> None:
        self._buffer += bytes(self._sock.readAll())
        *lines, self._buffer = self._buffer.split(b"\n")
        fire = windows = False
        for line in lines:
            name = line.split(b">>", 1)[0].decode("ascii", "replace")
            if name == "configreloaded":
                self.reloaded.emit()
            if name in ("monitoradded", "monitoraddedv2", "monitorremoved", "monitorremovedv2"):
                self.monitors.emit()
            if name == "urgent":
                self.urgent.emit("0x" + line.split(b">>", 1)[1].decode("ascii", "replace").strip())
            if name == "workspace":
                self.workspace.emit(line.split(b">>", 1)[1].decode("utf-8", "replace"))
            if name == "fullscreen":
                self.fullscreen.emit()
            if name in ("openlayer", "closelayer"):
                self.layer.emit(line.split(b">>", 1)[1].decode("utf-8", "replace").strip(), name == "openlayer")
            if name == "pin":
                addr, _, state = line.split(b">>", 1)[1].decode("ascii", "replace").partition(",")
                self.pinned.emit("0x" + addr.strip(), state.strip() == "1")
            if name == "activewindowv2":
                self.focus.emit("0x" + line.split(b">>", 1)[1].decode("ascii", "replace").strip())
            if name in ("openwindow", "closewindow"):
                address = "0x" + line.split(b">>", 1)[1].split(b",", 1)[0].decode("ascii", "replace")
                (self.opened if name == "openwindow" else self.closed).emit(address)
            bare = name[:-2] if name.endswith("v2") else name
            if bare in self.WATCH:
                fire = True
            if bare in self.WINDOWS:
                windows = True
        if fire:
            self.changed.emit()
        if windows:
            self.windows.emit()
