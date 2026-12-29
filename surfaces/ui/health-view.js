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
// What a night usually holds, for an adult: 7 to 9 hours asleep (the sleep medicine societies' guidance), and each
// stage's share of the night as Fitbit gives its typical ranges — said beside the night's own, low or high, in words.
// With a birth year (Settings › Health), by age instead (rangesFor): over 65 the guidance is 7 to 8 hours; deep sleep's
// share falls with the years and light sleep and waking take its place; the step count where the benefit levels off is
// lower past 60 (the 2022 Lancet meta-analysis: about 6,000–8,000 against 8,000–10,000). Women keep a little more deep
// sleep from middle age on. No age: the general ranges.
const SLEEP_RANGE = [7 * 60, 9 * 60];
const STAGE_RANGE = { awake: [10, 15], light: [50, 60], deep: [10, 25], rem: [20, 25] };
function rangesFor(profile) {
  const age = profile && profile.birthYear ? new Date().getFullYear() - profile.birthYear : null;
  if (age == null) return { sleep: SLEEP_RANGE, stages: STAGE_RANGE, steps: 8000, whose: "" };
  const female = profile.sex === "female", more = (r) => (female ? [r[0] + 2, r[1] + 2] : r);
  const stages = age < 40 ? { awake: [5, 15], light: [45, 60], deep: [15, 25], rem: [20, 25] }
    : age < 60 ? { awake: [8, 15], light: [50, 60], deep: more([10, 20]), rem: [18, 25] }
    : { awake: [10, 20], light: [50, 65], deep: more([5, 15]), rem: [15, 25] };
  return { sleep: age < 18 ? [8 * 60, 10 * 60] : age >= 65 ? [7 * 60, 8 * 60] : SLEEP_RANGE, stages,
    steps: age >= 60 ? 7000 : 9000, whose: " for your age" };
}
// The rest, as health guidance has them: a resting heart rate of 60–100 bpm, blood oxygen of 95–100%, and a day's
// steps against a goal of 8,000 (where the benefit mostly levels off). HRV has no range that holds across people: it is
// said against the person's own usual alone, as resting heart rate is too, once there are USUAL_DAYS of them.
const RHR_RANGE = [60, 100], SPO2_RANGE = [95, 100], USUAL_DAYS = 5;
const median = (xs) => { const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const against = (v, [lo, hi]) => (v < lo ? "low" : v > hi ? "high" : "");
const hhmm = (min) => `${Math.floor(min / 60)}h ${String(Math.round(min % 60)).padStart(2, "0")}m`;
const hlAt = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "");
// Today's steps hour by hour under the count: a bar an hour, midnight to midnight, the hour now ringed; each bar's tip its
// hour and its steps. Nothing when Google gave no hours (a day before they were kept, or not read).
function stepHours(now, hourNow, hours) {
  let box = $("hl-stephours");
  if (!box) { box = document.createElement("div"); box.id = "hl-stephours"; box.className = "hl-stephours"; box.setAttribute("data-tips-small", ""); now.after(box); }
  box.replaceChildren();
  box.hidden = !(hours && hours.length === 24);
  if (box.hidden) return;
  const top = Math.max(...hours, 1), bars = document.createElement("div");
  bars.className = "bars";
  for (const [h, n] of hours.entries()) {
    const b = document.createElement("span");
    b.className = h === hourNow ? "now" : h > (hourNow ?? 24) ? "later" : "";
    b.style.setProperty("--h", `${(100 * n) / top}%`);
    b.title = `${new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: "numeric" })}: ${n.toLocaleString()} steps`;
    bars.append(b);
  }
  const marks = document.createElement("div");
  marks.className = "marks";
  for (const h of [0, 6, 12, 18]) {
    const m = document.createElement("span");
    m.style.left = `${(100 * h) / 24}%`;
    m.textContent = new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: "numeric" });
    marks.append(m);
  }
  box.append(bars, marks);
}

// The night hour by hour: a band a stage, Awake on top and Deep at the bottom, each stretch drawn in its band where it
// fell, in the stages' own colors; the short awakenings Google lists apart as ticks along the top; the hours beneath.
// A stretch's tip says its stage and its times (pagetips.js reads `title`).
const NIGHT_ROWS = ["awake", "rem", "light", "deep"];
function nightChart(s) {
  const t0 = Date.parse(s.timeline[0].start), t1 = Math.max(...s.timeline.map((x) => Date.parse(x.end)));
  const span = Math.max(t1 - t0, 1), at = (t) => `${(100 * (t - t0)) / span}%`, wide = (a, b) => `${(100 * (b - a)) / span}%`;
  const box = document.createElement("div");
  box.className = "hl-night";
  const plot = document.createElement("div");
  plot.className = "hl-night-plot";
  for (const [i, k] of NIGHT_ROWS.entries()) {
    const [, label, color] = STAGES.find(([key]) => key === k);
    const lane = document.createElement("div");
    lane.className = "hl-lane";
    lane.style.top = `${i * 25}%`;
    const name = document.createElement("span");
    name.className = "hl-lane-name";
    name.textContent = label;
    box.append(name);
    name.style.top = `${i * 16 - 2}px`;
    for (const x of s.timeline.filter((x) => x.stage === k)) {
      const a = Date.parse(x.start), b = Date.parse(x.end), seg = document.createElement("span");
      seg.style.cssText = `left:${at(a)};width:${wide(a, b)};background:${color}`;
      seg.title = `${label}, ${hlAt(x.start)} – ${hlAt(x.end)} (${hhmm(Math.round((b - a) / 60000))})`;
      lane.append(seg);
    }
    plot.append(lane);
  }
  for (const w of s.wakes || []) {
    const a = Date.parse(w.start), b = Date.parse(w.end), tick = document.createElement("i");
    tick.className = "hl-wake";
    tick.style.left = at((a + b) / 2);
    tick.title = `Stirred, ${hlAt(w.start)}${b - a > 60000 ? ` – ${hlAt(w.end)}` : ""}`;
    plot.append(tick);
  }
  const hours = document.createElement("div");
  hours.className = "hl-hours";
  const first = new Date(t0); first.setMinutes(0, 0, 0);
  // At most five hours named, so they never run together in the popup's narrow column; the dashed line each hour still.
  const step = Math.max(1, Math.ceil(span / 3600000 / 5));
  for (let h = first.getTime() + 3600000, n = 0; h < t1; h += 3600000, n++) {
    if (n % step === 0) {
      const mark = document.createElement("span");
      mark.style.left = at(h);
      mark.textContent = new Date(h).toLocaleTimeString([], { hour: "numeric" });
      hours.append(mark);
    }
    const line = document.createElement("b");
    line.className = "hl-hourline";
    line.style.left = at(h);
    plot.append(line);
  }
  box.append(plot, hours);
  return box;
}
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
// The day shown: null is today (Google's, live); a past day is drawn from what the core keeps of it (healthDays), as
// near to today's look as what is kept allows: no live heart rate, no tracker line.
let hlDay = null, hlLast = {};
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const dayDate = (k) => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d); };
function drawHealth() {
  if (hlDay && bridge && bridge.healthDays) {
    bridge.healthDays(hlDay, hlDay, (text) => {
      let d = {};
      try { d = (JSON.parse(text) || {})[hlDay] || {}; } catch { /* none */ }
      const sleep = d.asleep != null ? { start: d.night?.start || "", end: d.night?.end || "", asleep: d.asleep, inBed: d.inBed, stages: d.stages || {}, timeline: d.night?.timeline, wakes: d.night?.wakes } : null;
      drawHealthOf({ connected: true, past: true, profile: hlLast.profile, steps: d.steps ?? null, stepsByHour: d.stepsByHour, sleep, restingHeartRate: d.restingHeartRate ?? null,
        hrv: d.hrv || null, spo2: d.spo2 ?? null, sleepQuality: d.sleepQuality != null && d.sleepParts ? { score: d.sleepQuality, parts: d.sleepParts } : null });
    });
    return;
  }
  if (bridge && bridge.fitness) bridge.fitness((text) => { let f = {}; try { f = JSON.parse(text); } catch { /* nothing to show */ } if (f.connected) hlLast = f; drawHealthOf(f); });
}
// Back and on a day at a time, and Today to come home; above the figures, in the popup and the window alike.
function dayNav() {
  let nav = $("hl-daynav");
  if (!nav) {
    nav = document.createElement("div");
    nav.id = "hl-daynav";
    nav.className = "hl-daynav";
    // Today before the day after, so that arrow keeps the right edge, under the popup's expand button.
    nav.innerHTML = `<button class="icon-btn" data-go="-1" title="The day before"></button><span class="hl-dayname"></span><button class="t-btn small" data-go="0">Today</button><button class="icon-btn" data-go="1" title="The day after"></button>`;
    nav.querySelector('[data-go="-1"]').innerHTML = Icons.prev();
    nav.querySelector('[data-go="1"]').innerHTML = Icons.next();
    nav.onclick = (e) => {
      const go = e.target.closest("button")?.dataset.go;
      if (go == null) return;
      const today = dayKey(new Date());
      if (go === "0") hlDay = null;
      else {
        const t = dayDate(hlDay || today); t.setDate(t.getDate() + Number(go));
        const k = dayKey(t);
        hlDay = k >= today ? null : k;
      }
      drawHealth();
    };
    $("hl-now").before(nav);
  }
  const shown = hlDay ? dayDate(hlDay) : new Date();
  nav.querySelector(".hl-dayname").textContent = hlDay ? shown.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }) : "Today";
  nav.querySelector('[data-go="1"]').disabled = !hlDay;
  nav.querySelector('[data-go="0"]').hidden = !hlDay;
}
// The day a first reading was waited for: once a day, so one that fails is not asked for over and over.
let hlAgain = "";
function drawHealthOf(f) {
  const rows = $("hl-rows");
  dayNav();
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
  // Steps against the day's goal: what is left, not "low", since the day is not over.
  const R = rangesFor(f.profile), STEPS_GOAL = R.steps;
  const goal = f.steps == null ? "" : f.steps >= STEPS_GOAL ? `goal of ${STEPS_GOAL.toLocaleString()} met` : `${(STEPS_GOAL - f.steps).toLocaleString()} to go to ${STEPS_GOAL.toLocaleString()}`;
  // Green at or over the goal, yellow under it: today's too, as it stands so far.
  // A past day is over: its steps met the goal or fell short of it, said so, and colored so (green, or yellow short).
  const said = f.past ? (f.steps == null ? "" : f.steps >= STEPS_GOAL ? `goal of ${STEPS_GOAL.toLocaleString()} met` : `${(STEPS_GOAL - f.steps).toLocaleString()} short of ${STEPS_GOAL.toLocaleString()}`) : goal;
  // Headed as Sleep and Vitals are: its icon and name, and on the right the count of the goal — green at it or over,
  // yellow from half of it, red under half; the words under it say how far, so it never rides on the color alone.
  const band = f.steps == null ? "" : f.steps >= STEPS_GOAL ? "good" : f.steps >= STEPS_GOAL / 2 ? "fair" : "poor";
  now.classList.add("hl-steps");
  now.innerHTML = `<div class="hl-sec">${Icons.steps()}<span class="n">Steps</span><span class="hl-score ${band}"><b></b><small></small></span></div>`;
  now.querySelector(".hl-score b").textContent = f.steps != null ? f.steps.toLocaleString() : "—";
  now.querySelector(".hl-score small").textContent = `/ ${STEPS_GOAL.toLocaleString()}`;
  // Last read on an earlier day (the machine that reads Google asleep since): said with its day, or an evening's time
  // reads as today's.
  const under = f.readOn && !f.past ? `not read yet today · last read ${Kit.dayName(f.at)} ${hlAt(new Date(f.at).toISOString())}`
    : [said, f.at && !f.past ? `as of ${hlAt(new Date(f.at).toISOString())}` : ""].filter(Boolean).join(" · ");
  // This machine reads Google itself, and is reading now (fitness.ts): looked at again once it should have, not in two minutes.
  if (f.readOn && !f.by && hlAgain !== f.day) { hlAgain = f.day; setTimeout(() => { if (healthShown() && !hlDay) drawHealth(); }, 6000); }
  if (under) now.append(Object.assign(document.createElement("div"), { className: "hl-steps-said", textContent: under }));
  stepHours(now, f.past ? null : new Date().getHours(), f.stepsByHour);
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
  // A section's head: its icon and name, and on the right what sums it up (sleep's quality score).
  const section = (icon, name, right) => {
    const h = document.createElement("div");
    h.className = "hl-sec";
    h.innerHTML = `${icon}<span class="n"></span>`;
    h.querySelector(".n").textContent = name;
    if (right) h.append(right);
    return h;
  };
  // Sleep, resting heart rate, HRV and blood oxygen marked as the stages are: "▾ low" or "▴ high" beside the value when it is
  // off, and the usual range in its tip (pagetips.js), off or not.
  // `known`: there is something to hold it against (not HRV before your usual is known), so within it is green.
  const flag = (r, off, tip, known = true) => {
    const v = r.querySelector(".v");
    r.classList.toggle("off", Boolean(off));
    r.classList.toggle("ok", !off && known);
    v.querySelector(".hl-off")?.remove();
    // Last on the line: after the unit, and after sleep's times.
    if (off) v.append(Object.assign(document.createElement("b"), { className: `hl-off ${off}`, textContent: off === "low" ? " ▾ low" : " ▴ high" }));
    v.title = tip;
  };
  if (f.sleep || f.sleepQuality) {
    // The night's sleep quality (the core's scores.ts) on its head, once it can be worked out; its tip each part's marks
    // out of what it is worth, so a low one says why.
    let score = null;
    if (f.sleepQuality) {
      const { score: v, parts: p } = f.sleepQuality;
      score = document.createElement("span");
      score.className = "hl-score";
      // Fitbit's bands, which most trackers echo: 80 and over good (green), 60–79 fair (yellow), under 60 poor (red);
      // the word beside the number, so it never rides on the color alone.
      const band = v >= 90 ? ["excellent", "good"] : v >= 80 ? ["good", "good"] : v >= 60 ? ["fair", "fair"] : ["poor", "poor"];
      score.className = `hl-score ${band[1]}`;
      score.innerHTML = `<b></b><small></small>`;
      score.firstChild.textContent = `${v}`;
      score.lastChild.textContent = band[0];
      const part = (name, x, w) => `${name}: ${Math.round(x * w)} of ${w}`;
      score.title = [`Sleep quality ${v} of 100`, part("Length", p.length, 30), part("Unbroken", p.unbroken, 25), part("Deep and REM", p.deepRem, 15),
        part("HRV against your usual", p.hrv, 20), part("Temperature near your usual", p.temp, 10), "90+ excellent · 80–89 good · 60–79 fair · under 60 poor"].join("\n");
    }
    out.push(section(Icons.moon(), "Sleep", score));
  }
  // No night to show today: its place kept, saying so, rather than the section gone.
  if (!f.sleep && !f.sleepQuality && !f.past) out.push(section(Icons.moon(), "Sleep"), row("Last night", f.readOn ? "not read yet" : "none recorded yet"));
  if (f.sleep) {
    const s = f.sleep, r = row("Asleep", hhmm(s.asleep), s.start ? `${hlAt(s.start)}–${hlAt(s.end)}` : "");
    // The night's length against the usual: marked as the rest are, how far off in its tip.
    const long = against(s.asleep, R.sleep), span = `${R.sleep[0] / 60}–${R.sleep[1] / 60} h`;
    flag(r, long, `Recommended${R.whose}: ${span}` + (long === "low" ? `\n${hhmm(R.sleep[0] - s.asleep)} under` : long === "high" ? `\n${hhmm(s.asleep - R.sleep[1])} over` : ""));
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
        // Its share of the night, against what is typical for it.
        const share = Math.round((100 * s.stages[k]) / total), range = R.stages[k], off = range ? against(share, range) : "";
        item.append(`${label} ${hhmm(s.stages[k])} · ${share}%`);
        if (off) item.append(Object.assign(document.createElement("b"), { className: `hl-off ${off}`, textContent: off === "low" ? " ▾ low" : " ▴ high" }));
        if (range) item.classList.add(off ? "off" : "ok");
        if (range) item.title = `${label}: ${share}% of the night; typically ${range[0]}–${range[1]}%${f.profile && f.profile.birthYear ? " at your age" : ""}`;
        key.append(item);
      }
      r.append(bar, key);
    }
    if (s.timeline && s.timeline.length) r.append(nightChart(s));
    out.push(r);
  }
  // The body's own measures, under one head.
  if (f.restingHeartRate != null || f.heartRate || f.hrv != null || f.spo2 != null) out.push(section(Icons.heart(), "Vitals"));
  const usualOf = [];
  if (f.restingHeartRate != null) {
    const v = Math.round(f.restingHeartRate), r = row("Resting heart rate", `${v}`, "bpm"), off = against(v, RHR_RANGE);
    // Under 60 is often fitness, not a fault: said in the tip, not marked.
    const tip = `Usual for adults: 60–100 bpm${off === "low" ? " (below 60 is often a sign of fitness)" : ""}`;
    flag(r, off === "high" ? "high" : "", tip);
    usualOf.push({ r, key: "restingHeartRate", v, unit: "bpm", band: 3, worse: "high", tip, off: off === "high" ? "high" : "" });
    out.push(r);
  }
  // A single reading moves with what you are doing: held against 60–100 at rest, and the tip says that moving raises
  // it, so a high one after the stairs is read for what it is.
  if (f.heartRate) {
    const v = Math.round(f.heartRate.bpm), r = row("Heart rate", `${v}`, `bpm at ${hlAt(f.heartRate.at)}`), off = against(v, RHR_RANGE);
    flag(r, off, `Usual at rest: 60–100 bpm\nHigher while moving, and for a while after; one reading, not a trend`);
    out.push(r);
  }
  if (f.hrv != null) {
    const v = Math.round(f.hrv), r = row("Heart rate variability", `${v}`, "ms");
    const tip = "No range holds across people: held against your own usual";
    flag(r, "", tip, false);
    usualOf.push({ r, key: "hrv", v, unit: "ms", band: 0.15, worse: "low", share: true, tip, off: "" });
    out.push(r);
  }
  if (f.spo2 != null) {
    const r = row("Blood oxygen", `${f.spo2}`, "%"), off = against(f.spo2, SPO2_RANGE);
    flag(r, off === "low" ? "low" : "", "Usual: 95–100%");
    out.push(r);
  }
  // Against the person's own usual too: the median of the 30 days before today, once USUAL_DAYS of them have one. Off
  // the usual the bad way marks it, if the general range has not.
  if (usualOf.length && bridge && bridge.healthDays) {
    const day = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const today = hlDay ? dayDate(hlDay) : new Date(), from = day(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 30)), to = day(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1));
    bridge.healthDays(from, to, (text) => {
      let days = {};
      try { days = JSON.parse(text) || {}; } catch { /* none */ }
      for (const u of usualOf) {
        const seen = Object.values(days).map((d) => d[u.key]).filter((x) => typeof x === "number");
        if (seen.length < USUAL_DAYS) { flag(u.r, u.off, `${u.tip}\nYour own usual after ${USUAL_DAYS} days (${seen.length} so far)`, !u.share); continue; }
        const usual = Math.round(median(seen)), gap = u.v - usual, near = u.share ? Math.abs(gap) <= u.band * usual : Math.abs(gap) <= u.band;
        const mine = near ? "" : gap < 0 ? "low" : "high";
        flag(u.r, u.off || (mine === u.worse ? mine : ""), `${u.tip}\nYour usual: ${usual} ${u.unit}${near ? "" : ` (${Math.abs(gap)} ${gap < 0 ? "below" : "above"})`}`);
      }
    });
  }
  rows.replaceChildren(...(out.length ? out : [note("Nothing yet today")]));
  refit();
}

/**
 * Trends (the Health popup's): each measure a small chart of its own scale, one under the other, sharing the days —
 * never two scales on one axis. A week, a month, three months or a year; the measures shown chosen as chips and kept.
 * A day with nothing is a break in the line (a day alone between breaks, a dot). Hovering reads every chart at that day.
 */
const Trends = (() => {
  // Twelve measures in the palette's eight colors (health.css): a score and what it is made from share a color, the
  // score solid, its source dashed — so color says the family and the dash which of the two, never a ninth hue.
  const METRICS = [
    { key: "load", name: "Load", slot: 1, of: (d) => d.load ?? null, fmt: (v) => `${Math.round(v)}`, fixed: [0, 100] },
    { key: "effort", name: "Effort", slot: 1, dash: true, of: (d) => d.effort ?? null, fmt: (v) => `${v}/5`, fixed: [1, 5] },
    { key: "state", name: "State", slot: 2, of: (d) => d.state ?? null, fmt: (v) => `${Math.round(v)}`, fixed: [0, 100] },
    { key: "mood", name: "Mood", slot: 2, dash: true, of: (d) => (d.gut && d.gut.mood != null ? d.gut.mood : null), fmt: (v) => `${v}/4`, fixed: [1, 4] },
    { key: "sleepq", name: "Sleep quality", slot: 3, of: (d) => d.sleepQuality ?? null, fmt: (v) => `${Math.round(v)}`, fixed: [0, 100] },
    { key: "sleep", name: "Sleep", slot: 3, dash: true, of: (d) => (d.asleep != null ? d.asleep / 60 : null), fmt: (v) => `${v.toFixed(1)} h` },
    { key: "steps", name: "Steps", slot: 4, of: (d) => d.steps ?? null, fmt: (v) => Math.round(v).toLocaleString() },
    { key: "rhr", name: "Resting HR", slot: 5, of: (d) => d.restingHeartRate ?? null, fmt: (v) => `${Math.round(v)} bpm` },
    { key: "hrv", name: "HRV", slot: 5, dash: true, of: (d) => d.hrv ?? null, fmt: (v) => `${Math.round(v)} ms` },
    { key: "outcome", name: "Win/loss", slot: 6, of: (d) => (d.gut && d.gut.outcome != null ? d.gut.outcome : null), fmt: (v) => ["Loss", "Draw", "Win"][v + 1], fixed: [-1, 1] },
    { key: "energy", name: "Energy", slot: 7, of: (d) => (d.gut && d.gut.energy != null ? d.gut.energy : null), fmt: (v) => `${v}/4`, fixed: [1, 4] },
    { key: "spo2", name: "Blood O₂", slot: 8, of: (d) => d.spo2 ?? null, fmt: (v) => `${v}%` },
  ];
  // What each line is, and the formula where it is worked out (scores.ts): said in its legend button's tip.
  const HOW = {
    load: "How hard the day was on you, 0–100\n= 60 × (effort − 1) ÷ 4  +  40 × (4 − energy) ÷ 3\nHeavy effort and low energy both raise it",
    effort: "Your day's demand, 1 (light) to 5 (heavy)\nSuggested from busy calendar time, 8 AM–6 PM, until you confirm it",
    state: "How you are doing, 0–100\n= sleep quality ÷ 2  +  50 × (mood − 1) ÷ 3",
    mood: "Your mood, 1 to 4",
    sleepq: "Last night, 0–100\n= 30 × length (7.5 h asleep is full marks)\n+ 25 × unbroken (awake after falling asleep, and past 20 min to fall asleep: 20 min or less full marks, 4 h none)\n+ 15 × deep and REM (their share of the time asleep: 40% full marks, 15% none)\n+ 20 × HRV against your usual (0.5 + 1.5 × (HRV ÷ usual − 1))\n+ 10 × temperature near your usual (1 − difference in °C)\nUsual: the median of the 30 days before; shown after 4 nights of each",
    sleep: "Hours asleep, from your tracker",
    steps: "Steps, from your tracker",
    rhr: "Resting heart rate, from your tracker",
    hrv: "Heart rate variability overnight, from your tracker",
    outcome: "The day as you called it: −1 loss, 0 draw, 1 win",
    energy: "Your energy, 1 to 4",
    spo2: "Blood oxygen overnight, from your tracker",
  };
  const RANGES = [["7", "Week"], ["30", "Month"], ["91", "3 months"], ["365", "Year"]];
  const kept = (k, d) => { try { return JSON.parse(localStorage.getItem(`trends:${k}`)) ?? d; } catch { return d; } };
  let range = kept("range", "30"), shown = kept("shown2", ["load", "state"]), days = [], data = {};
  const pad = (n) => String(n).padStart(2, "0");
  const dayOf = (t) => `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
  const NS = "http://www.w3.org/2000/svg";
  const mk = (tag, attrs = {}, text) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (text != null) e.textContent = text; return e; };

  onEl("tr-back", (e) => { e.innerHTML = Icons.prev(); e.onclick = () => bridge && bridge.healthBack(); });
  onEl("hl-trends", (e) => { e.onclick = () => bridge && bridge.trendsOpen && bridge.trendsOpen(); });

  // The legend is the switches: each measure a chip with its line's color, pressed to show or hide its line. A
  // measure keeps its color whatever else is shown (color follows the measure, never its place in the list).
  function controls() {
    const seg = $("tr-range");
    seg.replaceChildren(...RANGES.map(([v, label]) => { const b = document.createElement("button"); b.textContent = label; b.className = v === range ? "on" : "";
      b.onclick = () => { range = v; localStorage.setItem("trends:range", JSON.stringify(v)); open(); }; return b; }));
    $("tr-metrics").replaceChildren(...METRICS.map((m) => {
      const on = shown.includes(m.key), b = document.createElement("button");
      b.className = `${on ? "on" : ""}${m.dash ? " dash" : ""}`;
      b.style.setProperty("--sw", `var(--series-${m.slot})`);
      b.setAttribute("aria-pressed", String(on));
      b.title = `${on ? "Hide" : "Show"} ${m.name}${HOW[m.key] ? `\n${HOW[m.key]}` : ""}`;
      const sw = document.createElement("i");
      b.append(sw, m.name);
      b.onclick = () => { shown = on ? shown.filter((k) => k !== m.key) : [...shown, m.key];
        localStorage.setItem("trends:shown2", JSON.stringify(shown)); controls(); plot(); };
      return b;
    }));
  }

  function open() {
    controls();
    const n = Number(range), end = new Date();
    days = Array.from({ length: n }, (_, i) => dayOf(new Date(end.getFullYear(), end.getMonth(), end.getDate() - (n - 1 - i))));
    $("tr-read").textContent = "";
    if (!bridge || !bridge.healthDays) return;
    bridge.healthDays(days[0], days[days.length - 1], (text) => { try { data = JSON.parse(text) || {}; } catch { data = {}; } plot(); });
  }

  /**
   * One chart, a line a measure in its own color. Steps and mood share no scale, so each line is drawn on its own:
   * from the lowest it reaches in these days to the highest (a gauge from its first stop to its last) — the chart's
   * height is each measure's range, said as such, and hovering reads the real values. Never two axes.
   */
  function plot() {
    const host = $("tr-plot");
    const rows = METRICS.map((m) => ({ m, i: m.slot - 1 })).filter(({ m }) => shown.includes(m.key));
    if (!rows.length) { host.replaceChildren(note("Choose a measure above")); return; }
    const W = Math.max(300, host.clientWidth - 12), H = Math.max(140, host.clientHeight - 6);
    const L = 10, R = 10, T = 10, B = 22;
    const x = (i) => L + (days.length === 1 ? 0 : (i * (W - L - R)) / (days.length - 1));
    const svg = mk("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `Trends over the last ${days.length} days: ${rows.map((r) => r.m.name).join(", ")}` });
    // A quiet frame: the top and bottom of every line's own range, and the middle.
    for (const f of [0, 0.5, 1]) svg.append(mk("line", { x1: L, x2: W - R, y1: T + f * (H - T - B), y2: T + f * (H - T - B), class: "grid" }));
    const series = rows.map(({ m, i }) => {
      const vals = days.map((d) => (data[d] ? m.of(data[d]) : null));
      const have = vals.filter((v) => v != null);
      let [lo, hi] = m.fixed || [Math.min(...have), Math.max(...have)];
      if (!m.fixed && hi === lo) { lo -= 1; hi += 1; }
      const y = (v) => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
      const color = `var(--series-${i + 1})`;
      let d = "", run = 0;
      vals.forEach((v, k) => {
        if (v == null) { run = 0; return; }
        d += `${run ? "L" : "M"}${x(k).toFixed(1)},${y(v).toFixed(1)}`;
        if ((k === 0 || vals[k - 1] == null) && (k === vals.length - 1 || vals[k + 1] == null)) svg.append(mk("circle", { cx: x(k), cy: y(v), r: 3, fill: color }));
        run++;
      });
      if (d) svg.append(mk("path", { d, class: "line", style: `stroke:${color}${m.dash ? ";stroke-dasharray:5 4" : ""}` }));
      return { m, vals, y, color, empty: !have.length };
    });
    if (series.every((s) => s.empty)) svg.append(mk("text", { x: W / 2, y: H / 2, class: "tick", "text-anchor": "middle" }, "Nothing in these days"));
    for (const i of [0, Math.floor((days.length - 1) / 2), days.length - 1]) {
      const t = new Date(`${days[i]}T12:00`);
      svg.append(mk("text", { x: x(i), y: H - 6, class: "tick", "text-anchor": i === 0 ? "start" : i === days.length - 1 ? "end" : "middle" },
        t.toLocaleDateString([], { month: "short", day: "numeric" })));
    }
    // Hover: a line down at the day nearest, a dot on each line, the real values read out above (each by its color).
    const cross = mk("line", { y1: T, y2: H - B, class: "cross", visibility: "hidden" });
    const marks = series.map((s) => mk("circle", { r: 4.5, class: "here", style: `fill:${s.color}`, visibility: "hidden" }));
    const hit = mk("rect", { x: 0, y: 0, width: W, height: H, fill: "transparent" });
    svg.append(cross, ...marks, hit);
    const read = (e) => {
      const box = svg.getBoundingClientRect(), px = ((e.clientX - box.left) / box.width) * W;
      const i = Math.max(0, Math.min(days.length - 1, Math.round(((px - L) / (W - L - R)) * (days.length - 1))));
      cross.setAttribute("x1", x(i)); cross.setAttribute("x2", x(i)); cross.setAttribute("visibility", "visible");
      series.forEach((s, k) => { const v = s.vals[i]; marks[k].setAttribute("visibility", v == null ? "hidden" : "visible"); if (v != null) { marks[k].setAttribute("cx", x(i)); marks[k].setAttribute("cy", s.y(v)); } });
      const t = new Date(`${days[i]}T12:00`), out = $("tr-read");
      out.replaceChildren(Object.assign(document.createElement("b"), { textContent: t.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }) }),
        ...series.map((s) => { const v = s.vals[i], sp = document.createElement("span"); sp.className = `tr-v${v == null ? " muted" : ""}`;
          const sw = document.createElement("i"); sw.style.background = s.color; sp.append(sw, `${s.m.name} ${v == null ? "—" : s.m.fmt(v)}`); return sp; }));
    };
    hit.addEventListener("pointermove", read);
    hit.addEventListener("pointerdown", read);
    hit.addEventListener("pointerleave", () => { cross.setAttribute("visibility", "hidden"); marks.forEach((mk2) => mk2.setAttribute("visibility", "hidden")); });
    host.replaceChildren(svg);
  }
  addEventListener("resize", () => { if (trendsShown()) plot(); });
  return { open };
})();

