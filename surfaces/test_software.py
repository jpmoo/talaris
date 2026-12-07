# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""What put an application here, and what is never removed (software.py): `python3 surfaces/test_software.py`, and by `pnpm test`."""

import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import software  # noqa: E402

failed = 0


def check(name: str, got, want) -> None:
    global failed
    if got != want:
        failed += 1
    print(f"{'ok' if got == want else 'NOT OK'} - {name}" + ("" if got == want else f": {got!r}, not {want!r}"))


H = software.HOME
check("a snap's entry is its snap", software.source_of("/var/lib/snapd/desktop/applications/ghostty_ghostty.desktop", "")["name"], "ghostty")
check("a system flatpak", software.source_of("/var/lib/flatpak/exports/share/applications/app.x.Y.desktop", ""),
      {"kind": "flatpak", "name": "app.x.Y", "scope": "system"})
check("a user flatpak", software.source_of(f"{H}/.local/share/flatpak/exports/share/applications/app.x.Y.desktop", "")["scope"], "user")
check("an entry starting an AppImage is that AppImage",
      software.source_of(f"{software.OWN}/audacity.desktop", f"env APPIMAGE_X=1 {H}/Applications/Audacity.AppImage %U"),
      {"kind": "appimage", "name": "audacity", "file": f"{H}/Applications/Audacity.AppImage"})
check("one of your own", software.source_of(f"{software.OWN}/mine.desktop", "mine")["kind"], "own")
check("anything else is a package's, found by dpkg", software.source_of("/usr/share/applications/zoom.desktop", "")["kind"], "deb")
for p in ("hyprland", "xdg-desktop-portal-hyprland", "pipewire-pulse", "python3", "python3.14", "ubuntu-desktop-minimal", "sudo", "linux-image-generic"):
    check(f"{p} is needed", bool(software.NEEDED.match(p)), True)
for p in ("zoom", "google-chrome-stable", "libreoffice-calc", "firefox", "python3-uno", "vivaldi-stable"):
    check(f"{p} is not", bool(software.NEEDED.match(p)), False)
check("nobody's entry is not removed here", software.plan({"kind": "other"})["ok"], False)
with tempfile.TemporaryDirectory() as d:
    check("an entry outside your folder is never deleted as yours", software._drop_entry({"path": "/usr/share/applications/x.desktop"})["ok"], False)
sys.exit(1 if failed else 0)
