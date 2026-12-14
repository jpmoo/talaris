// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The Library: a project as a whole (Glance's view), everything suggested in it, and coming and going — loaded last,
// so every part is there when the first state arrives. Loaded after filespanel.js, as one of its parts (filespanel.html); they share the page's names
// — `$`, `api`, `bridge`, `project`, `rows`, `say`, `draw` — as one closure did before (spaghetti audit, 2026-12-14).

"use strict";

// ---------------------------------------------------------------- a project as a whole

// Everything it holds or touches, by the one piece Glance's window is also made of; what is chosen in it, its card on the right.
const glance = GlanceView({
  api,
  say,
  project: () => (project ? { id: project, name: projectName(project) } : { id: "*", name: "All projects" }),
  still: () => (surface.motion || {}).motion === "none",
  opener: { card: (key) => showCard(key, true).catch(failed), place: (n) => openGlanced(n) },
});
// No Read again: the glance is read again each time the Library opens, after a change made here, and after a sync.
$("glance").append(el("div", { class: "g-bar" }, glance.view, glance.steps, glance.kinds), glance.trail, glance.main);

// ---------------------------------------------------------------- everything suggested in a project

// Asked of the core thing by thing, each when the last is answered, and shown as they come: the core is never held up
// for a project of hundreds. Kept while it is the same project and this opening; the arrow reads it all again.
const REVIEW_KIND = { project: "project", note: "page", page: "page", canvas: "canvas", task: "task", file: "file", contact: "person", organization: "organization", event: "event", conversation: "conversation" };
let reviewOf = null;     // the project it was read for
let reviewSeq = 0;       // a newer reading stops an older one
let reviewBusy = false;
const REVIEW_STOP = "No more suggestions for this";

/** One thing's: its name to open its card, what is suggested, and turning it down whole. */
function reviewThing(n, counted) {
  const name = el("button", { class: "d-proj", title: "See its card", onclick: () => showCard(n.key, "said").catch(failed) }, n.title || "Untitled");
  const acts = el("span", { class: "acts" });
  const head = el("div", { class: "r-head" }, name, el("span", { class: "k" }, REVIEW_KIND[n.kind] || ""), el("span", { class: "sp" }), acts);
  const group = el("div", { class: "r-thing", hidden: "" }, head);
  const quiet = (on) => api("PUT", "/suggestions/quiet", { key: n.key, quiet: on }).then(() => list.again()).catch(failed);
  const list = Peek.suggestions(n.key, api, {
    bare: true,
    openKey: (key) => showCard(key, "said").catch(failed),
    changed: (res) => { say(res.said || "Done"); glanceOld = true; list.again(); },
    loaded: (found, stopped) => {
      const any = found.length > 0 || stopped;
      if (any) group.dataset.any = "1"; else delete group.dataset.any;
      group.hidden = !any;
      counted(n.key, found.length);
      acts.replaceChildren(stopped ? el("button", { class: "t-btn small", onclick: () => quiet(false) }, "Suggest again")
        : el("button", { class: "t-btn small", title: REVIEW_STOP, onclick: () => quiet(true) }, "Stop"));
      if (stopped) acts.prepend(el("span", { class: "k" }, "Not suggesting"));
    },
  });
  group.append(list);
  return { group, ready: list.ready };
}

async function review(again = false) {
  if (!again && (reviewOf === project)) return;
  const id = project;
  reviewOf = id;
  const seq = ++reviewSeq;
  reviewBusy = true;
  const counts = new Map();
  const status = el("span", {});
  const host = $("review");
  const things = el("div", {});
  const refresh = el("button", { class: "icon-btn gv-refresh", title: "Read it again", onclick: () => review(true) });
  refresh.innerHTML = glance.refresh.innerHTML;
  host.replaceChildren(el("div", { class: "r-status" }, status, el("span", { class: "sp" }), refresh), things);
  let of = 0, done = 0;
  const words = () => {
    const hits = [...counts.values()].reduce((a, b) => a + b, 0), holding = [...counts.values()].filter(Boolean).length;
    const found = hits ? `${hits} suggested, on ${holding} of ${of}` : reviewBusy ? "" : `Nothing suggested, on any of ${of}`;
    status.textContent = reviewBusy ? `Looking through ${done} of ${of}${found ? ` · ${found}` : ""}` : found;
  };
  const counted = (key, n) => { counts.set(key, n); words(); };
  words();
  try {
    const g = await api("GET", `/projects/${enc(id)}/glance?steps=1`);
    if (seq !== reviewSeq) return;
    // The project first, then its own things, the newest first.
    const own = g.nodes.filter((n) => n.own && !n.sugOnly && n.key !== g.root).sort((a, b) => String(b.updated || "").localeCompare(String(a.updated || "")));
    const root = g.nodes.find((n) => n.key === g.root);
    const list = [...(root ? [root] : []), ...own];
    of = list.length;
    words();
    for (const n of list) {
      // Put away, or looking at something else: it stops there, and is read again when next looked at.
      if (seq !== reviewSeq) return;
      if (!(surface.up || WINDOW) || !reviewing() || project !== id) { reviewOf = null; reviewBusy = false; return; }
      const t = reviewThing(n, counted);
      things.append(t.group);
      await t.ready;
      done++;
      words();
    }
    reviewBusy = false;
    words();
  } catch (e) { if (seq === reviewSeq) { reviewBusy = false; failed(e); } }
}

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
  glance.palette();
  // Opened on the project you are in, each time; All projects is a press away.
  if (project === null) project = s.project || "";
  // Opened on a thing: its card, from wherever the list was.
  // Taken only once the page can act on it: one arriving as the page first loads, before its bridge, is taken then.
  const asked = bridge && s.start && s.start.n && s.start.n !== startSeen ? s.start.key : "";
  if (asked) startSeen = s.start.n;
  if (WINDOW) {
    if (asked && bridge) loadProjects().then(() => showCard(asked)).catch(failed);
    return;
  }
  if (s.up && !was.up) {
    if (s.project) { project = s.project; chosen = null; cardOf = null; visiting = null; collection = null; collOn = null; }
    // Each opening shows everything, and what has changed anywhere since.
    glance.fresh();
    glanceOld = true;
    reviewOf = null;
    Motion.arrive(document.body, how());
    if (bridge) loadProjects().then(() => (asked ? showCard(asked) : load())).catch(failed);
  } else if (asked && s.up && bridge) showCard(asked).catch(failed);
}

drawControls();
// Where it is — the project, the row chosen, the card open — carried when it is made a window, or a panel again (kit.js).
const placeHere = Kit.place(() => ({ project, chosen, cardOf, collection }), async (p) => {
  collection = p.collection ?? null;
  if (p.cardOf && collection) { await load().catch(failed); await showCard(`e:${p.cardOf}`, "said").catch(failed); return; }
  if (p.cardOf) { await showCard(`e:${p.cardOf}`).catch(failed); return; }
  project = p.project ?? project;
  chosen = p.chosen ?? null;
  cardOf = null;
  await load().catch(failed);
});
Surface.connect({ onState }).then((b) => {
  bridge = b;
  b.coreReply.connect((text) => asked.reply(JSON.parse(text)));
  // Here, a card is drawn on this page, not asked for.
  if (window.Peek) Peek.cardThrough((key) => showCard(key, true).catch(failed));
  // Choosing in the list or on the left puts a card away.
  for (const id of ["side", "rows"]) $(id).addEventListener("click", () => { cardOf = null; visiting = null; cardSeq++; }, true);
  // Choosing on the left is looking somewhere else: Find is done with.
  $("side").addEventListener("click", () => { if (finding()) { $("q").value = ""; saidSeq++; } }, true);
  // Files chosen are a list; a folder, {folder, paths}: linked where they are, after asking.
  b.calendarAnswer.connect((text) => {
    const d = JSON.parse(text);
    const wait = calendarWaits.get(d.req);
    if (!wait) return;
    calendarWaits.delete(d.req);
    if (d.error) wait.no(new Error(d.error)); else wait.ok(d);
  });
  // Files or a picture kept on the card on show (or why not).
  b.attached.connect((text) => {
    const r = JSON.parse(text);
    if (window.EventCard && EventCard.attached(r)) { if (r.error) say(r.error, true); return; }
    if (r.task) TaskCard.filesSaid(r.error || "", Boolean(r.error), r.linked);
    else if (r.error) say(r.error, true);
    ThingCard.forgetPictures();
    if ((r.task || r.id) === cardOf) drawCard(cardOf).catch(failed);
  });
  b.chosen.connect((text) => {
    const got = JSON.parse(text);
    if (Array.isArray(got)) { bringIn(got); return; }
    linkFolder(got.folder);
  });
  b.leave.connect(() => {
    if (WINDOW) return;
    surface = { ...surface, up: false };
    $("sheet").hidden = true;
    const going = Motion.leave(document.body, how());
    if (going) going.onfinish = () => bridge.left(); else bridge.left();
  });
  if (project === null) project = surface.project || "";
  // Opened on one thing's card (`?card=<key>`: the web app, from another module — bridge.js `libraryAt`).
  // Or by the desktop as it was first opened (files_panel.py, `open_on`): asked before there was a bridge to answer.
  const startAsked = surface.start && surface.start.n && surface.start.n !== startSeen ? surface.start.key : "";
  if (startAsked) startSeen = surface.start.n;
  const cardAsked = new URLSearchParams(location.search).get("card") || startAsked;
  loadProjects().then(load).then(() => (cardAsked ? showCard(cardAsked) : null)).catch(failed).finally(() => placeHere.ready());
});
