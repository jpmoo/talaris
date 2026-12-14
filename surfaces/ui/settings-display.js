// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Settings: The desktop display (deskclock.py). Loaded after settings.js, as one of its sections (settings.html):
// a closure of its own (`Display`) keeping its own state, reading `shared` and settings.js's helpers, and offering
// other sections only what it returns.

"use strict";

const Display = (() => {
  // ---------------------------------------------------------------- the desktop display (deskclock.py)

  /** Settings, Desktop display: its picture, the clock's face and color, and what shows with it. */
  let displayStamp = Date.now();
  /** A new picture chosen for it (settings-main.js, displayPicked): its preview read afresh. */
  function displayPictured() { displayStamp = Date.now(); }
  function drawDisplay() {
    const d = shared.cfg.display || {};
    const put = (change) => save({ display: { ...d, ...change } });
    $("dp-preview").src = `talaris-ui://wallpaper/?display=1&t=${displayStamp}`;
    $("dp-name").textContent = d.picture ? d.picture.split("/").pop() : "The wallpaper";
    $("dp-default").style.display = d.picture ? "" : "none";
    slider("dp-dim", d.dim ?? 35, (v) => `${v}%`, (dim) => put({ dim }));
    slider("dp-blur", d.blur ?? 0, (v) => (Number(v) ? `${v}px` : "None"), (blur) => put({ blur }));
    seg("dp-face", [["digital", "Digital"], ["analog", "Analog"]], d.face || "digital", (face) => put({ face }));
    $("dp-seconds").classList.toggle("on", !!d.seconds);
    $("dp-blink").classList.toggle("on", !!d.blink);
    $("dp-date").classList.toggle("on", d.date !== false);
    needs(["dp-blink"], (d.face || "digital") === "digital");
    // The clock's color: white (its own), the accent, or one of your own.
    const accent = (shared.cfg.theme || {}).accent || "";
    const which = !d.color ? "white" : d.color === accent ? "accent" : "own";
    seg("dp-color", [["white", "White"], ["accent", "Accent"], ["own", "Own"]], which, (v) => put({ color: v === "white" ? "" : v === "accent" ? accent : (d.color || accent) }));
    $("dp-hex").style.display = which === "own" ? "" : "none";
    if (document.activeElement !== $("dp-hex")) $("dp-hex").value = d.color || "";
    seg("dp-weather", [["off", "Off"], ["today", "Today"], ["days", "Five days"]], d.weather || "today", (weather) => put({ weather }));
    slider("dp-events", d.events ?? 3, (v) => (Number(v) ? `${v}` : "None"), (events) => put({ events }));
  }
  for (const [id, key] of [["dp-seconds", "seconds"], ["dp-blink", "blink"], ["dp-date", "date"]]) {
    $(id).addEventListener("click", () => { const d = shared.cfg.display || {}; save({ display: { ...d, [key]: key === "date" ? d.date === false : !d[key] } }); });
  }
  $("dp-hex").addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    const v = $("dp-hex").value.trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(v)) save({ display: { ...(shared.cfg.display || {}), color: v } });
    else say("A color is like #ffffff", true); // look: an example, in words
  });
  $("dp-choose").addEventListener("click", () => shared.bridge && shared.bridge.chooseDisplayPicture());
  $("dp-default").addEventListener("click", () => save({ display: { ...(shared.cfg.display || {}), picture: "" } }));
  $("dp-show").addEventListener("click", () => shared.bridge && shared.bridge.showDisplay());

  let reviving = null; // the backup chosen to revive
  /** A backup chosen to revive (settings-io.js): asked about here. */
  function revive(path) { reviving = path; drawRevive(); }
  function drawRevive() {
    if (!reviving) { $("revive").replaceChildren(); return; }
    const key = el("input", { spellcheck: "false", autocomplete: "off", placeholder: "Its recovery key" });
    const out = el("div", { class: "preview note" });
    const look = el("button", { class: "t-btn" }, "Look inside");
    const go = el("button", { class: "t-btn", hidden: "" }, "Revive it");
    look.addEventListener("click", async () => {
      out.textContent = "Opening…";
      try {
        const p = await core("POST", "/backups/preview", { file: reviving, recoveryKey: key.value });
        const kinds = Object.entries(p.kinds).map(([k, n]) => `${n} ${k}`).join(", ");
        const plugs = (p.plugins || []).length ? ` Plugins' settings and state: ${p.plugins.join(", ")}.` : "";
        out.textContent = `Made ${when(p.made)}: ${p.objects} things (${kinds || "nothing"}), ${p.relations} links.${plugs} Reviving replaces what is here now, which is backed up first.`;
        go.hidden = false;
      } catch (e) { out.textContent = e.message; out.className = "preview note err"; }
    });
    go.addEventListener("click", async () => {
      go.disabled = true;
      out.className = "preview note";
      out.textContent = "Reviving…";
      try {
        const r = await core("POST", "/backups/revive", { file: reviving, recoveryKey: key.value });
        const lost = r.findings.filter((f) => f.severity !== "info");
        const pl = r.plugins || { restored: [], waiting: [], secrets: [] };
        out.textContent = `Revived: ${r.counts.objects} things, ${r.counts.files} files.` + (lost.length ? ` ${lost.length} things could not come back whole: ${lost.map((f) => f.message).join("; ")}` : "")
          + (pl.restored.length ? ` Plugins put back: ${pl.restored.join(", ")}.` : "")
          + (pl.waiting.length ? ` Waiting until they are installed: ${pl.waiting.join(", ")}.` : "")
          // Secrets are never in a backup: said, so they are typed again.
          + (pl.secrets.length ? ` Enter again in Plugins (never kept in a backup): ${pl.secrets.join("; ")}.` : "");
        reviving = null;
        setTimeout(Data.loadData, 2500);
      } catch (e) { out.textContent = e.message; out.className = "preview note err"; go.disabled = false; }
    });
    $("revive").replaceChildren(el("div", { class: "row" },
      el("span", { class: "name" }, reviving.split("/").pop()),
      el("span", { class: "what" }, key, look, go)), out);
  }

  return { drawDisplay, drawRevive, revive, displayPictured };
})();
