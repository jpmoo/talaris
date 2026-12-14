// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Settings: The color picker every page of Settings uses. Loaded after settings.js, as one of its sections (settings.html); they share the page's names
// — `$`, `bridge`, `cfg`, `save`, `say`, `seg` — as one file did before (spaghetti audit, 2026-12-14).

"use strict";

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
