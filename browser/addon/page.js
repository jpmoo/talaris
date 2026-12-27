// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// How the add-on's own pages (the sidebar, its settings) ask the background for things, and hear what changed.

"use strict";

const Page = (() => {
  const port = browser.runtime.connect({ name: "page" });
  const waiting = new Map();
  const hears = [];
  let n = 0;
  port.onMessage.addListener((m) => {
    const w = waiting.get(m.id);
    if (w) { waiting.delete(m.id); return m.error ? w.failed(new Error(m.error)) : w.done(m.got); }
    for (const h of hears) h(m);
  });
  const ask = (what, more = {}) => new Promise((done, failed) => { const id = ++n; waiting.set(id, { done, failed }); port.postMessage({ ...more, id, ask: what }); });
  return { ask, talaris: (what, more = {}) => ask("talaris", { what, more }), hear: (h) => hears.push(h) };
})();
