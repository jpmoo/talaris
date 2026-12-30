#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""A document in a program, for Morgan's Musings (musings.py): which one, how long in front, and never when it is off."""

import json
import os
import subprocess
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
        self.panels = []
        self.marked = 0
        self.bar = NS(live=NS(read_musings=self._tell, pictured=self._mark))
        self.sharing = NS(on=False)
        self.notifications = NS(sharing=self.sharing)

    def overlays(self):
        return self.panels

    def _tell(self):
        self.told += 1

    def _mark(self):
        self.marked += 1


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
        w = lambda title, cls="okular": {"class": cls, "title": title, "pid": 1}  # noqa: E731
        self.assertEqual(musings.in_front(w("Budget.odt - Okular"), {}), {"doc": "/home/x/Budget.odt"})
        self.assertEqual(musings.in_front(w("Budget talk"), {"name": "Okular"})["doc"], "title:Okular/Budget talk", "a file by its whole name; else the title alone")
        self.assertIsNone(musings.in_front(w("Budget.odt", "firefox"), {}), "the browser has its own")
        found.update(target="/home/x/id.key", name="id.key")
        self.assertTrue(musings.in_front(w("id.key"), {})["bare"], "its words never read")

    def test_a_panel_is_read_and_tasks_is_not(self):
        desk = Desk()
        m = musings.Musings(desk)
        says = {"news": {"text": "Ferries stopped"}, "tasks": {"text": "All of them"}, "writing": {"doc": "page:p/Ferry"}, "canvas": {"doc": ""}}

        def panel(name):
            page = NS(runJavaScript=lambda _js, _w, got: got(json.dumps(says[name])))
            return NS(NAME=name, TITLE=name.title(), up=True, windowed=False, window=None, view=NS(page=lambda: page))
        for name in says:
            desk.panels = [panel(name)]
            for _ in range(musings.followers.SETTLED_S // musings.STEP_S):
                m.step()
        until = time.monotonic() + 1
        while len(self.sent) < 2 and time.monotonic() < until:
            time.sleep(0.005)
        self.assertEqual(sorted((s["doc"], s.get("text", ""), s["app"]) for s in self.sent), [("page:p/Ferry", "", "Writing"), ("panel:news", "Ferries stopped", "Talaris")])
        desk.panels = [NS(NAME="news", TITLE="News", up=False, windowed=True, window=NS(windowTitle=lambda: "News"), view=None)]
        m._was, m._ours = ("0x3", "News"), False
        self.assertIsNone(m.panel(), "another program's window called News")
        m._ours = True
        self.assertEqual(m.panel()["doc"], "panel:news")

    def test_a_days_page_by_the_part_written_in(self):
        desk = Desk()
        m = musings.Musings(desk)
        page = NS(runJavaScript=lambda _js, _w, got: got('{"doc": "page:h/Daily/2026-12-30", "text": "Ask Dana about slip fees"}'))
        desk.workspaces = {"writing": NS(TITLE="Notes", up=True, windowed=False, window=None, view=NS(page=lambda: page))}
        desk.workspaces["writing"].up = False  # put away before it was due
        m.note, m.note_from, m.note_last = "page:h/Daily/2026-12-30", 1.0, 30.0
        m.read_note()
        until = time.monotonic() + 1
        while not self.sent and time.monotonic() < until:
            time.sleep(0.005)
        self.assertEqual([(s["doc"], s["text"], s["app"]) for s in self.sent], [("page:h/Daily/2026-12-30", "Ask Dana about slip fees", "Notes")])

    def test_any_other_program_by_its_title(self):
        t = musings.titled
        self.assertEqual(t("Harbor poster.png \u2022 - PhotoCraft", "PhotoCraft", "ai.storyteller.photocraft")["doc"], "title:PhotoCraft/Harbor poster.png")
        for title, app_, cls in (("PhotoCraft", "PhotoCraft", "x"), ("Untitled 2", "Paint", "x"), ("Document1 \u2022", "Paint", "x"), ("vim plan.md", "Ghostty", "com.mitchellh.ghostty"),
                                 ("Harbor bank", "1Password", "1password"), ("Claude", "Claude", "com.anthropic.Claude"), ("Crossing plan", "Notes", "talaris")):
            self.assertIsNone(t(title, app_, cls), title)

    def test_a_program_by_what_you_say_it_is_for(self):
        desk = Desk()
        desk.apps = NS(lookup=lambda c: {"id": c, "name": "1Password" if c == "1password" else "Artisan"})
        m = musings.Musings(desk)

        def front(title, cls="artisan"):
            m._was, m.window = (), lambda: {"address": "0x9", "class": cls, "title": title, "pid": 1}
            m.look()
            return m.front
        self.assertIsNone(front("Artisan"), "a title that says nothing")
        desk.config["musings"]["keywords"] = ["artisan: coffee, roasting", "1Password: coffee"]
        self.assertEqual(front("Artisan"), {"doc": "title:Artisan/Artisan", "title": "Artisan", "app": "Artisan", "bare": True, "keywords": "coffee, roasting"})
        self.assertEqual((front("Ethiopia 12 - Artisan")["title"], m.front["keywords"]), ("Ethiopia 12", "coffee, roasting"))
        self.assertIsNone(front("Vault", "1password"), "never, whatever is said of it")
        front("Artisan")
        m.read(m.front)
        until = time.monotonic() + 1
        while not self.sent and time.monotonic() < until:
            time.sleep(0.005)
        self.assertEqual((self.sent[0]["doc"], self.sent[0]["keywords"]), ("title:Artisan/Artisan", "coffee, roasting"))

    def test_by_picture_only_where_asked_and_never_over_a_window_or_in_a_meeting(self):
        desk = Desk()
        desk.listener, desk.apps = NS(up=False), NS(lookup=lambda _c: {"id": "x", "name": "Obsidian"})
        m = musings.Musings(desk)
        window = {"address": "0x9", "class": "obsidian", "title": "Harbor plan - Obsidian", "pid": 1, "at": [0, 0], "size": [800, 600]}
        m.window = lambda: window
        over, vault, shots = ["talaris-bar", "talaris-corner-top-left"], [200, '{"encryptedProjects": []}'], []
        ask, locked, pic, call = musings.hypr.ask, musings.machine.locked, musings.pictured, musings.core.call
        self.addCleanup(lambda: (setattr(musings.hypr, "ask", ask), setattr(musings.machine, "locked", locked), setattr(musings, "pictured", pic)))
        musings.hypr.ask = lambda _q: json.dumps({"eDP-1": {"levels": {"1": [{"namespace": "talaris-desk"}], "2": [{"namespace": n} for n in over]}}})
        musings.machine.locked = lambda: False
        musings.pictured = lambda w: (shots.append(w["address"]), "What the harbor needs")[1]
        musings.core.call = lambda how, path, *a, **k: tuple(vault) if path == "/vault" else call(how, path, *a, **k)

        def read():
            m._was, m.sent = (), None
            m.look()
            before = len(self.sent)
            m.read(m.front)
            until = time.monotonic() + 1
            while (m._busy or len(self.sent) == before) and time.monotonic() < until:
                time.sleep(0.005)
            return self.sent[-1]["doc"], self.sent[-1].get("text"), len(shots)
        titled = "title:Obsidian/Harbor plan"
        self.assertEqual(read(), (titled, None, 0), "off")
        desk.config["musings"].update(pictures=True, pictureApps=["Slack"])
        self.assertEqual(read(), (titled, None, 0), "not one named")
        desk.config["musings"]["pictureApps"] = ["obsidian"]
        self.assertEqual(read(), ("draft:picture/Obsidian/Harbor plan", "What the harbor needs", 1))
        app.processEvents()
        self.assertEqual(desk.marked, 1, "and said on the pill")
        over.append("talaris-notify")
        self.assertEqual(read(), (titled, None, 1), "something over it")
        over.pop()
        desk.listener.up = True
        self.assertEqual(read(), (titled, None, 1), "in a meeting")
        desk.listener.up = False
        vault[1] = '{"encryptedProjects": ["p1"]}'
        self.assertEqual(read(), (titled, None, 1), "in an encrypted project")
        vault[:] = [500, ""]
        self.assertEqual(read(), (titled, None, 1), "not known whether it is")
        vault[:] = [200, '{"encryptedProjects": []}']
        self.assertEqual(read()[2], 2)

    def test_a_pictures_words_and_nothing_on_the_disk(self):
        import shutil
        if not shutil.which("tesseract"):
            self.skipTest("no tesseract")
        os.makedirs(os.path.join(self.dir, "bin"))
        draw = """
import sys
from PySide6.QtGui import QFont, QGuiApplication, QImage, QPainter
app = QGuiApplication([])
img = QImage(900, 300, QImage.Format.Format_RGB32)
img.fill(0xFFFFFFFF)
p = QPainter(img)
p.setPen(0)
p.setFont(QFont("DejaVu Sans", 26))
p.drawText(40, 90, "The ferry slip needs new pilings")
p.drawText(40, 180, "12 x 4")
p.end()
img.save(sys.argv[1], "PPM")
"""
        subprocess.run([sys.executable, "-c", draw, os.path.join(self.dir, "page.ppm")], env={**os.environ, "QT_QPA_PLATFORM": "offscreen"}, check=True, timeout=30)
        fake = os.path.join(self.dir, "bin", "grim")
        with open(fake, "w") as f:
            f.write(f'#!/bin/sh\necho "$@" > "{self.dir}/asked"\ncat "{self.dir}/page.ppm"\n')
        os.chmod(fake, 0o755)
        was = os.environ["PATH"]
        os.environ["PATH"] = f"{self.dir}/bin:{was}"
        self.addCleanup(lambda: os.environ.__setitem__("PATH", was))
        self.assertEqual(musings.pictured({"at": [5, 6], "size": [900, 300]}), "The ferry slip needs new pilings")
        with open(f"{self.dir}/asked") as f:
            self.assertEqual(f.read().strip(), "-t ppm -g 5,6 900x300 -", "that window alone, to nowhere but here")

    def test_libreoffice_as_it_is_on_the_screen(self):
        was, musings.docs._file_in = musings.docs._file_in, lambda _t, _p: None
        self.addCleanup(lambda: setattr(musings.docs, "_file_in", was))
        w = lambda title: {"class": "libreoffice-calc", "title": title, "pid": os.getpid()}  # noqa: E731
        got = musings.in_front(w("Untitled 1 \u2014 LibreOffice Calc"), {})
        self.assertRegex(got["doc"], r"^draft:libreoffice/\d+-\d+/Untitled 1\.ods$")
        self.assertEqual((got["title"], got["app"], got["ask"]), ("Untitled 1", "LibreOffice Calc", [str(os.getpid()), "Untitled 1 \u2014 LibreOffice Calc"]))
        self.assertIsNone(musings.in_front(w("LibreOffice"), {}))
        musings.docs._file_in = lambda _t, _p: {"target": "/home/x/Fees.ods", "name": "Fees.ods"}
        self.assertEqual(musings.in_front(w("Fees.ods \u2014 LibreOffice Calc"), {})["doc"], "/home/x/Fees.ods")

    def test_a_note_written_in_and_not_touched_once(self):
        desk = Desk()
        m = musings.Musings(desk)
        now = [100.0]
        was, musings.time.monotonic = musings.time.monotonic, lambda: now[0]
        self.addCleanup(lambda: setattr(musings.time, "monotonic", was))

        def fire():
            m._note_due.stop()
            m.read_note()
            until = was() + 0.3
            while was() < until and not self.sent:
                time.sleep(0.005)
        was_call, musings.core.local_call = musings.core.local_call, lambda *_a: (200, '{"ok": true}')
        self.addCleanup(lambda: setattr(musings.core, "local_call", was_call))
        save = lambda by: musings.core.ask_core(musings.re.compile("^/projects/"), "PUT", "/projects/p/page?path=Review", "x", lambda *_a: None, start=lambda run: run(), by=by)  # noqa: E731
        save("ReviewBridge")
        self.assertEqual(m.note, "", "another panel's own page")
        save("DrawerBridge")
        self.assertEqual(m.note, "page:p/Review")
        m._note_due.stop()
        m.note = ""
        musings.core.told_writing("PUT", "/projects/p/page/star?path=A", 200, "{}")
        self.assertEqual(m.note, "", "a star is not writing")
        musings.core.told_writing("PUT", "/projects/p/page?path=Plans%2FFerry", 200, '{"ok": true}')
        self.assertEqual(m._note_due.interval(), 5000, "at the first pause")
        fire()
        self.assertEqual(self.sent, [], "touched once")
        musings.core.told_writing("PUT", "/projects/p/page?path=Plans%2FFerry", 200, '{"ok": true}')
        now[0] += 18
        musings.core.told_writing("PUT", "/projects/p/page?path=Plans%2FFerry", 200, '{"ok": true}')
        self.assertEqual(m._note_due.interval(), 2000, "no pause: before long all the same")
        fire()
        self.assertEqual([(s["doc"], s["app"]) for s in self.sent], [("page:p/Plans/Ferry", "Notes")])
        now[0] += 10
        musings.core.told_writing("PUT", "/projects/p/page?path=Plans%2FFerry", 200, '{"ok": true, "path": "Plans/Ferry"}')
        self.assertEqual(m._note_due.interval(), 20_000, "half a minute after the last")
        fire()
        until = was() + 0.5
        while len(self.sent) < 2 and was() < until:
            time.sleep(0.005)
        self.assertEqual(len(self.sent), 2, "a word more, in the one being written")
        musings.core.told_writing("PUT", "/projects/p/canvases/cv_1", 200, "{}")
        self.assertEqual(m.note, "canvas:p/cv_1")
        m._note_due.stop()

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
        pass_(15)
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
