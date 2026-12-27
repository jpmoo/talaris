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
  const ICONS = { conflict: Icons.conflict, politics: Icons.organization, economy: Icons.economy, disaster: Icons.warn, justice: Icons.justice, health: Icons.heart, science: Icons.science, culture: Icons.culture, sport: Icons.trophy, other: Icons.news };
  const URGENT = { breaking: "Breaking", major: "Major" };

  let bridge = null, surface = { up: false };
  let stories = [], read = 0, names = [];
  let view = null, chosen = null, under = null; // the story open in the list; the stories of a marker pressed
  // What is shown is kept from one opening to the next.
  const shows = { kinds: [], urgent: "all", hours: 48, ...JSON.parse(localStorage.getItem("news") || "{}") };
  const keep = () => localStorage.setItem("news", JSON.stringify(shows));

  const map = $("map"), size = () => [map.clientWidth, map.clientHeight];
  const wanted = () => {
    const since = Date.now() / 1000 - shows.hours * 3600;
    return stories.filter((s) => s.at >= since && (shows.urgent === "all" || s.urgency === "breaking" || (shows.urgent === "major" && s.urgency === "major")));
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
  function drawLand() {
    const [w, h] = size(), dpr = devicePixelRatio || 1, c = $("land"), g = c.getContext("2d"), css = getComputedStyle(document.documentElement);
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, c.width, c.height);
    const k = view.scale * dpr;
    g.setTransform(k, 0, 0, k, (w / 2 - view.x * view.scale) * dpr, (h / 2 - view.y * view.scale) * dpr);
    g.strokeStyle = css.getPropertyValue("--muted");
    g.globalAlpha = .6;
    g.lineWidth = 1 / view.scale;
    if (outlines()) g.stroke(lines);
    // Names, once there is room: countries, then cities, none over another nor over a marker.
    if (view.scale < 1900) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.globalAlpha = .75;
    g.fillStyle = css.getPropertyValue("--muted");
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
    $("marks").replaceChildren(...marks.map((m) => {
      const s = m.stories[0], many = m.stories.length;
      const b = el("button", { class: `mk${m.stories.some((x) => x.id === chosen) ? " on" : ""}`, "data-u": s.urgency, "data-k": s.kind, title: `${s.title}${many > 1 ? ` and ${many - 1} more` : ""}`, onclick: () => press(m) });
      b.style.cssText = `left:${m.x}px;top:${m.y}px;--k:var(--k-${s.kind})`;
      b.innerHTML = ICONS[s.kind]();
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
    drawMap();
    drawList();
  }
  function go(to) { view = NewsMap.kept(to, ...size()); moved(); }
  const closer = (by, x, y) => go(NewsMap.zoomed(view, ...size(), by, x, y));

  const fingers = new Map();
  map.addEventListener("wheel", (e) => {
    e.preventDefault();
    const r = map.getBoundingClientRect();
    closer(Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * .003), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  map.addEventListener("dblclick", (e) => { if (e.target.closest("button")) return; const r = map.getBoundingClientRect(); closer(2, e.clientX - r.left, e.clientY - r.top); });
  map.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest("button")) return;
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

  function row(s) {
    const open = s.id === chosen, i = el("span", { class: "i" });
    i.innerHTML = ICONS[s.kind]();
    const facts = [s.place ? s.place.name : "", Kit.ago(s.at * 1000), s.outlets > 1 ? `${s.outlets} outlets` : s.told[0].outlet].filter(Boolean).join(" · ");
    const r = el("div", { class: `st${open ? " on" : ""}`, onclick: (e) => { if (!e.target.closest("button")) choose(s); } }, i,
      el("div", {}, el("b", {}, s.title), el("small", {}, ...(URGENT[s.urgency] ? [el("span", { class: "u" }, URGENT[s.urgency]), " · "] : []), facts),
        ...(open ? [...(s.summary && s.summary !== s.title ? [el("p", {}, s.summary)] : []),
          el("div", { class: "told" }, ...s.told.map((t) => el("button", { title: t.title, onclick: () => bridge && bridge.openUrl(t.link) }, `Read at ${t.outlet} `, el("span", {}, Kit.ago(t.at * 1000)))))] : [])));
    r.style.setProperty("--k", `var(--k-${s.kind})`);
    return r;
  }
  /** Pressed in the list: opened there, and brought into view on the map if it is out at the edge or lost in a crowd. */
  function choose(s) {
    chosen = chosen === s.id ? null : s.id;
    if (chosen && s.place && view.scale < 2600) go({ x: NewsMap.across(s.place.lon), y: NewsMap.down(s.place.lat), scale: 2600 });
    drawMap();
    drawList();
  }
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
    $("sname").textContent = name;
    $("sback").hidden = !under;
    const was = $("list").scrollTop;
    $("list").replaceChildren(...(list.length ? list.slice(0, 150).map(row) : [Kit.empty(stories.length ? "Nothing here" : "Reading the news…")]));
    $("list").scrollTop = was;
  }
  $("sback").addEventListener("click", () => { under = null; chosen = null; $("list").scrollTop = 0; drawMap(); drawList(); });

  // ---------------------------------------------------------------- what is shown

  function drawControls() {
    const set = (key) => (v) => { shows[key] = v; under = null; keep(); drawAll(); };
    Kit.seg($("urgent"), [["all", "All"], ["major", "Major"], ["breaking", "Breaking"]], shows.urgent, set("urgent"));
    Kit.seg($("hours"), [[6, "6 hours"], [24, "Day"], [48, "2 days"]], shows.hours, set("hours"));
    // The kinds, as the Library's glance has them: All, or those picked, each pressed again to leave out; none picked is All.
    const count = {}, all = wanted();
    for (const s of all) count[s.kind] = (count[s.kind] || 0) + 1;
    const chip = (k, name, n) => {
      const on = k === "all" ? !shows.kinds.length : shows.kinds.includes(k);
      const c = el("button", { class: `chip${on ? " on" : ""}`, "aria-pressed": String(on), onclick: () => {
        shows.kinds = k === "all" ? [] : on ? shows.kinds.filter((x) => x !== k) : [...shows.kinds, k];
        under = null; keep(); drawAll();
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
  function came(text) {
    const got = JSON.parse(text);
    $("again").disabled = false;
    if (got.error) { Kit.say($("msg"), got.error, true, 0); if (!stories.length) $("list").replaceChildren(Kit.empty(got.error)); return; }
    stories = got.stories;
    read = got.at;
    Kit.say($("msg"), `Read ${Kit.ago(read * 1000)}${got.missing.length ? `, without ${got.missing.join(", ")}` : ""}`, false, 0);
    drawAll();
  }
  function load(afresh = false) {
    if (!bridge) return;
    $("again").disabled = true;
    setTimeout(() => { $("again").disabled = false; }, 15000);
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
  drawControls();
  Surface.connect({ onState }).then((b) => {
    bridge = b;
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
