// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Settings: Your data: the store, backups, the core asked through the bridge. Loaded after settings.js, as one of its sections (settings.html):
// a closure of its own (`Data`) keeping its own state, reading `shared` and settings.js's helpers, and offering
// other sections only what it returns.

"use strict";

const Data = (() => {
  // ---------------------------------------------------------------- data

  /*
   * The entity store: its recovery key, its backups, and which projects are
   * sealed. Everything here is asked of the core (through the bridge, answered
   * later, so a backup does not freeze the page).
   */
  let vaultNow = null;

  const size = (n) => (n > 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

  async function loadData() {
    working("data-where", "Reading…");
    try {
      vaultNow = await core("GET", "/vault");
      drawData();
    } catch (e) {
      $("data-where").textContent = e.message;
      $("data-where").className = "note err";
    }
  }

  // Data → Search by meaning: on or off, the model server and its embedding model (Morgan's, unless chosen), and how the index stands.
  async function drawMeaning() {
    const host = $("meaning");
    if (!host) return;
    const m = shared.cfg.meaning || { on: false, url: "", model: "" };
    let st = null;
    try { st = await core("GET", "/meaning/status"); } catch { /* the core is away for a moment */ }
    const url = pel("input", { type: "text", spellcheck: "false", autocomplete: "off", placeholder: "http://host:11434", value: m.url || "" });
    const models = pel("span", { class: "what" });
    // Through Morgan (meaning.ts, `via`): its brain's model server makes them, and this machine reaches only the brain.
    const viaMorgan = m.via === "morgan";
    const listModels = async () => {
      if (viaMorgan) {
        models.replaceChildren(pel("small", {}, "Asking Morgan…"));
        const r = await Morgan.ask("ollama.models", {});
        const list = r && r.ok ? (r.embedding || []).map((x) => x.name) : null;
        models.replaceChildren(...(!list ? [pel("small", { class: "err" }, (r && r.error) || "Morgan did not answer")]
          : list.length ? list.map((name) => pel("button", { class: "t-btn" + (name === m.model ? " on" : ""), onclick: () => save({ meaning: { ...(shared.cfg.meaning || {}), model: name } }) }, name))
          : [pel("small", {}, "Morgan's model server has no embedding model")]));
        return;
      }
      const at = url.value.trim();
      if (!at) { models.replaceChildren(pel("small", {}, "Set the address first")); return; }
      models.replaceChildren(pel("small", {}, "Looking…"));
      try {
        const list = await core("GET", `/meaning/models?url=${encodeURIComponent(at)}`);
        models.replaceChildren(...(list.length ? list.map((name) => pel("button", { class: "t-btn" + (name === m.model ? " on" : ""), onclick: () => save({ meaning: { ...(shared.cfg.meaning || {}), url: at, model: name } }) }, name))
          : [pel("small", {}, "It has no embedding model")]));
      } catch (e) { models.replaceChildren(pel("small", { class: "err" }, e.message)); }
    };
    // Morgan's model server's address copied here, for this computer to ask directly: not the same as Made by, Morgan's brain.
    const useMorgans = pel("button", { class: "t-btn", title: "Put the address Morgan's brain uses here; this computer still asks it directly", onclick: async () => {
      const r = await Morgan.ask("config.get");
      if (!r || !r.ok || !(r.ollama || {}).url) { say("Morgan did not say its model server", true); return; }
      save({ meaning: { ...(shared.cfg.meaning || {}), url: r.ollama.url, model: r.embedModel || m.model } });
    } }, "Copy Morgan's address");
    useMorgans.hidden = !shared.morganHere;
    url.addEventListener("keydown", (e) => { if (e.key === "Enter") save({ meaning: { ...(shared.cfg.meaning || {}), url: url.value.trim() } }); });
    const said = !st ? "" : st.error ? `Stopped: ${st.error}`
      : st.indexing ? `Indexing… ${st.items} found so far, ${st.pending} to go`
      : `${st.items} things, ${st.passages} passages${st.pending ? `, ${st.pending} waiting` : ""}${st.last ? ` · looked ${when(st.last)}` : ""}`;
    host.replaceChildren(
      pel("div", { class: "row" }, pel("span", { class: "name" }, "On"), pel("span", { class: "what" }, Morgan.mgSwitch(Boolean(m.on), (on) => save({ meaning: { ...(shared.cfg.meaning || {}), on } })))),
      ...(shared.morganHere || viaMorgan ? [pel("div", { class: "row" }, pel("span", { class: "name" }, "Made by", pel("small", {}, viaMorgan
        ? "Morgan's brain asks its own model server: this computer reaches only the brain"
        : "This computer asks the model server itself")),
        pel("span", { class: "what" }, segOf([["morgan", "Morgan's brain"], ["server", "A model server"]], viaMorgan ? "morgan" : "server",
          (via) => save({ meaning: { ...(shared.cfg.meaning || {}), via } }))))] : []),
      ...(viaMorgan ? [] : [pel("div", { class: "row" }, pel("span", { class: "name" }, "Model server", pel("small", {}, "Ollama, or anything with the OpenAI-style API")), pel("span", { class: "what" }, url, useMorgans))]),
      pel("div", { class: "row" }, pel("span", { class: "name" }, "Embedding model", pel("small", {}, m.model ? `Now: ${m.model}. Changing it makes the index again` : "Not chosen")), models),
      pel("div", { class: "row" }, pel("span", { class: "name" }, "Index", pel("small", { class: st && st.error ? "err" : "" }, said)),
        pel("span", { class: "what" }, pel("button", { class: "t-btn", disabled: !m.on || !m.model ? "" : null, onclick: async (e) => {
          e.target.disabled = true; say("Indexing…");
          try { const r = await core("POST", "/meaning/reindex"); say(`${r.embedded} embedded`); } catch (x) { say(x.message, true); }
          drawMeaning();
        } }, "Index now"))));
    if (m.url || viaMorgan) listModels();
    drawReading();
  }

  // Data → Reading files: when files are looked at for anything new or changed (meaning.ts, `scan`), Scan now,
  // and how far it is — drawn again every second or so while it reads, so the bar moves.
  const SCAN = [["change", "As they change"], ["idle", "While idle"], ["schedule", "Once a day"], ["manual", "Only when asked"]];
  const KIND_READ = { file: "file", page: "page", task: "task", person: "person", project: "project", event: "event" };
  let readingTimer = null;
  let noWordsOpen = false;   // the list of files that gave no words, shown
  async function drawReading() {
    const host = $("reading");
    if (!host) return;
    clearTimeout(readingTimer);
    const m = shared.cfg.meaning || {};
    let st = null;
    try { st = await core("GET", "/meaning/status"); } catch { /* the core is away for a moment */ }
    if (!st) { host.replaceChildren(pel("p", { class: "note" }, "The core is not answering just now.")); return; }
    const scan = m.scan || "change";
    const pick = pel("span", { class: "seg" }, ...SCAN.map(([k, label]) => pel("button", { class: k === scan ? "on" : "", onclick: () => k !== scan && save({ meaning: { ...m, scan: k } }) }, label)));
    const at = pel("input", { type: "time", value: m.at || "03:00", style: "width:auto" });
    at.addEventListener("change", () => save({ meaning: { ...m, scan: "schedule", at: at.value || "03:00" } }));
    const managed = Boolean((shared.cfg.power || {}).managed);
    const hint = scan === "change" ? "As soon as a file changes"
      : scan === "idle" ? (managed ? "When you're away" : "When the screen is locked")
      : scan === "schedule" ? "Once a day, at the time below"
      : "When you press Scan now";
    const busy = st.indexing || st.scanning;
    const f = st.files || { read: 0, nowords: 0, waiting: 0 };
    const counts = `${f.read} read · ${f.nowords} with no words · ${f.waiting} waiting${st.lastScan ? ` · last looked ${when(st.lastScan)}` : ""}`;
    const progress = busy && st.of
      ? pel("span", { class: "what", style: "flex-direction:column;align-items:stretch;min-width:260px" },
          pel("span", { class: "rd-doing" }, st.doing ? `Reading ${KIND_READ[st.doingKind] || "thing"}: ${st.doing}` : "Reading…", ` — ${st.done} of ${st.of}`),
          pel("span", { class: "track rd-bar" }, pel("i", { style: `width:${Math.round((100 * st.done) / Math.max(1, st.of))}%` })))
      : pel("span", { class: "what" }, pel("button", { class: "t-btn", disabled: !m.on || !m.model ? "" : null, onclick: async (e) => {
          e.target.disabled = true; say("Looking for new and changed files…");
          setTimeout(drawReading, 600);
          try { const r = await core("POST", "/meaning/scan"); say(`${r.read} read${r.changed ? `, ${r.changed} linked or changed` : ""}`); } catch (x) { say(x.message, true); }
          drawReading();
        } }, "Scan now"));
    // The files that gave no words: listed on asking, each (or all) read again.
    const again = async (keys, label) => {
      say(`Reading ${label} again…`);
      setTimeout(drawReading, 600);
      try { const r = await core("POST", "/meaning/read-again", keys ? { keys } : {}); say(`${r.again} read again`); } catch (x) { say(x.message, true); }
      drawReading();
    };
    let noWords = null;
    if (noWordsOpen && f.nowords) { try { noWords = await core("GET", "/meaning/nowords"); } catch { noWords = []; } }
    const noWordsRow = f.nowords && m.on ? pel("div", { class: "row" },
      pel("span", { class: "name" }, "Files that gave no words", pel("small", {}, "Found by name only")),
      pel("span", { class: "what" },
        pel("button", { class: "t-btn", onclick: () => { noWordsOpen = !noWordsOpen; drawReading(); } }, noWordsOpen ? "Hide" : `Show ${f.nowords}`),
        pel("button", { class: "t-btn", disabled: busy ? "" : null, onclick: () => again(null, `all ${f.nowords}`) }, "Read all again"))) : null;
    const where = (x) => [x.path ? `${x.projectName} / ${x.path}` : x.abs ? x.abs.replace(/^\/home\/[^/]+/, "~") : `Stored in ${x.projectName}`,
      x.on.length ? `on ${x.on.join(", ")}` : ""].filter(Boolean).join(" · ");
    const noWordsList = noWords ? noWords.map((x) => pel("div", { class: "row rd-file" },
      pel("span", { class: "name" }, x.name, pel("small", {}, where(x))),
      pel("span", { class: "what" }, pel("button", { class: "t-btn", disabled: busy ? "" : null, onclick: () => again([x.key], x.name) }, "Read again")))) : [];
    // Pictures with no words in them, described by Morgan's vision model (heymorgan's `describe`).
    const describeRow = pel("div", { class: "row" },
      pel("span", { class: "name" }, "Describe pictures through Morgan", pel("small", { class: m.describe !== false && st.morganAway ? "err" : "" },
        m.describe === false ? "Off" : st.morganAway ? "Not working: Morgan isn't answering" : "Working")),
      pel("span", { class: "what" }, Morgan.mgSwitch(m.describe !== false, (on) => save({ meaning: { ...m, describe: on } }))));
    host.replaceChildren(...[
      pel("div", { class: "row" }, pel("span", { class: "name" }, "Look for new and changed files", pel("small", {}, hint)), pel("span", { class: "what" }, pick)),
      shared.morganHere ? describeRow : null,
      scan === "schedule" ? pel("div", { class: "row" }, pel("span", { class: "name" }, "At"), pel("span", { class: "what" }, at)) : null,
      pel("div", { class: "row" }, pel("span", { class: "name" }, "Files", pel("small", { class: st.error ? "err" : "" }, st.error ? `Not working: ${st.error}` : !m.on ? "Off" : counts)), progress),
      noWordsRow,
      ...noWordsList,
    ].filter(Boolean));
    // Drawn again while it reads, or files wait, and Data is on show.
    if ((busy || f.waiting) && $("data").classList.contains("on")) readingTimer = setTimeout(drawReading, busy ? 1000 : 5000);
  }

  /*
   * Demo mode (demo.py, the core's demo.ts): a made-up world — projects,
   * tasks, people, notes, events — to show Talaris off, kept apart from yours.
   * Each button starts Talaris again, so each asks once more first.
   */
  function drawDemo() {
    shared.bridge.demo((text) => {
      const d = JSON.parse(text || "{}");
      $("demo-note").textContent = d.on
        ? "This is the demo: everything here is made up, and none of it is yours. Yours is as you left it."
        : "A made-up world of projects, tasks, people, pages, files and events, to show Talaris off — fresh each time it is entered. Yours is not touched, and no plugin runs there.";
      $("demo-what").textContent = d.on ? "On — Talaris restarts to leave" : "Off — Talaris restarts to enter";
      const ask = (label, sure, verb) => {
        const b = el("button", { class: "t-btn" }, label);
        b.addEventListener("click", () => {
          if (!Kit.ask(b, { ask: sure })) return;
          b.disabled = true;
          b.textContent = "Restarting…";
          shared.bridge.demoMode(verb);
        });
        return b;
      };
      $("demo-buttons").replaceChildren(...(d.on
        ? [ask("Leave demo", "Leave and restart?", "leave"), ask("Reset demo", "Make it afresh?", "reset")]
        : [ask("Enter demo", "Restart into the demo?", "enter")]));
    });
  }

  function drawData() {
    drawDemo();
    IO.drawExport();
    const v = vaultNow;
    if (!v) return;
    drawMeaning();
    $("data-where").className = "note";
    $("data-where").textContent = "People, events, notes, tasks and projects, kept encrypted in ~/.local/share/talaris.";
    shared.bridge.demo((text) => { if (JSON.parse(text || "{}").on) $("data-where").textContent = "The demo's people, events, notes, tasks and projects, made up, in ~/.local/share/talaris-demo."; });
    $("data-locked").hidden = !v.locked;
    $("data-open").hidden = !!v.locked;
    if (v.locked) { $("data-locked-why").textContent = v.locked; return; }

    // The recovery key: shown until it is said to be kept, then never again.
    if (v.pending) {
      $("recovery").replaceChildren(
        el("p", { class: "note" }, "Write this down or put it in your password manager. It is the only way to open a backup, or this store if the keyring loses its key. It is shown until you say it is kept, and never again."),
        el("div", { class: "recovery-key" }, v.pending),
        el("div", { class: "data-buttons" },
          el("button", { class: "t-btn", onclick: () => { shared.bridge.copyText(v.pending); say("Copied"); } }, "Copy"),
          el("button", { class: "t-btn", onclick: () => core("POST", "/vault/recovery-kept").then(() => { say("Kept"); loadData(); }, (e) => say(e.message, true)) }, "I have kept it")));
    } else {
      $("recovery").replaceChildren(el("div", { class: "row" },
        el("span", { class: "name" }, "Kept", el("small", {}, "Shown once; Talaris does not have it")),
        el("span", { class: "what" }, el("button", { class: "t-btn", onclick: replaceRecovery }, "Replace…"))));
    }

    const b = v.backups;
    const d = (shared.cfg && shared.cfg.data) || {};
    $("backup-folder").textContent = d.backupFolder || "~/.local/share/talaris/backups";
    seg("backup-schedule", [["off", "Never"], ["daily", "Daily"], ["weekly", "Weekly"]], d.schedule || "off", (schedule) => save({ data: { schedule } }));
    slider("backup-keep", d.keep || 7, (n) => `${n}`, (keep) => save({ data: { keep } }));
    const last = b.last;
    $("backup-last").textContent = b.error ? `Failed: ${b.error}`
      : last ? `${when(last.at)} · ${last.objects} things · ${size(last.bytes)} · format check ${last.check}` : "None yet";
    $("backup-last").className = b.error || (last && last.check === "failed") ? "err" : "";
    Display.drawRevive();
    drawSealed();
  }

  function replaceRecovery() {
    $("recovery").replaceChildren(
      el("p", { class: "note" }, "A new recovery key. Backups made from now on need it; backups already made still need the old one."),
      el("div", { class: "data-buttons" },
        el("button", { class: "t-btn", onclick: drawData }, "Cancel"),
        el("button", { class: "t-btn", onclick: () => core("POST", "/vault/recovery/replace").then(loadData, (e) => say(e.message, true)) }, "Make a new one")));
  }

  async function drawSealed() {
    let projects = [];
    try { projects = await core("GET", "/projects"); } catch { /* said elsewhere */ }
    const sealed = new Set(vaultNow.encryptedProjects || []);
    $("sealed-projects").replaceChildren(...projects.map((p) => {
      const sw = el("button", { class: "switch" + (sealed.has(p.id) ? " on" : ""), title: "Encrypted" });
      sw.addEventListener("click", async () => {
        const on = !sealed.has(p.id);
        sw.disabled = true;
        say(on ? `Encrypting ${p.name}…` : `Decrypting ${p.name}…`);
        try {
          const r = await core("PUT", `/projects/${encodeURIComponent(p.id)}/encrypted`, { on });
          say(`${p.name}: ${r.files} files ${on ? "sealed" : "opened"}`);
          loadData();
        } catch (e) { say(e.message, true); sw.disabled = false; }
      });
      return el("div", { class: "row" }, el("span", { class: "name" }, p.name, el("small", {}, p.code || "")), el("span", { class: "what" }, sw));
    }));
  }

  return { drawData, loadData };
})();
