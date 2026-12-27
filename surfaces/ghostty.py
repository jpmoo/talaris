# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
The terminal in Talaris's colors: a Ghostty theme called "talaris", written again as the look changes, and the Ghostty
running told to read it.

Whether to use it is the user's, in their own config (`theme = talaris`), which Talaris never writes. Only the
theme's file is Talaris's, and only where Ghostty has been set up.
"""

from __future__ import annotations

import os
import re
import subprocess

from PySide6.QtCore import Qt
from PySide6.QtGui import QGuiApplication

from tokens import colors, contrast, mix, readable
from views import log

HOME = os.path.join(os.environ.get("XDG_CONFIG_HOME") or os.path.expanduser("~/.config"), "ghostty")


def settled(look: dict) -> dict:
    """The look with "system" settled as dark or light, as the desktop has it."""
    if look.get("mode") != "system":
        return look
    light = QGuiApplication.styleHints().colorScheme() == Qt.ColorScheme.Light
    return {**look, "mode": "light" if light else "dark"}


def theme(look: dict) -> str:
    """The theme for a look. A terminal's sixteen colors are Talaris's muted ones, each made to read on the ground."""
    mode = "light" if look.get("mode") == "light" else "dark"
    c = colors(mode)
    accent = look.get("accentLight" if mode == "light" else "accentDark") or look.get("accent") or ""
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", accent):
        accent = c["accent"]
    ground, text = c["surface"], c["text"]
    six = [readable(c[k], ground, text) for k in ("danger", "good", "warn", "tint-1", "tint-3", "tint-6")]
    # Black and white keep their places in a light theme: programs print "white" words expecting them to be seen.
    dim, plain = (c["desk"], text) if mode == "dark" else (text, c["muted"])
    faint = readable(c["muted"], ground, text)
    palette = [dim, *six, plain, faint, *(mix(x, text, .25) for x in six), text]
    chosen = mix(ground, accent, .3)
    lines = ["# Written by Talaris (surfaces/ghostty.py) as its look changes; anything changed here is lost.",
             f"background = {ground}", f"foreground = {text}",
             f"cursor-color = {accent}", f"cursor-text = {max((c['desk'], text, c['on-accent']), key=lambda x: contrast(x, accent))}",
             f"selection-background = {chosen}", f"selection-foreground = {text}",
             *(f"palette = {i}={x}" for i, x in enumerate(palette))]
    return "\n".join(lines) + "\n"


def write(look: dict, home: str = HOME) -> bool:
    """The theme's file as the look has it. True if it changed."""
    if not os.path.isdir(home):
        return False
    path = os.path.join(home, "themes", "talaris")
    new = theme(look)
    try:
        with open(path, encoding="utf-8") as f:
            if f.read() == new:
                return False
    except OSError:
        pass
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + ".new", "w", encoding="utf-8") as f:
        f.write(new)
    os.replace(path + ".new", path)
    return True


def apply(look: dict) -> None:
    """Written, and read again by the Ghostty running, if there is one (none is started by asking)."""
    try:
        if not write(settled(look)):
            return
        subprocess.Popen(["busctl", "--user", "--auto-start=no", "call", "com.mitchellh.ghostty", "/com/mitchellh/ghostty",
                          "org.gtk.Actions", "Activate", "sava{sv}", "reload-config", "0", "0"],
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        log("ghostty: dressed in Talaris's look")
    except (OSError, KeyError) as e:
        log(f"ghostty: not dressed: {e}")
