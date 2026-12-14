# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
Files, for every page that keeps or opens them: chosen in the desktop's own
chooser, sent to the core (a task's attachments, a project's `Files/`), and
opened in their applications — as they are where they are plain, or as a
copy, unsealed into the runtime directory only the user reads, where they are
sealed.
"""

from __future__ import annotations

import base64
import json
import mimetypes
import os
import re
import threading
from urllib.parse import quote

from PySide6.QtCore import QProcess

from core import ask_json, call
from views import log
import spawn

#: Sealed files opened, unsealed where only the user can read them and that is
#: cleared at logout: the runtime directory, which lives in memory.
OPENED = os.path.join(os.environ.get("XDG_RUNTIME_DIR", f"/run/user/{os.getuid()}"), "talaris-opened")
#: Larger than this is refused rather than read into the core whole.
LARGEST = 48 * 1024 * 1024


def choose(owner, args: list[str], chosen, multiple: bool = False, aside: bool = True) -> None:
    """
    The desktop's own file chooser (zenity, `args` after `--file-selection`), for `owner` — which steps aside for it
    (a layer surface over everything would sit on the chooser) and comes back after; `aside` False for one that is not
    in its way (the desk, under every window). One at a time: asked again while one is open, nothing. `chosen` hears
    the paths (`multiple`) or the path, or none.
    """
    if getattr(owner, "_chooser", None):
        log(f"{getattr(owner, 'NAME', '?')}: a chooser is open already")
        return
    chooser = QProcess(owner)
    chooser.setProgram("zenity")
    chooser.setArguments(["--file-selection", *(["--multiple", "--separator=\n"] if multiple else []), *args])

    def finish(paths: list[str]) -> None:
        owner._chooser = None
        chooser.deleteLater()
        if aside:
            owner.come_back()
        chosen(paths if multiple else (paths[0] if paths else ""))

    def done(code: int, _status) -> None:
        finish([p for p in bytes(chooser.readAllStandardOutput()).decode().split("\n") if p.strip()] if code == 0 else [])

    def failed(error) -> None:
        # Never started (zenity missing, say): no `finished` will come, so the owner is let go here — or every later
        # chooser would be refused as one already open.
        if error == QProcess.ProcessError.FailedToStart:
            log(f"{getattr(owner, 'NAME', '?')}: the file chooser did not start (zenity)")
            finish([])

    chooser.finished.connect(done)
    chooser.errorOccurred.connect(failed)
    owner._chooser = chooser
    if aside:
        owner.step_aside()
    chooser.start()


def choose_folder(overlay, title: str, chosen) -> None:
    """A folder chosen in the desktop's chooser; `chosen` hears its path, or ""."""
    choose(overlay, ["--directory", f"--title={title}"], chosen)


#: What a picture's chooser shows: the kinds every page can draw.
PICTURES = ("*.png", "*.jpg", "*.jpeg", "*.webp", "*.gif", "*.PNG", "*.JPG", "*.JPEG")


def choose_files(overlay, title: str, chosen, kinds: tuple[str, ...] = ()) -> None:
    """Files chosen in the desktop's chooser; `chosen` hears the paths, or none. `kinds`: only files named so (`PICTURES`)."""
    choose(overlay, [f"--title={title}", *([f"--file-filter={title} | {' '.join(kinds)}"] if kinds else [])], chosen, multiple=True)


def send_files(path: str, files: list, extra: dict | None = None) -> tuple[int, list]:
    """Files read and kept by the core at `path` (a task's attachments, an entity's files): how many, and what went wrong."""
    added, errors = 0, []
    for file in files:
        name = os.path.basename(file)
        try:
            if os.path.getsize(file) > LARGEST:
                errors.append(f"{name} is larger than {LARGEST // (1024 * 1024)} MB")
                continue
            with open(file, "rb") as f:
                data = base64.b64encode(f.read()).decode()
        except OSError as e:
            errors.append(f"{name}: {e.strerror}")
            continue
        kind = mimetypes.guess_type(name)[0]
        _made, why = ask_json("POST", path, json.dumps({"filename": name, "data": data, **({"mediaType": kind} if kind else {}), **(extra or {})}), timeout=120)
        if why:
            errors.append(f"{name}: {why[:120]}")
        else:
            added += 1
    return added, errors


def send_project_files(project: str, files: list) -> dict:
    """
    Files kept in a project's `Files/`: {files: [{name, path}], error}. One
    chosen from inside the project's own folder is already the project's: it is
    linked where it is, never copied — a second copy is one that goes stale.
    """
    kept, errors = [], []
    projects, _ = ask_json("GET", "/projects", timeout=30)
    folder = next((p.get("folder") for p in (projects or []) if p.get("id") == project), None)
    root = os.path.realpath(folder) if folder else None
    for file in files:
        name = os.path.basename(file)
        real = os.path.realpath(file)
        if root and real.startswith(root + os.sep) and os.path.isfile(real):
            rel = os.path.relpath(real, root).replace(os.sep, "/")
            if not rel.startswith(".talaris/"):
                kept.append({"name": name, "path": rel})
                continue
        try:
            if os.path.getsize(file) > LARGEST:
                errors.append(f"{name} is larger than {LARGEST // (1024 * 1024)} MB")
                continue
            with open(file, "rb") as f:
                data = base64.b64encode(f.read()).decode()
        except OSError as e:
            errors.append(f"{name}: {e.strerror}")
            continue
        made, why = ask_json("POST", f"/projects/{quote(project)}/files", json.dumps({"name": name, "data": data}), timeout=120)
        if why:
            errors.append(f"{name}: {why[:120]}")
        else:
            kept.append(made)
    return {"files": kept, "error": "; ".join(errors)}


def _copy_out(tag: str, filename: str, data: bytes) -> str:
    folder = os.path.join(OPENED, re.sub(r"[^0-9A-Za-z_-]", "", tag)[:24] or "file")
    os.makedirs(folder, mode=0o700, exist_ok=True)
    os.chmod(OPENED, 0o700)
    path = os.path.join(folder, os.path.basename(filename) or "file")
    with open(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as f:
        f.write(data)
    return path


def open_kept_file(sha: str, filename: str) -> None:
    """A file kept by its hash (a task's attachment), opened in its application from a copy."""
    def run() -> None:
        got, why = ask_json("GET", f"/files/{sha}", timeout=60)
        if why or "data" not in got:
            log(f"files: could not open {filename}: {(why or 'no file in the answer')[:120]}")
            return
        spawn.open_url(_copy_out(sha[:16], filename, base64.b64decode(got["data"])))
    threading.Thread(target=run, daemon=True).start()


def open_project_file(project: str, path: str) -> None:
    """
    A project's file (`Files/…`), opened in its application: the file itself
    where it is plain, so what is changed there is kept; a copy where it is
    sealed, since nothing else can read it as it is.
    """
    def run() -> None:
        where = f"/projects/{quote(project)}/file?path={quote(path)}"
        at, why = ask_json("GET", where, timeout=30)
        if why:
            log(f"files: could not open {path}: {why[:120]}")
            return
        if not at.get("sealed"):
            spawn.open_url(at["abs"])
            return
        got, why = ask_json("GET", f"/projects/{quote(project)}/file/data?path={quote(path)}", timeout=60)
        if why or "data" not in got:
            log(f"files: could not open {path}: {(why or 'no file in the answer')[:120]}")
            return
        spawn.open_url(_copy_out(project, path.split("/")[-1], base64.b64decode(got["data"])))
    threading.Thread(target=run, daemon=True).start()


def attach_files(overlay, entity: str, field: str, told) -> None:
    """Files for a field of a person's (their files, or their picture), from the desktop's chooser; `told` the result, as JSON: {id, field, added, error}."""
    def chosen(paths: list) -> None:
        if not paths:
            return
        # A picture is one: the first chosen.
        if field == "image":
            paths = paths[:1]

        def run() -> None:
            added, errors = send_files(f"/entities/{entity}/files", paths, {"field": field})
            told(json.dumps({"id": entity, "field": field, "added": added, "error": "; ".join(errors)}))
        threading.Thread(target=run, daemon=True).start()
    choose_files(overlay, "A picture" if field == "image" else "Files for them", chosen)


def attach_to_task(overlay, task: str, told) -> None:
    """Files for a task, copies kept with it, from the desktop's chooser; `told` the result, as JSON: {task, added, error}."""
    def chosen(paths: list) -> None:
        if not paths:
            return

        def run() -> None:
            added, errors = send_files(f"/tasks/{task}/attachments", paths)
            told(json.dumps({"task": task, "added": added, "error": "; ".join(errors)}))
        threading.Thread(target=run, daemon=True).start()
    choose_files(overlay, "Files for the task", chosen)


def link_to_task(overlay, task: str, told) -> None:
    """Files linked on a task where they are, not copied: only ones in the home folder (the core says so for any other)."""
    def chosen(paths: list) -> None:
        if not paths:
            return

        def run() -> None:
            added, errors = 0, []
            for path in paths:
                status, text = call("POST", f"/entities/{task}/links", json.dumps({"path": path}))
                if status == 200:
                    added += 1
                else:
                    try:
                        errors.append(f"{os.path.basename(path)}: {json.loads(text).get('error', '')}")
                    except ValueError:
                        errors.append(os.path.basename(path))
            told(json.dumps({"task": task, "added": added, "linked": True, "error": "; ".join(errors)}))
        threading.Thread(target=run, daemon=True).start()
    choose_files(overlay, "Files to link to the task", chosen)
