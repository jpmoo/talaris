// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Health, drawn (the core's fitness.ts, gut.ts): today's figures and the Trends graphs — shared by the bar's popup
// (popup.html) and the Health window (health.html), which each give `$`, `bridge`, `note` and `refit`, and say
// whether the part is on show (healthShown, trendsShown). Each page loads this after its own script.

"use strict";

/**
 * Health (the core's fitness.ts, through the bar's `fitness`): today's steps big; last night's sleep, its stages as a
 * bar; the resting heart rate, the latest, HRV and SpO2, each as Google worked it out; the tracker's battery and last
 * sync. Only what Google has is shown; not signed in, said, with the way to Settings.
 */
const STAGES = [["deep", "Deep", "var(--accent)"], ["rem", "REM", "color-mix(in srgb, var(--accent) 60%, var(--surface))"],
  ["light", "Light", "color-mix(in srgb, var(--accent) 30%, var(--surface))"], ["awake", "Awake", "color-mix(in srgb, var(--muted) 45%, transparent)"]];
const hhmm = (min) => `${Math.floor(min / 60)}h ${String(Math.round(min % 60)).padStart(2, "0")}m`;
const hlAt = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "");
const onEl = (id, f) => { const e = $(id); if (e) f(e); };
onEl("hl-settings", (e) => { e.onclick = () => bridge && bridge.openSettings("health"); });
// Its own window (bar.py, health_window): the popup's expand button, beside its title.
for (const id of ["hl-window", "tr-window"]) onEl(id, (e) => { e.innerHTML = Icons.grow(); e.title = "Open Health in a window of its own"; e.onclick = () => bridge && bridge.healthWindow && bridge.healthWindow(); });
// Refresh: Google read now (bar.py, read_fitness), the panel drawn again when it answers (onPanel).
onEl("hl-refresh", (btn) => btn.onclick = () => {
  if (!bridge || !bridge.fitnessNow) return;
  btn.disabled = true;
  btn.textContent = "Reading…";
  bridge.fitnessNow();
});
// The bar's `fitness` answers through the channel, as every slot does here: asked, then drawn when it comes.
function drawHealth() {
  if (bridge && bridge.fitness) bridge.fitness((text) => { let f = {}; try { f = JSON.parse(text); } catch { /* nothing to show */ } drawHealthOf(f); });
}
function drawHealthOf(f) {
  const rows = $("hl-rows");
  $("hl-dev").textContent = f.device ? [f.device.name, f.device.battery != null ? `${f.device.battery}%` : "", f.device.lastSync ? `synced ${hlAt(f.device.lastSync)}` : ""].filter(Boolean).join(" · ") : "";
  if (!f.connected || f.reading) {
    $("hl-now").replaceChildren();
    // No answer at all (the core restarting) is not "signed out"; a first reading on its way is asked again shortly.
    rows.replaceChildren(note(!("connected" in f) ? "Talaris isn't answering just now. Trying again…" : f.reading ? "Reading…" : f.error || "Not signed in to Google Health. Settings › Health signs you in."));
    refit();
    if (!("connected" in f) || f.reading) setTimeout(() => { if (healthShown()) drawHealth(); }, 3000);
    return;
  }
  const now = $("hl-now");
  now.innerHTML = `${Icons.steps()}<span class="t">${f.steps != null ? f.steps.toLocaleString() : "—"}</span><span class="s"><b>steps today</b>${f.at ? `<span>as of ${hlAt(new Date(f.at).toISOString())}</span>` : ""}</span>`;
  const row = (what, value, more = "") => {
    const r = document.createElement("div");
    r.className = "hl-row";
    r.innerHTML = `<span class="what"></span><span class="v"></span>`;
    r.firstChild.textContent = what;
    r.lastChild.textContent = value;
    if (more) { const m = document.createElement("small"); m.textContent = more; r.lastChild.append(m); }
    return r;
  };
  const out = [];
  if (f.sleep) {
    const s = f.sleep, r = row("Sleep", hhmm(s.asleep), `${hlAt(s.start)}–${hlAt(s.end)}`);
    const total = STAGES.reduce((n, [k]) => n + (s.stages[k] || 0), 0);
    if (total) {
      const bar = document.createElement("div");
      bar.className = "hl-stages";
      const key = document.createElement("div");
      key.className = "hl-key";
      for (const [k, label, color] of STAGES) {
        if (!s.stages[k]) continue;
        const seg = document.createElement("span");
        seg.style.cssText = `width:${(100 * s.stages[k]) / total}%;background:${color}`;
        bar.append(seg);
        const item = document.createElement("span");
        item.innerHTML = `<i style="background:${color}"></i>`;
        item.append(`${label} ${hhmm(s.stages[k])}`);
        key.append(item);
      }
      r.append(bar, key);
    }
    out.push(r);
  }
  if (f.restingHeartRate != null) out.push(row("Resting heart rate", `${Math.round(f.restingHeartRate)}`, "bpm"));
  if (f.heartRate) out.push(row("Heart rate", `${Math.round(f.heartRate.bpm)}`, `bpm at ${hlAt(f.heartRate.at)}`));
  if (f.hrv != null) out.push(row("Heart rate variability", `${Math.round(f.hrv)}`, "ms"));
  if (f.spo2 != null) out.push(row("Blood oxygen", `${f.spo2}`, "%"));
  rows.replaceChildren(...(out.length ? out : [note("Nothing yet today")]));
  refit();
}

/**
 * Trends (the Health popup's): each measure a small chart of its own scale, one under the other, sharing the days —
 * never two scales on one axis. A week, a month, three months or a year; the measures shown chosen as chips and kept.
 * A day with nothing is a break in the line (a day alone between breaks, a dot). Hovering reads every chart at that day.
 */
const Trends = (() => {
  const METRICS = [
    { key: "sleep", name: "Sleep", of: (d) => (d.asleep != null ? d.asleep / 60 : null), fmt: (v) => `${v.toFixed(1)} h` },
    { key: "steps", name: "Steps", of: (d) => d.steps ?? null, fmt: (v) => Math.round(v).toLocaleString() },
    { key: "rhr", name: "Resting HR", of: (d) => d.restingHeartRate ?? null, fmt: (v) => `${Math.round(v)} bpm` },
    { key: "hrv", name: "HRV", of: (d) => d.hrv ?? null, fmt: (v) => `${Math.round(v)} ms` },
    { key: "spo2", name: "Blood O₂", of: (d) => d.spo2 ?? null, fmt: (v) => `${v}%` },
    { key: "outcome", name: "The day", of: (d) => (d.gut && d.gut.outcome != null ? d.gut.outcome : null), fmt: (v) => ["Loss", "Draw", "Win"][v + 1], fixed: [-1, 1], ends: ["Loss", "Win"] },
    { key: "energy", name: "Energy", of: (d) => (d.gut && d.gut.energy != null ? d.gut.energy : null), fmt: (v) => `${v}/4`, fixed: [1, 4], ends: ["Low", "High"] },
    { key: "mood", name: "Mood", of: (d) => (d.gut && d.gut.mood != null ? d.gut.mood : null), fmt: (v) => `${v}/4`, fixed: [1, 4], ends: ["Bad", "Good"] },
  ];
  const RANGES = [["7", "Week"], ["30", "Month"], ["91", "3 months"], ["365", "Year"]];
  const kept = (k, d) => { try { return JSON.parse(localStorage.getItem(`trends:${k}`)) ?? d; } catch { return d; } };
  let range = kept("range", "30"), shown = kept("shown", ["sleep", "steps", "mood", "energy", "outcome"]), days = [], data = {};
  const pad = (n) => String(n).padStart(2, "0");
  const dayOf = (t) => `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
  const NS = "http://www.w3.org/2000/svg";
  const mk = (tag, attrs = {}, text) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (text != null) e.textContent = text; return e; };

  onEl("tr-back", (e) => { e.innerHTML = Icons.prev(); e.onclick = () => bridge && bridge.healthBack(); });
  onEl("hl-trends", (e) => { e.onclick = () => bridge && bridge.trendsOpen && bridge.trendsOpen(); });

  function controls() {
    const seg = $("tr-range");
    seg.replaceChildren(...RANGES.map(([v, label]) => { const b = document.createElement("button"); b.textContent = label; b.className = v === range ? "on" : "";
      b.onclick = () => { range = v; localStorage.setItem("trends:range", JSON.stringify(v)); open(); }; return b; }));
    $("tr-metrics").replaceChildren(...METRICS.map((m) => { const b = document.createElement("button"); b.textContent = m.name; b.className = shown.includes(m.key) ? "on" : "";
      b.setAttribute("aria-pressed", String(shown.includes(m.key)));
      b.onclick = () => { shown = shown.includes(m.key) ? shown.filter((k) => k !== m.key) : METRICS.map((x) => x.key).filter((k) => k === m.key || shown.includes(k));
        localStorage.setItem("trends:shown", JSON.stringify(shown)); controls(); plot(); }; return b; }));
  }

  function open() {
    controls();
    const n = Number(range), end = new Date();
    days = Array.from({ length: n }, (_, i) => dayOf(new Date(end.getFullYear(), end.getMonth(), end.getDate() - (n - 1 - i))));
    $("tr-read").textContent = "";
    if (!bridge || !bridge.healthDays) return;
    bridge.healthDays(days[0], days[days.length - 1], (text) => { try { data = JSON.parse(text) || {}; } catch { data = {}; } plot(); });
  }

  function plot() {
    const host = $("tr-plot");
    const rows = METRICS.filter((m) => shown.includes(m.key));
    if (!rows.length) { host.replaceChildren(note("Choose a measure above")); return; }
    const W = Math.max(300, host.clientWidth - 12), H = Math.max(120, host.clientHeight - 6);
    const L = 96, R = 10, rowH = H / rows.length, inner = (y0) => [y0 + 18, y0 + rowH - 8];
    const x = (i) => L + (days.length === 1 ? 0 : (i * (W - L - R)) / (days.length - 1));
    const svg = mk("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `Trends over the last ${days.length} days` });
    const series = rows.map((m, r) => {
      const vals = days.map((d) => (data[d] ? m.of(data[d]) : null));
      const have = vals.filter((v) => v != null);
      let [lo, hi] = m.fixed || [Math.min(...have), Math.max(...have)];
      if (!m.fixed && have.length) { const padY = (hi - lo) * 0.1 || Math.abs(hi) * 0.05 || 1; lo -= padY; hi += padY; }
      const [top, bottom] = inner(r * rowH);
      const y = (v) => bottom - ((v - lo) / (hi - lo || 1)) * (bottom - top);
      svg.append(mk("text", { x: 4, y: r * rowH + 13, class: "name" }, m.name));
      svg.append(mk("line", { x1: L, x2: W - R, y1: bottom, y2: bottom, class: "grid" }));
      if (!have.length) { svg.append(mk("text", { x: L, y: (top + bottom) / 2 + 4, class: "tick" }, "Nothing in these days")); return { m, vals, y }; }
      // Its scale, said at its two ends: the measure's own range, or the gauge's ends.
      const [a, b] = m.ends || [m.fmt(m.fixed ? m.fixed[0] : Math.min(...have)), m.fmt(m.fixed ? m.fixed[1] : Math.max(...have))];
      svg.append(mk("text", { x: L - 6, y: m.fixed ? y(m.fixed[1]) + 4 : y(Math.max(...have)) + 4, class: "tick", "text-anchor": "end" }, b));
      svg.append(mk("text", { x: L - 6, y: m.fixed ? y(m.fixed[0]) + 4 : y(Math.min(...have)) + 4, class: "tick", "text-anchor": "end" }, a));
      // The line, broken where a day has nothing; a day alone, a dot.
      let d = "", run = 0;
      vals.forEach((v, i) => {
        if (v == null) { run = 0; return; }
        d += `${run ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
        const alone = (i === 0 || vals[i - 1] == null) && (i === vals.length - 1 || vals[i + 1] == null);
        if (alone) svg.append(mk("circle", { cx: x(i), cy: y(v), r: 2.5, class: "dot" }));
        run++;
      });
      if (d) svg.append(mk("path", { d, class: "line" }));
      return { m, vals, y };
    });
    // The days along the bottom: first, middle and last.
    for (const i of [0, Math.floor((days.length - 1) / 2), days.length - 1]) {
      const t = new Date(`${days[i]}T12:00`);
      svg.append(mk("text", { x: x(i), y: H - 1, class: "tick", "text-anchor": i === 0 ? "start" : i === days.length - 1 ? "end" : "middle" },
        t.toLocaleDateString([], { month: "short", day: "numeric" })));
    }
    // Hover: a line down every chart at the day nearest, its values read out above.
    const cross = mk("line", { y1: 0, y2: H - 12, class: "cross", visibility: "hidden" });
    const marks = series.map(() => mk("circle", { r: 4, class: "here", visibility: "hidden" }));
    const hit = mk("rect", { x: L, y: 0, width: W - L - R, height: H, fill: "transparent" });
    svg.append(cross, ...marks, hit);
    const read = (e) => {
      const box = svg.getBoundingClientRect(), px = ((e.clientX - box.left) / box.width) * W;
      const i = Math.max(0, Math.min(days.length - 1, Math.round(((px - L) / (W - L - R)) * (days.length - 1))));
      cross.setAttribute("x1", x(i)); cross.setAttribute("x2", x(i)); cross.setAttribute("visibility", "visible");
      series.forEach((s, k) => { const v = s.vals[i]; marks[k].setAttribute("visibility", v == null ? "hidden" : "visible"); if (v != null) { marks[k].setAttribute("cx", x(i)); marks[k].setAttribute("cy", s.y(v)); } });
      const t = new Date(`${days[i]}T12:00`), out = $("tr-read");
      out.replaceChildren(Object.assign(document.createElement("b"), { textContent: t.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }) }),
        ...series.map((s) => { const v = s.vals[i]; const sp = document.createElement("span"); sp.className = v == null ? "muted" : ""; sp.textContent = ` · ${s.m.name} ${v == null ? "—" : s.m.fmt(v)}`; return sp; }));
    };
    hit.addEventListener("pointermove", read);
    hit.addEventListener("pointerdown", read);
    hit.addEventListener("pointerleave", () => { cross.setAttribute("visibility", "hidden"); marks.forEach((m) => m.setAttribute("visibility", "hidden")); });
    host.replaceChildren(svg);
  }
  addEventListener("resize", () => { if (trendsShown()) plot(); });
  return { open };
})();

