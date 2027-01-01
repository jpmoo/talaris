# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
Talaris's core, over its Unix socket — and the bridge a page uses to reach it.

**Pages reach the core through a `QWebChannel`, not through a URL scheme.**
Talaria carried request bodies through its scheme handler and found that
`QWebEngineUrlRequestJob.requestBody()` segfaults in this PySide6 build, so
every write rode in a header instead — and a header refuses anything outside
Latin-1, so every curly quote failed before it left the page. A channel call
is a plain function call with a string argument: no size limit, no encoding
games. The scheme only serves the pages' own files, which are all GETs.
"""

from __future__ import annotations

import subprocess

import spawn
import http.client
import json
import re
import os
import socket
import threading
import time
from urllib.parse import parse_qs, unquote, urlsplit

from PySide6.QtCore import QObject, QThreadPool, Signal, Slot

import hypr
from views import log

SOCKET = os.environ.get(
    "TALARIS_SOCKET",
    os.path.join(os.environ.get("XDG_RUNTIME_DIR", f"/run/user/{os.getuid()}"), "talaris.sock"),
)


class _UnixConnection(http.client.HTTPConnection):
    def __init__(self, timeout: float = 10) -> None:
        super().__init__("talaris", timeout=timeout)

    def connect(self) -> None:
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(self.timeout)
        self.sock.connect(SOCKET)


class _Written(QObject):
    """`tasks`: a task or another entity was written, by whichever page or panel. From any thread; heard on the listener's own."""
    tasks = Signal()
    #: A page or a canvas saved, by you: `page:<project>/<path>` or `canvas:<project>/<id>` (musings.py).
    writing = Signal(str)


written = _Written()


def call(method: str, path: str, body: str | None = None, timeout: float = 10) -> tuple[int, str]:
    conn = _UnixConnection(timeout)
    try:
        data = body.encode("utf-8") if body is not None else None
        conn.request(method, path, body=data, headers={"content-type": "application/json"} if data else {})
        res = conn.getresponse()
        return res.status, res.read().decode("utf-8", "replace")
    except OSError as e:
        return 503, json.dumps({"error": f"the core is not answering ({e.strerror or e})"})
    finally:
        conn.close()
        # A project made, renamed, archived or brought back, by whoever asked: the list held (`projects`) is old.
        if method.upper() != "GET" and path.startswith("/projects"):
            forget_projects()
        if method.upper() != "GET" and path.startswith(("/tasks", "/entities", "/musings/")):
            written.tasks.emit()


def ask_json(method: str, path: str, body: str | None = None, timeout: float = 10) -> tuple:
    """
    Anything asked of the core, its answer parsed: `(data, None)` for a 200
    with JSON in it, else `(None, why)` — the core's own words where it gave
    some, so a caller that says what went wrong can say it. Every reading of
    the core in this process goes through here (or `get_json`), so none of
    them is the one left without its `try`.
    """
    status, text = call(method, path, body, timeout=timeout)
    if status != 200:
        return None, (text or f"the core answered {status}")[:200]
    try:
        return json.loads(text), None
    except ValueError:
        return None, "the core's answer was cut short"


def get_json(path: str, fallback=None, timeout: float = 10):
    """A read from the core, parsed: `fallback` for anything but a 200 with JSON in it (`ask_json`, its reason dropped)."""
    data, why = ask_json("GET", path, timeout=timeout)
    return fallback if why else data


#: Every project, as the core last listed them, and when (`projects`).
_projects: tuple[float, list] = (0.0, [])
#: How long that list is good for. Short: it saves asking again within one
#: gesture (the dock naming each desktop, a change of project sliding in), not
#: for minutes; and any change of a project through this process forgets it.
PROJECTS_FOR_S = 5.0
#: The core not answering: the list in hand used, and the core not asked again for this long.
PROJECTS_SLOW_S = 30.0
_projects_slow = 0.0


def projects() -> list[dict]:
    """
    Every project (`GET /projects`), archived ones too — callers that list
    projects leave those out themselves. Each is a copy: one changed by a
    caller does not change the next caller's. [] when the core is away.
    """
    global _projects, _projects_slow
    at, held = _projects
    now = time.monotonic()
    if not held or (now - at > PROJECTS_FOR_S and now >= _projects_slow):
        # Asked on the screen's thread, mostly (the dock, a change of project): with a list in hand, the core is given
        # a moment only, and if it does not answer the list in hand stands, and the core is not asked again for a
        # while — a core stuck (a file on a stalled network drive) froze the whole desktop, ten seconds a call, until
        # a reboot (2026-12-01).
        got = get_json("/projects", None, timeout=1.5 if held else 10)
        fresh = [p for p in got if isinstance(p, dict)] if isinstance(got, list) else []
        if fresh:
            held = fresh
            _projects = (now, held)
            _projects_slow = 0.0
        elif held:
            _projects_slow = now + PROJECTS_SLOW_S
    return [dict(p) for p in held]


def forget_projects() -> None:
    global _projects
    _projects = (0.0, [])


#: Answers `/people/find?q=` — the calendar's address books, which live in this
#: process and not the core's — when the calendar has set it (surfaces.py).
find_people = None
#: Answers `/contacts/cards?q=&keys=&all=` — address-book cards, by search, by "book/uid" or all — likewise.
find_cards = None


def local_call(method: str, path: str, body: str | None, timeout: float | None = None) -> tuple[int, str]:
    """A page's call to the core, or the one question this process answers itself."""
    if method == "GET" and path.startswith("/contacts/cards?"):
        query = parse_qs(urlsplit(path).query)
        keys = [k for k in query.get("keys", [""])[0].split(",") if k]
        # `all=1`: every card in every address book, for People's review — slower, so given longer.
        if query.get("all", [""])[0] == "1":
            return 200, json.dumps(find_cards(everything=True, wait=20) if find_cards else [])
        return 200, json.dumps(find_cards(query.get("q", [""])[0], keys) if find_cards else [])
    if method == "GET" and path.startswith("/people/find?"):
        q = parse_qs(urlsplit(path).query).get("q", [""])[0]
        return 200, json.dumps(find_people(q) if find_people else [])
    return call(method, path, body, **({"timeout": timeout} if timeout else {}))


#: A path the core would read differently from how it is written — a dot
#: segment, an escaped dot or slash, a backslash, a doubled slash — is never
#: passed on: a filter that checks the written path could be walked past.
_REWRITTEN = re.compile(r"(^|/)\.{1,2}(/|$)|%2e|%2f|%5c|\\|//", re.IGNORECASE)


def route_ok(allowed, path: str) -> bool:
    """Whether a page may ask for this path: one of its routes (anchored), and nothing the core would rewrite."""
    if allowed is None or not isinstance(path, str) or not path.startswith("/"):
        return False
    where = path.split("?", 1)[0]
    return not _REWRITTEN.search(where) and bool(allowed.match(path))


def _in_thread(job) -> None:
    threading.Thread(target=job, daemon=True).start()


#: A page's or a canvas's words saved, and nothing else of it (its star, its order).
_WRITING = re.compile(r"^/projects/([^/?]+)/(?:page\?path=([^&]+)|canvases/([^/?]+))(?:&.*|\?.*)?$")


def told_writing(method: str, path: str, status: int, text: str) -> None:
    """A page of ours saved what you are writing: said, under the name it has now."""
    m = _WRITING.match(path) if method == "PUT" and status == 200 else None
    if not m:
        return
    if m[3]:
        written.writing.emit(f"canvas:{m[1]}/{m[3]}")
        return
    try:
        renamed = json.loads(text).get("path")
    except (ValueError, AttributeError):
        renamed = None
    written.writing.emit(f"page:{m[1]}/{renamed or unquote(m[2])}")


def ask_core(routes, method: str, path: str, body: str, answer, timeout: float | None = None, writes=None,
             who: str = "this page", refused: int = 400, start=_in_thread, by: str = "") -> None:
    """
    A page's call to the core, as every bridge makes it: one of the page's
    routes (`route_ok`) and — for a page that may change only some things
    (`writes`, asked with the method and the path) — a read or one of those;
    else refused. Asked on a worker (`start`; a thread of its own unless the
    bridge keeps a pool), so a slow answer never stops the surface drawing,
    and `answer(status, text)` told from there.
    """
    method = str(method).upper()
    if not route_ok(routes, path) or (writes is not None and method != "GET" and not writes(method, path)):
        log(f"bridge: refused {method} {str(path)[:120]} from {by or who}")
        answer(refused, json.dumps({"error": f"not a route {who} uses"}))
        return
    def run() -> None:
        status, text = local_call(method, path, body or None, timeout)
        # The notes' and the canvas's own panels: another that keeps something in a page is not you writing in it.
        if by == "DrawerBridge":
            told_writing(method, path, status, text)
        answer(status, text)
    start(run)


def reply_data(status: int, text: str, text_ok: bool = False):
    """
    What a page is told a reply was: its JSON; nothing, for an empty one; and
    one that is not JSON, `{error: text}` — or, `text_ok`, the text itself
    when it succeeded (a page of the archive, which is its Markdown).
    """
    if not text:
        return None
    try:
        return json.loads(text)
    except ValueError:
        return text if text_ok and status == 200 else {"error": text}


#: Today's calendar, as lines (CalendarService.today_text): set by the surfaces once the calendar is made.
project_day = None


def answer_from_calendar(day, people, cards) -> None:
    """The calendar's answers, which live in this process: given by the surfaces once the calendar is made."""
    global project_day, find_people, find_cards
    project_day, find_people, find_cards = day, people, cards


def project_choices(rows: list, counts_text: str, entities_text: str) -> list:
    """Talaris's projects for a chat's pulldown, each with its open tasks (counted by its entity, `/tasks/projects`)."""
    def parsed(text, kind):
        try:
            v = json.loads(text)
        except (ValueError, TypeError):
            return kind()
        return v if isinstance(v, kind) else kind()
    counts = parsed(counts_text, dict)
    entity_of = {e.get("workspace"): e.get("id") for e in parsed(entities_text, list) if isinstance(e, dict) and e.get("workspace")}
    out = []
    for p in rows:
        if not isinstance(p, dict) or not p.get("id"):
            continue
        n = counts.get(entity_of.get(p["id"], ""), 0)
        out.append({"id": p["id"], "name": p.get("name", ""), "open": n if isinstance(n, int) else 0, "home": bool(p.get("home"))})
    return out


def browsers() -> list[dict]:
    """
    The browsers there are: what says it opens web links (`gio mime x-scheme-handler/https`), each once by its name (a
    browser installed twice, as a package and as a user's own entry, is one), the default first. Each with its
    desktop file, which is what is launched.
    """
    try:
        out = subprocess.run(["gio", "mime", "x-scheme-handler/https"], capture_output=True, text=True, timeout=3).stdout
    except (OSError, subprocess.SubprocessError):
        return []
    default = (re.search(r"Default application[^:]*:\s*(\S+)", out) or [None, ""])[1]
    ids = [line.strip() for line in out.split("Registered applications:")[-1].split("Recommended applications:")[0].splitlines() if line.strip().endswith(".desktop")]
    dirs = [os.path.expanduser("~/.local/share/applications"), os.path.expanduser("~/.local/share/flatpak/exports/share/applications"),
            "/var/lib/flatpak/exports/share/applications", *[os.path.join(d, "applications") for d in (os.environ.get("XDG_DATA_DIRS") or "/usr/local/share:/usr/share").split(":") if d]]
    found: list[dict] = []
    for ident in ([default] if default else []) + [i for i in ids if i != default]:
        path = next((os.path.join(d, ident) for d in dirs if os.path.isfile(os.path.join(d, ident))), "")
        if not path:
            continue
        name = ident.removesuffix(".desktop")
        try:
            with open(path, encoding="utf-8", errors="replace") as f:
                entry = f.read().split("\n[", 1)[0]
            m = re.search(r"^Name=(.+)$", entry, re.M)
            name = m.group(1).strip() if m else name
        except OSError:
            continue
        # "Firefox Web Browser" and a user's own "Firefox" are one: the first word, as said.
        key = name.split()[0].lower() if name.split() else name.lower()
        if any(b["key"] == key for b in found):
            continue
        found.append({"id": ident, "name": name, "path": path, "default": ident == default, "key": key})
    return found


def _answer(got: tuple[int, str], otherwise: str) -> str:
    """A call's answer as it came; `otherwise` for one that failed."""
    return got[1] if got[0] == 200 else otherwise


class Bridge(QObject):
    """
    What a page may ask of the process that holds it.

    Core calls run on a worker and come back as `replied`, so a slow answer
    never stops the surface drawing — the same reason Talaria moved its reads
    off the GUI thread. The rest are the surface's own verbs.
    """

    replied = Signal(int, int, str)
    #: Pushed to the page: its mode and its project.
    state = Signal(str)
    #: Pushed to the page: play your leaving, then call `left`.
    leave = Signal()
    #: Pushed to a drawer's page: open on this — `{canvas}` or `{page}`.
    show = Signal(str)
    #: Files chosen and kept in a project (`attachToProject`): {project, asker, files: [{name, path}], error}. A panel
    #: and its window share this bridge, so `asker` says which page asked: only it links them.
    projectFiles = Signal(str)
    #: The core's answer to a panel's `core` slot (`answer_core`): {id, status, data}.
    coreReply = Signal(str)
    #: A project chat's answer (projectchat.js, `projectChat`): {id, answer} — the brain's own line of JSON.
    projectReply = Signal(str)

    def __init__(self, owner, parent: QObject | None = None) -> None:
        super().__init__(parent)
        self.owner = owner
        self._pool = QThreadPool(self)
        self._pool.setMaxThreadCount(2)

    #: The core routes a page held by this bridge may ask for, as one pattern; none, by default.
    ROUTES: "re.Pattern | None" = None

    @Slot(int, str, str, str)
    def request(self, rid: int, method: str, path: str, body: str) -> None:
        # Only the routes this page needs: a page that ever ran someone else's script must not reach the rest
        # (installing a plugin, the vault, a plugin's settings).
        ask_core(self.ROUTES, method, path, body, lambda status, text: self.replied.emit(rid, status, text),
                 refused=403, start=self._pool.start, by=type(self).__name__)

    def answer_core(self, ident: str, method: str, path: str, body: str, routes, timeout: float = 30, writes=None,
                    who: str = "this page", text_ok: bool = False, then=None) -> None:
        """
        A panel's `core` slot: its page's call, checked against its routes and
        answered later on `coreReply` as `{id, status, data}` (`reply_data`).
        `then(status)` is told after, on the worker: what follows a change.
        """
        def answer(status: int, text: str) -> None:
            self.coreReply.emit(json.dumps({"id": ident, "status": status, "data": reply_data(status, text, text_ok)}))
            if then is not None:
                then(status)
        ask_core(routes, method, path, body, answer, timeout=timeout, writes=writes, who=who)

    #: What a project chat may ask Morgan's brain (heymorgan's `project`): these, and nothing else on its socket.
    PROJECT_OPS = ("list", "history", "chat", "clear")

    @Slot(str, str)
    def projectChat(self, ident: str, ask: str) -> None:
        """
        A project chat's request (projectchat.js), to Morgan's brain: a conversation with one project, kept there so it is
        the same on every machine. Talaris is what it knows of the project: each turn carries the project's brief (the
        core's `/projects/:id/brief`, with today's calendar added here), and the projects to choose from are Talaris's.
        Only the `project` command, and only its four ops; on a thread of its own, since a turn takes seconds.
        """
        def run() -> None:
            try:
                body = json.loads(ask)
                if not isinstance(body, dict) or body.get("op") not in self.PROJECT_OPS:
                    raise ValueError
                if body["op"] == "list":
                    status, text = call("GET", "/projects")
                    rows = json.loads(text) if status == 200 else []
                    _, counts = call("GET", "/tasks/open-counts")
                    _, entities = call("GET", "/tasks/projects")
                    answer = json.dumps({"ok": True, "projects": project_choices(rows, counts, entities)})
                else:
                    if body["op"] == "chat":
                        status, text = call("GET", f"/projects/{body.get('project', '')}/brief", timeout=30)
                        if status != 200:
                            raise LookupError(text[:200])
                        brief = json.loads(text)
                        body["name"] = brief.get("name") or body.get("name", "")
                        day = project_day() if project_day else None
                        said = day if day else "(nothing on it today)" if day == "" else "(not available just now: say so, don't call it empty)"
                        body["context"] = brief.get("text", "") + "\n\nToday's calendar:\n" + said
                    import morgan
                    answer = morgan.command("project " + json.dumps(body), timeout=215)
            except ValueError:
                answer = json.dumps({"ok": False, "error": "not a project chat request"})
            except LookupError as error:
                answer = json.dumps({"ok": False, "error": f"Talaris couldn't read the project ({error})"})
            self.projectReply.emit(json.dumps({"id": ident, "answer": answer}))
        threading.Thread(target=run, daemon=True).start()

    @Slot()
    def toggle(self) -> None:
        self.owner.toggle()

    @Slot(bool)
    def keyboard(self, on: bool) -> None:
        """The on-screen keyboard up or away, as a field's button or the field left asks (keyboard.py)."""
        import keyboard as osk  # noqa: PLC0415 — the desktop's, made after the pages' bridges
        if osk.current is not None:
            osk.current.show(on)

    @Slot(bool)
    def field(self, focused: bool) -> None:
        """A text field tapped, or left: in a tablet, the keyboard comes or goes with it (keyboard.py, `field`)."""
        import keyboard as osk  # noqa: PLC0415
        if osk.current is not None:
            osk.current.field(focused)

    #: What a field is probably going to say (`predict`), or what was made of one taken (`predicted`): the ask's number, and the answer.
    guessed = Signal(int, str)
    #: A mention tapped in the on-screen keyboard's strip, for the field with the keys: how much typed it stands in place of, and it.
    putIn = Signal(int, str)

    @Slot(int, str)
    def predict(self, n: int, before: str) -> None:
        """The line a field has up to its cursor (predict.js): finished from the library (core, predict.ts). Nothing
        while the on-screen keyboard is up: its strip has them."""
        import keyboard as osk  # noqa: PLC0415
        if osk.current is not None and osk.current.up:
            self.guessed.emit(n, "[]")
            return
        body = json.dumps({"before": before[-200:]})
        _in_thread(lambda: self.guessed.emit(n, _answer(call("POST", "/predict", body, timeout=3), "[]")))

    @Slot(int, str)
    def predicted(self, n: int, what: str) -> None:
        """One taken: counted, so it comes first again; answered with its entity, to mention it by."""
        def told() -> None:
            try:
                made = json.loads(_answer(call("POST", "/predict/accepted", what, timeout=5), "{}")).get("id", "")
            except (ValueError, AttributeError):
                made = ""
            self.guessed.emit(n, str(made))
        _in_thread(told)

    @Slot(bool)
    def takesMentions(self, on: bool) -> None:  # noqa: N802 — called from the page by this name
        """Whether the field that now has the keys takes mentions: a name tapped in the keyboard's strip goes in as one (kbstrip.py)."""
        import kbstrip  # noqa: PLC0415
        kbstrip.field_is(self, on)

    @Slot()
    def file(self) -> None:
        """Escape, from the page: put it back."""
        self.owner.file_away()

    @Slot()
    def grow(self) -> None:
        """A drawer's expand button: the desktop, or back to a drawer. A panel's: a window, or a panel again."""
        if hasattr(self.owner, "grow"):
            self.owner.grow()

    @Slot()
    def drawn(self) -> None:
        """A panel's page has drawn itself, arrived: the pointer given back now, to a page that can answer it."""
        if hasattr(self.owner, "pointer_back"):
            self.owner.pointer_back()
        else:
            hypr.refocus_pointer()

    @Slot()
    def closeWindow(self) -> None:  # noqa: N802 — called from the page by this name
        """A panel made a window: its close button."""
        if hasattr(self.owner, "close_window"):
            self.owner.close_window()

    @Slot()
    def left(self) -> None:
        """The page has played its leaving; the surface can go to its handle now."""
        self.owner.left()

    @Slot()
    def activity(self) -> None:
        """The page saw input. The idle timeout counts from the last of these."""
        self.owner.touched()

    @Slot(str, str, str)
    def openPlace(self, kind: str, project: str, where: str) -> None:  # noqa: N802 — called from the page by this name
        """A page or a canvas a mention points at, opened where it lives — in its project; one of Morgan's threads, as its conversation."""
        if kind == "thread":
            desktop = self._going("morgan", drawers=False)
            if desktop:
                desktop.morgan.show_conversation(where)
        elif kind in ("page", "canvas"):
            # Asked from a panel (Tasks, New): it goes, so what opens is seen.
            desktop = self._going()
            if desktop:
                desktop.open_place(kind, project, where)

    @Slot(str)
    def openLinked(self, path: str) -> None:  # noqa: N802 — called from the page by this name
        """A linked file itself, in its application — only one in the home folder, as a link may be."""
        full = os.path.realpath(path)
        if full.startswith(os.path.expanduser("~") + os.sep) and os.path.isfile(full):
            spawn.open_url(full)

    @Slot(str)
    def showLinked(self, path: str) -> None:  # noqa: N802 — called from the page by this name
        """The folder a linked file is in, in the file manager."""
        folder = os.path.dirname(os.path.realpath(path))
        if folder.startswith(os.path.expanduser("~")) and os.path.isdir(folder):
            spawn.open_url(folder)

    @Slot(str)
    def glanceAt(self, key: str) -> None:  # noqa: N802 — called from the page by this name
        """A thing in Glance, by its key: what it is tied to, and might be. Asked from another panel, that one goes."""
        desktop = self._going("glance", drawers=False) if key else None
        if desktop:
            desktop.glance.open_on(key)

    @Slot(str)
    def libraryAt(self, key: str) -> None:  # noqa: N802 — called from the page by this name
        """A thing's card in the Library, by its key: what everything opens to. Asked from another panel, that one goes."""
        desktop = self._going("files", drawers=False) if key else None
        if desktop:
            desktop.files_panel.open_on(key)

    @Slot(str)
    def openPerson(self, entity: str) -> None:  # noqa: N802 — called from the page by this name
        """A person clicked anywhere: their entry in People. Asked from another panel, that one goes."""
        desktop = self._going("people") if entity else None
        if desktop:
            desktop.people.show_person(entity)

    @Slot(str)
    def seen(self, what: str) -> None:
        """What a drawer is showing — its canvas, its page — for the MCP's "what is current"."""
        try:
            self.owner.here = json.loads(what)
        except (ValueError, AttributeError):
            pass

    def _going(self, *stay: str, drawers: bool = True) -> object:
        """
        The desktop, with this panel put away first when what opens is elsewhere: not the panels named in `stay` (what
        opens is in them), nor the canvas and the writing drawers unless `drawers` is False (what opens covers them).
        """
        desktop = getattr(self.owner, "desktop", None)
        kept = (*stay, *(("canvas", "writing") if drawers else ()))
        if desktop and getattr(self.owner, "NAME", "") not in kept and hasattr(self.owner, "file_away"):
            self.owner.file_away()
        return desktop

    @Slot()
    def openArchive(self) -> None:  # noqa: N802 — called from the page by this name
        """The archived projects (the Archive panel), from the foot of a list of projects (UX-AUDIT 5.3)."""
        desktop = self._going()
        if desktop:
            desktop.archive.show("")

    @Slot(str, result=str)
    def spelling(self, word: str) -> str:
        """A right-clicked word's spelling (spelling.py): `{known, suggestions}`."""
        import spelling  # noqa: PLC0415
        return json.dumps(spelling.suggest(word))

    @Slot(str, result=str)
    def spellCheck(self, words: str) -> str:  # noqa: N802 — called from the page by this name
        """Of a JSON list of words, the misspelled ones (spelling.py), as a JSON list: the writing page's underlines."""
        import spelling  # noqa: PLC0415
        try:
            asked = json.loads(words)
        except ValueError:
            return "[]"
        return json.dumps(spelling.check(asked if isinstance(asked, list) else []))

    @Slot(str, result=bool)
    def spellAdd(self, word: str) -> bool:  # noqa: N802 — called from the page by this name
        """A word to the dictionary ("Add to dictionary"): known on this machine from now on."""
        import spelling  # noqa: PLC0415
        return spelling.add(word)

    @Slot(str, result=str)
    def archiveProject(self, project: str) -> str:  # noqa: N802 — called from the page by this name
        """A project archived, from Tasks' project sheet: its folder to the archive, out of every list."""
        desktop = getattr(self.owner, "desktop", None)
        return desktop.archive_project(project) if desktop else "Not connected"

    @Slot(str)
    def openTask(self, entity: str) -> None:  # noqa: N802 — called from the page by this name
        """A task clicked anywhere: open in Tasks."""
        desktop = self._going("tasks")
        if desktop and entity:
            desktop.show_task(entity)

    @Slot(str, str, str)
    def openEvent(self, calendar: str, uid: str, start: str) -> None:  # noqa: N802 — called from the page by this name
        """A calendar's event clicked anywhere: the calendar, on it."""
        desktop = self._going("calendar")
        if desktop and uid:
            desktop.show_event(calendar, uid, start)

    @Slot(str, str)
    def openProjectFile(self, project: str, path: str) -> None:  # noqa: N802 — called from the page by this name
        """A file a page or a note links (`Files/…`), opened in its application."""
        from files import open_project_file
        open_project_file(project, path)

    @Slot(str, str)
    def attachToProject(self, project: str, asker: str = "") -> None:  # noqa: N802 — called from the page by this name
        """Files chosen in the desktop's chooser and kept in the project's `Files/`; the page hears where."""
        from files import PICTURES, choose_files, send_project_files
        from views import log
        if not hasattr(self.owner, "step_aside"):
            log(f"attach: {getattr(self.owner, 'NAME', '?')} cannot step aside for the chooser")
            return

        def kept(paths: list) -> None:
            got = send_project_files(project, paths)
            log(f"attach: {len(got['files'])} of {len(paths)} kept in {project}{' — ' + got['error'] if got['error'] else ''}")
            self.projectFiles.emit(json.dumps({"project": project, "asker": asker, **got}))

        def chosen(paths: list) -> None:
            log(f"attach: {len(paths)} chosen")
            if paths:
                threading.Thread(target=lambda: kept(paths), daemon=True).start()
        log(f"attach: asked, for {project}")
        # A canvas asks for pictures (drawer.js, talarisPickPictures).
        pictures = asker.startswith("picture:")
        choose_files(self.owner, "Pictures" if pictures else "Attach files", chosen, PICTURES if pictures else ())

    @Slot(str)
    def playSound(self, name: str) -> None:  # noqa: N802 — called from the page by this name
        """A canvas script's `play sound` (packages/canvas/src/scripts.ts): one of Talaris's own sounds, by name only."""
        if not re.fullmatch(r"[a-z]+", name or ""):
            return
        path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "sounds", f"{name}.wav")
        if os.path.isfile(path):
            spawn.start("pw-play", "--volume", "0.7", path)

    @Slot(str)
    def notifyText(self, text: str) -> None:  # noqa: N802 — called from the page by this name
        """A canvas script's `notify`: a desktop notification, from Talaris, with the script's words."""
        words = (text or "").strip()[:500]
        if words:
            spawn.start("notify-send", "--app-name=Talaris", "Canvas", words)

    @Slot(str)
    def openUrl(self, url: str) -> None:  # noqa: N802 — called from the page by this name
        """A web link from a page opens in the browser — never inside a drawer, never anything but http(s)."""
        if url.startswith(("http://", "https://")):
            spawn.open_url(url)

    @Slot(result=str)
    def browsers(self) -> str:
        """The browsers there are, the default first, for a link's right-click (surface.js): [{id, name, default}]."""
        return json.dumps([{"id": b["id"], "name": b["name"], "default": b["default"]} for b in browsers()])

    @Slot(str, str)
    def openUrlWith(self, url: str, browser: str) -> None:  # noqa: N802 — called from the page by this name
        """A web link opened in the browser chosen — one of `browsers()`, never anything else; never anything but http(s)."""
        found = next((b for b in browsers() if b["id"] == browser), None)
        if found and url.startswith(("http://", "https://")):
            spawn.start("gio", "launch", found["path"], url)
        elif url.startswith(("http://", "https://")):
            spawn.open_url(url)

    @Slot(str)
    def openPath(self, path: str) -> None:  # noqa: N802 — called from the page by this name
        """
        Open a file Talaris made — an export — in its default application.
        Only something inside the projects root: a page cannot name any file
        on the machine and have it opened.
        """
        root = os.path.realpath(os.path.expanduser(os.environ.get("TALARIS_PROJECTS", "~/Projects")))
        real = os.path.realpath(path)
        if real.startswith(root + os.sep) and os.path.isfile(real):
            spawn.open_url(real)

    @Slot(str, bool)
    def answerMuse(self, ident: str, yes: bool) -> None:  # noqa: N802 — called from the page by this name
        """A musing's bubble over this panel, answered (thought.js): that task pinned, or not this."""
        if re.fullmatch(r"mu_[0-9a-f]{16}", ident):
            _in_thread(lambda: call("POST", f"/musings/{ident}", json.dumps({"yes": bool(yes)})))

    @Slot(result=str)
    def current(self) -> str:
        return json.dumps(self.owner.describe())
