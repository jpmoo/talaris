// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Morgan Appliance Mode's page (appliance.py): a row of pages 1280 by 800, each its own canvas — her asleep, her face
// with what is being said, the weather, timers, the news, and how she is — slid between with a finger; and over them,
// left alone a while, the clock. Up and down it scrolls; held still, it leaves. Each page is drawn only when
// what it shows has changed (`sig`), at the pace that page needs: it is left on all day, on a small machine.

"use strict";

const Appliance = (() => {
  const W = 1280, H = 800;
  const PAGES = ["asleep", "morgan", "weather", "timers", "news", "status"];
  /** Left alone this long, what was said goes; and the clock comes, where Talaris has no time of its own for it (`restAfter`). */
  const REST = 40_000, HOLD = 1800;
  const { plain, wrap, short } = Pen;

  let bridge = null;
  let s = { state: "absent", muted: false, linked: true, style: "pixels", color: "green", clock: { hours: "12" }, clockAfter: 0, dark: false };
  let weather = null, weatherError = "", timers = [], canSet = false, status = null, account = "", machine = [], stories = [], newsError = "", here = null;
  let at = 1, from = 1, slide = 0, sliding = null; // the page in front; how far off it the row is, in pages
  let touched = performance.now(), resting = false, saidRest = false, litAt = -1e9, ringing = 0;
  const now = () => performance.now();

  // ---------------------------------------------------------------- what is being said

  let said = [], lastBusy = -1e9; // [{who, text, live}]; when this machine's own turn last had anything going on
  const BUSY = ["listening", "transcribing", "thinking", "consulting", "speaking"];
  const busy = () => BUSY.includes(s.state) && !s.typed;
  /** Words on the stream are every device's; only those of a turn of this one's are its conversation. */
  const mine = () => busy() || now() - lastBusy < 1500;
  function say(who, text, live, add = false) {
    text = plain(text);
    if (!text) return;
    const last = said.at(-1);
    // Her answer comes more than one way: all of it so far, as she writes it (`partial`); a sentence at a time, as it is
    // spoken; and whole (`assistant`), which may be before its sentences. Already up, a sentence is not put up twice.
    if (add && last && last.who === who && bare(last.text).includes(bare(text))) return;
    if (last && last.who === who && last.live) { last.text = add ? `${last.text} ${text}` : text; last.live = live; } else said.push({ who, text, live });
    scroll.morgan = 0;
  }
  const bare = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  function forget() { said = []; scroll.morgan = 0; }

  function heard(e) {
    const t = now();
    if (e.type === "level") { loud[e.who === "morgan" ? "morgan" : "user"] = [Number(e.value) || 0, t]; return; }
    if (e.type === "wake") stir();
    // Something she says of herself, here: she has begun it, so nothing said before is part of it.
    else if (e.type === "aloud") { if (!greeted) forget(); say("her", e.text, false); greeted = false; lastBusy = t; }
    else if (e.type === "asleep") {
      asleep = Boolean(e.on);
      stir();
      if (asleep && PAGES[at] !== "asleep") go(0, true);
      if (!asleep && PAGES[at] === "asleep") { woke = t; go(1, true); }
    } else if (e.type === "new") forget();
    else if (e.type === "reminder" && !e.set && !e.cancelled) { ringing = t + 15_000; lastBusy = t; stir(); }
    else if (mine()) {
      if (e.type === "partial") say("her", e.text, true);
      else if (e.type === "user") say("you", e.text, false);
      else if (e.type === "sentence") say("her", e.text, true, true);
      else if (e.type === "assistant") say("her", e.text, false);
      // Heard, and not a voice she was taught: said, or she only seems not to have listened.
      else if (e.type === "voice" && !e.name) say("her", "Not a voice I know.", false);
    }
  }
  /**
   * Someone she knows come into view: from the clock, her face, and a hello. What she says aloud, if she does (not to
   * one gone only a few minutes), takes its place. Any other page is somebody's, and is left.
   */
  let greeted = false;
  function met(was) {
    const before = was && was.on ? was.names : [], now2 = (s.sees || {}).names || [], who = now2.find((n) => !before.includes(n));
    if (!was || !who || !resting || asleep || busy()) return;
    stir();
    if (PAGES[at] !== "morgan") go(1, true);
    forget();
    say("her", `Hi, ${who.split(" ")[0]}.`, true);
    greeted = true;
    lastBusy = now();
  }
  let wore = s; // what its pages were last drawn in
  function told(next) {
    const was = s.state, wasBusy = busy(), wasDark = s.dark, saw = s.sees;
    s = { ...s, ...next };
    if (s.style !== wore.style || s.color !== wore.color || s.dark !== wore.dark) { wore = s; fresh(); }
    if (was !== s.state) since = now();
    if (wasDark && !s.dark) litAt = now();
    if (wasBusy || busy()) lastBusy = now();
    if (busy() && !wasBusy) {
      stir();
      // Her face, for the conversation, from any page but where she is asleep.
      if (!asleep && PAGES[at] !== "morgan") go(1, true);
    }
    met(saw);
    soon();
  }
  /** Something done, by hand or by her: no longer resting. */
  function stir() {
    touched = now(); resting = false;
    // The wait for it to dim is the process's (darkness.py): told, but not with every move of a finger.
    if (bridge && touched - toldAt > 2000) { toldAt = touched; bridge.wake(); }
    soon();
  }
  let toldAt = -1e9;

  // ---------------------------------------------------------------- her face: what she does, moment to moment (pi/screen.py, `emote`)

  const any = (a, b) => a + Math.random() * (b - a);
  const loud = { morgan: [0, 0], user: [0, 0] };
  const level = (who, within) => (now() - loud[who][1] < within ? loud[who][0] : null);
  let asleep = false, woke = -1e9, since = now();
  const life = { blink: now() + any(2000, 6000), again: false, glance: now() + any(4000, 10000), look: 0, lookTill: 0, smile: 1, smileAt: now() + any(3000, 8000), wink: now() + any(15000, 35000), winkTill: 0 };

  function mood(t) {
    const spec = { bell: now() < ringing ? (Math.floor(t / 160) % 2 ? 1 : -1) : timers.length ? 2 : 0 };
    const state = s.state === "absent" || !s.linked ? "offline" : s.typed ? "idle" : s.state;
    if (t - woke < 1500) {
      const w = t - woke;
      return { ...spec, eyes: w < 500 ? "asleep" : w > 950 && w < 1100 ? "blink" : "eyes", mouth: w < 1100 ? "smile0" : "smile1" };
    }
    if (state === "offline") return { ...spec, eyes: "crossed", mouth: "frown", dim: true };
    if (asleep || (s.muted && !busy())) return dozing(t, spec);
    if (t >= life.blink + 150) { life.again = !life.again && Math.random() < .2; life.blink = t + (life.again ? 250 : any(2500, 7000)); }
    const blink = t >= life.blink;
    if (state !== "thinking" && t >= life.glance) { life.look = Math.random() < .5 ? -1 : 1; life.lookTill = t + any(700, 1500); life.glance = t + (state === "speaking" ? any(1500, 4000) : any(6000, 14000)); }
    const dx = t < life.lookTill ? life.look : 0;
    if (state === "thinking" || state === "transcribing" || state === "consulting") {
      return { eyes: blink ? "blink" : "eyes", mouth: "hmm", dx: 1, bubbles: Math.floor((t - since) / (state === "consulting" ? 300 : 600)) % 4 };
    }
    if (state === "speaking") {
      const l = level("morgan", 300);
      return { ...spec, eyes: blink ? "blink" : "eyes", mouth: (l === null ? Math.floor((t - since) / 180) % 2 === 0 : l > .3) ? "oh" : "o", dx };
    }
    if (t >= life.smileAt) { life.smile = 1 - life.smile; life.smileAt = t + any(3000, 9000); }
    if (t >= life.wink) { life.winkTill = t + 700; life.wink = t + any(20000, 45000); }
    const out = { ...spec, eyes: t < life.winkTill ? "wink" : blink ? "blink" : "eyes", mouth: life.smile ? "smile1" : "smile0", dx: t < life.winkTill ? 0 : dx };
    if (state === "listening") { const l = level("user", 500) || 0; out.waves = l > .25 ? 2 : 1; out.meter = Math.round(Math.max(0, Math.min(1, l)) * 10); }
    return out;
  }
  const dozing = (t, spec) => ({ ...spec, eyes: "asleep", mouth: "snore", dim: true, zs: [0, .5].map((k) => { const f = (t / 2400 + k) % 1; return [25 + Math.floor(f * 4), 10 - Math.floor(f * 10)]; }) });

  // ---------------------------------------------------------------- the pages

  const cv = {}, sigs = {}, hits = {}, scroll = {}, most = {};
  const fresh = () => { for (const k of Object.keys(sigs)) delete sigs[k]; lights(); };
  const hit = (page, x, y, w, h, act) => hits[page].push({ x, y, w, h, act });
  const look = () => ({ style: s.style, color: s.color, night: s.dark });
  const clockOf = (d) => { const h = d.getHours(), m = String(d.getMinutes()).padStart(2, "0"); return (s.clock || {}).hours === "24" ? `${h}:${m}` : `${h % 12 || 12}:${m}`; };
  /** An hour of a forecast's, "2027-01-01T15:00": "3pm", or "15". */
  const hourOf = (iso) => { const h = Number(iso.slice(11, 13)); return (s.clock || {}).hours === "24" ? String(h) : `${h % 12 || 12}${h < 12 ? "am" : "pm"}`; };
  const timeOf = (hm) => { const [h, m] = hm.split(":").map(Number); return clockOf(new Date(2000, 0, 1, h, m)); };
  const sky = (h) => ({ clear: h.day === false ? "moon" : "sun", partly: "partly", cloud: "cloud", fog: "fog", rain: "rain", snow: "snow", storm: "storm" }[h.icon] || "cloud");
  /** What is left, as a countdown: "4:05", "1:02:09". */
  function left(ms) {
    const n = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(n / 3600), two = (x) => String(x).padStart(2, "0");
    return h ? `${h}:${two(Math.floor(n / 60) % 60)}:${two(n % 60)}` : `${Math.floor(n / 60)}:${two(n % 60)}`;
  }
  /** Those counted down: within the day. The rest are said by their day and time. */
  const running = () => timers.filter((t) => t.at - Date.now() < 86_400_000 && t.at > Date.now() - 1000);
  const ago = (sec) => { const m = Math.max(0, Math.round((Date.now() / 1000 - sec) / 60)); return m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };

  function head(p, title, more = "") {
    p.text(40, 30, title, 4);
    if (more) p.right(W - 40, 30, more, 4, .7);
    p.rule(40, W - 40, 74);
  }

  let beside = 0; // her face: 0 alone, filling the screen; 1 smaller, at the left of what is being said; between, on its way
  /** Her face as large as it goes there, its middle where it should be: 32 blocks by 24. */
  function face(d, spec, by) { const c = Math.round(30 - 8 * by); d.face(spec, Math.round(640 - 318 * by) - 16 * c, 400 - 12 * c, c); }
  const EYE = ["  #####  ", " #     # ", "#  ###  #", "#  ###  #", " #     # ", "  #####  "];
  /** Who she makes out: each by their first name, and anyone not known. "" for nobody. */
  function sight() {
    const { names = [], unknown = 0 } = s.sees || {}, known = names.map((n) => n.split(" ")[0]);
    return [...known.slice(0, 2), ...(known.length > 2 ? [`${known.length - 2} more`] : []), ...(unknown ? [known.length ? `${unknown} unknown` : unknown > 1 ? `${unknown} people` : "Someone"] : [])].join(", ");
  }
  /** In the corner, her camera on: an eye, faint while nobody is there; and with it who is. */
  function eye(p) {
    if (!(s.sees || {}).on) return;
    const who = sight();
    p.sprite(40, 28, EYE, 5, who ? .9 : .35);
    if (who) p.text(100, 29, short(who, 34), 4, .9);
  }
  const CHARS = 31, LINE = 31, TALK = { x: 690, y: 60, w: 560, h: 680 };
  const draw = {
    asleep: {
      every: 120,
      sig: (t) => JSON.stringify([dozing(t, {}), s.sees]),
      paint(p, t, ctx) { const d = Pen.pen(ctx, look(), true); face(d, dozing(t, {}), 0); eye(d); },
    },
    morgan: {
      every: 80,
      sig: (t) => JSON.stringify([mood(t), Math.round(beside * 200), said, scroll.morgan || 0, s.sees]),
      paint(p, t, ctx) {
        const spec = mood(t), d = spec.dim ? Pen.pen(ctx, look(), true) : p;
        face(d, spec, beside);
        eye(d);
        if (!said.length || beside < .95) return;
        const lines = said.flatMap((l, k) => [...(k ? [null] : []), ...wrap(l.text, CHARS).map((w) => [w, l.who])]);
        most.morgan = Math.max(0, lines.length * LINE - TALK.h);
        scroll.morgan = Math.max(0, Math.min(most.morgan, scroll.morgan || 0));
        ctx.save();
        ctx.beginPath(); ctx.rect(TALK.x - 20, TALK.y, TALK.w + 30, TALK.h); ctx.clip();
        // Scrolled back from its end, where it is kept as it grows; in the middle until it fills the height.
        const y0 = lines.length * LINE < TALK.h ? TALK.y + (TALK.h - lines.length * LINE) / 2 : TALK.y - most.morgan + scroll.morgan;
        lines.forEach((l, i) => { const y = y0 + i * LINE; if (l && y > TALK.y - LINE && y < TALK.y + TALK.h) p.text(TALK.x, y, l[0], 3, l[1] === "you" ? .55 : 1); });
        ctx.restore();
        if (most.morgan) bar(p, W - 16, TALK.y, TALK.h, 1 - scroll.morgan / most.morgan, TALK.h / (most.morgan + TALK.h));
      },
    },
    weather: {
      every: 5000,
      sig: () => JSON.stringify([weather && weather.fetched, weatherError, new Date().getHours()]),
      paint: paintWeather,
    },
    timers: {
      every: 200,
      sig: () => JSON.stringify([running().map((t) => [t.id, t.text, left(t.at - Date.now())]), timers.length, canSet, scroll.timers || 0]),
      paint: paintTimers,
    },
    news: {
      every: 80,
      sig: () => JSON.stringify([stories.map((n) => n.id + n.at), newsError, chosen, scroll.news || 0, Math.round(globe.lat * 4), Math.round(globe.lon * 4), Math.floor(Date.now() / 60_000)]),
      paint: paintNews,
    },
    status: {
      every: 2000,
      sig: () => JSON.stringify([status, account, machine, s, clockOf(new Date())]),
      paint: paintStatus,
    },
    clock: {
      every: 200,
      sig: () => JSON.stringify([clockOf(new Date()), new Date().getDate(), weather && weather.fetched, running().map((t) => [t.text, left(t.at - Date.now())]), now() < ringing && Math.floor(now() / 160) % 2, pressing().length > 0, s.sees]),
      paint: paintClock,
    },
  };

  function bar(p, x, y, h, where, share) { p.fill(x, y, 4, h, .15); p.fill(x, y + (h - h * share) * where, 4, h * share, .7); }

  function hoursAhead() { return weather ? weather.hours.filter((h) => h.at.slice(0, 13) >= (weather.hour || "")).slice(0, 25) : []; }
  function paintWeather(p) {
    head(p, "WEATHER", weather && weather.place ? short(String(weather.place).split(",").slice(0, 2).join(","), 32) : "");
    if (!weather) return p.centered(W / 2, 360, short(weatherError || "Asking...", 50), 4);
    const n = weather.now, hours = hoursAhead(), days = weather.days.slice(0, 10);
    p.icon(40, 104, sky(n), 11);
    p.text(196, 112, `${n.temp}°`, 11);
    const facts = [n.sky, `Feels ${n.feels}°`, n.wind ? `Wind ${n.wind}` : "", n.humidity !== undefined ? `Humidity ${n.humidity}%` : "", weather.sun ? `Sun ${weather.sun.map(timeOf).join(" - ")}` : ""].filter(Boolean);
    facts.forEach((f, i) => p.text(40, 232 + i * 36, short(f, 19), 3, i ? .75 : 1));
    // The next 24 hours: a line of warmth over bars of rain, each hour a step.
    const gx = 450, gw = W - 40 - gx, top = 130, low = 320, step = gw / 24;
    const temps = hours.map((h) => h.temp), lo = Math.min(...temps), hi = Math.max(...temps), y = (v) => low - (v - lo) / Math.max(6, hi - lo) * (low - top);
    hours.slice(0, 24).forEach((h, i) => {
      const x = gx + i * step;
      if (h.rain >= 10) p.fill(x + 3, 372 - h.rain * .9, step - 6, h.rain * .9, .28);
      const next = y((hours[i + 1] || h).temp);
      // Each hour's step in blocks, and the blocks up or down to the next.
      const c = 8;
      for (let b = 0; b < step; b += c) p.dot(x + b, Math.round((y(h.temp) + (next - y(h.temp)) * b / step) / c) * c, c);
      if (i % 3 === 0) {
        // Clear of the line, whichever way it goes from here.
        p.centered(x + step / 2 + 8, Math.min(...[i - 1, i, i + 1, i + 2].filter((k) => hours[k]).map((k) => y(hours[k].temp))) - 34, `${h.temp}°`, 3);
        p.centered(x + step / 2 + 8, 384, i ? hourOf(h.at) : "Now", 3, .6);
      }
    });
    p.rule(40, W - 40, 428, .3);
    // Ten days: how high and low each goes, on one scale.
    const cw = (W - 80) / 10, dlo = Math.min(...days.map((d) => d.lo)), dhi = Math.max(...days.map((d) => d.hi)), dy = (v) => 690 - (v - dlo) / Math.max(1, dhi - dlo) * 82;
    days.forEach((d, i) => {
      const x = 40 + i * cw + cw / 2;
      p.centered(x, 450, i ? ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(`${d.at}T12:00`).getDay()] : "Today", 3, i ? .75 : 1);
      p.icon(x - 36, 486, sky(d), 6);
      p.centered(x + 4, dy(d.hi) - 30, `${d.hi}°`, 3);
      for (let b = dy(d.hi); b < dy(d.lo) + 4; b += 9) p.dot(x - 4, b, 8, .8);
      p.centered(x + 4, dy(d.lo) + 16, `${d.lo}°`, 3, .7);
      p.centered(x, 756, d.rain >= 10 ? `${d.rain}%` : "-", 3, d.rain >= 10 ? .9 : .3);
    });
  }

  const name = (t) => short(t.text || "Timer", 34);
  function paintTimers(p, t, ctx) {
    head(p, "TIMERS", clockOf(new Date()));
    const every = running(), later = timers.filter((x) => !every.includes(x));
    const floor = canSet ? 690 : 780;
    if (!timers.length) {
      p.centered(W / 2, 300, "No timers", 7);
      p.centered(W / 2, 400, '"Hey Morgan, ten minutes for the tea"', 3, .6);
    } else if (every.length === 1 && !later.length) {
      const one = every[0], text = left(one.at - Date.now()), c = text.length > 5 ? 22 : 30;
      p.centered(W / 2, 120, name(one), 5, .8);
      p.text(W / 2 - p.wide(text, c) / 2, 250, text, c);
      buttons(p, one, W / 2, 560);
    } else {
      const rows = [...every, ...later], tall = 172;
      most.timers = Math.max(0, rows.length * tall - (floor - 90));
      scroll.timers = Math.max(0, Math.min(most.timers, scroll.timers || 0));
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 84, W, floor - 90); ctx.clip();
      rows.forEach((r, i) => {
        const y = 96 + i * tall - scroll.timers, counted = every.includes(r);
        if (y < -tall || y > floor) return;
        const d = new Date(r.at);
        p.text(40, y + 8, name(r), 3, .75);
        if (counted) p.text(44, y + 62, left(r.at - Date.now()), 10);
        else p.text(40, y + 62, `${d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}, ${clockOf(d)}`, 5); // look: its words are the font's own, English
        buttons(p, r, W - 40, y + 60, true, counted);
        p.rule(40, W - 40, y + tall - 8, .2);
      });
      ctx.restore();
    }
    if (canSet) {
      p.rule(40, W - 40, 700, .3);
      const add = [1, 3, 5, 10, 15, 20, 30, 60], w = (W - 80 - 7 * 14) / 8;
      add.forEach((m, i) => { const x = 40 + i * (w + 14); p.button(x, 718, w, 62, m < 60 ? `${m} min` : "1 hour", { c: 3 }); hit("timers", x, 708, w, 82, () => bridge && bridge.addTimer(m * 60)); });
    }
  }
  /** A timer's buttons: a minute more, a minute less, and gone. In the middle of `x`, or ending there (`right`). */
  function buttons(p, one, x, y, right = false, moves = true) {
    const all = [...(canSet && moves ? [["-1 min", () => bridge && bridge.moveTimer(one.id, -60)], ["+1 min", () => bridge && bridge.moveTimer(one.id, 60)]] : []), ["Cancel", () => bridge && bridge.cancelTimer(one.id)]];
    const w = 150, h = 64, total = all.length * (w + 16) - 16;
    all.forEach(([words, act], i) => { const bx = (right ? x - total : x - total / 2) + i * (w + 16); p.button(bx, y, w, h, words); hit("timers", bx, y - 8, w, h + 16, act); });
  }

  // ---------------------------------------------------------------- the news, and the world in blocks

  let chosen = 0, chosenAt = 0, land = null;
  const globe = { lat: 20, lon: -40 };
  /** Whether a place is land: read off a little map, filled once from the outlines (map-lines.js). */
  function isLand(lat, lon) {
    if (!land) {
      const c = document.createElement("canvas");
      c.width = 720; c.height = 360;
      const g = c.getContext("2d", { willReadFrequently: true }), path = new Path2D();
      for (const r of window.MAP_LINES ? NewsMap.land(window.MAP_LINES, true) : []) for (const off of [-720, 0, 720]) {
        for (let i = 0; i < r.length; i += 2) path[i ? "lineTo" : "moveTo"]((r[i] + 180) * 2 + off, (90 - r[i + 1]) * 2);
        path.closePath();
      }
      g.fill(path, "evenodd");
      const px = g.getImageData(0, 0, 720, 360).data;
      land = new Uint8Array(720 * 360);
      for (let i = 0; i < land.length; i++) land[i] = px[i * 4 + 3] > 127 ? 1 : 0;
    }
    return land[Math.max(0, Math.min(359, Math.floor((90 - lat) * 2))) * 720 + ((Math.floor((lon + 180) * 2) % 720) + 720) % 720];
  }
  /** The globe turned a little nearer to the story in front; whether it has yet to get there. */
  function turning() {
    const place = (stories[chosen] || {}).place, to = place ? [place.lat, place.lon] : null;
    if (!to) return false;
    const dLat = Math.max(-60, Math.min(60, to[0])) - globe.lat, dLon = ((to[1] - globe.lon + 540) % 360) - 180;
    if (Math.abs(dLat) + Math.abs(dLon) < .5) return false;
    globe.lat += dLat * .16; globe.lon += dLon * .16;
    return true;
  }
  const NL = { x: 660, top: 92, h: 690, chars: 32, line: 29 };
  function paintNews(p, t, ctx) {
    head(p, "NEWS", clockOf(new Date()));
    if (!stories.length) return p.centered(W / 2, 360, short(newsError || "Reading the news...", 50), 4);
    const cx = 330, cy = 410, r = 272, c = 8, rad = Math.PI / 180, sl = Math.sin(globe.lat * rad), cl = Math.cos(globe.lat * rad);
    for (let y = -r; y < r; y += c) for (let x = -r; x < r; x += c) {
      const a = (x + c / 2) / r, b = -(y + c / 2) / r, d = a * a + b * b;
      if (d > 1) continue;
      const z = Math.sqrt(1 - d), lat = Math.asin(b * cl + z * sl) / rad, lon = globe.lon + Math.atan2(a, z * cl - b * sl) / rad;
      if (isLand(lat, lon)) p.dot(cx + x, cy + y, c, .35 + .5 * z);
      else if (d > .955) p.dot(cx + x, cy + y, c, .3);
    }
    // Where the stories are; the one in front, ringed.
    const where = (lat, lon) => { const la = lat * rad, lo = (lon - globe.lon) * rad, z = sl * Math.sin(la) + cl * Math.cos(la) * Math.cos(lo); return z > .05 ? [cx + r * Math.cos(la) * Math.sin(lo), cy - r * (cl * Math.sin(la) - sl * Math.cos(la) * Math.cos(lo))] : null; };
    stories.forEach((n, i) => {
      const q = n.place && where(n.place.lat, n.place.lon);
      if (!q || i === chosen) return;
      ctx.fillStyle = p.ground; ctx.fillRect(q[0] - 7, q[1] - 7, 14, 14);
      p.fill(q[0] - 4, q[1] - 4, 8, 8);
    });
    const front = stories[chosen], q = front && front.place && where(front.place.lat, front.place.lon);
    if (q) { ctx.fillStyle = p.ground; ctx.beginPath(); ctx.arc(q[0], q[1], 22, 0, 7); ctx.fill(); ctx.strokeStyle = p.ink; ctx.lineWidth = 4; ctx.stroke(); p.fill(q[0] - 6, q[1] - 6, 12, 12); }
    if (front && front.place) p.centered(cx, 730, short(front.place.name, 28), 3, .8);
    // The stories, the one in front with what it says.
    ctx.save();
    ctx.beginPath(); ctx.rect(NL.x - 24, NL.top, W, NL.h); ctx.clip();
    let y = NL.top + 8 - (scroll.news || 0);
    stories.forEach((n, i) => {
      const on = i === chosen, lines = wrap(n.title, NL.chars), more = on ? wrap(n.summary, NL.chars).slice(0, 7) : [];
      const tall = (lines.length + more.length) * NL.line + 26 + 22 + (more.length ? 8 : 0);
      if (y + tall > NL.top && y < NL.top + NL.h) {
        if (on) p.fill(NL.x - 20, y, 6, tall - 24);
        let ly = y;
        for (const l of lines) { p.text(NL.x, ly, l, 3); ly += NL.line; }
        if (more.length) { ly += 8; for (const l of more) { p.text(NL.x, ly, l, 3, .6); ly += NL.line; } }
        p.text(NL.x, ly + 2, short(`${n.urgency === "breaking" ? "BREAKING  " : ""}${ago(n.at)}  ${n.outlets.join(", ")}`, 48), 2, .6);
        hit("news", NL.x - 30, Math.max(y - 8, NL.top), W - NL.x + 30, tall, () => { chosen = i; chosenAt = now() + 60_000; });
      }
      y += tall;
    });
    ctx.restore();
    most.news = Math.max(0, y + (scroll.news || 0) - NL.top - NL.h);
  }

  // ---------------------------------------------------------------- how she is, how she looks, and the way out

  function paintStatus(p, t, ctx) {
    head(p, "STATUS", clockOf(new Date()));
    const st = (status && status.status) || {};
    const rows = !status ? [["Morgan", "Asking..."]] : !status.ok ? [["Morgan", "Not answering"], ...machine] : [
      ["Server", `${String(st.server || "this machine").split(":")[0].replace(/\.local$/, "")}${s.linked ? "" : " - out of reach"}`],
      ["Device", String(st.device || "-")], ["Model", String(st.model || "?")], ["Claude", String(st.oracle || "?")], ["Account", account || "..."],
      ["Voice", `${st.voice || "?"}${st.engine ? ` (${st.engine})` : ""}`], ["Wake", `${st.wakeWord || "?"}${s.muted ? " (not listening)" : ""}`], ...machine];
    let y = 104;
    for (const [k, v] of rows) {
      p.text(40, y, k, 3, .55);
      for (const l of wrap(v, 24).slice(0, 2)) { p.text(200, y, l, 3); y += 32; }
      y += 14;
    }
    const x = 720, w = W - 40 - x;
    p.text(x, 104, "STYLE", 3, .55);
    Pen.STYLES.forEach((name2, i) => {
      const bw = (w - 32) / 3, bx = x + (i % 3) * (bw + 16), by = 138 + Math.floor(i / 3) * 74;
      const words = { pixels: "Pixels", dots: "Dots", crt: "CRT", nixie: "Nixie", smooth: "Smooth" }[name2];
      // Each in its own style, so the button shows what it does.
      Pen.pen(ctx, { style: name2, color: s.color }).button(bx, by, bw, 60, words, { on: name2 === s.style });
      hit("status", bx, by - 6, bw, 72, () => wear(name2, s.color));
    });
    p.text(x, 308, "COLOR", 3, .55);
    Object.entries(Pen.COLORS).forEach(([name2, [ink, ground]], i) => {
      const bw = (w - 64) / 5, bx = x + (i % 5) * (bw + 16), by = 342 + Math.floor(i / 5) * 82;
      ctx.fillStyle = ground || ink;
      ctx.fillRect(bx + 8, by + 8, bw - 16, 48);
      if (ground) { ctx.fillStyle = ink; ctx.fillRect(bx + bw / 2 - 12, by + 20, 24, 24); }
      if (name2 === s.color) { ctx.strokeStyle = p.ink; ctx.lineWidth = 4; ctx.strokeRect(bx + 2, by + 2, bw - 4, 60); }
      hit("status", bx, by - 6, bw, 76, () => wear(s.style, name2));
    });
    p.button(x, 690, w, 80, "Exit to the desktop", { c: 4 });
    hit("status", x, 680, w, 100, leave);
  }
  function wear(style, color) {
    s = { ...s, style, color };
    fresh();
    if (bridge) bridge.look(style, color);
  }

  // ---------------------------------------------------------------- left alone: the clock

  function paintClock(p) {
    eye(p);
    const d = new Date(), time = clockOf(d), some = running(), c = some.length ? 19 : 22, mid = weather ? 410 : W / 2;
    const lift = pressing().length ? (some.length ? 32 : TICKER.h / 2) : 0; // the headlines have the foot of it
    const y = (some.length ? 124 : 278) - lift; // either way, as much above it all as below
    p.text(mid - p.wide(time, c) / 2, y, time, c);
    p.centered(mid, y + c * 7 + 62, d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }), 4, .8); // look: its words are the font's own, English
    if (weather) {
      const n = weather.now, x = 1010, today = weather.days[0];
      p.icon(x - 90, y - 40, sky(n), 15);
      p.centered(x, y + 120, `${n.temp}°`, 10);
      p.centered(x, y + 216, short(n.sky, 18), 4);
      if (today) p.centered(x, y + 262, `H ${today.hi}°  L ${today.lo}°`, 3, .7);
    }
    if (some.length) {
      p.rule(60, W - 60, 520 - lift, .3);
      const show = some.slice(0, 3), cw = (W - 120) / show.length;
      show.forEach((t, i) => {
        const x = 60 + cw * i + cw / 2, text = left(t.at - Date.now()), size = show.length > 2 || text.length > 5 ? 9 : 13;
        p.centered(x, 552 - lift, short(t.text || "Timer", Math.floor(cw / 19)), 3, .7);
        p.text(x - p.wide(text, size) / 2, 622 - lift, text, size);
      });
    }
    if (timers.length || now() < ringing) p.sprite(W - 64, 24, Pen.rocked(now() < ringing ? (Math.floor(now() / 160) % 2 ? 1 : -1) : 2), 6);
  }

  // ---------------------------------------------------------------- the headlines going by, at the clock's foot

  const TICKER = { h: 76, c: 4, speed: 120, most: 12 }; // its height and its dots, pixels a second (two each time the screen is drawn: one and a half is a stutter), and how many
  /** What is breaking, then what is major, each the newest first as the news has them. */
  const pressing = () => stories.filter((n) => n.urgency === "breaking" || n.major).slice(0, TICKER.most);
  let strip = null, going = "", waiting = false;
  /**
   * Each headline drawn once, on a canvas of its own, and the row of them moved by the browser's own animation: nothing
   * is drawn again as it goes by. New ones come in as a round ends, not in the middle of a word.
   */
  function ticker(now2 = false) {
    if (!strip) return;
    const list = pressing(), want = JSON.stringify([s.style, s.color, s.dark, list.map((n) => [n.title, n.urgency])]);
    const on = resting && list.length > 0;
    strip.parentNode.style.visibility = on ? "visible" : "hidden";
    strip.style.animationPlayState = on ? "running" : "paused";
    if (want === going) return;
    const same = going && JSON.stringify(JSON.parse(going).slice(0, 3)) === JSON.stringify([s.style, s.color, s.dark]);
    if (same && on && !now2) { waiting = true; return; }
    // Only dimmed, or lit again: the same words, going on from where they are.
    const moving = (strip.getAnimations ? strip.getAnimations() : [])[0];
    const from2 = moving && going && JSON.stringify({ ...JSON.parse(going), 2: 0 }) === JSON.stringify({ ...JSON.parse(want), 2: 0 }) ? moving.currentTime : 0;
    going = want; waiting = false;
    strip.replaceChildren();
    const { h, c } = TICKER;
    let x = 0;
    for (const n of list) {
      const lead = n.urgency === "breaking" ? "BREAKING " : "", text = short(n.title, 150), cv2 = document.createElement("canvas");
      cv2.width = (lead.length + text.length) * 6 * c + 2 * h; cv2.height = h;
      const p = Pen.pen(cv2.getContext("2d"), look()), y = (h - 7 * c) / 2;
      // A square before each, where one ends and the next begins.
      p.fill(h / 2, h / 2 - c, 2 * c, 2 * c, .6);
      p.text(p.text(h, y, lead, c, .6), y, text, c);
      cv2.style.cssText = `position:absolute;top:0;left:${x}px`;
      strip.append(cv2);
      x += cv2.width;
    }
    strip.style.animation = "none";
    void strip.offsetWidth; // from its start
    strip.style.setProperty("--far", `${-x}px`);
    strip.style.animation = `by ${(x + W) / TICKER.speed}s linear infinite`;
    strip.style.animationPlayState = on ? "running" : "paused";
    if (from2) strip.getAnimations()[0].currentTime = from2;
  }

  // ---------------------------------------------------------------- the row of pages, drawn as they change

  let stage = null, glass = null, mark = null, markTill = 0, held = null;
  function build() {
    stage = document.getElementById("stage");
    for (const k of [...PAGES, "clock", "over"]) {
      const c = document.createElement("canvas");
      c.width = W; c.height = H;
      c.style.visibility = "hidden";
      cv[k] = c;
      stage.append(c);
    }
    const foot = document.createElement("div");
    foot.id = "ticker";
    foot.style.height = `${TICKER.h}px`;
    strip = document.createElement("div");
    strip.addEventListener("animationiteration", () => { if (waiting) ticker(true); });
    foot.append(strip);
    stage.append(foot);
    glass = document.createElement("div");
    glass.style.cssText = "position:absolute;inset:0;pointer-events:none";
    stage.append(glass);
    const fit = () => { const k = Math.min(innerWidth / W, innerHeight / H); stage.style.transform = `translate(-50%, -50%) scale(${k})`; };
    addEventListener("resize", fit);
    fit();
    lights();
  }
  /** What lies over every page: a CRT's lines and its darker, rounder edge; a Nixie's dusk. Still, so it costs nothing. */
  function lights() {
    if (!glass) return;
    const ground = (!s.dark && (Pen.COLORS[s.color] || [])[1]) || "#000"; // look: its own light, not the theme's
    document.body.style.background = stage.style.background = ground;
    glass.style.background = s.style === "crt"
      ? "repeating-linear-gradient(to bottom, transparent 0 2px, rgba(0,0,0,.34) 2px 4px), radial-gradient(ellipse at center, transparent 55%, rgba(0,0,0,.55) 100%)" // look: its own light, not the theme's
      : s.style === "nixie" ? "radial-gradient(ellipse at center, transparent 60%, rgba(0,0,0,.45) 100%)" : "none"; // look: its own light, not the theme's
    glass.style.borderRadius = s.style === "crt" ? "46px / 34px" : "0";
    glass.style.boxShadow = s.style === "crt" ? "0 0 0 60px #000, inset 0 0 90px rgba(0,0,0,.6)" : "none"; // look: its own light, not the theme's
  }

  function paint(k, t) {
    const d = draw[k], sig = d.sig(t);
    if (sigs[k] === sig) return;
    sigs[k] = sig;
    hits[k] = [];
    const ctx = cv[k].getContext("2d"), p = Pen.pen(ctx, look());
    p.clear();
    d.paint(p, t, ctx);
  }

  function go(n, quick = false) {
    n = Math.max(0, Math.min(PAGES.length - 1, n));
    const was = at;
    slide += n - at; // the row stays where it is under the fingers, and goes on from there
    at = n;
    if (quick && resting) slide = 0;
    if (was !== at) {
      if (PAGES[was] === "asleep" && asleep) { asleep = false; woke = now(); if (bridge) bridge.sleep(false); }
      if (PAGES[at] === "asleep" && !asleep) { asleep = true; if (bridge) bridge.sleep(true); }
      if (PAGES[at] === "news") chosenAt = now();
      if (bridge) bridge.showing(PAGES[at]);
    }
    markTill = now() + 1800;
    soon();
  }

  /** How long this page stays before the clock: a timer running is for watching, and the news for reading. */
  function restAfter() {
    if (PAGES[at] === "timers" && running().some((t) => t.at - Date.now() < 3_600_000)) return Infinity;
    const own = s.clockAfter ? s.clockAfter * 1000 : REST; // as the idle screen's, in Talaris's power settings
    return PAGES[at] === "news" ? Math.max(5 * 60_000, own) : own;
  }

  let timer = 0, frame = 0, still = -1;
  function soon() { clearTimeout(timer); if (!frame) frame = requestAnimationFrame(tick); }
  function tick() {
    frame = 0;
    const t = now();
    if (busy() || sliding || pad) touched = t;
    if (!resting && t - touched > restAfter()) resting = true;
    if (resting !== saidRest) { saidRest = resting; if (bridge) bridge.resting(resting); }
    // What was said goes once she has been quiet as long, whatever page is up.
    if (said.length && !busy() && t - Math.max(lastBusy, touched) > REST) forget();
    let moving = Boolean(sliding);
    if (!sliding && slide) { slide *= .74; if (Math.abs(slide) < .002) slide = 0; moving = true; }
    const to = said.length && !asleep ? 1 : 0;
    if (Math.abs(beside - to) > .004 && PAGES[at] === "morgan" && !resting) { beside += (to - beside) * .22; moving = true; } else beside = to;
    if (PAGES[at] === "news" && !resting && stories.length) {
      // The next story every so often, the list going with it; one touched stays a minute.
      if (t - chosenAt > 14_000) { chosen = (chosen + 1) % Math.min(12, stories.length); chosenAt = t; keepInView = true; }
      if (turning()) moving = true;
    }
    const wait = [];
    PAGES.forEach((k, i) => {
      const off = i - at + slide, shown = !resting && Math.abs(off) < .999;
      cv[k].style.visibility = shown ? "visible" : "hidden";
      if (!shown) return;
      cv[k].style.transform = `translate3d(${Math.round(off * W)}px, 0, 0)`;
      paint(k, t);
      wait.push(draw[k].every);
    });
    if (keepInView && PAGES[at] === "news") follow();
    cv.clock.style.visibility = resting ? "visible" : "hidden";
    ticker();
    if (resting) { paint("clock", t); wait.push(draw.clock.every); }
    over(t);
    if (held) moving = true;
    if (pad) wait.push(250);
    if (moving) frame = requestAnimationFrame(tick);
    else timer = setTimeout(() => { if (!frame) frame = requestAnimationFrame(tick); }, Math.min(1000, ...wait));
  }
  let keepInView = false;
  /** The story in front brought into the list's view, a step at a time. */
  function follow() {
    let y = 0, tall = 0;
    stories.some((n, i) => { const on = i === chosen; tall = (wrap(n.title, NL.chars).length + (on ? Math.min(7, wrap(n.summary, NL.chars).length) : 0)) * NL.line + 48 + (on ? 8 : 0); if (on) return true; y += tall; return false; });
    const to = Math.max(0, Math.min(most.news || 0, y)), now2 = scroll.news || 0;
    if (Math.abs(to - now2) < 2) { scroll.news = to; keepInView = false; } else { scroll.news = now2 + (to - now2) * .2; soon(); }
  }

  /*
   * Kept to her (barred.py): the way out asks for a PIN, on buttons of its own over whatever page is up. Left alone a
   * while, or touched outside it, it goes.
   */
  let pad = null; // { typed, said, until, at }
  const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "Del", "0", "OK"], PAD = { x: W / 2 - 240, y: 40, w: 480, h: 720, key: 124, tall: 92, gap: 16, top: 250 };
  const keyAt = (i) => [PAD.x + 38 + (i % 3) * (PAD.key + PAD.gap), PAD.top + Math.floor(i / 3) * (PAD.tall + PAD.gap)];
  function leave() {
    if (!bridge) return;
    if (!s.pin) return bridge.exit();
    stir();
    pad = { typed: "", said: "", until: 0, at: now() };
    soon();
  }
  function typed(key) {
    if (!pad || !key) return;
    pad.at = now();
    if (key === "Cancel") pad = null;
    else if (key === "Del") pad.typed = pad.typed.slice(0, -1);
    else if (key !== "OK") { if (pad.typed.length < 8) pad.typed += key; pad.said = ""; }
    else if (pad.typed.length) {
      const was = pad.typed;
      pad.typed = "";
      bridge.tryPin(was, (text) => {
        const v = JSON.parse(text);
        if (!pad) return;
        if (v.ok) pad = null;
        else if (v.wait) pad.until = now() + v.wait * 1000;
        else pad.said = "Not that one";
        soon();
      });
    }
    soon();
  }
  function padTap(x, y) {
    if (x < PAD.x || x > PAD.x + PAD.w || y < PAD.y || y > PAD.y + PAD.h) return typed("Cancel");
    KEYS.forEach((k, i) => { const [kx, ky] = keyAt(i); if (x >= kx - 8 && x < kx + PAD.key + 8 && y >= ky - 8 && y < ky + PAD.tall + 8) typed(k); });
    if (y > 690) typed("Cancel");
  }
  const padSaid = () => { const n = pad.until - now(); return n > 0 ? `Wait ${n > 90_000 ? `${Math.ceil(n / 60_000)} min` : `${Math.ceil(n / 1000)} s`}` : pad.said; };
  function paintPad(ctx, p) {
    ctx.fillStyle = p.ground; ctx.fillRect(PAD.x, PAD.y, PAD.w, PAD.h);
    ctx.strokeStyle = p.ink; ctx.lineWidth = 3; ctx.strokeRect(PAD.x, PAD.y, PAD.w, PAD.h);
    p.centered(W / 2, PAD.y + 30, "PIN", 4);
    const n = Math.max(4, pad.typed.length);
    for (let i = 0; i < n; i++) p.fill(W / 2 - n * 20 + i * 40 + 8, PAD.y + 92, 24, 24, i < pad.typed.length ? 1 : .2);
    p.centered(W / 2, PAD.y + 150, padSaid(), 3, .8);
    KEYS.forEach((k, i) => p.button(...keyAt(i), PAD.key, PAD.tall, k, { c: 4 }));
    p.centered(W / 2, 706, "Cancel", 4, .7);
  }

  /** Over it all: which page this is, for a moment after a slide; and a finger held, how long until it leaves. */
  function over(t) {
    const hold = held && t - held.at > 500 ? Math.min(1, (t - held.at - 500) / (HOLD - 500)) : 0, marked = t < markTill && !resting && !pad;
    if (pad && t - pad.at > 20_000) pad = null;
    if (pad && !s.pin) pad = null;
    const sig = JSON.stringify([Math.round(hold * 60), marked && at, s.style, s.color, pad && [pad.typed.length, padSaid()]]);
    cv.over.style.visibility = hold || marked || pad ? "visible" : "hidden";
    if (marked && !frame) setTimeout(soon, markTill - t + 20);
    if (sig !== over.sig) {
      over.sig = sig;
      const ctx = cv.over.getContext("2d"), p = Pen.pen(ctx, look());
      ctx.clearRect(0, 0, W, H);
      if (marked) PAGES.forEach((k, i) => p.fill(W / 2 - PAGES.length * 13 + i * 26, H - 16, i === at ? 18 : 8, 8, i === at ? 1 : .4));
      if (pad) paintPad(ctx, p);
      else if (hold) {
        ctx.fillStyle = p.ground; ctx.fillRect(W / 2 - 260, H / 2 - 70, 520, 140);
        ctx.strokeStyle = p.ink; ctx.lineWidth = 3; ctx.strokeRect(W / 2 - 260, H / 2 - 70, 520, 140);
        p.centered(W / 2, H / 2 - 42, "To the desktop", 4);
        p.fill(W / 2 - 220, H / 2 + 20, 440, 18, .25);
        p.fill(W / 2 - 220, H / 2 + 20, 440 * hold, 18);
      }
    }
    if (held && t - held.at >= HOLD) { held = null; leave(); }
  }

  // ---------------------------------------------------------------- fingers, a mouse, and keys

  /** A touch at (x, y) of the page in front. */
  function tap(x, y) {
    // The touch that lit it again does that and no more.
    if (s.dark || now() - litAt < 700) { touched = now(); litAt = -1e9; if (s.dark && bridge) bridge.wake(); return; }
    if (pad) return padTap(x, y);
    if (resting || PAGES[at] === "asleep") {
      // Her face, and she listens at once, as for her wake word.
      const was = resting;
      stir();
      if (was && PAGES[at] !== "asleep" && PAGES[at] !== "morgan") return go(1, true);
      if (PAGES[at] === "asleep") go(1);
      if (bridge) bridge.press();
      return;
    }
    stir();
    if (PAGES[at] === "morgan") { if (bridge) bridge.press(); return; }
    const h = (hits[PAGES[at]] || []).findLast((b) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h);
    if (h) { h.act(); soon(); }
  }
  function pull(dy, x) {
    const k = PAGES[at];
    if (k === "morgan") scroll.morgan = Math.max(0, Math.min(most.morgan || 0, (scroll.morgan || 0) + dy));
    else if (k === "timers" || (k === "news" && x > 560)) { scroll[k] = Math.max(0, Math.min(most[k] || 0, (scroll[k] || 0) - dy)); if (k === "news") { chosenAt = now() + 30_000; keepInView = false; } }
    touched = now();
    soon();
  }
  function place(e) { const r = stage.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * W, (e.clientY - r.top) / r.height * H]; }
  function drop() {
    // A short quick slide is enough; a slow one goes to whichever page is nearer.
    const v = sliding.v, way = Math.abs(v) > .0009 ? -Math.sign(v) : Math.abs(slide) > .35 ? -Math.sign(slide) : 0;
    sliding = null;
    go(at + way);
  }
  function slideTo(x, t) {
    const d = (x - sliding.x) / W, end = (at === 0 && d > 0) || (at === PAGES.length - 1 && d < 0);
    const next = end ? d * .25 : Math.max(-1, Math.min(1, d));
    if (t > sliding.t) sliding.v = sliding.v * .5 + (next - slide) / (t - sliding.t) * .5;
    slide = next; sliding.t = t;
    soon();
  }
  function fingers() {
    /*
     * One finger, or a mouse's button held: whichever way it first goes is what it does — sideways slides the row of
     * pages, up and down scrolls the one in front; gone nowhere, a touch, or held still, the way out.
     */
    let one = null;
    const down = ([x, y]) => { one = { x, y, last: y, way: "" }; held = pad ? null : { at: now() }; soon(); };
    const drag = ([x, y]) => {
      if (!one || pad) return;
      if (!one.way) {
        const dx = Math.abs(x - one.x), dy = Math.abs(y - one.y);
        if (Math.hypot(dx, dy) < 14) return;
        held = null;
        one.way = dx > dy ? "across" : "along";
        // From where it is now, so the page does not jump by what it took to tell.
        if (one.way === "across") { if (resting) stir(); slide = 0; sliding = { x, t: now(), v: 0 }; }
      }
      if (one.way === "across") slideTo(x, now());
      else if (!resting) pull(y - one.last, one.x);
      one.last = y;
    };
    const up = (real) => {
      const was = one, long = held && now() - held.at > 500;
      one = held = null;
      if (sliding) drop();
      if (was && !was.way && !long && real) tap(was.x, was.y);
      soon();
    };
    const on = (type, f) => addEventListener(type, (e) => { if (e.cancelable) e.preventDefault(); document.documentElement.classList.add("touch"); f(e); }, { passive: false });
    on("touchstart", (e) => { if (e.touches.length === 1) down(place(e.touches[0])); });
    on("touchmove", (e) => { if (e.touches.length) drag(place(e.touches[0])); });
    on("touchend", (e) => { if (!e.touches.length) up(true); });
    on("touchcancel", (e) => { if (!e.touches.length) up(false); });
    addEventListener("mousedown", (e) => down(place(e)));
    addEventListener("mousemove", (e) => { if (s.dark && bridge) bridge.wake(); document.documentElement.classList.remove("touch"); drag(place(e)); });
    addEventListener("mouseup", () => up(true));
    // A touchpad's two fingers come as a wheel: sideways slides a page at a time, up and down scrolls.
    let across = 0, last = 0, done = false;
    addEventListener("wheel", (e) => {
      e.preventDefault();
      const t = now();
      if (t - last > 180) { across = 0; done = false; }
      last = t;
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) { across += e.deltaX; if (!done && Math.abs(across) > 60) { done = true; stir(); go(at + Math.sign(across)); } } else pull(-e.deltaY, place(e)[0]);
    }, { passive: false });
    addEventListener("keydown", (e) => {
      if (s.dark) return bridge && bridge.wake();
      if (pad) return typed(/^[0-9]$/.test(e.key) ? e.key : { Backspace: "Del", Enter: "OK", Escape: "Cancel" }[e.key]);
      if (e.key === "Escape") return leave();
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") { stir(); go(at + (e.key === "ArrowRight" ? 1 : -1)); }
      if (e.key === " " || e.key === "Enter") { stir(); if (bridge && !e.repeat) bridge.press(); }
    });
    addEventListener("contextmenu", (e) => e.preventDefault());
  }

  // ---------------------------------------------------------------- what the process says

  const json = (f) => (text) => { let v; try { v = JSON.parse(text); } catch { return; } f(v); soon(); };
  const take = {
    event: heard,
    state: told,
    reminders(v) { if (v.ok) timers = (v.reminders || []).slice().sort((a, b) => a.at - b.at); },
    weather(v) { if (v.state) weather = v.state; weatherError = v.error || ""; },
    news(v) { const id = (stories[chosen] || {}).id; stories = v.stories || []; newsError = v.error || ""; here = v.here || here; chosen = Math.max(0, stories.findIndex((n) => n.id === id)); if (here && !id) { globe.lat = here[0]; globe.lon = here[1]; } },
    status(v) {
      if ("account" in v) { account = v.account; return; }
      status = v; machine = v.machine || [];
      if ("timers" in v) canSet = v.timers;
      if ("asleep" in v && v.asleep !== asleep && !busy()) { asleep = v.asleep; if (asleep !== (PAGES[at] === "asleep")) { at = asleep ? 0 : 1; if (bridge) bridge.showing(PAGES[at]); } }
    },
  };
  function start() {
    build();
    fingers();
    soon();
    if (!window.qt) return;
    new QWebChannel(qt.webChannelTransport, (channel) => {
      bridge = channel.objects.bridge;
      for (const k of Object.keys(take)) bridge[k].connect(json(take[k]));
      bridge.describe((text) => { json(take.state)(text); bridge.ready(); });
    });
  }
  return { start, take, wrap, left, leave, typed, go: (k) => { go(PAGES.indexOf(k), true); slide = 0; }, tap, PAGES, pressing,
    rest: () => { touched = -1e9; soon(); }, seen: () => ({ page: PAGES[at], resting, said, asleep, sight: sight(), style: s.style, color: s.color, chosen }), use: (b) => { bridge = b; } };
})();
if (typeof window !== "undefined" && document.getElementById("stage")) Appliance.start();
