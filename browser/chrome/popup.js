// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Talaris in Chrome: the button. Pressed, it reads the page in front and shows what it read, and can save the page to
// the project. The words go nowhere from here. What is never read is Firefox's list (plan.js, `kept`; read.js).

"use strict";

const $ = (id) => document.getElementById(id);
const say = (text, bad = false) => { $("said").textContent = text; $("said").classList.toggle("bad", bad); };

/** The page's words and whose telling they are, or why not: `{text, from}`, `{refused}`. */
async function read(tab) {
  if (!tab || !Plan.web(tab.url)) return { refused: "Nothing to read here" };
  if (Plan.kept(tab.url)) return { refused: "Not read: a private site" };
  if (Docs.exportOf(tab.url)) {
    const text = await Docs.read(tab.url);
    return text === null ? { refused: Docs.NOT_GIVEN } : { text, from: "Google" };
  }
  const [got] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["read.js"] }).catch(() => []);
  if (!got || !got.result) return { refused: "Chrome does not let this page be read" };
  if (got.result.refused) return { refused: "Not read: it asks for a password or a card" };
  return { text: got.result.text, from: "the page" };
}

/** Talaris (browser/host.py): the project in front and the look, as it says them; and what is asked, by name. */
function talaris(onDesktop) {
  const waiting = new Map();
  let n = 0, port = chrome.runtime.connectNative("talaris");
  port.onMessage.addListener((m) => {
    if (m.event === "desktop") return onDesktop(m);
    const w = waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    if (m.ok) w.done(m); else w.failed(new Error(m.error));
  });
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError; // read, or Chrome lists it as an error of the extension's
    port = null;
    for (const w of waiting.values()) w.failed(new Error("Talaris is not answering"));
    $("save").hidden = true;
    say("Talaris is not answering", true);
  });
  return (what, more) => new Promise((done, failed) => {
    if (!port) return failed(new Error("Talaris is not answering"));
    waiting.set(++n, { done, failed });
    port.postMessage({ ...more, id: n, do: what });
  });
}

(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  $("title").textContent = tab?.title || "";
  let project = null;
  const ask = talaris((m) => {
    Look.apply(m.look);
    project = m.project;
    $("save").hidden = !project?.id || !Plan.web(tab?.url);
    if (project?.name) $("save").textContent = `Save to ${project.name}`;
  });
  $("save").addEventListener("click", async () => {
    $("save").disabled = true;
    try {
      // Its title as it is now: a page still loading as the button was pressed had only its address.
      const now = await chrome.tabs.get(tab.id).catch(() => tab);
      const { saved } = await ask("save", { project: project.id, url: tab.url, title: now.title || tab.title });
      say(saved.already ? `Already in ${saved.title}` : "Saved");
    } catch (e) { say(e.message, true); $("save").disabled = false; }
  });
  const got = await read(tab);
  if (got.refused) { $("how").textContent = got.refused; return; }
  const count = (got.text.match(/\S+/g) || []).length;
  $("how").textContent = `${count.toLocaleString("en-US")} word${count === 1 ? "" : "s"}, from ${got.from}`;
  $("words").textContent = got.text;
  $("words").hidden = !got.text;
})();
