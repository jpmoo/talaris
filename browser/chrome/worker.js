// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Talaris in Chrome, behind the button: the page you have settled on, handed to Talaris by itself while it says so
// (settle.js, Morgan's Musings). The line to Talaris keeps this running; Chrome puts it away without one, and a tab or a
// window gone to starts it again.

"use strict";

importScripts("plan.js", "docs.js", "settle.js", "common.js");

let never = [], ask = null;
const settle = Settle.make({
  front: async () => {
    const w = await chrome.windows.getLastFocused({ populate: true, windowTypes: ["normal", "app"] });
    return w.focused && !w.incognito ? w.tabs.find((t) => t.active) || null : null;
  },
  may: (tab) => Plan.web(tab.url) && !tab.incognito && !Plan.kept(tab.url, never),
  read: (tab) => read(tab, never),
  send: (page) => (ask ? ask("looked", page) : null),
});
function connect() {
  ask = talaris((m) => {
    if (m.event === "desktop") never = Array.isArray(m.never) ? m.never : [];
    if ("reads" in m) settle.told(m.reads);
  }, () => { ask = null; settle.told(0); setTimeout(connect, 10_000); });
}
connect();
const look = () => settle.look();
chrome.tabs.onActivated.addListener(look);
chrome.tabs.onUpdated.addListener((_id, change) => { if (change.url || change.status === "complete") look(); });
chrome.windows.onFocusChanged.addListener(look);
// Started with Chrome, not at the first press.
chrome.runtime.onStartup.addListener(look);
chrome.runtime.onInstalled.addListener(look);
