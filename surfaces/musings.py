# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
What is in front that is not a page, for Morgan's Musings (docs/MUSINGS.md): a document in a program, once it has been
in front as long as a page would be (followers.SETTLED_S), sent to the core to be matched to your tasks. Off until
turned on, by its own switch, and only while pages are read too (`followers.reads`: never while the screen is shared).

**A file**, where the window's title says its whole name: read by the core, as last saved. **A draft never saved, in
WordCraft**: from the copy WordCraft keeps of it in case it stops (`~/.config/wordcraft/recovery`), some seconds behind
what is on the screen. That folder says whose it is by the lock WordCraft holds open in it. Nothing is asked of the
program, no key is seen, and no picture is taken.
"""

from __future__ import annotations

import json
import os
import re
import threading

from PySide6.QtCore import QObject, QTimer, Signal

import core
import docs
import followers
import hypr
from views import log

#: Read again this often, in seconds, while it stays in front and its words change; as long away, and it starts over.
AGAIN_S, AWAY_S = 120, 60
STEP_S = 5
#: What is written in, by its name (the core's fileForm).
WRITTEN = re.compile(r"\.(odt|docx?|rtf|md|markdown|txt|pdf|tex|ods|xlsx?|csv|odp|pptx?)$", re.I)
WORDCRAFT = "ai.storyteller.wordcraft"
RECOVERY = os.path.join(os.path.expanduser("~"), ".config", "wordcraft", "recovery")


def words_of(blocks: object) -> list[str]:
    """Every paragraph in WordCraft's own form of a document, those in tables with the rest."""
    if isinstance(blocks, list):
        return [t for b in blocks for t in words_of(b)]
    if not isinstance(blocks, dict):
        return []
    if isinstance(blocks.get("text"), str):
        return [blocks["text"]]
    return [t for v in blocks.values() if isinstance(v, (list, dict)) for t in words_of(v)]


def draft_of(pid: int, title: str) -> dict | None:
    """The unsaved document a WordCraft window shows, `{doc, path, title}`; None where it is not one, or could be either of two."""
    if not re.match(r"Document\s?\d+\b", title):
        return None
    held = set()
    try:
        fds = os.listdir(f"/proc/{pid}/fd")
    except OSError:
        return None
    for fd in fds:
        try:
            held.add(os.readlink(f"/proc/{pid}/fd/{fd}"))
        except OSError:
            continue  # closed since
    mine = [os.path.dirname(p) for p in held if p.startswith(RECOVERY + "/") and p.endswith("/owner.lock")]
    # The latest of each: numbered, so the last by name.
    kept = [max((os.path.join(d, f) for f in os.listdir(d) if f.startswith("snapshot-") and f.endswith(".json")), default="") for d in mine if os.path.isdir(d)]
    kept = [p for p in kept if p]
    return {"doc": f"draft:wordcraft/{os.path.basename(os.path.dirname(kept[0]))}", "path": kept[0], "title": re.match(r"Document\s?\d+", title)[0]} if len(kept) == 1 else None


def draft_text(path: str) -> str:
    with open(path, encoding="utf-8") as f:
        return "\n".join(words_of(json.load(f).get("document", {}).get("body")))


def in_front(window: dict, app: dict) -> dict | None:
    """The document a window shows, `{doc}`, with the `path` of its words where it is a draft; None for anything else."""
    title, cls = window.get("title", ""), window.get("class", "")
    if not title or docs._family(app, cls):
        return None
    if cls == WORDCRAFT and (draft := draft_of(int(window.get("pid") or 0), title)):
        return draft
    found = docs._file_in(title, int(window.get("pid") or 0))
    # By its whole name: "Budget" in a title may be anything.
    if not found or found["name"] not in title or not WRITTEN.search(found["name"]):
        return None
    return {"doc": found["target"]}


class Musings(QObject):
    _made = Signal()

    def __init__(self, desktop) -> None:
        super().__init__(desktop)
        self.desktop = desktop
        self.front: dict | None = None  # what is in front now
        self.at = ""  # the document being counted, and for how long; how long since it was in front
        self.for_s = self.away_s = 0
        self.due = followers.SETTLED_S
        self.sent: object = None
        self._was: tuple = ()
        self._busy = False
        self._soon = QTimer(self)
        self._soon.setSingleShot(True)
        self._soon.setInterval(500)
        self._soon.timeout.connect(self.look)
        self._step = QTimer(self)
        self._step.setInterval(STEP_S * 1000)
        self._step.timeout.connect(self.step)
        self._made.connect(lambda: desktop.bar.live.read_musings())
        desktop.events.windows.connect(lambda: self._soon.start() if self.on() and not self._soon.isActive() else None)

    def on(self) -> bool:
        return self.desktop.config.get("musings", {}).get("documents") is True and followers.reads(self.desktop) > 0

    def window(self) -> dict:
        try:
            return json.loads(hypr.ask("j/activewindow") or "{}")
        except (OSError, ValueError):
            return {}

    def look(self) -> None:
        """What is in front now. Asked of the files only when the window or its title is another."""
        w = self.window()
        now = (w.get("address"), w.get("title"))
        if now == self._was and self.front:
            return
        self._was = now
        self.front = in_front(w, self.desktop.apps.lookup(w.get("class", "")) or {}) if w.get("class") else None
        if self.front:
            self.front["app"] = (self.desktop.apps.lookup(w["class"]) or {}).get("name") or w["class"]
            if self.front["doc"] != self.at:
                self.at, self.for_s, self.due, self.sent = self.front["doc"], 0, followers.SETTLED_S, None
            self.away_s = 0
            if not self._step.isActive():
                self._step.start()

    def step(self) -> None:
        """Counted only while there is one in front, or lately was."""
        if not self.on():
            self.front, self.at, self._was = None, "", ()
            self._step.stop()
            return
        if not self.front:
            self.away_s += STEP_S
            if self.away_s >= AWAY_S:
                self.at = ""
                self._step.stop()
            return
        self.for_s += STEP_S
        if self.for_s >= self.due and not self._busy:
            self.for_s, self.due = 0, AGAIN_S
            self.read()

    def read(self) -> None:
        front, project = dict(self.front or {}), self.desktop.project.get("id", "")
        self._busy = True

        def run() -> None:
            try:
                body = {"doc": front["doc"], "app": front["app"], "project": project, "title": front.get("title", "")}
                if "path" in front:
                    # A later copy may have taken this one's place since.
                    folder = os.path.dirname(front["path"])
                    body["text"] = draft_text(max(os.path.join(folder, f) for f in os.listdir(folder) if f.startswith("snapshot-") and f.endswith(".json")))
                    now: object = hash(body["text"])
                else:
                    now = os.stat(front["doc"]).st_mtime_ns
                if now == self.sent:
                    return
                self.sent = now
                status, text = core.call("POST", "/musings/looked", json.dumps(body), timeout=300)
                if status < 400 and json.loads(text).get("made"):
                    self._made.emit()
            except (OSError, ValueError) as e:
                # Never its name in the log.
                log(f"musings: a document not read ({type(e).__name__})")
            finally:
                self._busy = False
        threading.Thread(target=run, daemon=True).start()
