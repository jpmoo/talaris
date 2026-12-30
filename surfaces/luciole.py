# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
The files app in Talaris's colors: Luciole's own palette file (colors.toml), written again as the look changes. Luciole,
and the open and save dialogs it draws, read it again by themselves.

`[colors]` is the look as it is now, used where Luciole's theme is Automatic; `[dark]` and `[light]` are for one kept
dark or light whatever Talaris is. Which of them is the user's, in Luciole's settings, which Talaris never writes. The
file is written only where Luciole has been set up.
"""

from __future__ import annotations

import os
import re

from ghostty import settled
from tokens import colors, contrast, mix, readable
from views import log

HOME = os.path.join(os.environ.get("XDG_CONFIG_HOME") or os.path.expanduser("~/.config"), "luciole")


def roles(look: dict) -> dict:
    """Luciole's names for its colors (Material's), each one of Talaris's."""
    mode = "light" if look.get("mode") == "light" else "dark"
    c = colors(mode)
    accent = look.get("accentLight" if mode == "light" else "accentDark") or look.get("accent") or ""
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", accent):
        accent = c["accent"]
    ground, text = c["surface"], c["text"]
    out: dict = {}
    for name, color in (("primary", accent), ("secondary", c["tint-1"]), ("tertiary", c["tint-3"]), ("error", c["danger"])):
        # Folders and marks are drawn in it, so it stands out from the ground: 3 to 1, as a drawing must.
        color = readable(color, ground, text, 3)
        out[name] = color
        out[f"on_{name}"] = max((c["desk"], text, c["on-accent"], "#ffffff"), key=lambda x: contrast(x, color))
        # What is chosen: a wash of the color, under words that still read.
        out[f"{name}_container"] = mix(ground, color, .3)
        out[f"on_{name}_container"] = text
    return {**out, "surface": ground, "on_surface": text, "on_surface_variant": readable(c["muted"], c["paper"], text),
            "surface_container_low": c["desk"], "surface_container": c["paper"],
            "surface_container_high": mix(c["paper"], c["line"], .4), "surface_container_highest": mix(c["paper"], c["line"], .8),
            "outline_variant": c["line"], "shadow": "#000000", "scrim": "#000000",
            "hover": mix(ground, text, .1), "on_hover": text}


def palette(look: dict) -> str:
    """The file for a look."""
    lines = ["# Written by Talaris (surfaces/luciole.py) as its look changes; anything changed here is lost."]
    for table, one in (("colors", look), ("dark", {**look, "mode": "dark"}), ("light", {**look, "mode": "light"})):
        lines += ["", f"[{table}]", *(f'{k} = "{v}"' for k, v in roles(one).items())]
    return "\n".join(lines) + "\n"


def write(look: dict, home: str = HOME) -> bool:
    """The file as the look has it. True if it changed."""
    if not os.path.isdir(home):
        return False
    path = os.path.join(home, "colors.toml")
    new = palette(look)
    try:
        with open(path, encoding="utf-8") as f:
            if f.read() == new:
                return False
    except OSError:
        pass
    with open(path + ".new", "w", encoding="utf-8") as f:
        f.write(new)
    os.replace(path + ".new", path)
    return True


def apply(look: dict) -> None:
    try:
        if write(settled(look)):
            log("luciole: dressed in Talaris's look")
    except (OSError, KeyError) as e:
        log(f"luciole: not dressed: {e}")
