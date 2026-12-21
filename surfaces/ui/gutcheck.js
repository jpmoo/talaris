// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Gut check (the core's gut.ts): how a day went, said on its daily page — a loss, a draw or a win; energy, low to
// high, in four; mood, bad to good, in four; and effort, the day's demand, light to heavy in five, which the calendar
// suggests (scores.ts) and you confirm or change. Each a row of stops between its two ends, an icon and a word at
// each; a stop pressed is said at once (PUT /gut/<day>), pressed again it is taken back. Saying it never makes the page
// itself: an empty day stays empty. Arrow keys move along a row. The rows fold under a header that says how many are
// still to say, open or folded as you left them.
//
//   GutCheck.draw(host, "2026-12-16", core)   — core(method, path, body) → Promise, as each page has one.

"use strict";

const GutCheck = (() => {
  const ROWS = [
    { key: "outcome", name: "Win/loss", values: [-1, 0, 1], ends: [["loss", "Loss"], ["trophy", "Win"]], words: ["Loss", "Draw", "Win"] },
    { key: "energy", name: "Energy", values: [1, 2, 3, 4], ends: [["energyLow", "Low"], ["energyHigh", "High"]], words: ["Low", "Fair", "Good", "High"] },
    { key: "mood", name: "Mood", values: [1, 2, 3, 4], ends: [["frown", "Bad"], ["smile", "Great"]], words: ["Bad", "Not great", "Good", "Great"] },
    { key: "effort", name: "Effort", values: [1, 2, 3, 4, 5], ends: [["effortLight", "Light"], ["effortHeavy", "Heavy"]], words: ["Light", "Easy", "Steady", "Busy", "Heavy"], guessed: true },
  ];
  const FOLD = "gutcheck:folded";

  let styled = false;
  function style() {
    if (styled) return;
    styled = true;
    const s = document.createElement("style");
    s.textContent = `
.gut { display: flex; flex-direction: column; gap: 6px; padding: 6px 14px 10px; margin: 0 0 6px; border-bottom: 1px solid color-mix(in srgb, var(--line) 60%, transparent); }
.gut .gut-head { display: flex; align-items: center; gap: 8px; width: 100%; padding: 2px 0; background: transparent !important; border: 0 !important; box-shadow: none !important; border-radius: 0; font: inherit; color: var(--muted); cursor: pointer; text-align: left; }
.gut .gut-head .t { letter-spacing: 1px; text-transform: uppercase; font-size: var(--t-xs); }
.gut .gut-head .n { font-size: var(--t-xs); padding: 1px 7px; border-radius: 9px; background: var(--accent-wash); color: var(--accent-text); }
.gut .gut-head .n.done { background: none; color: var(--muted); padding: 0; }
.gut .gut-head .caret { margin-left: auto; transition: transform .15s; }
.gut.folded .gut-head .caret { transform: rotate(-90deg); }
.gut.folded .gut-row, .gut.folded .gut-said { display: none; }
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
.gut .gut-stop.guess { border: 2px dashed var(--accent); }
.gut .gut-track:focus-visible { box-shadow: 0 0 0 2px var(--accent-wash); border-radius: 11px; }
.gut .gut-said { display: flex; align-items: center; gap: 8px; margin: -2px 0 0 144px; color: var(--muted); font-size: var(--t-xs); }
.gut .gut-said button { font: inherit; font-size: var(--t-xs); padding: 1px 8px; border-radius: 9px; border: 1px solid var(--accent); background: none; color: var(--accent-text); cursor: pointer; }
`;
    document.head.append(s);
  }

  const hm = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`);

  /** The gauges for one day, into `host` (emptied first). */
  async function draw(host, day, core) {
    style();
    host.classList.add("gut");
    host.dataset.day = day;
    let now = {}, guess = null;
    try {
      const got = (await core("GET", `/health/days?from=${day}&to=${day}`))[day] || {};
      now = got.gut || {};
      guess = got.effortGuess || null;
    } catch {
      try { now = (await core("GET", `/gut?from=${day}&to=${day}`))[day] || {}; } catch { /* drawn unset */ }
    }
    if (host.dataset.day !== day) return; // another day asked for meanwhile
    const icon = (name) => { const s = document.createElement("span"); s.innerHTML = Icons[name] ? Icons[name]() : ""; return s.firstChild || s; };

    // The header: what is still to say, pressed to fold or open the rows (kept as you left it).
    const head = document.createElement("button");
    head.className = "gut-head";
    const title = Object.assign(document.createElement("span"), { className: "t", textContent: "Measures" });
    const count = Object.assign(document.createElement("span"), { className: "n" });
    const caret = Object.assign(document.createElement("span"), { className: "caret" });
    caret.innerHTML = Icons.next ? Icons.next() : "›";
    caret.style.transform = "";
    head.append(title, count, caret);
    const folded = () => localStorage.getItem(FOLD) === "1";
    const fold = (on) => { localStorage.setItem(FOLD, on ? "1" : "0"); host.classList.toggle("folded", on); caret.style.transform = on ? "rotate(0deg)" : "rotate(90deg)"; head.setAttribute("aria-expanded", String(!on)); };
    head.onclick = () => fold(!folded());
    const paintCount = () => {
      const left = ROWS.filter((r) => now[r.key] == null).length;
      count.textContent = left ? `${left} to fill` : "All in";
      count.classList.toggle("done", !left);
      head.title = left ? `${ROWS.filter((r) => now[r.key] == null).map((r) => r.name).join(", ")} still to say` : "Every measure is in";
    };

    let said = null;
    const rows = ROWS.map((r) => {
      const track = document.createElement("div");
      track.className = "gut-track";
      track.tabIndex = 0;
      track.setAttribute("role", "slider");
      track.setAttribute("aria-label", r.name);
      const stops = r.values.map((v, i) => {
        const b = document.createElement("button");
        b.className = "gut-stop";
        b.title = r.words[i];
        b.onclick = () => set(r, now[r.key] === v ? null : v);
        return b;
      });
      track.append(...stops);
      track.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        const at = r.values.indexOf(now[r.key] ?? (r.guessed && guess ? guess.value : undefined));
        const next = at < 0 ? (e.key === "ArrowRight" ? 0 : r.values.length - 1) : Math.max(0, Math.min(r.values.length - 1, at + (e.key === "ArrowRight" ? 1 : -1)));
        set(r, r.values[next]);
      });
      const end = (side) => { const [ic, word] = r.ends[side]; const e = document.createElement("span"); e.className = `gut-end${side ? " right" : ""}`;
        if (side) e.append(word, icon(ic)); else e.append(icon(ic), word); return e; };
      const name = Object.assign(document.createElement("span"), { className: "gut-name", textContent: r.name });
      const row = document.createElement("div");
      row.className = "gut-row";
      row.append(name, end(0), track, end(1));
      r.paint = () => {
        const shown = now[r.key] ?? null, guessAt = r.guessed && shown == null && guess ? guess.value : null;
        stops.forEach((b, i) => { b.classList.toggle("on", shown === r.values[i]); b.classList.toggle("guess", guessAt === r.values[i]); });
        track.setAttribute("aria-valuetext", shown == null ? (guessAt ? `Suggested: ${r.words[r.values.indexOf(guessAt)]}` : "Not said") : r.words[r.values.indexOf(shown)]);
      };
      return row;
    });
    // Under Effort: what the calendar's suggestion is from, and its confirm — gone once effort is said.
    const effortRow = ROWS.find((r) => r.guessed);
    said = document.createElement("div");
    said.className = "gut-said";
    const paintSaid = () => {
      const open = now.effort == null && guess;
      said.hidden = !open;
      if (!open) return;
      const why = guess.away ? `Away (${guess.away})` : `${hm(guess.busyMinutes)} busy, ${guess.events} event${guess.events === 1 ? "" : "s"}`;
      const ok = Object.assign(document.createElement("button"), { textContent: `Confirm ${effortRow.words[guess.value - 1]}`, title: "The calendar's suggestion is right" });
      ok.onclick = () => set(effortRow, guess.value);
      said.replaceChildren(Object.assign(document.createElement("span"), { textContent: `Suggested from your calendar: ${why}` }), ok);
    };
    async function set(r, v) {
      const was = now[r.key];
      now = { ...now, [r.key]: v === null ? undefined : v };
      paint();
      try { now = { ...(await core("PUT", `/gut/${day}`, { [r.key]: v })) }; paint(); host.dispatchEvent(new CustomEvent("gut-said", { bubbles: true, detail: { day } })); }
      catch { now = { ...now, [r.key]: was }; paint(); }
    }
    const paint = () => { for (const r of ROWS) r.paint(); paintSaid(); paintCount(); };
    paint();
    const at = ROWS.indexOf(effortRow);
    host.replaceChildren(head, ...rows.slice(0, at + 1), said, ...rows.slice(at + 1));
    fold(folded());
  }

  return { draw, ROWS };
})();
