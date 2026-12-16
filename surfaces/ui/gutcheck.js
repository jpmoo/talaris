// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Gut check (the core's gut.ts): how a day went, said on its daily page — a loss, a draw or a win; energy, low to
// high, in four; mood, bad to good, in four. Each a row of stops between its two ends, an icon and a word at each;
// a stop pressed is said at once (PUT /gut/<day>), pressed again it is taken back. Saying it never makes the page
// itself: an empty day stays empty. Arrow keys move along a row.
//
//   GutCheck.draw(host, "2026-12-16", core)   — core(method, path, body) → Promise, as each page has one.

"use strict";

const GutCheck = (() => {
  const ROWS = [
    { key: "outcome", name: "The day", values: [-1, 0, 1], ends: [["loss", "Loss"], ["trophy", "Win"]], words: ["Loss", "Draw", "Win"] },
    { key: "energy", name: "Energy", values: [1, 2, 3, 4], ends: [["energyLow", "Low"], ["energyHigh", "High"]], words: ["Low", "Lowish", "Good", "High"] },
    { key: "mood", name: "Mood", values: [1, 2, 3, 4], ends: [["frown", "Bad"], ["smile", "Good"]], words: ["Bad", "Low", "Good", "Great"] },
  ];

  let styled = false;
  function style() {
    if (styled) return;
    styled = true;
    const s = document.createElement("style");
    s.textContent = `
.gut { display: flex; flex-direction: column; gap: 6px; padding: 10px 14px 12px; margin: 0 0 6px; border-bottom: 1px solid color-mix(in srgb, var(--line) 60%, transparent); }
.gut .gut-row { display: grid; grid-template-columns: 64px 64px 1fr 64px; align-items: center; gap: 8px; font-size: var(--t-sm); }
.gut .gut-name { color: var(--muted); letter-spacing: 1px; text-transform: uppercase; font-size: var(--t-xs); }
.gut .gut-end { display: flex; align-items: center; gap: 5px; color: var(--muted); white-space: nowrap; }
.gut .gut-end.right { justify-content: flex-end; }
.gut .gut-end .ic { width: 15px; height: 15px; }
.gut .gut-track { position: relative; display: flex; justify-content: space-between; align-items: center; height: 22px; outline: none; }
.gut .gut-track::before { content: ""; position: absolute; left: 7px; right: 7px; top: 50%; height: 2px; margin-top: -1px; background: color-mix(in srgb, var(--muted) 35%, transparent); border-radius: 1px; }
.gut .gut-stop { position: relative; width: 14px; height: 14px; padding: 0; border-radius: 50%; border: 1.5px solid color-mix(in srgb, var(--muted) 70%, transparent); background: var(--surface); cursor: pointer; }
.gut .gut-stop:hover { border-color: var(--accent); }
.gut .gut-stop.on { background: var(--accent); border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-wash); }
.gut .gut-track:focus-visible .gut-stop.on, .gut .gut-track:focus-visible { box-shadow: 0 0 0 2px var(--accent-wash); border-radius: 11px; }
.gut .gut-said { grid-column: 3; text-align: center; color: var(--muted); font-size: var(--t-xs); height: 0; overflow: visible; position: relative; top: -4px; }
`;
    document.head.append(s);
  }

  /** The gauges for one day, into `host` (emptied first). */
  async function draw(host, day, core) {
    style();
    host.classList.add("gut");
    host.dataset.day = day;
    let now = {};
    try { now = (await core("GET", `/gut?from=${day}&to=${day}`))[day] || {}; } catch { /* drawn unset */ }
    if (host.dataset.day !== day) return; // another day asked for meanwhile
    const icon = (name) => { const s = document.createElement("span"); s.innerHTML = Icons[name] ? Icons[name]() : ""; return s.firstChild || s; };
    const rows = ROWS.map((r) => {
      const track = document.createElement("div");
      track.className = "gut-track";
      track.tabIndex = 0;
      track.setAttribute("role", "slider");
      track.setAttribute("aria-label", r.name);
      const stops = r.values.map((v, i) => {
        const b = document.createElement("button");
        b.className = "gut-stop" + (now[r.key] === v ? " on" : "");
        b.title = r.words[i];
        b.onclick = () => set(r, now[r.key] === v ? null : v);
        return b;
      });
      track.append(...stops);
      track.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        const at = r.values.indexOf(now[r.key]);
        const next = at < 0 ? (e.key === "ArrowRight" ? 0 : r.values.length - 1) : Math.max(0, Math.min(r.values.length - 1, at + (e.key === "ArrowRight" ? 1 : -1)));
        set(r, r.values[next]);
      });
      const end = (side) => { const [ic, word] = r.ends[side]; const e = document.createElement("span"); e.className = `gut-end${side ? " right" : ""}`;
        if (side) e.append(word, icon(ic)); else e.append(icon(ic), word); return e; };
      const name = document.createElement("span");
      name.className = "gut-name";
      name.textContent = r.name;
      const row = document.createElement("div");
      row.className = "gut-row";
      row.append(name, end(0), track, end(1));
      r.paint = () => { stops.forEach((b, i) => b.classList.toggle("on", now[r.key] === r.values[i])); track.setAttribute("aria-valuetext", now[r.key] == null ? "Not said" : r.words[r.values.indexOf(now[r.key])]); };
      r.paint();
      return row;
    });
    async function set(r, v) {
      const was = now[r.key];
      now = { ...now, [r.key]: v === null ? undefined : v };
      r.paint();
      try { now = { ...(await core("PUT", `/gut/${day}`, { [r.key]: v })) }; r.paint(); }
      catch { now = { ...now, [r.key]: was }; r.paint(); }
    }
    host.replaceChildren(...rows);
  }

  return { draw, ROWS };
})();
