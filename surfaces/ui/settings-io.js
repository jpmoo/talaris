// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Settings: Settings exported and imported (settings_io.py). Loaded after settings.js, as one of its sections (settings.html):
// a closure of its own (`IO`) keeping its own state, reading `shared` and settings.js's helpers, and offering
// other sections only what it returns.

"use strict";

const IO = (() => {
  // ---------------------------------------------------------------- settings, exported and imported (settings_io.py)

  let exportHypr = true;
  try { exportHypr = localStorage.getItem("talaris.settings.exportHypr") !== "0"; } catch { /* fine */ }
  function drawExport() {
    $("export-hypr").classList.toggle("on", exportHypr);
    shared.bridge.settingsFiles(exportHypr, (text) => {
      const f = JSON.parse(text);
      $("export-what").textContent = `${f.talaris.length} of Talaris's files` + (exportHypr ? `, and ${f.hypr.length} Hyprland files (${f.hypr.join(", ")})` : "");
    });
  }
  $("export-hypr").addEventListener("click", () => {
    exportHypr = !exportHypr;
    try { localStorage.setItem("talaris.settings.exportHypr", exportHypr ? "1" : "0"); } catch { /* fine */ }
    drawExport();
  });
  $("export-go").addEventListener("click", () => shared.bridge.choose("export"));
  $("import-choose").addEventListener("click", () => shared.bridge.choose("import"));

  function exported(path) {
    shared.bridge.exportSettings(path, exportHypr, (text) => {
      const r = JSON.parse(text);
      if (r.error) { say(r.error, true); return; }
      say(`Exported to ${r.path.split("/").pop()}`);
    });
  }
  function importing(path) {
    shared.bridge.importLook(path, (text) => {
      const m = JSON.parse(text);
      if (m.error) { $("import").replaceChildren(el("p", { class: "note err" }, m.error)); return; }
      let withHypr = false;
      const hyprSw = el("button", { class: "switch", title: "Also restore my Hyprland files" });
      hyprSw.addEventListener("click", () => { withHypr = !withHypr; hyprSw.classList.toggle("on", withHypr); });
      const out = el("p", { class: "note" });
      const go = el("button", { class: "t-btn" }, "Import");
      Kit.twice(go, { key: "import-settings", ask: "Restart Talaris and import?", act: () => {
        go.disabled = true;
        out.textContent = "Importing…";
        shared.bridge.importSettings(path, withHypr, (t) => {
          const r = JSON.parse(t);
          if (r.error) { out.textContent = r.error; out.className = "note err"; go.disabled = false; return; }
          out.textContent = `Imported${r.hypr.length ? `, with ${r.hypr.length} Hyprland files` : ""}. What it replaced is in ${r.aside}. Talaris restarts now.`;
        });
      } });
      // Worded as every moment is (kit.js), not in the machine's own locale.
      const when = m.made ? Kit.stamp(new Date(m.made.replace(/([+-]\d\d)(\d\d)$/, "$1:$2"))) : "an unknown time";
      $("import").replaceChildren(
        el("p", { class: "note" }, `${path.split("/").pop()}: made ${when}${m.host ? ` on ${m.host}` : ""}. Talaris's settings: ${m.talaris.join(", ") || "none"}.`
          + (m.hypr.length ? ` Hyprland files: ${m.hypr.join(", ")}.` : " No Hyprland files.")),
        ...(m.hypr.length ? [el("div", { class: "row" }, el("span", { class: "name" }, "Also restore my Hyprland files", el("small", {}, "Off: only Talaris's settings. On: these files too, and Hyprland reloads")), el("span", { class: "what" }, hyprSw))] : []),
        el("div", { class: "row" }, el("span", { class: "name" }, ""), el("span", { class: "what" }, go)), out);
    });
  }

  function onPicked(p) {
    if (p.kind === "plugin") { Compare.installPlugin(p.path); return; }
    if (p.kind === "export") { exported(p.path); return; }
    if (p.kind === "import") { importing(p.path); return; }
    if (p.kind === "folder") save({ data: { backupFolder: p.path } });
    else Display.revive(p.path);
  }

  $("backup-choose").addEventListener("click", () => shared.bridge.choose("folder"));
  $("revive-choose").addEventListener("click", () => shared.bridge.choose("backup"));
  $("backup-now").addEventListener("click", async () => {
    $("backup-now").disabled = true;
    say("Backing up…");
    try {
      const r = await core("POST", "/backups/now");
      say(`Backed up · format check ${r.check}`);
    } catch (e) { say(e.message, true); }
    $("backup-now").disabled = false;
    Data.loadData();
  });
  $("unlock-go").addEventListener("click", async () => {
    try {
      await core("POST", "/vault/unlock", { recoveryKey: $("unlock-key").value });
      $("unlock-key").value = "";
      say("Opened");
      Data.loadData();
    } catch (e) { say(e.message, true); }
  });

  // What the bar shows, item by item. Settings is not among them: it is the way back.
  // What a bar item opens, and so whose coming and going sits beside its switch. The clock opens the calendar
  // from either half: its motion is on Time's row, and greyed only when neither half is shown.
  const BAR_OPENS = { where: ["jump", "The projects"], ask: ["launcher"], morgan: ["morgan"], new: ["new"], tasks: ["tasks"], people: ["people"],
    files: ["files"], canvas: ["canvas"], writing: ["writing"], review: ["review"], time: ["calendar", "Opens the calendar, or today while Live"],
    shot: ["shot", "Print Screen too"], settings: ["settings"] };
  /** What each of the bar's items is called here, and what shows or hides it (its switches): an item may have two, or none. */
  const BAR_UNITS = {
    where: ["Project", [["where", ""]]], ask: ["Launcher", [["ask", ""]]], morgan: ["Morgan", [["morgan", ""]]], new: ["New", [["new", ""]]],
    tasks: ["Tasks", [["tasks", ""]]], people: ["People", [["people", ""]]], files: ["Library", [["files", ""]]],
    canvas: ["Canvas", [["canvas", ""]]], writing: ["Notes", [["writing", ""]]], review: ["Weekly review", [["review", ""]]],
    clock: ["Date and time", [["day", "Date"], ["time", "Time"]]], weather: ["Weather", [["weather", ""]]], fitness: ["Health", [["fitness", ""]]],
    loc: ["Location in use", [["loc", ""]]], tray: ["Tray", []], shot: ["Screenshot", [["shot", ""]]], clipboard: ["Clipboard", [["clipboard", ""]]],
    theme: ["Light/dark", [["theme", ""]]], net: ["Wi-Fi", [["net", ""], ["net-n", "Percent"]]], bt: ["Bluetooth", [["bt", ""]]],
    vol: ["Volume", [["vol", ""], ["vol-n", "Percent"]]], bright: ["Brightness", [["bright", ""], ["bright-n", "Percent"]]],
    rotate: ["Turn the screen", [["rotate", ""]]],
    bat: ["Battery", [["bat", ""], ["bat-n", "Percent"]]], settings: ["Settings", []], bell: ["Notifications", [["bell", ""]]], power: ["Power", [["power", ""]]],
  };
  const REGION_NAMES = { start: "Left", middle: "Middle", end: "Right" };
  const nameOf = (unit) => (BarLayout.isSpace(unit) ? "Space" : BarLayout.LIBRARY[unit] ? BarLayout.LIBRARY[unit].name : (BAR_UNITS[unit] || [unit])[0]);
  /** What this machine has: Morgan installed, a screen that turns. */
  const here = (unit) => (unit !== "morgan" || shared.morganHere) && (unit !== "rotate" || shared.canTurn);
  /** The switches that show an item, not those for a part of it (its percentage). */
  const switchesOf = (unit) => (BarLayout.LIBRARY[unit] ? [unit] : ((BAR_UNITS[unit] || [])[1] || []).map(([id]) => id).filter((id) => !id.endsWith("-n")));
  const isOn = (unit) => (BarLayout.isSpace(unit) || unit === "settings" ? true : unit === "tray" ? shared.cfg.bar.tray !== false
    : switchesOf(unit).some((id) => BarLayout.isShown(id, shared.cfg.bar, shared.canRotate)));
  /** The change that puts an item on the bar or takes it off, by its every switch. */
  function turning(unit, on) {
    if (BarLayout.isSpace(unit) || unit === "settings") return {};
    if (unit === "tray") return { tray: on };
    return switchesOf(unit).reduce((change, id) => ({ ...change, ...BarLayout.showing(id, on, { ...shared.cfg.bar, ...change }, shared.canRotate) }), {});
  }
  /** What is carried, put at `to` (BarLayout.move): one from the library is shown as it lands, and a space is a new one. */
  function place(p, to) {
    const now = BarLayout.pills(shared.cfg.bar), ids = p.space ? [BarLayout.newSpace(now)] : p.ids;
    const pills = BarLayout.move(now, ids, to);
    if (pills !== now) save({ bar: { ...(p.off ? turning(ids[0], true) : {}), pills } });
  }
  function takeOff(unit) {
    const now = BarLayout.pills(shared.cfg.bar), gone = BarLayout.isSpace(unit) || BarLayout.LIBRARY[unit];
    save({ bar: { ...turning(unit, false), ...(gone ? { pills: BarLayout.drop(now, unit) } : {}) } });
  }
  const carries = (p) => !!p && (p.space || Array.isArray(p.ids));

  /** Settings, Bar: the bar as its pills, each item dragged to where it is wanted, and the library to add from. */
  function drawBarBoard() {
    const now = BarLayout.pills(shared.cfg.bar), shows = (u) => here(u) && isOn(u);
    const chip = (unit) => {
      const c = el("span", { class: `chip${BarLayout.isSpace(unit) ? " space" : ""}` }, el("span", { class: "lbl" }, nameOf(unit)),
        ...(unit === "settings" ? [] : [el("button", { class: "x-btn", title: "Take off the bar", onclick: () => takeOff(unit) }, "×")]));
      Kit.draggable(c, { ids: [unit] });
      return Kit.dropZone(c, { accepts: (p) => carries(p) && !(p.ids || []).includes(unit),
        where: (ev, n) => { const r = n.getBoundingClientRect(); return ev.clientX < r.left + r.width / 2 ? "above" : "below"; },
        drop: (p, where) => place(p, { by: unit, side: where === "below" ? "after" : "before" }) });
    };
    // Between two pills, and at a region's end: a pill of its own.
    const slot = (to) => Kit.dropZone(el("span", { class: "bb-slot" }), { accepts: carries, where: () => "in", drop: (p) => place(p, to) });
    $("bar-board").replaceChildren(...Object.keys(REGION_NAMES).map((region) => {
      const pills = now[region].map((ids) => ({ ids, seen: ids.filter(shows) })).filter((p) => p.seen.some((u) => !BarLayout.isSpace(u)) || (p.seen.length && p.seen.length === p.ids.length));
      return el("div", { class: "bb-region" }, el("small", {}, REGION_NAMES[region]), el("div", { class: "bb-pills" },
        ...pills.flatMap(({ ids, seen }) => {
          const grip = el("span", { class: "bb-grip", title: "Move the pill" }, "⠿"), box = el("div", { class: "bb-pill" }, grip, ...seen.map(chip));
          Kit.draggable(grip, { ids: [...ids] });
          return [el("span", { class: "bb-set" }, slot({ pillBy: ids[0], side: "before" }), box)];
        }), slot({ region })));
    }));
    $("bar-presets").replaceChildren(...[["one", "One pill"], ["three", "Three pills"], ["each", "Each its own"]].map(([how, text]) =>
      el("button", { class: "t-btn small", onclick: () => save({ bar: { shape: "pills", spread: how === "one" ? "fill" : "sides", pills: BarLayout.preset(now, how) } }) }, text)));
    // Off the bar: the bar's own, then the library's by kind. Pressed, one goes back to its place, or to a pill of its own.
    const adding = (unit) => {
      const c = el("button", { class: "chip", title: "Add to the bar", onclick: () => save({ bar: turning(unit, true) }) }, nameOf(unit));
      return Kit.draggable(c, { ids: [unit], off: true }, { ignore: "" }) || c;
    };
    const kinds = new Map([["The bar's own", Object.keys(BAR_UNITS).filter((u) => here(u) && !isOn(u)).map(adding)]]);
    for (const [id, { kind }] of Object.entries(BarLayout.LIBRARY)) if (!isOn(id)) kinds.set(kind, [...(kinds.get(kind) || []), adding(id)]);
    const space = el("button", { class: "chip", title: "Grows where its pill fills the bar", onclick: () => place({ space: true }, { by: now.middle.flat().at(-1) || "settings", side: "after" }) }, "Space");
    Kit.draggable(space, { space: true }, { ignore: "" });
    kinds.set("Between", [space]);
    $("bar-library").replaceChildren(...[...kinds].filter(([, chips]) => chips.length).map(([kind, chips]) => el("div", { class: "bb-kind" }, el("small", {}, kind), el("span", {}, ...chips))));
    Kit.dropZone($("bar-library"), { accepts: (p) => !!p && Array.isArray(p.ids) && !p.off && p.ids.length === 1 && p.ids[0] !== "settings", where: () => "in", drop: (p) => takeOff(p.ids[0]) });
  }

  /** The library's own settings: the second clock's place, the countdown's day, your words. */
  function libraryRow(unit) {
    const bar = shared.cfg.bar, field = (attrs, keep) => { const i = el("input", { spellcheck: "false", ...attrs }); i.addEventListener("change", () => keep(i.value.trim())); return i; };
    const parts = unit === "zone" ? [field({ value: bar.zone || "", list: "bar-zones", placeholder: "Europe/London" }, (zone) => save({ bar: { zone } })),
      el("datalist", { id: "bar-zones" }, ...(Intl.supportedValuesOf ? Intl.supportedValuesOf("timeZone") : []).map((value) => el("option", { value })))]
      : unit === "count" ? [field({ value: (bar.count || {}).name || "", placeholder: "Name", maxlength: "60" }, (name) => save({ bar: { count: { ...(bar.count || {}), name } } })),
        field({ type: "date", value: (bar.count || {}).day || "" }, (day) => save({ bar: { count: { ...(bar.count || {}), day } } }))]
        : unit === "words" ? [field({ value: bar.words || "", placeholder: "Anything", maxlength: "60" }, (words) => save({ bar: { words } }))] : null;
    return parts && el("div", { class: "row bar-unit" }, el("span", { class: "name" }, nameOf(unit)), el("span", { class: "what" }, ...parts));
  }

  /** Settings, Bar: what is on the bar, in the order it stands, each with its own settings. */
  function drawBarShown() {
    drawBarBoard();
    // Shown or not as the bar has it (barlayout.js): what is off until asked for, by `shown`; the rest by `hidden`.
    const hidden = new Set(Object.keys(BAR_UNITS).flatMap((u) => BAR_UNITS[u][1].map(([id]) => id)).filter((id) => !BarLayout.isShown(id, shared.cfg.bar, shared.canRotate)));
    const ov = shared.cfg.overlays || {};
    const switchFor = (id, label) => {
      const sw = el("button", { class: "switch" + (hidden.has(id) ? "" : " on"), title: label || "Shown" });
      sw.addEventListener("click", () => save({ bar: BarLayout.showing(id, hidden.has(id), shared.cfg.bar, shared.canRotate) }));
      return label ? [el("small", { class: "note", style: "margin:0" }, label), sw] : [sw];
    };
    const row = (unit) => {
      const [label, switches] = BAR_UNITS[unit] || [unit, []];
      const opens = BAR_OPENS[unit === "clock" ? "time" : unit];
      // Off the bar, what it opens is not opened from there — except the screenshot panel, which Print opens all the same.
      const gone = switches.length && unit !== "shot" ? switches.every(([id]) => hidden.has(id)) : false;
      // A percentage goes with its item: not to be turned on or off while the item itself is off the bar.
      const parts = switches.flatMap(([id, l]) => {
        const made = switchFor(id, l);
        if (id.endsWith("-n") && switches[0][0] !== id && hidden.has(switches[0][0])) {
          for (const x of made) { x.classList.add("off"); if (x.tagName === "BUTTON") { x.disabled = true; x.title = "Shown with its item"; } }
        }
        return made;
      });
      // The project: its name, its code, or both.
      if (unit === "where") parts.unshift(segOf([["name", "Name"], ["code", "Code"], ["both", "Both"]], shared.cfg.bar.project || "both", (project) => save({ bar: { project } })));
      // The tray: on or off, and folded into one icon (a press shows the rest under it); each icon's own switch under the row.
      if (unit === "tray") {
        const on = shared.cfg.bar.tray !== false;
        const trayOn = el("button", { class: "switch" + (on ? " on" : ""), title: "Running applications' icons" });
        trayOn.addEventListener("click", () => save({ bar: { tray: !on } }));
        const fold = el("button", { class: "switch" + (shared.cfg.bar.trayFold ? " on" : "") + (on ? "" : " off"), title: "One icon on the bar; a press shows the rest under it" });
        if (on) fold.addEventListener("click", () => save({ bar: { trayFold: !shared.cfg.bar.trayFold } })); else fold.disabled = true;
        parts.push(trayOn, el("small", { class: "note" + (on ? "" : " off"), style: "margin:0" }, "Folded"), fold);
      }
      // The bell's badge while anything is unread: a dot, the dot with how many, or none.
      // The weekly review's button: always, or only while a review is open and not done (bar.js).
      if (unit === "review") parts.unshift(segOf([["always", "Always"], ["open", "While one is open"]], shared.cfg.bar.reviewShows || "always", (reviewShows) => save({ bar: { reviewShows } })));
      if (unit === "clock") {
        const on = shared.cfg.bar.live !== false;
        const live = el("button", { class: "switch" + (on ? " on" : ""), title: "Meetings, timers, listening, codes and volume, where the date is" });
        live.addEventListener("click", () => save({ bar: { live: !on } }));
        parts.unshift(el("small", { class: "note", style: "margin:0" }, "Live"), live);
      }
      if (unit === "weather") parts.unshift(segOf([["sky", "Conditions"], ["temp", "Temperature"], ["both", "Both"]], shared.cfg.bar.weatherShows || "both", (weatherShows) => save({ bar: { weatherShows } })));
      if (unit === "bell") parts.unshift(segOf([["dot", "Dot"], ["count", "Dot and number"], ["none", "No badge"]], shared.cfg.bar.badge || "dot", (badge) => save({ bar: { badge } })));
      if (opens) {
        // How it comes and goes — greyed, and not to be changed, while it is off the bar.
        const who = opens[0];
        parts.push(el("span", { class: "seg" + (gone ? " off" : ""), title: gone ? "Not on the bar" : "How it comes and goes" },
          ...[["windows", "Like windows"], ["drawers", "Like panels"]].map(([value, text]) =>
            el("button", { class: value === (ov[who] || "windows") ? "on" : "", ...(gone ? { disabled: "" } : {}),
              onclick: () => !gone && value !== (ov[who] || "windows") && save({ overlays: { ...(shared.cfg.overlays || {}), [who]: value } }) }, text))));
      }
      const note = unit === "where" ? "The project's name, its code, or both" : !switches.length ? (unit === "settings" ? "Always on the bar: the way back here" : "Running applications' icons, each below") : opens && opens[1] ? opens[1] : "";
      const r = el("div", { class: "row bar-unit" },
        el("span", { class: "name" }, label, note ? el("small", {}, note) : ""),
        el("span", { class: "what" }, ...parts));
      return r;
    };
    // The tray's icons, each with its switch, kept under the tray's row (trayRows fills it).
    const trayItems = $("tray-items");
    trayItems.classList.add("tray-items");
    const now = BarLayout.pills(shared.cfg.bar);
    $("bar-shown").replaceChildren(...Object.keys(BarLayout.REGIONS).flatMap((region) => now[region].flat().filter((u) => here(u) && isOn(u) && !BarLayout.isSpace(u)))
      .flatMap((u) => (BarLayout.LIBRARY[u] ? [libraryRow(u)] : u === "tray" ? [row(u), trayItems] : [row(u)])).filter(Boolean));
  }

  return { drawBarShown, drawExport, onPicked };
})();
