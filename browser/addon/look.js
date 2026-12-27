// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Talaris's look on Firefox (docs/DESIGN.md, *The browser*): the theme's colors as Firefox's theme, and as the
// variables the add-on's own pages are drawn with. The colors come from Talaris each time they change; none is here.

"use strict";

const Look = (() => {
  const light = matchMedia("(prefers-color-scheme: light)");
  const modeOf = (look) => (look.mode === "system" ? (light.matches ? "light" : "dark") : look.mode);
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const mix = (a, b, t) => { const x = rgb(a), y = rgb(b); return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(",")})`; };

  /** The theme for Firefox itself (theme.update). */
  function theme(look) {
    const mode = modeOf(look), c = look.colors[mode];
    if (!c.surface) return null;
    return {
      colors: {
        frame: c.desk, frame_inactive: c.desk, tab_background_text: c.muted, tab_text: c.text, tab_selected: c.surface, tab_line: c.accent,
        tab_loading: c.accent, tab_background_separator: c.line,
        toolbar: c.surface, toolbar_text: c.text, bookmark_text: c.text, toolbar_top_separator: c.line, toolbar_bottom_separator: c.line, toolbar_vertical_separator: c.line,
        toolbar_field: c.paper, toolbar_field_text: c.text, toolbar_field_border: c.line, toolbar_field_focus: c.paper, toolbar_field_text_focus: c.text,
        toolbar_field_border_focus: c.accent, toolbar_field_highlight: c.accent, toolbar_field_highlight_text: c["on-accent"],
        icons: c.text, icons_attention: c.accent, button_background_hover: mix(c.surface, c.accent, .14), button_background_active: mix(c.surface, c.accent, .22),
        popup: c.surface, popup_text: c.text, popup_border: c.line, popup_highlight: mix(c.surface, c.accent, .22), popup_highlight_text: c.text,
        sidebar: c.surface, sidebar_text: c.text, sidebar_border: c.line, sidebar_highlight: mix(c.surface, c.accent, .22), sidebar_highlight_text: c.text,
        ntp_background: c.desk, ntp_card_background: c.surface, ntp_text: c.text,
      },
      // Pages that have a dark and a light of their own go by it too.
      properties: { color_scheme: mode, content_color_scheme: mode },
    };
  }

  const lum = (c) => { const f = (x) => { x /= 255; return x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }; return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]); };
  /** The accent as words: mixed toward the text until it reads on the panel, as surfaces/ui/surface.js does. */
  function accentText(c) {
    const a = rgb(c.accent), text = rgb(c.text), ground = lum(rgb(c.surface));
    const ratio = (x) => { const l = lum(x); return (Math.max(l, ground) + .05) / (Math.min(l, ground) + .05); };
    let m = a;
    for (let t = 0; t <= 1.0001 && ratio(m) < 4.5; t += .05) m = a.map((v, i) => Math.round(v + (text[i] - v) * t));
    return `rgb(${m.join(",")})`;
  }

  /** One of the add-on's own pages drawn in it. */
  function apply(look) {
    const mode = modeOf(look), c = look.colors[mode], root = document.documentElement;
    if (!c.surface) return;
    root.dataset.mode = mode;
    root.style.colorScheme = mode;
    for (const [k, v] of Object.entries(c)) root.style.setProperty(`--${k}`, v);
    root.style.setProperty("--accent-text", accentText(c));
    if (look.font) root.style.setProperty("--font", `'${look.font.replace(/['\\]/g, "")}', system-ui, sans-serif`);
  }

  return { theme, apply, light };
})();
