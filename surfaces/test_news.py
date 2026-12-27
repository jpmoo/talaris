# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""The news read, placed and sorted (news.py, newsplaces.py), from feeds made up here: nothing is fetched."""

from __future__ import annotations

import json
import sys
import time
import unittest
from email.utils import formatdate
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import news  # noqa: E402
from newsplaces import where  # noqa: E402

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

    def test_whole_names_as_written(self) -> None:
        self.assertIsNone(self.at("How to roast a turkey for us all"))
        self.assertIsNone(self.at("The omani-style chair"))
        self.assertEqual(self.at("Niger votes"), "Niger")
        self.assertEqual(self.at("New Mexico's film boom"), "New Mexico")

    def test_the_summary_speaks_when_the_title_does_not(self) -> None:
        self.assertEqual(self.at("Dozens hurt in crush", "It happened in Lagos on Sunday"), "Lagos")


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
            self.assertEqual(news.gather()["missing"], ["BBC"])
        finally:
            news._get = was


if __name__ == "__main__":
    unittest.main()
