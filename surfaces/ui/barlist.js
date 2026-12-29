// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// What the bar can show, said once: its items, the order of each region by default, and what is off until asked for.
// `library`: more it can show (baritems.js), each off until asked for, with its name and the region it is first put in.
// The bar (bar.js, barlayout.js) and Settings' page read it as a script; Settings' checks (settings.py, bar_list) read
// it as JSON — so what follows the "=" stays JSON. Two copies kept by hand drifted: Review, on the bar's, was refused
// by Settings' (2026-12-14).
const BAR_LIST = {
  "items": ["where", "ask", "morgan", "new", "tasks", "people", "files", "canvas", "writing", "review", "day", "time", "weather", "loc", "theme", "net", "bt", "vol", "bat", "bat-n", "shot", "clipboard", "bell", "power", "net-n", "vol-n", "bright", "bright-n", "rotate", "osk", "fitness",
    "next", "due", "timer", "music", "cpu", "mem", "temp", "disk", "speed", "sun", "moon", "zone", "count", "words", "sleep", "pulse",
    "steps", "heart", "score", "hrv", "oxygen", "tracker", "feels", "rain", "hilo", "tomorrow", "week", "free", "left", "watts", "fan", "load", "uptime", "updates", "news", "talaris", "apps"],
  "regions": {
    "start": ["where", "ask", "morgan", "new", "tasks", "people", "files", "canvas", "writing", "review"],
    "middle": ["clock", "weather", "fitness"],
    "end": ["loc", "tray", "shot", "clipboard", "theme", "net", "bt", "vol", "bright", "rotate", "osk", "bat", "settings", "bell", "power"]
  },
  "optIn": ["bright", "net-n", "next", "due", "timer", "music", "cpu", "mem", "temp", "disk", "speed", "sun", "moon", "zone", "count", "words", "sleep", "pulse",
    "steps", "heart", "score", "hrv", "oxygen", "tracker", "feels", "rain", "hilo", "tomorrow", "week", "free", "left", "watts", "fan", "load", "uptime", "updates", "news", "talaris", "apps"],
  "library": {
    "next": {"name": "Next event", "kind": "Your day", "region": "middle"},
    "talaris": {"name": "Talaris menu", "kind": "Talaris", "region": "start"},
    "apps": {"name": "Applications", "kind": "Talaris", "region": "start"},
    "news": {"name": "News", "kind": "Talaris", "region": "start"},
    "due": {"name": "Tasks due", "kind": "Your day", "region": "middle"},
    "timer": {"name": "Next timer", "kind": "Your day", "region": "middle"},
    "count": {"name": "Countdown", "kind": "Your day", "region": "middle"},
    "words": {"name": "Your words", "kind": "Your day", "region": "middle"},
    "music": {"name": "Now playing", "kind": "Your day", "region": "middle"},
    "zone": {"name": "Second clock", "kind": "Time and sky", "region": "middle"},
    "sun": {"name": "Sunrise and sunset", "kind": "Time and sky", "region": "middle"},
    "moon": {"name": "Moon", "kind": "Time and sky", "region": "middle"},
    "sleep": {"name": "Sleep", "kind": "Health", "region": "middle"},
    "pulse": {"name": "Resting pulse", "kind": "Health", "region": "middle"},
    "cpu": {"name": "Processor", "kind": "This computer", "region": "end"},
    "mem": {"name": "Memory", "kind": "This computer", "region": "end"},
    "temp": {"name": "Temperature", "kind": "This computer", "region": "end"},
    "disk": {"name": "Disk", "kind": "This computer", "region": "end"},
    "speed": {"name": "Network speed", "kind": "This computer", "region": "end"},
    "steps": {"name": "Steps", "kind": "Health", "region": "middle"},
    "heart": {"name": "Heart rate", "kind": "Health", "region": "middle"},
    "score": {"name": "Sleep score", "kind": "Health", "region": "middle"},
    "hrv": {"name": "Heart rate variability", "kind": "Health", "region": "middle"},
    "oxygen": {"name": "Blood oxygen", "kind": "Health", "region": "middle"},
    "tracker": {"name": "Tracker battery", "kind": "Health", "region": "middle"},
    "feels": {"name": "Feels like", "kind": "Time and sky", "region": "middle"},
    "rain": {"name": "Chance of rain", "kind": "Time and sky", "region": "middle"},
    "hilo": {"name": "High and low", "kind": "Time and sky", "region": "middle"},
    "tomorrow": {"name": "Tomorrow's weather", "kind": "Time and sky", "region": "middle"},
    "week": {"name": "Week number", "kind": "Time and sky", "region": "middle"},
    "free": {"name": "Free until", "kind": "Your day", "region": "middle"},
    "left": {"name": "Battery time left", "kind": "This computer", "region": "end"},
    "watts": {"name": "Power use", "kind": "This computer", "region": "end"},
    "fan": {"name": "Fan speed", "kind": "This computer", "region": "end"},
    "load": {"name": "Load", "kind": "This computer", "region": "end"},
    "uptime": {"name": "Time since start", "kind": "This computer", "region": "end"},
    "updates": {"name": "Updates waiting", "kind": "This computer", "region": "end"}
  }
};
