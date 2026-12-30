// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Talaris in Chrome: the button. Pressed, it reads the page in front and shows what it read, and can save the page to
// the project. The words it shows go nowhere from here.

"use strict";

const $ = (id) => document.getElementById(id);
const say = (text, bad = false) => { $("said").textContent = text; $("said").classList.toggle("bad", bad); };

(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  $("title").textContent = tab?.title || "";
  let project = null, heard;
  // The sites never read come from Talaris first; without it, those that never are.
  const never = Promise.race([new Promise((r) => { heard = r; }), new Promise((r) => setTimeout(r, 1000, []))]);
  const ask = talaris((m) => {
    if (m.event !== "desktop") return;
    heard(m.never || []);
    Look.apply(m.look);
    project = m.project;
    $("save").hidden = !project?.id || !Plan.web(tab?.url);
    if (project?.name) $("save").textContent = `Save to ${project.name}`;
  }, () => { $("save").hidden = true; say("Talaris is not answering", true); });
  $("save").addEventListener("click", async () => {
    $("save").disabled = true;
    try {
      // Its title as it is now: a page still loading as the button was pressed had only its address.
      const now = await chrome.tabs.get(tab.id).catch(() => tab);
      const { saved } = await ask("save", { project: project.id, url: tab.url, title: now.title || tab.title });
      say(saved.already ? `Already in ${saved.title}` : "Saved");
    } catch (e) { say(e.message, true); $("save").disabled = false; }
  });
  const got = await read(tab, await never);
  if (got.refused) { $("how").textContent = got.refused; return; }
  const count = (got.text.match(/\S+/g) || []).length;
  $("how").textContent = `${count.toLocaleString("en-US")} word${count === 1 ? "" : "s"}, from ${got.from}`;
  $("words").textContent = got.text;
  $("words").hidden = !got.text;
})();
