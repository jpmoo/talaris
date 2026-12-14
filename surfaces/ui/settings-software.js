// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Settings: Applications (software.py) and Updates (updates.py). Loaded after settings.js, as one of its sections (settings.html):
// a closure of its own (`Software`) keeping its own state, reading `shared` and settings.js's helpers, and offering
// other sections only what it returns.

"use strict";

const Software = (() => {
  // ---- Applications (software.py): what is installed, from where, and Remove — asked of the process, which checks first.
  const SW_KIND = { deb: "Package", snap: "Snap", flatpak: "Flatpak", appimage: "AppImage", own: "Your launcher entry", other: "Installed by hand" };
  let swList = null, swAsk = null; // the list; the one being asked about: {id, plan, busy}
  // What the process says as it works (software.py), connected by settings-main.js: the list, what removing one would
  // take with it, and whether it went.
  function softwareListed(text) { swList = JSON.parse(text); drawSoftware(); }
  function softwarePlanned(text) { const p = JSON.parse(text); if (swAsk && swAsk.id === p.id) { swAsk.plan = p; drawSoftware(); } }
  function softwareRemoved(text) {
    const r = JSON.parse(text);
    say(r.ok ? `${r.title} removed` : `${r.title} not removed: ${r.error}`, !r.ok);
    if (r.ok) loadSoftware(); else { swAsk = null; drawSoftware(); }
  }
  const swSize = (b) => !b ? "" : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${Math.round(b / 1e6)} MB` : `${Math.max(1, Math.round(b / 1e3))} kB`;
  function loadSoftware() {
    swList = null; swAsk = null;
    $("sw-count").textContent = "Reading…";
    drawSoftware();
    shared.bridge.softwareList();
  }
  function drawSoftware() {
    if (!swList) { $("sw-list").replaceChildren(); return; }
    const q = $("sw-find").value.trim().toLowerCase();
    const shown = swList.filter((x) => !q || `${x.title} ${x.name} ${SW_KIND[x.kind]}`.toLowerCase().includes(q));
    $("sw-count").textContent = `${swList.length} applications`;
    $("sw-list").replaceChildren(...shown.flatMap((x) => {
      const kind = x.web ? "Web app" : SW_KIND[x.kind];
      const what = [kind, x.kind === "deb" || x.kind === "snap" || x.kind === "flatpak" ? x.name : "", swSize(x.size),
        x.with && x.with.length ? `with ${x.with.slice(0, 2).join(", ")}` : ""].filter(Boolean).join(" · ");
      const icon = el("img", { class: "sw-icon", alt: "", ...(x.icon ? { src: `talaris-ui://icon/?n=${encodeURIComponent(x.icon)}` } : {}) });
      icon.addEventListener("error", () => { icon.style.visibility = "hidden"; });
      const asking = swAsk && swAsk.id === x.id;
      const row = el("div", { class: "row" },
        el("span", { class: "name sw-app" }, icon, el("span", {}, x.title, el("small", {}, what))),
        el("span", { class: "what" }, ...(x.kind === "other" ? [el("small", { class: "note", style: "margin:0" }, "Not removed here")]
          : [el("button", { class: "t-btn", ...(asking ? { disabled: "" } : {}), onclick: () => {
            swAsk = { id: x.id, plan: null, busy: false }; drawSoftware(); shared.bridge.softwarePlan(x.id); } }, "Remove")])));
      return asking ? [row, swAskRow(x)] : [row];
    }));
  }
  function swAskRow(x) {
    const p = swAsk.plan;
    if (swAsk.busy) return el("div", { class: "sw-ask" }, el("p", { class: "note" }, `Removing ${x.title}…${["deb", "snap"].includes(x.kind) || x.kind === "flatpak" && x.scope !== "user" ? " Your password or fingerprint may be asked for." : ""}`));
    if (!p) return el("div", { class: "sw-ask" }, el("p", { class: "note" }, "Checking what else would go…"));
    const cancel = el("button", { class: "t-btn", onclick: () => { swAsk = null; drawSoftware(); } }, "Cancel");
    if (!p.ok) return el("div", { class: "sw-ask" }, el("p", { class: "note bad" }, p.refused), el("div", { class: "acts" }, cancel));
    const lines = [];
    if (x.kind === "own") lines.push(x.web ? "Removes the web app from the launcher." : "Removes its launcher entry. A program it starts, if any, stays.");
    if (x.kind === "appimage") lines.push("Deletes the AppImage and its launcher entry.");
    if (x.with && x.with.length) lines.push(`${x.with.join(", ")} ${x.with.length === 1 ? "goes" : "go"} with it.`);
    if (p.also && p.also.length) lines.push(`Also removes: ${p.also.join(", ")}.`);
    const purge = el("button", { class: "switch" });
    purge.addEventListener("click", () => purge.classList.toggle("on"));
    return el("div", { class: "sw-ask" },
      ...lines.map((l) => el("p", { class: "note" }, l)),
      ...(p.purge ? [el("div", { class: "acts" }, purge, el("span", {}, x.kind === "flatpak" ? "Its data too" : "Its settings too"))] : []),
      el("div", { class: "acts" }, el("button", { class: "t-btn danger", onclick: () => {
        swAsk.busy = true; drawSoftware(); shared.bridge.softwareRemove(x.id, purge.classList.contains("on")); } }, `Remove ${x.title}`), cancel));
  }
  $("sw-find").addEventListener("input", drawSoftware);

  // ---- Updates (updates.py, bin/talaris-update): this machine and the others named, read while the page is open.
  const UP_NAMES = { talaris: "Talaris", heymorgan: "Morgan" };
  let upTimer = 0;
  function loadUpdates() {
    clearTimeout(upTimer);
    if (!$("updates-page").classList.contains("on")) return;
    shared.bridge.updatesState((text) => drawUpdates(JSON.parse(text)));
    upTimer = setTimeout(loadUpdates, 1500);
  }
  function drawUpdates(st) {
    const busy = st.checking || st.updating;
    $("up-auto").classList.toggle("on", st.settings.auto !== false);
    if (document.activeElement !== $("up-machines")) $("up-machines").value = (st.settings.machines || []).join(", ");
    $("up-when").textContent = st.checking ? "Checking…" : st.updating ? `Updating ${st.updating}…` : st.at ? Sync.ago(new Date(st.at).toISOString()) : "Not yet";
    $("up-check").disabled = $("up-all").disabled = Boolean(busy);
    const ready = (m) => (m.repos || []).some((r) => r.can);
    $("up-all").hidden = st.machines.filter(ready).length < 2;
    $("up-held").hidden = !st.held.length;
    $("up-held-why").textContent = st.held.map((u) => u.replace(/^talaris-/, "")).join(", ");
    const done = new Map((st.results || []).map((m) => [m.host, m]));
    $("up-list").replaceChildren(...st.machines.flatMap((m) => {
      const head = el("h3", {}, m.host || "This machine");
      if (m.error) return [head, el("p", { class: "note bad" }, m.error)];
      const rows = (m.repos || []).map((r) => {
        const where = r.error ? r.error : r.behind ? `${r.behind} new${r.why ? ` · not updated: ${r.why}` : ""}`
          : r.ahead ? "Ahead of GitHub" : "Up to date";
        const what = r.new && r.new.length ? r.new.slice(0, 3).map((c) => c.subject).join(" · ") : "";
        const restarts = r.can && r.plan.restart.length ? `Restarts ${r.plan.restart.map((x) => x.unit).join(", ")}` : "";
        return el("div", { class: "row" },
          el("span", { class: "name" }, UP_NAMES[r.name] || r.name, el("small", {}, [r.head, what, restarts].filter(Boolean).join(" · "))),
          el("span", { class: "what" }, where));
      });
      const needs = ((done.get(m.host) || {}).repos || []).flatMap((r) => [
        ...(r.steps || []).filter((x) => !x.ok).map((x) => `${UP_NAMES[r.name] || r.name}: ${x.do} failed${x.said ? ` (${x.said.split("\n").pop()})` : ""}`),
        ...(r.needs || []).map((n) => `${UP_NAMES[r.name] || r.name}: run ${n}`)]);
      return [head, ...rows, ...needs.map((n) => el("p", { class: "note bad" }, n)),
        ...(ready(m) ? [el("div", { class: "row" }, el("span", { class: "name" }), el("span", { class: "what" },
          el("button", { class: "t-btn primary", ...(busy ? { disabled: "" } : {}), onclick: () => { shared.bridge.updatesApply(m.host); setTimeout(loadUpdates, 300); } }, "Update")))] : [])];
    }));
  }
  $("up-auto").addEventListener("click", () => save({ updates: { auto: !$("up-auto").classList.contains("on") } }));
  $("up-machines").addEventListener("change", () => save({ updates: { machines: $("up-machines").value.split(/[\s,]+/).filter(Boolean) } }));
  $("up-check").addEventListener("click", () => { shared.bridge.updatesCheck(); setTimeout(loadUpdates, 300); });
  $("up-all").addEventListener("click", () => { shared.bridge.updatesApply("*"); setTimeout(loadUpdates, 300); });
  $("up-restart").addEventListener("click", () => shared.bridge.updatesRestart());

  return { loadUpdates, loadSoftware, softwareListed, softwarePlanned, softwareRemoved };
})();
