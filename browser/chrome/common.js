// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Talaris in Chrome: what the button (popup.js) and what runs behind it (worker.js) both do: read a page, and ask Talaris.
// What is never read is Firefox's list (plan.js, `kept`; read.js), and the sites named in Talaris's settings.

"use strict";

/** The page's words and whose telling they are, or why not: `{text, from}`, `{refused}`. */
async function read(tab, never = []) {
  if (!tab || !Plan.web(tab.url)) return { refused: "Nothing to read here" };
  if (Plan.kept(tab.url, never)) return { refused: "Not read: a private site" };
  if (Docs.exportOf(tab.url)) {
    const text = await Docs.read(tab.url);
    return text === null ? { refused: Docs.NOT_GIVEN } : { text, from: "Google" };
  }
  const [got] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["read.js"] }).catch(() => []);
  if (!got || !got.result) return { refused: "Chrome does not let this page be read" };
  if (got.result.refused) return { refused: "Not read: it asks for a password or a card" };
  return { title: got.result.title, text: got.result.text, from: "the page", writing: got.result.writing, mailed: got.result.mailed };
}

/** Talaris (browser/host.py): what it says unasked, to `onSaid`; what is asked of it, by name; and `onGone`, when it goes. */
function talaris(onSaid, onGone) {
  const waiting = new Map();
  let n = 0, port = chrome.runtime.connectNative("talaris");
  port.onMessage.addListener((m) => {
    if (m.event) return onSaid(m);
    const w = waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    if (m.ok) w.done(m); else w.failed(new Error(m.error));
  });
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError; // read, or Chrome lists it as an error of the extension's
    port = null;
    for (const w of waiting.values()) w.failed(new Error("Talaris is not answering"));
    onGone();
  });
  return (what, more) => new Promise((done, failed) => {
    if (!port) return failed(new Error("Talaris is not answering"));
    waiting.set(++n, { done, failed });
    port.postMessage({ ...more, id: n, do: what });
  });
}
