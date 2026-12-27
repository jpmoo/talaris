// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The news's page (news_panel.py): the map, its markers and the list beside it. The stories come read and sorted
// (news.py), the most pressing first; the map's arithmetic is newsmap.js. A story opens in the browser, at its outlet.

"use strict";

(() => {
  const $ = (id) => document.getElementById(id);
  const el = Kit.el;
  const WINDOW = new URLSearchParams(location.search).has("window");
  if (WINDOW) document.documentElement.dataset.window = "1";
  const KINDS = { conflict: "Conflict", politics: "Politics", economy: "Economy", disaster: "Disaster", justice: "Crime and courts", health: "Health", science: "Science and tech", culture: "Culture", sport: "Sport", other: "Other" };
  const ICONS = { conflict: Icons.conflict, politics: Icons.politics, economy: Icons.economy, disaster: Icons.warn, justice: Icons.justice, health: Icons.heart, science: Icons.science, culture: Icons.culture, sport: Icons.trophy, other: Icons.news };
  // Two things apart: breaking is how fresh, major how widely told; a story can be both.
  const isBreaking = (s) => s.urgency === "breaking", isMajor = (s) => s.major ?? s.urgency === "major";
  // The rest are regular. Those picked are shown, a story that is either or both once; none picked is all.
  const PRESSING = { regular: (s) => !isMajor(s) && !isBreaking(s), major: isMajor, breaking: isBreaking };
  const BOLT = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13.5 2 4.5 13.5h6L9.5 22l10-12.5h-6.5z"/></svg>';
  const bolt = () => { const b = el("span", { class: "bolt" }); b.innerHTML = BOLT; return b; };

  let bridge = null, surface = { up: false };
  let stories = [], read = 0, names = [];
  let view = null, chosen = null, under = null; // the story open in the list; the stories of a marker pressed
  // What is shown is kept from one opening to the next.
  const shows = { kinds: [], urgent: [], hours: 48, look: "line", state: "any", ...JSON.parse(localStorage.getItem("news") || "{}") };
  if (!Array.isArray(shows.urgent)) shows.urgent = PRESSING[shows.urgent] ? [shows.urgent] : []; // was one word before 2026-12-27
  const keep = () => localStorage.setItem("news", JSON.stringify(shows));

  // The stories read, by their links, each with when: a story is its tellings', so a new one joining does not make it
  // unread. Kept by the process (newsread.py).
  const links = (s) => [s.id, ...s.told.map((t) => t.link.split("?")[0])];
  let done = {};
  const isRead = (s) => links(s).some((l) => done[l]);
  // Read since what is shown was last chosen: they stay in Unread, shaded, so the list does not move under the pointer.
  let lately = new Set();
  function mark(some, as) {
    const which = some.flatMap(links);
    for (const l of which) { if (as) done[l] = 1; else delete done[l]; }
    if (bridge) bridge.mark(JSON.stringify(which), as);
  }
  /** What is read, as the process has it: marked from the bar, or in another opening. */
  function marked(text) {
    const now = JSON.parse(text), same = Object.keys(now).length === Object.keys(done).length && Object.keys(now).every((l) => done[l]);
    done = now;
    if (!same && stories.length) drawAll();
  }

  const map = $("map"), size = () => [map.clientWidth, map.clientHeight];
  let find = [];
  const said = (s) => [s.title, s.summary, s.place && `${s.place.name} ${s.place.country || ""}`, ...s.told.map((t) => t.outlet)].join(" ").toLowerCase();
  const wanted = (but) => {
    const since = Date.now() / 1000 - shows.hours * 3600;
    return stories.filter((s) => s.at >= since && (!shows.urgent.length || shows.urgent.some((u) => PRESSING[u](s)))
      && (shows.state === "any" || (shows.state === "read") === isRead(s) || (shows.state === "unread" && lately.has(s.id)))
      && allowed(s, but) && (!find.length || find.every((w) => said(s).includes(w))));
  };
  const showing = () => wanted().filter((s) => !shows.kinds.length || shows.kinds.includes(s.kind));

  // ---------------------------------------------------------------- the map

  let lines = null, drawing = 0;
  /** The outlines once, on the square world, as one path: moved and scaled by the canvas after that. */
  function outlines() {
    if (lines || !window.MAP_LINES) return lines;
    lines = new Path2D();
    for (const f of window.MAP_LINES) {
      let lon = f[0], lat = f[1];
      lines.moveTo(NewsMap.across(lon / 100), NewsMap.down(lat / 100));
      for (let i = 2; i < f.length; i += 2) {
        lon += f[i]; lat += f[i + 1];
        // Over the edge of the world to its other side: taken up there, not drawn across.
        lines[Math.abs(f[i]) > 18000 ? "moveTo" : "lineTo"](NewsMap.across(lon / 100), NewsMap.down(lat / 100));
      }
    }
    return lines;
  }
  let ground = null;
  /** The land, once, as one path to fill; and again a world to each side, for what goes on past the edge. */
  function landPath() {
    if (ground || !window.MAP_LINES) return ground;
    ground = new Path2D();
    for (const r of NewsMap.land(window.MAP_LINES)) {
      const over = r.some((v, i) => i % 2 === 0 && Math.abs(v) > 180);
      for (const o of over ? [0, -1, 1] : [0]) {
        for (let i = 0; i < r.length; i += 2) ground[i ? "lineTo" : "moveTo"](NewsMap.across(r[i]) + o, NewsMap.down(r[i + 1]));
        ground.closePath();
      }
    }
    return ground;
  }
  // The satellite's picture: NASA's Blue Marble, a tile at a time as it comes into view, the most lately seen kept.
  const TILES = "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8";
  const seen = new Map();
  function tile(z, x, y, ask = true) {
    const key = `${z}/${y}/${x}`;
    let t = seen.get(key);
    if (!t) {
      if (!ask) return null;
      t = new Image();
      t.onload = () => { t.ready = true; moved(); };
      t.onerror = () => { t.failed = true; setTimeout(() => seen.delete(key), 30000); }; // Asked for again in a while.
      t.referrerPolicy = "no-referrer";
      t.src = `${TILES}/${key}.jpeg`;
    } else seen.delete(key);
    seen.set(key, t);
    if (seen.size > 260) seen.delete(seen.keys().next().value);
    return t;
  }
  function drawTiles(g, w, h, dpr) {
    let missing = false;
    for (const t of NewsMap.tiles(view, w, h, dpr)) {
      const img = tile(t.z, t.x, t.y);
      // Until it comes, the part of a wider one that is here.
      let from = img.ready ? img : null, up = 0;
      while (!from && t.z - up > 1) { up++; const p = tile(t.z - up, t.x >> up, t.y >> up, false); if (p && p.ready) from = p; }
      if (!from) { missing = missing || img.failed; continue; }
      const s = 256 / 2 ** up;
      // A hair over, so no seam shows between them.
      g.drawImage(from, (t.x % 2 ** up) * s, (t.y % 2 ** up) * s, s, s, t.left, t.top, t.size + .6, t.size + .6);
    }
    $("credit").textContent = missing ? "No satellite picture just now" : "NASA Blue Marble";
  }
  function drawLand() {
    const [w, h] = size(), dpr = devicePixelRatio || 1, c = $("land"), g = c.getContext("2d"), css = getComputedStyle(map);
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, c.width, c.height);
    const look = shows.look, color = (name) => css.getPropertyValue(name).trim();
    g.globalAlpha = 1;
    if (look === "satellite") { g.setTransform(dpr, 0, 0, dpr, 0, 0); drawTiles(g, w, h, dpr); }
    const k = view.scale * dpr;
    g.setTransform(k, 0, 0, k, (w / 2 - view.x * view.scale) * dpr, (h / 2 - view.y * view.scale) * dpr);
    if (look === "crt" && landPath()) {
      // Every fifteen degrees (every five, closer), as a radar's screen is ruled; the land lit, its edges glowing.
      const step = view.scale > 5200 ? 5 : 15, [e, n] = [NewsMap.across, NewsMap.down];
      g.beginPath();
      for (let lon = -180; lon <= 180; lon += step) { g.moveTo(e(lon), n(83)); g.lineTo(e(lon), n(-60)); }
      for (let lat = -60; lat <= 80; lat += step) { g.moveTo(0, n(lat)); g.lineTo(1, n(lat)); }
      g.strokeStyle = color("--map-line");
      g.globalAlpha = .16;
      g.lineWidth = 1 / view.scale;
      g.stroke();
      g.globalAlpha = 1;
      g.fillStyle = color("--map-land");
      g.fill(ground);
    }
    if (outlines()) {
      g.lineJoin = "round";
      g.strokeStyle = color("--map-line");
      // look: how strong the lines are over each ground
      if (look === "crt") { g.globalAlpha = .16; g.lineWidth = 5 / view.scale; g.stroke(lines); }
      g.globalAlpha = { crt: .85, satellite: .35 }[look] || .6;
      g.lineWidth = 1 / view.scale;
      g.stroke(lines);
    }
    // Names, once there is room: countries, then cities, none over another nor over a marker.
    if (view.scale < 1900) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.globalAlpha = look === "line" ? .75 : .95;
    g.fillStyle = color("--map-word");
    g.font = `11px ${getComputedStyle(document.body).fontFamily}`; // look: a canvas takes no variable
    g.textAlign = "center";
    const taken = marks.map((m) => [m.x - 20, m.y - 20, m.x + 20, m.y + 20]);
    for (const [name, lat, lon, city] of names) {
      if (city && view.scale < 5200) continue;
      const [x, y] = NewsMap.place(view, w, h, lat, lon);
      if (x < 0 || y < 0 || x > w || y > h) continue;
      // Under its marker if it has one.
      const at = marks.some((m) => Math.hypot(m.x - x, m.y - y) < 20) ? y + 30 : y + 4, half = g.measureText(name).width / 2 + 3;
      const box = [x - half, at - 11, x + half, at + 3];
      if (taken.some((t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1])) continue;
      taken.push(box);
      if (look === "satellite") { g.strokeStyle = color("--map-halo"); g.lineWidth = 3; g.strokeText(name, x, at); }
      g.fillText(name, x, at);
    }
  }
  let marks = [];
  function drawMap() {
    const [w, h] = size();
    if (!w || !h) return;
    view = NewsMap.kept(view || { x: .54, y: .4, scale: 1 }, w, h);
    marks = NewsMap.markers(showing(), view, w, h);
    drawLand();
    // Lit as under the pointer: the marker of the story open; or with none, those holding what the pressed one held.
    const lit = (x) => (chosen ? x.id === chosen : !!under && under.includes(x.id));
    $("marks").replaceChildren(...marks.map((m) => {
      const s = m.stories[0], many = m.stories.length;
      const seen = m.stories.every(isRead), now = m.stories.some((x) => isBreaking(x) && (seen || !isRead(x))), big = m.stories.some(isMajor);
      // Of more than one kind: a ring about it in their colors, each as long as its share, the most first.
      const kinds = Object.entries(m.stories.reduce((n, x) => ({ ...n, [x.kind]: (n[x.kind] || 0) + 1 }), {})).sort(([, a], [, b]) => b - a), mixed = kinds.length > 1;
      const b = el("button", { class: `mk${mixed ? " mixed" : ""}${m.stories.some(lit) ? " on" : ""}${now && !seen ? " breaking" : ""}${seen ? " read" : ""}${big ? " major" : ""}`, "data-u": s.urgency, "data-k": s.kind, title: `${isBreaking(s) ? "Breaking: " : ""}${s.title}${many > 1 ? ` and ${many - 1} more` : ""}${mixed ? `\n${kinds.map(([k, n]) => `${n} ${KINDS[k]}`).join(", ")}` : ""}`, onclick: () => press(m) });
      b.style.cssText = `left:${m.x}px;top:${m.y}px;--k:var(--k-${s.kind})`;
      if (mixed) {
        // A gap between each, the smallest still seen: no share is drawn under a twelfth.
        const gap = 14, share = kinds.map(([k, n]) => [k, Math.max(n / many, 1 / 12)]), whole = share.reduce((t, [, n]) => t + n, 0);
        let from = 0;
        b.style.setProperty("--ring", `conic-gradient(${share.map(([k, n]) => { const to = from + n / whole * 360, piece = `transparent ${from}deg ${from + gap / 2}deg, var(--k-${k}) ${from + gap / 2}deg ${to - gap / 2}deg, transparent ${to - gap / 2}deg ${to}deg`; from = to; return piece; }).join(", ")})`);
      }
      b.innerHTML = ICONS[s.kind]();
      if (now) b.append(bolt());
      if (many > 1) b.append(el("span", { class: "n" }, many > 99 ? "99" : String(many)));
      return b;
    }));
  }
  /** Drawn once for however much moved, with the list a moment after it is still. */
  let still = null;
  function moved() {
    if (!drawing) drawing = requestAnimationFrame(() => { drawing = 0; drawMap(); });
    clearTimeout(still);
    still = setTimeout(drawList, 160);
  }
  function press(m) {
    under = m.stories.map((s) => s.id);
    chosen = m.stories.length === 1 ? m.stories[0].id : null;
    if (chosen) reading(m.stories[0]);
    drawMap();
    drawList();
    // Several: gone to where all of them are seen, each at its place.
    if (m.stories.length > 1) glide(NewsMap.opened(m.stories, view, ...size()));
  }
  /** To a view, in a moment rather than at once, so the eye can follow; whatever moves the map meanwhile has it. */
  let gliding = 0;
  function glide(to) {
    if (document.documentElement.dataset.motion === "none" || matchMedia("(prefers-reduced-motion: reduce)").matches) { go(to); return; }
    const from = view, end = NewsMap.kept(to, ...size()), began = performance.now(), took = 380;
    cancelAnimationFrame(gliding);
    const step = (now) => {
      const t = Math.min(1, Math.max(0, now - began) / took), eased = 1 - (1 - t) ** 3;
      const scale = from.scale * (end.scale / from.scale) ** eased;
      // The middle goes as the closeness does, so the place gone to stays on the map the whole way.
      const by = Math.abs(end.scale - from.scale) < 1 ? eased : (1 / from.scale - 1 / scale) / (1 / from.scale - 1 / end.scale);
      go({ scale, x: from.x + (end.x - from.x) * by, y: from.y + (end.y - from.y) * by });
      if (t < 1) gliding = requestAnimationFrame(step);
    };
    gliding = requestAnimationFrame(step);
  }
  function go(to) { cancelAnimationFrame(gliding); view = NewsMap.kept(to, ...size()); moved(); }
  const closer = (by, x, y) => go(NewsMap.zoomed(view, ...size(), by, x, y));

  const fingers = new Map();
  map.addEventListener("wheel", (e) => {
    e.preventDefault();
    const r = map.getBoundingClientRect();
    closer(Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * .003), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  map.addEventListener("dblclick", (e) => { if (e.target.closest("button")) return; const r = map.getBoundingClientRect(); closer(2, e.clientX - r.left, e.clientY - r.top); });
  map.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest("button, #look")) return;
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    map.setPointerCapture(e.pointerId);
    map.classList.add("moving");
  });
  map.addEventListener("pointermove", (e) => {
    const was = fingers.get(e.pointerId);
    if (!was) return;
    const other = [...fingers].find(([id]) => id !== e.pointerId);
    if (other) {
      // Two fingers: closer or farther, about the one that stands.
      const [, o] = other, r = map.getBoundingClientRect();
      closer(Math.hypot(e.clientX - o[0], e.clientY - o[1]) / Math.max(1, Math.hypot(was[0] - o[0], was[1] - o[1])), o[0] - r.left, o[1] - r.top);
    } else go({ ...view, x: view.x - (e.clientX - was[0]) / view.scale, y: view.y - (e.clientY - was[1]) / view.scale });
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
  });
  const lifted = (e) => { fingers.delete(e.pointerId); if (!fingers.size) map.classList.remove("moving"); };
  map.addEventListener("pointerup", lifted);
  map.addEventListener("pointercancel", lifted);
  const world = () => { under = null; go({ x: .54, y: .4, scale: 1 }); };
  map.addEventListener("keydown", (e) => {
    const step = 80 / view.scale, by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (by) go({ ...view, x: view.x + by[0], y: view.y + by[1] });
    else if (e.key === "+" || e.key === "=") closer(1.6);
    else if (e.key === "-") closer(1 / 1.6);
    else if (e.key === "0") world();
    else return;
    e.preventDefault();
  });
  $("in").innerHTML = Icons.plus();
  $("out").innerHTML = Icons.minus();
  $("all").innerHTML = Icons.fit();
  $("in").addEventListener("click", () => closer(1.8));
  $("out").addEventListener("click", () => closer(1 / 1.8));
  $("all").addEventListener("click", world);
  new ResizeObserver(() => moved()).observe(map);

  // ---------------------------------------------------------------- the list

  /** Opened, so read. */
  function reading(s) {
    if (isRead(s)) return;
    lately.add(s.id);
    mark([s], true);
    undo = null;
    drawControls();
  }
  function row(s) {
    const open = s.id === chosen, i = el("span", { class: "i" });
    i.innerHTML = ICONS[s.kind]();
    const facts = [s.place ? s.place.name : "", Kit.ago(s.at * 1000), s.outlets > 1 ? `${s.outlets} outlets` : s.told[0].outlet].filter(Boolean).join(" · ");
    const r = el("div", { class: `st${open ? " on" : ""}${isRead(s) ? " read" : ""}`, onclick: (e) => { if (!e.target.closest("button")) choose(s); } }, i,
      el("div", {}, el("b", {}, s.title), el("small", {}, ...(isBreaking(s) ? [el("span", { class: "tag breaking" }, bolt(), "Breaking")] : []), ...(isMajor(s) ? [el("span", { class: "tag" }, "Major")] : []), facts),
        ...(open ? [...(s.summary && s.summary !== s.title ? [el("p", {}, s.summary)] : []),
          el("div", { class: "told" }, ...s.told.map((t) => el("button", { title: t.title, onclick: () => bridge && bridge.openUrl(t.link) }, `Read at ${t.outlet} `, el("span", {}, Kit.ago(t.at * 1000)))),
            el("button", { class: "un", onclick: () => { mark([s], false); lately.delete(s.id); chosen = null; drawAll(); } }, "Mark unread"))] : [])));
    r.style.setProperty("--k", `var(--k-${s.kind})`);
    return r;
  }
  /** Pressed in the list: opened there, and brought into view on the map if it is out at the edge or lost in a crowd. */
  function choose(s) {
    chosen = chosen === s.id ? null : s.id;
    if (chosen) reading(s);
    if (chosen && s.place && view.scale < 2600) glide({ x: NewsMap.across(s.place.lon), y: NewsMap.down(s.place.lat), scale: 2600 });
    drawMap();
    drawList();
  }
  // How the list stands: under headings, one kind within another as they are stacked (`shows.stack`), each limited to
  // what is picked of it (`only`), if anything; and the stories' own order. Words go A to Z, what says nothing last;
  // time goes from the newest.
  const AGES = [["Last hour", 1], ["Last 6 hours", 6], ["Last day", 24], ["Earlier", Infinity]];
  const NONE = ["No place", "Other"];
  const BY = {
    age: { name: "Time", of: (s) => [AGES.find(([, h]) => Date.now() / 1000 - s.at < h * 3600)[0]], order: AGES.map(([n]) => n) },
    pressing: { name: "Importance", of: (s) => [isBreaking(s) && "Breaking", isMajor(s) && "Major", !isBreaking(s) && !isMajor(s) && "Regular"].filter(Boolean), order: ["Breaking", "Major", "Regular"] },
    kind: { name: "Category", of: (s) => [KINDS[s.kind]] },
    region: { name: "Region", of: (s) => [(s.place && s.place.region) || "No place"] },
    country: { name: "Country", of: (s) => [s.place ? s.place.country || s.place.name : "No place"] },
    outlet: { name: "Outlet", of: (s) => [...new Set(s.told.map((t) => t.outlet))] }, // its newest telling's first
  };
  const ORDERS = {
    pressing: { name: "Top stories" }, newest: { name: "Newest", by: (a, b) => b.at - a.at }, oldest: { name: "Oldest", by: (a, b) => a.at - b.at },
    title: { name: "Headline", by: (a, b) => a.title.localeCompare(b.title) },
  };
  if (!shows.stack) { // one choice before 2026-12-27
    const was = { place: "country" }[shows.group] || shows.group;
    shows.stack = BY[was] && was !== "pressing" ? [{ by: was, only: [] }] : [];
    shows.order = was === "newest" || was === "age" ? "newest" : "pressing";
    delete shows.group;
  }
  const alpha = (order) => (a, b) => (order ? order.indexOf(a) - order.indexOf(b) : NONE.includes(a) - NONE.includes(b) || a.localeCompare(b));
  /** What a story is under in one of the stack: the first it has, of those picked. */
  const under1 = ({ by, only }, s) => { const all = BY[by].of(s); return (only.length && all.find((x) => only.includes(x))) || all[0]; };
  /** Whether the stack's limits let a story by; `but`, one not asked. */
  const allowed = (s, but) => shows.stack.every((l) => l === but || !l.only.length || BY[l.by].of(s).some((x) => l.only.includes(x)));

  const shut = new Set(); // headings folded, till the page goes
  /** The list's rows, headings and all; no more than can be read. */
  function rows(list) {
    const { by } = ORDERS[shows.order] || ORDERS.pressing;
    if (by) list = [...list].sort(by);
    let most = shows.stack.length ? 400 : 150;
    const under = (some, depth, path) => {
      const level = shows.stack[depth];
      if (!level) { const shown = some.slice(0, Math.max(0, most)); most -= shown.length; return shown.map(row); }
      const groups = new Map();
      for (const s of some) { const k = under1(level, s); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(s); }
      const order = alpha(BY[level.by].order);
      return [...groups].sort(([a], [b]) => order(a, b)).flatMap(([k, these]) => {
        const key = `${path}/${level.by} ${k}`, open = !shut.has(key), new_ = these.filter((s) => !isRead(s)).length;
        const head = el("button", { class: "gh", "aria-expanded": String(open), title: `${new_} unread`, onclick: () => { if (open) shut.add(key); else shut.delete(key); drawList(); } }, el("span", {}, k), el("small", {}, String(these.length)));
        head.style.setProperty("--d", depth);
        return [head, ...(open ? under(these, depth + 1, key) : [])];
      });
    };
    return under(list, 0, "");
  }
  /** Stacked otherwise: the limits narrow the map and the counts too. */
  function stacked() { under = undo = null; lately = new Set(); keep(); drawStack(); $("list").scrollTop = 0; drawAll(); }
  const STACKED = (by) => shows.stack.some((l) => l.by === by);
  /** One of the stack pressed: what to show of it, any number of them, and where it stands. The menu stays for the next. */
  function levelMenu(at, level) {
    const { of, order } = BY[level.by], count = {}, i = shows.stack.indexOf(level);
    for (const s of wanted(level)) if (!shows.kinds.length || shows.kinds.includes(s.kind)) for (const x of of(s)) count[x] = (count[x] || 0) + 1;
    const names = [...new Set([...Object.keys(count), ...level.only])].sort(alpha(order));
    const pick = (only) => () => { level.only = only; stacked(); levelMenu($("stack").children[i].firstChild, level); };
    const move = (to) => () => { shows.stack.splice(i, 1); shows.stack.splice(to, 0, level); stacked(); };
    Kit.menu(at, [
      { label: "All", on: !level.only.length, act: pick([]) },
      ...names.map((x) => ({ label: x, sub: String(count[x] || 0), on: level.only.includes(x), act: pick(level.only.includes(x) ? level.only.filter((y) => y !== x) : [...level.only, x]) })),
      ...(shows.stack.length > 1 ? ["sep"] : []),
      ...(i > 0 ? [{ label: "Move earlier", act: move(i - 1) }] : []),
      ...(i < shows.stack.length - 1 ? [{ label: "Move later", act: move(i + 1) }] : []),
    ], { dots: true });
  }
  function drawStack() {
    const pills = shows.stack.map((level) => {
      const { name } = BY[level.by], { only } = level;
      const said = only.length ? `${name}: ${only.length > 2 ? `${only.length} picked` : only.join(", ")}` : name;
      const p = el("span", { class: `chip${only.length ? " on" : ""}` },
        el("button", { class: "what", title: only.length > 2 ? only.join(", ") : null, "aria-haspopup": "menu", onclick: (e) => (Kit.openedBy() === e.currentTarget ? Kit.popAway() : levelMenu(e.currentTarget, level)) }, said),
        el("button", { class: "x-btn", "aria-label": `Remove ${name}`, onclick: () => { shows.stack = shows.stack.filter((l) => l !== level); stacked(); } }, "×"));
      // Carried onto another, it takes that one's place.
      Kit.draggable(p, { level }, { ignore: ".x-btn" });
      Kit.dropZone(p, { accepts: (d) => d.level && d.level !== level, where: () => null, drop: ({ level: d }) => {
        const to = shows.stack.indexOf(level);
        shows.stack = shows.stack.filter((l) => l !== d);
        shows.stack.splice(to, 0, d);
        stacked();
      } });
      return p;
    });
    const left = Object.entries(BY).filter(([k]) => !STACKED(k)).sort(([, a], [, b]) => a.name.localeCompare(b.name));
    const add = el("button", { class: "t-btn small", "aria-haspopup": "menu", onclick: () => (Kit.openedBy() === add ? Kit.popAway() : Kit.menu(add, left.map(([by, { name }]) => ({ label: name, act: () => { shows.stack.push({ by, only: [] }); stacked(); } })))) }, pills.length ? "+ Then by" : "+ Group by");
    $("stack").replaceChildren(...pills, ...(left.length ? [add] : []));
    $("order").textContent = (ORDERS[shows.order] || ORDERS.pressing).name;
  }
  $("order").addEventListener("click", () => (Kit.openedBy() === $("order") ? Kit.popAway() : Kit.menu($("order"), Object.entries(ORDERS).map(([k, o]) => ({ label: o.name, on: shows.order === k, act: () => { shows.order = k; keep(); drawStack(); $("list").scrollTop = 0; drawList(); } })), { dots: true })));
  drawStack();
  let typing = null;
  Kit.searchBox($("find")).addEventListener("input", () => {
    clearTimeout(typing);
    typing = setTimeout(() => { find = $("find").value.toLowerCase().split(/\s+/).filter(Boolean); under = undo = null; $("list").scrollTop = 0; drawAll(); }, 120);
  });

  // What is listed, for the button that marks it; and what it marked last, to be put back.
  let listed = [], undo = null;
  $("sread").addEventListener("click", () => {
    if (undo) { mark(undo, false); undo = null; } else {
      undo = listed.filter((s) => !isRead(s));
      mark(undo, true);
      lately = new Set();
      under = chosen = null;
    }
    drawAll();
  });
  function drawList() {
    const all = showing(), [w, h] = size(), seen = new Set(marks.flatMap((m) => m.stories.map((s) => s.id)));
    let list, name;
    if (under) {
      list = all.filter((s) => under.includes(s.id));
      const places = [...new Set(list.map((s) => s.place.name))];
      name = places.length > 3 ? `${places.slice(0, 2).join(", ")} and ${places.length - 2} more places` : places.join(", ");
    } else {
      const whole = view && view.scale <= NewsMap.kept({ x: .5, y: .4, scale: 1 }, w, h).scale * 1.05;
      // The whole world: those whose words name no place too. Closer: what the map shows, and the one being read.
      list = whole ? all : all.filter((s) => seen.has(s.id) || s.id === chosen);
      name = `${list.length} ${list.length === 1 ? "story" : "stories"}${whole ? "" : " in view"}`;
    }
    listed = list;
    $("sname").textContent = name;
    $("sread").textContent = undo ? "Undo" : "Mark all read";
    $("sread").hidden = !undo && list.every(isRead);
    $("sback").hidden = !under;
    const was = $("list").scrollTop;
    $("list").style.setProperty("--deep", shows.stack.length);
    $("list").replaceChildren(...(list.length ? rows(list) : [Kit.empty(stories.length ? (shows.state === "unread" ? "Nothing unread" : "Nothing here") : mutedAll ? "Every source is muted" : "Reading the news…")]));
    $("list").scrollTop = was;
  }
  $("sback").addEventListener("click", () => { under = null; chosen = null; $("list").scrollTop = 0; drawMap(); drawList(); });

  // ---------------------------------------------------------------- what is shown

  function drawLook() {
    map.dataset.look = shows.look;
    $("credit").textContent = "";
    Kit.seg($("look"), [["line", "Lines"], ["crt", "CRT"], ["satellite", "Satellite"]], shows.look, (look) => { shows.look = look; keep(); drawLook(); if (view) moved(); });
  }
  function drawControls() {
    const set = (key) => (v) => { shows[key] = v; under = undo = null; lately = new Set(); keep(); drawAll(); };
    // All, or those picked, as the kinds are.
    const picked = (u) => (u === "all" ? !shows.urgent.length : shows.urgent.includes(u));
    const levels = [["all", "All"], ["regular", "Regular"], ["major", "Major"], ["breaking", "Breaking"]];
    Kit.seg($("urgent"), levels, null, (u) => set("urgent")(u === "all" ? [] : picked(u) ? shows.urgent.filter((x) => x !== u) : [...shows.urgent, u]));
    [...$("urgent").children].forEach((b, i) => { const on = picked(levels[i][0]); b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); });
    // Each with the sign it has on the map.
    const [, , big, now] = $("urgent").children;
    big.prepend(el("i", { class: "ring" }));
    now.prepend(bolt());
    Kit.seg($("hours"), [[6, "6 hours"], [24, "Day"], [48, "2 days"]], shows.hours, (h) => { if (bridge) bridge.hours(h); set("hours")(h); });
    Kit.seg($("state"), [["any", "All"], ["unread", "Unread"], ["read", "Read"]], shows.state, set("state"));
    // The kinds, as the Library's glance has them: All, or those picked, each pressed again to leave out; none picked is All.
    const count = {}, all = wanted();
    for (const s of all) count[s.kind] = (count[s.kind] || 0) + 1;
    const chip = (k, name, n) => {
      const on = k === "all" ? !shows.kinds.length : shows.kinds.includes(k);
      const c = el("button", { class: `chip${on ? " on" : ""}`, "aria-pressed": String(on), onclick: () => {
        shows.kinds = k === "all" ? [] : on ? shows.kinds.filter((x) => x !== k) : [...shows.kinds, k];
        under = undo = null; lately = new Set(); keep(); drawAll();
      } });
      if (k !== "all") { c.innerHTML = ICONS[k](); c.style.setProperty("--k", `var(--k-${k})`); }
      c.append(name, el("small", {}, String(n || 0)));
      return c;
    };
    $("kinds").replaceChildren(chip("all", "All", all.length), ...Object.entries(KINDS).map(([k, name]) => chip(k, name, count[k])));
  }
  /** The buttons at once, what they change a frame later: the map takes a moment, and a press must not wait for it to light. */
  let drawingAll = 0;
  function drawAll() {
    drawControls();
    cancelAnimationFrame(drawingAll);
    drawingAll = requestAnimationFrame(() => setTimeout(() => { drawMap(); drawList(); }));
  }
  /** Who answered: the button's color (some feed did not, or none did), and the list under it as it is pointed at. */
  let mutedAll = false;
  function answered(sources, muted) {
    const all = Object.entries(sources).sort(([a], [b]) => a.localeCompare(b)), none = all.length && all.every(([, [n]]) => !n);
    $("againbox").dataset.state = none ? "none" : all.some(([, [n, of]]) => n < of) ? "some" : "";
    mutedAll = !all.length && muted.length > 0;
    const turn = (name, on) => el("button", { class: "t-btn small", "aria-label": `${on ? "Mute" : "Unmute"} ${name}`, onclick: () => bridge && bridge.mute(name, on) }, on ? "Mute" : "Unmute");
    const line = ([name, [n, of]]) => el("div", { class: n === of ? "" : n ? "some" : "none" }, el("span", {}, name), n && n < of ? el("small", {}, `${n} of ${of} feeds`) : null, turn(name, true));
    const part = (head, some) => (some.length ? [el("b", {}, head), ...some.map(line)] : []);
    $("sources").replaceChildren(...part("Unavailable", all.filter(([, [n]]) => !n)), ...part("Available", all.filter(([, [n]]) => n)),
      ...(muted.length ? [el("b", {}, "Muted"), ...muted.map((name) => el("div", { class: "muted" }, el("span", {}, name), turn(name, false)))] : []));
    $("sources").classList.toggle("empty", !all.length && !muted.length);
  }
  function came(text) {
    const got = JSON.parse(text);
    $("again").disabled = false;
    answered(got.sources || {}, got.muted || []);
    if (got.error) { Kit.say($("msg"), got.error, true, 0); if (!stories.length) $("list").replaceChildren(Kit.empty(got.error)); return; }
    stories = got.stories;
    read = got.at;
    if (read) Kit.say($("msg"), `Read ${Kit.ago(read * 1000)}`, false, 0);
    drawAll();
  }
  function load(afresh = false) {
    if (!bridge) return;
    $("again").disabled = true;
    setTimeout(() => { $("again").disabled = false; }, 15000);
    bridge.hours(shows.hours);
    bridge.read(afresh);
    if (!names.length) bridge.places((text) => { names = JSON.parse(text); if (view) drawLand(); });
  }
  $("again").innerHTML = Icons.refresh();
  $("again").addEventListener("click", () => load(true));

  // ---------------------------------------------------------------- coming and going

  $("grow").addEventListener("click", () => bridge && bridge.grow());
  $("close").addEventListener("click", () => bridge && bridge.closeWindow());
  $("grow").innerHTML = Icons.grow();
  $("grow").title = "Open as a window";
  $("grow").hidden = WINDOW;
  $("close").innerHTML = Icons.close();
  $("close").title = "Close";
  $("close").hidden = !WINDOW;
  document.addEventListener("pointerdown", (e) => { if (!WINDOW && e.target === document.documentElement && bridge && surface.up) bridge.file(); });
  window.pressedAt = Surface.outside(() => !WINDOW && surface.up && bridge);
  for (const t of ["pointerdown", "keydown", "wheel"]) addEventListener(t, () => bridge && bridge.activity(), { capture: true, passive: true });

  // ---------------------------------------------------------------- coming and going

  function how() {
    const m = surface.motion || {};
    return { kind: m.motion, speed: m.speed, edge: "top", flush: false, viewport: surface.viewport,
      shown: () => bridge && bridge.drawn(),
      rules: (rule, rel, P) => { const h = document.querySelector("header").getBoundingClientRect(); rule(rel(P.left, h.bottom), rel(P.right, h.bottom)); } };
  }
  function onState(s) {
    const was = surface;
    surface = s;
    if (view) requestAnimationFrame(drawMap); // the theme may have changed under the canvas
    if (WINDOW) return;
    if (s.up && !was.up) { Motion.arrive(document.body, how()); load(); }
  }
  drawLook();
  drawControls();
  Surface.connect({ onState }).then((b) => {
    bridge = b;
    b.marks.connect(marked);
    b.stories.connect(came);
    b.leave.connect(() => {
      if (WINDOW) return;
      surface = { ...surface, up: false };
      const going = Motion.leave(document.body, how());
      if (going) going.onfinish = () => bridge.left(); else bridge.left();
    });
    if (WINDOW || surface.up) load();
  });
})();
