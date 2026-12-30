// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// A glance's graph (glanceview.js): what the glance holds, drawn as how it is tied — a small force simulation of
// its own (repulsion, springs along the ties, a pull to the middle), the project pinned at the centre. Made by
// GlanceView, which gives it its parts and what it knows; it keeps only the drawing and its own preferences.

"use strict";

/**
 * @param gv  from GlanceView: its parts (ui, el, store, still), the kinds (GROUPS, KNOWN, groupOf), what is shown
 *            (isRoot, query, matches, shown, things), what it does (walkTo, reset, open, suggestedShown, taskMenu), and, read as
 *            they are now, data(), kindOn() and showSuggested().
 */
window.GlanceGraph = (gv) => {
  const { still, el, store, ui, GROUPS, KNOWN, groupOf, isRoot, query, matches, shown, things, walkTo, reset, open, suggestedShown, taskMenu } = gv;
  const cv = ui.cv;
  const ctx = cv.getContext("2d");
  let nodes = [], edges = [], byKey = new Map(), adj = new Map();
  let vis = [], visEdges = [];          // what is drawn, after the filters
  let alpha = 0, target = 0, warm = false, laid = false, warmSeq = 0;
  let cam = { s: 1, x: 0, y: 0 };       // screen = world × s + (x, y), CSS pixels
  let W = 0, H = 0, dpr = 1;
  let hover = null, frame = 0, chosen = null;
  let pal = {};

  // The graph's look and pull, as the Display panel sets them (kept), and as they start:
  // close together, a light push, ties drawn heavy, small type.
  const DISPLAY = { size: 1.1, distance: 55, repel: 50, gravity: 9, labels: "hubs", text: 9, line: 2.25 };
  let gs = { ...DISPLAY, ...store.get("talaris.glance.display", {}) };
  // Set aside, as in Obsidian's graph: a thing dragged and let go stays where it was put, held out of the
  // flow — remembered for the thing at the middle it was set aside round, where the middle is 0,0.
  // Right-click lets one go back in; the Display panel lets them all go.
  let aside = store.get("talaris.glance.aside", {});
  const asideHere = () => (gv.data() && aside[gv.data().root]) || {};
  function keepAside(n, put) {
    if (!gv.data()) return;
    const here = { ...asideHere() };
    if (put) here[n.key] = [Math.round(n.fx), Math.round(n.fy)]; else delete here[n.key];
    if (Object.keys(here).length) aside[gv.data().root] = here; else delete aside[gv.data().root];
    store.set("talaris.glance.aside", aside);
  }
  const SPRING = 0.08, DAMP = 0.6, CUT2 = 520 * 520;
  const DECAY = 0.015, ALPHA_MIN = 0.002, WARM_TICKS = 300;

  // The canvas cannot read var(), so each color is resolved once per theme on a hidden element.
  function palette() {
    const probe = ui.probe;
    const read = (v) => { probe.style.color = ""; probe.style.color = v; return getComputedStyle(probe).color; };
    pal = { line: read("var(--line)"), text: read("var(--text)"), muted: read("var(--muted)"), accent: read("var(--accent)"), surface: read("var(--surface)") };
    for (const [k] of GROUPS) pal[k] = read(`var(--k-${k})`);
    pal.font = getComputedStyle(document.documentElement).getPropertyValue("--font").trim() || "system-ui, sans-serif";
    need();
  }

  const radius = (n) => (isRoot(n) ? 11 : Math.min(14, 3.5 + Math.sqrt(n.deg) * 1.8)) * gs.size;

  /** A new glance: the nodes kept where they were by key, so a refresh does not throw the picture. */
  function load(d) {
    const before = byKey;
    // Walked to something already on show: the world moved so it is the middle, and the
    // camera with it, so nothing jumps — then the view glides it to the centre.
    const was0 = before.get(d.root);
    const ox = was0 ? was0.x : 0, oy = was0 ? was0.y : 0;
    if (was0 && (ox || oy)) { cam.x += ox * cam.s; cam.y += oy * cam.s; }
    byKey = new Map();
    nodes = d.nodes.map((src) => {
      const was = before.get(src.key);
      const n = { ...src, x: 0, y: 0, vx: 0, vy: 0, fx: null, fy: null, deg: 0, fresh: !was };
      if (was) { n.x = was.x - ox; n.y = was.y - oy; } else seed(n);
      if (isRoot(n)) { n.fx = 0; n.fy = 0; n.x = 0; n.y = 0; }
      else {
        const put = (aside[d.root] || {})[n.key];
        if (put) { n.fx = n.x = put[0]; n.fy = n.y = put[1]; }
      }
      byKey.set(n.key, n);
      return n;
    });
    adj = new Map(nodes.map((n) => [n.key, new Set()]));
    edges = [];
    for (const e of d.edges || []) {
      const s = byKey.get(e.from), t = byKey.get(e.to);
      if (!s || !t || s === t) continue;
      edges.push({ s, t, how: e.how, sug: Boolean(e.suggested) });
      adj.get(s.key).add(t.key);
      adj.get(t.key).add(s.key);
    }
    for (const n of nodes) n.deg = adj.get(n.key).size;
    // What is new starts beside something it is tied to that was already placed.
    for (const n of nodes) {
      if (!n.fresh || isRoot(n)) continue;
      const by = [...adj.get(n.key)].map((k) => byKey.get(k)).find((m) => m && !m.fresh);
      if (by) { const a = Math.random() * Math.PI * 2; n.x = by.x + Math.cos(a) * gs.distance; n.y = by.y + Math.sin(a) * gs.distance; }
    }
    hover = null;
    chosen = null;
    ui.gtip.hidden = true;
    // Mostly kept, it only needs stirring; mostly new, the whole warm-up.
    // Walked, it moves there to be seen, however much is new, unless things are set not to move.
    const kept = nodes.filter((n) => !n.fresh).length;
    const most = kept >= nodes.length / 2;
    const stir = laid && (most || !still());
    laid = stir;
    pick();
    clearTimeout(settling);
    if (!ui.graph.hidden) {
      show();
      if (stir) {
        heat(most ? 0.6 : 1);
        glideHome();
        // Much of it new: all of it in view, once it has spread.
        if (kept < nodes.length * 0.8) settling = setTimeout(() => glideTo(fitScale()), 700);
      }
    }
  }

  // Seeded by kind around the middle, its own nearer than what is one step out, so it settles fast.
  function seed(n) {
    const i = Math.max(0, GROUPS.findIndex(([k]) => k === groupOf(n)));
    const a = (i / GROUPS.length) * Math.PI * 2 + (Math.random() - 0.5) * 0.9;
    const r = (n.own ? 90 : 190) + Math.random() * 110;
    n.x = Math.cos(a) * r;
    n.y = Math.sin(a) * r;
  }

  function pick() {
    vis = nodes.filter(shown);
    const on = new Set(vis);
    visEdges = edges.filter((e) => on.has(e.s) && on.has(e.t));
    drawLegend();
    const g = ui.gempty;
    g.hidden = vis.length > 1 || !gv.data();
    g.textContent = gv.data() && !things().length ? "Nothing in this project yet" : "Nothing of those kinds";
  }

  // The layout's arithmetic in typed arrays: written into a node's own x and vx for every pair, each new
  // value was a fresh number on the heap — ~4 GB thrown away in ten seconds for a glance of 400 things,
  // which Chromium let pile up to 500 MB before collecting (2026-11-20, Home in the Library). A node's
  // own fields are written once a step now.
  let PX = new Float64Array(0), PY = new Float64Array(0), VX = new Float64Array(0), VY = new Float64Array(0);
  let tickGen = 0;
  function tick() {
    const n = vis.length, a = alpha;
    if (PX.length < n) { const m = n * 2; PX = new Float64Array(m); PY = new Float64Array(m); VX = new Float64Array(m); VY = new Float64Array(m); }
    const gen = ++tickGen;
    for (let i = 0; i < n; i++) {
      const p = vis[i];
      p._i = i; p._t = gen;
      PX[i] = p.x; PY[i] = p.y; VX[i] = p.vx; VY[i] = p.vy;
    }
    const repel = gs.repel * a;
    for (let i = 0; i < n; i++) {
      const px = PX[i], py = PY[i];
      let vx = 0, vy = 0;
      for (let j = i + 1; j < n; j++) {
        let dx = PX[j] - px, dy = PY[j] - py, d2 = dx * dx + dy * dy;
        if (d2 > CUT2) continue;
        if (d2 < 1) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; d2 = 1; }
        const f = repel / d2;
        vx -= dx * f; vy -= dy * f;
        VX[j] += dx * f; VY[j] += dy * f;
      }
      VX[i] += vx; VY[i] += vy;
    }
    for (const e of visEdges) {
      // Only between things on show: the rest are not moved this step.
      if (e.s._t !== gen || e.t._t !== gen) continue;
      const si = e.s._i, ti = e.t._i;
      const dx = PX[ti] - PX[si], dy = PY[ti] - PY[si];
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      // The busier end moves less, so hubs hold still and their leaves come to them.
      const l = ((d - gs.distance) / d) * a * SPRING;
      const ws = e.t.deg / (e.s.deg + e.t.deg || 1);
      VX[ti] -= dx * l * (1 - ws); VY[ti] -= dy * l * (1 - ws);
      VX[si] += dx * l * ws; VY[si] += dy * l * ws;
    }
    const pull = gs.gravity * 0.001 * a;
    for (let i = 0; i < n; i++) {
      const p = vis[i];
      if (p.fx != null) { p.x = p.fx; p.y = p.fy; p.vx = 0; p.vy = 0; continue; }
      // Gravity, set as a whole number for the slider: 12 is a pull of 0.012.
      const vx = (VX[i] - PX[i] * pull) * DAMP, vy = (VY[i] - PY[i] * pull) * DAMP;
      p.vx = vx; p.vy = vy;
      p.x = PX[i] + vx; p.y = PY[i] + vy;
    }
    alpha += (target - alpha) * DECAY;
  }
  const hot = () => alpha > ALPHA_MIN || target > 0;

  /** The warm-up, off-screen and a slice at a time, so the page keeps answering while it runs. */
  function warmUp() {
    const seq = ++warmSeq;
    warm = true;
    alpha = 1;
    let done = 0;
    const slice = () => {
      if (seq !== warmSeq) return;
      const t0 = performance.now();
      while (done < WARM_TICKS && performance.now() - t0 < 10) { tick(); done++; }
      if (done < WARM_TICKS) { setTimeout(slice, 0); return; }
      warm = false;
      laid = true;
      fit();
      need();
    };
    slice();
  }

  function heat(to) { alpha = Math.max(alpha, to); need(); }

  function show() {
    resize();
    // The filters may have changed while the list was on show.
    pick();
    if (!gv.data()) return;
    if (!laid && !warm) warmUp();
    else need();
  }
  function filtered() {
    pick();
    if (hover && !vis.includes(hover)) { hover = null; ui.gtip.hidden = true; }
    if (laid) heat(0.3);
    else need();
  }

  // ------------------------------------------------------------ the camera

  function resize() {
    const r = ui.graph.getBoundingClientRect();
    dpr = window.devicePixelRatio || 1;
    const w = Math.round(r.width), h = Math.round(r.height);
    if (w === W && h === H && cv.width === Math.round(w * dpr)) return;
    const first = !W || !H;
    // Kept centred on the same world point as it grows or shrinks.
    cam.x += (w - W) / 2; cam.y += (h - H) / 2;
    W = w; H = h;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    if (first) { cam.x = W / 2; cam.y = H / 2; if (laid) fit(); }
    need();
  }
  new ResizeObserver(resize).observe(ui.graph);

  // The camera glided so the middle sits at the centre, at the zoom it is at.
  let lastClick = { node: null, at: 0, x: 0, y: 0 }, glide = 0, settling = 0;
  const glideHome = () => glideTo(cam.s);
  function glideTo(s) {
    const from = { ...cam }, to = { s, x: W / 2, y: H / 2 };
    const t0 = performance.now(), seq = ++glide;
    const step = (t) => {
      if (seq !== glide) return;
      const k = Math.min(1, (t - t0) / 260), e = 1 - Math.pow(1 - k, 3);
      cam = { s: from.s + (to.s - from.s) * e, x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e };
      need();
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /** Everything in view, with the middle — the project, or the thing walked to — at the centre. */
  function fit() {
    if (!W || !H) return;
    glide++;
    cam = { s: fitScale(), x: W / 2, y: H / 2 };
    need();
  }
  // The middle is the world's origin: what is furthest from it, either way, sets the zoom.
  function fitScale() {
    const list = vis.length ? vis : nodes;
    let rx = 1, ry = 1;
    for (const n of list) { rx = Math.max(rx, Math.abs(n.x)); ry = Math.max(ry, Math.abs(n.y)); }
    const pad = 48;
    return Math.max(0.2, Math.min(2, Math.min((W / 2 - pad) / rx, (H / 2 - pad) / ry)));
  }
  const toWorld = (sx, sy) => [(sx - cam.x) / cam.s, (sy - cam.y) / cam.s];

  function hit(sx, sy) {
    let best = null, bestD = Infinity;
    for (const n of vis) {
      const dx = n.x * cam.s + cam.x - sx, dy = n.y * cam.s + cam.y - sy;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < radius(n) * cam.s + 4 && d < bestD) { best = n; bestD = d; }
    }
    return best;
  }

  // ------------------------------------------------------------ drawing

  // Only while something moves or is hovered: one frame asked for at a time.
  function need() { if (!frame) frame = requestAnimationFrame(step); }
  function step() {
    frame = 0;
    if (ui.graph.hidden || warm) return;
    if (hot()) { tick(); if (vis.length < 250) tick(); }
    draw();
    if (hot()) need();
  }

  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (!vis.length) return;
    const q = query();
    const near = hover ? adj.get(hover.key) : null;
    const lit = (n) => (hover ? n === hover || near.has(n.key) : matches(n, q));
    const dim = Boolean(hover || q);

    ctx.save();
    ctx.translate(cam.x, cam.y);
    ctx.scale(cam.s, cam.s);
    // Ties: the quiet ones in one stroke, the lit ones over them.
    ctx.lineWidth = gs.line / cam.s;
    ctx.strokeStyle = pal.line;
    ctx.globalAlpha = dim ? 0.25 : 1;
    ctx.beginPath();
    const bright = [];
    for (const e of visEdges) {
      if (e.sug) continue;
      const on = hover ? e.s === hover || e.t === hover : q ? matches(e.s, q) && matches(e.t, q) : true;
      if (dim && on) { bright.push(e); continue; }
      ctx.moveTo(e.s.x, e.s.y); ctx.lineTo(e.t.x, e.t.y);
    }
    ctx.stroke();
    if (bright.length) {
      ctx.globalAlpha = 1;
      ctx.strokeStyle = hover ? pal.accent : pal.muted;
      ctx.lineWidth = (hover ? 1.4 : 1) * gs.line / cam.s;
      ctx.beginPath();
      for (const e of bright) { ctx.moveTo(e.s.x, e.s.y); ctx.lineTo(e.t.x, e.t.y); }
      ctx.stroke();
    }
    // Suggested ties: dashed, in the accent, quieter than what is tied.
    const sugs = visEdges.filter((e) => e.sug);
    if (sugs.length) {
      ctx.globalAlpha = dim ? 0.35 : 0.75;
      ctx.strokeStyle = pal.accent;
      ctx.lineWidth = gs.line * 0.8 / cam.s;
      ctx.setLineDash([5 / cam.s, 4 / cam.s]);
      ctx.beginPath();
      for (const e of sugs) { ctx.moveTo(e.s.x, e.s.y); ctx.lineTo(e.t.x, e.t.y); }
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // Past the edge: a thing whose ties go on beyond what is shown has them as short
    // spikes in their far end's color, out away from the middle, fading to nothing.
    for (const n of vis) if (n.beyond) spikes(n, dim && !lit(n) ? 0.25 : 1);
    // Nodes: its own filled, one step out a ring, so the two read apart.
    for (const n of vis) {
      const r = radius(n), c = pal[groupOf(n)] || pal.muted;
      ctx.globalAlpha = dim && !lit(n) ? 0.25 : 1;
      ctx.beginPath();
      ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
      if (n.own || isRoot(n)) { ctx.fillStyle = c; ctx.fill(); }
      else if (n.sugOnly) {
        // Only suggested: a dashed ring, so it reads as not tied yet.
        ctx.fillStyle = pal.surface; ctx.fill(); ctx.lineWidth = 1.4 / cam.s; ctx.strokeStyle = c;
        ctx.setLineDash([3 / cam.s, 2.5 / cam.s]); ctx.stroke(); ctx.setLineDash([]);
      }
      else { ctx.fillStyle = pal.surface; ctx.fill(); ctx.lineWidth = 1.6 / cam.s; ctx.strokeStyle = c; ctx.stroke(); }
      if (isRoot(n)) {
        ctx.beginPath();
        ctx.arc(n.x, n.y, r + 3.5 / cam.s, 0, Math.PI * 2);
        ctx.lineWidth = 2 / cam.s; ctx.strokeStyle = pal.accent; ctx.stroke();
      }
      // The one centred on: ringed in the accent, so where the walk is stays plain.
      if (n === chosen && !isRoot(n)) {
        ctx.beginPath();
        ctx.arc(n.x, n.y, r + 3.5 / cam.s, 0, Math.PI * 2);
        ctx.lineWidth = 2 / cam.s; ctx.strokeStyle = pal.accent; ctx.stroke();
      }
      // Set aside: a faint dashed ring, so it reads as held where it was put.
      if (!isRoot(n) && n.fx != null && !(press && press.node === n)) {
        ctx.beginPath();
        ctx.arc(n.x, n.y, r + 3 / cam.s, 0, Math.PI * 2);
        ctx.lineWidth = 1 / cam.s; ctx.strokeStyle = pal.muted;
        ctx.setLineDash([2 / cam.s, 2 / cam.s]); ctx.stroke(); ctx.setLineDash([]);
      }
      if (n === hover) {
        ctx.beginPath();
        ctx.arc(n.x, n.y, r + 2.5 / cam.s, 0, Math.PI * 2);
        ctx.lineWidth = 1.5 / cam.s; ctx.strokeStyle = pal.text; ctx.stroke();
      }
    }
    ctx.restore();

    // Labels in screen space, so they stay crisp; their size follows the zoom within bounds.
    const size = gs.text * Math.max(0.85, Math.min(1.5, cam.s));
    ctx.font = `${size}px ${pal.font}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillStyle = pal.text;
    for (const n of vis) {
      // Labels: on every thing, on the busier ones (and all when zoomed in), or only as pointed at.
      const always = gs.labels === "all" || (gs.labels === "hubs" && (isRoot(n) || n.deg >= 3 || cam.s > 1.4)) || (gs.labels === "hover" && isRoot(n));
      const wanted = hover ? lit(n) && (always || n === hover || near.has(n.key)) : q ? matches(n, q) : always;
      if (!wanted) continue;
      const sx = n.x * cam.s + cam.x, sy = n.y * cam.s + cam.y + radius(n) * cam.s + 3;
      if (sx < -100 || sx > W + 100 || sy < -20 || sy > H + 20) continue;
      ctx.globalAlpha = dim && !lit(n) ? 0.25 : 1;
      const t = String(n.title || "Untitled");
      ctx.fillText(t.length > 40 ? `${t.slice(0, 38)}…` : t, sx, sy);
    }
    ctx.globalAlpha = 1;
    if (hover) placeTip();
  }

  const MOST_SPIKES = 7;
  const SPIKE_STEPS = 3;
  const fade = (c, a) => { const m = String(c).match(/[\d.]+/g) || [0, 0, 0]; return `rgba(${m[0]}, ${m[1]}, ${m[2]}, ${a})`; };
  function spikes(n, alpha) {
    const kinds = Object.entries(n.beyond).map(([k, c]) => [KNOWN.has(k) ? k : "other", c]).filter(([k]) => gv.kindOn(k));
    const total = kinds.reduce((a, [, c]) => a + c, 0);
    if (!total) return;
    // A few, shared out by how many of each kind lie past it; at least one for each kind.
    const lines = [];
    for (const [k, c] of kinds) for (let i = 0, m = Math.max(1, Math.round((c / total) * Math.min(MOST_SPIKES, total))); i < m; i++) lines.push(k);
    const out = isRoot(n) ? 0 : Math.atan2(n.y, n.x);
    const spread = isRoot(n) ? Math.PI * 2 : Math.min(Math.PI * 0.9, 0.35 * lines.length);
    const r = radius(n), len = gs.distance * 0.45;
    ctx.lineWidth = gs.line / cam.s;
    ctx.globalAlpha = alpha;
    lines.forEach((k, i) => {
      const a = out + (lines.length === 1 ? 0 : (isRoot(n) ? (i / lines.length) * spread : -spread / 2 + (i / (lines.length - 1)) * spread));
      const x0 = n.x + Math.cos(a) * r, y0 = n.y + Math.sin(a) * r;
      const x1 = n.x + Math.cos(a) * (r + len), y1 = n.y + Math.sin(a) * (r + len);
      // Fading out in steps, not a gradient: a gradient made anew for every spike on every frame was kept by
      // Chromium's drawing, ~500 MB for a glance of 400 things (2026-11-20, Home in Files).
      const c = pal[k] || pal.muted;
      for (let s = 0; s < SPIKE_STEPS; s++) {
        const f0 = s / SPIKE_STEPS, f1 = (s + 1) / SPIKE_STEPS;
        ctx.strokeStyle = fade(c, 0.9 * (1 - f0));
        ctx.beginPath();
        ctx.moveTo(x0 + (x1 - x0) * f0, y0 + (y1 - y0) * f0);
        ctx.lineTo(x0 + (x1 - x0) * f1, y0 + (y1 - y0) * f1);
        ctx.stroke();
      }
    });
  }

  // "3 people, 1 task further": what the spikes stand for, in words.
  const ONE = { page: "page", canvas: "canvas", task: "task", file: "file", contact: "person", organization: "organization", event: "event", note: "note", conversation: "conversation", project: "project", other: "other" };
  const MANY = { page: "pages", canvas: "canvases", task: "tasks", file: "files", contact: "people", organization: "organizations", event: "events", note: "notes", conversation: "conversations", project: "projects", other: "others" };
  const further = (b) => Object.entries(b).map(([k, c]) => `${c} ${(c === 1 ? ONE : MANY)[KNOWN.has(k) ? k : "other"]}`).join(", ") + " further";

  function placeTip() {
    const tip = ui.gtip;
    const sx = hover.x * cam.s + cam.x, sy = hover.y * cam.s + cam.y;
    tip.hidden = false;
    const w = tip.offsetWidth, h = tip.offsetHeight;
    const off = radius(hover) * cam.s + 8;
    tip.style.left = `${Math.max(4, Math.min(W - w - 4, sx + off))}px`;
    tip.style.top = `${Math.max(4, Math.min(H - h - 4, sy - h - off < 4 ? sy + off : sy - h - off))}px`;
  }
  function setHover(n) {
    if (n === hover) return;
    hover = n;
    const tip = ui.gtip;
    // Only the lines it has: replaceChildren writes a left-out one as the word "null".
    if (n) tip.replaceChildren(...[el("div", {}, n.title || "Untitled"), n.sugOnly ? el("div", { class: "how" }, "Possible connection") : null,
      n.how && !isRoot(n) ? el("div", { class: "how" }, n.how) : null,
      n.beyond ? el("div", { class: "how" }, further(n.beyond)) : null].filter(Boolean));
    else tip.hidden = true;
    cv.classList.toggle("over", Boolean(n));
    need();
  }

  function drawLegend() {
    const have = new Set(vis.map(groupOf));
    ui.legend.replaceChildren(...GROUPS.filter(([k]) => have.has(k)).map(([k, name]) =>
      el("span", {}, el("i", { style: `background: var(--k-${k})` }), name)));
  }

  // ------------------------------------------------------------ the pointer

  let press = null;   // {x, y, node, moved, cam}
  const at = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  cv.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const [x, y] = at(e);
    const node = hit(x, y);
    press = { x, y, node, moved: false, cx: cam.x, cy: cam.y };
    cv.setPointerCapture(e.pointerId);
  });
  cv.addEventListener("pointermove", (e) => {
    const [x, y] = at(e);
    if (!press) { setHover(hit(x, y)); return; }
    if (!press.moved && Math.hypot(x - press.x, y - press.y) > 4) {
      press.moved = true;
      cv.classList.add(press.node ? "dragging" : "panning");
      // Held while dragged; the simulation warmed so the rest follows it.
      if (press.node && !isRoot(press.node)) target = 0.3;
    }
    if (!press.moved) return;
    if (press.node) {
      if (isRoot(press.node)) return;
      const [wx, wy] = toWorld(x, y);
      press.node.fx = wx; press.node.fy = wy;
      heat(0.3);
    } else {
      cam.x = press.cx + (x - press.x); cam.y = press.cy + (y - press.y);
      need();
    }
  });
  const release = (e) => {
    if (!press) return;
    const p = press;
    press = null;
    cv.classList.remove("dragging", "panning");
    // Dragged and let go: set aside where it was put, and kept so.
    if (p.node && !isRoot(p.node) && p.moved) { keepAside(p.node, true); target = 0; }
    // One click centres it, to walk the graph from it; a second, soon after on the same, opens it.
    // The second click is counted where the pointer is, not what is under it now: the first
    // set the view gliding, and the thing has moved from under the pointer since.
    if (e.type === "pointerup" && !p.moved) {
      const now = performance.now();
      const [x, y] = at(e);
      if (lastClick.node && now - lastClick.at < 380 && Math.hypot(x - lastClick.x, y - lastClick.y) < 8) {
        const n = lastClick.node;
        lastClick = { node: null, at: 0, x: 0, y: 0 };
        open(n);
      } else if (p.node) {
        lastClick = { node: p.node, at: now, x, y };
        // Marked at once; the glance round it follows when the core answers. The middle,
        // clicked, is already there: a second click opens it.
        if (!isRoot(p.node)) { chosen = p.node; need(); walkTo(p.node); }
      }
    }
    if (e.type === "pointerup") { const [x, y] = at(e); setHover(hit(x, y)); }
  };
  cv.addEventListener("pointerup", release);
  cv.addEventListener("pointercancel", release);
  cv.addEventListener("pointerleave", () => { if (!press) setHover(null); });
  // Right-click on a task: its menu, letting go of it there too. On anything else set aside: let go, back into the flow.
  cv.addEventListener("contextmenu", (e) => {
    const [x, y] = at(e);
    const n = hit(x, y);
    if (n && groupOf(n) === "task" && n.id && n.fx == null) { taskMenu(e, n); return; }
    if (!n || isRoot(n) || n.fx == null) return;
    e.preventDefault();
    n.fx = null; n.fy = null;
    keepAside(n, false);
    // Warm enough to come all the way back into its place.
    heat(1);
    need();
  });
  cv.addEventListener("wheel", (e) => {
    e.preventDefault();
    const [x, y] = at(e);
    const [wx, wy] = toWorld(x, y);
    const s = Math.max(0.2, Math.min(4, cam.s * Math.exp(-e.deltaY * 0.0015)));
    // About the pointer: the world point under it stays under it.
    cam = { s, x: x - wx * s, y: y - wy * s };
    need();
  }, { passive: false });
  ui.fit.addEventListener("click", fit);
  ui.reset.addEventListener("click", () => reset());

  // The Display panel: each change drawn at once, the layout stirred where it moves things, and kept.
  const ROWS = [
    ["size", "Node size", 0.5, 2.5, 0.1, (v) => `${Math.round(v * 100)}%`],
    ["distance", "Link distance", 30, 200, 5, (v) => `${v}`],
    ["repel", "Repulsion", 50, 1500, 50, (v) => `${v}`],
    ["gravity", "Gravity", 0, 60, 1, (v) => `${v}`],
    ["text", "Text size", 8, 18, 1, (v) => `${v}px`],
    ["line", "Line thickness", 0.5, 4, 0.25, (v) => `${v}`],
  ];
  const MOVES = new Set(["size", "distance", "repel", "gravity"]);
  function setDisplay(key, value) {
    gs = { ...gs, [key]: value };
    store.set("talaris.glance.display", gs);
    if (MOVES.has(key)) heat(0.35);
    need();
  }
  function drawDisplay() {
    const box = ui.display;
    box.replaceChildren(
      ...ROWS.map(([key, label, min, max, step, show]) => {
        const n = el("span", { class: "dv" }, show(gs[key]));
        const r = el("input", { type: "range", min, max, step, value: gs[key] });
        // The track lit up to the level, as every slider's (controls.css).
        const lit = () => r.style.setProperty("--fill", `${((r.value - min) / (max - min)) * 100}%`);
        lit();
        r.addEventListener("input", () => { setDisplay(key, Number(r.value)); n.textContent = show(gs[key]); lit(); });
        return el("label", { class: "drow" }, el("span", { class: "dl" }, label), r, n);
      }),
      el("div", { class: "drow" }, el("span", { class: "dl" }, "Suggestions"),
        el("span", { class: "seg dseg" }, ...[[true, "Show"], [false, "Hide"]].map(([k, l]) =>
          el("button", { class: gv.showSuggested() === k ? "on" : "", title: k ? "Suggested connections drawn in, dashed" : "Only what is connected",
            onclick: () => { suggestedShown(k); drawDisplay(); } }, l)))),
      el("div", { class: "drow" }, el("span", { class: "dl" }, "Labels"),
        el("span", { class: "seg dseg" }, ...[["all", "All"], ["hubs", "Main"], ["hover", "Hover"]].map(([k, l]) =>
          el("button", { class: gs.labels === k ? "on" : "", onclick: () => { setDisplay("labels", k); drawDisplay(); } }, l)))),
      el("div", { class: "drow dacts" },
        Object.keys(asideHere()).length ? el("button", { class: "t-btn", title: "Every thing set aside here back into the flow (or right-click one)",
          onclick: () => { for (const p of nodes) if (!isRoot(p) && p.fx != null) { p.fx = null; p.fy = null; } if (gv.data()) { delete aside[gv.data().root]; store.set("talaris.glance.aside", aside); } heat(1); drawDisplay(); need(); } }, "Let all go") : null,
        el("button", { class: "t-btn", title: "Lay it all out again from the start", onclick: () => { for (const p of nodes) if (!isRoot(p)) { p.x = (Math.random() - 0.5) * 300; p.y = (Math.random() - 0.5) * 300; } heat(1); } }, "Lay out again"),
        el("button", { class: "t-btn", title: "Back to how it came", onclick: () => { gs = { ...DISPLAY }; store.set("talaris.glance.display", gs); suggestedShown(true); heat(0.35); drawDisplay(); need(); } }, "Reset")));
  }
  ui.displayBtn.addEventListener("click", () => {
    const box = ui.display;
    box.hidden = !box.hidden;
    ui.displayBtn.classList.toggle("on", !box.hidden);
    if (!box.hidden) drawDisplay();
  });

  return { load, show, filtered, palette, need, fit, clear: () => { warmSeq++; warm = false; nodes = []; edges = []; vis = []; visEdges = []; byKey = new Map(); laid = false; pick(); need(); } };
};
