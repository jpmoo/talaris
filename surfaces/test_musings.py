#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""A document in a program, for Morgan's Musings (musings.py): which one, how long in front, and never when it is off."""

import json
import os
import sys
import tempfile
import time
import types
import unittest

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from PySide6.QtCore import QCoreApplication, QObject, Signal  # noqa: E402

import musings  # noqa: E402

app = QCoreApplication.instance() or QCoreApplication([])
NS = types.SimpleNamespace
CRAFT = {"class": musings.WORDCRAFT, "pid": os.getpid(), "address": "0x1"}


class Events(QObject):
    windows = Signal()


class Desk(QObject):
    def __init__(self):
        super().__init__()
        self.config = {"musings": {"enabled": True, "documents": True}}
        self.events, self.project = Events(), {"id": "p1"}
        self.apps = NS(lookup=lambda _c: {"id": "x", "name": "WordCraft"})
        self.told = 0
        self.bar = NS(live=NS(read_musings=self._tell))
        self.sharing = NS(on=False)
        self.notifications = NS(sharing=self.sharing)

    def _tell(self):
        self.told += 1


class Documents(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = tmp.name
        self.was = musings.RECOVERY, musings.core.call
        musings.RECOVERY = os.path.join(tmp.name, "recovery")
        self.sent = []
        musings.core.call = lambda _m, _p, body, timeout=0: (self.sent.append(json.loads(body)), (200, '{"made": true}'))[1]
        self.addCleanup(lambda: (setattr(musings, "RECOVERY", self.was[0]), setattr(musings.core, "call", self.was[1])))

    def draft(self, name, *said, held=True):
        d = os.path.join(musings.RECOVERY, name)
        os.makedirs(d, exist_ok=True)
        n = len([f for f in os.listdir(d) if f.startswith("snap")]) + 1
        with open(os.path.join(d, f"snapshot-{n:020d}.json"), "w") as f:
            json.dump({"info": {"name": "Untitled draft"}, "document": {"body": [{"kind": "para", "text": t, "runs": []} for t in said]
                       + [{"kind": "table", "rows": [{"cells": [{"body": [{"kind": "para", "text": "In a table"}]}]}]}]}}, f)
        if held and n == 1:
            lock = open(os.path.join(d, "owner.lock"), "w")
            self.addCleanup(lock.close)

    def test_a_draft_is_the_one_its_own_wordcraft_holds(self):
        self.draft("old", "Left by another", held=False)
        self.draft("mine", "First")
        self.draft("mine", "Second")
        got = musings.in_front({**CRAFT, "title": "Document1 \u2022 - WordCraft"}, {})
        self.assertEqual((got["doc"], got["title"]), ("draft:wordcraft/mine", "Document1"))
        self.assertEqual(musings.draft_text(got["path"]), "Second\nIn a table")
        self.assertIsNone(musings.in_front({**CRAFT, "title": "WordCraft"}, {}))
        self.draft("other", "Another")
        self.assertIsNone(musings.in_front({**CRAFT, "title": "Document2 - WordCraft"}, {}), "either of two")

    def test_a_file_by_its_whole_name(self):
        found = {"kind": "file", "target": "/home/x/Budget.odt", "name": "Budget.odt"}
        was, musings.docs._file_in = musings.docs._file_in, lambda _t, _p: dict(found)
        self.addCleanup(lambda: setattr(musings.docs, "_file_in", was))
        w = lambda title, cls="soffice": {"class": cls, "title": title, "pid": 1}  # noqa: E731
        self.assertEqual(musings.in_front(w("Budget.odt - LibreOffice Writer"), {}), {"doc": "/home/x/Budget.odt"})
        self.assertIsNone(musings.in_front(w("Budget talk"), {}))
        self.assertIsNone(musings.in_front(w("Budget.odt", "firefox"), {}), "the browser has its own")
        found.update(target="/home/x/id.key", name="id.key")
        self.assertIsNone(musings.in_front(w("id.key"), {}))

    def test_read_once_settled_and_again_when_changed(self):
        self.draft("mine", "Hello there")
        desk = Desk()
        m = musings.Musings(desk)
        front = {**CRAFT, "title": "Document1 - WordCraft"}
        m.window = lambda: front

        def pass_(seconds):
            for _ in range(seconds // musings.STEP_S):
                m.step()
            until = time.monotonic() + 2
            while m._busy and time.monotonic() < until:
                time.sleep(0.005)
            app.processEvents()
        m.look()
        pass_(40)
        front = {"class": "ghostty", "title": "sh", "address": "0x2", "pid": 1}
        m.look()
        pass_(30)
        self.assertEqual(self.sent, [], "not settled yet")
        front = {**CRAFT, "title": "Document1 \u2022 - WordCraft"}
        m.look()
        pass_(5)
        self.assertEqual([(s["doc"], s["text"], s["project"]) for s in self.sent], [("draft:wordcraft/mine", "Hello there\nIn a table", "p1")])
        self.assertEqual(desk.told, 1)
        pass_(120)
        self.assertEqual(len(self.sent), 1, "the same words")
        self.draft("mine", "Hello again")
        pass_(120)
        self.assertEqual(self.sent[-1]["text"], "Hello again\nIn a table")
        self.draft("mine", "While sharing")
        desk.sharing.on = True
        pass_(600)
        self.assertEqual(len(self.sent), 2)
        desk.sharing.on = False
        desk.config["musings"]["documents"] = False
        self.assertFalse(m.on())


if __name__ == "__main__":
    unittest.main()
