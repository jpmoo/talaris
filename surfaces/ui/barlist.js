// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// What the bar can show, said once: its items, the order of each region by default, and what is off until asked for.
// The bar (bar.js, barlayout.js) and Settings' page read it as a script; Settings' checks (settings.py, bar_list) read
// it as JSON — so what follows the "=" stays JSON. Two copies kept by hand drifted: Review, on the bar's, was refused
// by Settings' (2026-12-14).
const BAR_LIST = {
  "items": ["where", "ask", "morgan", "new", "tasks", "people", "files", "canvas", "writing", "review", "day", "time", "weather", "loc", "theme", "net", "bt", "vol", "bat", "bat-n", "shot", "clipboard", "bell", "power", "net-n", "vol-n", "bright", "bright-n", "rotate", "fitness"],
  "regions": {
    "start": ["where", "ask", "morgan", "new", "tasks", "people", "files", "canvas", "writing", "review"],
    "middle": ["clock", "weather", "fitness"],
    "end": ["loc", "tray", "shot", "clipboard", "theme", "net", "bt", "vol", "bright", "rotate", "bat", "settings", "bell", "power"]
  },
  "optIn": ["bright", "net-n"]
};
