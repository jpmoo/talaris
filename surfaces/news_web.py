#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
The news for the web (docs/WEB.md, *News*): what news_panel.py does for the desktop, with no screen. Started by the web's
server (packages/web/src/news.mjs) while a page wants it, and ended by it: a line of JSON in, `{muted, tracked}` as the
core has them, with `read` ("" or "afresh") when a page asks for the stories, or `{track}`, a story's id; a line out each
time there is something to show, `{stories}`, or `{track}`, that story as it is kept to track it by.
The feeds are read when what is kept is ten minutes old; meanings are the core's, or with its search by meaning off, as a server's is, Morgan's own; the sorting is Morgan's.
"""

from __future__ import annotations

import http.client
import json
import math
import operator
import os
import socket
import sys
import threading
import time

import news
import newsread

FRESH_S = 10 * 60
CORE, MORGAN = os.environ.get("TALARIS_SOCKET", ""), os.environ.get("HEYMORGAN_SOCKET", "")


def _reach(path: str, timeout: float) -> socket.socket:
    link = socket.socket(socket.AF_UNIX)
    link.settimeout(timeout)
    try:
        link.connect(path)
    except OSError:
        link.close()
        raise
    return link


def core(method: str, path: str, body: str | None = None, timeout: float = 10) -> tuple[int, str]:
    """As core.py's `call`, which needs Qt."""
    conn = http.client.HTTPConnection("talaris")
    try:
        conn.sock = _reach(CORE, timeout)
        conn.request(method, path, body=body.encode() if body else None, headers={"content-type": "application/json"} if body else {})
        res = conn.getresponse()
        return res.status, res.read().decode("utf-8", "replace")
    except (OSError, http.client.HTTPException):
        return 503, ""
    finally:
        conn.close()


def command(line: str, timeout: float) -> str:
    """As morgan.py's: one line, and its one line of answer."""
    try:
        with _reach(MORGAN, timeout) as link:
            link.sendall(line.encode() + b"\n")
            answer = b""
            while chunk := link.recv(65536):
                answer += chunk
        return answer.decode("utf-8", "replace")
    except OSError:
        return ""


#: Texts Morgan embeds at once (its `embed` takes 64), and by what: the model news.py's measures were taken with.
EMBEDS, MODEL = 48, "nomic-embed-text"


def meanings(method: str, path: str, body: str, timeout: float = 20) -> tuple[int, str]:
    """The core's likeness of texts, each to each (`news.alike` asks it); it having no model set, by Morgan's, whose machine this is."""
    status, text = core(method, path, body, timeout)
    try:
        if status == 200 and json.loads(text).get("rows"):
            return status, text
        texts, vectors = [f"clustering: {t}" for t in json.loads(body)["texts"]], []
        for i in range(0, len(texts), EMBEDS):
            some = texts[i:i + EMBEDS]
            got = json.loads(command(f"embed {json.dumps({'texts': some, 'model': MODEL})}", timeout)) if MORGAN else {}
            if not got.get("ok") or len(got.get("embeddings") or []) != len(some):
                return status, text
            vectors += got["embeddings"]
        ones = [[x / size for x in v] for v in vectors if (size := math.sqrt(sum(x * x for x in v)))]
        return (200, json.dumps({"rows": [[round(sum(map(operator.mul, a, b)), 3) for b in ones] for a in ones]})) if len(ones) == len(vectors) else (status, text)
    except (ValueError, AttributeError, TypeError):
        return status, text


class Room:
    """The stories in hand, and one thread that reads the feeds, measures and has them sorted, as each is wanted."""

    def __init__(self, tell=lambda said: print(json.dumps(said), flush=True)) -> None:
        self.tell = tell
        self.state = newsread.Read("")
        self.kept: dict = {}
        self.sorted: dict = {}
        self._due = False
        self._wake = threading.Event()
        self._lock = threading.Lock()

    def heard(self, ask: dict) -> None:
        """A line from the server."""
        if "track" in ask:
            with self._lock:
                story = next((s for s in self.kept.get("stories", []) if s["id"] == ask["track"]), None)
            if story:
                self.tell({"track": news.tracks(story)})
            return
        with self._lock:
            muted, tracked = set(ask["muted"]), ask["tracked"]
            again, other = self.state.muted - muted, muted != self.state.muted or tracked != self.state.tracked
            self.state.muted, self.state.tracked = muted, tracked
            wanted = "read" in ask
            self._due = self._due or bool(again) or (wanted and (ask["read"] == "afresh" or time.time() - self.kept.get("at", 0) >= FRESH_S - 30))
            if self.kept and (other or wanted):
                self._show()
        self._wake.set()

    def _show(self, **more) -> None:
        if not more:
            k, muted = self.kept, self.state.muted
            stories = self.state.heard(k["stories"])
            more = {"stories": stories, "headlines": news.headlines(stories, self.state.tracked, k.get("like"), sorted_=self.sorted), "at": k["at"],
                    "missing": [o for o in k["missing"] if o not in muted], "sources": {o: v for o, v in k["sources"].items() if o not in muted}}
        self.tell({"stories": {**more, "muted": sorted(self.state.muted)}})

    def once(self) -> None:
        """What is due done, each part shown as it is known."""
        with self._lock:
            due, self._due, muted = self._due, False, set(self.state.muted)
        if due:
            got = news.gather(muted)
            with self._lock:
                if got["stories"] or not got["sources"]:
                    self.kept = {**got, "like": self.kept.get("like")}
                    self._show()
                else:
                    self.kept |= {"sources": got["sources"]} if self.kept else {}
                    self._show(error="The news could not be read just now", sources=got["sources"])
        with self._lock:
            stories, tracked, like = self.kept.get("stories") or [], list(self.state.tracked), self.kept.get("like")
        if stories and (due or like and any(t["id"] not in like["ids"] for t in tracked)):
            like = news.alike(stories, tracked, meanings)
            with self._lock:
                self.kept["like"] = like
                if like:
                    self._show()
        with self._lock:
            asks = news.to_sort(self.state.heard(stories), self.state.tracked, like, self.sorted) if stories else []
        if asks and MORGAN:
            got = {k: v for k, v in news.sort_out(asks, command).items() if v}
            if got:
                with self._lock:
                    keys = {"headline", *(t["id"] for t in self.state.tracked)}
                    self.sorted = {k: v for k, v in {**self.sorted, **got}.items() if k in keys}
                    self._show()

    def run(self) -> None:
        while True:
            self._wake.wait()
            self._wake.clear()
            try:
                self.once()
            except Exception as e:  # noqa: BLE001 — said in the web's log, and the next asking is another chance
                print(f"news: {type(e).__name__}: {e}", file=sys.stderr, flush=True)


if __name__ == "__main__":
    room = Room()
    threading.Thread(target=room.run, daemon=True).start()
    for line in sys.stdin:
        room.heard(json.loads(line))
