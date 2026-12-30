#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
X's own pile of windows, put in the order they are drawn in (xstack.py says which, and why).

    xraise.py '[["zoom", "Meeting"], ["zoom", "as_toolbar"], …]'      class and title of each window, the lowest first

Only the windows no window manager looks after (menus, Zoom's sharing bar) are moved: Hyprland takes a request to move
any other and does nothing with it, and puts those on top itself when they are given the keys. Each goes just over the
highest of what it is drawn over, not to the very top, so a dialog drawn over it stays over it.

A process of its own, gone in a moment, and never part of Talaris's: Xlib ends the program it is in when the X server
goes. Standard library only. Prints how many it moved.
"""

from __future__ import annotations

import ctypes
import json
import sys

VIEWABLE = 2
SIBLING, STACK_MODE = 1 << 5, 1 << 6
ABOVE = 0


class Attributes(ctypes.Structure):
    _fields_ = [("x", ctypes.c_int), ("y", ctypes.c_int), ("width", ctypes.c_int), ("height", ctypes.c_int),
                ("border_width", ctypes.c_int), ("depth", ctypes.c_int), ("visual", ctypes.c_void_p), ("root", ctypes.c_ulong),
                ("c_class", ctypes.c_int), ("bit_gravity", ctypes.c_int), ("win_gravity", ctypes.c_int),
                ("backing_store", ctypes.c_int), ("backing_planes", ctypes.c_ulong), ("backing_pixel", ctypes.c_ulong),
                ("save_under", ctypes.c_int), ("colormap", ctypes.c_ulong), ("map_installed", ctypes.c_int),
                ("map_state", ctypes.c_int), ("all_event_masks", ctypes.c_long), ("your_event_mask", ctypes.c_long),
                ("do_not_propagate_mask", ctypes.c_long), ("override_redirect", ctypes.c_int), ("screen", ctypes.c_void_p)]


class Changes(ctypes.Structure):
    _fields_ = [("x", ctypes.c_int), ("y", ctypes.c_int), ("width", ctypes.c_int), ("height", ctypes.c_int),
                ("border_width", ctypes.c_int), ("sibling", ctypes.c_ulong), ("stack_mode", ctypes.c_int)]


class ClassHint(ctypes.Structure):
    _fields_ = [("name", ctypes.c_void_p), ("cls", ctypes.c_void_p)]


def moves(pile: list[tuple[int, str, str, bool]], drawn: list[tuple[str, str]]) -> list[tuple[int, int]]:
    """
    Of X's pile (lowest first: id, class, title, whether it is unmanaged), what to move: (this window, just over that
    one), in order. `drawn` is how they are drawn, lowest first. One X has and `drawn` has not is left out of it: a menu
    this moment opened, or a window put away. Two of one name count as the lower of them. Done once, there is nothing
    more to do: a second look finds none.
    """
    rank: dict[tuple[str, str], int] = {}
    for i, key in enumerate(drawn):
        rank.setdefault(tuple(key), i)
    order = [(w, rank[(c, t)], free) for w, c, t, free in pile if (c, t) in rank]
    out = []
    for one in sorted((x for x in order if x[2]), key=lambda x: x[1]):
        at = order.index(one)
        over = [n for n, x in enumerate(order) if n > at and x[1] < one[1]]
        if over:
            out.append((one[0], order[over[-1]][0]))
            order.insert(over[-1], order.pop(at))
    return out


def main() -> int:
    drawn = [tuple(x) for x in json.loads(sys.argv[1])]
    x = ctypes.CDLL("libX11.so.6")
    x.XOpenDisplay.restype = ctypes.c_void_p
    display = x.XOpenDisplay(None)
    if not display:
        return 1
    d = ctypes.c_void_p(display)
    # A window gone between being listed and being asked about is an error X would end the program for.
    ignore = ctypes.CFUNCTYPE(ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p)(lambda _d, _e: 0)
    x.XSetErrorHandler(ignore)
    x.XDefaultRootWindow.restype = ctypes.c_ulong
    x.XInternAtom.restype = ctypes.c_ulong
    utf8, net_name = x.XInternAtom(d, b"UTF8_STRING", 0), x.XInternAtom(d, b"_NET_WM_NAME", 0)

    def title(w) -> str:
        kind, fmt, n, after, data = ctypes.c_ulong(), ctypes.c_int(), ctypes.c_ulong(), ctypes.c_ulong(), ctypes.c_void_p()
        x.XGetWindowProperty(d, w, ctypes.c_ulong(net_name), ctypes.c_long(0), ctypes.c_long(1024), 0, ctypes.c_ulong(utf8),
                             ctypes.byref(kind), ctypes.byref(fmt), ctypes.byref(n), ctypes.byref(after), ctypes.byref(data))
        if not (data.value and n.value):
            x.XFetchName(d, w, ctypes.byref(data))
        return ctypes.string_at(data.value).decode("utf-8", "replace") if data.value else ""

    root, parent, kids, count = ctypes.c_ulong(), ctypes.c_ulong(), ctypes.POINTER(ctypes.c_ulong)(), ctypes.c_uint()
    x.XQueryTree(d, ctypes.c_ulong(x.XDefaultRootWindow(d)), ctypes.byref(root), ctypes.byref(parent), ctypes.byref(kids), ctypes.byref(count))
    pile = []
    for i in range(count.value):
        w = ctypes.c_ulong(kids[i])
        a, hint = Attributes(), ClassHint()
        if not x.XGetWindowAttributes(d, w, ctypes.byref(a)) or a.map_state != VIEWABLE or not x.XGetClassHint(d, w, ctypes.byref(hint)):
            continue
        pile.append((w.value, ctypes.string_at(hint.cls).decode("utf-8", "replace") if hint.cls else "", title(w),
                     bool(a.override_redirect)))
    wanted = moves(pile, drawn)
    for w, over in wanted:
        x.XConfigureWindow(d, ctypes.c_ulong(w), SIBLING | STACK_MODE, ctypes.byref(Changes(sibling=over, stack_mode=ABOVE)))
    x.XSync(d, 0)
    x.XCloseDisplay(d)
    print(len(wanted))
    return 0


if __name__ == "__main__":
    sys.exit(main())
