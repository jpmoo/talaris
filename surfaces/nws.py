# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
The US National Weather Service, for when Open-Meteo is down (location.py): asked only then, and answered in
Open-Meteo's own shape — `current`, `hourly`, `daily`, `timezone` — so nothing that reads the weather knows which it
came from. Free, no key; the United States only (anywhere else it has no forecast, and this says so by failing).

Two questions: where the point is on its grid (`/points`, which also gives the place's time zone), and that grid
square's forecast — by the hour (about a week) and by the day (each day's high, its night's low). Now is the hour
under way. The words it gives ("Mostly Sunny", "Chance Rain Showers") are read into Open-Meteo's weather codes.
"""

from __future__ import annotations

import json
import re
import urllib.request

AGENT = {"User-Agent": "Talaris desktop weather", "Accept": "application/geo+json"}


def _get(url: str) -> dict:
    with urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=15) as reply:
        return json.loads(reply.read().decode("utf-8"))


#: NWS's words, read into the weather codes the rest of Talaris draws (location.SKY): the first that matches.
_WORDS = [
    (r"thunder|t-storm", 95), (r"blizzard|heavy snow", 75), (r"snow shower", 85), (r"snow|flurr", 71),
    (r"sleet|ice pellet", 77), (r"freezing rain|freezing drizzle", 66), (r"heavy rain", 65), (r"shower", 80),
    (r"drizzle", 51), (r"rain", 63), (r"fog|haze|smoke|mist", 45), (r"overcast|^cloudy|mostly cloudy", 3),
    (r"partly", 2), (r"mostly (sunny|clear)", 1), (r"sunny|clear|fair", 0),
]


def code_of(words: str) -> int:
    w = words.lower()
    for pattern, code in _WORDS:
        if re.search(pattern, w):
            return code
    return 3


def forecast(lat: float, lon: float, fahrenheit: bool) -> dict:
    """The forecast for a point, as Open-Meteo would give it. Raises where NWS has none (outside the US)."""
    point = _get(f"https://api.weather.gov/points/{lat:.4f},{lon:.4f}")["properties"]
    hourly = _get(point["forecastHourly"])["properties"]["periods"]
    daily = _get(point["forecast"])["properties"]["periods"]
    if not hourly:
        raise ValueError("no forecast")

    def temp(p: dict) -> float:
        t = float(p["temperature"])
        if p.get("temperatureUnit", "F") == "F":
            return t if fahrenheit else (t - 32) * 5 / 9
        return t * 9 / 5 + 32 if fahrenheit else t

    def rain(p: dict) -> int:
        return int((p.get("probabilityOfPrecipitation") or {}).get("value") or 0)

    hours = {"time": [], "temperature_2m": [], "weather_code": [], "is_day": [], "precipitation_probability": []}
    for p in hourly:
        hours["time"].append(p["startTime"][:16])
        hours["temperature_2m"].append(temp(p))
        hours["weather_code"].append(code_of(p.get("shortForecast", "")))
        hours["is_day"].append(1 if p.get("isDaytime") else 0)
        hours["precipitation_probability"].append(rain(p))
    # Each day: its daytime high and code, and the night after it for the low. A forecast starting at night (asked in
    # the evening) begins with tonight, whose day is today: its low, with today's high from the hours still ahead.
    days: dict[str, dict] = {}
    for p in daily:
        day = p["startTime"][:10]
        d = days.setdefault(day, {"hi": None, "lo": None, "code": None, "rain": 0})
        if p.get("isDaytime"):
            d["hi"], d["code"] = temp(p), code_of(p.get("shortForecast", ""))
        else:
            d["lo"] = temp(p)
            d["code"] = d["code"] if d["code"] is not None else code_of(p.get("shortForecast", ""))
        d["rain"] = max(d["rain"], rain(p))
    for day, d in days.items():
        same = [t for t, at in zip(hours["temperature_2m"], hours["time"]) if at.startswith(day)]
        if d["hi"] is None and same:
            d["hi"] = max(same)
        if d["lo"] is None and same:
            d["lo"] = min(same)
    dates = [k for k, d in sorted(days.items()) if d["hi"] is not None and d["lo"] is not None]
    now = hourly[0]
    return {
        "timezone": point.get("timeZone", ""),
        "current": {"time": now["startTime"][:16], "temperature_2m": temp(now), "apparent_temperature": temp(now),
                    "weather_code": code_of(now.get("shortForecast", "")), "is_day": 1 if now.get("isDaytime") else 0},
        "hourly": hours,
        "daily": {"time": dates, "weather_code": [days[k]["code"] for k in dates], "temperature_2m_max": [days[k]["hi"] for k in dates],
                  "temperature_2m_min": [days[k]["lo"] for k in dates], "precipitation_probability_max": [days[k]["rain"] for k in dates]},
        "source": "nws",
    }
