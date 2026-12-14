# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
A named icon from the icon themes, as a data URL the pages can draw. Its own module, needing nothing but the files:
the tray and notification helpers (trayd.py, notifyd.py) use it in their own processes, and the desktop for its own
notices (notifications.own), where GLib is not to be imported.
"""

from __future__ import annotations

import base64
import glob
import os


def _themes() -> list[str]:
    """Icon theme directories to look in: the user's and the system's, the usual themes first."""
    bases = [os.path.expanduser("~/.local/share/icons"), os.path.expanduser("~/.icons")]
    bases += [os.path.join(d, "icons") for d in (os.environ.get("XDG_DATA_DIRS") or "/usr/local/share:/usr/share").split(":")]
    out = []
    for base in bases:
        for theme in ("hicolor", "Yaru", "Adwaita", "breeze", "Papirus", "gnome"):
            if os.path.isdir(os.path.join(base, theme)):
                out.append(os.path.join(base, theme))
    return out


THEMES = _themes()


def _data_url(path: str) -> str:
    kind = "image/svg+xml" if path.endswith(".svg") else "image/png"
    try:
        with open(path, "rb") as f:
            return f"data:{kind};base64,{base64.b64encode(f.read()).decode()}"
    except OSError:
        return ""


def named_icon(name: str, theme_path: str = "") -> str:
    """A named icon as a data URL: a path as it is, else the item's theme path, the themes, pixmaps."""
    if not name:
        return ""
    if name.startswith("/") and os.path.isfile(name):
        return _data_url(name)
    roots = ([theme_path] if theme_path else []) + THEMES
    for root in roots:
        # Biggest first, scalable best of all; any category.
        found = (glob.glob(os.path.join(root, "scalable", "*", name + ".svg"))
                 + sorted(glob.glob(os.path.join(root, "*", "*", name + ".png")), key=_size, reverse=True)
                 + glob.glob(os.path.join(root, name + ".png")) + glob.glob(os.path.join(root, name + ".svg"))
                 + glob.glob(os.path.join(root, "*", name + ".png")))
        if found:
            return _data_url(found[0])
    for ext in (".png", ".svg"):
        p = os.path.join("/usr/share/pixmaps", name + ext)
        if os.path.isfile(p):
            return _data_url(p)
    return ""


def _size(path: str) -> int:
    for part in path.split(os.sep):
        head = part.split("x", 1)[0].split("@", 1)[0]
        if head.isdigit():
            return int(head)
    return 0
