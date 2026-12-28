# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
The news, for its map (news_panel.py): outlets' own feeds read, each story put where its words say it is
(newsplaces.py), sorted by kind and by how pressing it is, and the same story from several outlets made one.

Nothing is asked but the feeds, as any reader asks for them: no account, no place, nothing about who is reading.
What a story is about is worked out here from its words and the section it came in, so it is a good guess, not a fact.
"""

from __future__ import annotations

import html
import json
import math
import re
import time
import urllib.request
import xml.etree.ElementTree as ET
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime

from newsplaces import PLACES, WORDS, named, region, where

BBC, NYT = "https://feeds.bbci.co.uk/news", "https://rss.nytimes.com/services/xml/rss/nyt"
#: outlet, its feed, and the kind its section says when a story's words do not.
FEEDS = [
    *(("BBC", f"{BBC}/{p}/rss.xml", k) for p, k in (
        ("world", ""), ("world/africa", ""), ("world/asia", ""), ("world/europe", ""), ("world/latin_america", ""), ("world/middle_east", ""),
        ("world/us_and_canada", ""), ("business", "economy"), ("technology", "science"), ("science_and_environment", "science"),
        ("entertainment_and_arts", "culture"), ("health", "health"))),
    *(("New York Times", f"{NYT}/{p}.xml", k) for p, k in (
        ("World", ""), ("US", ""), ("Politics", "politics"), ("Business", "economy"), ("Technology", "science"), ("Science", "science"),
        ("Health", "health"), ("Arts", "culture"))),
    ("Al Jazeera", "https://www.aljazeera.com/xml/rss/all.xml", ""),
    ("NPR", "https://feeds.npr.org/1004/rss.xml", ""),
    ("DW", "https://rss.dw.com/rdf/rss-en-world", ""),
    ("France 24", "https://www.france24.com/en/rss", ""),
    ("CBC", "https://www.cbc.ca/webfeed/rss/rss-world", ""),
    ("Sky News", "https://feeds.skynews.com/feeds/rss/world.xml", ""),
    ("PBS", "https://www.pbs.org/newshour/feeds/rss/world", ""),
    ("ABC Australia", "https://www.abc.net.au/news/feed/51120/rss.xml", ""),
    ("The Hindu", "https://www.thehindu.com/news/international/feeder/default.rss", ""),
]
QUAKES = "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson"
DISASTERS = "https://www.gdacs.org/xml/rss.xml"
#: How far back the map goes, and the most of one answer read.
OLDEST_S = 48 * 3600
MOST_BYTES = 3_000_000

#: The kinds of news, and the words that say each. Said in the title they count for more.
KINDS = {
    "conflict": r"wars?|warfare|air ?strikes?|strikes? (?:on|kill|hit)|attack(?:s|ed)?|troops|soldiers?|military|missiles?|drones?|rockets?|shell(?:ing|ed)|bomb(?:s|ed|ing|ard)?|ceasefire|truce|"
                r"militants?|militia|rebels?|insurgen\w+|offensive|frontline|front line|invasion|invad\w+|hostages?|Hamas|Hezbollah|Houthis?|Taliban|jihadist\w*|terror\w*|coup|gunmen|navy|warships?|nuclear weapons?|combat|commander|army|armies|submarines?|Boko Haram|cease-fires?|airspace",
    "disaster": r"earthquakes?|quakes?|tsunami|hurricane|typhoon|cyclone|tornado(?:es)?|floods?|flooding|flooded|wildfires?|bushfires?|landslides?|mudslides?|volcan\w+|erupt\w*|avalanche|"
                r"storms?|drought|heat ?wave|blizzard|plane crash|train crash|derail\w*|collid\w+|collision|crash(?:es|ed)?|capsiz\w+|stampede|crush(?:es)?|collaps\w+|blaze|(?<!Israeli )(?<!Russian )fire kills|fires?\b.{0,40}\b(?:dead|killed)|explosion|blast|rescue(?:rs|d)?|evacuat\w+",
    "politics": r"elections?|electoral|votes?|voters?|voting|ballots?|polls?|president\w*|prime minister|premier(?! league)|parliament\w*|ministers?|government|coalition|opposition|senat\w+|congress\w*|lawmakers?|"
                r"legislat\w+|diploma\w+|summit|treaty|sanctions?|referendum|protest\w*|demonstrat\w+|rally|ambassador|foreign (?:minister|policy)|white house|visas?|immigration|migrants?|asylum|deport\w*|impeach\w*|constitution\w*",
    "economy": r"econom\w+|inflation|tariffs?|trade (?:deal|war|talks)|markets?|stocks?|shares|investors?|banks?|banking|interest rates?|central bank|jobs|unemployment|wages|budget|debt|oil prices?|gas prices?|"
               r"compan(?:y|ies)|business\w*|retail\w*|sales|profits?|bankruptcy|currency|GDP|recession|merger|takeover|billion deal|exports?|imports?|factory|factories|housing",
    "justice": r"court|judge|trial|jury|convict\w+|sentenced?|prison|jail\w*|police|arrest\w*|murder\w*|kill(?:er|ing) of|shooting(?! down)|shot dead|stabb\w+|charged with|lawsuit|sued|sues|fraud|corruption|"
               r"investigat\w+|suspects?|kidnap\w*|abduct\w*|traffick\w+|cartels?|gangs?|heist|robbery|stolen|rape|abuse|extradit\w+|manhunt",
    "health": r"health|hospitals?|doctors?|patients?|virus|disease|outbreak|epidemic|pandemic|vaccin\w+|cancer|ebola|cholera|measles|malaria|mpox|flu|covid|drug (?:trial|approval)|medicines?|medical|mental health|famine|malnutrition|surge(?:ry|on)|obesity|diabetes",
    "science": r"scien\w+|research\w*|space|nasa|rocket launch|satellites?|astronaut\w*|moon|mars|climate|emissions|carbon|species|wildlife|fossils?|dinosaurs?|archaeolog\w+|AI|artificial intelligence|"
               r"chatbots?|tech|technology|robots?|software|cyber\w*|hack(?:ed|ers?|ing)|chips?|semiconductors?|quantum|telescope|environment\w*|conservation\w*|El Ni[nñ]o",
    "culture": r"films?|movies?|cinema|Hollywood|Bollywood|composers?|maestro|orchestras?|soundtracks?|actors?|actress\w*|directors? of|music\w*|singers?|albums?|concerts?|rapper|bands?|artists?|art|museums?|books?|novels?|authors?|theat(?:er|re)|opera|ballet|dance|"
               r"festivals?|fashion|celebrit\w+|television|TV|Netflix|Oscars?|Grammys?|heritage|cathedral|recipes?|religio\w+|pilgrim\w*|pope|traditions?",
    "sport": r"premier league|NBA|NFL|EPL|goalkeeper|batter|bowler|stumps|Big Bash|football\w*|soccer|cricket\w*|rugby|tennis|olympics?|olympic|world cup|championships?|tournament|league|match|coach|athletes?|formula 1|grand prix|boxing|basketball|baseball|golf|marathon|FIFA|medal|Test (?:win|series|match)",
}
#: Said in a title, there is no doubt of it, whatever else is: a stampede at a concert is no concert.
_SURE = re.compile(r"\b(earthquakes?|tsunami|hurricane|typhoon|cyclone|stampede|crowd crush\w*|collid\w+|capsiz\w+|derail\w*|plane crash|landslides?|heat ?wave|flood(?:s|ing|ed)?|wildfires?|engulfs?)\b", re.I)
#: Names and sayings whose words say another thing alone: Star Wars is no war, Boxing Day no boxing. Taken out first, with what is put in their place.
_SAYINGS = [(re.compile(rf"\b(?:{w})\b", re.I), to) for w, to in (
    (r"Star Wars|Jaws|Hunger Games|Game of Thrones|Harry Potter|Call of Duty|War and Peace|Marvel|box office", "film"),
    (r"(?:trade|price|tariff|bidding) wars?", "tariffs"), (r"(?:heart|panic|asthma) attacks?", "medical"), (r"cyber ?-?attacks?", "cyber"),
    (r"Boxing Day|Awami League|Arab League|Ivy League|(?:tech|crypto|Wall Street) giants?|Red Cross|culture wars?|(?:post|pre)-?war|war of words|under fire|in the wake|art of", " "))]
_KINDS = {k: re.compile(rf"\b(?:{w})\b", re.I) for k, w in KINDS.items()}
#: A page kept going all day, or a look back: about the news, but not a thing that happened.
_BREAKING = re.compile(r"^\W*(breaking|live|just in)\b|\bbreaking news\b", re.I)
_NOT_NEWS = re.compile(r"^(watch|listen|quiz|podcast|in pictures|photos?|opinion|newsletter|crossword|corrections?|weekly quiz)\b\W*|"
                       r"\b(week in pictures|news quiz|what to (?:watch|read|stream)|review:|gift guide|best (?:books|movies|films|albums|tv|shows))\b", re.I)
_SMALL = set("a an and are as at after amid be been but by for from has have he her his how in into is it its more new not of off on or our out over s say says said she than that the their them they this to "
             "under up was were what when where who why will with you your first last year years day days week people could would may about against before between during".split())


def _text(node, *names: str) -> str:
    for name in names:
        for child in node:
            if child.tag.rpartition("}")[2] == name and (child.text or "").strip():
                return child.text.strip()
    return ""


def plain(text: str) -> str:
    """Words alone, of a feed's own markup."""
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]*>", " ", html.unescape(text)))).strip()


def brief(text: str, most: int = 320) -> str:
    """What is under a title, ended at a sentence if one ends in time, else at a word."""
    if len(text) <= most:
        return text
    cut = text[:most]
    end = max(cut.rfind(". "), cut.rfind("? "), cut.rfind("! "))
    return cut[:end + 1] if end > most / 3 else cut.rpartition(" ")[0].rstrip(",;:") + "…"


def when(text: str) -> int:
    """A feed's date in epoch seconds, or 0."""
    for read in (parsedate_to_datetime, lambda t: datetime.fromisoformat(t.replace("Z", "+00:00"))):
        try:
            at = read(text)
            # No zone said ("-0000" too): Greenwich's, not this machine's.
            return int((at if at.tzinfo else at.replace(tzinfo=timezone.utc)).timestamp())
        except (TypeError, ValueError, IndexError):
            continue
    return 0


def kind_of(title: str, summary: str, section: str = "") -> str:
    """What a story is about: the kind its words say most, its section speaking for the doubtful; "other" if nothing says."""
    for saying, to in _SAYINGS:
        title, summary = saying.sub(to, title), saying.sub(to, summary)
    score = {k: 3 * len(set(m.lower() for m in r.findall(title) if m != "ai")) + len(set(m.lower() for m in r.findall(summary) if m != "ai")) for k, r in _KINDS.items()}
    if _SURE.search(title):
        score["disaster"] += 5
    if section:
        score[section] += 3.5
    # The season says little: only what nothing else speaks for.
    if re.search(r"\bChristmas\b", title, re.I):
        score["culture"] += .5
    best = max(score, key=lambda k: score[k])
    return best if score[best] else "other"


def read_feed(outlet: str, text: bytes, section: str) -> list[dict]:
    """The stories in a feed (RSS 2 or 1), each with its place if its words name one."""
    out = []
    for item in ET.fromstring(text).iter():
        if item.tag.rpartition("}")[2] != "item":
            continue
        title, link = plain(_text(item, "title")), _text(item, "link")
        at = when(_text(item, "pubDate", "date"))
        if not title or not link.startswith(("https://", "http://")) or not at or _NOT_NEWS.search(title):
            continue
        summary = brief(plain(_text(item, "description")))
        tags = tuple(c.text for c in item if c.tag.rpartition("}")[2] == "category" and c.text and str(c.get("domain", "")).endswith("nyt_geo"))
        place = where(title, summary, tags)
        out.append({"outlet": outlet, "title": title, "link": link, "summary": summary, "at": at, "kind": kind_of(title, summary, section),
                    "breaking": bool(_BREAKING.search(title)), "place": place})
    return out


def read_quakes(text: bytes) -> list[dict]:
    """Earthquakes strong enough to be news: 5.5 and up, or any USGS expects harm from."""
    out = []
    for f in json.loads(text).get("features", []):
        p, (lon, lat, *_) = f["properties"], f["geometry"]["coordinates"]
        mag, alert = p.get("mag") or 0, p.get("alert") or "green"
        if mag < 5.5 and alert == "green":
            continue
        out.append({"outlet": "USGS", "title": f"Magnitude {mag:.1f} earthquake, {p.get('place') or 'at sea'}", "link": p.get("url") or "", "at": int(p["time"] / 1000), "kind": "disaster",
                    "summary": "Tsunami information has been issued." if p.get("tsunami") else "", "breaking": False, "level": 2 if alert in ("orange", "red") or mag >= 7 else 1 if mag >= 6 else 0,
                    "place": {"name": (p.get("place") or "At sea").rpartition(" of ")[2], "lat": lat, "lon": lon, "country": (p.get("place") or "").rpartition(", ")[2], "city": True}})
    return out


def country(place: dict) -> str:
    """A place's country, by the one name it has here: GDACS says Democratic Republic of Congo, the table DR Congo."""
    said = place["country"]
    return PLACES[WORDS[said][0]]["country"] if said in WORDS else said


def read_disasters(text: bytes) -> list[dict]:
    """GDACS's floods, cyclones, eruptions and fires it rates orange or red. (Earthquakes are USGS's.)"""
    out = []
    for item in ET.fromstring(text).iter("item"):
        level, what = _text(item, "alertlevel"), _text(item, "eventtype")
        point = _text(item, "point").split()
        if level not in ("Orange", "Red") or what == "EQ" or len(point) != 2:
            continue
        country = _text(item, "country").split(",")[0]
        out.append({"outlet": "GDACS", "title": re.sub(r"^(Orange|Red) ", "", plain(_text(item, "title"))).strip().capitalize(), "link": _text(item, "link").replace("http://", "https://"),
                    "summary": brief(plain(_text(item, "description"))), "at": when(_text(item, "datemodified", "pubDate")), "kind": "disaster", "breaking": False,
                    "level": 2 if level == "Red" else 1, "place": {"name": country or "At sea", "lat": float(point[0]), "lon": float(point[1]), "country": country, "city": True}})
    return out


def _words(text: str) -> set[str]:
    return {re.sub(r"(ing|ed|es|s)$", "", w) for w in re.findall(r"[\w]+", text.lower().replace("’s", "").replace("'s", "")) if w not in _SMALL and len(w) > 1}


def together(stories: list[dict]) -> list[dict]:
    """The same story told by several made one, the newest telling first; the same link in two sections, once."""
    groups: list[dict] = []
    seen: set[str] = set()
    for s in sorted(stories, key=lambda s: -s["at"]):
        key = s["link"].partition("?")[0]
        if key in seen:
            continue
        seen.add(key)
        words = _words(s["title"])
        rich = words | _words(s["summary"][:160])
        best, most = None, 0.0
        for g in groups:
            if s["outlet"] in ("USGS", "GDACS") and g["outlets"] & {s["outlet"]}:
                continue
            same_place = bool(s["place"] and g["place"] and s["place"]["country"] == g["place"]["country"])
            shared = len(words & g["words"]) / max(1, min(len(words), len(g["words"])))
            wide = len(rich & g["rich"]) / max(1, min(len(rich), len(g["rich"])))
            like = max(shared, wide * 1.15) + (.1 if same_place else -.1)
            if like > most and abs(s["at"] - g["at"]) < 36 * 3600 and len(words & g["rich"]) >= 3:
                best, most = g, like
        if best and most >= .5:
            best["told"].append(s)
            best["outlets"].add(s["outlet"])
        else:
            groups.append({"told": [s], "outlets": {s["outlet"]}, "words": words, "rich": rich, "place": s["place"], "at": s["at"]})
    return groups


def major(told: list[dict], outlets: int, now: float) -> bool:
    """How big, whatever its age: told widely, or a grave disaster. A story can be this and breaking both."""
    return outlets >= 4 or max(s.get("level", 0) for s in told) == 2 or (outlets >= 3 and now - max(s["at"] for s in told) < 12 * 3600)


def urgency(told: list[dict], outlets: int, now: float) -> str:
    """"breaking": said to be, or several outlets with it within two hours; or "major" (above);
    "new": the last six hours; "earlier"."""
    first, last = min(s["at"] for s in told), max(s["at"] for s in told)
    level = max(s.get("level", 0) for s in told)
    if now - last < 3 * 3600 and (any(s["breaking"] for s in told) or (outlets >= 2 and now - first < 2 * 3600) or (level == 2 and now - first < 6 * 3600)):
        return "breaking"
    if major(told, outlets, now):
        return "major"
    return "new" if now - last < 6 * 3600 else "earlier"


def told(stories: list[dict], now: float | None = None) -> list[dict]:
    """The stories as the map takes them, the most pressing first."""
    now = now or time.time()
    out = []
    for g in together([s for s in stories if 0 < now - s["at"] < OLDEST_S or 0 <= s["at"] - now < 900]):
        every = g["told"]
        placed = [s["place"] for s in every if s["place"]]
        # Where most of them say it is; a city before its country.
        place = max(placed, key=lambda p: (sum(q["country"] == p["country"] for q in placed), p["city"], sum(q["name"] == p["name"] for q in placed))) if placed else None
        kinds = [s["kind"] for s in every]
        lead = every[0]
        # One link an outlet: its newest.
        links = sorted({s["outlet"]: s for s in reversed(every)}.values(), key=lambda s: -s["at"])
        out.append({"id": lead["link"].partition("?")[0], "title": lead["title"], "summary": lead["summary"], "at": max(s["at"] for s in every),
                    "kind": max(kinds, key=kinds.count), "urgency": urgency(every, len(g["outlets"]), now), "major": major(every, len(g["outlets"]), now), "outlets": len(g["outlets"]),
                    "place": {k: place[k] for k in ("name", "lat", "lon", "country")} | {"country": country(place), "region": region(place)} if place else None,
                    "told": [{"outlet": s["outlet"], "title": s["title"], "link": s["link"], "at": s["at"]} for s in links]})
    rank = {"breaking": 0, "major": 1, "new": 2, "earlier": 3}
    return sorted(out, key=lambda s: (rank[s["urgency"]], not s["major"], -s["at"]))


#: The headline story: how few stories make one, how lately the newest was told, and how alike two must be.
HEADLINE_LEAST = 3
HEADLINE_FRESH_S = 12 * 3600
HEADLINE_LIKE = 4.5
#: And by the meaning model, where it can be asked: on real ones (2026-12-28), stories of one attack came to 0.73–0.88
#: of each other, and to 0.74 at most of any other story but the same kind of thing elsewhere (hence one country).
HEADLINE_MEANT = 0.75
#: How much nearer each other than each other's two of Morgan's events must be to be two: on real ones (2026-12-28), one
#: event's sides (a strike, the tension before it) came to 0.02–0.05, two events of one country to 0.08–0.11.
HEADLINE_APART = 0.07
#: How many of a headline's stories Morgan is given to sort, at most (its `group` takes 80).
SORT_MOST = 80
_PLACE_WORDS = set().union(*(_words(w) for w in WORDS))


def pressing(stories: list[dict]) -> list[dict]:
    """Those a headline story is made of."""
    return [s for s in stories if s["major"] or s["urgency"] == "breaking"]


def gist(story: dict) -> str:
    """What the meaning model is given of a story."""
    return f"{story['title']}. {story['summary'][:200]}"


def _countries(story: dict) -> set[str]:
    """The countries a story is about: where it is, and those its titles name."""
    said = {PLACES[name]["country"] for title in (story["title"], *(t["title"] for t in story["told"])) for name, plain, _ in named(title) if plain > 1}
    return said | ({story["place"]["country"]} if story["place"] else set())


def _likeness(stories: list[dict], like: dict | None):
    """
    How near two of the stories are, by where they stand among them, as a share of what makes them of one event: 1 is
    enough. By what they mean (`like`, from the meaning model: `{ids, rows}`, each one's likeness to each); that not
    known, by the words they share that few others have.
    """
    words = [_words(" ".join([s["title"], s["summary"][:200], *(t["title"] for t in s["told"])])) - _PLACE_WORDS for s in stories]
    common: dict[str, int] = {}
    for some in words:
        for w in some:
            common[w] = common.get(w, 0) + 1
    # What a word shared is worth: more, the fewer stories have it.
    worth = {w: math.log(max(len(stories), 100) / n) for w, n in common.items()}
    row = {k: n for n, k in enumerate((like or {}).get("ids", []))}

    def near(a: int, b: int) -> float:
        x, y = row.get(stories[a]["id"]), row.get(stories[b]["id"])
        if x is not None and y is not None:
            return like["rows"][x][y] / HEADLINE_MEANT
        shared = words[a] & words[b]
        return sum(worth[w] for w in shared) / HEADLINE_LIKE if len(shared) >= 2 else 0.0
    return near


def headline(stories: list[dict], like: dict | None = None, now: float | None = None) -> dict | None:
    """
    The one event several breaking or major stories are about — an attack, what was said of it, how it looked there —
    as `{name, ids}`: the country it is in, and its stories, in the order given. Those make it one, and must have both
    kinds among them, breaking news and major; then every other story of it is had too, however small. None if there is no
    such thing today.

    Stories of one country are of one event if they are near each other (`_likeness`); one that is so with less than
    half of the rest is another matter that happened there. Of several events, the most told.
    """
    now = now or time.time()
    near = _likeness(stories, like)
    by_country: dict[str, list[int]] = {}
    for i, s in enumerate(stories):
        if s["major"] or s["urgency"] == "breaking":
            for c in _countries(s):
                by_country.setdefault(c, []).append(i)

    best, most = None, 0
    for name, those in by_country.items():
        # The least like the rest left out, one at a time, until all that stay belong.
        while len(those) >= HEADLINE_LEAST:
            ties = {a: sum(near(a, b) >= 1 for b in those if b != a) for a in those}
            least = min(reversed(those), key=lambda a: ties[a])
            if ties[least] * 2 >= len(those) - 1:
                break
            those = [a for a in those if a != least]
        some = [stories[i] for i in those]
        # It is where it happened, not who did it: most of its stories are there.
        there = sum(bool(s["place"]) and s["place"]["country"] == name for s in some)
        if len(some) < HEADLINE_LEAST or there * 2 <= len(some) or now - max(s["at"] for s in some) > HEADLINE_FRESH_S:
            continue
        if not any(s["major"] for s in some) or not any(s["urgency"] == "breaking" for s in some):
            continue
        size = sum(s["outlets"] for s in some)
        if size > most:
            best, most = (name, those), size
    if not best:
        return None
    name, core = best
    # Those not pressing: near most of what made it one, or near them all taken together.
    known = {k for k in (like or {}).get("ids", [])}
    for i, s in enumerate(stories):
        if i in core or ((c := _countries(s)) and name not in c):
            continue
        # In meaning a little less near will do for one that names the country: all that may be of it is wanted, and what is
        # about another matter there can come too (Israel's protests with its strikes; no measure tried told them apart).
        # Below this, a large country's news came in whole. By words alone, more of them (as `similar`).
        enough = (.95 if name in c else 1) if s["id"] in known else 1.6
        how = [near(i, j) for j in best[1]]
        if sum(n >= enough for n in how) * 2 > len(how) or sum(min(n, 1.5 * enough) for n in how) / len(how) >= enough:
            core = [*core, i]
    return {"name": name, "ids": [stories[i]["id"] for i in sorted(core)]}


def tracks(story: dict) -> dict:
    """What is kept of a story to track it by (newsread.py): enough to know what is like it once it is gone itself."""
    return {"id": f"track:{story['id']}", "title": story["title"], "summary": story["summary"][:200], "place": story["place"],
            "links": [story["id"], *(t["link"].partition("?")[0] for t in story["told"])]}


def similar(stories: list[dict], tracked: dict, like: dict | None = None) -> list[str]:
    """
    The stories of a tracked one's event, however pressing, by id: itself; those near it; and those near it and them
    taken together, so that what is told of the event from another side is had too. One about another country alone is not, by where the
    tracked one is, not all it names: the Kremlin on Cuba is of Cuba, and would bring in all of Russia's war.
    """
    every = [{**tracked, "told": []}, *stories]
    near, at = _likeness(every, like), tracked["place"] and tracked["place"]["country"]
    # By words alone, with nothing else to say they belong, more of them are asked for.
    enough = 1 if tracked["id"] in (like or {}).get("ids", []) else 1.6
    own = {i for i, s in enumerate(stories, 1) if {s["id"], *(t["link"].partition("?")[0] for t in s["told"])} & set(tracked["links"])}
    could = [i for i, s in enumerate(stories, 1) if i not in own and (not at or not (c := _countries(s)) or at in c)]
    first = [0, *own, *(i for i in could if near(0, i) >= enough)]
    # Each one's nearness counted no higher than half as much again as is needed: one alike in every word speaks for itself, not for the rest.
    more = [i for i in could if i not in first and sum(min(near(i, j), 1.5 * enough) for j in first) / len(first) >= enough] if len(first) > 2 else []
    return [s["id"] for i, s in enumerate(stories, 1) if i in first or i in more]


def _gathered(stories: list[dict], tracked: list[dict], like: dict | None, now: float | None) -> tuple[dict | None, list[tuple[dict, list[str]]]]:
    """What is gathered by likeness: the headline story, and each tracked with its own, the newest first."""
    return headline(stories, like, now), [(t, similar(stories, t, like)) for t in reversed(tracked)]


def to_sort(stories: list[dict], tracked: list[dict], like: dict | None, sorted_: dict, now: float | None = None) -> list[dict]:
    """
    What Morgan has yet to sort (its `group`): `{key, ids, stories}` each, a headline's stories as gathered, and as Morgan
    is to be given them. Always in one order, that a doubtful one is not in at one asking and out at the next; and not
    again until they change. A tracked story is given with its own, to know which event is its.
    """
    by = {s["id"]: s for s in stories}
    top, held = _gathered(stories, tracked, like, now)
    out = []
    for key, first, ids in [*([("headline", None, top["ids"])] if top else []), *((t["id"], t, ids) for t, ids in held)]:
        ids = sorted(ids)[:SORT_MOST - 1]
        if len(ids) < HEADLINE_LEAST or (sorted_.get(key) or {}).get("of") == ids:
            continue
        out.append({"key": key, "ids": ids, "stories": [{"title": s["title"], "text": s["summary"][:200]} for s in [*([first] if first else []), *(by[i] for i in ids)]]})
    return out


def sorting(asked: dict, answer: dict) -> dict | None:
    """Morgan's answer to one of `to_sort`, as it is kept: `{of, events: [{name, ids}], other, mine}`; None if it makes no sense."""
    names, said, ids = answer.get("events"), answer.get("stories"), asked["ids"]
    if not answer.get("ok") or not isinstance(names, list) or not isinstance(said, list) or len(said) != len(asked["stories"]):
        return None
    own = said[0] if len(said) > len(ids) else None
    said = said[len(said) - len(ids):]
    events = [{"name": str(name), "ids": [i for i, e in zip(ids, said) if e == n]} for n, name in enumerate(names, 1)]
    if not any(len(e["ids"]) > 1 and e["name"].strip() for e in events):
        return None
    return {"of": ids, "events": events, "other": [i for i, e in zip(ids, said) if e == 0], "mine": own - 1 if own else None}


def _settled(kept: dict | None, like: dict | None) -> dict | None:
    """
    What Morgan made of some stories (`sorting`), with what it parted for no good reason put back: asked twice of the same
    ones, it may call an event's build-up, or what was said of it, an event of its own, or leave half of them out. Two of
    its events are two only if the stories of each are nearer each other than they are the other's, in meaning; and so with
    each it said was of none. As it said, where the meanings are not known.
    """
    row = {k: n for n, k in enumerate((like or {}).get("ids", []))}
    if not kept or not kept["events"] or any(i not in row for i in kept["of"]):
        return kept

    def near(some: list[str], others: list[str]) -> float | None:
        pairs = [like["rows"][row[a]][row[b]] for a in some for b in others if a != b]
        return sum(pairs) / len(pairs) if pairs else None

    def apart(some: list[str], others: list[str]) -> float:
        within = [n for n in (near(some, some), near(others, others)) if n is not None]
        return sum(within) / len(within) - near(some, others) if within and some and others else 1.0
    out: list[dict] = []
    order = sorted(range(len(kept["events"])), key=lambda n: -len(kept["events"][n]["ids"]))
    mine = None
    for n in order:
        e = kept["events"][n]
        to = min(out, key=lambda o: apart(e["ids"], o["ids"]), default=None)
        if not to or apart(e["ids"], to["ids"]) >= HEADLINE_APART:
            to = {"name": e["name"], "ids": []}
            out.append(to)
        to["ids"] = [*to["ids"], *e["ids"]]
        if n == kept["mine"]:
            mine = out.index(to)
    # Each against the events as they then stand, not against those joined before it.
    whole, other = [list(e["ids"]) for e in out], []
    for i in kept["other"]:
        n = min(range(len(out)), key=lambda n: apart([i], whole[n]))
        if apart([i], whole[n]) < HEADLINE_APART:
            out[n]["ids"].append(i)
        else:
            other.append(i)
    return {**kept, "events": out, "other": other, "mine": mine}


def _fits(ids: list[str], kept: dict | None) -> bool:
    """Whether what Morgan said of some stories is still of these: most of them the same. New ones wait with the rest until it is asked again."""
    return bool(kept) and len(set(ids) & set(kept["of"])) * 2 > len(ids)


def _split(stories: list[dict], top: dict, kept: dict | None, now: float) -> list[dict]:
    """The headline story as Morgan sorted it: each event of it that would be one by itself (`headline`), by Morgan's name for it."""
    if not _fits(top["ids"], kept):
        return [top]
    by, out = {s["id"]: s for s in stories}, []
    new = set(top["ids"]) - set(kept["of"])
    most = max(kept["events"], key=lambda e: len(e["ids"]))
    for e in kept["events"]:
        ids = [i for i in top["ids"] if i in e["ids"] or (e is most and i in new)]
        some = [by[i] for i in ids]
        if len(some) >= HEADLINE_LEAST and any(s["major"] for s in some) and any(s["urgency"] == "breaking" for s in some) and now - max(s["at"] for s in some if s["major"] or s["urgency"] == "breaking") <= HEADLINE_FRESH_S:
            out.append({"name": e["name"] or top["name"], "ids": ids})
    return out


def headlines(stories: list[dict], tracked: list[dict], like: dict | None = None, now: float | None = None, sorted_: dict | None = None) -> list[dict]:
    """
    What stands at the top of the list, `{key, name, ids, tracked}` each: the headline story, unless it is one tracked; then
    the tracked, the newest first, each with its story's own `title`. With what Morgan made of them (`sorted_`, by key:
    `sorting`) they are put right by it: what is about another matter left out, two events in one parted, and each named.
    """
    now, sorted_ = now or time.time(), {k: _settled(v, like) for k, v in (sorted_ or {}).items()}
    top, held = _gathered(stories, tracked, like, now)
    out, had = [], set()
    for t, ids in held:
        kept, name = sorted_.get(t["id"]), t["title"]
        # The event the tracked story is of; and it is always of its own.
        if _fits(ids, kept) and kept["mine"] is not None and len(kept["events"][kept["mine"]]["ids"]) > 1:
            mine = kept["events"][kept["mine"]]
            own = {s["id"] for s in stories if {s["id"], *(x["link"].partition("?")[0] for x in s["told"])} & set(t["links"])}
            ids, name = [i for i in ids if i in mine["ids"] or i in own or i not in kept["of"]], mine["name"] or name
        out.append({"key": t["id"], "name": name, "title": t["title"], "ids": [i for i in ids if i not in had], "tracked": True})
        had |= set(ids)
    tops = [e for e in _split(stories, top, sorted_.get("headline"), now) if len(had & set(e["ids"])) * 2 < len(e["ids"])] if top else []
    said = {i for e in tops for i in e["ids"]}
    return [*({"key": f"headline:{n}" if n else "headline", **e, "tracked": False} for n, e in enumerate(tops)), *({**h, "ids": [i for i in h["ids"] if i not in said]} for h in out)]


def _get(url: str) -> bytes:
    ask = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (feed reader)", "Accept": "application/rss+xml, application/xml, application/json, */*"})
    with urllib.request.urlopen(ask, timeout=12) as reply:
        return reply.read(MOST_BYTES)


def gather(muted: frozenset | set = frozenset()) -> dict:
    """Every feed read at once: `{stories, at, missing, sources}`: `missing` the outlets none of whose feeds answered,
    `sources` every outlet with how many of its feeds did, of how many. The `muted` are not asked, and are in neither."""
    jobs = [(o, u, lambda b, o=o, k=k: read_feed(o, b, k)) for o, u, k in FEEDS] + [("USGS", QUAKES, read_quakes), ("GDACS", DISASTERS, read_disasters)]
    jobs = [j for j in jobs if j[0] not in muted]
    got, answered = [], []
    with ThreadPoolExecutor(8) as pool:
        asked = {pool.submit(lambda u=u, r=r: r(_get(u))): o for o, u, r in jobs}
        for done in as_completed(asked):
            try:
                got += done.result()
                answered.append(asked[done])
            except Exception:  # noqa: BLE001 — one outlet down, or its feed not a feed today: the rest stand
                continue
    return {"stories": told(got), "at": int(time.time()), "missing": sorted({o for o, _, _ in jobs} - set(answered)),
            "sources": {o: [answered.count(o), sum(o == x for x, _, _ in jobs)] for o, _, _ in jobs}}


def alike(stories: list[dict], tracked: list[dict], ask: Callable[..., tuple[int, str]]) -> dict | None:
    """
    How near in meaning stories are, each to each, and the tracked, by the meaning model Settings has: the core's, asked
    by `ask` (core.py's `call`). None with none in reach, or with nothing tracked and too little pressing to make a
    headline of. Not on the screen's thread.
    """
    if not tracked and len(pressing(stories)) < HEADLINE_LEAST:
        return None
    some = [*tracked, *stories][:400]
    status, text = ask("POST", "/meaning/likeness", json.dumps({"texts": [gist(s) for s in some]}), timeout=20)
    try:
        rows = json.loads(text).get("rows") if status == 200 else None
    except (ValueError, AttributeError):
        rows = None
    return {"ids": [s["id"] for s in some], "rows": rows} if rows else None


def sort_out(asks: list[dict], command: Callable[[str, float], str]) -> dict:
    """What Morgan makes of each (`to_sort`), by key: its local model's work, a few seconds each, asked by `command`
    (morgan.py's). None where it could not say. Not on the screen's thread."""
    out = {}
    for ask in asks:
        try:
            answer = json.loads(command(f"group {json.dumps({'stories': ask['stories']})}", 60))
        except ValueError:
            answer = {}
        answer = answer if isinstance(answer, dict) else {}
        out[ask["key"]] = sorting(ask, answer)
        if not answer.get("ok"):
            break  # not running, or too old to know how: nor will it for the next
    return out
