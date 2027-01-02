// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The bar's icons, drawn here: a 16-point grid, a 1.5 stroke in the current
// color, square ends rounded. Talaris's own, so nothing about their license
// needs looking up — the canvas's come from Lucide (ISC), and these are drawn
// to sit beside them.

"use strict";

const Icons = (() => {
  // Each says its own size, one unit to a pixel: an svg with only a viewBox is as large as whatever holds it, and came
  // out button-wide wherever a page had not thought to size it. Any CSS size still wins over these.
  const svg = (body, extra = "") =>
    `<svg class="ic" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" ${extra}>${body}</svg>`;

  // The system's icons (Wi-Fi, Bluetooth, volume) were drawn inside about ten
  // of the sixteen units, and stood smaller beside the rest; drawn larger about
  // the middle, the line kept its weight.
  const larger = (body) => `<g transform="translate(8 8) scale(1.2) translate(-8 -8)" stroke-width="1.25">${body}</g>`;

  const search = () => svg('<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14"/>');

  // Morgan: a ring with a center — someone there, listening.
  // Its center is open while the camera is watched (`sees`), and filled otherwise.
  const pupil = (sees) => (sees ? '<circle cx="8" cy="8" r="1.5" stroke-width="1"/>' : '<circle cx="8" cy="8" r="1.7" fill="currentColor" stroke="none"/>');
  const morgan = (sees = false) => svg(`<circle cx="8" cy="8" r="5.5"/>${pupil(sees)}`);
  // And on the bar while it listens for its name: the same center, with arcs to either side in place of the ring.
  const morganHears = (sees = false) => svg(`${pupil(sees)}<path d="M10.7 5.3a3.8 3.8 0 0 1 0 5.4M5.3 5.3a3.8 3.8 0 0 0 0 5.4M12.8 3.2a6.8 6.8 0 0 1 0 9.6M3.2 3.2a6.8 6.8 0 0 0 0 9.6"/>`);

  /** Wi-Fi in four steps; the arcs past the signal are drawn faint. */
  function wifi(signal) {
    const bars = signal == null ? 3 : signal > 70 ? 3 : signal > 45 ? 2 : signal > 20 ? 1 : 0;
    const arc = (d, on) => `<path d="${d}" opacity="${on ? 1 : .3}"/>`;
    return svg(
      arc("M1.5 6.2a9.5 9.5 0 0 1 13 0", bars >= 3) +
      arc("M3.8 8.7a6.2 6.2 0 0 1 8.4 0", bars >= 2) +
      arc("M6 11.1a3 3 0 0 1 4 0", bars >= 1) +
      '<circle cx="8" cy="13.4" r=".9" fill="currentColor" stroke="none"/>');
  }
  const ethernet = () => svg('<rect x="2.5" y="5" width="11" height="7" rx="1"/><path d="M5 12v-2M8 12v-2M11 12v-2M6 5V3.5h4V5"/>');
  const offline = () => svg('<path d="M1.5 6.2a9.5 9.5 0 0 1 13 0" opacity=".3"/><path d="M3.8 8.7a6.2 6.2 0 0 1 8.4 0" opacity=".3"/><path d="M3 3l10 10"/>');

  const bluetooth = (on) => svg(larger('<path d="M4.5 5 11 10.5 8 13V3l3 2.5L4.5 11"/>'), on ? "" : 'opacity=".45"');

  function volume(level, muted) {
    const body = '<path d="M2.5 6h2.5l3.5-3v10L5 10H2.5z"/>';
    if (muted) return svg(larger(body + '<path d="M11 6l3.5 4M14.5 6 11 10"/>'));
    const waves = (level > 0 ? '<path d="M10.8 6.2a2.6 2.6 0 0 1 0 3.6"/>' : "") +
      (level > 50 ? '<path d="M12.6 4.4a5.2 5.2 0 0 1 0 7.2"/>' : "");
    return svg(larger(body + waves));
  }

  /** A cell filled to its level; a bolt when it is charging. */
  /** The battery: its level, a bolt while charging, a plug while plugged in and held (at a charge limit). */
  /*
   * The battery. Every edge sits where the other icons' edges do on the
   * screen's pixels: here a unit of the drawing is 1⅓ of the screen's pixels,
   * so an edge lands whole every ¾ of a unit (the canvas's, at 2 and 14, both
   * do). Drawn off that grid, its bottom edge fell between two rows and
   * looked fainter than its top.
   */
  function battery(level, charging, plugged = false) {
    const w = Math.round(Math.max(0, Math.min(1, level / 100)) * 12) * 0.75; // in steps of ¾, up to 9
    const mark = charging ? '<path d="M8.3 5.3 6.5 8.2h2.6L7.4 10.8" stroke-width="1.3"/>'
      : plugged ? '<path d="M6.6 6v1.3M8.4 6v1.3M6 7.3h3v1.2a1.5 1.5 0 0 1-3 0zM7.5 10v1" stroke-width="1.1"/>' : "";
    return svg(
      '<rect x="1.25" y="3.5" width="12" height="9" rx="2"/><path d="M14.75 6.5v3"/>' +
      (w > 0 ? `<rect x="2.75" y="5" width="${w}" height="6" rx=".75" fill="currentColor" stroke="none" opacity="${charging || plugged ? .35 : .8}"/>` : "") +
      mark);
  }

  function mic(muted) {
    return svg('<rect x="6" y="1.8" width="4" height="7.6" rx="2"/><path d="M3.5 7.8a4.5 4.5 0 0 0 9 0M8 12.3V14.5"/>' +
      (muted ? '<path d="M2.5 2.5 13.5 13.5"/>' : ""));
  }

  // Dark mode: a crescent.
  const moon = () => svg('<path d="M13 9.6A5.5 5.5 0 1 1 6.4 3a4.4 4.4 0 0 0 6.6 6.6z"/>');
  const sun = () => svg('<circle cx="8" cy="8" r="2.8"/><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1"/>');
  // The sky, for the weather by the clock: one shape each, day or night where it differs.
  const CLOUD = "M4.6 12.5h7a2.6 2.6 0 0 0 .2-5.2 3.8 3.8 0 0 0-7.3-.4A2.8 2.8 0 0 0 4.6 12.5z";
  const sky = (kind, day = true) => {
    const cloudAt = (d) => `<path d="${CLOUD}" transform="${d}"/>`;
    switch (kind) {
      case "clear": return day ? sun() : moon();
      case "partly": return svg((day ? '<circle cx="5.5" cy="5.5" r="2"/><path d="M5.5 1.6v.9M1.6 5.5h.9M2.7 2.7l.6.6M8.3 2.7l-.6.6"/>'
        : '<path d="M7.6 5.6A3 3 0 1 1 4 2a2.4 2.4 0 0 0 3.6 3.6z"/>') + cloudAt("translate(1.4 1.6) scale(.85)"));
      case "fog": return svg('<path d="M2.5 6h11M3.5 9h9M2.5 12h11"/>');
      case "rain": return svg(cloudAt("translate(0 -2)") + '<path d="M5.5 12.5l-.7 1.8M8.3 12.5l-.7 1.8M11.1 12.5l-.7 1.8"/>');
      case "snow": return svg(cloudAt("translate(0 -2)") + '<path d="M5.5 13.2h.01M8.2 14.2h.01M10.9 13.2h.01" stroke-width="2"/>');
      case "storm": return svg(cloudAt("translate(0 -2)") + '<path d="M8.6 10.6l-1.6 2.3h2.2l-1.4 2.3"/>');
      default: return svg(`<path d="${CLOUD}"/>`);
    }
  };
  // Something looking for where you are: a map pin.
  const pin_place = () => svg('<path d="M8 14.5s-4.5-4.4-4.5-7.8a4.5 4.5 0 0 1 9 0c0 3.4-4.5 7.8-4.5 7.8z"/><circle cx="8" cy="6.7" r="1.6"/>');

  // The launcher: four tiles, the way to anything.
  const launcher = () => svg('<rect x="2" y="2" width="5" height="5" rx="1.2"/><rect x="9" y="2" width="5" height="5" rx="1.2"/><rect x="2" y="9" width="5" height="5" rx="1.2"/><rect x="9" y="9" width="5" height="5" rx="1.2"/>');

  // Settings: a gear of six teeth round a ring.
  const settings = () => svg('<circle cx="8" cy="8" r="2.2"/><path d="M8 1.6v2M8 12.4v2M14.4 8h-2M3.6 8h-2M12.5 3.5l-1.4 1.4M4.9 11.1l-1.4 1.4M12.5 12.5l-1.4-1.4M4.9 4.9 3.5 3.5"/><circle cx="8" cy="8" r="4.4"/>');

  const power = () => svg('<path d="M8 2v5.5"/><path d="M4.6 4.3a5 5 0 1 0 6.8 0"/>');

  // The expand button, the same on every pane that has one (the drawers,
  // Morgan): four corners out to fill the screen, in to come back, and a
  // cross where coming back closes it.
  const frame = (d) => `<svg viewBox="0 0 14 14" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
  const grow = () => frame("M2 5V2h3M9 2h3v3M12 9v3H9M5 12H2V9");
  const shrink = () => frame("M5 2v3H2M12 5H9V2M9 12V9h3M2 9h3v3");
  const close = () => frame("M3 3l8 8M11 3l-8 8");
  // Zen: an ensō, the brush circle left open — the page or the canvas alone, full screen.
  // Zen: a yin-yang — its light dot a hole, so it is the background's color in either theme.
  const zen = () => '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="8" cy="8" r="6.5"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M8 1.5A6.5 6.5 0 0 0 8 14.5A3.25 3.25 0 0 0 8 8A3.25 3.25 0 0 1 8 1.5ZM9 11.25a1 1 0 1 0 -2 0a1 1 0 1 0 2 0Z"/><circle cx="8" cy="4.75" r="1" fill="currentColor" stroke="none"/></svg>';

  // People: a head and shoulders.
  const folder = () => svg('<path d="M2.5 4.5h4l1.5 1.5h5.5v6.5h-11z"/>');
  // The Library: a card catalog's two drawers. It holds no work of its own; it says where each thing is.
  const library = () => svg('<rect x="2.5" y="2.5" width="11" height="11" rx="1.5"/><path d="M2.5 8h11M6.5 5.2h3M6.5 10.8h3"/>');
  // A file kept on a task itself: a paperclip. One linked from a folder elsewhere: out of a box.
  const clip = () => svg('<path d="M10.5 5v5.5a2.5 2.5 0 0 1-5 0V4.5a1.6 1.6 0 0 1 3.2 0v5.8a.7.7 0 0 1-1.4 0V5.5"/>');
  const linked = () => svg('<path d="M9.5 2.5h4v4M13.5 2.5 8 8"/><path d="M11.5 9.5v4h-9v-9h4"/>');
  const people = () => svg('<circle cx="8" cy="5.5" r="2.6"/><path d="M3 13.5c.6-2.6 2.6-4 5-4s4.4 1.4 5 4"/>');

  // The canvas: a framed grid with a card on it. Writing: the lines of a page.
  const canvas = () => svg('<rect x="2" y="2" width="12" height="12" rx="2"/><rect x="4.5" y="5" width="4.5" height="3.5" rx=".6"/>');
  const writing = () => svg('<path d="M3 4h10M3 7h10M3 10h10M3 13h6"/>');

  // A side list shown or hidden: a frame with its column (the calendar, the canvas, the writing).
  const sideList = () => frame("M2 2.5h10v9H2zM5.5 2.5v9");

  // The tray, folded: a tray with things in it.
  const tray = () => svg('<path d="M2 9.5h3.2l1 1.8h3.6l1-1.8H14"/><path d="M2 9.5 3.6 4h8.8L14 9.5V13H2z"/>');

  // Tasks: a checked box and two lines.
  // Tasks: a list, each line ticked off.
  const tasks = () => svg('<path d="M2 4.6 3.5 6 6 3.2M8.5 4.8h5.5M2 10.6 3.5 12 6 9.2M8.5 10.8h5.5"/>');
  // New: a plus, for making something (new.html).
  const plus = () => svg('<path d="M8 2.6v10.8M2.6 8h10.8"/>');
  // Refresh: an arc coming round to its arrowhead.
  const refresh = () => svg('<path d="M13 8a5 5 0 1 1-1.5-3.6"/><path d="M11.8 1.8v2.8H9"/>');
  // The on-screen keyboard: a keyboard, three rows of keys.
  const keyboard = () => svg('<rect x="1.5" y="4" width="13" height="8.5" rx="1.5"/><path d="M4 6.8h.6M6.4 6.8h.6M8.8 6.8h.6M11.2 6.8h.6M4.8 9.6h6.4"/>');
  // Its writing block (kbstrip.html): a pen; a stroke taken back; one character back; a new line.
  const pen = () => svg('<path d="M10.8 2.8l2.4 2.4-7.6 7.6-3.1.7.7-3.1zM9.3 4.3l2.4 2.4"/>');
  const undo = () => svg('<path d="M5.5 3.5 2.5 6.5l3 3"/><path d="M2.5 6.5h7a3.5 3.5 0 0 1 0 7H7"/>');
  const backspace = () => svg('<path d="M5.5 3.5h9v9h-9L1.5 8z"/><path d="M8 6.3l3.4 3.4M11.4 6.3 8 9.7"/>');
  const enter = () => svg('<path d="M13.5 3.5v5h-11M5.5 5.5l-3 3 3 3"/>');
  // Notifications: a bell. With some unread the bar sets a dot at its shoulder
  // (bar.html's #bell .dot), a thing of its own so it keeps its color and place.
  const bell = () => svg('<path d="M4 11V7.4a4 4 0 0 1 8 0V11l1.2 1.5H2.8z"/><path d="M6.6 14.2a1.5 1.5 0 0 0 2.8 0"/>');
  // Notifications snoozed: the bell, struck through.
  const bellOff = () => svg('<path d="M5.1 4.7A4 4 0 0 1 12 7.4v3M4 7.4V11l-1.2 1.5h9.4M4 7.4l.1-.8"/><path d="M6.6 14.2a1.5 1.5 0 0 0 2.8 0M2.2 2.2l11.6 11.6"/>');
  // Open windows: two windows, one before the other.
  const windows = () => svg('<rect x="2" y="4.5" width="9" height="8" rx="1.2"/><path d="M5 4.5V3.2A1.2 1.2 0 0 1 6.2 2H13a1 1 0 0 1 1 1v6.8a1.2 1.2 0 0 1-1.2 1.2H11M2 7h9"/>');
  // A book (Library's books, read or waiting).
  const book = () => svg('<path d="M2.5 3.2c2-.9 3.8-.9 5.5.3v9.8c-1.7-1.2-3.5-1.2-5.5-.3z"/><path d="M13.5 3.2c-2-.9-3.8-.9-5.5.3v9.8c1.7-1.2 3.5-1.2 5.5-.3z"/>');
  // Before and after (a month, a week): chevrons. A lock (a network with a password).
  const prev = () => svg('<path d="M10 3.5 5.5 8l4.5 4.5"/>');
  const next = () => svg('<path d="M6 3.5 10.5 8 6 12.5"/>');
  const lock = () => svg('<rect x="4" y="7.5" width="8" height="6" rx="1"/><path d="M5.8 7.5V5.5a2.2 2.2 0 0 1 4.4 0v2"/>');
  // The launcher's kinds: a sum (=), something to do (an arrow), something said, an event.
  const sum = () => svg('<path d="M3.5 6h9M3.5 10h9"/>');
  const go = () => svg('<path d="M3 8h9M9 4.5 12.5 8 9 11.5"/>');
  // Leaving: a door's frame, and the way out of it.
  const logout = () => svg('<path d="M9.5 3H4.5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h5"/><path d="M7 8h7M11.5 5.5 14 8l-2.5 2.5"/>');
  // A display: a screen on its stand.
  const display = () => svg('<rect x="2" y="2.5" width="12" height="8.5" rx="1"/><path d="M6 14h4M8 11v3"/>');
  // How the machine is doing: a pulse.
  const activity = () => svg('<path d="M1.5 8.5h3l1.8-4.5 3.4 8 1.8-3.5h3"/>');
  // Health (the Health item): a heart; steps: a shoe's print, two of them.
  const heart = () => svg('<path d="M8 13.5S2.5 10 2.5 6.2A2.9 2.9 0 0 1 8 4.8a2.9 2.9 0 0 1 5.5 1.4C13.5 10 8 13.5 8 13.5z"/>');
  const steps = () => svg('<path d="M4.5 2.5c1.5 0 2 1.6 2 3.2S5.8 9 4.5 9 2.5 7.6 2.5 5.7s.5-3.2 2-3.2zM3 10.5h3l-.4 2a1.1 1.1 0 0 1-2.2 0zM11.5 5c1.5 0 2 1.6 2 3.2s-.7 3.3-2 3.3-2-1.4-2-3.3.5-3.2 2-3.2zM10 13h3"/>');
  // The gut check's ends (gutcheck.js): a loss and a win; energy low and high; mood bad and good.
  const loss = () => svg('<circle cx="8" cy="8" r="5.5"/><path d="M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4"/>');
  const trophy = () => svg('<path d="M5 2.5h6v3.5a3 3 0 0 1-6 0zM5 3.5H3a2 2 0 0 0 2 2.5M11 3.5h2a2 2 0 0 1-2 2.5M8 9v2.5M5.5 13.5h5M6.5 11.5h3"/>');
  const energyLow = () => svg('<rect x="1.5" y="5" width="11.5" height="6" rx="1.2"/><path d="M14.5 7v2"/><path d="M3.5 7v2" stroke-width="2"/>');
  const energyHigh = () => svg('<path d="M9 1.5 3.5 9h4L7 14.5 12.5 7h-4z"/>');
  // Effort's ends: a feather (light), a weight (heavy).
  const effortLight = () => svg('<path d="M13 3c-4.5 0-8 3.5-8 8v2.5M5 11h4.5M7 7.5h4M13 3c0 4.5-2.5 8-8 8"/>');
  const effortHeavy = () => svg('<path d="M5.5 5.5a2.5 2.5 0 0 1 5 0"/><path d="M4 7h8l1.2 6.5H2.8z"/>');
  const frown = () => svg('<circle cx="8" cy="8" r="6"/><path d="M5.5 11.2c1.4-1.4 3.6-1.4 5 0"/><path d="M6 6.3h.01M10 6.3h.01" stroke-width="2"/>');
  const smile = () => svg('<circle cx="8" cy="8" r="6"/><path d="M5.3 9.4c1.5 1.7 3.9 1.7 5.4 0"/><path d="M6 6.3h.01M10 6.3h.01" stroke-width="2"/>');
  const said = () => svg('<path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z"/>');
  const event = () => svg('<rect x="2" y="3" width="12" height="11" rx="1.5"/><path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3"/>');
  /** The weekly review: a week's page, ticked. */
  const review = () => svg('<rect x="2" y="3" width="12" height="11" rx="1.5"/><path d="M5.5 1.5v3M10.5 1.5v3M5.5 9.5l1.8 1.8 3.4-3.6"/>');
  // Clipboard history: a board with its clip, and a line written on it. Its
  // tiles: a pin, an eye (looked at, not copied), a bin, a page (a file), a warning.
  const clipboard = () => svg('<path d="M5.5 3H4a1 1 0 0 0-1 1v9.5a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V4a1 1 0 0 0-1-1h-1.5"/><rect x="5.5" y="1.8" width="5" height="2.4" rx=".8"/><path d="M5.5 8h5M5.5 10.8h3.4"/>');
  const brightness = (level = 100) => svg(`<circle cx="8" cy="8" r="3"/><path d="M8 5a3 3 0 0 1 0 6z" fill="currentColor" opacity="${Math.max(.15, level / 100)}"/><path d="M8 1.8v1.4M8 12.8v1.4M1.8 8h1.4M12.8 8h1.4M3.6 3.6l1 1M11.4 11.4l1 1M3.6 12.4l1-1M11.4 4.6l1-1"/>`);
  const camera = () => svg('<path d="M2.5 5.5a1 1 0 0 1 1-1h1.8l1-1.5h3.4l1 1.5h1.8a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z"/><circle cx="8" cy="8.5" r="2.3"/>');
  const pin = () => svg('<path d="M6 2.5h4M7 2.5v4L4.5 9h7L9 6.5v-4M8 9v4.5"/>');
  const eye = () => svg('<path d="M1.8 8S4 3.8 8 3.8 14.2 8 14.2 8 12 12.2 8 12.2 1.8 8 1.8 8z"/><circle cx="8" cy="8" r="2"/>');
  const trash = () => svg('<path d="M2.8 4.3h10.4M6.3 4.3V2.8h3.4v1.5M4.2 4.3l.7 9h6.2l.7-9"/>');
  const file = () => svg('<path d="M4 1.8h5l3 3v9.4H4z"/><path d="M9 1.8v3h3"/>');
  // The kinds of thing the glance and its cards name, where no icon above says them: a written page (a file with its
  // lines), a task (a box ticked), an organization (a building), a note (a sheet with its corner turned), and anything
  // else (a ring).
  const page = () => svg('<path d="M4 2h5l3 3v9H4z"/><path d="M9 2v3h3M6 8.5h4M6 11h4"/>');
  const task = () => svg('<rect x="2.5" y="2.5" width="11" height="11" rx="2"/><path d="M5.5 8.2 7.3 10l3.4-4"/>');
  const organization = () => svg('<path d="M3 14V3h6v11M9 7h4v7M2 14h12M5.2 5.5h1.6M5.2 8h1.6M5.2 10.5h1.6"/>');
  const note = () => svg('<path d="M3 3h10v7l-3 3H3z"/><path d="M13 10h-3v3"/>');
  const thing = () => svg('<circle cx="8" cy="8" r="4.5"/>');
  const warn = () => svg('<path d="M8 2.2 14.2 13H1.8z"/><path d="M8 6.5v3M8 11.3v.1"/>');
  // A timer: a stopwatch. A reminder: a clock face.
  // The news (news.js): a folded paper; and its kinds, those the rest have no icon for.
  const news = () => svg('<path d="M2 3.5h9.5v9H3.5A1.5 1.5 0 0 1 2 11zM11.5 6H14v5a1.5 1.5 0 0 1-1.5 1.5h-1M4.3 6h5M4.3 8.2h5M4.3 10.4h3"/>');
  const conflict = () => svg('<path d="M2.5 2.5 11 11M13.5 2.5 5 11M9 12.5l3.5-3.5M7 12.5 3.5 9M11.5 11.5l2 2M4.5 11.5l-2 2"/>');
  const politics = () => svg('<path d="M4.8 9.5v-7h6.4v7M2 9.5h12V14H2zM6.4 5.9l1.2 1.2 2.1-2.4"/>'); // a ballot going into its box
  const economy = () => svg('<path d="M2 12.5 6 8.2l2.7 2.5L14 4.5M10.3 4.5H14v3.7"/>');
  const justice = () => svg('<path d="M8 2.2v11.3M5 13.5h6M3 4.5h10M3 4.5 1.5 9a1.9 1.9 0 0 0 3 0zM13 4.5 11.5 9a1.9 1.9 0 0 0 3 0z"/>');
  const science = () => svg('<path d="M6 2h4M6.7 2v4L3 12.2a1.1 1.1 0 0 0 1 1.6h8a1.1 1.1 0 0 0 1-1.6L9.3 6V2M5 10h6"/>');
  const culture = () => svg('<path d="M3 3.5c3.3 1.3 6.7 1.3 10 0v4.8c0 3-2.3 5-5 5.7-2.7-.7-5-2.7-5-5.7zM5.7 7h1M9.3 7h1M5.8 10c1.4 1.1 3 1.1 4.4 0"/>');
  const minus = () => svg('<path d="M3 8h10"/>');
  // The bar's library (baritems.js): a chip, a thermometer, a disk, what comes down the network; playing, and paused.
  const chip = () => svg('<rect x="4" y="4" width="8" height="8" rx="1"/><path d="M6 1.8V4M10 1.8V4M6 12v2.2M10 12v2.2M1.8 6H4M1.8 10H4M12 6h2.2M12 10h2.2"/>');
  const thermometer = () => svg('<path d="M6.3 9.2V3.7a1.7 1.7 0 0 1 3.4 0v5.5a3 3 0 1 1-3.4 0z"/><path d="M8 6.5v5"/>');
  const disk = () => svg('<ellipse cx="8" cy="4" rx="5" ry="2"/><path d="M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4M3 8c0 1.1 2.2 2 5 2s5-.9 5-2"/>');
  const down = () => svg('<path d="M8 2.5v8.5M4.5 7.5 8 11l3.5-3.5M3.5 13.5h9"/>');
  const drop = () => svg('<path d="M8 2.2S3.8 7 3.8 10a4.2 4.2 0 0 0 8.4 0C12.2 7 8 2.2 8 2.2z"/>');
  const bolt = () => svg('<path d="M9 1.8 3.8 9H8l-1 5.2L12.2 7H8z"/>');
  const fan = () => svg('<circle cx="8" cy="8" r="1.2"/><path d="M8 6.8C6.5 5 6.8 2.2 9 2.2S10.700 5.500 8 6.800M9.200 8c1.800-1.500 4.600-1.200 4.600 1S10.500 10.700 9.200 8M8 9.200c1.500 1.800 1.200 4.600-1 4.600S5.300 10.500 8 9.200M6.800 8C5 9.500 2.200 9.200 2.200 7S5.500 5.300 6.800 8"/>');
  const playing = () => svg('<path d="M6 12V3.5l6.5-1.3v8.3"/><circle cx="4.3" cy="12" r="1.7"/><circle cx="10.8" cy="10.5" r="1.7"/>');
  const paused = () => svg('<path d="M5.5 3.5v9M10.5 3.5v9"/>');
  const timer = () => svg('<circle cx="8" cy="9" r="5"/><path d="M8 9V6.5M6.5 2.5h3M8 2.5V4"/>');
  const clock = () => svg('<circle cx="8" cy="8" r="5.5"/><path d="M8 5v3l2 1.5"/>');
  // What a toolbar does, drawn rather than said (its words are its tip).
  // Something new: the thing, with a plus at its corner.
  const newPage = () => svg('<path d="M9 14.2H4V1.8h5l3 3v3.7"/><path d="M9 1.8v3h3M12.5 10.5v4M10.5 12.5h4"/>');
  const newCanvas = () => svg('<path d="M8.5 14H3.5a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 3.5 2h9A1.5 1.5 0 0 1 14 3.5V8"/><path d="M12.5 10.5v4M10.5 12.5h4"/>');
  const newEvent = () => svg('<path d="M8.5 14H3.5a1.5 1.5 0 0 1-1.5-1.5V4.5A1.5 1.5 0 0 1 3.5 3h9A1.5 1.5 0 0 1 14 4.5V8M2 6.5h12M5.5 1.5v3M10.5 1.5v3"/><path d="M12.5 10.5v4M10.5 12.5h4"/>');
  const newPerson = () => svg('<circle cx="6.5" cy="5.5" r="2.6"/><path d="M1.8 13.5c.6-2.6 2.4-4 4.7-4 1.2 0 2.2.4 3 1M12.5 8.5v5M10 11h5"/>');
  const addFiles = () => svg('<path d="M2.5 12.5v-8h4L8 6h5.5v2.5M2.5 12.5H8"/><path d="M12 10v5M9.5 12.5h5"/>');
  // A day: the calendar with today's dot.
  const today = () => svg('<rect x="2" y="3" width="12" height="11" rx="1.5"/><path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3"/><circle cx="8" cy="10.2" r="1.3" fill="currentColor" stroke="none"/>');
  // A picture: a frame with a hill and the sun.
  const picture = () => svg('<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><circle cx="5.8" cy="6.2" r="1.2"/><path d="m2.5 12 3.8-3.8 2.4 2.4 1.8-1.8 3 3"/>');
  // Two of a kind: people looked through for one entered twice.
  const twins = () => svg('<circle cx="5.5" cy="5.5" r="2.2"/><circle cx="10.8" cy="5.5" r="2.2"/><path d="M1.5 13c.5-2.2 2-3.4 4-3.4s3.5 1.2 4 3.4M10 9.7c.3-.1.5-.1.8-.1 2 0 3.5 1.2 4 3.4"/>');
  const copy = () => svg('<rect x="5.5" y="5.5" width="8.5" height="8.5" rx="1.5"/><path d="M10.5 5.5V3.5A1.5 1.5 0 0 0 9 2H3.5A1.5 1.5 0 0 0 2 3.5V9a1.5 1.5 0 0 0 1.5 1.5h2"/>');
  // Kept: down into the tray.
  const save = () => svg('<path d="M8 2v8M4.8 7 8 10.2 11.2 7M2.5 11v2.5h11V11"/>');
  const send = () => svg('<path d="M14 2 7 9M14 2l-4.5 12L7 9 2 6.5z"/>');
  const eraser = () => svg('<path d="m9.3 2.6 4.1 4.1a1 1 0 0 1 0 1.4L8.5 13H5.2L2.6 10.4a1 1 0 0 1 0-1.4l5.3-5.3"/><path d="m5.6 6.3 4.1 4.1M8.5 13h5"/>');
  // Display settings: sliders.
  const sliders = () => svg('<path d="M2.5 4.5h11M2.5 11.5h11"/><circle cx="10" cy="4.5" r="1.6" fill="var(--paper, #fff)"/><circle cx="6" cy="11.5" r="1.6" fill="var(--paper, #fff)"/>');
  // Back to where it began: a target.
  const center = () => svg('<circle cx="8" cy="8" r="5.5"/><circle cx="8" cy="8" r="1.8"/>');
  // Everything in view: four corners about the middle.
  const fit = () => svg('<path d="M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3"/>');
  // What was written in last: a clock with the hand going back round.
  const recent = () => svg('<path d="M2.6 8A5.4 5.4 0 1 0 4.2 4.2"/><path d="M2.4 2.4v2.3h2.3M8 5v3l2 1.4"/>');
  // The page's map: a folded map (as the canvas's Map, Lucide's, is drawn), on the 16 grid.
  const map = () => svg('<path d="M2 4.2 6 2.5l4 1.7 4-1.7v9.3L10 13.5 6 11.8 2 13.5z"/><path d="M6 2.5v9.3M10 4.2v9.3"/>');
  // Typewriter mode: the line being written, in the middle and full; those round it faint.
  const typewriter = () => svg('<path d="M2.5 8h11" stroke-width="2"/><path d="M4 4.5h8M4 11.5h8" opacity=".4"/><path d="M5.5 1.8h5M5.5 14.2h5" opacity=".2"/>');
  // Talaris's mark, the feather wing (talaria.svg), in the color of what it is on: the Talaris menu's button.
  const talaris = () => '<svg class="ic" width="16" height="16" viewBox="0 0 32 32" fill="currentColor" stroke="none"><path d="M28.665 25.537c-1.966-1.094-3.116-2.962-3.232-4.673-0.619-9.164-15.889-10.357-23.662-19.509l-0 0c0.403 11.661 13.204 11.604 20.744 17.449-4.879-2.113-12.876-1.649-18.664-5.404 2.7 8.775 12.332 5.886 19.406 8.271-4.212-0.411-9.768 1.968-15.020 0.086 4.638 7.31 10.654 2.427 16.483 2.47-2.94 0.749-5.977 4.025-10.036 3.718 4.946 4.76 7.536 0.139 11.079-1.633-0.357 0.425-0.583 0.967-0.61 1.565-0.064 1.443 1.054 2.665 2.497 2.73s2.665-1.054 2.73-2.497c0.052-1.169-0.672-2.193-1.716-2.574z"/></svg>';
  return { pen, undo, backspace, enter, news, conflict, politics, economy, justice, science, culture, minus, drop, bolt, fan, chip, thermometer, disk, down, playing, paused, map, typewriter, recent, newPage, newCanvas, newEvent, newPerson, addFiles, today, picture, twins, copy, save, send, eraser, sliders, center, fit, review, talaris, sky, pin_place, windows, book, prev, next, lock, sum, go, said, event, clipboard, pin, eye, trash, file, page, task, organization, note, thing, camera, brightness, warn, timer, clock, sideList, folder, library, clip, linked, people, tasks, plus, refresh, keyboard, bell, bellOff, canvas, writing, grow, shrink, close, zen, tray, search, morgan, morganHears, wifi, ethernet, offline, bluetooth, volume, battery, mic, sun, moon, launcher, settings, power, logout, activity, display, heart, steps, loss, trophy, energyLow, energyHigh, frown, smile, effortLight, effortHeavy };
})();
