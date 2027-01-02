#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
The news told in words, for Morgan (the core's `talaris_news`, mcp.ts): one asking, one answer, no screen. A line of JSON
in, `{links, muted, tracked}` as the core has them and what is asked: `about` (words), or `unread`; text out.

The same stories by the same rules as the News page (news.py): the event at the top, what has come of those tracked, and
the most pressing else. Only what the feeds say of each, a headline and a sentence or two; that it is no more is said too,
or a model fills the rest in. What the feeds said is kept ten minutes (`kept`, a file), since a question follows a question.
"""

from __future__ import annotations

import json
import os
import re
import sys
import time

import news
import news_web
import newsread

FRESH_S = 10 * 60
#: How many of each are told: of the event at the top, of each tracked, of the rest; and of a search.
OF_TOP, OF_TRACKED, OF_REST, OF_SEARCH = 4, 3, 8, 8
LEAST = 5
#: Words that say nothing of which story is asked for.
NOTHING = set("the a an of in on at to for and or is are was were what whats about news story stories headline headlines latest "
              "more any new with from that this it has have".split())


def ago(at: int, now: float) -> str:
    m = max(0, int(now - at) // 60)
    return f"{m} min ago" if m < 60 else f"{m // 60} h ago" if m < 48 * 60 else f"{m // 1440} days ago"


def line(s: dict, read: bool, now: float) -> str:
    """One story: how pressing, its headline, what the feed says of it, who tells it and when."""
    by = [t["outlet"] for t in s["told"]]
    bits = [", ".join(by[:3]) + (f" and {len(by) - 3} more" if len(by) > 3 else ""), ago(s["at"], now), *([s["place"]["name"]] if s["place"] else []), *(["already read"] if read else [])]
    return f"- {'BREAKING: ' if s['urgency'] == 'breaking' else ''}{s['title']}{f' — ' + s['summary'] if s['summary'] else ''} ({'; '.join(bits)})"


def words(text: str) -> list[str]:
    return [w for w in re.findall(r"[\w']+", text.lower()) if w not in NOTHING and len(w) > 1]


def stem(word: str) -> str:
    """A word without its ending, so that "flooding" finds "floods"."""
    return next((word[:-len(e)] for e in ("ing", "ed", "es", "s") if word.endswith(e) and len(word) - len(e) >= 4), word)


def found(stories: list[dict], about: str) -> list[dict]:
    """Those the words are in, the most of them first; in a headline they count for more, and one word of several is not enough."""
    want = [re.compile(rf"\b{re.escape(stem(w))}", re.IGNORECASE) for w in dict.fromkeys(words(about))]
    out = []
    for s in stories:
        titles, rest = " ".join([s["title"], *(t["title"] for t in s["told"])]), f"{s['summary']} {(s['place'] or {}).get('name', '')} {(s['place'] or {}).get('country', '')}"
        hit = [3 if r.search(titles) else 1 if r.search(rest) else 0 for r in want]
        if want and sum(h > 0 for h in hit) * 2 > len(want) * (len(want) > 1):
            out.append((sum(hit), s))
    most = max((n for n, _ in out), default=0)
    return [s for n, s in sorted(out, key=lambda x: -x[0]) if n * 2 >= most]


def told(got: dict, ask: dict, like: dict | None = None, now: float | None = None) -> str:
    now, state = now or time.time(), newsread.Read("")
    state.muted = set(ask.get("muted") or [])
    links, tracked = ask.get("links") or {}, ask.get("tracked") or []
    stories = state.heard(got["stories"])
    read = {s["id"]: any(link in links for link in newsread.links(s)) for s in stories}
    if not stories:
        return "The news could not be read just now: no outlet's feed answered. Say so; do not guess at the news."
    about, unread = str(ask.get("about") or "").strip(), bool(ask.get("unread"))
    out = [f"The news as Talaris gathers it, read {ago(got['at'], now)} from {len([o for o, (n, _) in got['sources'].items() if n])} sources. Of each story there is only a headline and its opening, given here whole: "
           "say nothing of a story that is not written here, and name the outlet."]
    if about:
        some = found(stories, about)
        out += ["", f'Stories that speak of "{about}":', *(line(s, read[s["id"]], now) for s in some[:OF_SEARCH])] if some else \
            ["", f'No story of the last two days speaks of "{about}".']
        return "\n".join(out)
    by, said = {s["id"]: s for s in stories}, set()

    def some(ids: list[str], most: int) -> list[str]:
        left = [by[i] for i in ids if i in by and i not in said and not (unread and read[i])]
        said.update(ids)
        return [line(s, read[s["id"]], now) for s in left[:most]]

    heads = news.headlines(stories, tracked, like, now)
    for h in heads:
        if h["tracked"]:
            new = some(sorted(h["ids"], key=lambda i: -by[i]["at"]), OF_TRACKED)
            out += ["", f"A story the user tracks, \"{h['title']}\":", *(new or ["- nothing new that they have not read" if unread else "- nothing now"])]
    for h in heads:
        if not h["tracked"]:
            rank = {s["id"]: n for n, s in enumerate(stories)}
            lines = some(sorted(h["ids"], key=rank.get), OF_TOP)
            out += ["", f"The event at the top of the news ({len(h['ids'])} stories):", *lines] if lines else []
    rest = some([s["id"] for s in stories if s["urgency"] in ("breaking", "major") or s["major"] or s["outlets"] > 1], OF_REST)
    # A quiet day: what one outlet alone has told, the newest, to make a few.
    rest += some([s["id"] for s in stories], LEAST - len(rest)) if len(rest) < LEAST else []
    out += ["", "Other stories, the most pressing first:", *rest] if rest else []
    return "\n".join(out) if len(out) > 1 else out[0] + "\n\nThe user has read everything pressing."


def gathered(muted: set[str], path: str) -> dict:
    """What the feeds say, asked again when what is kept is old, or was asked without an outlet no longer muted."""
    try:
        with open(path, encoding="utf-8") as f:
            had = json.load(f)
        if time.time() - had["at"] < FRESH_S and set(had["muted"]) <= muted:
            return had
    except (OSError, ValueError, KeyError, TypeError):
        pass
    got = {**news.gather(muted), "muted": sorted(muted)}
    if got["stories"] and path:
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            new = f"{path}.{os.getpid()}"
            with open(new, "w", encoding="utf-8") as f:
                json.dump(got, f)
            os.replace(new, path)
        except OSError:
            pass  # not kept: read again the next time
    return got


if __name__ == "__main__":
    asked = json.loads(sys.stdin.readline())
    have = gathered(set(asked.get("muted") or []), os.path.join(os.environ["XDG_RUNTIME_DIR"], "talaris-news.json") if os.environ.get("XDG_RUNTIME_DIR") else "")
    # By meaning only where something is tracked: what is at the top is plain enough by its words, and this is waited for.
    alike = news.alike(have["stories"], asked["tracked"], lambda m, p, b, timeout=0: news_web.meanings(m, p, b, 8)) if asked.get("tracked") and not asked.get("about") and have["stories"] else None
    print(told(have, asked, alike))
