// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Settings: The wallpaper. Loaded after settings.js, as one of its sections (settings.html):
// a closure of its own (`Wallpaper`) keeping its own state, reading `shared` and settings.js's helpers, and offering
// other sections only what it returns.

"use strict";

const Wallpaper = (() => {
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
      b.addEventListener("click", () => { wallScope = scope; shared.bridge.wallpaper(scope, (text) => drawWallpaper(JSON.parse(text))); });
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
      onclick: () => { $("wall-picker").classList.remove("open"); shared.bridge.colorWallpaper(wallScope || "", c); } })),
      // Any other color, in a picker of its own: set as you let go.
      el("button", { class: "cv-swatch any" + (anyColor ? " custom is-on on" : ""), title: "Any color", style: anyColor ? `--custom:${color}` : "",
        onclick: () => { const p = $("wall-picker"); p.classList.toggle("open"); if (p.classList.contains("open")) wallPicker.set(color || "#1e2328"); } }));  // look: wallpaper colors, the user's to choose
    if (document.activeElement !== $("wall-hex")) $("wall-hex").value = color;
    $("wall-fit-row").style.display = color ? "none" : "";
    $("wall-preview").src = w.path ? `talaris-ui://wallpaper/?${scoped ? `project=${encodeURIComponent(wallScope)}&` : ""}t=${stamp}` : "";
    // A button style wins over `hidden`: shown or not by its display.
    $("wall-default").style.display = scoped && w.own ? "" : "none";
    seg("wall-fit", [["cover", "Cover"], ["contain", "Contain"], ["tile", "Tile"], ["fill", "Fill"]], w.fit || "cover",
      (fit) => shared.bridge.fitWallpaper(wallScope, fit));
    if (w.error) say(w.error, true);
    else if (w.changed) say("Wallpaper set");
  }
  /** Look shown: the wallpaper of the scope on show, asked for. */
  function showWallpaper() { shared.bridge.wallpaper(wallScope || "", (text) => drawWallpaper(JSON.parse(text))); }
  /** A wallpaper changed (settings-main.js): drawn again only when it is the scope on show; another's is for its showing. */
  function wallpaperChanged(text) { const w = JSON.parse(text); if ((w.scope || "") === (wallScope || "")) drawWallpaper({ ...w, changed: !w.error }); }
  const wallPicker = Picker.makePicker($("wall-picker"), {
    live: (c) => { $("wall-hex").value = c; },
    done: (c) => shared.bridge && shared.bridge.colorWallpaper(wallScope || "", c),
  });
  const WALL_COLORS = ["#111214", "#1e2328", "#2e333b", "#1d2838", "#1f2d27", "#33262b", "#d8d4cc", "#eceef1"];  // look: wallpaper colors, the user's to choose
  $("wall-hex").addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    const v = $("wall-hex").value.trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(v)) shared.bridge.colorWallpaper(wallScope || "", v);
    else say("A color is like #1e2328", true);  // look: wallpaper colors, the user's to choose
  });
  $("wall-choose").addEventListener("click", () => shared.bridge && shared.bridge.chooseWallpaper(wallScope || ""));
  $("wall-default").addEventListener("click", () => shared.bridge && shared.bridge.defaultWallpaper(wallScope || ""));

  return { showWallpaper, wallpaperChanged };
})();
