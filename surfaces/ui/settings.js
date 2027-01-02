// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The Settings page. Talaris's own settings save the moment they change; the
// process checks them and moves whatever they move. Morgan's go to Morgan
// together, on Save, because saving some of them restarts it.
//
// This file: what every section shares, and the Look and Desktop pages. The rest are a file each
// (settings-*.js, in settings.html's order), and settings-main.js — moving between pages and the connection —
// comes last.

"use strict";

const $ = (id) => document.getElementById(id);
// What every section reads and none keeps for itself: the bridge, the settings and typefaces as the process last gave
// them, and what the process says of this machine with its state. Written only by settings-main.js (the connection,
// the state, reload) and save(); each section keeps its own state in its own closure.
const shared = {
  bridge: null,
  cfg: null,
  fonts: [],
  // Morgan installed on this machine (morgan.py, installed): every choice that is Morgan's shown only then. Its page
  // is always there — without Morgan, to say where Morgan comes from.
  morganHere: true,
  // Whether this machine can say which way up it is (rotation.py): Look's "Turn with the device" only where it can.
  canRotate: false,
  // Whether there is a built-in screen to turn by the bar's button (rotation.py), with a sensor or without: Settings,
  // Bar offers the button only there.
  canTurn: false,
  canType: false,
  // Whether Hyprland's scrolling plugin is installed (tiling.py): Carousel only then.
  canCarousel: false,
  // The project in front ({id, name}): its own tiling is set beside the default.
  project: { id: "", name: "" },
  // Whether BlueBubbles is there to read codes from (bluebubbles.py).
  blueBubbles: false,
  // Where you are (location.py): GeoClue's agent, the last fix, the zone, the apps that asked — told with the state.
  where: {},
};

// The accents of the approved theme (palette.js); any other by its hex.
const ACCENTS = Palette.ACCENTS;

const el = Kit.el; // kit.js: one for every page

// Said as every page says it (kit.js): one line, sentence case, an error in the danger color.

function say(text, error = false) { Kit.say($("msg"), text, error, 0); }

/** Ask the process to keep a change; it answers why not, or nothing. */
function save(change) {
  shared.bridge.save(JSON.stringify(change), (error) => {
    if (error) { say(error, true); draw(); return; }
    say("Saved");
    shared.bridge.config((text) => { shared.cfg = JSON.parse(text).config; draw(); if ($("data").classList.contains("on")) Data.drawData(); });
  });
}

// Kit's (kit.js), the current choice not picked again.
const seg = (host, choices, current, pick, disabled = () => false) =>
  Kit.seg(host, choices, current, (value) => value !== current && pick(value), { disabled });
// seg() fills a host already in the page; this one is built before it is, and returned.
function segOf(choices, current, pick) {
  return el("span", { class: "seg" }, ...choices.map(([value, label]) =>
    el("button", { class: value === current ? "on" : "", onclick: () => value !== current && pick(value) }, label)));
}
// The small × that takes one thing off (controls.css .x-btn).
function xBtn(title) {
  const b = el("button", { class: "x-btn", title });
  b.innerHTML = Icons.close();
  return b;
}
// A first press asks; a second, within a few seconds, does it — as everything is asked (kit.js).
function twiceBtn(label, ask, act) {
  return Kit.twice(el("button", { class: "t-btn danger" }, label), { ask, act });
}
/** As `el`, leaving out what is absent: a null attribute is no attribute, a null child no child. */
function pel(tag, attrs = {}, ...kids) {
  return el(tag, Object.fromEntries(Object.entries(attrs).filter(([, v]) => v !== null && v !== undefined && v !== false)),
    ...kids.flat().filter((k) => k !== null && k !== undefined && k !== false && k !== ""));
}
// A note under a section saying what is under way.
function working(id, text) { $(id).textContent = text; $(id).className = "note"; }
const when = (iso) => {
  const d = new Date(iso);
  return isNaN(d) ? "" : Kit.stamp(d);
};

// Asked of the core as every page asks it (kit.js): one book of what waits, 2xx the answer, given up on if none comes.
const asked = Kit.core((id, method, path, body) => !!shared.bridge && (shared.bridge.core(id, method, path, body), true));
function core(method, path, body) { return asked.call(method, path, body); }

/** The rows holding these controls are dimmed and set aside unless `on`. */
function needs(ids, on) {
  for (const id of ids) {
    const row = $(id) && $(id).closest(".row");
    if (row) row.classList.toggle("needs-off", !on);
  }
}

function slider(id, value, toText, onDone) {
  const input = $(id);
  input.value = value;
  const show = () => { input.style.setProperty("--fill", `${((input.value - input.min) / (input.max - input.min)) * 100}%`); $(`${id}-n`).textContent = toText(input.value); };
  show();
  input.oninput = show;
  input.onchange = () => onDone(Number(input.value));
}

function draw() {
  if (!shared.cfg) return;
  if (typeof Health !== "undefined") Health.drawShows();
  const t = shared.cfg.theme;
  // Appearance.
  seg("mode", [["dark", "Dark"], ["light", "Light"]], t.mode, (mode) => { Picker.accentMode(mode); save({ theme: { mode } }); });
  // A text size for each area; one never set follows the single size there was before.
  const sizes = [["small", "Small"], ["medium", "Medium"], ["large", "Large"], ["xlarge", "Extra large"]];
  for (const area of ["interface", "bar", "launcher", "morgan", "writing", "canvas"]) {
    const now = (shared.cfg.text || {})[area] || t.fontSize || "medium";
    // A size set on the page itself (Ctrl+= in Notes) is a scale of its own: shown as one, beside the four.
    const choices = typeof now === "number" ? [...sizes, [now, `${Math.round(now * 100)}%`]] : sizes;
    seg(`text-${area}`, choices, now, (size) => save({ text: { ...(shared.cfg.text || {}), [area]: size } }));
  }
  Picker.drawAccents();
  seg("motion", [["slide", "Slide"], ["chaos", "Draw"], ["none", "None"]], t.motion === "draw" ? "chaos" : t.motion || "slide", (motion) => save({ theme: { motion } }));
  const SPEEDS = [["slow", "Slow"], ["normal", "Normal"], ["fast", "Fast"], ["fastest", "Very fast"]];
  seg("speed", SPEEDS, t.motionSpeed || "normal", (motionSpeed) => save({ theme: { motionSpeed } }));
  IO.drawPanelWays();
  const p = shared.cfg.panels;
  seg("outline", [["focus", "Accent in use"], ["line", "Line"], ["none", "None"]], p.outline, (outline) => save({ panels: { outline } }));
  $("shadow").classList.toggle("on", !!p.shadow);
  const pct = (v) => `${v}%`;
  slider("panels-op", p.opacity, pct, (v) => save({ panels: { opacity: v } }));
  $("rotate-row").hidden = !shared.canRotate;
  $("rotate-on").classList.toggle("on", !!(shared.cfg.screen || {}).rotate);
  seg("screen-external", [["extend", "Extend"], ["mirror", "Mirror"]], (shared.cfg.screen || {}).external || "mirror", (external) => save({ screen: { external } }));
  slider("screen-corners", (shared.cfg.screen || {}).corners ?? 12, (v) => (Number(v) ? `${v}px` : "Square"), (corners) => save({ screen: { corners } }));
  const sh = shared.cfg.shown || {};
  // Said both ways, not a switch whose "on" had to be guessed at (UX-AUDIT 5.4): `done: true` is hidden.
  seg("shown-done", [[false, "Shown"], [true, "Hidden"]], !!sh.done, (done) => save({ shown: { done } }));
  seg("shown-archived", [[false, "Shown"], [true, "Hidden"]], !!sh.archived, (archived) => save({ shown: { archived } }));
  seg("shown-older", [[0, "Show all"], [30, "A month"], [90, "3 months"], [180, "6 months"], [365, "A year"], [730, "2 years"]], sh.olderThan || 0,
    (olderThan) => save({ shown: { olderThan } }));
  seg("bar-shape", [["strip", "Strip"], ["floating", "Floating"], ["pills", "Pills"]], shared.cfg.bar.shape, (shape) => save({ bar: { shape } }));
  seg("bar-spread", [["sides", "Left, middle, right"], ["fill", "Fill"], ["even", "Even"], ["left", "Left"], ["right", "Right"]], shared.cfg.bar.spread || "sides", (spread) => save({ bar: { spread } }));
  slider("bar-between", shared.cfg.bar.between ?? 8, (v) => `${v}px`, (between) => save({ bar: { between } }));
  const edgeMotion = [["slide", "Slide"], ["none", "None"]];
  const outlines = [["accent", "Accent"], ["line", "Line"], ["none", "None"]];
  for (const [part, c] of [["bar", shared.cfg.bar], ["dock", shared.cfg.dock]]) {
    seg(`${part}-motion`, edgeMotion, c.motion || "slide", (motion) => save({ [part]: { motion } }));
    seg(`${part}-speed`, SPEEDS, c.speed || "normal", (speed) => save({ [part]: { speed } }));
    seg(`${part}-outline`, outlines, c.outline || "line", (outline) => save({ [part]: { outline } }));
    $(`${part}-shadow`).classList.toggle("on", !!c.shadow);
  }
  slider("dock-icon", shared.cfg.dock.iconSize ?? 24, (v) => `${v}px`, (v) => save({ dock: { iconSize: v } }));
  slider("dock-mag", shared.cfg.dock.magnify ?? 100, (v) => (Number(v) <= 100 ? "Off" : `${v}%`), (v) => save({ dock: { magnify: v } }));
  seg("dock-scope", [["desktop", "This project"], ["all", "All"]], shared.cfg.dock.scope || "desktop", (scope) => save({ dock: { scope } }));
  seg("dock-groups", [["one", "One dock"], ["pills", "Pills"]], shared.cfg.dock.groups || "one", (groups) => save({ dock: { groups } }));
  // A click, Shift-click and Ctrl-click: each one of the three, a choice for one swapping with the press that had it.
  const rule = shared.cfg.launcher.singleWindow === "go" ? "go" : "bring";
  const presses = shared.cfg.dock.clicksDefault || { click: rule, shift: "new", ctrl: rule === "go" ? "bring" : "go" };
  for (const p of ["click", "shift", "ctrl"]) {
    seg(`press-${p}`, [["new", "New window here"], ["bring", "Bring it here"], ["go", "Go to it"]], presses[p], (a) => {
      const next = { ...presses };
      const had = ["click", "shift", "ctrl"].find((x) => next[x] === a);
      if (had) next[had] = next[p];
      next[p] = a;
      save({ dock: { clicksDefault: next } });
    });
  }
  $("press-note").textContent = shared.cfg.dock.clicksDefault ? "" : "Not set yet: apps that open new windows, like a browser, open one on a click; the rest bring or go as Keys says.";
  // Four margins, each its own slider; saved as the whole set, as the bar reads them.
  const inset = shared.cfg.bar.inset ?? 8;
  const m = { top: inset, right: inset, bottom: inset, left: inset, ...(shared.cfg.bar.margins || {}) };
  for (const side of ["top", "right", "bottom", "left"]) {
    slider(`bar-m-${side}`, m[side], (v) => `${v}px`, (v) => save({ bar: { margins: { ...m, [side]: v } } }));
    $(`bar-m-${side}`).disabled = !["floating", "pills"].includes(shared.cfg.bar.shape);
  }
  slider("bar-op", shared.cfg.bar.opacity, pct, (v) => save({ bar: { opacity: v } }));
  slider("dock-op", shared.cfg.dock.opacity, pct, (v) => save({ dock: { opacity: v } }));
  const k = shared.cfg.clock;
  seg("hours", [["12", "12 hour"], ["24", "24 hour"]], k.hours, (hours) => save({ clock: { hours } }));
  $("seconds").classList.toggle("on", !!k.seconds);
  const day = new Date();
  const wd = Kit.dayName(day), mo = Kit.monthName(day, "short"), d = day.getDate();
  const dates = [["full", `${Kit.dayName(day, "long")}, ${Kit.monthName(day, "long")} ${d}`], ["weekday-month-day", `${wd}, ${mo} ${d}`], ["weekday-day-month", `${wd} ${d} ${mo}`], ["month-day", `${mo} ${d}`],
    ["day-month", `${d} ${mo}`], ["iso", `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`], ["off", "None"]];
  $("datestyle").textContent = (dates.find(([v]) => v === k.date) || dates[1])[1];
  $("datestyle").onclick = () => Kit.menu($("datestyle"), dates.map(([date, label]) => ({ label, on: date === k.date, act: () => save({ clock: { date } }) })), { dots: true });
  $("faces").replaceChildren(...shared.fonts.map((f) => el("button", { class: "face" + (f === t.font ? " on" : ""), style: `font-family:'${f}'`,
    onclick: () => save({ theme: { font: f } }) }, el("b", {}, f), el("small", {}, "CANVAS · WRITING · 0123"))));

  // The bar along the top and the dock along the bottom: not a choice any more.
  IO.drawBarShown();
  slider("bar-spacing", shared.cfg.bar.spacing ?? 4, (v) => `${v} px`, (spacing) => save({ bar: { spacing } }));
  if (shared.bridge && $("accounts").classList.contains("on")) Accounts.drawCalendars();
  if (shared.bridge) trayRows();
  $("bar-hide").classList.toggle("on", !!shared.cfg.bar.autohide);
  $("dock-hide").classList.toggle("on", !!shared.cfg.dock.autohide);
  $("dock-on").classList.toggle("on", shared.cfg.dock.enabled !== false);
  $("appliance-pin-note").textContent = shared.appliancePin ? "Set: the desktop and Settings are behind it" : "None: anyone can leave it for the desktop";
  $("appliance-pin-set").textContent = shared.appliancePin ? "Change" : "Set";
  $("appliance-pin-off").hidden = !shared.appliancePin;
  $("appliance-start").classList.toggle("on", !!(shared.cfg.appliance || {}).start);
  Power.drawPower();
  System.drawNotifications();
  System.drawClipboard();
  Display.drawDisplay();
  System.drawActivity();
  System.drawLocation();

  // Settings that only matter when another is on, dimmed while it is off.
  needs(["bar-motion", "bar-speed"], !!shared.cfg.bar.autohide);
  needs(["bar-spread", "bar-presets", "bar-between"], shared.cfg.bar.shape === "pills");
  needs(["bar-m-top"], ["floating", "pills"].includes(shared.cfg.bar.shape));
  needs(["dock-hide", "dock-icon", "dock-mag", "dock-scope", "dock-groups", "dock-outline", "dock-shadow", "dock-op"], shared.cfg.dock.enabled !== false);
  needs(["dock-motion", "dock-speed"], shared.cfg.dock.enabled !== false && !!shared.cfg.dock.autohide);
  // Projects on their own desktops, or all on one (DESIGN, One desktop): there, chosen rather than gone to, and always the carousel.
  const one = (shared.cfg.projects || {}).desktops === "one";
  seg("win-desktops", [["own", "Own desktops"], ["one", "One desktop"]], one ? "one" : "own", (desktops) => save({ projects: { desktops } }),
    (mode) => mode === "one" && !shared.canCarousel);
  $("desktops-note").textContent = one ? "Choosing a project changes what the panels show; windows stay put"
    : shared.canCarousel ? "Each its own desktop" : "One desktop needs hyprland-plugin-hyprscrolling";
  $("win-tiling").closest(".row").hidden = one;
  // Tiles or Carousel (tiling.py): this machine's own. Carousel only where its plugin is installed.
  seg("win-tiling", [["tiles", "Tiles"], ["carousel", "Carousel"]], shared.cfg.windows.tiling || "tiles", (tiling) => save({ windows: { tiling } }));
  $("tiling-note").textContent = (shared.cfg.windows.tiling || "tiles") === "carousel"
    ? (shared.canCarousel ? "A strip of windows, the ones beside showing at the edges. Super+Shift+Left and Right, or a finger in from the side of the screen, go window to window"
      : "Carousel needs hyprland-plugin-hyprscrolling installed: sudo apt install hyprland-plugin-hyprscrolling. Tiles until then")
    : "This machine's own: each new window splits the space of the one in use";
  // The project in front: its own layout, or the default. Changed, its desktop is laid out again at once.
  const within = shared.cfg.windows.tilingIn || {};
  $("tiling-here-name").textContent = shared.project.name || "This project";
  $("win-tiling-here").closest(".row").hidden = !shared.project.id || one;
  seg("win-tiling-here", [["", "Default"], ["tiles", "Tiles"], ["carousel", "Carousel"]], within[shared.project.id] || "", (mode) => {
    const next = { ...within };
    if (mode) next[shared.project.id] = mode; else delete next[shared.project.id];
    save({ windows: { tilingIn: next } });
  }, (mode) => mode === "carousel" && !shared.canCarousel);
  slider("gap", shared.cfg.windows.gap, (v) => `${v}px`, (v) => save({ windows: { gap: v } }));
  slider("between", shared.cfg.windows.between ?? 10, (v) => `${v}px`, (v) => save({ windows: { between: v } }));
  seg("win-outline", [["focus", "Accent in use"], ["accent", "Accent"], ["line", "Line"], ["none", "None"]], shared.cfg.windows.outline || "focus",
    (outline) => save({ windows: { outline } }));
  slider("win-border", shared.cfg.windows.border ?? 2, (v) => `${v}px`, (v) => save({ windows: { border: v } }));
  needs(["win-border"], (shared.cfg.windows.outline || "focus") !== "none");
  seg("win-motion", [["slide", "Slide"], ["pop", "Pop"], ["fade", "Fade"], ["draw", "Draw"], ["none", "None"]], shared.cfg.windows.motion || "pop",
    (motion) => save({ windows: { motion } }));
  seg("win-speed", SPEEDS, shared.cfg.windows.speed || "normal", (speed) => save({ windows: { speed } }));
  needs(["win-speed"], (shared.cfg.windows.motion || "pop") !== "none");
  seg("idle", [[60, "1 min"], [300, "5 min"], [900, "15 min"], [1800, "30 min"], [0, "Never"]], Number(shared.cfg.idleSeconds ?? 300), (idleSeconds) => save({ idleSeconds }));

  // Keys.
  seg("single-window", [["bring", "Send it to you"], ["go", "Go to it"]], shared.cfg.launcher.singleWindow || "bring", (singleWindow) => save({ launcher: { singleWindow } }));
  Plugins.drawStays();
  Plugins.drawSolid();
}

$("shadow").addEventListener("click", () => save({ panels: { shadow: !shared.cfg.panels.shadow } }));
for (const part of ["bar", "dock"]) $(`${part}-shadow`).addEventListener("click", () => save({ [part]: { shadow: !shared.cfg[part].shadow } }));
$("seconds").addEventListener("click", () => save({ clock: { seconds: !shared.cfg.clock.seconds } }));
$("bar-hide").addEventListener("click", () => save({ bar: { autohide: !shared.cfg.bar.autohide } }));
// Morgan Appliance Mode (appliance.py), beside demo mode.
$("appliance-start").addEventListener("click", () => save({ appliance: { start: !(shared.cfg.appliance || {}).start } }));
$("appliance-enter").addEventListener("click", () => shared.bridge && shared.bridge.appliance());
// The PIN to leave it: never shown, and not kept in the page once it is set.
function setPin(pin) {
  shared.bridge.appliancePin(pin, (error) => {
    if (!error) $("appliance-pin").value = "";
    say(error || (pin ? "PIN set" : "PIN removed"), !!error);
  });
}
$("appliance-pin-set").addEventListener("click", () => setPin($("appliance-pin").value || "-"));
$("appliance-pin").addEventListener("keydown", (e) => { if (e.key === "Enter") setPin($("appliance-pin").value || "-"); });
$("appliance-pin-off").addEventListener("click", () => setPin(""));
$("dock-on").addEventListener("click", () => save({ dock: { enabled: shared.cfg.dock.enabled === false } }));
$("dock-hide").addEventListener("click", () => save({ dock: { autohide: !shared.cfg.dock.autohide } }));
// The tray: on or off, and each icon there is now shown or put away (kept by
// the application's id, so it stays put away when the application comes back).
function trayRows() {
  shared.bridge.trayItems((text) => {
    const hidden = new Set(shared.cfg.bar.trayHidden || []);
    const rows = JSON.parse(text).filter((i) => i.appId).map((i) => {
      const sw = el("button", { class: "switch" + (hidden.has(i.appId) ? "" : " on") });
      sw.addEventListener("click", () => {
        const now = new Set(shared.cfg.bar.trayHidden || []);
        if (now.has(i.appId)) now.delete(i.appId); else now.add(i.appId);
        save({ bar: { trayHidden: [...now] } });
      });
      const name = el("span", { class: "name" }, i.title || i.appId);
      return el("div", { class: "row" }, name, el("span", { class: "what" }, sw));
    });
    $("tray-items").replaceChildren(...(rows.length ? rows : [Kit.empty("No tray icons right now")]));
    // The tray off, each icon's row greyed with it: dimming is a row's (.row.needs-off), so each is.
    for (const row of $("tray-items").querySelectorAll(".row")) row.classList.toggle("needs-off", shared.cfg.bar.tray === false);
  });
}

$("rotate-on").addEventListener("click", () => save({ screen: { ...(shared.cfg.screen || {}), rotate: !(shared.cfg.screen || {}).rotate } }));
