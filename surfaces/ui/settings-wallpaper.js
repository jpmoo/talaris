// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Settings: The wallpaper, and the pages and ways back. Loaded after settings.js, as one of its sections (settings.html); they share the page's names
// — `$`, `bridge`, `cfg`, `save`, `say`, `seg` — as one file did before (spaghetti audit, 2026-12-14).

"use strict";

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
