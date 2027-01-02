# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""The news read, placed and sorted (news.py, newsplaces.py), from feeds made up here: nothing is fetched."""

from __future__ import annotations

import json
import os
import sys
import tempfile
import time
import types
import unittest
from unittest import mock
from email.utils import formatdate
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import newsread  # noqa: E402
import news  # noqa: E402
import news_panel  # noqa: E402
import newsplaces  # noqa: E402
from newsplaces import CITIES, COUNTRIES, _REGION, region, where  # noqa: E402

NOW = 1_800_000_000


def feed(*items: tuple) -> bytes:
    return ("<rss><channel>" + "".join(
        f"<item><title>{t}</title><description><![CDATA[{d}]]></description><link>{link}</link><pubDate>{formatdate(NOW - ago)}</pubDate></item>"
        for t, d, link, ago in items) + "</channel></rss>").encode()


class Places(unittest.TestCase):
    def at(self, title: str, summary: str = "") -> str | None:
        p = where(title, summary)
        return p and p["name"]

    def test_the_city_before_its_country_and_where_before_who(self) -> None:
        self.assertEqual(self.at("Russian strikes on Kyiv kill 1"), "Kyiv")
        self.assertEqual(self.at("Trump warns Venezuela over oil"), "Venezuela")
        self.assertEqual(self.at("Israeli strikes on Gaza kill 11"), "Gaza")

    def test_places_joined_by_a_hyphen(self) -> None:
        self.assertEqual([n for n, _, _ in newsplaces.named("U.S.-Cuba tensions")], ["United States", "Cuba"])
        self.assertEqual(newsplaces.named("An anti-Trump rally, and non-US firms"), [])

    def test_whole_names_as_written(self) -> None:
        self.assertIsNone(self.at("How to roast a turkey for us all"))
        self.assertIsNone(self.at("The omani-style chair"))
        self.assertEqual(self.at("Niger votes"), "Niger")
        self.assertEqual(self.at("New Mexico's film boom"), "New Mexico")

    def test_the_summary_speaks_when_the_title_does_not(self) -> None:
        self.assertEqual(self.at("Dozens hurt in crush", "It happened in Lagos on Sunday"), "Lagos")

    def test_every_country_has_its_region(self) -> None:
        names = [line.split("|")[0] for line in COUNTRIES.strip().splitlines()]
        self.assertEqual(sorted(names), sorted(_REGION))
        self.assertEqual({line.split("|")[3] for line in CITIES.strip().splitlines()} - set(names), set())

    def test_a_place_not_in_the_table_takes_the_nearest_ones_region(self) -> None:
        for lat, lon, country, said in ((-20.0, -178.0, "south of the Fiji Islands", "Oceania"), (60.0, -152.0, "Alaska", "North America"), (0.5, 126.0, "", "Southeast Asia")):
            self.assertEqual(region({"name": "x", "lat": lat, "lon": lon, "country": country}), said)

    def test_one_name_a_country(self) -> None:
        self.assertEqual([news.country({"country": c}) for c in ("Democratic Republic of Congo", "Peru", "Alaska", "")], ["DR Congo", "Peru", "Alaska", ""])


class Stories(unittest.TestCase):
    def test_a_feed_read(self) -> None:
        got = news.read_feed("BBC", feed(("Flooding hits Lima", "<p>Rain &amp; more</p>", "https://x.test/a", 60), ("Quiz: how much do you know?", "", "https://x.test/q", 60),
                                         ("No link", "", "javascript:alert(1)", 60)), "")
        self.assertEqual([(s["title"], s["summary"], s["kind"], s["place"]["name"]) for s in got], [("Flooding hits Lima", "Rain & more", "disaster", "Lima")])

    def test_a_long_summary_ends_well(self) -> None:
        self.assertEqual(news.brief("One sentence here, long enough. " * 20)[-7:], "enough.")
        self.assertTrue(news.brief("word " * 200).endswith("word…"))

    def test_kinds(self) -> None:
        for title, kind in (("Stampede at rapper's concert kills several", "disaster"), ("Central bank raises interest rates", "economy"), ("Troops shell border towns", "conflict"),
                            ("Voters head to polls in election", "politics"), ("Nobody knows", "other"), ("Boxing Day break-ins leave schools damaged", "other"),
                            ("Russia hammers Kyiv after Christmas cease-fire ends", "conflict"), ("Families gather for Christmas", "culture"),
                            ("Premier League: City put pressure on Arsenal", "sport"), ("Trade war hits exports", "economy")):
            self.assertEqual(news.kind_of(title, ""), kind, title)
        self.assertEqual(news.kind_of("Nobody knows", "", "culture"), "culture")
        # Star Wars is no war.
        self.assertEqual(news.kind_of("Hollywood maestro John Williams and his link to Ottawa", "Star Wars. Jaws. He has composed some of the best known scores in film history."), "culture")

    def test_the_same_story_told_by_several_is_one(self) -> None:
        a = news.read_feed("BBC", feed(("Hezbollah commander killed near Beirut", "Israel says", "https://a.test/1", 3600)), "")
        b = news.read_feed("NPR", feed(("Israel says Hezbollah commander killed in Beirut strike", "", "https://b.test/1?utm=1", 1800)), "")
        c = news.read_feed("DW", feed(("Beirut museum reopens after repairs", "", "https://c.test/1", 1800)), "")
        got = news.told(a + a + b + c, NOW)
        self.assertEqual(sorted((s["outlets"], len(s["told"])) for s in got), [(1, 1), (2, 2)])
        self.assertEqual(got[0]["urgency"], "breaking")

    def test_urgency_by_age_and_reach(self) -> None:
        s = lambda ago, **k: {"at": NOW - ago, "breaking": False, **k}  # noqa: E731
        self.assertEqual(news.urgency([s(3600)], 1, NOW), "new")
        self.assertEqual(news.urgency([s(3600, breaking=True)], 1, NOW), "breaking")
        self.assertEqual(news.urgency([s(5 * 3600, breaking=True)], 1, NOW), "new")
        self.assertEqual(news.urgency([s(30 * 3600)], 4, NOW), "major")
        self.assertEqual(news.urgency([s(30 * 3600)], 1, NOW), "earlier")
        # Fresh and told by many: breaking, and major too.
        self.assertEqual((news.urgency([s(3600)], 4, NOW), news.major([s(3600)], 4, NOW)), ("breaking", True))
        self.assertFalse(news.major([s(3600, breaking=True)], 1, NOW))

    def test_what_is_read_and_the_badge(self) -> None:
        story = lambda n, ago, urgency="new", major=False, more=(): {"id": f"https://{n}.test/1", "at": NOW - ago, "urgency": urgency, "major": major,  # noqa: E731
                                                                      "told": [{"link": f"https://{n}.test/1?rss=1"}, *({"link": m} for m in more)]}
        a, b, c = story("a", 3600, "breaking"), story("b", 3600, "breaking", True), story("c", 30 * 3600, "major", True)
        with tempfile.TemporaryDirectory() as d:
            r = newsread.Read(f"{d}/x/read.json")
            count = lambda: [len(r.unread([a, b, c], k, NOW)) for k in newsread.COUNTS]  # noqa: E731
            self.assertEqual(count(), [3, 2, 2])
            r.within(6)
            self.assertEqual(count(), [2, 1, 2])
            r.mark(newsread.links(a), True, NOW)
            self.assertEqual(count(), [1, 1, 1])
            # Another outlet joins it, and leads: still read. And kept.
            self.assertEqual(newsread.Read(r.path).unread([story("z", 60, more=("https://a.test/1?x",))], "all", NOW), [])
            r.mark(newsread.links(a), False, NOW)
            r.mute("A", True)
            two = {**a, "told": [{"outlet": "A", "link": "x"}, {"outlet": "B", "link": "y"}]}
            one = {**b, "told": [{"outlet": "A", "link": "x"}]}
            self.assertEqual([[t["outlet"] for t in s["told"]] for s in newsread.Read(r.path).heard([two, one])], [["B"]])
            self.assertEqual(count(), [2, 1, 2])

    def test_mark_all_read_marks_every_story(self) -> None:
        """From the bar: the time shown or not, so a longer one chosen after does not bring them back."""
        os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
        import news_panel
        story = lambda n, ago: {"id": n, "at": NOW - ago, "urgency": "breaking", "major": False, "told": [{"link": n}]}  # noqa: E731
        panel = mock.MagicMock()
        panel.kept = {"stories": [story("a", 60), story("b", 40 * 3600)]}
        with tempfile.TemporaryDirectory() as d:
            panel.read_state = newsread.Read(f"{d}/read.json")
            panel.read_state.within(6)
            self.assertTrue(news_panel.News.any_unread(panel))
            news_panel.News.read_all(panel)
            self.assertFalse(news_panel.News.any_unread(panel))
            panel.read_state.within(48)
            self.assertEqual(panel.read_state.unread(panel.kept["stories"], "all", NOW), [])

    def test_what_is_done_is_told_to_the_core_and_its_word_taken(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            # Kept from before the core had any of it: all of it is told.
            old = f"{d}/old.json"
            Path(old).write_text(json.dumps({"links": {"a": NOW}, "hours": 24, "muted": ["BBC"], "tracked": []}))
            r, asked = newsread.Read(old), []
            state = {"links": {"a": NOW, "elsewhere": NOW}, "muted": [], "tracked": []}
            ask = lambda method, path, body: (asked.append((method, json.loads(body) if body else None)), (200, json.dumps(state)))[1]  # noqa: E731
            told = r.tell(ask)
            self.assertEqual(asked, [("POST", {"read": {"a": NOW}}), ("POST", {"mute": ["BBC"]})])
            # Done while it was asked: over its word, and still to tell.
            r.mark(["b"], True, NOW)
            self.assertEqual(r.taken(told), {"links", "muted"})
            self.assertEqual((set(r.links), r.muted, r.unsent), ({"a", "b", "elsewhere"}, set(), [{"read": {"b": NOW}}]))
            self.assertEqual(newsread.Read(old).unsent, r.unsent)
            # The core away, or too old to know of it: nothing lost. What it refuses is not asked for ever.
            for status in (503, 404):
                self.assertIsNone(r.tell(lambda *_, s=status: (s, "")))
            self.assertEqual(len(r.unsent), 1)
            state["links"]["b"] = NOW
            self.assertEqual(r.taken(r.tell(lambda m, p, b: (400, "") if b else (200, json.dumps(state)))), set())
            self.assertEqual(r.unsent, [])

    def test_the_webs_helper(self) -> None:
        import news_web
        said: list[dict] = []
        stories = [self.big(n, f"US strikes Cuba {n}", "Cuba", ago=60) for n in range(3)]
        was, news.gather = news.gather, lambda muted: {"stories": stories, "at": time.time(), "missing": [], "sources": {"A": [1, 1]}}
        try:
            room = news_web.Room(said.append)
            room.heard({"muted": [], "tracked": [], "read": ""})
            room.once()
            self.assertEqual([len(s["stories"]["stories"]) for s in said], [3])
            room.heard({"track": stories[1]["id"]})
            self.assertEqual(said[-1], {"track": news.tracks(stories[1])})
            # Tracked, and muted: shown so without the feeds asked again.
            room.heard({"muted": ["A"], "tracked": [said[-1]["track"]]})
            self.assertEqual((said[-1]["stories"]["stories"], said[-1]["stories"]["muted"], len(said[-1]["stories"]["headlines"])), ([], ["A"], 1))
            self.assertFalse(room._due)
            room.heard({"muted": [], "tracked": []})
            self.assertTrue(room._due, "heard again: asked")
        finally:
            news.gather = was

    def test_the_webs_meanings_by_morgan_with_none_of_the_cores(self) -> None:
        import news_web
        kept = news_web.core, news_web.command, news_web.MORGAN
        self.addCleanup(lambda: [setattr(news_web, k, v) for k, v in zip(("core", "command", "MORGAN"), kept)])
        news_web.core, news_web.MORGAN, asked = lambda *_: (200, '{"rows": null}'), "there", []

        def command(line: str, _timeout: float) -> str:
            texts = json.loads(line.removeprefix("embed "))["texts"]
            asked.append(len(texts))
            return json.dumps({"ok": True, "embeddings": [[3, 4] if t.endswith("a") else [4, 3] for t in texts]})
        news_web.command = command
        rows = json.loads(news_web.meanings("POST", "/meaning/likeness", json.dumps({"texts": ["a", "b"] * 30}))[1])["rows"]
        self.assertEqual((asked, len(rows), rows[0][:3]), ([48, 12], 60, [1.0, .96, 1.0]))
        # Nor Morgan: as the core said, and the words are gone by.
        news_web.command = lambda *_: ""
        self.assertEqual(news_web.meanings("POST", "", '{"texts": ["a"]}'), (200, '{"rows": null}'))
        news_web.core = lambda *_: (200, '{"rows": [[1]]}')
        self.assertEqual(news_web.meanings("POST", "", '{"texts": ["a"]}')[1], '{"rows": [[1]]}')

    def big(self, n: int, title: str, country: str, ago: int = 3600, **k) -> dict:
        p = where(country)
        return {"id": f"https://a.test/{n}", "title": title, "summary": "", "at": NOW - ago, "urgency": "earlier", "major": True, "outlets": 3, "place": p and {"name": country, "country": p["country"]},
                "told": [{"outlet": "A", "title": title, "link": f"https://a.test/{n}", "at": NOW - ago}], **k}

    def test_the_headline_story_is_one_event(self) -> None:
        some = [self.big(1, "Navy missiles strike Havana harbor", "Cuba", urgency="breaking"), self.big(2, "Havana harbor strike: what missiles hit", "Cuba"),
                self.big(3, "Cuba vows answer to missiles after harbor strike", "Cuba"), self.big(4, "Cuba cigar prices soar on frost", "Cuba"), self.big(5, "Missiles strike harbor in Odesa", "Ukraine"),
                self.big(6, "Havana harbor strike in pictures from missiles", "Cuba", major=False)]
        ids = lambda h: h and (h["name"], [i[-1] for i in h["ids"]])  # noqa: E731
        # Not the cigars, though in Cuba; nor Odesa, though the same words. What is neither major nor breaking is had with
        # the rest, but does not make it one.
        self.assertEqual(ids(news.headline(some, now=NOW)), ("Cuba", ["1", "2", "3", "6"]))
        self.assertIsNone(news.headline([some[0], some[1], *({**some[5], "id": f"https://a.test/{n}"} for n in "xyz")], now=NOW))
        # Two are no headline story; nor are three gone quiet.
        self.assertIsNone(news.headline(some[1:], now=NOW))
        self.assertIsNone(news.headline([{**s, "at": NOW - 20 * 3600} for s in some], now=NOW))
        # Breaking news and major both, or it is none: not all major, nor all breaking.
        self.assertIsNone(news.headline([{**s, "urgency": "earlier"} for s in some], now=NOW))
        self.assertIsNone(news.headline([{**s, "urgency": "breaking", "major": False} for s in some[:3]], now=NOW))
        # Of two, the most told; but with nothing breaking, however much told, it is not one.
        more = [self.big(n, f"Voters queue at polling stations across Serbia, part {w}", "Serbia", outlets=9) for n, w in ((7, "one"), (8, "two"), (9, "three"))]
        self.assertEqual(ids(news.headline([*more, *some], now=NOW))[0], "Cuba")
        self.assertEqual(ids(news.headline([{**more[0], "urgency": "breaking"}, *more[1:], *some], now=NOW)), ("Serbia", ["7", "8", "9"]))

    def test_the_headline_story_by_meaning(self) -> None:
        some = [self.big(1, "Navy missiles strike Havana harbor", "Cuba", urgency="breaking"), self.big(2, "Everyone woke up, say witnesses", "Cuba"), self.big(3, "Kremlin condemns attack", "Cuba"), self.big(4, "Navy missiles strike Havana harbor museum piece", "Cuba")]
        like = {"ids": [s["id"] for s in some], "rows": [[1, .8, .8, .5], [.8, 1, .76, .5], [.8, .76, 1, .5], [.5, .5, .5, 1]]}
        # No words shared, and one: by meaning alone. By words alone, there is none.
        self.assertEqual([i[-1] for i in news.headline(some, like, NOW)["ids"]], ["1", "2", "3"])
        self.assertIsNone(news.headline(some, None, NOW))
        # One not pressing, near them; and one as near, of another country.
        for country, had in (("Cuba", ["1", "2", "3", "5"]), ("Spain", ["1", "2", "3"])):
            more = {"ids": [*like["ids"], "https://a.test/5"], "rows": [*([*r, .8 if n < 3 else .4] for n, r in enumerate(like["rows"])), [.8, .8, .8, .4, 1]]}
            self.assertEqual([i[-1] for i in news.headline([*some, self.big(5, "Markets shiver", country, major=False)], more, NOW)["ids"]], had)
        self.assertIn("missiles", news.gist(some[0]))

    def test_a_story_tracked_and_what_is_like_it(self) -> None:
        some = [self.big(1, "Kremlin condemns strike on Havana", "Cuba"), self.big(2, "Witnesses in Havana woke to blasts", "Cuba", major=False), self.big(3, "Kremlin strikes at Kyiv", "Ukraine"), self.big(4, "Cuba cigar prices soar", "Cuba")]
        seed = news.tracks(some[0])
        like = {"ids": [seed["id"], *(s["id"] for s in some)], "rows": [[1, 1, .8, .8, .5], [1, 1, .8, .8, .5], [.8, .8, 1, .5, .5], [.8, .8, .5, 1, .5], [.5, .5, .5, .5, 1]]}
        ids = lambda got: [i[-1] for i in got]  # noqa: E731
        # However pressing; not the other country's, near as it is.
        self.assertEqual(ids(news.similar(some, seed, like)), ["1", "2"])
        # Gone from the feeds, what is like it is still had; told again by another outlet first, it is itself.
        self.assertEqual(ids(news.similar(some[1:], seed, like)), ["2"])
        again = self.big(9, "Moscow objects", "Russia", told=[{"outlet": "B", "title": "Moscow objects", "link": "https://a.test/1?rss", "at": NOW}])
        self.assertEqual(ids(news.similar([again], seed, None)), ["9"])
        # By words alone, a word or two is not enough.
        self.assertEqual(ids(news.similar(some, seed, None)), ["1"])

    def test_the_headlines(self) -> None:
        some = [self.big(1, "Navy missiles strike Havana harbor", "Cuba", urgency="breaking"), self.big(2, "Havana harbor strike: what missiles hit", "Cuba"), self.big(3, "Cuba vows answer to missiles after harbor strike", "Cuba"),
                self.big(4, "Voters queue in Serbia", "Serbia", major=False)]
        said = lambda got: [(h["key"][:5], h["tracked"], [i[-1] for i in h["ids"]]) for h in got]  # noqa: E731
        votes, strike = news.tracks(some[3]), news.tracks(some[0])
        self.assertEqual(said(news.headlines(some, [], None, NOW)), [("headl", False, ["1", "2", "3"])])
        self.assertEqual(said(news.headlines(some, [votes], None, NOW)), [("headl", False, ["1", "2", "3"]), ("track", True, ["4"])])
        # The headline story itself tracked: once, as tracked. The newest tracked first.
        got = said(news.headlines(some, [votes, strike], {"ids": [strike["id"], *(s["id"] for s in some)], "rows": [[1] * 5] * 5}, NOW))
        self.assertEqual(got, [("track", True, ["1", "2", "3"]), ("track", True, ["4"])])
        # Nothing of it left: still there, to be let go of.
        self.assertEqual(said(news.headlines([], [votes], None, NOW)), [("track", True, [])])

    def test_what_morgan_makes_of_them(self) -> None:
        big = lambda n, title, **more: self.big(n, title, "Israel", **more)  # noqa: E731
        strike = [big(1, "Strike kills commander", urgency="breaking"), big(2, "Commander's funeral"), big(3, "Strike: what is known")]
        rally = [big(4, "Rally turns violent", urgency="breaking"), big(5, "Clashes at rally"), big(6, "After the rally", major=False)]
        some = [*strike, *rally, big(7, "Port opens", major=False)]
        ids = [s["id"] for s in some]
        # Near enough to be gathered, and each event's nearer each other.
        side = lambda n: 0 if n in (0, 1, 2, 7) else 1 if n < 6 else 2  # noqa: E731
        rows = [[.9 if side(a) == side(b) else .8 for b in range(8)] for a in range(8)]
        like = {"ids": ids, "rows": rows}
        said = lambda got: [(h["key"], h["name"], [i[-1] for i in h["ids"]]) for h in got]  # noqa: E731
        ask = news.to_sort(some, [], like, {}, NOW)
        self.assertEqual([(a["key"], a["ids"], a["stories"][0]["title"]) for a in ask], [("headline", ids, "Strike kills commander")])
        # The same stories in another order are the same asking.
        self.assertEqual(news.to_sort(some[::-1], [], like, {}, NOW), ask)
        answer = lambda events, stories: news.sorting(ask[0], {"ok": True, "events": events, "stories": stories})  # noqa: E731
        two = {"headline": answer(["Strike on commander", "Violent rally"], [1, 1, 1, 2, 2, 2, 0])}
        self.assertEqual(news.to_sort(some, [], like, two, NOW), [])
        self.assertEqual(said(news.headlines(some, [], like, NOW, two)), [("headline", "Strike on commander", ["1", "2", "3"]), ("headline:1", "Violent rally", ["4", "5", "6"])])
        # An event with nothing breaking in it is none.
        calm = [{**s, "urgency": "earlier"} if s in rally else s for s in some]
        self.assertEqual(said(news.headlines(calm, [], like, NOW, two)), [("headline", "Strike on commander", ["1", "2", "3"])])
        # One come since waits with the most of them, and Morgan is asked again.
        more, wider = [*some, big(8, "Strike: the answer")], {"ids": [*ids, "https://a.test/8"], "rows": rows}
        self.assertEqual(said(news.headlines(more, [], wider, NOW, two))[0][2], ["1", "2", "3", "8"])
        self.assertEqual(len(news.to_sort(more, [], wider, two, NOW)), 1)
        # No sense in it, or no answer: as gathered.
        for bad in ({}, {"ok": False}, {"ok": True, "events": ["A"], "stories": [1]}, {"ok": True, "events": ["A"], "stories": [0] * 7}, {"ok": True, "events": [], "stories": [None] * 7}):
            self.assertIsNone(news.sorting(ask[0], bad))
        self.assertEqual(said(news.headlines(some, [], like, NOW, {"headline": None})), [("headline", "Israel", [i[-1] for i in ids])])

    def test_what_morgan_parts_for_no_reason_is_put_back(self) -> None:
        ids = [f"s{n}" for n in range(9)]
        # Six of one event, whichever side of it they tell; two of another; one of neither.
        side = lambda n: 0 if n < 6 else 1 if n < 8 else 2  # noqa: E731
        like = {"ids": ids, "rows": [[1 if a == b else .82 if side(a) == side(b) else .72 for b in range(9)] for a in range(9)]}
        kept = {"of": ids, "events": [{"name": "Strike", "ids": ids[:3]}, {"name": "Reactions", "ids": ids[3:5]}, {"name": "Protest", "ids": ids[6:8]}], "other": [ids[5], ids[8]], "mine": 1}
        got = news._settled(kept, like)
        self.assertEqual([(e["name"], sorted(e["ids"])) for e in got["events"]], [("Strike", ids[:6]), ("Protest", ids[6:8])])
        self.assertEqual((got["other"], got["mine"]), ([ids[8]], 0))
        # The meanings not known: as Morgan said.
        self.assertEqual(news._settled(kept, None), kept)
        self.assertIsNone(news._settled(None, like))

    def test_what_morgan_makes_of_one_tracked(self) -> None:
        some = [self.big(n, title, "Israel", major=False) for n, title in enumerate(("Strike kills commander", "Commander's funeral", "Rally turns violent", "Clashes at rally"), 1)]
        seed = news.tracks(some[0])
        like = {"ids": [seed["id"], *(s["id"] for s in some)], "rows": [[1] * 5] * 5}
        ask, = news.to_sort(some, [seed], like, {}, NOW)
        was, news.HEADLINE_APART = news.HEADLINE_APART, 0  # Morgan's word taken as it is
        self.addCleanup(setattr, news, "HEADLINE_APART", was)
        self.assertEqual((ask["key"], len(ask["ids"]), len(ask["stories"])), (seed["id"], 4, 5))
        got = lambda stories: [(h["name"], h["title"], [i[-1] for i in h["ids"]]) for h in news.headlines(some, [seed], like, NOW, {seed["id"]: news.sorting(ask, {"ok": True, "events": ["Violent rally", "Strike on commander"], "stories": stories})})]  # noqa: E731
        self.assertEqual(got([2, 2, 2, 1, 1]), [("Strike on commander", "Strike kills commander", ["1", "2"])])
        # Its own story kept, wherever Morgan put it; and with it of no event, all as gathered.
        self.assertEqual(got([2, 1, 2, 2, 1])[0][2], ["1", "2", "3"])
        self.assertEqual(got([0, 2, 2, 1, 1]), [("Strike kills commander", "Strike kills commander", ["1", "2", "3", "4"])])

    def test_what_is_tracked_is_kept(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            r, (a, b) = newsread.Read(f"{d}/read.json"), (news.tracks(self.big(n, f"Story {n}", "Cuba")) for n in (1, 2))
            for t in (a, b, a):
                r.track(t)
            self.assertEqual(newsread.Read(r.path).tracked, [b, a])
            r.untrack(b["id"])
            self.assertEqual(newsread.Read(r.path).tracked, [a])

    def test_old_stories_are_left_out(self) -> None:
        self.assertEqual(news.told(news.read_feed("BBC", feed(("Old news in Paris", "", "https://a.test/1", 3 * 86400)), ""), NOW), [])

    def test_quakes(self) -> None:
        f = lambda mag, alert: {"properties": {"mag": mag, "alert": alert, "place": "10 km N of Lima, Peru", "url": "https://q.test", "time": NOW * 1000}, "geometry": {"coordinates": [-77, -12, 10]}}  # noqa: E731
        got = news.read_quakes(json.dumps({"features": [f(4.6, None), f(6.2, "green"), f(5.0, "orange")]}).encode())
        self.assertEqual([(s["title"][:13], s["level"], s["place"]["name"]) for s in got], [("Magnitude 6.2", 1, "Lima, Peru"), ("Magnitude 5.0", 2, "Lima, Peru")])

    def test_one_outlet_down_leaves_the_rest(self) -> None:
        def get(url: str) -> bytes:
            if "bbci" in url:
                raise OSError("down")
            if url == news.QUAKES:
                return b'{"features": []}'
            return b"<rss/>" if url == news.DISASTERS else feed(("Voting in Serbia", "", url, int(NOW - time.time()) + 60))
        was, news._get = news._get, get
        try:
            got = news.gather()
            self.assertEqual(got["missing"], ["BBC"])
            self.assertEqual(got["sources"]["BBC"], [0, 12])
            # Muted, it is not asked, and nothing is missing.
            got = news.gather({"BBC"})
            self.assertEqual((got["missing"], "BBC" in got["sources"]), ([], False))
        finally:
            news._get = was

    def test_the_globe_is_told_where_you_are(self) -> None:
        def here(location) -> str:
            owner = types.SimpleNamespace(desktop=types.SimpleNamespace(location=location))
            return news_panel.NewsBridge.here(types.SimpleNamespace(owner=owner))
        at = {"lat": 51.5, "lon": -0.12, "accuracy": 1000}
        self.assertEqual(json.loads(here(types.SimpleNamespace(on=lambda: True, last=lambda: at))), [51.5, -0.12])
        # Off, not known yet, or no location at all.
        self.assertEqual(here(types.SimpleNamespace(on=lambda: False, last=lambda: at)), "")
        self.assertEqual(here(types.SimpleNamespace(on=lambda: True, last=lambda: None)), "")
        self.assertEqual(here(None), "")

    def test_unread_is_counted_wherever_its_badge_is(self) -> None:
        def badged(one: bool = False, **bar) -> bool:
            desktop = types.SimpleNamespace(config={"bar": bar}, one_desktop=lambda: one)
            return news_panel.News._badged(types.SimpleNamespace(desktop=desktop))
        self.assertEqual([badged(shown=["news"]), badged(shown=["talaris"]), badged(one=True)], [True] * 3)
        self.assertEqual([badged(shown=["apps"]), badged(), badged(shown=["talaris"], newsBadge="none")], [False] * 3)


class Told(unittest.TestCase):
    """The news in words, for Morgan (news_told.py)."""

    def setUp(self) -> None:
        import news_told
        self.told = news_told
        items = [("Floods cut off Lagos", "Roads are under water.", "https://a/1", 600), ("Parliament votes in Oslo", "A narrow vote.", "https://a/2", 7200)]
        self.got = {"stories": news.told([*news.read_feed("BBC", feed(*items), ""), *news.read_feed("NPR", feed(("Floods cut off Lagos again", "Water rises.", "https://b/1", 300)), "")], NOW),
                    "at": NOW - 120, "sources": {"BBC": [1, 1], "NPR": [1, 1], "DW": [0, 1]}, "missing": ["DW"]}

    def ask(self, **ask) -> str:
        return self.told.told(self.got, {"links": {}, "muted": [], "tracked": [], **ask}, now=NOW)

    def test_what_there_is_with_who_says_so(self) -> None:
        text = self.ask()
        self.assertIn("read 2 min ago from 2 sources", text)
        self.assertIn("Parliament votes in Oslo — A narrow vote. (BBC; 2 h ago; Oslo)", text)

    def test_asked_about(self) -> None:
        self.assertIn("Floods", self.ask(about="the flooding in Lagos"))
        self.assertNotIn("Oslo", self.ask(about="the flooding in Lagos"))
        self.assertIn('No story of the last two days speaks of "zebras".', self.ask(about="zebras"))
        self.assertIn("No story", self.ask(about="the news"))

    def test_what_is_read_is_said_or_left_out(self) -> None:
        read = {"https://a/2": NOW}
        self.assertIn("Oslo; already read)", self.ask(links=read))
        self.assertNotIn("Oslo", self.ask(links=read, unread=True))
        every = {link: NOW for s in self.got["stories"] for link in newsread.links(s)}
        self.assertIn("has read everything pressing", self.ask(links=every, unread=True))

    def test_what_is_tracked(self) -> None:
        story = next(s for s in self.got["stories"] if "Lagos" in s["title"])
        text = self.ask(tracked=[news.tracks(story)])
        self.assertIn(f'A story the user tracks, "{story["title"]}":', text)
        self.assertEqual(text.count(f"{story['title']} —"), 1)

    def test_no_feed_answering_is_not_no_news(self) -> None:
        self.got["stories"] = []
        self.assertIn("could not be read", self.ask())

    def test_kept_a_while(self) -> None:
        with tempfile.TemporaryDirectory() as d, mock.patch.object(news, "gather", return_value={**self.got, "at": int(time.time())}) as gather:
            path = os.path.join(d, "n.json")
            self.told.gathered(set(), path)
            self.told.gathered({"DW"}, path)
            self.assertEqual(gather.call_count, 1)
            self.told.gathered({"DW"}, os.path.join(d, "m.json"))
            self.told.gathered(set(), os.path.join(d, "m.json"))
            self.assertEqual(gather.call_count, 3)


if __name__ == "__main__":
    unittest.main()
