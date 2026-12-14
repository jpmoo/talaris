// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The Settings page. Talaris's own settings save the moment they change; the
// process checks them and moves whatever they move. Morgan's go to Morgan
// together, on Save, because saving some of them restarts it.

"use strict";

const $ = (id) => document.getElementById(id);
let bridge = null;
let cfg = null;
let fonts = [];

// The accents of the approved theme (palette.js); any other by its hex.
const ACCENTS = Palette.ACCENTS;
const EDGE_NAMES = { top: "Top", bottom: "Bottom", left: "Left", right: "Right" };

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined) continue; // not written as "null" (as Kit.el)
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "class") e.className = v;
    else e.setAttribute(k, v);
  }
  e.append(...kids);
  return e;
}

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

function seg(host, choices, current, pick, disabled = () => false) {
  $(host).replaceChildren(...choices.map(([value, label]) =>
    el("button", { class: value === current ? "on" : "", onclick: () => value !== current && pick(value),
      ...(disabled(value) ? { disabled: "" } : {}) }, label)));
}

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

// ---------------------------------------------------------------- notifications
//
// How they pop up, and from whom. Every application that has sent one is in
// `seen`; those in `muted` are kept and listed under the bell, not popped up.
const nt = () => cfg.notifications || {};
// A desktop id (org.gnome.Calendar) by its last part, the whole id under it.
const appName = (key) => (key.includes(".") ? key.split(".").pop() : key);
function drawNotifications() {
  const n = nt();
  const on = n.enabled !== false;
  $("nt-on").classList.toggle("on", on);
  $("nt-off-note").hidden = on;
  seg("nt-motion", [["slide", "Slide"], ["pop", "Pop"], ["fade", "Fade"], ["draw", "Draw"]], n.animation || "slide", (animation) => save({ notifications: { animation } }));
  $("nt-display").classList.toggle("on", n.snoozeOnDisplay !== false);
  $("nt-share").classList.toggle("on", n.snoozeOnShare !== false);
  $("nt-shadow").classList.toggle("on", n.shadow !== false);
  slider("nt-op", n.opacity ?? 100, (v) => `${v}%`, (opacity) => save({ notifications: { opacity } }));
  seg("nt-outline", [["line", "Line"], ["accent", "Accent"], ["none", "None"]], n.outline || "line", (outline) => save({ notifications: { outline } }));
  slider("nt-secs", n.seconds ?? 6, (v) => `${v} s`, (seconds) => save({ notifications: { seconds } }));
  needs(["nt-display", "nt-share", "nt-motion", "nt-shadow", "nt-op", "nt-outline", "nt-secs"], on);
  const muted = new Set(n.muted || []);
  const apps = [...new Set(n.seen || [])].sort((a, b) => appName(a).localeCompare(appName(b), undefined, { sensitivity: "base" }) || a.localeCompare(b));
  $("nt-apps").replaceChildren(...(apps.length ? apps.map((key) => {
    const sw = el("button", { class: "switch" + (muted.has(key) ? "" : " on"), title: "Shown" });
    sw.addEventListener("click", () => {
      const now = new Set(nt().muted || []);
      if (now.has(key)) now.delete(key); else now.add(key);
      save({ notifications: { muted: [...now] } });
    });
    const name = el("span", { class: "name" }, appName(key), ...(appName(key) !== key ? [el("small", {}, key)] : []));
    // Off the list, and its mute with it (an application gone, or a test's sender): it comes back if it sends again.
    const x = xBtn("Remove from the list");
    x.addEventListener("click", () => save({ notifications: {
      seen: (nt().seen || []).filter((k) => k !== key), muted: (nt().muted || []).filter((k) => k !== key) } }));
    return el("div", { class: "row" }, name, el("span", { class: "what" }, el("small", { class: "note", style: "margin:0" }, "Shown"), sw, x));
  }) : [Kit.empty("None yet: an application appears here once it sends one")]));
}
$("nt-on").addEventListener("click", () => save({ notifications: { enabled: nt().enabled === false } }));
$("nt-display").addEventListener("click", () => save({ notifications: { snoozeOnDisplay: nt().snoozeOnDisplay === false } }));
$("nt-share").addEventListener("click", () => save({ notifications: { snoozeOnShare: nt().snoozeOnShare === false } }));
$("nt-shadow").addEventListener("click", () => save({ notifications: { shadow: nt().shadow === false } }));
// The process sends it (notify-send), once the bridge has the slot for it.
$("nt-test").addEventListener("click", () => bridge && bridge.testNotification && bridge.testNotification());
// ---------------------------------------------------------------- clipboard
const cb = () => cfg.clipboard || {};
function drawClipboard() {
  const on = cb().enabled !== false;
  $("cb-on").classList.toggle("on", on);
  $("cb-off-note").hidden = on;
  slider("cb-keep", cb().keep ?? 50, (v) => `${v}`, (keep) => save({ clipboard: { keep } }));
  // Codes from texts: through the BlueBubbles app here (bluebubbles.py), which must be signed in.
  $("cb-codes").classList.toggle("on", cb().codes === true);
  $("cb-codes-note").textContent = blueBubbles ? "Through BlueBubbles" : "Needs the BlueBubbles app, signed in";
  $("cb-codes-note").classList.toggle("err", !blueBubbles && cb().codes === true);
}
let blueBubbles = false;
// Whether this machine can say which way up it is (rotation.py): Look's "Turn with the device" only where it can.
let canRotate = false;
// Whether there is a built-in screen to turn by the bar's button (rotation.py), with a sensor or without: Settings,
// Bar offers the button only there.
let canTurn = false;
let canCarousel = false;
// The project in front ({id, name}): its own tiling is set beside the default.
let projectNow = { id: "", name: "" };
$("cb-on").addEventListener("click", () => save({ clipboard: { enabled: cb().enabled === false } }));
$("cb-codes").addEventListener("click", () => save({ clipboard: { codes: cb().codes !== true } }));
// ---------------------------------------------------------------- activity
//
// What is done through Talaris, kept for suggestions (activity.py). Every
// choice is the person's; nothing is kept until the switch is on.
const ac = () => ({ enabled: false, grain: "actions", keep: 90, suggest: "morgan", share: "summary", ...(cfg.activity || {}) });
const GRAIN_NOTE = {
  actions: "What you do through Talaris: windows opened, closed, sent; projects gone to; the dock and the launcher.",
  focus: "That, and which application has your attention, and for how long: its name and project, not what is in it.",
  titles: "That, and windows' titles. Titles can hold an email's subject, a document's name, a meeting's.",
};
const SHARE_NOTE = {
  summary: "Morgan reads a summary (counts, habits, times), made here; the record itself stays on this machine.",
  raw: "Morgan reads the record itself. It goes to where Morgan runs, and stays there.",
  local: "Morgan reads none of it. Suggestions come from Talaris's own rules.",
};
function drawActivity() {
  const a = ac();
  $("ac-on").classList.toggle("on", a.enabled);
  $("ac-off-note").hidden = a.enabled;
  seg("ac-grain", [["actions", "Actions"], ["focus", "+ Focus"], ["titles", "+ Titles"]], a.grain, (grain) => save({ activity: { grain } }));
  $("ac-grain-note").textContent = GRAIN_NOTE[a.grain];
  seg("ac-keep", [[30, "30 days"], [90, "90 days"], [365, "A year"]], Number(a.keep), (keep) => save({ activity: { keep: Number(keep) } }));
  // Without Morgan, suggestions come as notifications or when asked; nothing is Morgan's to read.
  const suggestIn = morganHere ? a.suggest : a.suggest === "morgan" ? "notify" : a.suggest;
  seg("ac-suggest", [...(morganHere ? [["morgan", "In Morgan"]] : []), ["notify", "Notifications"], ["asked", "Only when asked"]], suggestIn, (suggest) => save({ activity: { suggest } }));
  $("ac-share").closest(".row").hidden = !morganHere;
  $("ac-share-note").hidden = !morganHere;
  seg("ac-share", [["summary", "A summary"], ["raw", "Everything"], ["local", "Nothing"]], a.share, (share) => save({ activity: { share } }));
  $("ac-share-note").textContent = SHARE_NOTE[a.share];
  needs(["ac-grain", "ac-keep", "ac-suggest", "ac-share"], a.enabled);
  if (bridge && bridge.activityRead) bridge.activityRead();
}
function showActivity(text) {
  const got = JSON.parse(text);
  $("ac-count").textContent = got.total ? `${got.total} things, since ${Kit.day(got.from)}` : "Nothing yet";
  const clear = el("button", { class: "t-btn danger" }, "Clear it");
  Kit.twice(clear, { key: "ac-clear", ask: "Clear it all?", act: () => bridge.activityClear() });
  $("ac-clear-at").replaceChildren(...(got.total ? [clear] : []));
  $("ac-found").replaceChildren(...(got.suggestions.length ? got.suggestions.map((x) => el("div", { class: "row" },
    el("span", { class: "name" }, x.text),
    el("span", { class: "what" },
      el("button", { class: "t-btn small primary", onclick: () => bridge.activityDo(x.key) }, "Do it"),
      el("button", { class: "t-btn small", onclick: () => bridge.activityDismiss(x.key) }, "Not for me"))))
    : [Kit.empty(ac().enabled ? "None yet" : "Turned off")]));
}
$("ac-on").addEventListener("click", () => save({ activity: { enabled: !ac().enabled } }));
// ---------------------------------------------------------------- location
//
// Where you are, and each use of it (location.py): nothing until it is on. `whereNow` is what the
// surfaces say of it — GeoClue's agent, the last fix, the zone, the apps that asked — told with the state.
const lc = () => ({ on: false, apps: {}, weather: true, units: "auto", hoursAhead: 12, zone: true, sunTheme: false, nightLight: false, warmth: 4000, morgan: false, ...(cfg.location || {}) });
let whereNow = {};
function drawLocation() {
  const l = lc();
  const w = whereNow || {};
  $("lc-on").classList.toggle("on", l.on);
  const ago = (t) => { const m = Math.round((Date.now() / 1000 - t) / 60); return m < 2 ? "just now" : m < 90 ? `${m} min ago` : `${Math.round(m / 60)} hours ago`; };
  $("lc-status").textContent = !l.on ? "Off: nothing knows where you are"
    : !w.fix ? "Looking…"
    : w.fix.hand ? `Set by hand: ${w.fix.name}`
    : w.fix.known ? `${w.fix.name}, by its Wi-Fi`
    // Not Wi-Fi: the internet address, which places your provider — maybe nowhere near.
    : w.fix.coarse ? `Found ${ago(w.fix.at)}, roughly, from your internet address`
    : `Found ${ago(w.fix.at)}, to about ${Math.max(1, Math.round(w.fix.accuracy / 1000))} km`;
  // Found, or a place chosen: by hand, a town or an address looked up (Open-Meteo, told only what is typed).
  $("lc-by-row").hidden = !l.on;
  seg("lc-by", [["auto", "Automatic"], ["hand", "By hand"]], l.by || "auto", (by) => {
    if (by === "auto") save({ location: { by } });
    else { byHand = true; drawLocation(); $("lc-find").focus(); }
  });
  $("lc-by-note").textContent = l.by === "hand" && l.place ? l.place.name
    : w.ignoring ? "Not looking while on this Wi-Fi: your last place stands"
    : w.fix && w.fix.coarse ? (w.network ? "A guess from your internet address: say where this Wi-Fi is, below, to be sure here" : "A guess from your internet address")
    : "Your Wi-Fi's place where you've named it; elsewhere, found";
  $("lc-find-row").hidden = !(l.on && (byHand || pinning || l.by === "hand"));
  // Places known by their Wi-Fi (location.py): on one, Talaris takes you to be there, exactly; named here, once.
  const automatic = l.on && (l.by || "auto") === "auto";
  $("lc-net-row").hidden = !(automatic && w.network);
  $("lc-net-note").textContent = w.network ? (w.ignoring ? `${w.network}: ignored` : w.here ? `${w.network}: ${w.here}` : `${w.network}: not named yet`) : "";
  $("lc-net-act").replaceChildren(...(w.ignoring
    ? [el("button", { class: "t-btn", onclick: () => bridge && bridge.locationIgnore(w.network, false) }, "Stop ignoring")]
    : [w.here
      ? el("button", { class: "t-btn", onclick: () => { const i = (w.places || []).findIndex((p) => p.ssid === w.network && p.name === w.here); if (i >= 0 && bridge) bridge.locationUnpin(i); } }, "Forget")
      : el("button", { class: "t-btn", title: "Say where this network is: here, Talaris will take you to be there", onclick: () => { pinning = true; drawLocation(); $("lc-find").focus(); } }, "Set where this is…"),
      el("button", { class: "t-btn", title: "A network on the move, like a plane's: on it, Talaris keeps your last place, time zone and all", onclick: () => bridge && bridge.locationIgnore(w.network, true) }, "Ignore")]));
  const others = (w.places || []).map((p, i) => ({ ...p, i })).filter((p) => !(p.ssid === w.network && p.name === w.here));
  $("lc-places").replaceChildren(...(automatic && others.length ? [el("h3", {}, "Known places"), ...others.map((p) => el("div", { class: "row" },
    el("span", { class: "name" }, p.name, el("small", {}, p.ssid)),
    el("span", { class: "what" }, el("button", { class: "t-btn", onclick: () => bridge && bridge.locationUnpin(p.i) }, "Forget"))))] : []),
    ...(automatic && (w.ignored || []).some((x) => x !== w.network) ? [el("h3", {}, "Ignored Wi-Fi"), ...w.ignored.filter((x) => x !== w.network).map((x) => el("div", { class: "row" },
      el("span", { class: "name" }, x), el("span", { class: "what" }, el("button", { class: "t-btn", onclick: () => bridge && bridge.locationIgnore(x, false) }, "Stop ignoring"))))] : []));
  // Set up once, and gone for good: what it wrote is there (location.py, setUp), whatever GeoClue last said.
  $("lc-setup").hidden = !l.on || w.setUp !== false;
  for (const [id, key] of [["lc-weather", "weather"], ["lc-zone", "zone"], ["lc-sun", "sunTheme"], ["lc-night", "nightLight"], ["lc-morgan", "morgan"]]) {
    $(id).classList.toggle("on", !!l[key]);
  }
  seg("lc-units", [["auto", "Auto"], ["c", "°C"], ["f", "°F"]], l.units, (units) => save({ location: { units } }));
  $("lc-zone-now").textContent = w.zone ? `Now ${w.zone.replace(/_/g, " ")}` : "";
  drawMap(l.on && w.fix);
  slider("lc-hours", l.hoursAhead, (v) => `${v}`, (hoursAhead) => save({ location: { hoursAhead } }));
  slider("lc-warmth", l.warmth, (v) => `${v}K`, (warmth) => save({ location: { warmth: Number(warmth) } }));
  $("lc-morgan-row").hidden = !morganHere;
  needs(["lc-weather", "lc-hours", "lc-zone", "lc-sun", "lc-night", "lc-morgan"], l.on);
  // Each app that asked: allowed or not, changed here, or forgotten (it asks again next time).
  const apps = w.apps || [];
  $("lc-apps").replaceChildren(...(apps.length ? apps.map((a) => el("div", { class: "row" },
    el("span", { class: "name" }, a.name, a.name !== a.id ? el("small", {}, a.id) : null),
    el("span", { class: "what" },
      segOf([["allow", "Allowed"], ["deny", "Not allowed"]], a.how, (how) => bridge && bridge.locationApp(a.id, how)),
      el("button", { class: "t-btn", title: "It asks again next time", onclick: () => bridge && bridge.locationApp(a.id, "") }, "Forget"))))
    : [Kit.empty(l.on ? "No app has asked yet" : "Off")]));
}
$("lc-setup-go").addEventListener("click", () => bridge && bridge.locationSetUp && bridge.locationSetUp());
// Setting where you are by hand: a name typed, places found (settings.py, locationFind), one chosen.
let byHand = false, pinning = false, findTimer = null;
$("lc-find").addEventListener("input", () => {
  clearTimeout(findTimer);
  const q = $("lc-find").value.trim();
  findTimer = setTimeout(() => { if (q.length >= 2 && bridge && bridge.locationFind) bridge.locationFind(q); else $("lc-found").replaceChildren(); }, 350);
});
function showFound(text) {
  const places = JSON.parse(text);
  $("lc-found").replaceChildren(...(places.length ? places.map((p) => el("button", { class: "t-btn small", title: `${p.lat}, ${p.lon}`,
    onclick: () => {
      $("lc-find").value = ""; $("lc-found").replaceChildren();
      // Naming this network's place, or setting where you are by hand.
      if (pinning) { pinning = false; if (bridge && bridge.locationPin) bridge.locationPin(JSON.stringify(p)); return; }
      byHand = false; save({ location: { by: "hand", place: { ...p, at: Math.round(Date.now() / 1000) } } });
    } }, p.name))
    : [el("small", {}, "Nothing by that name")]));
}

// The map: drawn here, from outlines that come with Talaris (map-lines.js, loaded the first time) — nothing asked
// of any map service. Wide enough to see the region; the circle is how sure the fix is.
let mapLines = null;
function drawMap(fix) {
  const host = $("lc-map");
  host.hidden = !fix;
  if (!fix) return;
  if (!mapLines) {
    if (!window.MAP_LINES) {
      if (!document.getElementById("map-lines")) document.head.append(el("script", { id: "map-lines", src: "map-lines.js", onload: () => drawLocation() }));
      return;
    }
    // Delta-encoded hundredths of a degree, decoded once: [[lon, lat], ...] a line.
    mapLines = window.MAP_LINES.map((f) => { const pts = [[f[0] / 100, f[1] / 100]]; for (let i = 2; i < f.length; i += 2) pts.push([pts[pts.length - 1][0] + f[i] / 100, pts[pts.length - 1][1] + f[i + 1] / 100]); return pts; });
  }
  const sure = Math.max(1, fix.accuracy / 1000);  // km
  // Degrees of latitude, top to middle: the region round you — no closer than the outlines (about 5 km) stay smooth.
  const half = Math.min(25, Math.max(3, (sure / 111) * 6));
  const w = host.clientWidth || 520, h = 190, cos = Math.cos(fix.lat * Math.PI / 180) || 1;
  const halfLon = half * (w / h) / cos;
  const x = (lon) => ((lon - fix.lon) / halfLon + 1) * w / 2, y = (lat) => (1 - (lat - fix.lat) / half) * h / 2;
  const near = (p) => Math.abs(p[0] - fix.lon) < halfLon * 1.5 && Math.abs(p[1] - fix.lat) < half * 1.5;
  const d = mapLines.filter((pts) => pts.some(near)).map((pts) => "M" + pts.map((p) => `${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join("L")).join("");
  // A degree apart near; five, wider.
  const step = half < 4 ? 1 : 5;
  const grid = [];
  for (let la = Math.ceil((fix.lat - half) / step) * step; la <= fix.lat + half; la += step) grid.push(`M0,${y(la).toFixed(1)}H${w}`);
  for (let lo = Math.ceil((fix.lon - halfLon) / step) * step; lo <= fix.lon + halfLon; lo += step) grid.push(`M${x(lo).toFixed(1)},0V${h}`);
  const r = Math.max(5, (sure / 111) / half * h / 2);
  const deg = (v, pos, neg) => `${Math.abs(v).toFixed(1)}°${v >= 0 ? pos : neg}`;
  host.innerHTML = `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="Where you are">`
    + `<path class="grid" d="${grid.join("")}"/><path class="land" d="${d}"/>`
    + `<circle class="sure" cx="${w / 2}" cy="${h / 2}" r="${r.toFixed(1)}"/><circle class="here" cx="${w / 2}" cy="${h / 2}" r="3"/>`
    + `<text class="tick" x="8" y="${h - 8}">${fix.hand || fix.known ? `${fix.name.split(",")[0]} · ` : ""}${deg(fix.lat, "N", "S")} ${deg(fix.lon, "E", "W")}${fix.hand || fix.known ? "" : fix.coarse ? " · roughly" : ` · within about ${Math.round(sure)} km`}</text></svg>`;
}
for (const [id, key] of [["lc-on", "on"], ["lc-weather", "weather"], ["lc-zone", "zone"], ["lc-sun", "sunTheme"], ["lc-night", "nightLight"], ["lc-morgan", "morgan"]]) {
  $(id).addEventListener("click", () => save({ location: { [key]: !lc()[key] } }));
}
// ---------------------------------------------------------------- the picker
//
// The accent of the mode being set (Look, Accent): the one in use is `accent`,
// which the process keeps in step; the other mode's is its own key.
let accentFor = "";
const inUse = () => accentFor === ((cfg && cfg.theme.mode === "light") ? "light" : "dark");
function editedAccent(mode = accentFor) {
  const t = cfg.theme;
  return (mode === "light" ? t.accentLight : t.accentDark) || t.accent;
}
function saveAccent(c) {
  save({ theme: inUse() ? { accent: c } : { [accentFor === "light" ? "accentLight" : "accentDark"]: c } });
}

// Hue, saturation and value, in a picker of its own wherever a color is chosen
// (the accent, the wallpaper): `live` hears the color as you drag, `done` when
// you let go.
function makePicker(root, { live, done }) {
  let h = 0, s = 1, v = 1;
  const sv = root.querySelector(".sv"), hue = root.querySelector(".hue");
  const svKnob = sv.querySelector(".knob"), hueKnob = hue.querySelector(".knob"), picked = root.querySelector(".picked");
  const hex = () => {
    const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
    return "#" + [f(5), f(3), f(1)].map((x) => Math.round(x * 255).toString(16).padStart(2, "0")).join("");
  };
  const show = () => {
    sv.style.setProperty("--hue", h);
    svKnob.style.left = `${s * 100}%`;
    svKnob.style.top = `${(1 - v) * 100}%`;
    hueKnob.style.top = `${(h / 360) * 100}%`;
    const c = hex();
    picked.style.background = c;
    live(c);
  };
  const set = (color) => {
    const n = parseInt(color.slice(1), 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
    const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
    v = max; s = max ? d / max : 0;
    h = !d ? h : max === r ? 60 * (((g - b) / d) % 6) : max === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4);
    if (h < 0) h += 360;
    show();
  };
  const drag = (box, move) => box.addEventListener("pointerdown", (e) => {
    box.setPointerCapture(e.pointerId);
    const at = (ev) => { const r = box.getBoundingClientRect(); move(Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height))); show(); };
    at(e);
    box.onpointermove = at;
    box.onpointerup = () => { box.onpointermove = box.onpointerup = null; done(hex()); };
  });
  drag(sv, (x, y) => { s = x; v = 1 - y; });
  drag(hue, (_x, y) => { h = Math.min(359, y * 360); });
  return { set };
}

// The accent: the page's own follows as you drag (when it is the mode in use's), saved when you let go.
const picker = makePicker($("picker"), {
  live: (c) => { $("hex").value = c; if (inUse()) Surface.applyTheme({ ...(cfg ? cfg.theme : {}), accent: c }); },
  done: (c) => saveAccent(c),
});

$("hex").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  const v = $("hex").value.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(v)) saveAccent(v.toLowerCase());
  else say("An accent is a color like #c98a5b", true); // look: an example, in words
});

// ---------------------------------------------------------------- Morgan
//
// Morgan's own settings, read from Morgan and changed there (heymorgan's admin
// ops). Every question is answered later (morganReply): tidying memory or a
// restart can take minutes, and the page must not wait on them. Nothing here
// opens a popup of the engine's own — no select, date or file inputs — since a
// layer surface cannot hold those windows; choices are chips, segs and menus
// built in the page.

const morganWaiting = new Map();
let morganNext = 0;
/** One admin op; resolves with its reply, ok or not. */
function morgan(op, args = {}) {
  return new Promise((done) => {
    const id = `m${++morganNext}`;
    morganWaiting.set(id, done);
    bridge.morganAsk(id, JSON.stringify({ op, args }));
  });
}
function onMorganReply(text) {
  let r;
  try { r = JSON.parse(text); } catch { return; }
  const done = morganWaiting.get(r.id);
  morganWaiting.delete(r.id);
  if (done) done(r.reply || { ok: false, error: "No answer" });
}

const MG_TABS = [["where", "Where"], ["assistant", "Assistant"], ["models", "Models"], ["voice", "Voice"], ["memory", "Memory"],
  ["reminders", "Reminders"], ["connections", "Connections"], ["log", "Log"]];
let mgTab = "where";
// Which drawing is current: an answer to an older one (another sub-page since) is dropped.
let mgTurn = 0;
let mgLive = () => false;

// Not running is said once, at the top, with a way to ask again — not on every row.
const isDown = (r) => !r.ok && /^Morgan is not running/.test(r.error || "");
function mgDown(why) {
  $("mg-down").hidden = !why;
  $("mg-down-why").textContent = why || "";
  if (why) $("morgan-body").replaceChildren();
}
$("mg-again").addEventListener("click", () => loadMorgan());

async function ask(op, args) {
  const r = await morgan(op, args);
  if (isDown(r)) mgDown(r.error);
  return r;
}

/** A first read that failed: said in the page (or in the banner, when Morgan is down). */
function failed(r) {
  if (r.ok) return false;
  if (!isDown(r)) mgBody(el("p", { class: "note err" }, r.error || "Morgan did not answer"));
  return true;
}
const mgBody = (...kids) => $("morgan-body").replaceChildren(...kids);

/** A change: said when it fails, its reply handed on when not. */
async function change(op, args, said) {
  const r = await ask(op, args);
  if (!r.ok) { if (!isDown(r)) say(r.error || "Morgan did not take it", true); return null; }
  if (said) say(said);
  return r;
}

/** A config.set; a restart is Morgan's to say, and the page is read again after it. */
async function setConfig(values) {
  const r = await change("config.set", { values });
  if (!r) return;
  say(r.restart ? "Saved — Morgan is restarting" : "Saved");
  setTimeout(() => loadMorgan(true), r.restart ? 3000 : 0);
}

function loadMorgan(keep = false) {
  mgDown("");
  // Not installed: the page says what Morgan needs, rather than having nowhere to say it.
  $("mg-tabs").closest(".mg-tabs").hidden = !morganHere;
  if (!morganHere) {
    mgBody(el("p", { class: "note" }, "Morgan is a separate install: heymorgan, which runs alongside Talaris. Once it is installed, its settings are here."),
      el("p", { class: "about-link" }, el("a", { href: "https://github.com/jpmoo/heymorgan" }, "github.com/jpmoo/heymorgan")));
    return;
  }
  seg("mg-tabs", MG_TABS, mgTab, (t) => { mgTab = t; loadMorgan(); });
  const turn = ++mgTurn;
  mgLive = () => turn === mgTurn && $("morgan").classList.contains("on");
  if (!keep) mgBody(el("p", { class: "note" }, "Reading…"));
  MG_PAGES[mgTab]();
}

// The file's seg() fills a host already in the page; these are built before they are.
function segOf(choices, current, pick) {
  return el("span", { class: "seg" }, ...choices.map(([value, label]) =>
    el("button", { class: value === current ? "on" : "", onclick: () => value !== current && pick(value) }, label)));
}
function mgRow(name, hint, ...controls) {
  return el("div", { class: "row" }, el("span", { class: "name" }, name, ...(hint ? [el("small", {}, hint)] : [])), el("span", { class: "what" }, ...controls));
}
function mgInput(value, attrs = {}) {
  const input = el("input", { type: "text", spellcheck: "false", autocomplete: "off", ...attrs });
  input.value = value ?? "";
  return input;
}
/**
 * A number, in the theme: − and + either side of the figure, never the
 * engine's own spinner (which wears the system's look, not Talaris's). Wraps
 * an input so a form reads `.value` from it as from any other.
 */
function stepper(input, { min = -Infinity, max = Infinity, step = 1 } = {}) {
  input.type = "text";
  input.inputMode = "numeric";
  input.classList.add("step-n");
  const nudge = (by) => {
    const n = Number(input.value === "" ? (Number.isFinite(min) ? min : 0) : input.value) + by;
    if (Number.isNaN(n)) return;
    input.value = String(Math.min(max, Math.max(min, n)));
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowUp") { e.preventDefault(); nudge(step); }
    if (e.key === "ArrowDown") { e.preventDefault(); nudge(-step); }
  });
  const b = (label, by, title) => { const x = el("button", { class: "step-b", type: "button", title }, label); x.addEventListener("click", () => nudge(by)); return x; };
  return el("span", { class: "stepper" }, b("−", -step, "Less"), input, b("+", step, "More"));
}

/**
 * One of several, in the theme: a button showing the choice, opening a menu
 * of the rest — never the engine's own dropdown. `pick(value)` on choosing.
 */
function dropdown(choices, current, pick) {
  let now = current;
  const btn = el("button", { class: "t-btn drop-b", type: "button" });
  const label = () => { btn.textContent = `${(choices.find(([v]) => v === now) || [now, now ?? "—"])[1]} ▾`; };
  label();
  // The kit's menu (kit.js): placed, kept on screen, put away by a press elsewhere or Escape; a press on the button again closes it.
  btn.addEventListener("click", () => {
    if (Kit.openedBy() === btn) { Kit.popAway(); return; }
    Kit.menu(btn, choices.map(([v, l]) => ({ label: l, on: v === now, act: () => { now = v; label(); pick(v); } })));
  });
  return btn;
}

/** A choice among a few, as the rest of Settings has them: in a row; many, as a menu. */
function choiceOf(choices, current, pick) {
  const short = choices.length <= 4 && choices.reduce((n, [, l]) => n + String(l).length, 0) <= 60;
  if (!short) return dropdown(choices, current, pick);
  const host = el("span", {});
  let now = current;
  const draw = () => host.replaceChildren(segOf(choices, now, (v) => { now = v; draw(); pick(v); }));
  draw();
  return host;
}

function mgSwitch(on, flip, title = "") {
  const sw = el("button", { class: "switch" + (on ? " on" : ""), title });
  sw.addEventListener("click", () => flip(!sw.classList.contains("on"), sw));
  return sw;
}
const mgWhen = (t) => (t ? when(typeof t === "number" ? t : String(t)) : "");

// ---------------------------------------------------------------- Morgan: where its brain is
//
// This computer is always a device: Morgan's ears, voice and face here. Its
// brain — memory, models, Claude sign-in, the voices it knows — is either on
// this computer too, or on another one this device reaches with a key. Either
// way the device reaches it the same way, as one of however many devices it
// has; only the address differs (docs/protocol.md §5 in heymorgan).

let mgPlace = null; // client.get, for the Models page's word on whose models they are

async function mgWhere() {
  const c = await ask("client.get");
  if (!mgLive() || failed(c)) return;
  mgPlace = c;
  // Asked of the brain itself (a brain's own machine with Talaris on it): its devices, nothing to switch.
  if (c.role === "server") {
    mgBody(el("p", { class: "note" }, "This is Morgan's brain. Its devices reach it with a key each."), ...await mgDevices(c));
    return;
  }
  const nowHere = c.brainHere;
  let pick = nowHere ? "here" : "elsewhere";
  const server = mgInput(nowHere ? "" : c.server, { placeholder: "home-server:8790" });
  const key = mgInput("", { type: "password", placeholder: c.hasKey && !nowHere ? "keep the current one" : "hc_… from the brain's Devices, or heymorgan devices add" });
  const device = mgInput(c.device, { placeholder: "laptop" });
  const card = (value, title, what) => el("button", { class: "mg-card" + (value === pick ? " on" : "") + (value === (nowHere ? "here" : "elsewhere") ? " now" : ""),
    onclick: () => { pick = value; draw(); } }, el("b", {}, title), el("small", {}, what));
  const confirmBox = el("div", { class: "kit-ask-box", hidden: "" });
  const devices = el("div", {});

  const draw = () => {
    const same = pick === (nowHere ? "here" : "elsewhere");
    const status = c.role === "local"
      ? el("p", { class: "note" }, "Morgan is wholly in one program here, as before it had devices. Keep its brain on this computer to set it up as a brain with this computer as its first device.")
      : el("p", { class: "note" + (c.connected ? "" : " err") },
        `${nowHere ? "On this computer" : `On ${c.server}`}; this computer is ${c.device} to it: ${c.connected ? "connected" : "can't reach it"}`);
    const go = el("button", { class: "t-btn", onclick: () => ready() }, same ? "Save" : "Switch");
    const parts = [
      el("div", { class: "mg-cards" },
        card("here", "On this computer", "Its memory, models and Claude sign-in here; other devices may use it too"),
        card("elsewhere", "On another computer", "A brain elsewhere, such as a home server; this computer is one of its devices")),
      status,
    ];
    if (pick === "elsewhere") {
      parts.push(mgRow("Brain", "Its address, host:port", server), mgRow("Access key", c.hasKey && !nowHere ? "One is kept; paste a new one to replace it" : "From the brain: its Devices, or heymorgan devices add", key));
    }
    parts.push(mgRow("This device", "Its name to the brain", device));
    // Choosing where it is already is nothing to do, but for a set-up that is not finished or a new address.
    if (!same || pick === "elsewhere" || c.role === "local") parts.push(el("div", { class: "row" }, el("span", { class: "name" }), el("span", { class: "what" }, go)));
    parts.push(confirmBox, el("p", { class: "note" }, "The Models, Claude and Voice settings are the brain's, wherever it is, and are changed there from here."), devices);
    mgBody(...parts);
  };

  const ready = () => {
    const args = pick === "here" ? { here: true, device: device.value.trim() } : { server: server.value.trim(), device: device.value.trim() };
    if (pick === "elsewhere") {
      if (!args.server) { say("The brain needs its address", true); return; }
      const k = key.value.trim();
      if (k && !k.startsWith("hc_")) { say("That is not a key a brain issued (they start hc_)", true); return; }
      if (!k && (!c.hasKey || nowHere)) { say("The brain needs a key: add this device in its Devices, or run heymorgan devices add there", true); return; }
      if (k) args.key = k;
    }
    // A restart, and a different set of memories: said first, done on a second press.
    const what = pick === "here"
      ? (nowHere ? "Morgan will set up its brain on this computer again, with a new key for this device."
        : `Morgan's brain will be on this computer, with the memories this computer kept before; what it learned on ${c.server} stays there.`)
      : nowHere ? `This device will use the brain on ${args.server}. The brain on this computer is stopped; its memories stay here for if it comes back.`
        : "Morgan will restart and reach the brain with these.";
    confirmBox.hidden = false;
    confirmBox.replaceChildren(el("p", { class: "note", style: "margin:0" }, what),
      el("div", { class: "data-buttons" },
        el("button", { class: "t-btn", onclick: () => { confirmBox.hidden = true; } }, "Cancel"),
        el("button", { class: "t-btn", onclick: () => doSwitch(args) }, pick === "here" ? "Keep it on this computer" : "Use that brain")));
  };

  const doSwitch = async (args) => {
    const r = await change("client.set", args);
    if (!r) return;
    say("Morgan is restarting…");
    mgBody(el("p", { class: "note" }, "Morgan is restarting…"));
    setTimeout(() => loadMorgan(), 6000);
  };
  draw();
  if (c.connected || c.role === "local") devices.replaceChildren(...await mgDevices(c));
}

/*
 * The devices that may reach the brain: a key each, connected or not, asked
 * of the brain wherever it is (`devices.*`). A new one's key is shown once,
 * with the line to run on it. One that hears its owner poorly can be taught
 * that voice there: it says each line to repeat, having no screen of its own.
 */
async function mgDevices(c) {
  const r = await ask("devices.list");
  if (!mgLive()) return [];
  if (!r.ok) return [el("h3", {}, "Devices"), el("p", { class: "note err" }, r.error || "The brain did not say")];
  const box = el("div", {});
  const shown = el("div", {});
  const drawList = (list) => {
    const rows = (list.devices || []).map((d) => {
      const bits = [d.connected ? `connected${d.kind ? `, ${d.kind}` : ""}` : `last seen ${d.used ? mgWhen(d.used) : "never"}`];
      if ((d.ownVoices || []).length) bits.push(`its own voices: ${d.ownVoices.join(", ")}`);
      if (d.hearsPoorly) bits.push("hears you poorly");
      const mine = d.name === c.device;
      const controls = [];
      if (d.connected && (d.can || []).includes("voice")) {
        controls.push(el("button", { class: "t-btn", onclick: () => teach(d.name) }, d.hearsPoorly ? "Teach it your voice" : "Teach a voice there"));
      }
      if (!mine) controls.push(twiceBtn("Remove", "Remove it?", async () => { if (await change("devices.remove", { name: d.name }, `${d.name} removed`)) refresh(); }));
      return mgRow(`${d.name}${mine ? " (this one)" : ""}`, bits.join(" · "), ...controls);
    });
    box.replaceChildren(...(rows.length ? rows : [Kit.empty("No devices yet")]));
  };
  const refresh = async () => { const again = await ask("devices.list"); if (again.ok) drawList(again); };
  // Taught there, aloud: the device says each line, its person says it back.
  const teach = (deviceName) => {
    const who = mgInput("", { placeholder: "Whose voice?" });
    const go = async () => {
      const name = who.value.trim();
      if (!name) { say("Whose voice is it? Type a name first", true); return; }
      if (await change("voices.enroll", { name, device: deviceName, scope: deviceName === c.device ? "auto" : "device" })) {
        shown.replaceChildren(el("p", { class: "note" }, `${deviceName} will say six short lines; ${name} says each back. About a minute.`));
      }
    };
    who.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
    shown.replaceChildren(mgRow(`Teach on ${deviceName}`, "Its person repeats what it says", who, el("button", { class: "t-btn", onclick: go }, "Start")));
  };
  drawList(r);
  const newName = mgInput("", { placeholder: "kitchen-dot" });
  const add = async () => {
    const name = newName.value.trim();
    if (!name) { say("A device needs a name", true); return; }
    const made = await change("devices.add", { name });
    if (!made) return;
    newName.value = "";
    const where = c.brainHere || c.role === "server" ? "<this computer's address>:8790" : c.server;
    shown.replaceChildren(el("p", { class: "note" }, `${made.name}'s key, shown only now. On ${made.name}, run:`),
      el("pre", { class: "mg-key" }, `heymorgan connect ${where} ${made.key} ${made.name}`));
    refresh();
  };
  newName.addEventListener("keydown", (e) => { if (e.key === "Enter") add(); });
  const parts = [el("h3", {}, "Devices"), box, mgRow("Add a device", "Its key is shown once", newName, el("button", { class: "t-btn", onclick: add }, "Add")), shown];
  // A brain on a laptop lets in only that laptop's device unless it is told otherwise; a home server's says by its own setup.
  if ((c.brainHere || c.role === "server") && !r.housed) {
    parts.push(mgRow("Let other devices in", r.listen === "network" ? "Devices on the network may reach it, each with its key" : "Only this computer's own device reaches it now",
      mgSwitch(r.listen === "network", (on) => setConfig({ listen: on ? "network" : "local" }))));
  }
  return parts;
}

// ---------------------------------------------------------------- Morgan: the assistant

async function mgAssistant() {
  const m = await ask("config.get");
  if (!mgLive() || failed(m)) return;
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const inputs = {
    name: mgInput(m.name), userName: mgInput(m.userName), wakeWord: mgInput(m.wakeWord), interruptWord: mgInput(m.interruptWord),
    followUpSeconds: el("input", {}), timeZone: mgInput(m.timeZone, { placeholder: here }),
    home: mgInput(m.home, { placeholder: "Portland, Maine — or 43.66, -70.26" }),
  };
  let units = m.weatherUnits || "auto";
  const unitsPick = choiceOf([["auto", "By time zone"], ["f", "°F"], ["c", "°C"]], units, (u) => { units = u; });
  inputs.followUpSeconds.value = m.followUpSeconds ?? "";
  const known = mgSwitch(!!m.knownVoicesOnly, (on, sw) => sw.classList.toggle("on", on));
  const save = async () => {
    const values = {};
    for (const [k, input] of Object.entries(inputs)) {
      let v = input.value.trim();
      if (String(m[k] ?? "") === v) continue;
      // For these an empty box turns it off (Morgan reads "" so); for the rest, empty is the default.
      if (v === "" && !["wakeWord", "interruptWord", "userName"].includes(k)) v = null;
      else if (k === "followUpSeconds") v = Number(v);
      values[k] = v;
    }
    const kv = known.classList.contains("on");
    if (kv !== !!m.knownVoicesOnly) values.knownVoicesOnly = kv;
    if (units !== (m.weatherUnits || "auto")) values.weatherUnits = units;
    if (!Object.keys(values).length) { say("Nothing changed"); return; }
    setConfig(values);
  };
  mgBody(
    mgRow("Name", "What it answers to", inputs.name),
    mgRow("Your name", "What it calls you; empty, nothing", inputs.userName),
    mgRow("Wake word", "Empty turns it off", inputs.wakeWord),
    mgRow("Interrupt word", "Said while it speaks, stops it; empty turns it off", inputs.interruptWord),
    mgRow("Follow-up", "Seconds it listens after answering", stepper(inputs.followUpSeconds, { min: 0, max: 30 })),
    mgRow("Time zone", `Where you are; empty is this computer's, ${here}`, inputs.timeZone,
      el("button", { class: "t-btn", onclick: () => { inputs.timeZone.value = here; } }, "This computer's")),
    mgRow("Home", "The weather here when a device cannot say where it is (a speaker); with Location on, this computer says", inputs.home),
    mgRow("Weather in", "", unitsPick),
    mgRow("Known voices only", "Answer only voices it has been taught", known),
    el("div", { class: "row" }, el("span", { class: "name" }), el("span", { class: "what" },
      el("button", { class: "t-btn", onclick: save }, "Save to Morgan"), el("span", { class: "note", style: "margin:0" }, "Some changes restart Morgan for a moment"))));
}

// ---------------------------------------------------------------- Morgan: models

async function mgModels() {
  const [m, account, place] = await Promise.all([ask("config.get"), ask("oracle.account"), mgPlace ? Promise.resolve(mgPlace) : ask("client.get")]);
  if (!mgLive() || failed(m)) return;
  if (place.ok) mgPlace = place;
  const savedUrl = (m.ollama || {}).url || "";
  const url = mgInput(savedUrl, { placeholder: "http://host:11434" });
  const models = el("div", {});
  let listedFrom = savedUrl;

  // The chat and embedding models the server has, as chips; picking one saves it
  // (with the address it came from, when that is not the one saved).
  const chips = (list, current, key, strip) => el("div", { class: "mg-chips" }, ...list.map((x) => {
    const name = strip ? x.name.replace(/:latest$/, "") : x.name;
    return el("button", { class: "chip" + (name === current ? " on" : ""), onclick: () => name !== current || listedFrom !== savedUrl
      ? setConfig({ [key]: name, ...(listedFrom !== savedUrl ? { "ollama.url": listedFrom } : {}) }) : null },
    name, el("small", {}, `${x.gb} GB`));
  }));
  const look = async () => {
    listedFrom = url.value.trim() || savedUrl;
    models.replaceChildren(el("p", { class: "note" }, "Looking…"));
    const r = await ask("ollama.models", { url: listedFrom });
    if (!mgLive()) return;
    if (!r.ok) { models.replaceChildren(el("p", { class: "note err" }, `Could not reach it: ${r.error}`)); return; }
    const chat = (m.ollama || {}).model, embed = m.embedModel;
    const missing = (list, name, strip) => name && !list.some((x) => (strip ? x.name.replace(/:latest$/, "") : x.name) === name)
      ? [el("p", { class: "note" }, `Set: ${name}, which this server does not have`)] : [];
    // The model that looks (Morgan's visionModel): the chat model unless one of its own is chosen — and a warning when what looks cannot see.
    const vision = m.visionModel || "";
    const chatSees = (r.chat || []).find((x) => x.name === chat);
    const blind = !vision && chatSees && chatSees.sees === false;
    const visionChips = el("div", { class: "mg-chips" },
      el("button", { class: "chip" + (!vision ? " on" : ""), onclick: () => vision ? setConfig({ visionModel: "" }) : null }, "Same as the chat model"),
      ...(r.vision || []).map((x) => el("button", { class: "chip" + (x.name === vision ? " on" : ""), onclick: () => x.name !== vision ? setConfig({ visionModel: x.name }) : null },
        x.name, el("small", {}, `${x.gb} GB`))));
    // How hard replies think (Morgan 1.20): the levels the chat model names, shown only where it has any.
    // A level it lacks is shown as Morgan sends it: On where it has only on and off, else Off.
    const levels = (chatSees && chatSees.think) || [];
    const want = (m.ollama || {}).think ?? false;
    const shown = levels.includes(want) ? want : want !== false && levels.includes(true) ? true : false;
    const levelName = (v) => v === false ? "Off" : v === true ? "On" : v === "xhigh" ? "X-high" : v[0].toUpperCase() + v.slice(1);
    const thinking = levels.length ? [
      el("h3", {}, "Thinking"),
      el("p", { class: "note", style: "margin:0 0 6px" }, "How hard Morgan thinks before replying. Higher is slower to start."),
      el("div", { class: "mg-chips" }, segOf(levels.map((v) => [v, levelName(v)]), shown, (v) => setConfig({ "ollama.think": v }))),
    ] : [];
    models.replaceChildren(
      el("h3", {}, "Chat model"), chips(r.chat || [], chat, "ollama.model", false), ...missing(r.chat || [], chat, false),
      ...thinking,
      el("h3", {}, "Vision model"), el("p", { class: blind ? "note err" : "note", style: "margin:0 0 6px" },
        blind ? `${chat} can't see. Choose a vision model below.`
          : "What Morgan sees with. Only models that can see are listed."),
      visionChips,
      el("h3", {}, "Embedding model"), el("p", { class: "note", style: "margin:0 0 6px" }, "For finding earlier conversations. Changing it re-reads the whole transcript."),
      chips(r.embedding || [], embed, "embedModel", true), ...missing(r.embedding || [], embed, true));
  };
  url.addEventListener("keydown", (e) => { if (e.key === "Enter") look(); });

  const oracle = m.oracleModel || "";
  const plans = [["haiku", "Haiku"], ["sonnet", "Sonnet"], ["opus", "Opus"]];
  if (oracle && !plans.some(([v]) => v === oracle)) plans.push([oracle, oracle]);

  const accountRow = el("div", {});
  const drawAccount = (a) => {
    const said = !a.ok ? (a.error || "Morgan did not say") : a.loggedIn ? `${a.email || "Signed in"}${a.plan ? ` · ${a.plan}` : ""}` : a.error || "Not signed in";
    // The sign-in is the brain's, kept where it runs: on another computer, it is made there.
    const elsewhere = mgPlace && mgPlace.role === "client" && !mgPlace.brainHere;
    const sign = elsewhere
      ? el("small", { class: "note" }, `On ${mgPlace.server}: heymorgan ${a.ok && a.loggedIn ? "logout" : "login"} there`)
      : a.ok && a.loggedIn
        ? el("button", { class: "t-btn", onclick: () => { bridge.morganAccount("logout"); say("Sign out in the terminal, then Check again"); } }, "Sign out")
        : el("button", { class: "t-btn", onclick: () => { bridge.morganAccount("login"); say("Sign in in the terminal and your browser, then Check again"); } }, "Sign in");
    accountRow.replaceChildren(mgRow("Claude account", said, sign,
      el("button", { class: "t-btn", onclick: async () => { say("Checking…"); const r = await ask("oracle.account"); if (mgLive()) { drawAccount(r); say(""); } } }, "Check again")));
  };
  drawAccount(account);

  const whose = mgPlace && mgPlace.role === "client" && !mgPlace.brainHere
    ? `These are the brain's, on ${mgPlace.server}, changed there from here.` : "These are the brain's, on this computer.";
  mgBody(
    el("p", { class: "note", style: "margin:0 0 6px" }, whose),
    el("h3", {}, "Ollama"),
    mgRow("Address", "The Ollama server that does the talking", url,
      el("button", { class: "t-btn", onclick: look }, "Look"),
      el("button", { class: "t-btn", onclick: () => { const u = url.value.trim(); if (u && u !== savedUrl) setConfig({ "ollama.url": u }); else say("Nothing changed"); } }, "Use it")),
    models,
    el("h3", {}, "The Oracle"),
    el("p", { class: "note", style: "margin:0 0 6px" }, "Claude, for what the local model cannot do. Its sign-in is its own, apart from any other Claude login here."),
    mgRow("Model", "", segOf(plans, oracle, (v) => setConfig({ "oracle.model": v }))),
    accountRow);
  look();
}

// ---------------------------------------------------------------- Morgan: voice

async function mgVoice() {
  const [v, heard] = await Promise.all([ask("voice.list"), ask("voices.status")]);
  if (!mgLive() || failed(v)) return;
  let chosen = v.kokoroVoice;
  const grid = el("div", { class: "mg-chips mg-scroll" });
  const drawGrid = () => grid.replaceChildren(...(v.kokoro || []).map((name) =>
    el("button", { class: "chip" + (name === v.kokoroVoice && v.engine === "kokoro" ? " on" : "") + (name === chosen ? " picked" : ""),
      onclick: () => { chosen = name; drawGrid(); chosenName.textContent = name; } }, name)));
  const chosenName = el("span", { class: "n", style: "width:auto" }, chosen || "");
  drawGrid();
  const parts = [el("h3", {}, "Morgan's voice")];
  const made = heard.ok && heard.where === "here" ? "on this computer" : "by the brain";
  parts.push(el("p", { class: "note" }, `Morgan's speech is made ${made}, and heard here.`));
  if (!v.kokoroInstalled) parts.push(el("p", { class: "note err" }, `Kokoro is not installed where Morgan's speech is made (${made}).`));
  parts.push(grid, mgRow("Chosen", "Hear it before using it", chosenName,
    el("button", { class: "t-btn", onclick: async () => { if (chosen) await change("voice.preview", { engine: "kokoro", voice: chosen }, "Playing…"); } }, "Hear it"),
    el("button", { class: "t-btn", onclick: () => {
      if (!chosen) return;
      const values = {};
      if (chosen !== v.kokoroVoice) values.kokoroVoice = chosen;
      if (v.engine !== "kokoro") values.engine = "kokoro";
      if (Object.keys(values).length) setConfig(values); else say("Already its voice");
    } }, "Use it")));

  // Voices it knows, by whom; teaching one is done by speaking, when Morgan asks.
  parts.push(el("h3", {}, "Voices it knows"));
  const known = el("div", {});
  const drawKnown = (s) => {
    if (!s.ok) { known.replaceChildren(el("p", { class: "note err" }, s.error || "Morgan did not say")); return; }
    if (!s.installed) { known.replaceChildren(el("p", { class: "note" }, "Telling voices apart is not installed where Morgan's speech is made.")); return; }
    const who = el("input", { type: "text", spellcheck: "false", placeholder: "Whose voice?" });
    const teach = async () => {
      const name = who.value.trim();
      if (!name) { say("Whose voice is it? Type a name first", true); return; }
      if (await change("voices.enroll", { name, aloud: true })) {
        say("Speak when Morgan asks");
        known.append(el("p", { class: "note" }, `Speak when Morgan asks: ${name}, six short lines, about a minute.`),
          el("div", { class: "data-buttons" }, el("button", { class: "t-btn", onclick: async () => drawKnown(await ask("voices.status")) }, "Look again")));
      }
    };
    who.addEventListener("keydown", (e) => { if (e.key === "Enter") teach(); });
    // Taught here, a voice is this device's own; one shared by every device is forgotten for all of them.
    const prints = s.prints || (s.enrolled || []).map((name) => ({ name, own: s.where === "here" }));
    known.replaceChildren(
      ...prints.map((p) => mgRow(p.name, s.where === "here" ? "" : p.own ? "Taught on this device, for this device" : "Shared by every device",
        twiceBtn("Forget", p.own || s.where === "here" ? "Forget it?" : "Forget on every device?", async () => {
          const r = await change("voices.forget", { name: p.name, scope: p.own ? "device" : "everywhere" }, `${p.name} forgotten`);
          if (r) drawKnown(r);
        }))),
      ...((s.enrolled || []).length ? [] : [Kit.empty("None taught yet")]),
      mgRow("Teach a voice", "Its person speaks six short lines", who, el("button", { class: "t-btn", onclick: teach }, "Enroll")));
  };
  drawKnown(heard);
  parts.push(known);
  mgBody(...parts);
}

// ---------------------------------------------------------------- Morgan: memory

const mgOpen = new Set(); // topics shown open, kept across readings
let mgFilter = "";
let mgByDate = false; // every note newest first, whatever its topic, rather than topic by topic
const mgTopicsOff = new Set(); // the topics left out, by name

// Morgan puts the day a note was made at its end: "(2026-11-05)". A note typed in Settings has none.
const NOTE_DATE = /\s*\((\d{4}-\d{2}-\d{2})\)\s*$/;
// A topic's color: by its name, so that it keeps it when others come and go.
const topicTint = (name) => `var(--tint-${[...String(name)].reduce((sum, ch) => (sum * 31 + ch.codePointAt(0)) % 8, 0) + 1})`;

async function mgMemory() {
  const [mem, garden] = await Promise.all([ask("memory.list"), ask("memory.garden.report")]);
  if (!mgLive() || failed(mem)) return;
  const topics = mem.topics || [];
  // Notes are addressed by their place in the topic: one changed, the topic is
  // read again before another of its notes may be.
  const busy = new Set();
  const again = () => loadMorgan(true);
  const noteChange = async (topic, op, args, said) => {
    busy.add(topic);
    drawNotes();
    await change(op, { topic, ...args }, said);
    again();
  };

  const filter = Kit.searchBox(el("input", { type: "text", spellcheck: "false", placeholder: "Find topics and notes" }));
  filter.value = mgFilter;
  filter.addEventListener("input", () => { mgFilter = filter.value; drawNotes(); });
  const list = el("div", { class: "mg-scroll mg-topics" });
  const picker = el("div", { class: "mg-picker" });
  const views = el("span");

  // One note, to change where it stands. By date its day is said beside it, so it is not in the words
  // being changed, and goes back on the end of them.
  const noteRow = (t, { text, index }, dated = false) => {
    const locked = busy.has(t.name);
    const others = topics.filter((o) => o.name !== t.name);
    const day = dated ? text.match(NOTE_DATE)?.[1] : null;
    const words = day ? text.replace(NOTE_DATE, "") : text;
    const body = el("div", { class: "mg-note-text", ...(locked ? {} : { contenteditable: "plaintext-only" }), spellcheck: "false" }, words);
    const done = () => {
      const now = body.textContent.replace(/\s+/g, " ").trim();
      if (busy.has(t.name) || now === words) return;
      if (!now) { body.textContent = words; say("An empty note is deleted with ×", true); return; }
      noteChange(t.name, "memory.note.set", { index, text: day ? `${now} (${day})` : now }, "Note changed");
    };
    body.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); body.blur(); }
      if (e.key === "Escape") { e.stopImmediatePropagation(); body.textContent = words; body.blur(); }
    });
    body.addEventListener("blur", done);
    // Where it may go, in the kit's menu (kit.js): put away by a press elsewhere or Escape, as every menu is.
    const moveBtn = el("button", { class: "t-btn small", onclick: (e) => {
      if (Kit.openedBy() === e.currentTarget) { Kit.popAway(); return; }
      Kit.menu(e.currentTarget, others.map((o) => ({ label: o.name, act: () => noteChange(t.name, "memory.note.move", { index, to: o.name }, `Moved to ${o.name}`) })));
    } }, "Move to…");
    return el("div", { class: "mg-note" + (locked ? " locked" : "") },
      ...(dated ? [el("div", { class: "mg-note-of" }, el("span", { class: "dot", style: `background: ${topicTint(t.name)}` }), t.name)] : []),
      el("div", { class: "mg-note-row" }, body, ...(others.length && !locked ? [moveBtn] : []),
        ...(locked ? [] : [Kit.twice(xBtn("Delete it"), { ask: "Delete it?", act: () => noteChange(t.name, "memory.note.delete", { index }, "Note deleted") })])));
  };

  const topicBlock = (t, notesShown, open) => {
    const head = el("button", { class: "mg-topic-head" + (open ? " open" : ""), onclick: () => { if (mgOpen.has(t.name)) mgOpen.delete(t.name); else mgOpen.add(t.name); drawNotes(); } },
      Kit.caret(open), el("b", {}, t.name), el("small", {}, `${t.notes.length} · ${t.description || "no description"}`));
    const block = el("div", { class: "mg-topic" }, head);
    if (!open) return block;
    const locked = busy.has(t.name);
    const notes = notesShown.map((note) => noteRow(t, note));
    if (!t.notes.length) notes.push(Kit.empty("Nothing here yet"));
    else if (!notesShown.length) notes.push(Kit.empty("Nothing matches"));

    const add = el("input", { type: "text", spellcheck: "false", placeholder: "+ Note: type it and press Enter" });
    add.addEventListener("keydown", (e) => { if (e.key === "Enter" && add.value.trim() && !busy.has(t.name)) noteChange(t.name, "memory.note.add", { text: add.value.trim() }, "Note added"); });

    // Its name and description, changed together.
    const tools = el("div", { class: "data-buttons" });
    const drawTools = () => tools.replaceChildren(
      el("button", { class: "t-btn", onclick: renaming }, "Rename"),
      twiceBtn("Delete topic", "Delete it and its notes?", async () => { mgOpen.delete(t.name); await change("memory.topic.delete", { topic: t.name }, "Topic deleted"); again(); }));
    const renaming = () => {
      const name = mgInput(t.name, { placeholder: "Its name" });
      const description = mgInput(t.description, { placeholder: "What belongs here" });
      tools.replaceChildren(name, description,
        el("button", { class: "t-btn", onclick: drawTools }, "Cancel"),
        el("button", { class: "t-btn", onclick: async () => {
          const n = name.value.trim() || t.name;
          if (await change("memory.topic.rename", { topic: t.name, name: n, description: description.value.trim() }, "Topic changed")) {
            if (mgOpen.delete(t.name)) mgOpen.add(n);
            again();
          }
        } }, "Save"));
      name.focus();
    };
    drawTools();
    block.append(el("div", { class: "mg-topic-body" }, ...notes, ...(locked ? [] : [add]), tools));
    return block;
  };

  // As Library's Find: the topics in their colors, each with how many, pressed to leave it out.
  function drawPicker(counts) {
    picker.replaceChildren(el("div", { class: "gv-kinds" }, ...topics.map((t) =>
      el("button", { class: `chip kchip${mgTopicsOff.has(t.name) ? "" : " on"}${counts.get(t.name) ? "" : " none"}`, title: `${mgTopicsOff.has(t.name) ? "Show" : "Hide"} ${t.name}`,
        onclick: () => { if (mgTopicsOff.has(t.name)) mgTopicsOff.delete(t.name); else mgTopicsOff.add(t.name); drawNotes(); } },
        el("span", { class: "dot", style: `background: ${topicTint(t.name)}` }), t.name, el("span", { class: "n" }, String(counts.get(t.name) || 0)))),
      el("button", { class: "t-btn small kall", title: mgTopicsOff.size ? "Show every topic" : "Hide every topic", onclick: () => {
        if (mgTopicsOff.size) mgTopicsOff.clear(); else for (const t of topics) mgTopicsOff.add(t.name);
        drawNotes();
      } }, mgTopicsOff.size ? "All" : "None")));
  }

  function drawNotes() {
    views.replaceChildren(segOf([["topic", "By topic"], ["date", "By date"]], mgByDate ? "date" : "topic", (v) => { mgByDate = v === "date"; drawNotes(); }));
    const q = mgFilter.trim().toLowerCase();
    const has = (s) => Kit.matches(q, s);
    const found = (t) => t.notes.map((text, index) => ({ text, index })).filter((n) => !q || has(n.text) || has(t.name) || has(t.description));
    drawPicker(new Map(topics.map((t) => [t.name, found(t).length])));
    if (mgByDate) return drawByDate(found);
    drawTopics(q, has);
  }

  // Newest first, under the day; those with no day, after them all.
  function drawByDate(found) {
    const rows = topics.filter((t) => !mgTopicsOff.has(t.name)).flatMap((t) => found(t).map((note) => ({ t, note, day: note.text.match(NOTE_DATE)?.[1] ?? "" })));
    rows.sort((a, b) => b.day.localeCompare(a.day));
    const out = [];
    let day = null;
    for (const row of rows) {
      if (row.day !== day) {
        day = row.day;
        out.push(el("div", { class: "mg-day" }, day ? Kit.day(`${day}T12:00:00`, { year: true }) : "No date"));
      }
      out.push(noteRow(row.t, row.note, true));
    }
    list.replaceChildren(...(out.length ? out : [Kit.empty(mgFilter.trim() ? "Nothing matches" : "Nothing to show")]));
  }

  function drawTopics(q, has) {
    const blocks = [];
    for (const t of topics) {
      if (mgTopicsOff.has(t.name)) continue;
      const all = t.notes.map((text, index) => ({ text, index }));
      if (!q) { blocks.push(topicBlock(t, all, mgOpen.has(t.name))); continue; }
      const byName = has(t.name) || has(t.description);
      const matching = all.filter((n) => has(n.text));
      if (!byName && !matching.length) continue;
      // A topic found by its notes opens on them; found by its name, on all of them.
      blocks.push(topicBlock(t, byName ? all : matching, mgOpen.has(t.name) || (!byName && matching.length > 0)));
    }
    list.replaceChildren(...(blocks.length ? blocks : [Kit.empty(q ? "Nothing matches" : topics.length ? "Nothing to show" : "No topics yet")]));
  }
  drawNotes();

  const newName = el("input", { type: "text", spellcheck: "false", placeholder: "Its name" });
  const newWhat = el("input", { type: "text", spellcheck: "false", placeholder: "What belongs here" });
  const addTopic = async () => {
    const name = newName.value.trim();
    if (!name) { say("A topic needs a name", true); return; }
    if (await change("memory.topic.add", { name, description: newWhat.value.trim() }, "Topic added")) { mgOpen.add(name); again(); }
  };
  newWhat.addEventListener("keydown", (e) => { if (e.key === "Enter") addTopic(); });

  // Documents kept in full, and pictures, each opened in a sheet in the page.
  const docs = (mem.documents || []).map((d) => mgRow(d.title, [d.source, mgWhen(d.t), `${Number(d.size).toLocaleString()} characters`].filter(Boolean).join(" · "),
    el("button", { class: "t-btn", onclick: () => mgReadDoc(d.title) }, "Read"),
    twiceBtn("Delete", "Delete it?", async () => { if (await change("memory.document.delete", { title: d.title }, "Deleted from memory; the original is untouched")) again(); })));
  const pics = (mem.pictures || []).map((p) => el("button", { class: "mg-pic", title: p.note || p.label, onclick: () => mgViewPicture(p) },
    el("b", {}, p.label), el("small", {}, p.note || mgWhen(p.t))));

  mgBody(
    el("div", { class: "row" }, el("span", { class: "name" }, "Topics", el("small", {}, `${topics.length}`)), el("span", { class: "what" }, views, filter)),
    picker,
    list,
    mgRow("+ Topic", "", newName, newWhat, el("button", { class: "t-btn", onclick: addTopic }, "Add")),
    el("h3", {}, "Documents kept in full"),
    el("div", { class: "mg-scroll" }, ...(docs.length ? docs : [Kit.empty("None")])),
    el("h3", {}, "Pictures"),
    pics.length ? el("div", { class: "mg-pics mg-scroll" }, ...pics) : el("p", { class: "note" }, "None. Say “remember what I look like” or “this is my dog” while the camera can see."),
    mgGarden(garden, again));
}

// The gardener: what it changed, day by day, each change undone on its own.
function mgGarden(g, again) {
  const now = el("button", { class: "t-btn small" }, "Tidy now");
  now.addEventListener("click", async () => {
    now.disabled = true;
    now.textContent = "Tidying…";
    say("Tidying… this can take minutes");
    const r = await change("memory.garden.run", {});
    if (r) say(r.changes ? `Tidied: ${r.changes} change${r.changes === 1 ? "" : "s"}` : "Tidied: nothing to change");
    if (mgLive()) again();
  });
  const days = (g && g.ok ? g.days : null) || [];
  const report = days.flatMap((day) => [
    el("div", { class: "label mg-day" }, day.when || day.day),
    ...(day.changes || []).map((c) => el("div", { class: "row mg-change" + (c.undone ? " undone" : "") },
      el("span", { class: "mg-said" }, c.said || c.kind, ...(c.detail ? [el("small", {}, c.detail)] : [])),
      el("span", { class: "what mg-end" }, c.undone ? el("span", { class: "note", style: "margin:0" }, "Undone")
        : el("button", { class: "t-btn", onclick: async () => { if (await change("memory.garden.undo", { id: c.id }, "Undone")) again(); } }, "Undo")))),
  ]);
  return el("div", {},
    el("h3", { class: "with-btn" }, "Kept tidy", now),
    ...(g && !g.ok ? [el("p", { class: "note err" }, g.error || "")] : []),
    report.length ? el("div", { class: "mg-scroll" }, ...report)
      : el("p", { class: "note" }, "Nothing tidied yet. Once a day, when nothing is going on, Morgan merges notes that say the same thing, folds small topics it made into the others, and splits topics grown too big. Topics you made are never folded away."));
}

// A sheet over the page: a document's text or a picture. Escape puts it away, not Settings.
function mgSheet(title, ...kids) {
  mgCloseSheet();
  const sheet = el("div", { class: "kit-scrim", id: "mg-sheet", onclick: (e) => { if (e.target === sheet) mgCloseSheet(); } },
    el("div", { class: "kit-sheet mg-sheet-box" },
      el("div", { class: "mg-sheet-head" }, el("span", { class: "label" }, title), el("button", { class: "t-btn small", onclick: mgCloseSheet }, "Close")),
      ...kids));
  document.body.append(sheet);
  return sheet;
}
function mgCloseSheet() { const s = $("mg-sheet"); if (s) s.remove(); }
addEventListener("keydown", (e) => {
  if (e.key === "Escape" && $("mg-sheet")) { e.stopImmediatePropagation(); mgCloseSheet(); }
}, { capture: true });

async function mgReadDoc(title) {
  const text = el("div", { class: "mg-sheet-text" }, "Reading…");
  mgSheet(title, text);
  const r = await ask("memory.document.get", { title });
  if (!r.ok) { text.textContent = r.error || "Morgan did not answer"; text.classList.add("err"); return; }
  text.textContent = r.text || "";
  const meta = [r.source, mgWhen(r.t)].filter(Boolean).join(" · ");
  if (meta) text.before(el("p", { class: "note", style: "margin:0 0 8px" }, meta));
  if (r.more) text.after(el("p", { class: "note" }, `…and ${Number(r.more).toLocaleString()} more characters, not shown here.`));
}

async function mgViewPicture(p) {
  const box = el("div", { class: "mg-sheet-pic" }, el("p", { class: "note" }, "Opening…"));
  mgSheet(p.label, box, ...(p.note ? [el("p", { class: "note" }, p.note)] : []),
    el("div", { class: "data-buttons" }, twiceBtn("Delete", "Delete it?", async () => {
      if (await change("memory.picture.delete", { label: p.label }, "Picture deleted")) { mgCloseSheet(); if (mgLive()) loadMorgan(true); }
    })));
  const r = await ask("memory.picture.view", { label: p.label });
  if (!r.ok || !r.data) { box.replaceChildren(el("p", { class: "note err" }, r.error || "Morgan did not send the picture")); return; }
  // Morgan keeps JPEGs mostly; a PNG says so in its first bytes.
  const type = r.data.startsWith("iVBOR") ? "image/png" : "image/jpeg";
  box.replaceChildren(el("img", { alt: p.label, src: `data:${type};base64,${r.data}` }));
}

// ---------------------------------------------------------------- Morgan: reminders

async function mgReminders() {
  const r = await ask("reminders.list");
  if (!mgLive() || failed(r)) return;
  const draw = (list) => mgBody(...(list.length ? list.map((x) => mgRow(x.text || "A timer", x.when || mgWhen(x.at),
    twiceBtn("Cancel", "Cancel it?", async () => { const now = await change("reminders.cancel", { id: x.id }, "Cancelled"); if (now && mgLive()) draw(now.reminders || []); })))
    : [el("p", { class: "note" }, "None. Say “remind me to…” or “set a timer for…”, and Morgan speaks up when it is due.")]));
  draw(r.reminders || []);
}

// ---------------------------------------------------------------- Morgan: connections

const mgToolsOpen = new Set();
const MODES = [["allow", "Allow"], ["ask", "Ask"], ["off", "Off"]];
const MODE_SAID = { allow: "runs when Morgan calls it", ask: "waits for your yes", off: "not given to Morgan" };

/*
 * Morgan's MCP servers, in two lists: those Morgan's brain keeps, on this
 * computer or another — and **this machine's own**
 * (`client.json`), which run here and reach only what is here: Talaris's,
 * which reads this machine's encrypted store, first among them. Both are
 * changed from here; each tool is Allow (run when Morgan calls it), Ask (put
 * to you for a yes first) or Off (protocol 1.5).
 */
async function mgConnections() {
  const [r, own] = await Promise.all([ask("mcp.list"), ask("client.mcp.list")]);
  if (!mgLive() || failed(r)) return;
  let servers = r.servers || [];
  let mine = own.ok ? own.servers || [] : [];
  const client = own.ok && own.role === "client";
  const draw = () => {
    const redrawServers = (x) => { if (x && mgLive()) { servers = x.servers || []; draw(); } };
    const redrawMine = (x) => { if (x && mgLive()) { mine = x.servers || []; draw(); } };
    // This machine's own, as the server lists them too, are shown once: in their own list.
    const ownNames = new Set(mine.map((m) => m.name));
    const theirs = servers.filter((s) => !(s.allow === "device" && ownNames.has(s.name)));

    const serverBlock = (s, onThisMachine) => {
      const elsewhere = s.allow === "device";
      const op = (o) => (onThisMachine ? `client.${o}` : o);
      const redraw = onThisMachine ? redrawMine : redrawServers;
      const key = `${onThisMachine ? "own" : "brain"}:${s.name}`;
      const state = s.connected ? "Connected" : `Can't reach it${s.error ? `: ${s.error}` : ""}`;
      const meta = [s.target, s.hasKey ? "key saved" : "", elsewhere ? "" : state].filter(Boolean).join(" · ");
      const open = mgToolsOpen.has(key);
      const head = el("div", { class: "row net" + (s.connected || elsewhere ? "" : " mg-bad") }, el("span", { class: "name" }, s.name, el("small", {}, meta)),
        el("span", { class: "what" },
          el("button", { class: "t-btn", onclick: () => { if (open) mgToolsOpen.delete(key); else mgToolsOpen.add(key); draw(); } }, open ? "Hide tools" : `Tools (${(s.tools || []).length})`),
          ...(elsewhere ? [] : [twiceBtn("Remove", "Remove it?", async () => redraw(await change(op("mcp.remove"), { name: s.name }, "Server removed")))])));
      const block = el("div", { class: "mg-server" }, head);
      if (!open) return block;
      const body = el("div", { class: "mg-tools" });
      // Another device's own: changed on that device.
      if (elsewhere) body.append(el("p", { class: "note", style: "margin:0 0 4px" }, `Kept on ${s.device}; changed there.`));
      else {
        body.append(mgRow("Tools that change things", "Until one is set by itself: Ask, or Off", segOf([["all", "Ask"], ["read", "Off"]], s.allow,
          async (allow) => redraw(await change(op("mcp.allow"), { name: s.name, allow }, "Saved")))));
      }
      for (const t of s.tools || []) {
        const mode = t.mode || (t.on ? (t.readOnly ? "allow" : "ask") : "off");
        body.append(mgRow(t.name, `${t.readOnly ? "Reads" : "Changes things"} · ${MODE_SAID[mode]}`, ...(elsewhere ? [] : [segOf(MODES, mode,
          async (m) => redraw(await change(op("mcp.tool"), { name: s.name, tool: t.name, mode: m }, `${t.name}: ${m}`)))])));
      }
      if (!(s.tools || []).length) body.append(el("p", { class: "note", style: "margin:4px 0" }, "No tools read."));
      block.append(body);
      return block;
    };

    const reconnect = el("button", { class: "t-btn small" }, "Reconnect all");
    reconnect.addEventListener("click", async () => { reconnect.disabled = true; say("Connecting…"); redrawServers(await change("mcp.reconnect", {}, "Connected again")); reconnect.disabled = false; });

    const name = el("input", { type: "text", spellcheck: "false", placeholder: "Short name" });
    const target = el("input", { type: "text", spellcheck: "false", placeholder: "https://… or a command to run" });
    const key = el("input", { type: "password", placeholder: "Access key, if it needs one" });
    // A client adds a server to the brain on the server, or to its own list, here.
    let where = "brain";
    const mgRowWhere = () => {
      const row = mgRow("Runs", "On the server, or on this machine (it reaches what is here)",
        segOf([["brain", "On the server"], ["here", "Here"]], where, (w) => { where = w; row.replaceWith(mgRowWhere()); }));
      return row;
    };
    const add = async () => {
      const t = target.value.trim();
      if (!name.value.trim() || !t) { say("A server needs a name, and a URL or a command", true); return; }
      const args = /^https?:\/\//.test(t) ? { name: name.value.trim(), url: t, ...(key.value.trim() ? { key: key.value.trim() } : {}) } : { name: name.value.trim(), command: t };
      say("Connecting…");
      if (where === "here") redrawMine(await change("client.mcp.add", args, "Server added"));
      else redrawServers(await change("mcp.add", args, "Server added"));
    };
    mgBody(
      el("h3", { class: "with-btn" }, client ? "On the server" : "MCP servers", reconnect),
      el("div", { class: "mg-scroll" }, ...(theirs.length ? theirs.map((s) => serverBlock(s, false)) : [Kit.empty("None yet")])),
      ...(mine.length ? [
        el("h3", {}, client ? "On this machine" : "This machine's own"),
        el("p", { class: "note" }, client ? "Run here and offered to the server; what they reach never leaves this machine but as answers."
          : "Kept for this machine (client.json): they stay if Morgan's brain moves to a server."),
        el("div", { class: "mg-scroll" }, ...mine.map((s) => serverBlock(s, true))),
      ] : []),
      el("h3", {}, "Add a server"),
      mgRow("Name", "Letters and digits", name),
      mgRow("Where", "A URL, or a command to run", target),
      mgRow("Access key", "For a URL that needs one", key),
      ...(client ? [mgRowWhere()] : []),
      el("div", { class: "row" }, el("span", { class: "name" }), el("span", { class: "what" }, el("button", { class: "t-btn", onclick: add }, "Add"))),
      el("p", { class: "note" }, "Servers that need a browser sign-in cannot be added here; those are reached through the Oracle."));
  };
  draw();
}

// ---------------------------------------------------------------- Morgan: log

async function mgLog() {
  const r = await ask("log.recent", { count: 200 });
  if (!mgLive() || failed(r)) return;
  const lines = r.lines || [];
  const box = el("div", { class: "mg-log" }, ...(lines.length ? lines.map((l) =>
    el("div", { class: `mg-line ${l.level || "info"}` }, el("span", { class: "mg-at" }, l.at || ""), el("span", {}, l.text || "")))
    : [Kit.empty("Nothing logged since it started")]));
  mgBody(el("h3", { class: "with-btn" }, "The latest 200 lines", el("button", { class: "t-btn small", onclick: () => loadMorgan(true) }, "Refresh")), box);
  box.scrollTop = box.scrollHeight;
}

const MG_PAGES = { where: mgWhere, assistant: mgAssistant, models: mgModels, voice: mgVoice, memory: mgMemory,
  reminders: mgReminders, connections: mgConnections, log: mgLog };

// ---------------------------------------------------------------- pages and ways back

// ---------------------------------------------------------------- wallpaper
//
// Whose wallpaper is on show: the default ("") — every project without its
// own — or one project's. The strip above says which: the default first,
// then each project, its own picture or the default's, faded. Choosing a
// picture for a project that has none gives it its own; "Use the default"
// gives it up. A new picture comes through the desktop's chooser.
let wallScope = null;
function drawWallpaper(w) {
  if (wallScope === null) wallScope = w.scope || "";
  const stamp = Date.now();
  const tile = (scope, name, sub, own) => {
    const b = el("button", { class: "wall" + (scope === wallScope ? " on" : "") + (scope && !own ? " inherits" : ""), title: scope ? (own ? `${name}: its own` : `${name}: the default`) : "Every project without its own" });
    b.append(el("img", { alt: "", src: `talaris-ui://wallpaper/?${scope ? `project=${encodeURIComponent(scope)}&` : ""}t=${stamp}` }),
      el("span", { class: "wn" }, name), el("span", { class: "ws" }, sub));
    b.addEventListener("click", () => { wallScope = scope; bridge.wallpaper(scope, (text) => drawWallpaper(JSON.parse(text))); });
    return b;
  };
  const projects = (w.projects || []).slice().sort((a, b) => (b.id === w.here) - (a.id === w.here) || (b.home - a.home) || a.name.localeCompare(b.name));
  $("walls").replaceChildren(tile("", "Default", "every project", true),
    ...projects.map((p) => tile(p.id, p.name, [p.id === w.here ? "here" : "", p.own ? "own" : "default"].filter(Boolean).join(" · "), p.own)));
  const scoped = wallScope !== "";
  $("wall-name").textContent = scoped && !w.own ? "The default" : w.color ? `Color ${w.color}` : w.path ? w.path.replace(/^\/home\/[^/]+/, "~") : "None set";
  // A color instead of a picture: a few, and any other by its hex. A color fills the screen, so it has no fit.
  const color = (scoped && !w.own) ? "" : w.color || "";
  const anyColor = color && !WALL_COLORS.includes(color);
  $("wall-colors").replaceChildren(...WALL_COLORS.map((c) => el("button", { class: c === color ? "on" : "", title: c, style: `background:${c}`,
    onclick: () => { $("wall-picker").classList.remove("open"); bridge.colorWallpaper(wallScope || "", c); } })),
    // Any other color, in a picker of its own: set as you let go.
    el("button", { class: "cv-swatch any" + (anyColor ? " custom is-on on" : ""), title: "Any color", style: anyColor ? `--custom:${color}` : "",
      onclick: () => { const p = $("wall-picker"); p.classList.toggle("open"); if (p.classList.contains("open")) wallPicker.set(color || "#1e2328"); } }));  // look: wallpaper colors, the user's to choose
  if (document.activeElement !== $("wall-hex")) $("wall-hex").value = color;
  $("wall-fit-row").style.display = color ? "none" : "";
  $("wall-preview").src = w.path ? `talaris-ui://wallpaper/?${scoped ? `project=${encodeURIComponent(wallScope)}&` : ""}t=${stamp}` : "";
  // A button style wins over `hidden`: shown or not by its display.
  $("wall-default").style.display = scoped && w.own ? "" : "none";
  seg("wall-fit", [["cover", "Cover"], ["contain", "Contain"], ["tile", "Tile"], ["fill", "Fill"]], w.fit || "cover",
    (fit) => bridge.fitWallpaper(wallScope, fit));
  if (w.error) say(w.error, true);
  else if (w.changed) say("Wallpaper set");
}
const wallPicker = makePicker($("wall-picker"), {
  live: (c) => { $("wall-hex").value = c; },
  done: (c) => bridge && bridge.colorWallpaper(wallScope || "", c),
});
const WALL_COLORS = ["#111214", "#1e2328", "#2e333b", "#1d2838", "#1f2d27", "#33262b", "#d8d4cc", "#eceef1"];  // look: wallpaper colors, the user's to choose
$("wall-hex").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  const v = $("wall-hex").value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(v)) bridge.colorWallpaper(wallScope || "", v);
  else say("A color is like #1e2328", true);  // look: wallpaper colors, the user's to choose
});
$("wall-choose").addEventListener("click", () => bridge && bridge.chooseWallpaper(wallScope || ""));
$("wall-default").addEventListener("click", () => bridge && bridge.defaultWallpaper(wallScope || ""));

// Which set of idle times is on show; the page opens on the one in use.
let powerProfile = "ac";

// Charging is the battery's own, not hypridle's: it works whether or not
// Talaris manages power, once the udev rule lets it write.
function chargingRows() {
  bridge.charging((text) => {
    const ch = JSON.parse(text);
    const rows = ["charge-mode", "charge-start", "charge-stop"];
    if (!ch.present) { $("charge-note").textContent = "No battery."; needs(rows, false); return; }
    $("charge-level").textContent = `Now ${ch.level}%`;
    $("charge-note").textContent = ch.writable ? "" :
      "To change these, install the rule once: sudo cp systemd/90-talaris-battery.rules /etc/udev/rules.d/ && sudo udevadm control --reload && sudo udevadm trigger --subsystem-match=power_supply";
    const setCh = (change) => bridge.setCharging(JSON.stringify({ mode: ch.mode, start: ch.start, stop: ch.stop, ...change }), (error) => {
      if (error) say(error, true); else say("Saved");
      chargingRows();
    });
    seg("charge-mode", ch.modes.map((m) => [m, m]), ch.mode, (mode) => setCh({ mode }));
    slider("charge-start", ch.start ?? 75, (v) => `${v}%`, (start) => setCh({ start }));
    slider("charge-stop", ch.stop ?? 90, (v) => `${v}%`, (stop) => setCh({ stop }));
    needs(["charge-mode"], ch.writable);
    needs(["charge-start", "charge-stop"], ch.writable && ch.mode === "Custom");
    for (const id of ["charge-start", "charge-stop"]) $(id).disabled = !(ch.writable && ch.mode === "Custom");
  });
}

// Two idle managers fight; say so, and what to take out.
function powerNote() {
  chargingRows();
  bridge.power((text) => {
    const st = JSON.parse(text);
    $("power-now").textContent = st.plugged ? "Plugged in now" : "On battery now";
    // Following the light: only where there is a light sensor and a backlight (autobright.py).
    const ab = st.autoBright || {};
    $("auto-bright-row").hidden = !ab.available;
    // Dimming for a bright screen is part of following the light: shown only while that is on.
    $("auto-content-row").hidden = !ab.available || cfg.power.autoBright === false;
    // Its severity, while it is on.
    $("auto-dim-row").hidden = $("auto-content-row").hidden || !cfg.power.autoBrightContent;
    // What it does, and what your own changes have made of it: kept that much brighter or dimmer than the room calls for.
    if (ab.available) $("auto-bright-note").textContent = ab.lean
      ? `Brighter in a bright room, dimmer in a dim one. Kept ${Math.abs(ab.lean)} points ${ab.lean > 0 ? "brighter" : "dimmer"}, as you set it`
      : "Brighter in a bright room, dimmer in a dim one. Change it yourself and it stays that much brighter or dimmer";
    const n = $("power-note");
    if (st.managed && st.others.length) {
      n.textContent = `Another hypridle is running too (${st.others.length}), and screens would lock and turn off twice. Remove "exec-once = hypridle" from hyprland.conf and turn off the hypridle service: systemctl --user disable --now hypridle`;
    } else if (st.managed) {
      n.textContent = "Talaris's hypridle is running with these settings.";
    } else {
      n.textContent = st.others.length ? "Your own hypridle setup is running; Talaris is leaving it alone." : "";
    }
  });
}

// ---------------------------------------------------------------- accounts
//
// GNOME Online Accounts' (accounts.py): listed here, each one's calendar and
// contacts on or off, removed; added in its own window, beside Settings.
function drawAccounts() {
  bridge.accounts((text) => {
    const a = JSON.parse(text);
    const msg = (t, err) => { $("acct-msg").textContent = t || ""; $("acct-msg").className = err ? "note err" : "note"; };
    $("acct-add").disabled = !a.canAdd;
    if (!a.canAdd) $("acct-add-note").textContent = "Needs gnome-online-accounts-gtk: sudo apt install gnome-online-accounts-gtk";
    const done = (err) => { msg(err, !!err); drawAccounts(); };
    $("acct-list").replaceChildren(...(a.accounts.length ? a.accounts.map((acc) => {
      const switches = Object.entries(acc.uses).map(([what, on]) => {
        const sw = el("button", { class: "switch" + (on ? " on" : ""), title: what === "calendar" ? "Calendar" : "Contacts" });
        sw.addEventListener("click", () => bridge.accountSwitch(acc.path, what, !on, done));
        return [el("small", { class: "note", style: "margin:0" }, what === "calendar" ? "Calendar" : "Contacts"), sw];
      }).flat();
      const again = acc.attention ? el("button", { class: "t-btn", onclick: () => { msg("Signing in…"); bridge.accountSignIn(acc.path, done); } }, "Sign in again") : "";
      return netRow(acc.who || acc.provider, acc.attention ? `${acc.provider} · needs signing in again` : acc.provider, "", ...switches, again,
        twiceBtn("Remove", "Remove it?", () => bridge.accountRemove(acc.path, done)));
    }) : [el("p", { class: "note" }, a.present ? "No accounts yet." : `Online Accounts is not running here${a.error ? ` (${a.error})` : ""}.`)]));
  });
}
$("acct-add").addEventListener("click", () => bridge && bridge.accountAdd());

// The colors a calendar may wear, as Google's and Outlook's own run, and the accents.
const CAL_COLORS = Palette.COLORS;
function setColor(id, color) {
  bridge.calendarColor(id, color);
  // Evolution writes it and says so; read the list again a moment after.
  setTimeout(drawCalendars, 500);
}

// Every calendar Evolution has — the accounts', this computer's, the
// birthdays from contacts — by account, each shown in the calendar or not.
function drawCalendars() {
  bridge.calendars((text) => {
    const cals = JSON.parse(text);
    const hidden = new Set((cfg.calendar || {}).hidden || []);
    const byAccount = {};
    for (const c of cals) (byAccount[c.account] ||= []).push(c);
    const rows = Object.entries(byAccount).flatMap(([account, list]) => [
      el("h3", { class: "account" }, account),
      ...list.map((c) => {
        const sw = el("button", { class: "switch" + (hidden.has(c.id) ? "" : " on"), title: "Shown in the calendar" });
        sw.addEventListener("click", () => {
          const now = new Set((cfg.calendar || {}).hidden || []);
          if (now.has(c.id)) now.delete(c.id); else now.add(c.id);
          save({ calendar: { hidden: [...now] } });
        });
        // Its color, chosen from a palette or typed: kept in Evolution, so
        // the calendar and anything else reading these calendars agree.
        const swatch = el("button", { class: "cv-swatch", title: "Its color", style: `background:${c.color || "var(--accent)"}` });
        const palette = el("div", { class: "cal-palette", hidden: "" },
          ...CAL_COLORS.map((col) => el("button", { class: "cv-swatch" + (col === c.color ? " is-on" : ""), style: `background:${col}`, title: col,
            onclick: () => setColor(c.id, col) })),
          (() => {
            const hex = el("input", { type: "text", class: "hex", value: c.color || "", placeholder: "#rrggbb", spellcheck: "false" });
            hex.addEventListener("keydown", (e) => { if (e.key === "Enter" && /^#[0-9a-f]{6}$/i.test(hex.value.trim())) setColor(c.id, hex.value.trim().toLowerCase()); });
            return hex;
          })());
        swatch.addEventListener("click", () => { palette.hidden = !palette.hidden; });
        return el("div", {}, el("div", { class: "row" }, el("span", { class: "name" }, el("span", { style: "display:inline-flex;align-items:center;gap:8px" }, ...(c.plugin || c.own ? [] : [swatch]), c.name)), el("span", { class: "what" }, sw)), palette);
      }),
    ]);
    $("acct-cals").replaceChildren(...(rows.length ? rows : [Kit.empty("No calendars yet")]));
  });
}

// ---------------------------------------------------------------- Wi-Fi and Bluetooth
//
// The same readings and changes as the bar's panels (machine.py), at more
// length: every saved network, in range or not, with whether it is joined by
// itself; every device of yours, with whether it may reconnect by itself.
const bars = (s) => (s == null ? "" : s > 70 ? "Strong" : s > 45 ? "Good" : s > 20 ? "Weak" : "Faint");
let wifiNow = null, btNow = null;
// A first press asks; a second, within a few seconds, does it — as everything is asked (kit.js).
// The small × that takes one thing off (controls.css .x-btn).
function xBtn(title) {
  const b = el("button", { class: "x-btn", title });
  b.innerHTML = Icons.close();
  return b;
}
function twiceBtn(label, ask, act) {
  return Kit.twice(el("button", { class: "t-btn danger" }, label), { ask, act });
}
function working(id, text) { $(id).textContent = text; $(id).className = "note"; }
function netRow(name, meta, cls, ...controls) {
  return el("div", { class: `row net ${cls || ""}` }, el("span", { class: "name" }, name, el("small", {}, meta)), el("span", { class: "what" }, ...controls));
}
function wifiSend(request, msg) { working("wifi-msg", msg); bridge.network(JSON.stringify(request)); }
function btSend(request, msg) { working("bt-msg", msg); bridge.bluetooth(JSON.stringify(request)); }

// The one network whose form is open below its row — a sign-in, a hidden network, a saved one's details — kept
// across redraws by its key.
let wifiOpen = "";
const wifiToggle = (key) => { wifiOpen = wifiOpen === key ? "" : key; drawWifi(wifiNow); };
const field = (attrs) => el("input", { class: "field", ...attrs });
const formRow = (name, ...controls) => el("div", { class: "row" }, el("span", { class: "name" }, name), el("span", { class: "what" }, ...controls));
const wifiForm = (...rows) => el("div", { class: "net-form" }, ...rows);
// 802.1X: the outer method and the inner one the password goes in (machine.py, EAP).
const EAP_CHOICES = [["peap", "PEAP"], ["ttls-pap", "TTLS · PAP"], ["ttls-mschapv2", "TTLS · MSCHAPv2"]];

/** A school's or workplace's network: a username and password, and how they are sent. */
function signInForm(ssid) {
  let method = "peap";
  const how = el("span", { class: "seg" });
  const drawHow = () => how.replaceChildren(...EAP_CHOICES.map(([v, label]) =>
    el("button", { class: v === method ? "on" : "", onclick: () => { method = v; drawHow(); } }, label)));
  drawHow();
  const user = field({ placeholder: "Username" });
  const pw = field({ type: "password", placeholder: "Password" });
  const join = () => user.value && wifiSend({ verb: "enterprise", ssid, method, username: user.value, password: pw.value }, `Signing in to ${ssid}…`);
  pw.addEventListener("keydown", (e) => { if (e.key === "Enter") join(); });
  setTimeout(() => user.focus(), 0);
  return wifiForm(formRow("Sign-in", how), formRow("Username", user), formRow("Password", pw),
    formRow("", el("button", { class: "t-btn", onclick: join }, "Join")),
    el("p", { class: "note" }, "PEAP is the usual one; ask whoever runs the network if it does not take."));
}

/** A network that does not say its name: joined by it. */
function hiddenForm() {
  const name = field({ placeholder: "Network name" });
  const pw = field({ type: "password", placeholder: "None if open" });
  const join = () => name.value && wifiSend({ verb: "hidden", ssid: name.value, password: pw.value }, `Joining ${name.value}…`);
  pw.addEventListener("keydown", (e) => { if (e.key === "Enter") join(); });
  setTimeout(() => name.focus(), 0);
  return wifiForm(formRow("Name", name), formRow("Password", pw), formRow("", el("button", { class: "t-btn", onclick: join }, "Join")));
}

/** A saved network's addressing: automatic or its own, and DNS servers of your choosing. */
function detailsForm(s) {
  const box = wifiForm(el("p", { class: "note" }, "Reading…"));
  bridge.wifiAddressing(s.uuid, (text) => {
    const a = JSON.parse(text || "{}");
    if (!a || a.manual === undefined) { box.replaceChildren(el("p", { class: "note err" }, "Could not read this network's settings.")); return; }
    let manual = a.manual;
    const how = el("span", { class: "seg" });
    const address = field({ value: a.address || "", placeholder: "192.168.1.50/24" });
    const gateway = field({ value: a.gateway || "", placeholder: "192.168.1.1" });
    const dns = field({ value: a.dns || "", placeholder: "The network's own" });
    const own = [formRow("Address", address), formRow("Gateway", gateway)];
    const drawHow = () => {
      how.replaceChildren(...[[false, "Automatic"], [true, "Manual"]].map(([v, label]) =>
        el("button", { class: v === manual ? "on" : "", onclick: () => { manual = v; drawHow(); } }, label)));
      for (const r of own) r.hidden = !manual;
    };
    drawHow();
    const save = () => wifiSend({ verb: "addressing", uuid: s.uuid, manual, address: address.value, gateway: gateway.value, dns: dns.value }, `Saving ${s.name}…`);
    box.replaceChildren(formRow("Address", how), ...own, formRow("DNS servers", dns),
      formRow("", el("button", { class: "t-btn", onclick: save }, "Save")),
      el("p", { class: "note" }, "DNS servers, separated by commas, replace the network's own; leave it empty to use those."));
  });
  return box;
}

function drawWifi(w) {
  wifiNow = w;
  $("wifi-on").classList.toggle("on", !!w.on);
  needs(["wifi-rescan"], !!w.on);
  if (!w.on) {
    $("wifi-saved").replaceChildren(el("p", { class: "note" }, "Wi-Fi is off."));
    $("wifi-near").replaceChildren();
    return;
  }
  $("wifi-saved").replaceChildren(...(w.saved || []).map((s) => {
    const auto = el("button", { class: "switch" + (s.autoconnect ? " on" : ""), title: "Join by itself when in range" });
    auto.addEventListener("click", () => wifiSend({ verb: "auto", uuid: s.uuid, on: !s.autoconnect }, s.autoconnect ? `${s.name} will wait to be joined` : `${s.name} will be joined by itself`));
    const meta = s.active ? "Connected" : s.inRange ? `In range · ${bars(s.signal)}` : "Not in range";
    const act = s.active
      ? el("button", { class: "t-btn", onclick: () => wifiSend({ verb: "leave", ssid: s.name }, `Leaving ${s.name}…`) }, "Disconnect")
      : s.inRange ? el("button", { class: "t-btn", onclick: () => wifiSend({ verb: "join", ssid: s.name, known: true }, `Joining ${s.name}…`) }, "Connect") : "";
    const key = `saved:${s.uuid}`;
    const row = netRow(s.name, meta, s.active ? "current" : s.inRange ? "" : "dim-row", el("small", { class: "note", style: "margin:0" }, "Auto"), auto, act,
      el("button", { class: "t-btn" + (wifiOpen === key ? " on" : ""), onclick: () => wifiToggle(key) }, "Details"),
      twiceBtn("Forget", "Forget it?", () => wifiSend({ verb: "forget", uuid: s.uuid, ssid: s.name }, `Forgetting ${s.name}…`)));
    return wifiOpen === key ? el("div", {}, row, detailsForm(s)) : row;
  }));
  if (!(w.saved || []).length) $("wifi-saved").replaceChildren(Kit.empty("None saved"));
  const fresh = (w.networks || []).filter((n) => !n.known);
  $("wifi-near").replaceChildren(...fresh.map((n) => {
    const meta = `${bars(n.signal)}${n.secure ? " · Secured" : " · Open"}`;
    if (n.enterprise) {
      const key = `sign-in:${n.ssid}`;
      const row = netRow(n.ssid, meta + " · needs a sign-in", "", el("button", { class: "t-btn" + (wifiOpen === key ? " on" : ""), onclick: () => wifiToggle(key) }, "Sign in"));
      return wifiOpen === key ? el("div", {}, row, signInForm(n.ssid)) : row;
    }
    if (!n.secure) return netRow(n.ssid, meta, "", el("button", { class: "t-btn", onclick: () => wifiSend({ verb: "join", ssid: n.ssid }, `Joining ${n.ssid}…`) }, "Join"));
    const pw = el("input", { type: "password", placeholder: "Password", class: "field" });
    const join = () => pw.value && wifiSend({ verb: "join", ssid: n.ssid, password: pw.value }, `Joining ${n.ssid}…`);
    pw.addEventListener("keydown", (e) => { if (e.key === "Enter") join(); });
    return netRow(n.ssid, meta, "", pw, el("button", { class: "t-btn", onclick: join }, "Join"));
  }));
  if (!fresh.length) $("wifi-near").replaceChildren(Kit.empty("Nothing new in range"));
  const hidden = netRow("A hidden network", "One that does not show its name", "",
    el("button", { class: "t-btn" + (wifiOpen === "hidden" ? " on" : ""), onclick: () => wifiToggle("hidden") }, "Join…"));
  $("wifi-near").append(hidden, ...(wifiOpen === "hidden" ? [hiddenForm()] : []));
}

function drawBt(b) {
  btNow = b;
  if (!b.present) { $("bt-mine").replaceChildren(el("p", { class: "note" }, "No Bluetooth here.")); return; }
  $("bt-on").classList.toggle("on", !!b.on);
  $("bt-visible").classList.toggle("on", !!b.visible);
  $("bt-alias").textContent = b.alias ? `As ${b.alias}, for a few minutes` : "For a few minutes";
  needs(["bt-visible", "bt-scan"], !!b.on);
  if (!b.on) { $("bt-mine").replaceChildren(el("p", { class: "note" }, "Bluetooth is off.")); $("bt-near").replaceChildren(); return; }
  $("bt-mine").replaceChildren(...(b.paired || []).map((d) => {
    const trust = el("button", { class: "switch" + (d.trusted ? " on" : ""), title: "Reconnect by itself" });
    trust.addEventListener("click", () => btSend({ verb: d.trusted ? "untrust" : "trust", mac: d.mac }, d.trusted ? `${d.name} will wait to be connected` : `${d.name} will reconnect by itself`));
    const meta = (d.connected ? "Connected" : "Not connected") + (d.battery != null ? ` · ${d.battery}%` : "");
    const act = d.connected
      ? el("button", { class: "t-btn", onclick: () => btSend({ verb: "disconnect", mac: d.mac }, `Disconnecting ${d.name}…`) }, "Disconnect")
      : el("button", { class: "t-btn", onclick: () => btSend({ verb: "connect", mac: d.mac }, `Connecting ${d.name}…`) }, "Connect");
    return netRow(d.name, meta, d.connected ? "current" : "", el("small", { class: "note", style: "margin:0" }, "Auto"), trust, act,
      twiceBtn("Forget", "Forget it?", () => btSend({ verb: "forget", mac: d.mac }, `Forgetting ${d.name}…`)));
  }));
  if (!(b.paired || []).length) $("bt-mine").replaceChildren(Kit.empty("None paired"));
  $("bt-near").replaceChildren(...(b.nearby || []).map((d) =>
    netRow(d.name, d.mac, "", el("button", { class: "t-btn", onclick: () => btSend({ verb: "pair", mac: d.mac, name: d.name }, `Pairing with ${d.name}…`) }, "Pair"))));
  if (!(b.nearby || []).length) $("bt-near").replaceChildren(el("p", { class: "note" }, "Nothing found yet. Put the device in pairing mode, then look."));
}

function onRadio(p) {
  const id = p.kind === "network" ? "wifi-msg" : "bt-msg";
  $(id).textContent = p.error || "";
  $(id).className = p.error ? "note err" : "note";
  if (p.kind === "network") drawWifi(p.state); else drawBt(p.state);
}
$("wifi-on").addEventListener("click", () => wifiSend({ verb: "power", on: !(wifiNow && wifiNow.on) }, "…"));
$("wifi-rescan").addEventListener("click", () => { working("wifi-msg", "Looking…"); bridge.panelRead("network", true); });
$("bt-on").addEventListener("click", () => btSend({ verb: "power", on: !(btNow && btNow.on) }, "…"));
$("bt-visible").addEventListener("click", () => btSend({ verb: "visible", on: !(btNow && btNow.visible) }, ""));
$("bt-scan").addEventListener("click", () => { working("bt-msg", "Looking for devices…"); bridge.panelRead("bluetooth", true); });

// ---------------------------------------------------------------- data

/*
 * The entity store: its recovery key, its backups, and which projects are
 * sealed. Everything here is asked of the core (through the bridge, answered
 * later, so a backup does not freeze the page).
 */
// Asked of the core as every page asks it (kit.js): one book of what waits, 2xx the answer, given up on if none comes.
const asked = Kit.core((id, method, path, body) => !!bridge && (bridge.core(id, method, path, body), true));
function core(method, path, body) { return asked.call(method, path, body); }

let vaultNow = null;
let reviving = null; // the backup chosen to revive

const when = (iso) => {
  const d = new Date(iso);
  return isNaN(d) ? "" : Kit.stamp(d);
};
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
  const m = cfg.meaning || { on: false, url: "", model: "" };
  let st = null;
  try { st = await core("GET", "/meaning/status"); } catch { /* the core is away for a moment */ }
  const url = pel("input", { type: "text", spellcheck: "false", autocomplete: "off", placeholder: "http://host:11434", value: m.url || "" });
  const models = pel("span", { class: "what" });
  // Through Morgan (meaning.ts, `via`): its brain's model server makes them, and this machine reaches only the brain.
  const viaMorgan = m.via === "morgan";
  const listModels = async () => {
    if (viaMorgan) {
      models.replaceChildren(pel("small", {}, "Asking Morgan…"));
      const r = await ask("ollama.models", {});
      const list = r && r.ok ? (r.embedding || []).map((x) => x.name) : null;
      models.replaceChildren(...(!list ? [pel("small", { class: "err" }, (r && r.error) || "Morgan did not answer")]
        : list.length ? list.map((name) => pel("button", { class: "t-btn" + (name === m.model ? " on" : ""), onclick: () => save({ meaning: { ...(cfg.meaning || {}), model: name } }) }, name))
        : [pel("small", {}, "Morgan's model server has no embedding model")]));
      return;
    }
    const at = url.value.trim();
    if (!at) { models.replaceChildren(pel("small", {}, "Set the address first")); return; }
    models.replaceChildren(pel("small", {}, "Looking…"));
    try {
      const list = await core("GET", `/meaning/models?url=${encodeURIComponent(at)}`);
      models.replaceChildren(...(list.length ? list.map((name) => pel("button", { class: "t-btn" + (name === m.model ? " on" : ""), onclick: () => save({ meaning: { ...(cfg.meaning || {}), url: at, model: name } }) }, name))
        : [pel("small", {}, "It has no embedding model")]));
    } catch (e) { models.replaceChildren(pel("small", { class: "err" }, e.message)); }
  };
  // Morgan's model server's address copied here, for this computer to ask directly: not the same as Made by, Morgan's brain.
  const useMorgans = pel("button", { class: "t-btn", title: "Put the address Morgan's brain uses here; this computer still asks it directly", onclick: async () => {
    const r = await ask("config.get");
    if (!r || !r.ok || !(r.ollama || {}).url) { say("Morgan did not say its model server", true); return; }
    save({ meaning: { ...(cfg.meaning || {}), url: r.ollama.url, model: r.embedModel || m.model } });
  } }, "Copy Morgan's address");
  useMorgans.hidden = !morganHere;
  url.addEventListener("keydown", (e) => { if (e.key === "Enter") save({ meaning: { ...(cfg.meaning || {}), url: url.value.trim() } }); });
  const said = !st ? "" : st.error ? `Stopped: ${st.error}`
    : st.indexing ? `Indexing… ${st.items} found so far, ${st.pending} to go`
    : `${st.items} things, ${st.passages} passages${st.pending ? `, ${st.pending} waiting` : ""}${st.last ? ` · looked ${when(st.last)}` : ""}`;
  host.replaceChildren(
    pel("div", { class: "row" }, pel("span", { class: "name" }, "On"), pel("span", { class: "what" }, mgSwitch(Boolean(m.on), (on) => save({ meaning: { ...(cfg.meaning || {}), on } })))),
    ...(morganHere || viaMorgan ? [pel("div", { class: "row" }, pel("span", { class: "name" }, "Made by", pel("small", {}, viaMorgan
      ? "Morgan's brain asks its own model server: this computer reaches only the brain"
      : "This computer asks the model server itself")),
      pel("span", { class: "what" }, segOf([["morgan", "Morgan's brain"], ["server", "A model server"]], viaMorgan ? "morgan" : "server",
        (via) => save({ meaning: { ...(cfg.meaning || {}), via } }))))] : []),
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
  const m = cfg.meaning || {};
  let st = null;
  try { st = await core("GET", "/meaning/status"); } catch { /* the core is away for a moment */ }
  if (!st) { host.replaceChildren(pel("p", { class: "note" }, "The core is not answering just now.")); return; }
  const scan = m.scan || "change";
  const pick = pel("span", { class: "seg" }, ...SCAN.map(([k, label]) => pel("button", { class: k === scan ? "on" : "", onclick: () => k !== scan && save({ meaning: { ...m, scan: k } }) }, label)));
  const at = pel("input", { type: "time", value: m.at || "03:00", style: "width:auto" });
  at.addEventListener("change", () => save({ meaning: { ...m, scan: "schedule", at: at.value || "03:00" } }));
  const managed = Boolean((cfg.power || {}).managed);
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
    pel("span", { class: "what" }, mgSwitch(m.describe !== false, (on) => save({ meaning: { ...m, describe: on } }))));
  host.replaceChildren(...[
    pel("div", { class: "row" }, pel("span", { class: "name" }, "Look for new and changed files", pel("small", {}, hint)), pel("span", { class: "what" }, pick)),
    morganHere ? describeRow : null,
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
  bridge.demo((text) => {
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
        bridge.demoMode(verb);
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
  drawExport();
  const v = vaultNow;
  if (!v) return;
  drawMeaning();
  $("data-where").className = "note";
  $("data-where").textContent = "People, events, notes, tasks and projects, kept encrypted in ~/.local/share/talaris.";
  bridge.demo((text) => { if (JSON.parse(text || "{}").on) $("data-where").textContent = "The demo's people, events, notes, tasks and projects, made up, in ~/.local/share/talaris-demo."; });
  $("data-locked").hidden = !v.locked;
  $("data-open").hidden = !!v.locked;
  if (v.locked) { $("data-locked-why").textContent = v.locked; return; }

  // The recovery key: shown until it is said to be kept, then never again.
  if (v.pending) {
    $("recovery").replaceChildren(
      el("p", { class: "note" }, "Write this down or put it in your password manager. It is the only way to open a backup, or this store if the keyring loses its key. It is shown until you say it is kept, and never again."),
      el("div", { class: "recovery-key" }, v.pending),
      el("div", { class: "data-buttons" },
        el("button", { class: "t-btn", onclick: () => { bridge.copyText(v.pending); say("Copied"); } }, "Copy"),
        el("button", { class: "t-btn", onclick: () => core("POST", "/vault/recovery-kept").then(() => { say("Kept"); loadData(); }, (e) => say(e.message, true)) }, "I have kept it")));
  } else {
    $("recovery").replaceChildren(el("div", { class: "row" },
      el("span", { class: "name" }, "Kept", el("small", {}, "Shown once; Talaris does not have it")),
      el("span", { class: "what" }, el("button", { class: "t-btn", onclick: replaceRecovery }, "Replace…"))));
  }

  const b = v.backups;
  const d = (cfg && cfg.data) || {};
  $("backup-folder").textContent = d.backupFolder || "~/.local/share/talaris/backups";
  seg("backup-schedule", [["off", "Never"], ["daily", "Daily"], ["weekly", "Weekly"]], d.schedule || "off", (schedule) => save({ data: { schedule } }));
  slider("backup-keep", d.keep || 7, (n) => `${n}`, (keep) => save({ data: { keep } }));
  const last = b.last;
  $("backup-last").textContent = b.error ? `Failed: ${b.error}`
    : last ? `${when(last.at)} · ${last.objects} things · ${size(last.bytes)} · format check ${last.check}` : "None yet";
  $("backup-last").className = b.error || (last && last.check === "failed") ? "err" : "";
  drawRevive();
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

// ---------------------------------------------------------------- the desktop display (deskclock.py)

/** Settings, Desktop display: its picture, the clock's face and color, and what shows with it. */
let displayStamp = Date.now();
function drawDisplay() {
  const d = cfg.display || {};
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
  const accent = (cfg.theme || {}).accent || "";
  const which = !d.color ? "white" : d.color === accent ? "accent" : "own";
  seg("dp-color", [["white", "White"], ["accent", "Accent"], ["own", "Own"]], which, (v) => put({ color: v === "white" ? "" : v === "accent" ? accent : (d.color || accent) }));
  $("dp-hex").style.display = which === "own" ? "" : "none";
  if (document.activeElement !== $("dp-hex")) $("dp-hex").value = d.color || "";
  seg("dp-weather", [["off", "Off"], ["today", "Today"], ["days", "Five days"]], d.weather || "today", (weather) => put({ weather }));
  slider("dp-events", d.events ?? 3, (v) => (Number(v) ? `${v}` : "None"), (events) => put({ events }));
}
for (const [id, key] of [["dp-seconds", "seconds"], ["dp-blink", "blink"], ["dp-date", "date"]]) {
  $(id).addEventListener("click", () => { const d = cfg.display || {}; save({ display: { ...d, [key]: key === "date" ? d.date === false : !d[key] } }); });
}
$("dp-hex").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  const v = $("dp-hex").value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(v)) save({ display: { ...(cfg.display || {}), color: v } });
  else say("A color is like #ffffff", true); // look: an example, in words
});
$("dp-choose").addEventListener("click", () => bridge && bridge.chooseDisplayPicture());
$("dp-default").addEventListener("click", () => save({ display: { ...(cfg.display || {}), picture: "" } }));
$("dp-show").addEventListener("click", () => bridge && bridge.showDisplay());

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
      setTimeout(loadData, 2500);
    } catch (e) { out.textContent = e.message; out.className = "preview note err"; go.disabled = false; }
  });
  $("revive").replaceChildren(el("div", { class: "row" },
    el("span", { class: "name" }, reviving.split("/").pop()),
    el("span", { class: "what" }, key, look, go)), out);
}

// ---------------------------------------------------------------- settings, exported and imported (settings_io.py)

let exportHypr = true;
try { exportHypr = localStorage.getItem("talaris.settings.exportHypr") !== "0"; } catch { /* fine */ }
function drawExport() {
  $("export-hypr").classList.toggle("on", exportHypr);
  bridge.settingsFiles(exportHypr, (text) => {
    const f = JSON.parse(text);
    $("export-what").textContent = `${f.talaris.length} of Talaris's files` + (exportHypr ? `, and ${f.hypr.length} Hyprland files (${f.hypr.join(", ")})` : "");
  });
}
$("export-hypr").addEventListener("click", () => {
  exportHypr = !exportHypr;
  try { localStorage.setItem("talaris.settings.exportHypr", exportHypr ? "1" : "0"); } catch { /* fine */ }
  drawExport();
});
$("export-go").addEventListener("click", () => bridge.choose("export"));
$("import-choose").addEventListener("click", () => bridge.choose("import"));

function exported(path) {
  bridge.exportSettings(path, exportHypr, (text) => {
    const r = JSON.parse(text);
    if (r.error) { say(r.error, true); return; }
    say(`Exported to ${r.path.split("/").pop()}`);
  });
}
function importing(path) {
  bridge.importLook(path, (text) => {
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
      bridge.importSettings(path, withHypr, (t) => {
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
  if (p.kind === "plugin") { installPlugin(p.path); return; }
  if (p.kind === "export") { exported(p.path); return; }
  if (p.kind === "import") { importing(p.path); return; }
  if (p.kind === "folder") save({ data: { backupFolder: p.path } });
  else { reviving = p.path; drawRevive(); }
}

$("backup-choose").addEventListener("click", () => bridge.choose("folder"));
$("revive-choose").addEventListener("click", () => bridge.choose("backup"));
$("backup-now").addEventListener("click", async () => {
  $("backup-now").disabled = true;
  say("Backing up…");
  try {
    const r = await core("POST", "/backups/now");
    say(`Backed up · format check ${r.check}`);
  } catch (e) { say(e.message, true); }
  $("backup-now").disabled = false;
  loadData();
});
$("unlock-go").addEventListener("click", async () => {
  try {
    await core("POST", "/vault/unlock", { recoveryKey: $("unlock-key").value });
    $("unlock-key").value = "";
    say("Opened");
    loadData();
  } catch (e) { say(e.message, true); }
});

// What the bar shows, item by item. Settings is not among them: it is the way back.
// What a bar item opens, and so whose coming and going sits beside its switch. The clock opens the calendar
// from either half: its motion is on Time's row, and greyed only when neither half is shown.
const BAR_OPENS = { where: ["jump", "The projects"], ask: ["launcher"], morgan: ["morgan"], new: ["new"], tasks: ["tasks"], people: ["people"],
  files: ["files"], canvas: ["canvas"], writing: ["writing"], review: ["review"], time: ["calendar", "Opens the calendar"],
  shot: ["shot", "Print Screen too"], settings: ["settings"] };
/** What each of the bar's items is called here, and what shows or hides it (its switches): an item may have two, or none. */
const BAR_UNITS = {
  where: ["Project", [["where", ""]]], ask: ["Launcher", [["ask", ""]]], morgan: ["Morgan", [["morgan", ""]]], new: ["New", [["new", ""]]],
  tasks: ["Tasks", [["tasks", ""]]], people: ["People", [["people", ""]]], files: ["Library", [["files", ""]]],
  canvas: ["Canvas", [["canvas", ""]]], writing: ["Notes", [["writing", ""]]], review: ["Weekly review", [["review", ""]]],
  clock: ["Date and time", [["day", "Date"], ["time", "Time"]]], weather: ["Weather", [["weather", ""]]],
  loc: ["Location in use", [["loc", ""]]], tray: ["Tray", []], shot: ["Screenshot", [["shot", ""]]], clipboard: ["Clipboard", [["clipboard", ""]]],
  theme: ["Light/dark", [["theme", ""]]], net: ["Wi-Fi", [["net", ""], ["net-n", "Percent"]]], bt: ["Bluetooth", [["bt", ""]]],
  vol: ["Volume", [["vol", ""], ["vol-n", "Percent"]]], bright: ["Brightness", [["bright", ""], ["bright-n", "Percent"]]],
  rotate: ["Turn the screen", [["rotate", ""]]],
  bat: ["Battery", [["bat", ""], ["bat-n", "Percent"]]], settings: ["Settings", []], bell: ["Notifications", [["bell", ""]]], power: ["Power", [["power", ""]]],
};
const REGION_NAMES = { start: "Left", middle: "Middle", end: "Right" };
/**
 * Settings, Bar, Shown: the bar's items by region, in the order they stand,
 * each shown or not — and dragged by its grip to another place in its region
 * (barlayout.js), as they are along the bar itself.
 */
function drawBarShown() {
  // Shown or not as the bar has it (barlayout.js): what is off until asked for, by `shown`; the rest by `hidden`.
  const hidden = new Set(Object.keys(BAR_UNITS).flatMap((u) => BAR_UNITS[u][1].map(([id]) => id)).filter((id) => !BarLayout.isShown(id, cfg.bar, canRotate)));
  const ov = cfg.overlays || {};
  const order = cfg.bar.order || {};
  const switchFor = (id, label) => {
    const sw = el("button", { class: "switch" + (hidden.has(id) ? "" : " on"), title: label || "Shown" });
    sw.addEventListener("click", () => save({ bar: BarLayout.showing(id, hidden.has(id), cfg.bar, canRotate) }));
    return label ? [el("small", { class: "note", style: "margin:0" }, label), sw] : [sw];
  };
  const row = (region, unit) => {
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
    if (unit === "where") parts.unshift(segOf([["name", "Name"], ["code", "Code"], ["both", "Both"]], cfg.bar.project || "both", (project) => save({ bar: { project } })));
    // The tray: on or off, and folded into one icon (a press shows the rest under it); each icon's own switch under the row.
    if (unit === "tray") {
      const on = cfg.bar.tray !== false;
      const trayOn = el("button", { class: "switch" + (on ? " on" : ""), title: "Running applications' icons" });
      trayOn.addEventListener("click", () => save({ bar: { tray: !on } }));
      const fold = el("button", { class: "switch" + (cfg.bar.trayFold ? " on" : "") + (on ? "" : " off"), title: "One icon on the bar; a press shows the rest under it" });
      if (on) fold.addEventListener("click", () => save({ bar: { trayFold: !cfg.bar.trayFold } })); else fold.disabled = true;
      parts.push(trayOn, el("small", { class: "note" + (on ? "" : " off"), style: "margin:0" }, "Folded"), fold);
    }
    // The bell's badge while anything is unread: a dot, the dot with how many, or none.
    // The weekly review's button: always, or only while a review is open and not done (bar.js).
    if (unit === "review") parts.unshift(segOf([["always", "Always"], ["open", "While one is open"]], cfg.bar.reviewShows || "always", (reviewShows) => save({ bar: { reviewShows } })));
    if (unit === "weather") parts.unshift(segOf([["sky", "Conditions"], ["temp", "Temperature"], ["both", "Both"]], cfg.bar.weatherShows || "both", (weatherShows) => save({ bar: { weatherShows } })));
    if (unit === "bell") parts.unshift(segOf([["dot", "Dot"], ["count", "Dot and number"], ["none", "No badge"]], cfg.bar.badge || "dot", (badge) => save({ bar: { badge } })));
    if (opens) {
      // How it comes and goes — greyed, and not to be changed, while it is off the bar.
      const who = opens[0];
      parts.push(el("span", { class: "seg" + (gone ? " off" : ""), title: gone ? "Not on the bar" : "How it comes and goes" },
        ...[["windows", "Like windows"], ["drawers", "Like panels"]].map(([value, text]) =>
          el("button", { class: value === (ov[who] || "windows") ? "on" : "", ...(gone ? { disabled: "" } : {}),
            onclick: () => !gone && value !== (ov[who] || "windows") && save({ overlays: { ...(cfg.overlays || {}), [who]: value } }) }, text))));
    }
    const note = unit === "where" ? "The project's name, its code, or both" : !switches.length ? (unit === "settings" ? "Always on the bar: the way back here" : "Running applications' icons, each below") : opens && opens[1] ? opens[1] : "";
    const r = el("div", { class: "row bar-unit", title: "Drag to move it along its part of the bar" },
      el("span", { class: "name" }, el("span", { class: "grip" }, "⠿"), label, note ? el("small", {}, note) : ""),
      el("span", { class: "what" }, ...parts));
    Kit.draggable(r, { region, unit }, { ignore: "button, input, .seg" });
    Kit.dropZone(r, {
      accepts: (p) => p && p.region === region && p.unit !== unit,
      drop: (p, where) => {
        const ids = BarLayout.ordered(region, order).filter((id) => id !== p.unit);
        const at = ids.indexOf(unit) + (where === "below" ? 1 : 0);
        ids.splice(at, 0, p.unit);
        save({ bar: { order: { ...(cfg.bar.order || {}), [region]: ids } } });
      },
    });
    return r;
  };
  // The tray's icons, each with its switch, kept under the tray's row (trayRows fills it).
  const trayItems = $("tray-items");
  trayItems.classList.add("tray-items");
  $("bar-shown").replaceChildren(...Object.keys(BarLayout.REGIONS).flatMap((region) => [
    el("h3", { class: "bar-region" }, REGION_NAMES[region]),
    ...BarLayout.ordered(region, order).filter((u) => (u !== "morgan" || morganHere) && (u !== "rotate" || canTurn)).flatMap((u) => (u === "tray" ? [row(region, u), trayItems] : [row(region, u)])),
  ]));
}

// ------------------------------------------------------------ Sync (sync-folder.ts, docs/SYNC.md)

const ago = (iso) => {
  if (!iso) return "never";
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  return s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`;
};
async function loadSync() {
  let st;
  try { st = await core("GET", "/sync"); } catch (e) { $("sy-state").textContent = "The core is away"; return; }
  $("sy-me").textContent = `${st.machine.name}${st.first ? " — the first machine; the others joined it" : ""}`;
  $("sy-state").textContent = st.on ? "Syncing" : "Not syncing";
  $("sy-folder").textContent = st.folder || "None set";
  $("sy-round").textContent = st.on ? `Checked ${ago(st.last)}${st.came ? ` · last change in ${ago(st.came)}` : ""}` : "";
  // One list of everything in the sync: Talaris's machines, and what carries the folder between them (syncthing.py) —
  // matched by name, as each machine's Syncthing device is named for it. A device that is no Talaris machine (home-server)
  // only holds the folder and passes it on; a machine with no device here syncs some other way.
  const drawMachines = (sh) => {
    const devices = (sh && sh.devices) || [];
    const byName = new Map(devices.map((d) => [d.name.toLowerCase(), d]));
    const link = (d) => !d ? "" : d.me ? "" : d.connected ? `Connected${d.address ? ` · ${d.address.replace(/:\d+$/, "")}` : ""}`
      : `Away · seen ${ago(d.seen && !d.seen.startsWith("1969") ? d.seen : "")}`;
    const have = (d) => !d || d.me || d.have == null ? "" : d.have >= 100 ? "Up to date" : `Has ${d.have}%`;
    const rows = [];
    for (const o of st.others || []) {
      const d = byName.get((o.name || "").toLowerCase());
      if (d) byName.delete(d.name.toLowerCase());
      rows.push(el("div", { class: "row" },
        el("span", { class: "name" }, o.name, el("small", {}, [`Last wrote ${ago(o.wrote)} · ${o.records} change${o.records === 1 ? "" : "s"} taken`, link(d)].filter(Boolean).join(" · "))),
        el("span", { class: "what" }, have(d))));
    }
    for (const d of byName.values()) {
      if (d.me) continue;
      rows.push(el("div", { class: "row" },
        el("span", { class: "name" }, d.name, el("small", {}, ["Holds the folder for the others, unable to read it", link(d)].join(" · "))),
        el("span", { class: "what" }, have(d))));
    }
    $("sy-others").replaceChildren(...(rows.length ? rows : st.on ? [el("p", { class: "note" }, "No other machine has joined yet.")] : []));
    if (sh && sh.error) $("sy-others").append(el("p", { class: "note" }, sh.error));
  };
  drawMachines(null);
  bridge.syncCarriers(st.folder || "", (text) => drawMachines(JSON.parse(text || "{}")));
  $("sy-error").hidden = !st.error;
  $("sy-error").textContent = st.error ? `The last round failed: ${st.error}` : "";
  $("sy-waiting").hidden = !st.waiting;
  $("sy-waiting").textContent = st.waiting ? `${st.waiting} change${st.waiting === 1 ? "" : "s"} waiting: from a newer Talaris, or a plugin not installed here. They are taken once this machine can.` : "";
  let gone = [];
  try { gone = await core("GET", "/sync/replaced?limit=200"); } catch { /* none */ }
  drawReplaced(gone);
}

// What another machine's later change replaced, readable: one row a thing and moment (an event's start and end together),
// its fields in words and its old values as they would be shown, opened to see them.
const REPL_FIELDS = { start: "start", end: "end", title: "title", name: "name", status: "status", due: "due date", notes: "notes", body: "text", "*": "the whole of it" };
const ITEM_KINDS = { ink: "A drawing", note: "A note", text: "Some text", shape: "A shape", card: "A card", link: "A connection", region: "A region", image: "A picture", file: "A file" };
function replacedField(f) {
  const k = String(f || "").replace(/^[a-z]\./, "");
  return REPL_FIELDS[k] || k.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
}
function replacedValue(v) {
  if (v == null || v === "") return "(empty)";
  const s = String(v);
  if (/^\d{4}-\d\d-\d\d(T\d\d:\d\d)?/.test(s)) {
    const d = new Date(s.length === 10 ? `${s}T00:00` : s);
    if (!isNaN(d)) return s.length === 10 ? Kit.day(d, { year: true }) : Kit.stamp(d);
  }
  if (s.startsWith("{") || s.startsWith("[")) return "";
  return s.length > 160 ? `${s.slice(0, 160)}…` : s;
}
// A canvas's item, by the kind its id starts with (ink-…, note-…) or says in what was kept.
function itemKind(r) {
  const id = String(r.of || "").split("/").pop() || "";
  const m = id.match(/^([a-z]+)-/) || String(r.value || "").match(/"kind":"([a-z]+)"/);
  return m ? m[1] : "";
}
const ITEM_PLURALS = { ink: "drawings", note: "notes", text: "pieces of text", shape: "shapes", card: "cards", link: "connections", region: "regions", image: "pictures", file: "files" };
function drawReplaced(gone) {
  // Together: one thing's fields changed in the same minute (an event's start and end), and a canvas's items of one
  // kind replaced in the same minute (a drawing's strokes).
  const keyOf = (r) => String(r.of || "").startsWith("item:") ? `${String(r.of).split("/")[0]}|${itemKind(r)}` : r.of;
  const groups = [];
  for (const r of gone) {
    const last = groups[groups.length - 1];
    if (last && last.key === keyOf(r) && Math.abs(Date.parse(last.when) - Date.parse(r.when)) < 60000) last.rows.push(r);
    else groups.push({ key: keyOf(r), when: r.when, rows: [r] });
  }
  $("sy-replaced-n").textContent = gone.length ? `· ${groups.length}` : "";
  $("sy-replaced").replaceChildren(...(groups.length ? groups.slice(0, 60).map((g) => {
    const first = g.rows[0];
    if (String(first.of || "").startsWith("item:")) {
      // A canvas's items: what they were is drawing, not words — said, and kept, not shown.
      const things = new Set(g.rows.map((r) => r.of)).size;
      const kind = itemKind(first);
      return el("div", { class: "row" },
        el("span", { class: "name" }, things === 1 ? ITEM_KINDS[kind] || "Something" : `${things} ${ITEM_PLURALS[kind] || "things"}`,
          el("small", {}, "On a canvas, replaced by a later change")),
        el("span", { class: "what" }, ago(g.when)));
    }
    const order = (f) => ["title", "name", "start", "end"].indexOf(f) + 1 || 9;
    const fields = [...new Set(g.rows.map((r) => replacedField(r.field)))].sort((x, y) => order(x) - order(y));
    const said = fields.length > 1 ? `${fields.slice(0, -1).join(", ")} and ${fields[fields.length - 1]}` : fields[0];
    const shown = g.rows.map((r) => [replacedField(r.field), replacedValue(r.value)]).filter(([, v]) => v).sort(([x], [y]) => order(x) - order(y));
    return el("details", { class: "repl" },
      el("summary", {},
        el("span", { class: "nm" }, first.what || first.of, el("small", {}, fields.includes("the whole of it") ? "Replaced whole" : `Its ${said}`)),
        el("span", { class: "when" }, ago(g.when))),
      el("div", { class: "was" }, ...(shown.length ? shown.flatMap(([f, v]) => [el("span", {}, `${f[0].toUpperCase()}${f.slice(1)} was`), el("b", {}, v)])
        : [el("span", {}, "What it was"), el("b", {}, "kept, but not something to show as words")])));
  }) : [el("p", { class: "note" }, "Nothing has been replaced.")]));
}

function show(page) {
  for (const b of document.querySelectorAll("nav button")) b.classList.toggle("on", b.dataset.page === page);
  for (const s of document.querySelectorAll("section")) s.classList.toggle("on", s.id === page);
  say("");
  if (page === "morgan") loadMorgan();
  if (page === "accounts") { drawAccounts(); drawCalendars(); }
  if (page === "wifi") { working("wifi-msg", "Reading…"); bridge.panelRead("network", false); }
  if (page === "bluetooth") { working("bt-msg", "Reading…"); bridge.panelRead("bluetooth", false); }
  if (page === "power") {
    bridge.power((text) => { powerProfile = JSON.parse(text).plugged ? "ac" : "battery"; draw(); });
    powerNote();
  }
  if (page === "data") loadData();
  if (page === "sync-page") loadSync();
  if (page === "plugins") loadPlugins();
  if (page === "types") loadTypes();
  if (page === "look") bridge.wallpaper(wallScope || "", (text) => drawWallpaper(JSON.parse(text)));
  if (page === "updates-page") loadUpdates();
  if (page === "apps-page") loadSoftware();
  if (page === "keys") bridge.keys((text) => $("keylist").replaceChildren(...JSON.parse(text).map((k) => el("tr", {}, el("td", {}, k.keys), el("td", {}, k.does)))));
}

// ---- Applications (software.py): what is installed, from where, and Remove — asked of the process, which checks first.
const SW_KIND = { deb: "Package", snap: "Snap", flatpak: "Flatpak", appimage: "AppImage", own: "Your launcher entry", other: "Installed by hand" };
let swList = null, swAsk = null; // the list; the one being asked about: {id, plan, busy}
const swSize = (b) => !b ? "" : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${Math.round(b / 1e6)} MB` : `${Math.max(1, Math.round(b / 1e3))} kB`;
function loadSoftware() {
  swList = null; swAsk = null;
  $("sw-count").textContent = "Reading…";
  drawSoftware();
  bridge.softwareList();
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
          swAsk = { id: x.id, plan: null, busy: false }; drawSoftware(); bridge.softwarePlan(x.id); } }, "Remove")])));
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
      swAsk.busy = true; drawSoftware(); bridge.softwareRemove(x.id, purge.classList.contains("on")); } }, `Remove ${x.title}`), cancel));
}
$("sw-find").addEventListener("input", drawSoftware);

// ---- Updates (updates.py, bin/talaris-update): this machine and the others named, read while the page is open.
const UP_NAMES = { talaris: "Talaris", heymorgan: "Morgan" };
let upTimer = 0;
function loadUpdates() {
  clearTimeout(upTimer);
  if (!$("updates-page").classList.contains("on")) return;
  bridge.updatesState((text) => drawUpdates(JSON.parse(text)));
  upTimer = setTimeout(loadUpdates, 1500);
}
function drawUpdates(st) {
  const busy = st.checking || st.updating;
  $("up-auto").classList.toggle("on", st.settings.auto !== false);
  if (document.activeElement !== $("up-machines")) $("up-machines").value = (st.settings.machines || []).join(", ");
  $("up-when").textContent = st.checking ? "Checking…" : st.updating ? `Updating ${st.updating}…` : st.at ? ago(new Date(st.at).toISOString()) : "Not yet";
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
        el("button", { class: "t-btn primary", ...(busy ? { disabled: "" } : {}), onclick: () => { bridge.updatesApply(m.host); setTimeout(loadUpdates, 300); } }, "Update")))] : [])];
  }));
}
$("up-auto").addEventListener("click", () => save({ updates: { auto: !$("up-auto").classList.contains("on") } }));
$("up-machines").addEventListener("change", () => save({ updates: { machines: $("up-machines").value.split(/[\s,]+/).filter(Boolean) } }));
$("up-check").addEventListener("click", () => { bridge.updatesCheck(); setTimeout(loadUpdates, 300); });
$("up-all").addEventListener("click", () => { bridge.updatesApply("*"); setTimeout(loadUpdates, 300); });
$("up-restart").addEventListener("click", () => bridge.updatesRestart());

for (const b of document.querySelectorAll("nav button")) b.addEventListener("click", () => show(b.dataset.page));
$("done").addEventListener("click", () => bridge && bridge.file());
addEventListener("keydown", (e) => {
  if (e.key === "Escape" && bridge && !(e.target.closest && e.target.closest("select"))) bridge.file();
});
// A press beside the panel, in the room left for its shadow, is a press off it: put away, as a press on the dim is.
addEventListener("pointerdown", (e) => {
  if (bridge && !e.target.closest("#win, .kit-pop, .kit-scrim")) bridge.file();
});
for (const type of ["pointerdown", "keydown", "wheel"]) addEventListener(type, () => bridge && bridge.activity(), { capture: true, passive: true });

function reload(page) {
  accentFor = "";
  bridge.config((text) => { const c = JSON.parse(text); cfg = c.config; fonts = c.fonts; draw(); show(page); });
}

// Opening, or a page asked for, starts fresh; any other state — the theme
// just changed, say — leaves the page as it is.
let wasUp = false;
let pageAskedSeen;
const currentPage = () => (document.querySelector("nav button.on") || {}).dataset?.page || "look";
// How it comes and goes (motion.js): as windows do, from the top, the line
// beside the sections drawn too.
let motionNow = {};
function how() {
  return {
    kind: motionNow.motion, speed: motionNow.speed, edge: "top", flush: false, viewport: motionNow.viewport,
    // Drawn and arriving: the screen behind is dimmed with it (settings.py, pointer_back).
    shown: () => bridge && bridge.drawn(),
    rules: (rule, rel, P) => { const n = document.querySelector("nav").getBoundingClientRect(); rule(rel(n.right, P.top), rel(n.right, P.bottom)); },
  };
}
// Morgan installed on this machine (morgan.py, installed): every choice that is Morgan's shown only then. Its page
// is always there — without Morgan, to say where Morgan comes from.
let morganHere = true;
function showMorgan() {
  const size = $("text-morgan");
  if (size) size.closest(".row").hidden = !morganHere;
}
Surface.connect({
  onState: (s) => {
    const had = morganHere;
    morganHere = s.morganHere !== false;
    showMorgan();
    if (had !== morganHere && $("morgan").classList.contains("on")) loadMorgan();
    if (canRotate !== !!s.canRotate) { canRotate = !!s.canRotate; if (cfg) draw(); }
    if (canTurn !== !!s.canTurn) { canTurn = !!s.canTurn; if (cfg) draw(); }
    if (canCarousel !== !!s.canCarousel) { canCarousel = !!s.canCarousel; if (cfg) draw(); }
    if (s.project && s.project.id !== projectNow.id) { projectNow = s.project; if (cfg) draw(); }
    if (blueBubbles !== !!s.blueBubbles) { blueBubbles = !!s.blueBubbles; if (cfg) drawClipboard(); }
    if (s.location && JSON.stringify(s.location) !== JSON.stringify(whereNow)) { whereNow = s.location; if (cfg) drawLocation(); }
    if (s.motion) motionNow = { ...s.motion, viewport: s.viewport };
    if (s.up && !wasUp) Motion.arrive($("win"), how());
    // A page asked for (Settings, Bar from the bar's menu): gone to once for each asking, however often the state is said.
    const asked = s.pageAsked !== undefined && s.pageAsked !== pageAskedSeen;
    if (bridge && s.up && (!wasUp || asked)) reload(asked && s.page ? s.page : wasUp ? currentPage() : "look");
    if (asked) pageAskedSeen = s.pageAsked;
    wasUp = !!s.up;
  },
}).then((b) => {
  bridge = b;
  // Going: played, then the process is told, and takes the surface away.
  b.leave.connect(() => {
    wasUp = false;
    const going = Motion.leave($("win"), how());
    if (going) going.onfinish = () => bridge.left(); else bridge.left();
  });
  // Only the wallpaper on show is redrawn by a change to it; another scope's answer is for its own showing.
  b.displayPicked.connect((text) => {
    const r = JSON.parse(text);
    if (r.error) { say(r.error, true); return; }
    if (!r.changed) return;
    displayStamp = Date.now();
    bridge.config((t) => { cfg = JSON.parse(t).config; draw(); });
    say("Saved");
  });
  b.wallpaperChanged.connect((text) => { const w = JSON.parse(text); if ((w.scope || "") === (wallScope || "")) drawWallpaper({ ...w, changed: !w.error }); });
  b.panel.connect((text) => onRadio(JSON.parse(text)));
  b.accountsChanged.connect(() => { if ($("accounts").classList.contains("on")) drawAccounts(); });
  b.morganReply.connect(onMorganReply);
  b.coreReply.connect((text) => asked.reply(JSON.parse(text)));
  if (b.activityState) b.activityState.connect(showActivity);
  if (b.locationFound) b.locationFound.connect(showFound);
  if (b.softwareListed) b.softwareListed.connect((text) => { swList = JSON.parse(text); drawSoftware(); });
  if (b.softwarePlanned) b.softwarePlanned.connect((text) => { const p = JSON.parse(text); if (swAsk && swAsk.id === p.id) { swAsk.plan = p; drawSoftware(); } });
  if (b.softwareRemoved) b.softwareRemoved.connect((text) => {
    const r = JSON.parse(text);
    say(r.ok ? `${r.title} removed` : `${r.title} not removed: ${r.error}`, !r.ok);
    if (r.ok) loadSoftware(); else { swAsk = null; drawSoftware(); }
  });
  b.picked.connect((text) => onPicked(JSON.parse(text)));
  reload("look");
});

// ---------------------------------------------------------------- plugins
//
// Each installed plugin (core, plugins.ts): whether it runs, and opened, what
// it adds (its tools), what it may ask of Talaris — said before enabling, and
// asked again when it is — its settings (a secret only as set or not), the
// line it keeps about itself, and its log.

/** As `el`, leaving out what is absent: a null attribute is no attribute, a null child no child. */
function pel(tag, attrs = {}, ...kids) {
  return el(tag, Object.fromEntries(Object.entries(attrs).filter(([, v]) => v !== null && v !== undefined && v !== false)),
    ...kids.flat().filter((k) => k !== null && k !== undefined && k !== false && k !== ""));
}
const plOpen = new Set();
const plLogShown = new Set();
const KIND_WORD = { task: "tasks", project: "projects", event: "events", contact: "people", note: "notes" };
const kindsSaid = (ks) => ks.map((k) => KIND_WORD[k] || k).join(", ");

function plAsks(m) {
  const p = m.permissions;
  const items = [];
  if (p.read.length) items.push(`Read your ${kindsSaid(p.read)}`);
  if (p.write.length) items.push(`Make and change ${kindsSaid(p.write)}`);
  if (p.notify) items.push("Show notifications");
  if (!items.length) items.push("Nothing of Talaris");
  const said = [...(p.network.length ? [`Reaches ${p.network.join(", ")}`] : []), ...(p.files.length ? [`Uses ${p.files.join(", ")}`] : [])];
  return pel("div", {}, pel("ul", {}, ...items.map((x) => pel("li", {}, x))),
    said.length ? pel("p", { class: "note", style: "margin:0 0 6px" }, `It says it ${said.join("; ").replace(/^R/, "r").replace(/^U/, "u")} — said, not something Talaris can hold it to.`) : null);
}

// Settings → Types: each type's fields and profiles, and a task's statuses with what each means.
const tyOpen = new Set(["task"]);
const FIELD_KIND = { text: "text", richtext: "text, formatted", enum: "one of a list", date: "date", datetime: "date and time", datespan: "dates, from–to",
  boolean: "yes / no", number: "number", reference: "link", attachment: "files", url: "address" };
const MEANS = { "not-started": "not started", "in-progress": "in progress", waiting: "waiting", done: "done", cancelled: "cancelled" };
async function loadTypes() {
  let types;
  try { types = await core("GET", "/entity-types"); } catch (e) { $("type-list").replaceChildren(pel("p", { class: "note err" }, e.message)); return; }
  types = (Array.isArray(types) ? types : types.types || []).filter((t) => !t.archived);
  const byId = Object.fromEntries(types.map((t) => [t.id, t]));
  const label = (f) => f["talaris:label"] || f.key.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
  $("type-list").replaceChildren(...types.map((t) => {
    const role = t["talaris:role"] || t.id;
    const open = tyOpen.has(role);
    const profiles = Object.keys(t.profiles || {});
    const head = pel("div", { class: "row net" },
      pel("span", { class: "name" }, `${t.name} `, pel("small", {}, [`${t.fields.length} fields`, profiles.length ? `read as ${kindsSaid(profiles)}` : ""].filter(Boolean).join(" · "))),
      pel("span", { class: "what" }, pel("button", { class: "t-btn", onclick: () => { if (open) tyOpen.delete(role); else tyOpen.add(role); loadTypes(); } }, open ? "Less" : "More")));
    const block = pel("div", { class: "mg-server" }, head);
    if (!open) return block;
    const body = pel("div", { class: "pl-body" });
    const task = (t.profiles || {}).task;
    if (task && task.status) {
      const field = t.fields.find((f) => f.key === task.status) || {};
      const labels = field["talaris:labels"] || {}, colors = field["talaris:colors"] || {};
      const done = new Set(task.completeValues || []), states = task.states || {};
      const unset = (field.options || []).filter((v) => !states[v]);
      body.append(pel("h3", {}, "Statuses"),
        ...(field.options || []).map((v) => pel("div", { class: "ty-st" },
          pel("span", { class: "dot", style: `background:${colors[v] || "var(--muted)"}` }), labels[v] || v,
          done.has(v) ? pel("span", { class: "fin" }, "finished") : null,
          pel("span", { class: "means" + (states[v] ? "" : " unset") }, states[v] ? `means ${MEANS[states[v]] || states[v]}` : "no meaning yet"),
          v === t["talaris:defaultStatus"] ? pel("span", { class: "fin" }, "new tasks start here") : null)),
        unset.length ? pel("p", { class: "note", style: "margin:4px 0" }, `A sync carries statuses once each has a meaning — ${unset.length === 1 ? "one still needs" : `${unset.length} still need`} one.`) : null,
        pel("div", { style: "margin:6px 0 10px" }, pel("button", { class: "t-btn", onclick: async () => {
          if (await StatusEditor.open({ taskType: t, api: core })) { say("Statuses saved"); loadTypes(); }
        } }, "Edit statuses")));
    }
    body.append(pel("h3", {}, "Fields"), pel("table", { class: "ty-fields" }, ...t.fields.map((f) =>
      pel("tr", {}, pel("td", {}, label(f)),
        pel("td", { class: "ty-kind" }, [FIELD_KIND[f.kind] || f.kind, f.kind === "reference" && byId[f.targetType] ? `to ${byId[f.targetType].name.toLowerCase()}` : "",
          f.many ? "several" : "", f.required ? "required" : "", f["talaris:auto"] ? "kept by Talaris" : ""].filter(Boolean).join(", "))))));
    for (const [kind, p] of Object.entries(t.profiles || {})) {
      // A slot is a field, or half of one (a span's start or end).
      const where = (v) => {
        const f = t.fields.find((x) => x.key === (typeof v === "string" ? v : v && v.field));
        return f ? (typeof v === "string" ? label(f) : `${label(f)}, ${f[`${v.part}Label`] ? f[`${v.part}Label`].toLowerCase() : v.part}`) : null;
      };
      const slots = Object.entries(p).map(([slot, v]) => [slot, where(v)]).filter(([, w]) => w);
      body.append(pel("h3", {}, `Read as ${KIND_WORD[kind] ? KIND_WORD[kind].replace(/s$/, "").replace(/^people$/, "person") : kind}`),
        pel("table", { class: "ty-fields" }, ...slots.map(([slot, w]) => pel("tr", {}, pel("td", {}, slot), pel("td", { class: "ty-kind" }, w)))));
    }
    block.append(body);
    return block;
  }));
}

// Windows → Always solid: apps whose windows are never see-through, by window class.
function drawSolid() {
  bridge.openWindows((text) => {
    const open = JSON.parse(text);
    const solid = (cfg.windows.solid || []);
    const nameOf = (cls) => (open.find((o) => o.class === cls) || {}).name || cls;
    const put = (next) => save({ windows: { ...cfg.windows, solid: next } });
    const rows = solid.map((cls) => pel("div", { class: "row" }, pel("span", { class: "name" }, nameOf(cls), nameOf(cls) !== cls ? pel("small", {}, cls) : null),
      pel("span", { class: "what" }, pel("button", { class: "t-btn", onclick: () => put(solid.filter((c) => c !== cls)) }, "Remove"))));
    const addable = open.filter((o) => !solid.includes(o.class));
    $("solid").replaceChildren(...rows,
      pel("div", { class: "row" }, pel("span", { class: "name" }, "Add", pel("small", {}, "From the apps with a window open now")),
        pel("span", { class: "what solid-add" }, ...(addable.length ? addable.map((o) => pel("button", { class: "t-btn", title: o.class, onclick: () => put([...solid, o.class]) }, o.name))
          : [pel("small", {}, "Every open app is already here")]))));
  });
}

// Dock → Your choices: what each app's dock menu was told — what a click does when it is open in
// another project, and the project it is kept in — each put back to the default from here.
let stayApps = null, stayProjects = null;
const CHOICE = { new: "Opens a new window here", bring: "Sends it to where you are", go: "Goes to it" };
async function drawStays() {
  if (!stayApps) stayApps = await new Promise((ok) => bridge.applications((t) => ok(JSON.parse(t))));
  if (!stayProjects) { try { stayProjects = (await core("GET", "/projects")).filter((p) => !p.archived); } catch { stayProjects = []; } }
  const stays = cfg.dock.stays || {};
  const chosen = cfg.dock.elsewhere || {};
  const docs = cfg.dock.docs || [];
  const appName = (key) => key.startsWith("doc:") ? (docs.find((d) => `doc:${d.id}` === key) || {}).name || "a document unpinned"
    : (stayApps.find((a) => a.id === key) || {}).name || key;
  const projName = (id) => (stayProjects.find((p) => p.id === id) || {}).name || "a project gone";
  $("stays-head").textContent = "Your choices";
  $("stays-note").textContent = "Set from an app's menu on the dock (right-click): what a click does when it is open in another project, and the project it is kept in. Everything else follows the defaults: apps that open new windows (browsers, terminals) open one here; the rest as Keys, Single-window apps says, or go to the project they are kept in.";
  const keys = [...new Set([...Object.keys(chosen), ...Object.keys(stays)])].sort((a, b) => appName(a).localeCompare(appName(b)));
  const rows = keys.map((key) => pel("div", { class: "row" }, pel("span", { class: "name" }, appName(key)),
    pel("span", { class: "what" },
      [chosen[key] ? CHOICE[chosen[key]] : "", stays[key] ? `kept in ${projName(stays[key])}` : ""].filter(Boolean).join(" · "),
      chosen[key] ? pel("button", { class: "t-btn", title: "Back to the default", onclick: () => { const n = { ...chosen }; delete n[key]; save({ dock: { elsewhere: n } }); } }, "Reset") : null,
      stays[key] ? pel("button", { class: "t-btn", title: "Kept in no project", onclick: () => { const n = { ...stays }; delete n[key]; save({ dock: { stays: n } }); } }, "Stop keeping") : null)));
  $("stays").replaceChildren(...(rows.length ? rows : [Kit.empty("None yet")]));
}

async function loadPlugins() {
  let rows;
  try { rows = await core("GET", "/plugins"); } catch (e) { $("plugin-list").replaceChildren(pel("p", { class: "note err" }, e.message)); return; }
  const redraw = () => loadPlugins();
  $("plugin-list").replaceChildren(...(rows.length ? rows.map((r) => {
    if (!r.manifest) {
      return pel("div", { class: "row mg-bad" }, pel("span", { class: "name" }, r.id, pel("small", {}, `Not a plugin Talaris can read: ${r.error}`)), pel("span", { class: "what" }));
    }
    const m = r.manifest;
    const open = plOpen.has(r.id);
    const asking = pel("div", {});
    const sw = mgSwitch(r.enabled, async (on, s) => {
      // Enabling is asked: what it may ask of Talaris, said once more where the switch is.
      if (on && !s.dataset.armed) {
        s.dataset.armed = "1";
        plOpen.add(r.id);
        asking.replaceChildren(pel("div", { class: "kit-ask-box" }, pel("div", {}, `Enable ${m.name}? It may:`), plAsks(m),
          pel("div", { class: "acts" }, pel("button", { class: "t-btn", onclick: () => s.click() }, "Enable it"),
            pel("button", { class: "t-btn", onclick: () => { delete s.dataset.armed; asking.replaceChildren(); } }, "Not now"))));
        return;
      }
      delete s.dataset.armed;
      s.disabled = true;
      try { await core("POST", `/plugins/${encodeURIComponent(r.id)}/enable`, { on }); say(on ? `${m.name} enabled` : `${m.name} stopped`); } catch (e) { say(e.message, true); }
      setTimeout(redraw, on ? 1200 : 300);
    }, r.enabled ? "Stop it" : "Enable it");
    const state = r.state === "disabled" ? "off" : r.state;
    const head = pel("div", { class: "row net" + (r.state === "crashed" ? " mg-bad" : "") },
      pel("span", { class: "name" }, `${m.name} `, pel("small", {}, [`${m.version}`, m.description, r.status, r.problem && r.state !== "running" ? r.problem : ""].filter(Boolean).join(" · "))),
      pel("span", { class: "what" }, pel("span", { class: `pl-state ${r.state}` }, state),
        // What it puts here itself (its actions `on` settings: a Sync now), while it runs.
        ...(r.state === "running" ? (m.actions || []).filter((a) => (a.on || []).includes("settings")).map((a) => pel("button", { class: "t-btn", onclick: async (e) => {
          const b = e.currentTarget;
          b.disabled = true;
          try { const res = await core("POST", `/plugins/${encodeURIComponent(r.id)}/actions/${encodeURIComponent(a.id)}`, { kind: "settings" }); say(res.text || `${a.label}: done`, res.error); }
          catch (err) { say(err.message, true); }
          b.disabled = false;
          redraw();
        } }, a.label)) : []),
        pel("button", { class: "t-btn", onclick: () => { if (open) plOpen.delete(r.id); else plOpen.add(r.id); redraw(); } }, open ? "Less" : "More"), sw));
    // One machine at a time (docs/SYNC.md): which runs it, and moving it here.
    const runHere = (now) => async () => {
      try { await core("POST", `/plugins/${encodeURIComponent(r.id)}/run-here`, { now }); say(now ? `${m.name} runs here now` : `${m.name} will run here once its state has come`); }
      catch (e) { say(e.message, true); }
      setTimeout(redraw, 800);
    };
    const one = r.one ? pel("div", { class: "row" },
      pel("span", { class: "name" }, "Runs on", pel("small", {}, r.one.waiting ? `Here, once ${m.name} has handed over what it knows from the other machine`
        : r.one.here ? "This machine. Your other machines keep it idle" : r.one.on ? `${r.one.on}. Here it is kept idle, so the two never both run it` : "No machine yet")),
      pel("span", { class: "what" },
        r.one.here && !r.one.waiting ? pel("span", { class: "pl-state running" }, "here")
          : pel("button", { class: "t-btn", onclick: runHere(false) }, "Run it here"),
        r.one.waiting ? pel("button", { class: "t-btn", title: "Start it now, without waiting for the other machine (asleep or off)", onclick: runHere(true) }, "Start now") : null)) : null;
    const block = pel("div", { class: "mg-server" }, head, one, asking, plDecisions(r, redraw));
    if (!open) return block;
    const body = pel("div", { class: "pl-body" });
    body.append(pel("h3", {}, "It adds"),
      m.tools.length ? pel("ul", {}, ...m.tools.map((t) => pel("li", {}, `${t.name}${t.description ? ` — ${t.description}` : ""}`))) : pel("p", { class: "note" }, "No tools"),
      // Its windows: a web app each, in the launcher and the dock, on its key while it is enabled.
      (m.apps || []).length ? pel("ul", {}, ...m.apps.map((a) => pel("li", {}, `A window: ${a.name}${a.key ? `, on ${a.key.replace(/\s*,\s*/, "+").replace(/\s+/g, "+").toLowerCase().replace(/(^|\+)(\w)/g, (_m, p, c) => p + c.toUpperCase())}` : ""} — and in the launcher`))) : null,
      pel("p", { class: "note", style: "margin:0 0 6px" }, "Its tools reach Morgan, under Talaris's connection, with Allow, Ask or Off like any other."),
      pel("h3", {}, "It may ask of Talaris"), plAsks(m));
    if (m.settings.length) {
      body.append(pel("h3", {}, "Its settings"));
      const fields = {};
      // A switch or a choice is kept the moment it is set, as everywhere else in Settings; words wait for Save, or Enter.
      const keep = async (key, value) => {
        try { await core("PUT", `/plugins/${encodeURIComponent(r.id)}/settings`, { values: { [key]: value } }); say("Saved"); r.settings[key] = value; }
        catch (e) { say(e.message, true); redraw(); }
      };
      for (const def of m.settings) {
        const now = r.settings[def.key];
        let input;
        if (def.kind === "boolean") input = mgSwitch(Boolean(now), (on, s) => { s.classList.toggle("on", on); keep(def.key, on); });
        else if (def.kind === "choice") input = choiceOf((def.choices || []).map((c) => [c, c]), now, (v) => keep(def.key, v));
        else if (def.kind === "color") {
          // Chosen from the palette a calendar's color is, or typed.
          const hex = pel("input", { type: "text", class: "hex", value: now || "", placeholder: "#rrggbb", spellcheck: "false" });
          const swatches = () => CAL_COLORS.map((col) => pel("button", { class: "cv-swatch" + (col === r.settings[def.key] ? " is-on" : ""), style: `background:${col}`, title: col,
            onclick: async () => { hex.value = col; await keep(def.key, col); input.replaceChildren(...swatches(), hex); } }));
          input = pel("span", { class: "cal-palette", style: "padding:0;justify-content:flex-end" });
          input.replaceChildren(...swatches(), hex);
          hex.addEventListener("change", async () => { const v = hex.value.trim(); if (/^#[0-9a-f]{6}$/i.test(v)) { await keep(def.key, v); input.replaceChildren(...swatches(), hex); } else say("A color is #rrggbb", true); });
        }
        else if (def.kind === "secret") input = pel("input", { type: "password", autocomplete: "off", placeholder: now && now.set ? "Set — type to replace" : "Not set" });
        else if (def.kind === "number") {
          const n = pel("input", { spellcheck: "false", autocomplete: "off", value: now ?? "" });
          input = stepper(n, { min: 0 });
          fields[def.key] = () => (n.value === "" ? null : Number(n.value));
        } else input = pel("input", { type: "text", spellcheck: "false", autocomplete: "off", value: now ?? "" });
        if (def.kind === "text" || def.kind === "secret") fields[def.key] = () => (def.kind === "secret" ? (input.value ? input.value : undefined) : input.value);
        // Enter in a field saves, as it would anywhere: a key typed and left unsaved is a key lost.
        const typed = def.kind === "number" ? input.querySelector("input") : input;
        if (typed && typed.tagName === "INPUT") typed.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); saveBtn.click(); } });
        body.append(mgRow(def.label, def.help || "", input));
      }
      const saveBtn = pel("button", { class: "t-btn", onclick: async () => {
        const values = {};
        for (const [k, get] of Object.entries(fields)) { const v = get(); if (v !== undefined) values[k] = v; }
        try { await core("PUT", `/plugins/${encodeURIComponent(r.id)}/settings`, { values }); say("Saved"); redraw(); } catch (e) { say(e.message, true); }
      } }, "Save");
      body.append(pel("div", { class: "row" }, pel("span", { class: "name" }), pel("span", { class: "what" }, saveBtn)));
    }
    const logBox = pel("div", { class: "pl-log", hidden: plLogShown.has(r.id) ? null : "" });
    if (plLogShown.has(r.id)) core("GET", `/plugins/${encodeURIComponent(r.id)}/log`).then((lines) => { logBox.textContent = lines.slice(-60).join("\n") || "Nothing logged yet."; logBox.scrollTop = logBox.scrollHeight; }, () => undefined);
    body.append(pel("div", { class: "acts", style: "margin-top:8px" },
      pel("button", { class: "t-btn", onclick: () => { if (plLogShown.has(r.id)) plLogShown.delete(r.id); else plLogShown.add(r.id); redraw(); } }, plLogShown.has(r.id) ? "Hide its log" : "Its log"),
      r.enabled ? pel("button", { class: "t-btn", onclick: async () => { try { await core("POST", `/plugins/${encodeURIComponent(r.id)}/restart`); say(`${m.name} restarted`); } catch (e) { say(e.message, true); } setTimeout(redraw, 1200); } }, "Restart") : null,
      twiceBtn("Uninstall", "Uninstall it?", async () => { try { await core("DELETE", `/plugins/${encodeURIComponent(r.id)}`); say(`${m.name} uninstalled`); } catch (e) { say(e.message, true); } redraw(); })),
      logBox, pel("p", { class: "note" }, `${[m.author, m.license].filter(Boolean).join(" · ")}${m.homepage ? ` · ${m.homepage}` : ""} · ${r.dir}`));
    block.append(body);
    return block;
  }) : [Kit.empty("None installed yet")]));
}

/**
 * What a plugin has put to the person (plugins.ts, `talaris/decide`): shown
 * whether or not the plugin is opened, each with what it is about side by
 * side and its answers as buttons; an answer goes back to the plugin.
 */
// ---------------------------------------------------------------- comparing writing

/** Two texts line by line (the longest run they share): each line kept, only here, or only there. */
function diffLines(a, b) {
  const x = a.split("\n"), y = b.split("\n");
  // Too long to compare in the page: each whole, one after the other.
  if (x.length * y.length > 4_000_000) return [...x.map((line) => ({ t: "here", line })), ...y.map((line) => ({ t: "there", line }))];
  const n = x.length, m = y.length;
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) { out.push({ t: "same", line: x[i] }); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) out.push({ t: "here", line: x[i++] });
    else out.push({ t: "there", line: y[j++] });
  }
  while (i < n) out.push({ t: "here", line: x[i++] });
  while (j < m) out.push({ t: "there", line: y[j++] });
  return out;
}

/** The two as one, to start a merge from: what they share once, and where they differ, this side's lines then the other's. */
function mergeDraft(ops) {
  const out = [];
  let here = [], there = [];
  const flush = () => { out.push(...here, ...there); here = []; there = []; };
  for (const o of ops) {
    if (o.t === "same") { flush(); out.push(o.line); } else (o.t === "here" ? here : there).push(o.line);
  }
  flush();
  return out.join("\n");
}

/** The lines, marked by where they are: in both, only on this side, only on the other. */
function diffView(ops, sides) {
  return pel("div", { class: "pl-diff" }, ...ops.map((o) => pel("div", { class: `dl ${o.t}`, title: o.t === "same" ? "In both" : `Only in ${o.t === "here" ? sides[0] : sides[1]}` },
    pel("span", { class: "dm" }, o.t === "same" ? "" : o.t === "here" ? "◀" : "▶"), pel("span", { class: "dt" }, o.line || " "))));
}

/** The merge, written: the differences above, the draft to change below; saved, it is what both sides hold. */
function mergeSheet(plugin, d, field, done) {
  const sides = d.sides || ["This side", "The other"];
  const ops = diffLines(field.here || "", field.there || "");
  const box = pel("textarea", { class: "pl-merge-text", spellcheck: "true" });
  box.value = mergeDraft(ops);
  const err = pel("p", { class: "note err" });
  const sheet = pel("div", { class: "kit-scrim" });
  const close = () => sheet.remove();
  sheet.append(pel("div", { class: "kit-sheet mg-sheet-box pl-merge" },
    pel("span", { class: "label" }, `Merge · ${d.title}`),
    pel("div", { class: "pl-legend" }, pel("span", { class: "dl here" }, `◀ only in ${sides[0]}`), pel("span", { class: "dl there" }, `▶ only in ${sides[1]}`)),
    diffView(ops, sides),
    pel("p", { class: "note", style: "margin:4px 0 2px" }, "The merged words, starting from both — what you save here is what both sides will hold."),
    box, err,
    pel("div", { class: "kit-foot" }, pel("button", { class: "t-btn", onclick: close }, "Cancel"), pel("button", { class: "t-btn primary", onclick: async (e) => {
      e.target.disabled = true;
      try { await core("POST", `/plugins/${encodeURIComponent(plugin)}/decide`, { item: d.id, choice: "merge", value: box.value }); say("Merged"); close(); done(); }
      catch (x) { err.textContent = x.message; e.target.disabled = false; }
    } }, "Save to both"))));
  document.body.append(sheet);
  box.focus();
}

function plDecisions(r, redraw) {
  // Those a plugin asks in a place of their own (Tasks…) are asked there, not here.
  const items = (r.decisions || []).filter((d) => !d.on);
  if (!items.length) return null;
  return pel("div", { class: "kit-ask-box pl-decide" },
    pel("h3", {}, `To decide · ${items.length}`),
    ...items.slice(0, 50).map((d) => {
      const [here, there] = d.sides || ["", ""];
      // Writing is shown as its lines, marked by where each is; anything else as each side's value.
      const plain = (d.fields || []).filter((f) => !f.text), texts = (d.fields || []).filter((f) => f.text);
      const table = plain.length ? pel("table", { class: "pl-fields" },
        here || there ? pel("tr", {}, pel("th", {}), pel("th", {}, here), pel("th", {}, there)) : null,
        ...plain.map((f) => pel("tr", {}, pel("td", { class: "pl-label" }, f.label), pel("td", {}, f.here ?? "—"), pel("td", {}, f.there ?? "—")))) : null;
      const diffs = texts.map((f) => pel("div", {}, pel("div", { class: "pl-legend" }, pel("span", { class: "pl-label" }, f.label),
        pel("span", { class: "dl here" }, `◀ only in ${here}`), pel("span", { class: "dl there" }, `▶ only in ${there}`)), diffView(diffLines(f.here || "", f.there || ""), [here, there])));
      const buttons = d.choices.map((c) => c.edit ? pel("button", { class: "t-btn", onclick: () => mergeSheet(r.id, d, texts[0] || { here: "", there: "" }, () => setTimeout(redraw, 600)) }, c.label) : pel("button", { class: "t-btn", onclick: async (e) => {
        for (const b of e.target.parentElement.querySelectorAll("button")) b.disabled = true;
        try { await core("POST", `/plugins/${encodeURIComponent(r.id)}/decide`, { item: d.id, choice: c.key }); say("Done"); } catch (err) { say(err.message, true); }
        setTimeout(redraw, 600);
      } }, c.label));
      return pel("div", { class: "pl-item" }, pel("div", { class: "pl-q" }, d.title), d.detail ? pel("p", { class: "note", style: "margin:2px 0 6px" }, d.detail) : null, table, ...diffs,
        pel("div", { class: "acts" }, ...buttons));
    }),
    items.length > 50 ? pel("p", { class: "note" }, `And ${items.length - 50} more, after these.`) : null);
}

async function installPlugin(from, replace = false) {
  $("plugin-msg").textContent = "Installing…";
  $("plugin-msg").className = "note";
  try {
    const m = await core("POST", "/plugins/install", { from, replace });
    $("plugin-msg").textContent = `${m.name} is installed. It is not running until you enable it.`;
    plOpen.add(m.id);
    loadPlugins();
  } catch (e) {
    // Installed already: offered as an update, in so many words.
    if (/already installed/.test(e.message) && !replace) {
      $("plugin-msg").replaceChildren(`${e.message}. `, pel("button", { class: "t-btn", onclick: () => installPlugin(from, true) }, "Replace it with this one"));
      return;
    }
    $("plugin-msg").textContent = e.message;
    $("plugin-msg").className = "note err";
  }
}
$("plugin-folder").addEventListener("click", () => bridge.choose("plugin"));
$("plugin-clone").addEventListener("click", () => { const v = $("plugin-git").value.trim(); if (v) installPlugin(v); });
