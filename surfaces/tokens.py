# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
The theme's colors for what is not a page of Talaris's: Firefox (browser/host.py), the terminal (ghostty.py). Read from
the one place they are kept, ui/tokens.css. Standard library only: Firefox's helper runs on the system's Python.
"""

from __future__ import annotations

import os
import re

TOKENS = os.path.join(os.path.dirname(os.path.realpath(__file__)), "ui", "tokens.css")


def colors(mode: str) -> dict:
    """The colors of a mode, by name, each as #rrggbb."""
    try:
        with open(TOKENS, encoding="utf-8") as f:
            css = re.sub(r"/\*.*?\*/", "", f.read(), flags=re.S)
    except OSError:
        return {}
    found: dict = {}
    for which in ((":root",) if mode != "light" else (":root", ':root[data-mode="light"]')):
        block = re.search(r"(?:^|\n)" + re.escape(which) + r"\s*\{(.*?)\n\}", css, re.S)
        if block:
            found.update(re.findall(r"--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;", block.group(1)))
    return found


def _rgb(c: str) -> list[int]:
    return [int(c[i:i + 2], 16) for i in (1, 3, 5)]


def mix(a: str, b: str, t: float) -> str:
    return "#" + "".join(f"{round(x + (y - x) * t):02x}" for x, y in zip(_rgb(a), _rgb(b)))


def contrast(a: str, b: str) -> float:
    def lum(c: str) -> float:
        r, g, b = (x / 12.92 if x <= .03928 else ((x + .055) / 1.055) ** 2.4 for x in (v / 255 for v in _rgb(c)))
        return .2126 * r + .7152 * g + .0722 * b
    x, y = lum(a), lum(b)
    return (max(x, y) + .05) / (min(x, y) + .05)


def readable(c: str, ground: str, text: str, least: float = 4.5) -> str:
    """A color as words: mixed toward the text until it reads on the ground, as ui/surface.js does the accent."""
    for i in range(21):
        got = mix(c, text, i / 20)
        if contrast(got, ground) >= least:
            return got
    return text
