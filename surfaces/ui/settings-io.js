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
  /** What comes and goes as windows do or as panels do, and how else each is opened than from the bar. */
  const WAYS = [["launcher", "Launcher"], ["jump", "Projects"], ["morgan", "Morgan"], ["new", "New"], ["tasks", "Tasks"], ["people", "People"], ["files", "Library"],
    ["canvas", "Canvas"], ["writing", "Notes"], ["review", "Weekly review"], ["calendar", "Calendar"], ["news", "News"], ["glance", "Glance"], ["archive", "Archive"],
    ["shot", "Screenshot"], ["settings", "Settings"]];
  /** Settings, Panels: each one's way of coming and going. */
  function drawPanelWays() {
    const ov = shared.cfg.overlays || {};
    $("panel-ways").replaceChildren(...WAYS.filter(([who]) => who !== "morgan" || shared.morganHere).map(([who, name]) =>
      el("div", { class: "row" }, el("span", { class: "name" }, name), el("span", { class: "what" },
        segOf([["windows", "Like windows"], ["drawers", "Like panels"]], ov[who] || "windows", (v) => save({ overlays: { ...(shared.cfg.overlays || {}), [who]: v } }))))));
  }
  /** What each of the bar's items is called here, and what shows or hides it (its switches): an item may have two, or none. */
  const BAR_UNITS = {
    where: ["Project", [["where", ""]]], ask: ["Launcher", [["ask", ""]]], morgan: ["Morgan", [["morgan", ""]]], new: ["New", [["new", ""]]],
    tasks: ["Tasks", [["tasks", ""]]], people: ["People", [["people", ""]]], files: ["Library", [["files", ""]]],
    canvas: ["Canvas", [["canvas", ""]]], writing: ["Notes", [["writing", ""]]], review: ["Weekly review", [["review", ""]]],
    clock: ["Date and time", [["day", "Date"], ["time", "Time"]]], weather: ["Weather", [["weather", ""]]], fitness: ["Health", [["fitness", ""]]],
    loc: ["Location in use", [["loc", ""]]], tray: ["Tray", []], shot: ["Screenshot", [["shot", ""]]], clipboard: ["Clipboard", [["clipboard", ""]]],
    theme: ["Light/dark", [["theme", ""]]], net: ["Wi-Fi", [["net", ""], ["net-n", "Percent"]]], bt: ["Bluetooth", [["bt", ""]]],
    vol: ["Volume", [["vol", ""], ["vol-n", "Percent"]]], bright: ["Brightness", [["bright", ""], ["bright-n", "Percent"]]],
    rotate: ["Turn the screen", [["rotate", ""]]], osk: ["Keyboard", [["osk", ""]]],
    bat: ["Battery", [["bat", ""], ["bat-n", "Percent"]]], settings: ["Settings", []], bell: ["Notifications", [["bell", ""]]], power: ["Power", [["power", ""]]],
  };
  const REGION_NAMES = { start: "Left", middle: "Middle", end: "Right" };
  const nameOf = (unit) => (BarLayout.isSpace(unit) ? "Space" : BarLayout.LIBRARY[unit] ? BarLayout.LIBRARY[unit].name : (BAR_UNITS[unit] || [unit])[0]);
  /** What this machine has: Morgan installed, a screen that turns, one that is typed on. */
  const here = (unit) => (unit !== "morgan" || shared.morganHere) && (unit !== "rotate" || shared.canTurn) && (unit !== "osk" || shared.canType);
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
  /** What is carried, put at `to` (BarLayout.move): one off the bar is shown as it lands, and a space is a new one. */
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

  /** Settings, Bar: the bar as its pills, each item dragged to where it is wanted, and a + to add more. */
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
    // What is off the bar, by kind, chosen from a menu: put at `to`.
    const adder = (to, title, own = false) => {
      const b = el("button", { class: own ? "t-btn small bb-new" : "icon-btn bb-add", title: own ? null : title, onclick: (e) => {
        e.stopPropagation();
        const kinds = new Map([["The bar's own", Object.keys(BAR_UNITS).filter((u) => here(u) && !isOn(u))]]);
        for (const [id, { kind }] of Object.entries(BarLayout.LIBRARY)) if (!isOn(id)) kinds.set(kind, [...(kinds.get(kind) || []), id]);
        Kit.menu(b, [{ label: "Space", title: "Grows where its pill fills the bar", act: () => place({ space: true }, to) },
          ...[...kinds].filter(([, units]) => units.length).flatMap(([head, units]) => [{ head }, ...units.map((u) => ({ label: nameOf(u), act: () => place({ ids: [u], off: true }, to) }))])], { width: 220 });
      } });
      if (own) b.textContent = `+ ${title}`; else b.innerHTML = Icons.plus();
      return b;
    };
    // How wide a pill is: as its items are, or all that is open beside it, and where they lie in that.
    const FILLS = [[null, "As wide as its items"], ["left", "Fill, items left"], ["center", "Fill, items centered"], ["right", "Fill, items right"]];
    const filler = (ids) => {
      const how = BarLayout.fills(ids), b = el("button", { class: `icon-btn bb-add bb-fill${how ? " on" : ""}`, title: how ? FILLS.find(([h]) => h === how)[1] : "Fill the space beside it", onclick: (e) => {
        e.stopPropagation();
        Kit.menu(b, FILLS.map(([h, label]) => ({ label, on: h === how, act: () => save({ bar: { pills: BarLayout.filling(BarLayout.pills(shared.cfg.bar), ids[0], h) } }) })), { dots: true, width: 200 });
      } }, "↔");
      return b;
    };
    const inPills = shared.cfg.bar.shape === "pills";
    $("bar-board").replaceChildren(...Object.keys(REGION_NAMES).map((region) => {
      // No pills to show in the bar's other shapes: a region is one row of items.
      const boxes = inPills ? now[region] : [now[region].flat()];
      const pills = boxes.map((ids) => ({ ids, seen: ids.filter(shows) })).filter((p) => p.seen.some((u) => !BarLayout.isSpace(u)) || (p.seen.length && p.seen.length === p.ids.filter((u) => !BarLayout.isFill(u)).length));
      return el("div", { class: "bb-region" }, el("small", {}, REGION_NAMES[region]), el("div", { class: "bb-pills" },
        ...pills.flatMap(({ ids, seen }) => {
          const grip = inPills ? el("span", { class: "bb-grip", title: "Move the pill" }, "⠿") : null;
          const box = el("div", { class: "bb-pill" }, grip, ...seen.map(chip), adder({ by: seen.at(-1), side: "after" }, inPills ? "Add to this pill" : "Add"));
          if (grip) box.append(filler(ids));
          if (grip) Kit.draggable(grip, { ids: [...ids] });
          return [el("span", { class: "bb-set" }, inPills ? slot({ pillBy: ids[0], side: "before" }) : null, box)];
        }), ...(inPills || !pills.length ? [adder({ region }, inPills ? "New pill" : "Add", true), slot({ region })] : [])));
    }));
    $("bar-presets").replaceChildren(...[["one", "One pill"], ["three", "Three pills"], ["each", "Each its own"]].map(([how, text]) =>
      el("button", { class: "t-btn small", onclick: () => save({ bar: { shape: "pills", spread: how === "one" ? "fill" : "sides", pills: BarLayout.preset(now, how) } }) }, text)));
  }

  /** The library's own settings: the second clock's place, the countdown's day, your words. */
  function libraryRow(unit) {
    const bar = shared.cfg.bar, field = (attrs, keep) => { const i = el("input", { spellcheck: "false", ...attrs }); i.addEventListener("change", () => keep(i.value.trim())); return i; };
    const parts = unit === "zone" ? [field({ value: bar.zone || "", list: "bar-zones", placeholder: "Europe/London" }, (zone) => save({ bar: { zone } })),
      el("datalist", { id: "bar-zones" }, ...(Intl.supportedValuesOf ? Intl.supportedValuesOf("timeZone") : []).map((value) => el("option", { value })))]
      : unit === "count" ? [field({ value: (bar.count || {}).name || "", placeholder: "Name", maxlength: "60" }, (name) => save({ bar: { count: { ...(bar.count || {}), name } } })),
        field({ type: "date", value: (bar.count || {}).day || "" }, (day) => save({ bar: { count: { ...(bar.count || {}), day } } }))]
        : unit === "words" ? [field({ value: bar.words || "", placeholder: "Anything", maxlength: "60" }, (words) => save({ bar: { words } }))]
          : unit === "news" ? [segOf([["dot", "Dot"], ["count", "Dot and number"], ["none", "No badge"]], bar.newsBadge || "dot", (newsBadge) => save({ bar: { newsBadge } })),
            ...(bar.newsBadge === "none" ? [] : [segOf([["all", "All unread"], ["major", "Major"], ["breaking", "Breaking"]], bar.newsCounts || "major", (newsCounts) => save({ bar: { newsCounts } }))])]
            : unit === "apps" ? [segOf([["all", "All"], ["here", "Not other projects'"], ["open", "Open only"]], bar.appsShow || "all", (appsShow) => save({ bar: { appsShow } }))] : null;
    return parts && el("div", { class: "row bar-unit" }, el("span", { class: "name" }, nameOf(unit)), el("span", { class: "what" }, ...parts));
  }

  /** Settings, Bar: the options of what is on the bar, in the order it stands; what has none is on the board alone. */
  function drawBarShown() {
    drawBarBoard();
    const bar = shared.cfg.bar;
    // Shown or not as the bar has it (barlayout.js): what is off until asked for, by `shown`; the rest by `hidden`.
    const sw = (label, on, change, title) => [el("small", { class: "note", style: "margin:0" }, label), el("button", { class: "switch" + (on ? " on" : ""), title: title || null, onclick: () => save({ bar: change() }) })];
    const part = (id, label) => { const on = BarLayout.isShown(id, bar, shared.canRotate); return sw(label, on, () => BarLayout.showing(id, !on, shared.cfg.bar, shared.canRotate)); };
    const one = (key, choices, rest) => [segOf(choices, bar[key] || rest, (v) => save({ bar: { [key]: v } }))];
    const OPTIONS = {
      where: () => one("project", [["name", "Name"], ["code", "Code"], ["both", "Both"]], "both"),
      review: () => [...one("reviewShows", [["always", "Always"], ["open", "While one is open"]], "always"),
        ...one("reviewBadge", [["dot", "Dot"], ["count", "Dot and number"], ["none", "No badge"]], "dot")],
      weather: () => one("weatherShows", [["sky", "Conditions"], ["temp", "Temperature"], ["both", "Both"]], "both"),
      bell: () => one("badge", [["dot", "Dot"], ["count", "Dot and number"], ["none", "No badge"]], "dot"),
      net: () => part("net-n", "Percent"), vol: () => part("vol-n", "Percent"), bright: () => part("bright-n", "Percent"), bat: () => part("bat-n", "Percent"),
      tray: () => sw("Folded", !!bar.trayFold, () => ({ trayFold: !bar.trayFold }), "One icon on the bar; a press shows the rest under it"),
    };
    const row = (unit, parts) => el("div", { class: "row bar-unit" }, el("span", { class: "name" }, nameOf(unit)), el("span", { class: "what" }, ...parts));
    // The tray's icons, each with its switch, kept under the tray's row (trayRows fills it).
    const trayItems = $("tray-items");
    trayItems.classList.add("tray-items");
    trayItems.hidden = !isOn("tray");
    const now = BarLayout.pills(bar);
    const rows = Object.keys(BarLayout.REGIONS).flatMap((region) => now[region].flat().filter((u) => here(u) && isOn(u) && !BarLayout.isSpace(u)))
      .flatMap((u) => (BarLayout.LIBRARY[u] ? [libraryRow(u)] : OPTIONS[u] ? [row(u, OPTIONS[u]()), ...(u === "tray" ? [trayItems] : [])] : [])).filter(Boolean);
    $("bar-shown").replaceChildren(...rows);
    $("bar-clock").replaceChildren(el("div", { class: "row bar-unit" }, el("span", { class: "name" }, "Shows"), el("span", { class: "what" },
      ...part("day", "Date"), ...part("time", "Time"), ...sw("Live", bar.live !== false, () => ({ live: bar.live === false }), "Meetings, timers, listening, codes and volume, where the date is"))),
      ...(bar.live === false ? [] : [el("div", { class: "row bar-unit" }, el("span", { class: "name" }, "Pinned and musings"), el("span", { class: "what" },
        segOf([["dot", "Dot"], ["count", "Dot and number"], ["none", "No badge"]], bar.todayBadge || "dot", (todayBadge) => save({ bar: { todayBadge } })),
        segOf([["all", "Pinned and new"], ["new", "New only"]], bar.todayCounts || "all", (todayCounts) => save({ bar: { todayCounts } }))))]));
  }

  return { drawBarShown, drawPanelWays, drawExport, onPicked };
})();
