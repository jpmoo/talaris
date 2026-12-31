# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""The clipboard shared between machines (clipboard.py): the core and the real clipboard are stand-ins, neither touched."""

from __future__ import annotations

import os
import sys
import time
import types
import unittest
from pathlib import Path

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
sys.path.insert(0, str(Path(__file__).resolve().parent))
from PySide6.QtCore import QCoreApplication, QObject  # noqa: E402

import clipboard  # noqa: E402

APP = QCoreApplication.instance() or QCoreApplication([])


def until(done, seconds=2.0) -> None:
    end = time.monotonic() + seconds
    while not done() and time.monotonic() < end:
        APP.processEvents()
        time.sleep(0.005)


class Shared(unittest.TestCase):
    def setUp(self) -> None:
        self.asked, self.put, self.theirs = [], [], {"id": "c1", "kind": "text", "text": "from there", "from": "mini"}
        self.during = lambda: None

        def ask(method, path, body=None, timeout=10):
            self.asked.append(f"{method} {path}")
            if "/take" in path:
                self.during()
                return {"clip": self.theirs}, None
            return {"clip": {"id": "mine"}}, None

        def popen(cmd, **_kw):
            return types.SimpleNamespace(communicate=lambda data, timeout: self.put.append(data))
        fakes = {"core": types.SimpleNamespace(ask_json=ask, call=lambda m, p, *a, **k: self.asked.append(f"{m} {p}") or (200, "{}"),
                                               get_json=lambda *_a, **_k: [{"id": "c1", "kind": "text", "text": "from there"}]),
                 "shutil": types.SimpleNamespace(which=lambda _n: None), "read_clipboard": lambda: {"kind": "text", "text": "x"},
                 "subprocess": types.SimpleNamespace(Popen=popen, run=lambda *_a, **_k: None, PIPE=0, DEVNULL=0, TimeoutExpired=TimeoutError, SubprocessError=OSError)}
        was = {k: getattr(clipboard, k) for k in fakes}
        for k, v in fakes.items():
            setattr(clipboard, k, v)
        self.addCleanup(lambda: [setattr(clipboard, k, v) for k, v in was.items()])
        self.desktop = QObject()
        self.desktop.config = {"clipboard": {"enabled": True, "keep": 50, "share": True}}
        self.c = clipboard.Clipboard(self.desktop)
        self.c.watch = types.SimpleNamespace(readAllStandardOutput=lambda: None, kill=lambda: None,
                                            finished=types.SimpleNamespace(disconnect=lambda _f: None))

    def test_one_from_another_machine_is_put_on_the_clipboard_and_not_sent_back(self):
        said = []
        self.c.arrived.connect(lambda *a: said.append(a))
        self.c.take()
        until(lambda: self.put)
        self.assertEqual(said, [("text", "mini")])
        self.assertEqual((self.put, self.c.current), ([b"from there"], "c1"))
        self.assertFalse([a for a in self.asked if "share" in a])

    def test_one_copied_here_meanwhile_stays(self):
        self.during = lambda: setattr(self.c, "_copied_at", 5.0)
        told, said = [], []
        self.c.arrived.connect(lambda *a: said.append(a))
        self.c.changed.connect(lambda: told.append(1))
        self.c.take()
        until(lambda: told)
        self.assertEqual((told, self.put, said), ([1], [], []))

    def test_a_copy_is_sent_but_not_what_was_there_as_the_watch_started(self):
        self.c._watch_from = time.monotonic()
        self.c._changed()
        until(lambda: self.asked)
        self.assertEqual(self.asked, ["POST /clipboard?keep=50"])
        self.c._watch_from -= 10
        until(lambda: not self.c._busy)
        self.c._changed()
        until(lambda: len(self.asked) > 1)
        self.assertEqual(self.asked[1], "POST /clipboard?keep=50&share=1")

    def test_a_secret_is_not_sent_and_an_older_copy_does_not_replace_it(self):
        self.c.copy_secret("key")
        self.assertEqual(self.asked, [])
        self.theirs = None
        self.c.take()
        until(lambda: self.asked)
        self.assertGreater(int(self.asked[0].split("since=")[1].split("&")[0]), (time.time() - 5) * 1000)

    def test_put_back_is_sent_and_switched_off_it_is_taken_away(self):
        self.c.put_back("c1")
        until(lambda: self.asked)
        self.assertEqual(self.asked, ["POST /clipboard/c1/share"])
        self.desktop.config = {"clipboard": {"share": False}}
        self.c.apply()
        until(lambda: len(self.asked) > 1)
        self.c.take()
        self.c.put_back("c1")
        until(lambda: False, 0.1)
        self.assertEqual(self.asked[1:], ["DELETE /clipboard/shared"])

    def test_said_in_passing_without_its_words_and_not_under_the_bell(self):
        import notifications
        import surfaces
        up, opened = [], []
        n = types.SimpleNamespace(items=[], desktop=None, settings=lambda: {"enabled": True}, app_key=lambda n: n["app"], _saw=lambda _k: None,
                                  shown=lambda _n: True, _keep=lambda: None, changed=types.SimpleNamespace(emit=lambda: None),
                                  toasts=types.SimpleNamespace(show=up.append, drop=lambda nid: up.clear()))
        for name in ("own", "_came", "_gone", "dismiss", "act"):
            setattr(n, name, types.MethodType(getattr(notifications.Notifications, name), n))
        d = types.SimpleNamespace(notifications=n, _clip_told=0, bar=types.SimpleNamespace(toggle_popup=opened.append))
        surfaces.Desktop._clip_arrived(d, "text", "mini")
        surfaces.Desktop._clip_arrived(d, "image", "")
        self.assertEqual([(t["app"], t["summary"], t["body"]) for t in up], [("Clipboard", "Copied from another computer", "Picture, ready to paste")])
        self.assertEqual(n.items, [])
        self.assertFalse(notifications.Notifications.can_open(n, up[0]))
        n.act(up[0]["id"], "default")
        self.assertEqual((opened, up), (["clipboard"], []))


if __name__ == "__main__":
    unittest.main()
