# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
Morgan Appliance Mode kept to her: with a PIN set, the desktop and Settings are behind it.

A screen in a kitchen is anyone's to talk to, and the desktop under it is not. So while it is up with a PIN set, the
way out asks for that; the desktop's keys do nothing (a set of keys of its own in Hyprland, a submap, holding only
those that work on the lock screen too: volume, brightness, the lid); nothing opens over it; and Talaris started
again comes back to it. A PIN and not a face: a photograph has one of those.

It keeps a visitor out, not a thief: a keyboard can still start the machine again, which then asks for what it
always asks for. Forgotten: from another machine, `talaris-surfaces --appliance off`, and another set in Settings.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import secrets
import time

import hypr
from panelkeys import MODS
from views import log

STATE = os.path.join(os.environ.get("TALARIS_STATE_DIR") or os.path.join(
    os.environ.get("XDG_STATE_HOME") or os.path.expanduser("~/.local/state"), "talaris"), "appliance-pin.json")
#: While it is up and kept: Talaris started again in the same session goes back to it.
MARK = os.path.join(os.environ.get("XDG_RUNTIME_DIR", f"/run/user/{os.getuid()}"), "talaris-barred")
SUBMAP = "talaris-appliance"
PIN = re.compile(r"[0-9]{4,8}")
#: So many wrong, and it waits: this long, then twice that, and so on.
TRIES, WAIT_S, LONGEST_S = 5, 30, 1800
FLAGS = (("locked", "l"), ("release", "r"), ("repeat", "e"), ("non_consuming", "n"))


def _hashed(pin: str, salt: bytes) -> bytes:
    return hashlib.scrypt(pin.encode(), salt=salt, n=2 ** 14, r=8, p=1)


def kept_keys(binds: list) -> list[str]:
    """Those that work on the lock screen, as Hyprland's `bind` takes them: the flags, then the rest."""
    found = []
    for b in binds:
        if not b.get("locked") or b.get("submap") or b.get("mouse") or not b.get("key"):
            continue
        mods = " ".join(name for bit, name in MODS if int(b.get("modmask", 0)) & bit)
        flags = "".join(f for name, f in FLAGS if b.get(name))
        found.append(f"bind{flags} {mods}, {b['key']}, {b['dispatcher']}, {b.get('arg', '')}")
    return list(dict.fromkeys(found))


class Barred:
    def __init__(self) -> None:
        self.wrong = 0
        self.until = 0.0
        self.held = False

    # ------------------------------------------------------------ the PIN

    @staticmethod
    def on() -> bool:
        return os.path.exists(STATE)

    def choose(self, pin: str) -> str:
        """Set, or with none, taken away. What is wrong with it, or ""."""
        if not pin:
            if self.on():
                os.remove(STATE)
            return ""
        if not PIN.fullmatch(pin):
            return "Four to eight digits"
        salt = secrets.token_bytes(16)
        os.makedirs(os.path.dirname(STATE), exist_ok=True)
        fd = os.open(f"{STATE}.new", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            json.dump({"salt": salt.hex(), "hash": _hashed(pin, salt).hex()}, f)
        os.replace(f"{STATE}.new", STATE)
        self.wrong, self.until = 0, 0.0
        return ""

    def tried(self, pin: str, now: float | None = None) -> dict:
        """{ ok }, and with too many wrong, { wait }: seconds until another is looked at."""
        now = time.monotonic() if now is None else now
        if now < self.until:
            return {"ok": False, "wait": int(self.until - now) + 1}
        try:
            with open(STATE) as f:
                kept = json.load(f)
            right = bool(PIN.fullmatch(pin)) and hmac.compare_digest(_hashed(pin, bytes.fromhex(kept["salt"])), bytes.fromhex(kept["hash"]))
        except FileNotFoundError:
            right = True  # taken away meanwhile
        except (OSError, ValueError, KeyError, TypeError) as e:
            log(f"appliance: the PIN could not be read ({e})")
            right = False
        if right:
            self.wrong = 0
            return {"ok": True}
        self.wrong += 1
        if self.wrong % TRIES:
            return {"ok": False}
        wait = min(LONGEST_S, WAIT_S * 2 ** (self.wrong // TRIES - 1))
        self.until = now + wait
        log(f"appliance: {self.wrong} wrong PINs")
        return {"ok": False, "wait": wait}

    # ------------------------------------------------------------ the keys

    def hold(self) -> None:
        """The desktop's keys let go of, all but the lock screen's. Again after a config reload, which drops these."""
        self.held = True
        with open(MARK, "w"):
            pass
        try:
            binds = json.loads(hypr.ask("j/binds") or "[]")
            # One at least, or there is no such set of keys to go to.
            want = [*kept_keys(binds), "bind SUPER CTRL ALT SHIFT, F12, exec, true"]
            if not any(b.get("submap") == SUBMAP for b in binds):
                hypr.ask(f"/keyword submap {SUBMAP}")
                try:
                    for line in want:
                        hypr.ask(f"/keyword {line}")
                finally:
                    hypr.ask("/keyword submap reset")
            hypr.ask(f"/dispatch submap {SUBMAP}")
        except (OSError, ValueError) as e:
            log(f"appliance: the desktop's keys could not be put aside ({e})")

    def free(self) -> None:
        self.held = False
        if os.path.exists(MARK):
            os.remove(MARK)
        try:
            hypr.ask("/dispatch submap reset")
        except OSError as e:
            log(f"appliance: the desktop's keys could not be given back ({e})")

    def left_up(self) -> bool:
        """Whether it was up and kept when Talaris last ended, this session."""
        return os.path.exists(MARK)
