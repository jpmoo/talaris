// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The Settings page. Talaris's own settings save the moment they change; the
// process checks them and moves whatever they move. Morgan's go to Morgan
// together, on Save, because saving some of them restarts it.
//
// This file: what every section shares, and the Look, Desktop and Power pages. The rest are a file each
// (settings-*.js, in settings.html's order), and settings-main.js — moving between pages and the connection —
// comes last.

"use strict";

const $ = (id) => document.getElementById(id);
let bridge = null;
let cfg = null;
let fonts = [];

// The accents of the approved theme (palette.js); any other by its hex.
const ACCENTS = Palette.ACCENTS;
const EDGE_NAMES = { top: "Top", bottom: "Bottom", left: "Left", right: "Right" };

const el = Kit.el; // kit.js: one for every page

// Said as every page says it (kit.js): one line, sentence case, an error in the danger color.

function say(text, error = false) { Kit.say($("msg"), text, error, 0); }

/** Ask the process to keep a change; it answers why not, or nothing. */
function save(change) {
  bridge.save(JSON.stringify(change), (error) => {
    if (error) { say(error, true); draw(); return; }
    say("Saved");
    bridge.config((text) => { cfg = JSON.parse(text).config; draw(); if ($("data").classList.contains("on")) drawData(); });
  });
}

// Kit's (kit.js), the current choice not picked again.
const seg = (host, choices, current, pick, disabled = () => false) =>
  Kit.seg(host, choices, current, (value) => value !== current && pick(value), { disabled });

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
  if (!cfg) return;
  const t = cfg.theme;
  // Appearance.
  seg("mode", [["dark", "Dark"], ["light", "Light"]], t.mode, (mode) => { accentFor = mode; save({ theme: { mode } }); });
  // A text size for each area; one never set follows the single size there was before.
  const sizes = [["small", "Small"], ["medium", "Medium"], ["large", "Large"], ["xlarge", "Extra large"]];
  for (const area of ["interface", "bar", "launcher", "morgan", "writing", "canvas"]) {
    const now = (cfg.text || {})[area] || t.fontSize || "medium";
    // A size set on the page itself (Ctrl+= in Notes) is a scale of its own: shown as one, beside the four.
    const choices = typeof now === "number" ? [...sizes, [now, `${Math.round(now * 100)}%`]] : sizes;
    seg(`text-${area}`, choices, now, (size) => save({ text: { ...(cfg.text || {}), [area]: size } }));
  }
  // Which mode's accent is being set: the one in use, unless the other is asked for.
  if (!accentFor) accentFor = t.mode === "light" ? "light" : "dark";
  // Each mode's accent on a row of its own, "Accent in dark" and "Accent in light" (UX-AUDIT 6): two rows of
  // swatches, where a Dark · Light pick one row under Mode's own Dark · Light chose which was being set. The tuner's
  // five, then the picker for any other — wearing the custom accent once one is chosen. The hex field and the picker
  // go with the row last pressed.
  for (const m of ["dark", "light"]) {
    const now = editedAccent(m);
    const custom = !ACCENTS.includes(now);
    const pick = el("button", { class: "cv-swatch any" + (custom ? " custom is-on" : ""), title: "Any color", style: custom ? `--custom:${now}` : "",
      onclick: () => {
        const again = accentFor === m && $("picker").classList.contains("open");
        accentFor = m;
        draw();
        $("picker").classList.toggle("open", !again);
        if (!again) picker.set(editedAccent());
      } });
    $(`swatches-${m}`).replaceChildren(...ACCENTS.map((c) => el("button", { class: "cv-swatch" + (c === now ? " is-on" : ""), style: `background:${c}`, title: c,
      onclick: () => { accentFor = m; $("picker").classList.remove("open"); saveAccent(c); } })), pick);
  }
  $(`accent-${accentFor}`).querySelector(".what").append($("hex"));
  $(`accent-${accentFor}`).after($("picker"));
  if (document.activeElement !== $("hex")) $("hex").value = editedAccent();
  seg("motion", [["slide", "Slide"], ["chaos", "Draw"], ["none", "None"]], t.motion === "draw" ? "chaos" : t.motion || "slide", (motion) => save({ theme: { motion } }));
  const SPEEDS = [["slow", "Slow"], ["normal", "Normal"], ["fast", "Fast"], ["fastest", "Very fast"]];
  seg("speed", SPEEDS, t.motionSpeed || "normal", (motionSpeed) => save({ theme: { motionSpeed } }));
  const ov = cfg.overlays || {};
  // What the bar's items open are drawn with them (drawBarShown); these open another way.
  for (const who of ["glance", "archive"]) {
    seg(`ov-${who}`, [["windows", "Like windows"], ["drawers", "Like panels"]], ov[who] || "windows", (v) => save({ overlays: { ...ov, [who]: v } }));
  }
  const p = cfg.panels;
  seg("outline", [["focus", "Accent in use"], ["line", "Line"], ["none", "None"]], p.outline, (outline) => save({ panels: { outline } }));
  $("shadow").classList.toggle("on", !!p.shadow);
  const pct = (v) => `${v}%`;
  slider("panels-op", p.opacity, pct, (v) => save({ panels: { opacity: v } }));
  $("rotate-row").hidden = !canRotate;
  $("rotate-on").classList.toggle("on", !!(cfg.screen || {}).rotate);
  seg("screen-external", [["extend", "Extend"], ["mirror", "Mirror"]], (cfg.screen || {}).external || "mirror", (external) => save({ screen: { external } }));
  slider("screen-corners", (cfg.screen || {}).corners ?? 12, (v) => (Number(v) ? `${v}px` : "Square"), (corners) => save({ screen: { corners } }));
  const sh = cfg.shown || {};
  // Said both ways, not a switch whose "on" had to be guessed at (UX-AUDIT 5.4): `done: true` is hidden.
  seg("shown-done", [[false, "Shown"], [true, "Hidden"]], !!sh.done, (done) => save({ shown: { done } }));
  seg("shown-archived", [[false, "Shown"], [true, "Hidden"]], !!sh.archived, (archived) => save({ shown: { archived } }));
  seg("shown-older", [[0, "Show all"], [30, "A month"], [90, "3 months"], [180, "6 months"], [365, "A year"], [730, "2 years"]], sh.olderThan || 0,
    (olderThan) => save({ shown: { olderThan } }));
  seg("bar-shape", [["strip", "Strip"], ["floating", "Floating"]], cfg.bar.shape, (shape) => save({ bar: { shape } }));
  const edgeMotion = [["slide", "Slide"], ["none", "None"]];
  const outlines = [["accent", "Accent"], ["line", "Line"], ["none", "None"]];
  for (const [part, c] of [["bar", cfg.bar], ["dock", cfg.dock]]) {
    seg(`${part}-motion`, edgeMotion, c.motion || "slide", (motion) => save({ [part]: { motion } }));
    seg(`${part}-speed`, SPEEDS, c.speed || "normal", (speed) => save({ [part]: { speed } }));
    seg(`${part}-outline`, outlines, c.outline || "line", (outline) => save({ [part]: { outline } }));
    $(`${part}-shadow`).classList.toggle("on", !!c.shadow);
  }
  slider("dock-icon", cfg.dock.iconSize ?? 24, (v) => `${v}px`, (v) => save({ dock: { iconSize: v } }));
  slider("dock-mag", cfg.dock.magnify ?? 100, (v) => (Number(v) <= 100 ? "Off" : `${v}%`), (v) => save({ dock: { magnify: v } }));
  seg("dock-scope", [["desktop", "This project"], ["all", "All"]], cfg.dock.scope || "desktop", (scope) => save({ dock: { scope } }));
  seg("dock-groups", [["one", "One dock"], ["pills", "Pills"]], cfg.dock.groups || "one", (groups) => save({ dock: { groups } }));
  // A click, Shift-click and Ctrl-click: each one of the three, a choice for one swapping with the press that had it.
  const rule = cfg.launcher.singleWindow === "go" ? "go" : "bring";
  const presses = cfg.dock.clicksDefault || { click: rule, shift: "new", ctrl: rule === "go" ? "bring" : "go" };
  for (const p of ["click", "shift", "ctrl"]) {
    seg(`press-${p}`, [["new", "New window here"], ["bring", "Bring it here"], ["go", "Go to it"]], presses[p], (a) => {
      const next = { ...presses };
      const had = ["click", "shift", "ctrl"].find((x) => next[x] === a);
      if (had) next[had] = next[p];
      next[p] = a;
      save({ dock: { clicksDefault: next } });
    });
  }
  $("press-note").textContent = cfg.dock.clicksDefault ? "" : "Not set yet: apps that open new windows, like a browser, open one on a click; the rest bring or go as Keys says.";
  // Four margins, each its own slider; saved as the whole set, as the bar reads them.
  const inset = cfg.bar.inset ?? 8;
  const m = { top: inset, right: inset, bottom: inset, left: inset, ...(cfg.bar.margins || {}) };
  for (const side of ["top", "right", "bottom", "left"]) {
    slider(`bar-m-${side}`, m[side], (v) => `${v}px`, (v) => save({ bar: { margins: { ...m, [side]: v } } }));
    $(`bar-m-${side}`).disabled = cfg.bar.shape !== "floating";
  }
  slider("bar-op", cfg.bar.opacity, pct, (v) => save({ bar: { opacity: v } }));
  slider("dock-op", cfg.dock.opacity, pct, (v) => save({ dock: { opacity: v } }));
  const k = cfg.clock;
  seg("hours", [["12", "12 hour"], ["24", "24 hour"]], k.hours, (hours) => save({ clock: { hours } }));
  $("seconds").classList.toggle("on", !!k.seconds);
  const day = new Date();
  const wd = Kit.dayName(day), mo = Kit.monthName(day, "short"), d = day.getDate();
  seg("datestyle", [["weekday-month-day", `${wd}, ${mo} ${d}`], ["weekday-day-month", `${wd} ${d} ${mo}`], ["month-day", `${mo} ${d}`],
    ["day-month", `${d} ${mo}`], ["iso", `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`], ["off", "None"]],
    k.date, (date) => save({ clock: { date } }));
  $("faces").replaceChildren(...fonts.map((f) => el("button", { class: "face" + (f === t.font ? " on" : ""), style: `font-family:'${f}'`,
    onclick: () => save({ theme: { font: f } }) }, el("b", {}, f), el("small", {}, "CANVAS · WRITING · 0123"))));

  // The bar along the top and the dock along the bottom: not a choice any more.
  drawBarShown();
  slider("bar-spacing", cfg.bar.spacing ?? 4, (v) => `${v} px`, (spacing) => save({ bar: { spacing } }));
  if (bridge && $("accounts").classList.contains("on")) drawCalendars();
  if (bridge) trayRows();
  $("bar-hide").classList.toggle("on", !!cfg.bar.autohide);
  $("dock-hide").classList.toggle("on", !!cfg.dock.autohide);
  $("dock-on").classList.toggle("on", cfg.dock.enabled !== false);
  // Power: minutes on the page, seconds in the settings; 0 is never.
  const pw = cfg.power;
  const mins = (v) => (Number(v) === 0 ? "Never" : `${v} min`);
  $("power-on").classList.toggle("on", !!pw.managed);
  $("auto-bright").classList.toggle("on", pw.autoBright !== false);
  $("auto-content").classList.toggle("on", !!pw.autoBrightContent);
  slider("auto-dim", pw.autoBrightDim ?? 35, (v) => `${v}% dimmer`, (v) => save({ power: { autoBrightDim: v } }));
  // What counts as in use (power.py, ACTIVE): each switch its own, the rest kept as they are.
  const active = { listening: false, meeting: true, sharing: true, ...(pw.active || {}) };
  for (const k of ["listening", "meeting", "sharing"]) $(`active-${k}`).classList.toggle("on", !!active[k]);
  // One set of times on show at a time — plugged in or on battery — each saved whole.
  seg("power-profile", [["ac", "Plugged in"], ["battery", "On battery"]], powerProfile, (which) => { powerProfile = which; draw(); });
  const tm = pw[powerProfile] || {};
  const setTime = (key) => (v) => save({ power: { [powerProfile]: { ...tm, [key]: v * 60 } } });
  slider("power-display", Math.round((tm.display || 0) / 60), mins, setTime("display"));
  slider("power-dim", Math.round((tm.dim || 0) / 60), mins, setTime("dim"));
  slider("power-dimto", pw.dimTo, (v) => `${v}%`, (v) => save({ power: { dimTo: v } }));
  slider("power-lock", Math.round((tm.lock || 0) / 60), mins, setTime("lock"));
  slider("power-off", Math.round((tm.screenOff || 0) / 60), mins, setTime("screenOff"));
  slider("power-suspend", Math.round((tm.suspend || 0) / 60), mins, setTime("suspend"));
  const LID = [["suspend", "Suspend"], ["lock", "Lock"], ["screen-off", "Screen off"], ["nothing", "Nothing"]];
  const lid = pw.lid || {};
  for (const which of ["ac", "battery", "docked"]) {
    seg(`lid-${which}`, LID, lid[which] || (which === "docked" ? "nothing" : "suspend"), (v) => save({ power: { lid: { ...lid, [which]: v } } }));
  }
  for (const id of ["power-display", "power-dim", "power-dimto", "power-lock", "power-off", "power-suspend"]) $(id).disabled = !pw.managed;
  if (bridge && $("power").classList.contains("on")) powerNote();
  drawNotifications();
  drawClipboard();
  drawDisplay();
  drawActivity();
  drawLocation();

  // Settings that only matter when another is on, dimmed while it is off.
  needs(["bar-motion", "bar-speed"], !!cfg.bar.autohide);
  needs(["bar-m-top"], cfg.bar.shape === "floating");
  needs(["dock-hide", "dock-icon", "dock-mag", "dock-scope", "dock-groups", "dock-outline", "dock-shadow", "dock-op"], cfg.dock.enabled !== false);
  needs(["dock-motion", "dock-speed"], cfg.dock.enabled !== false && !!cfg.dock.autohide);
  needs(["power-profile", "power-dim", "power-lock", "power-off", "power-suspend", "lid-ac", "lid-battery", "lid-docked"], !!pw.managed);
  needs(["power-dimto"], !!pw.managed && (pw.ac?.dim > 0 || pw.battery?.dim > 0));
  // Projects on their own desktops, or all on one (DESIGN, One desktop): there, chosen rather than gone to, and always the carousel.
  const one = (cfg.projects || {}).desktops === "one";
  seg("win-desktops", [["own", "Own desktops"], ["one", "One desktop"]], one ? "one" : "own", (desktops) => save({ projects: { desktops } }),
    (mode) => mode === "one" && !canCarousel);
  $("desktops-note").textContent = one ? "Choosing a project changes what the panels show; windows stay put"
    : canCarousel ? "Each its own desktop" : "One desktop needs hyprland-plugin-hyprscrolling";
  $("win-tiling").closest(".row").hidden = one;
  // Tiles or Carousel (tiling.py): this machine's own. Carousel only where its plugin is installed.
  seg("win-tiling", [["tiles", "Tiles"], ["carousel", "Carousel"]], cfg.windows.tiling || "tiles", (tiling) => save({ windows: { tiling } }));
  $("tiling-note").textContent = (cfg.windows.tiling || "tiles") === "carousel"
    ? (canCarousel ? "A strip of windows, the ones beside showing at the edges. Super+Shift+Left and Right, or a finger in from the side of the screen, go window to window"
      : "Carousel needs hyprland-plugin-hyprscrolling installed: sudo apt install hyprland-plugin-hyprscrolling. Tiles until then")
    : "This machine's own: each new window splits the space of the one in use";
  // The project in front: its own layout, or the default. Changed, its desktop is laid out again at once.
  const within = cfg.windows.tilingIn || {};
  $("tiling-here-name").textContent = projectNow.name || "This project";
  $("win-tiling-here").closest(".row").hidden = !projectNow.id || one;
  seg("win-tiling-here", [["", "Default"], ["tiles", "Tiles"], ["carousel", "Carousel"]], within[projectNow.id] || "", (mode) => {
    const next = { ...within };
    if (mode) next[projectNow.id] = mode; else delete next[projectNow.id];
    save({ windows: { tilingIn: next } });
  }, (mode) => mode === "carousel" && !canCarousel);
  slider("gap", cfg.windows.gap, (v) => `${v}px`, (v) => save({ windows: { gap: v } }));
  slider("between", cfg.windows.between ?? 10, (v) => `${v}px`, (v) => save({ windows: { between: v } }));
  seg("win-outline", [["focus", "Accent in use"], ["accent", "Accent"], ["line", "Line"], ["none", "None"]], cfg.windows.outline || "focus",
    (outline) => save({ windows: { outline } }));
  slider("win-border", cfg.windows.border ?? 2, (v) => `${v}px`, (v) => save({ windows: { border: v } }));
  needs(["win-border"], (cfg.windows.outline || "focus") !== "none");
  seg("win-motion", [["slide", "Slide"], ["pop", "Pop"], ["fade", "Fade"], ["draw", "Draw"], ["none", "None"]], cfg.windows.motion || "pop",
    (motion) => save({ windows: { motion } }));
  seg("win-speed", SPEEDS, cfg.windows.speed || "normal", (speed) => save({ windows: { speed } }));
  needs(["win-speed"], (cfg.windows.motion || "pop") !== "none");
  seg("idle", [[60, "1 min"], [300, "5 min"], [900, "15 min"], [1800, "30 min"], [0, "Never"]], Number(cfg.idleSeconds ?? 300), (idleSeconds) => save({ idleSeconds }));

  // Keys.
  seg("single-window", [["bring", "Send it to you"], ["go", "Go to it"]], cfg.launcher.singleWindow || "bring", (singleWindow) => save({ launcher: { singleWindow } }));
  drawStays();
  drawSolid();
}

$("shadow").addEventListener("click", () => save({ panels: { shadow: !cfg.panels.shadow } }));
for (const part of ["bar", "dock"]) $(`${part}-shadow`).addEventListener("click", () => save({ [part]: { shadow: !cfg[part].shadow } }));
$("seconds").addEventListener("click", () => save({ clock: { seconds: !cfg.clock.seconds } }));
$("bar-hide").addEventListener("click", () => save({ bar: { autohide: !cfg.bar.autohide } }));
$("dock-on").addEventListener("click", () => save({ dock: { enabled: cfg.dock.enabled === false } }));
$("dock-hide").addEventListener("click", () => save({ dock: { autohide: !cfg.dock.autohide } }));
// The tray: on or off, and each icon there is now shown or put away (kept by
// the application's id, so it stays put away when the application comes back).
function trayRows() {
  bridge.trayItems((text) => {
    const hidden = new Set(cfg.bar.trayHidden || []);
    const rows = JSON.parse(text).filter((i) => i.appId).map((i) => {
      const sw = el("button", { class: "switch" + (hidden.has(i.appId) ? "" : " on") });
      sw.addEventListener("click", () => {
        const now = new Set(cfg.bar.trayHidden || []);
        if (now.has(i.appId)) now.delete(i.appId); else now.add(i.appId);
        save({ bar: { trayHidden: [...now] } });
      });
      const name = el("span", { class: "name" }, i.title || i.appId);
      return el("div", { class: "row" }, name, el("span", { class: "what" }, sw));
    });
    $("tray-items").replaceChildren(...(rows.length ? rows : [Kit.empty("No tray icons right now")]));
    // The tray off, each icon's row greyed with it: dimming is a row's (.row.needs-off), so each is.
    for (const row of $("tray-items").querySelectorAll(".row")) row.classList.toggle("needs-off", cfg.bar.tray === false);
  });
}

$("power-on").addEventListener("click", () => save({ power: { managed: !cfg.power.managed } }));
$("auto-bright").addEventListener("click", () => save({ power: { autoBright: cfg.power.autoBright === false } }));
$("auto-content").addEventListener("click", () => save({ power: { autoBrightContent: !cfg.power.autoBrightContent } }));
for (const k of ["listening", "meeting", "sharing"]) {
  $(`active-${k}`).addEventListener("click", () => {
    const active = { listening: false, meeting: true, sharing: true, ...(cfg.power.active || {}) };
    save({ power: { active: { ...active, [k]: !active[k] } } });
  });
}
$("rotate-on").addEventListener("click", () => save({ screen: { ...(cfg.screen || {}), rotate: !(cfg.screen || {}).rotate } }));
