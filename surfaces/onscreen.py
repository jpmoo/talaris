#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
What a LibreOffice document says as it is on the screen, saved or not: `onscreen.py <pid> <window title>`, its words on
stdout, nothing where it cannot be told. Asked of the desktop's accessibility service (AT-SPI), as a screen reader
asks. For Morgan's Musings (musings.py). A process of its own, since that service is asked in GLib's way, and an
application that is busy may be slow to answer.
"""

import sys
import time

import gi

gi.require_version("Atspi", "2.0")
from gi.repository import Atspi, GLib  # noqa: E402

#: Enough to know it by, and no longer than a moment over it. A spreadsheet is a million rows: its first corner.
MOST, NODES, SECONDS, ROWS, COLUMNS = 20_000, 6000, 4, 60, 16
END = time.monotonic() + SECONDS


def children(node, most=400):
    return [c for i in range(min(node.get_child_count(), most)) if (c := node.get_child_at_index(i))]


def below(node, found):
    """Every node under one, in order, until `found` says enough."""
    left, seen = [node], 0
    while left and seen < NODES and time.monotonic() < END:
        x = left.pop()
        seen += 1
        try:
            if found(x):
                return x
            left += reversed(children(x))
        except GLib.Error:
            continue  # gone since
    return None


def said(node) -> str:
    text = node.get_text_iface()
    n = Atspi.Text.get_character_count(text) if text else 0
    return Atspi.Text.get_text(text, 0, n) if n > 0 else ""


def words(doc) -> str:
    out: list[str] = []
    if doc.get_role_name() == "document spreadsheet":
        table = below(doc, lambda x: x.get_table_iface() is not None)
        if not table:
            return ""
        for r in range(ROWS):
            if time.monotonic() > END:
                break
            row = [said(c).strip() for k in range(COLUMNS) if (c := Atspi.Table.get_accessible_at(table, r, k))]
            if any(row):
                out.append("\t".join(row).rstrip())
        return "\n".join(out)

    def take(x) -> bool:
        if x.get_role_name() in ("paragraph", "heading") and (t := said(x).strip()):
            out.append(t)
        return sum(map(len, out)) > MOST
    below(doc, take)
    return "\n".join(out)


def main() -> None:
    pid, title = int(sys.argv[1]), sys.argv[2]
    desk = Atspi.get_desktop(0)
    for app in children(desk):
        try:
            if app.get_process_id() != pid:
                continue
            for frame in children(app):
                if frame.get_name() == title and (doc := below(frame, lambda x: x.get_role_name().startswith("document "))):
                    print(words(doc)[:MOST])
                    return
        except GLib.Error:
            continue


if __name__ == "__main__":
    main()
