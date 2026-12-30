# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
Something of yours started from Talaris — an application, a file in its
application, a terminal — in a place of its own, not in Talaris's.

The surfaces run as a systemd service, and whatever they start as an ordinary
child stays in that service: stopped or restarted, systemd ends it with them —
a manuscript open in LibreOffice killed because Talaris was restarted. So each
is started in a scope of its own (`systemd-run --user --scope`, as desktops'
launchers do), which Talaris's stopping never touches. Talaris's own helpers
(the tray, the clipboard's watch, hypridle) are not started here: they belong
to it, and go with it. An application whose window should land on the
workspace in front of you as it was asked is started by the compositor
instead (`hypr.launch`), which is no child of Talaris's either.
"""

from __future__ import annotations

import os
import re
import secrets
import shutil
import subprocess


def _scopes() -> bool:
    """Whether systemd's user manager is there to make a scope: its socket, and systemd-run."""
    run = os.environ.get("XDG_RUNTIME_DIR", f"/run/user/{os.getuid()}")
    return bool(shutil.which("systemd-run")) and os.path.exists(os.path.join(run, "systemd", "private"))


def scoped(*cmd: str) -> list[str]:
    """The command that runs `cmd` in a scope of its own, and is it from then on: waited for, it ends as `cmd` does."""
    if not _scopes():
        return list(cmd)
    name = re.sub(r"[^A-Za-z0-9_-]", "-", os.path.basename(cmd[0]))[:40] or "app"
    return ["systemd-run", "--user", "--scope", "--quiet", "--collect", f"--unit=app-talaris-{name}-{secrets.token_hex(4)}", "--", *cmd]


def start(*cmd: str) -> None:
    """Started and let go, in a scope of its own — or plainly, where there is no user manager to make one."""
    try:
        subprocess.Popen(scoped(*cmd), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                         stderr=subprocess.DEVNULL, start_new_session=True)
    except OSError:
        pass


def web_address(target: str) -> str:
    """The web page a bookmark's file opens (`.url`, core's bookmarks.ts): few systems have anything that opens one. Else `target`."""
    if target.lower().endswith(".url") and not target.startswith(("http://", "https://")):
        try:
            with open(target, encoding="utf-8", errors="replace") as f:
                found = re.search(r"^\s*URL\s*=\s*(https?://\S+)\s*$", f.read(64 * 1024), re.I | re.M)
        except OSError:
            found = None
        if found:
            return found[1]
    return target


def open_url(target: str) -> None:
    """An address or a file opened in its application, as xdg-open says, in a scope of its own (never QDesktopServices'
    own launch, which starts it as Talaris's child: a browser opened from a link ended by a restart)."""
    if target:
        start("xdg-open", web_address(target))
