# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""Who is told as the project or the theme changes (followers.py), over a real local socket."""

from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
sys.path.insert(0, str(Path(__file__).resolve().parent))
from PySide6.QtCore import QCoreApplication, QElapsedTimer  # noqa: E402
from PySide6.QtNetwork import QLocalServer, QLocalSocket  # noqa: E402

from followers import Followers  # noqa: E402

app = QCoreApplication.instance() or QCoreApplication([])


def until(what) -> None:
    t = QElapsedTimer()
    t.start()
    while not what() and t.elapsed() < 3000:
        app.processEvents()


class Told(unittest.TestCase):
    def test_at_once_then_only_on_a_change_and_forgotten_when_gone(self) -> None:
        desk = SimpleNamespace(project={"id": "p1", "name": "Boat", "folder": "/x"}, one_desktop=lambda: False,
                               config={"theme": {"mode": "dark", "accent": "#9fb094", "font": "Exo 2", "motion": "slide"}})
        f = Followers(desk)
        with tempfile.TemporaryDirectory() as d:
            server = QLocalServer()
            self.assertTrue(server.listen(os.path.join(d, "s")))
            server.newConnection.connect(lambda: f.add(server.nextPendingConnection()))
            c = QLocalSocket()
            got: list = []
            c.readyRead.connect(lambda: got.extend(json.loads(x) for x in bytes(c.readAll()).decode().splitlines()))
            c.connectToServer(server.fullServerName())
            until(lambda: got)
            self.assertEqual(got, [{"project": {"id": "p1", "name": "Boat", "home": False}, "oneDesktop": False, "reads": 0, "also": ["finished", "promises", "earlier", "belongs"], "never": [],
                                    "theme": {"mode": "dark", "accent": "#9fb094", "font": "Exo 2"}}])
            f.tell()
            f.tell()
            desk.project = {"id": "p2", "name": "Shed"}
            f.tell()
            until(lambda: got[-1]["project"]["id"] == "p2")
            self.assertEqual(got[-1]["project"]["name"], "Shed")
            self.assertLessEqual(len(got), 3)
            # Musings turned on, and the screen then shared.
            desk.config["musings"] = {"enabled": True, "never": ["x.org"], "promises": False}
            desk.notifications = SimpleNamespace(sharing=SimpleNamespace(on=False))
            f.tell()
            until(lambda: got[-1]["reads"] == 20)
            self.assertEqual((got[-1]["reads"], got[-1]["never"], got[-1]["also"]), (20, ["x.org"], ["finished", "earlier", "belongs"]))
            desk.notifications.sharing.on = True
            f.tell()
            until(lambda: got[-1]["reads"] == 0)
            self.assertEqual(got[-1]["reads"], 0)
            c.disconnectFromServer()
            until(lambda: not f.held)
            self.assertEqual(f.held, [])


if __name__ == "__main__":
    unittest.main()
