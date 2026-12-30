# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
What is in front that is not a web page, for Morgan's Musings (docs/MUSINGS.md): a document in a program, once it has been
in front as long as a page would be (followers.SETTLED_S), sent to the core to be matched to your tasks. Off until
turned on, by its own switch, and only while pages are read too (`followers.reads`: never while the screen is shared).

**A file**, where the window's title says its whole name: read by the core, as last saved. **A draft never saved, in
WordCraft**: from the copy WordCraft keeps of it in case it stops (`~/.config/wordcraft/recovery`), some seconds behind
what is on the screen. That folder says whose it is by the lock WordCraft holds open in it. **Anything in LibreOffice**,
saved or not: as it is on the screen, from the accessibility service (onscreen.py).

**A note or a canvas of Talaris's**, as you write in it: it is saved as you go, so writing is what is counted, not what is
in front (a panel is never the window in front). Of a day's page, only the part last written in (ui/passage.js). Written in for a while, not touched once: a box ticked is not writing.

**Any other program**: its window's title and its name, and nothing more; never a browser's (it has its own way), a
terminal's or a password manager's.

**Every panel and window of Talaris's own** but Tasks (which is the list itself): what it says, asked of its page. The
core leaves out any task it only lists. Settings, the launcher and the clipboard are none of these, and never read:
keys and codes are shown there.

**A picture**, last of all and off until turned on: of that one window, and only of the programs you name, where nothing
but a title can be had. Read here (Tesseract) and let go of at once, never on the disk; not while a meeting is listened
to, the screen is shared or anything is over the window.

No key is seen.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import threading
import time

from PySide6.QtCore import QObject, QTimer, Signal

import core
import docs
import followers
import hypr
import machine
from views import log

#: Read again this often, in seconds, while it stays in front and its words change; as long away, and it starts over.
AGAIN_S, AWAY_S = 120, 60
STEP_S = 5
#: Talaris's own never read: the tasks themselves, and the screenshot's, which has no words.
UNREAD = ("tasks", "shot")
#: Asked of a panel's page: what is open in it, where it is a note or a canvas; else what it says.
SAYS_JS = """JSON.stringify(window.talarisOpen ? window.talarisOpen()
  : {text: (document.querySelector("[data-arrives]") || document.body).innerText.slice(0, 20000)})"""
#: A day's page, among the notes.
DAY = re.compile(r"^page:[^/]+/Daily(/|$)")
#: A note is read once the writing pauses this long, or has gone on this long; and no sooner than this after it last was.
PAUSE_S, WRITING_S, GAP_S = 5, 20, 30
#: It is being written in once it has been saved this long after it first was: a box ticked is saved once.
WRITTEN_S = 2
#: Talaris's own that are beside a window or see-through, never over it: any other is.
BESIDE = ("talaris-bar", "talaris-dock", "talaris-edge-bar", "talaris-edge-dock", "talaris-dim", "talaris-winfx",
          *(f"talaris-corner-{y}-{x}" for y in ("top", "bottom") for x in ("left", "right")))
OFFICE = re.compile(r"^(?P<name>.+?) [—–-] (?P<app>LibreOffice (?P<kind>Writer|Calc|Impress))$")
#: Titles never used: terminals (a command is not a document), password managers, and Talaris's own windows.
NEVER = re.compile(r"ghostty|kitty|foot|alacritty|terminal|console|konsole|ptyxis|wezterm|xterm|1password|keepass|bitwarden|enpass|dashlane|lastpass|seahorse|secrets|talaris", re.I)
#: A title that names nothing: a document not named yet.
NAMELESS = re.compile(r"(untitled|unnamed|document|new|blank|home|loading|settings|preferences)[\s\d._-]*(document|file|image|page|tab)?[\s\d._-]*(\.\w+)?", re.I)
ONSCREEN = os.path.join(os.path.dirname(os.path.abspath(__file__)), "onscreen.py")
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


def office_of(pid: int, title: str) -> dict | None:
    """The document a LibreOffice window shows, `{doc, app, ask}`; `ask`, what onscreen.py is asked. None for its other windows."""
    m = OFFICE.match(title)
    if not m:
        return None
    ask = {"app": m["app"], "ask": [str(pid), title]}
    found = docs._file_in(title, pid)
    if found and found["name"] in title and WRITTEN.search(found["name"]):
        return {"doc": found["target"], **ask}
    try:
        with open(f"/proc/{pid}/stat", encoding="utf-8") as f:
            began = f.read().rsplit(")", 1)[1].split()[19]
    except (OSError, IndexError):
        return None
    # "Untitled 1" is another document each time LibreOffice is started.
    end = {"Calc": ".ods", "Impress": ".odp"}.get(m["kind"], "")
    return {"doc": f"draft:libreoffice/{pid}-{began}/{m['name']}{end}", "title": m["name"], **ask}


def onscreen(ask: list[str]) -> str:
    try:
        return subprocess.run([sys.executable, ONSCREEN, *ask], capture_output=True, text=True, timeout=15).stdout.strip()
    except (OSError, subprocess.TimeoutExpired):
        return ""


def titled(title: str, app: str, cls: str) -> dict | None:
    """A window by its title alone, the program's name and the mark of a change left out of it; None where that says nothing."""
    if NEVER.search(cls) or NEVER.search(app):
        return None
    same = lambda a, b: re.sub(r"\W", "", a).lower() == re.sub(r"\W", "", b).lower()  # noqa: E731
    parts = [p.strip(" \u2022*\u25cf") for p in re.split(r"\s[\u2014\u2013|-]\s", title)]
    name = " - ".join(p for p in parts if p and not same(p, app) and not same(p, cls.rsplit(".", 1)[-1]))
    if len(name) < 4 or NAMELESS.fullmatch(name):
        return None
    return {"doc": f"title:{app}/{name}", "title": name, "app": app, "bare": True}


def keywords(config: dict, app: str) -> str:
    """What you say a program is for: the words after its name, in `musings.keywords`."""
    for line in config.get("musings", {}).get("keywords", []):
        name, _, says = line.partition(":")
        if name.strip().casefold() == app.strip().casefold():
            return says.strip()
    return ""


def in_front(window: dict, app: dict) -> dict | None:
    """The document a window shows, `{doc}`, with the `path` of its words where it is a draft; else its title alone."""
    title, cls = window.get("title", ""), window.get("class", "")
    if not title or docs._family(app, cls):
        return None
    if cls == WORDCRAFT and (draft := draft_of(int(window.get("pid") or 0), title)):
        return draft
    if "libreoffice" in cls.lower() or cls.lower().startswith("soffice"):
        return office_of(int(window.get("pid") or 0), title)
    if cls == WORDCRAFT and re.match(r"Document\s?\d+\b", title):
        return None
    found = docs._file_in(title, int(window.get("pid") or 0))
    # By its whole name: "Budget" in a title may be anything.
    if not found or found["name"] not in title or not WRITTEN.search(found["name"]):
        return titled(title, app.get("name") or cls, cls)
    return {"doc": found["target"]}


def pictured(window: dict) -> str:
    """What a window says, read from a picture of where it is on the screen; the picture is in memory alone, and gone with this."""
    (x, y), (w, h) = window["at"], window["size"]
    shot = subprocess.run(["grim", "-t", "ppm", "-g", f"{x},{y} {w}x{h}", "-"], capture_output=True, timeout=10).stdout
    if not shot:
        return ""
    read = subprocess.run(["nice", "tesseract", "stdin", "stdout"], input=shot, capture_output=True, timeout=40, env={**os.environ, "OMP_THREAD_LIMIT": "2"})
    # What it takes for words in a toolbar and an icon is not: a line with a word of some length in it.
    lines = [t.strip() for t in read.stdout.decode("utf-8", "replace").splitlines()]
    return "\n".join(t for t in lines if re.search(r"[^\W\d_]{3,}", t))


class Musings(QObject):
    _made = Signal()
    _pictured = Signal()

    def __init__(self, desktop) -> None:
        super().__init__(desktop)
        self.desktop = desktop
        self.front: dict | None = None  # the window in front, where it is something to read
        self.at = ""  # the document being counted, and for how long; how long since it was in front
        self.for_s = self.away_s = 0
        self.due = followers.SETTLED_S
        self.sent: object = None
        self._was: tuple = ()
        self._ours = False  # the window in front is Talaris's own
        self._busy = False
        self._soon = QTimer(self)
        self._soon.setSingleShot(True)
        self._soon.setInterval(500)
        self._soon.timeout.connect(self.look)
        self._step = QTimer(self)
        self._step.setInterval(STEP_S * 1000)
        self._step.timeout.connect(self.step)
        self._made.connect(lambda: desktop.bar.live.read_musings())
        self._pictured.connect(lambda: desktop.bar.live.pictured())
        #: The note or canvas being written in: which, since when, and when it is next read.
        self.note, self.note_from, self.note_last = "", 0.0, 0.0
        self.note_read = ""  # the one last read: a word more in it is enough to read it again
        self.note_read_at = 0.0
        self._note_due = QTimer(self)
        self._note_due.setSingleShot(True)
        self._note_due.timeout.connect(self.read_note)
        core.written.writing.connect(self.writing)
        desktop.events.windows.connect(lambda: self._soon.start() if self.on() and not self._soon.isActive() else None)
        # A panel comes and goes with no window event: looked for at each step.
        self._step.start()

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
        self._ours = w.get("pid") == os.getpid()
        self.front = in_front(w, self.desktop.apps.lookup(w.get("class", "")) or {}) if w.get("class") else None
        if w.get("class") and not self._ours:
            name = (self.desktop.apps.lookup(w["class"]) or {}).get("name") or w["class"]
            says = keywords(self.desktop.config, name)
            if says and not self.front and not NEVER.search(w["class"]) and not NEVER.search(name):
                # A title that says nothing, but you have said what it is for.
                self.front = {"doc": f"title:{name}/{name}", "title": name, "app": name, "bare": True}
            if says and self.front:
                self.front["keywords"] = says
        if self.front:
            self.front["app"] = self.front.get("app") or (self.desktop.apps.lookup(w["class"]) or {}).get("name") or w["class"]
            on = self.desktop.config["musings"]
            if self.front.get("bare") and on.get("pictures") is True and self.front["app"].casefold() in {a.strip().casefold() for a in on.get("pictureApps", [])}:
                self.front = {"doc": f"draft:picture/{self.front['app']}/{self.front['title']}", "title": self.front["title"], "app": self.front["app"], "address": w.get("address"), "titled": self.front["doc"],
                              **({"keywords": self.front["keywords"]} if "keywords" in self.front else {})}

    def panel(self) -> dict | None:
        """Talaris's own that you are at: the panel out, which covers everything; else its window, where that is in front."""
        ours = self.desktop.overlays()
        address, title = self._was or (None, None)
        at = next((p for p in reversed(ours) if getattr(p, "up", False) and not getattr(p, "_aside", False)), None)
        view = at.view if at else None
        if not at and address and self._ours:
            at = next((p for p in ours if getattr(p, "windowed", False) and p.window is not None and p.window.windowTitle() == title), None)
            view = at.window if at else None
        if not at:
            return None
        return {"doc": f"panel:{at.NAME}", "title": at.TITLE, "app": "Talaris", "page": view, "unread": at.NAME in UNREAD}

    def clear(self, address: str) -> dict | None:
        """The window to take a picture of, if it is in front with nothing over it, and this is no time to be looking; else None."""
        w = self.window()
        listener = getattr(self.desktop, "listener", None)
        if w.get("address") != address or not self.on() or (listener and listener.up) or machine.locked():
            return None
        try:
            over = [x["namespace"] for m in json.loads(hypr.ask("j/layers") or "{}").values() for x in m["levels"].get("3", []) + m["levels"].get("2", [])]
        except (OSError, ValueError, KeyError, AttributeError):
            return None
        return None if any(n not in BESIDE for n in over) or self.sealed() else w

    def sealed(self) -> bool:
        """Whether the project you are in is an encrypted one; not known is as if it were."""
        try:
            status, text = core.call("GET", "/vault")
            return status >= 400 or self.desktop.project.get("id", "") in json.loads(text)["encryptedProjects"]
        except (OSError, ValueError, KeyError, TypeError):
            return True

    def step(self) -> None:
        """Counted only while there is one in front, or lately was."""
        if not self.on():
            self.front, self.at, self._was = None, "", ()
            return
        front = self.panel() or self.front
        if not front or front.get("unread"):
            self.away_s += STEP_S
            if self.away_s >= AWAY_S:
                self.at = ""
            return
        if front["doc"] != self.at:
            self.at, self.for_s, self.due, self.sent = front["doc"], 0, followers.SETTLED_S, None
        self.away_s = 0
        self.for_s += STEP_S
        if self.for_s >= self.due and not self._busy:
            self.for_s, self.due = 0, AGAIN_S
            if "page" in front:
                self.read_panel(front)
            else:
                self.read(front)

    def read_panel(self, front: dict) -> None:
        def got(text) -> None:
            try:
                said = json.loads(text or "{}")
            except ValueError:
                return
            if "doc" in said:
                # A list of notes, and none open: nothing to know it by.
                if said["doc"]:
                    self.send(lambda body: True, {"doc": said["doc"], "app": front["title"], **({"text": said["text"]} if said.get("text") else {})})
            elif said.get("text") and said["text"] != self.sent:
                self.sent = said["text"]
                self.send(lambda body: True, {"doc": front["doc"], "title": front["title"], "app": front["app"], "text": said["text"]})
        front["page"].page().runJavaScript(SAYS_JS, 0, got)

    # ------------------------------------------------------------ Talaris's own

    def writing(self, doc: str) -> None:
        """A note or a canvas saved, as it is a moment after each stroke: read at the first pause, or before long without one."""
        if not self.on():
            return
        now = time.monotonic()
        if doc != self.note or not self._note_due.isActive():
            self.note, self.note_from = doc, now
        # Again whenever there is more: what was read first may be half of it, and the panel gone before the rest.
        wait = min(PAUSE_S, max(0, self.note_from + WRITING_S - now))
        if doc == self.note_read:
            wait = max(wait, self.note_read_at + GAP_S - now)
        self._note_due.start(int(1000 * wait))
        self.note_last = now

    def read_note(self) -> None:
        if not self.on() or (self.note != self.note_read and self.note_last - self.note_from < WRITTEN_S):
            return
        self.note_read, self.note_read_at = self.note, time.monotonic()
        if DAY.search(self.note):
            # A day's page: only the part being written in, which its own page knows.
            p = self.desktop.workspaces["writing"]
            # Put away or not: its page still knows, and the date pill says what comes of it.
            self.read_panel({"page": p.window if p.windowed else p.view, "title": p.TITLE})
            return
        self.send(lambda body: True, {"doc": self.note, "app": "Canvas" if self.note.startswith("canvas:") else "Notes"})

    # ------------------------------------------------------------ told to the core

    def send(self, fill, body: dict, done=None) -> None:
        """On a thread of its own: `fill` puts in its words, or says there is nothing new to send."""
        body["project"] = self.desktop.project.get("id", "")
        body["also"] = followers.also(self.desktop)

        def run() -> None:
            try:
                if not fill(body):
                    return
                status, text = core.call("POST", "/musings/looked", json.dumps(body), timeout=300)
                if status < 400 and json.loads(text).get("made"):
                    self._made.emit()
            except (OSError, ValueError) as e:
                # Never its name in the log.
                log(f"musings: a document not read ({type(e).__name__})")
            finally:
                if done:
                    done()
        threading.Thread(target=run, daemon=True).start()

    def read(self, front: dict) -> None:
        front = dict(front)
        self._busy = True

        def fill(body: dict) -> bool:
            text = onscreen(front["ask"]) if "ask" in front else ""
            if "address" in front:
                w = self.clear(front["address"])
                text = pictured(w) if w else ""
                if w:
                    self._pictured.emit()
                if not text:
                    # No time for one, or no words in it: by its title, as any other.
                    body["doc"] = front["titled"]
                    return True
            if "path" in front:
                # A later copy may have taken this one's place since.
                folder = os.path.dirname(front["path"])
                text = draft_text(max(os.path.join(folder, f) for f in os.listdir(folder) if f.startswith("snapshot-") and f.endswith(".json")))
            if front.get("bare"):
                return True
            if not text and front["doc"].startswith("draft:"):
                return False
            now: object = hash(text) if text else os.stat(front["doc"]).st_mtime_ns
            if text:
                body["text"] = text
            if now == self.sent:
                return False
            self.sent = now
            return True

        def done() -> None:
            self._busy = False
        self.send(fill, {"doc": front["doc"], "app": front["app"], "title": front.get("title", ""), **({"keywords": front["keywords"]} if "keywords" in front else {})}, done)
