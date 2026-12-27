// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// A glance as a piece of a page: one project and everything it holds or
// touches, from the core's /projects/:id/glance, as a list grouped by kind or
// as a graph of how it is tied. Its page says which project and how a thing
// opens, and places its parts; Glance's window is one such page (glance.js).
// Nothing is kept here but what is on show and its own preferences.
//
// Opened on any one thing it is that thing's glance. Beside either view, what
// the thing at the middle might be tied to and is not (the core's suggest.ts)
// — each with why, and the ways that fit: taken, turned down, or the thing told
// to stop suggesting. In the graph they are drawn dashed, off the middle.
//
// The graph's layout is a small force simulation of its own — repulsion,
// springs along the ties, a pull to the middle — so no library comes in, and
// the project sits pinned at the centre of it.
//
// Every element is its own, found through `ui` and styled by a `gv-` class
// (glanceview.css), so it can share a page with ids of the page's own.

"use strict";

/**
 * @param o.api      the page's call to the core
 * @param o.say      (text, error) a line for the page to show
 * @param o.project  () the project it is a glance of: { id, name, code }
 * @param o.opener   how a thing opens: card (its Library card, by its key), or else goProject, openFile, openPlace, openProjectFile, openTask, peek
 * @param o.drawnProject  (project) told who it is drawing, for a page that names it
 * @param o.still    () whether things are set not to move
 */
window.GlanceView = (o) => {
  const { api, say, project, opener } = o;
  const enc = encodeURIComponent;
  const failed = (e) => say(e.message, true);
  const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches || Boolean(o.still && o.still());
  const el = Kit.el; // kit.js: one for every page
  // A small ×'s mark (icons.js).
  const xBtn = (b) => { b.innerHTML = Icons.close(); return b; };
  const seg = (host, choices, current, pick) => Kit.seg(host, choices, current, pick, { stop: true }); // kit.js
  const store = Kit.store; // kit.js

  // ---------------------------------------------------------------- its parts

  const part = (tag, cls, attrs = {}) => el(tag, { class: cls, ...attrs });
  /** A button with one of Icons' drawings in it. */
  const iconed = (b, name) => { b.innerHTML = Icons[name](); return b; };
  const ui = {
    view: part("span", "seg gv-view"),
    q: part("input", "gv-q", { type: "search", placeholder: "Find", spellcheck: "false" }),
    steps: part("span", "seg gv-steps"),
    refresh: part("button", "icon-btn gv-refresh", { title: "Read it again" }),
    kinds: part("div", "gv-kinds"),
    trail: part("div", "gv-trail", { hidden: "" }),
    list: part("section", "gv-list"),
    graph: part("section", "gv-graph", { hidden: "" }),
    cv: part("canvas", "gv-cv"),
    displayBtn: iconed(el("button", { class: "icon-btn gv-gbtn", title: "Display: size, distance, repulsion, gravity, labels" }), "sliders"),
    reset: iconed(el("button", { class: "icon-btn gv-gbtn", title: "Reset: back to the project" }), "center"),
    fit: iconed(el("button", { class: "icon-btn gv-gbtn", title: "Fit: everything in view, the one in the middle centered" }), "fit"),
    display: part("div", "gv-display", { hidden: "" }),
    legend: part("div", "gv-legend"),
    gtip: part("div", "gv-gtip kit-tip", { hidden: "" }),
    gempty: part("div", "gv-gempty kit-empty", { hidden: "" }),
    sugg: part("aside", "gv-sugg", { hidden: "" }),
    probe: part("div", "gv-probe"),
  };
  ui.graph.append(ui.cv, el("div", { class: "gv-gbtns" }, ui.displayBtn, ui.reset, ui.fit), ui.display, ui.legend, ui.gtip, ui.gempty);
  /** Where a page puts what it shows: the list or the graph, and the suggestions beside it. */
  const main = el("div", { class: "gv-main" }, ui.list, ui.graph, ui.sugg, ui.probe);

  let view = store.get("talaris.glance.view", "list");
  // Kinds' groups switched off, and only this project's: for while it is open — each opening shows everything,
  // so nothing is missing for a filter set some other day and forgotten.
  let off = new Set();
  let shut = new Set(store.get("talaris.glance.shut", []));   // list groups folded
  let data = null;        // the glance, as the core answers it
  // Where the walk is: "" for the project itself, or the key of the thing walked to, and
  // the things walked through on the way ({key, title}), the project first.
  let from = "";
  let trail = [];
  let loadedFor = null;   // the project id it was asked for
  let keepStart = false;  // a thing to open on is set: a new project does not undo it
  // What the middle might be tied to: for which key, whether it was told to be quiet, the suggestions.
  let sugg = { key: "", quiet: false, list: [] };
  let suggFold = store.get("talaris.glance.suggFold", false);
  let loadSeq = 0;        // answers to an older asking are dropped
  let marked = "";        // the thing a page has on show beside it: lit in the list

  // ---------------------------------------------------------------- kinds

  // The header's order for the chips; the list's own order differs (LIST_ORDER), as asked.
  const GROUPS = [
    ["page", "Notes"], ["canvas", "Canvases"], ["task", "Tasks"], ["file", "Files"], ["contact", "People"], ["organization", "Organizations"],
    ["event", "Events"], ["conversation", "Conversations"], ["project", "Projects"], ["other", "Other"],
  ];
  const LIST_ORDER = ["page", "canvas", "task", "file", "event", "contact", "organization", "conversation", "project", "other"];
  const NAME = Object.fromEntries(GROUPS);
  const KNOWN = new Set(GROUPS.map(([k]) => k));
  // A note is a page, wherever it is written: one group, one name.
  const groupOf = (n) => (n.kind === "note" ? "page" : KNOWN.has(n.kind) ? n.kind : "other");
  // The middle: the project as the glance opens, or the thing walked to.
  const isRoot = (n) => Boolean(data && n.key === data.root);

  // Each kind's icon (icons.js).
  const KIND_ICON = {
    page: Icons.page(), canvas: Icons.canvas(), conversation: Icons.said(), task: Icons.task(), file: Icons.clip(),
    contact: Icons.people(), organization: Icons.organization(), event: Icons.event(), note: Icons.note(),
    project: Icons.folder(), other: Icons.thing(),
  };
  const REFRESH = Icons.refresh();

  // ---------------------------------------------------------------- filters

  const query = () => ui.q.value.trim().toLowerCase();
  // Found as everything is found (kit.js): every word typed, accents aside.
  const matches = (n, q) => Kit.matches(q, n.title);
  // Shown at all: its kind is on, and it is the project's own when only those are wanted.
  // The project itself is always there — the graph hangs from it.
  const shown = (n) => isRoot(n) || !off.has(groupOf(n));
  // What is tied: not what is only suggested, which has its own column.
  const things = () => (data ? data.nodes.filter((n) => !isRoot(n) && !n.sugOnly) : []);

  function drawProject() {
    const p = (data && data.project) || project() || {};
    if (o.drawnProject) o.drawnProject(p);
    // The way here, each step a way back; the last is where it is.
    const box = ui.trail;
    box.hidden = !from;
    if (!from) { box.replaceChildren(); return; }
    const here = data && data.nodes.find(isRoot);
    const steps = [{ key: "", title: p.name || "Project" }, ...trail];
    box.replaceChildren(...steps.flatMap((t, i) => [
      el("button", { title: i ? `Back to ${t.title}` : "Back to the project", onclick: () => walkBack(i) }, t.title || "Untitled"),
      el("span", { class: "sep" }, "›"),
    ]), el("span", { class: "here" }, (here && here.title) || ""));
  }

  /** The glance walked on: the thing at its middle now, what it is tied to round it. */
  function walkTo(n) {
    if (!n || isRoot(n) || !data) return;
    const here = data.nodes.find(isRoot);
    // The project walked to again is the start again, not a step.
    if (n.key === `project:${data.project.id}`) { reset(); return; }
    stepping++;
    slide = 1;
    trail = [...trail, ...(here && from ? [{ key: from, title: here.title }] : [])];
    from = n.key;
    load();
  }
  // The i-th crumb: 0 is the project; the rest are trail[i - 1]. Gone back to as it was walked: in the graph
  // one step at a time, each thing at the middle in its turn; in the list, or set not to move, straight there.
  const STEP_MS = 420;
  let stepping = 0;       // a newer walk stops an older one where it is
  let slide = 0;          // which way the list comes in, after a step: 1 on, -1 back
  async function walkBack(i) {
    const seq = ++stepping;
    const backOne = () => { if (trail.length) { from = trail[trail.length - 1].key; trail = trail.slice(0, -1); } else from = ""; };
    let left = trail.length + 1 - i;
    if (view !== "graph" || still()) {
      while (left-- > 0) backOne();
      slide = -1;
      load();
      return;
    }
    while (left-- > 0) {
      backOne();
      await load();
      if (seq !== stepping) return;
      if (left) await new Promise((r) => setTimeout(r, STEP_MS));
      if (seq !== stepping) return;
    }
  }
  /** Back to the start: the project this desktop is. */
  function reset() {
    if (!from && !trail.length) { Graph.fit(); return; }
    walkBack(0);
  }

  /** Beside the chips: every one on, it turns them all off; otherwise, all on. */
  function allOrNone(set, keys, then) {
    const every = !set.size;
    return el("button", { class: "t-btn small kall", title: every ? "Hide every kind" : "Show every kind",
      onclick: () => { set.clear(); if (every) for (const k of keys) set.add(k); then(); } }, every ? "None" : "All");
  }

  /*
   * The kinds shown: one pick, "Kinds ▾" (or "5 of 12 kinds ▾" when some are hidden), whose pop-up holds a row for
   * each kind with its count, each on or off, and All or None (UX-AUDIT 5.2) — a row of twelve chips was a third row
   * of controls before anything of the project showed. The pop-up stays up while kinds are turned on and off.
   */
  let kindsOpen = null; // the pop-up's list while it is up, drawn again as kinds change
  let kindsShut = 0;
  function kindCounts() {
    const counts = new Map();
    for (const n of things()) counts.set(groupOf(n), (counts.get(groupOf(n)) || 0) + 1);
    return counts;
  }
  function kindsList() {
    const counts = kindCounts();
    const list = el("div", { class: "menu-list gv-kinds-list" },
      ...GROUPS.map(([k, name]) => {
        const n = counts.get(k) || 0;
        return el("button", { class: "menu-item" + (off.has(k) ? "" : " on") + (n ? "" : " none"), role: "menuitemcheckbox", "aria-checked": String(!off.has(k)),
          onclick: (e) => { e.stopPropagation(); if (off.has(k)) off.delete(k); else off.add(k); filtered(); } },
          el("span", { class: "tick" }, off.has(k) ? "" : "✓"), el("span", { class: "dot", style: `background: var(--k-${k})` }),
          el("span", { class: "lbl" }, name), el("span", { class: "n" }, String(n)));
      }),
      el("div", { class: "menu-sep" }),
      allOrNone(off, GROUPS.map(([k]) => k), filtered));
    return list;
  }
  function drawKinds() {
    const shown = GROUPS.length - GROUPS.filter(([k]) => off.has(k)).length;
    const pick = el("button", { class: "t-btn" + (shown < GROUPS.length ? " on" : ""), "aria-haspopup": "true",
      title: "Which kinds of thing are shown" },
      shown === GROUPS.length ? "Kinds ▾" : `${shown} of ${GROUPS.length} kinds ▾`);
    pick.addEventListener("click", (e) => {
      e.stopPropagation();
      // A press on the pick while its pop-up is up puts it away (the press elsewhere did, a moment ago, if the pick was
      // drawn anew under it): not out again at once.
      if (Kit.openedBy() === pick || kindsOpen) { Kit.popAway(); return; }
      if (Date.now() - kindsShut < 300) return;
      kindsOpen = kindsList();
      Kit.pop(pick, kindsOpen, { onClose: () => { kindsOpen = null; kindsShut = Date.now(); } });
    });
    ui.kinds.replaceChildren(pick);
    // Up while a kind was turned on or off: the list drawn again where it is, under the pick drawn anew.
    if (kindsOpen && kindsOpen.isConnected) { const next = kindsList(); kindsOpen.replaceWith(next); kindsOpen = next; }
  }

  function drawView() {
    seg(ui.view, [["list", "Catalog"], ["graph", "Glance"]], view, (v) => {
      view = v; store.set("talaris.glance.view", v); drawView(); drawBody();
    });
    // Every project has its Catalog only: no graph of all of them, no steps out from a middle.
    if (everyProject()) view = "list";
    ui.view.hidden = everyProject();
    ui.steps.hidden = everyProject();
    ui.list.hidden = view !== "list";
    ui.graph.hidden = view !== "graph";
    // The Catalog has its own tabs for kinds: the Kinds pick is the graph's.
    ui.kinds.hidden = view === "list";
  }

  // What changing a filter does: the chips, and the view on show, drawn again.
  function filtered() {
    drawKinds();
    if (view === "list") drawList();
    else { Graph.filtered(); }
  }
  function drawBody() {
    if (view === "list") drawList();
    else Graph.show();
  }

  // ---------------------------------------------------------------- opening

  function open(n) {
    if (!n) return;
    // Everything has a card in the Library, and that is what opens, where a page can get there.
    if (opener.card && n.key) { opener.card(n.key); return; }
    // A project — this one or another tied to it — is gone to: its desktop.
    if (n.kind === "project") { if (n.projectId) opener.goProject(n.projectId); return; }
    if (n.key && n.key.startsWith("att:")) { opener.openFile(n.abs || "", n.sha256 || "", n.title || ""); return; }
    if (n.place && (n.place.kind === "page" || n.place.kind === "canvas" || n.place.kind === "thread")) { opener.openPlace(n.place.kind, n.place.project, n.place.where); return; }
    if (n.path && data) { opener.openProjectFile(n.fileProject || data.project.id, n.path); return; }
    if (n.kind === "task" && n.id) { opener.openTask(n.id); return; }
    if (n.id) opener.peek(n.id);
  }

  // ---------------------------------------------------------------- the catalog
  //
  // Everything in the project — or in every project (`everyProject`) — as cards in columns that fill by height (a
  // masonry), each in its kind's color: a tab for all of it and one for each kind, several of which can be on. All, or several, is in sections by type, or in one
  // run by date edited, date made or name; a kind's tab by those, by hand (dragged), and a task's by when it is available
  // or due. Starred things come first, whatever the order. The tab and the orders are kept on this machine; the stars and
  // the hand-made orders are yours on every machine (the core's /projects/catalog, your settings).

  const FIRST = 20;
  let showing = new Map();   // how many of each group are out, this load
  // The kinds on; none: all of them. (One tab only was kept once, as `tab`.)
  const oneTab = store.get("talaris.glance.tab", "all");
  let tabs = store.get("talaris.glance.tabs", oneTab === "all" ? [] : [oneTab]);
  let orderAll = store.get("talaris.glance.orderAll", "type");
  let orderKind = store.get("talaris.glance.orderKind", {});
  // Done tasks left out of the catalog — All and Tasks alike — while this is on; kept on this machine.
  let hideDone = store.get("talaris.glance.hideDone", false);
  let catalog = { starred: new Set(), order: {} };
  const everyProject = () => (project() || {}).id === "*";
  /** Where a hand-made order is kept: this project's (or all's), for one kind. */
  const orderKey = (k) => `${everyProject() ? "all" : (data && data.project.id) || ""}/${k}`;

  async function loadCatalog() {
    try {
      const got = await api("GET", "/projects/catalog");
      catalog = { starred: new Set(got.starred || []), order: got.order || {} };
    } catch { /* none kept, then */ }
  }
  function saveCatalog(body) { api("PUT", "/projects/catalog", body).catch((e) => say(String(e.message || e), true)); }
  function star(n, on) {
    if (on) catalog.starred.add(n.key); else catalog.starred.delete(n.key);
    saveCatalog({ starred: [...catalog.starred] });
    drawList();
  }

  const ALL_ORDERS = [{ value: "type", label: "By type" }, { value: "edited", label: "Date edited" }, { value: "created", label: "Date created" }, { value: "name", label: "Name" }];
  const kindOrders = (k) => [{ value: "edited", label: "Date edited" }, { value: "created", label: "Date created" }, { value: "name", label: "Name" },
    ...(k === "task" ? [{ value: "available", label: "Available" }, { value: "due", label: "Due" }] : []), { value: "manual", label: "By hand" }];
  const kindOrder = (k) => (kindOrders(k).some((o) => o.value === orderKind[k]) ? orderKind[k] : "edited");

  // Newest first by a date; nothing dated after everything dated. A task's by its date, soonest first, those with none
  // and those done after.
  const newest = (f) => (a, b) => String(b[f] || "").localeCompare(String(a[f] || ""));
  const soonest = (f) => (a, b) => (Number(!!a.done) - Number(!!b.done)) || (Number(!a[f]) - Number(!b[f])) || String(a[f] || "").localeCompare(String(b[f] || ""));
  const byName = (a, b) => String(a.title || "").localeCompare(String(b.title || ""), undefined, { sensitivity: "base", numeric: true });
  function sorter(order, k) {
    if (order === "created") return newest("created");
    if (order === "name") return byName;
    if (order === "available") return soonest("start");
    if (order === "due") return soonest("due");
    if (order === "manual") {
      const kept = catalog.order[orderKey(k)] || [];
      const at = new Map(kept.map((key, i) => [key, i]));
      return (a, b) => ((at.has(a.key) ? at.get(a.key) : Infinity) - (at.has(b.key) ? at.get(b.key) : Infinity)) || newest("updated")(a, b);
    }
    return newest("updated");
  }
  const starredFirst = (list) => [...list.filter((n) => catalog.starred.has(n.key)), ...list.filter((n) => !catalog.starred.has(n.key))];

  // Drawn again where it was scrolled to (kit.js), as every list is.
  function drawList() { return Kit.keepScroll(ui.list, drawListNow); }
  function drawListNow() {
    const q = query();
    if (!data) { ui.list.replaceChildren(); return; }
    if (!things().length) { ui.list.replaceChildren(Kit.empty(everyProject() ? "Nothing in any project yet" : "Nothing in this project yet")); return; }
    // The tabs count what the search leaves; the kinds' pick (the graph's) does not narrow the catalog.
    const found = things().filter((n) => matches(n, q));
    const doneCount = found.filter((n) => n.done).length;
    const rows = hideDone ? found.filter((n) => !n.done) : found;
    const by = new Map();
    for (const n of rows) by.set(groupOf(n), [...(by.get(groupOf(n)) || []), n]);
    const kinds = LIST_ORDER.filter((k) => by.has(k));
    if (!q) tabs = tabs.filter((k) => by.has(k));
    // One kind has its own orders; all, or several, are laid out together.
    const tab = tabs.length === 1 ? tabs[0] : "all";
    const picked = tabs.length ? kinds.filter((k) => tabs.includes(k)) : kinds;
    const pickedRows = tabs.length ? rows.filter((n) => tabs.includes(groupOf(n))) : rows;
    const turn = (k) => { tabs = k === "all" ? [] : tabs.includes(k) ? tabs.filter((x) => x !== k) : [...tabs, k]; store.set("talaris.glance.tabs", tabs); drawList(); ui.list.scrollTop = 0; };
    const isOn = (k) => (k === "all" ? !tabs.length : tabs.includes(k));
    const tabBtn = (k, label, n) => el("button", { class: "gv-tab" + (isOn(k) ? " on" : ""), "aria-pressed": String(isOn(k)),
      style: k === "all" ? null : `--kc: var(--k-${k})`,
      onclick: () => turn(k) },
      k === "all" ? null : kindIcon(k), el("span", {}, label), el("span", { class: "n" }, String(n)));
    const orderPick = tab === "all"
      ? Kit.choice(ALL_ORDERS, orderAll, (v) => { orderAll = v; store.set("talaris.glance.orderAll", v); drawList(); }, { cls: "gv-order", title: "How it is laid out" })
      : Kit.choice(kindOrders(tab), kindOrder(tab), (v) => { orderKind = { ...orderKind, [tab]: v }; store.set("talaris.glance.orderKind", orderKind); drawList(); },
        { cls: "gv-order", title: "In what order" });
    const bar = el("div", { class: "gv-tabs", role: "group", "aria-label": "Kinds" },
      tabBtn("all", "All", rows.length), ...kinds.map((k) => tabBtn(k, NAME[k], by.get(k).length)), el("span", { class: "gv-tabs-sp" }), doneToggle(doneCount), orderPick);
    if (!pickedRows.length) { ui.list.replaceChildren(bar, Kit.empty("Nothing matches")); return; }
    let body;
    if (tab !== "all") {
      const k = tab, list = starredFirst([...(by.get(k) || [])].sort(sorter(kindOrder(k), k)));
      body = [masonry(k, list, FIRST * 3, kindOrder(k) === "manual")];
    } else if (orderAll === "type") {
      const starred = pickedRows.filter((n) => catalog.starred.has(n.key)).sort(newest("updated"));
      body = [starred.length ? section("starred", "Starred", starred) : null,
        ...picked.map((k) => [k, by.get(k).filter((n) => !catalog.starred.has(n.key)).sort(sorter(kindOrder(k), k))])
          .filter(([, list]) => list.length).map(([k, list]) => section(k, NAME[k], list))];
    } else {
      body = [masonry("all", starredFirst([...pickedRows].sort(sorter(orderAll, "all"))), FIRST * 3, false)];
    }
    ui.list.replaceChildren(bar, ...body.filter(Boolean));
  }

  /** Hide done: shown only while there are done tasks to hide (or they are hidden), saying how many. */
  function doneToggle(count) {
    if (!count) return null;
    return el("button", { class: "t-btn small gv-done" + (hideDone ? " on" : ""), "aria-pressed": String(hideDone),
      title: hideDone ? "Show done tasks again" : "Leave done tasks out",
      onclick: () => { hideDone = !hideDone; store.set("talaris.glance.hideDone", hideDone); drawList(); } },
      hideDone ? `${count} done hidden` : "Hide done");
  }

  function kindIcon(k) {
    const ki = el("span", { class: "ki" });
    ki.innerHTML = KIND_ICON[k] || KIND_ICON.other;
    return ki;
  }

  /** All's section for one kind (or the starred): its heading (folds it) and its cards. */
  function section(k, label, rows) {
    const folded = shut.has(k);
    const head = el("div", { class: "ghead" + (folded ? " folded" : ""), style: k === "starred" ? null : `--kc: var(--k-${k})`, onclick: () => {
      if (shut.has(k)) shut.delete(k); else shut.add(k);
      store.set("talaris.glance.shut", [...shut]); drawList();
    } }, Kit.caret(!folded), k === "starred" ? el("span", { class: "star-mark" }, "★") : kindIcon(k), el("span", {}, label), el("span", { class: "n" }, String(rows.length)));
    return el("div", { class: "gv-section" }, head, folded ? null : masonry(k, rows, FIRST, false));
  }

  /** Cards, `first` of them at once and more as asked; by hand, each can be dragged to its place among them. */
  function masonry(k, rows, first, byHand) {
    const out = Math.min(rows.length, showing.get(k) || first);
    const left = rows.length - out;
    const more = el("div", { class: "more" }, left > 0 ? [
      el("button", { class: "t-btn small", onclick: () => { showing.set(k, out + first); drawList(); } }, `${Math.min(first, left)} more`),
      left > first ? el("button", { class: "t-btn small", onclick: () => { showing.set(k, rows.length); drawList(); } }, `All ${rows.length}`) : null,
    ] : []);
    const shownRows = rows.slice(0, out);
    const cards = shownRows.map((n) => {
      const c = card(n);
      if (byHand) handMade(c, n, k, rows);
      return c;
    });
    return el("div", {}, byHand ? el("div", { class: "gv-hint" }, "Drag a card to its place") : null, el("div", { class: "gv-masonry" + (byHand ? " by-hand" : "") }, cards), more);
  }

  /** By hand: dropped before or after another card, the kind's order kept so (the starred stay first all the same). */
  function handMade(c, n, k, rows) {
    Kit.draggable(c, { list: `catalog:${k}`, key: n.key }, { ignore: ".gv-star" });
    Kit.dropZone(c, {
      accepts: (p) => p.list === `catalog:${k}` && p.key !== n.key,
      drop: (p, where) => {
        const keys = rows.map((x) => x.key).filter((key) => key !== p.key);
        keys.splice(keys.indexOf(n.key) + (where === "below" ? 1 : 0), 0, p.key);
        catalog.order = { ...catalog.order, [orderKey(k)]: keys };
        saveCatalog({ order: { [orderKey(k)]: keys } });
        drawList();
      },
    });
  }

  const DAY = (iso) => (iso ? Kit.day(new Date(`${iso.slice(0, 10)}T12:00:00`), { weekday: false }) : "");
  /** A task's day in words when it is near — "today", "tomorrow", "yesterday" — else its date. A task is due on a day,
   *  not at a time. */
  const DAY_WORD = (iso) => {
    if (!iso) return "";
    const d = new Date(`${iso.slice(0, 10)}T12:00:00`), t = new Date(); t.setHours(12, 0, 0, 0);
    const n = Math.round((d - t) / 86400000);
    return n === 0 ? "today" : n === 1 ? "tomorrow" : n === -1 ? "yesterday" : DAY(iso);
  };
  /** When it last changed, for a task by the day only ("Today"), so a time in its corner is not read as when it is due. */
  const changedDay = (x) => {
    const said = Kit.ago(x);
    return /\d:\d\d|min ago|^now$/.test(said) ? "Today" : said;
  };
  /**
   * One thing as a card, in its kind's color: its kind, a star, its title whole, how it is tied to the project (or, of
   * every project, which projects), a task's dates, and when it last changed.
   */
  function card(n) {
    const k = groupOf(n), starred = catalog.starred.has(n.key);
    const when = n.updated && Kit.ago ? (k === "task" ? changedDay(n.updated) : Kit.ago(n.updated)) : "";
    const starBtn = el("button", { class: "gv-star" + (starred ? " on" : ""), title: starred ? "Unstar" : "Star: keep it first",
      "aria-label": starred ? "Unstar" : "Star", onclick: (e) => { e.stopPropagation(); star(n, !starred); } }, starred ? "★" : "☆");
    const dates = k === "task" && (n.start || n.due)
      ? el("span", { class: "dates" }, [n.start ? `Available ${DAY_WORD(n.start)}` : "", n.due ? `Due ${DAY_WORD(n.due)}` : ""].filter(Boolean).join(" · "))
      : null;
    const where = everyProject() && n.projects && n.projects.length ? el("span", { class: "how" }, n.projects.join(", ")) : (n.how ? el("span", { class: "how" }, n.how) : null);
    // A click opens its card in the Library; a double-click opens it where it lives (the page's `opener.place`).
    const c = el("div", { class: "gv-card" + (n.own ? " own" : "") + (n.key === marked ? " on" : "") + (n.done ? " done" : ""), style: `--kc: var(--k-${k})`,
      role: "button", tabindex: "0", onclick: () => open(n), ondblclick: () => { if (opener.place) opener.place(n); },
      onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(n); } } },
      el("span", { class: "top" }, kindIcon(k), el("span", { class: "mine", title: n.own ? "In this project, not only connected to it" : "" }),
        when ? el("span", { class: "when" }, when) : null, starBtn),
      el("span", { class: "t" }, n.title || "Untitled"),
      dates, where);
    return c;
  }

  // ---------------------------------------------------------------- the graph

  const Graph = GlanceGraph({
    still, el, store, ui, GROUPS, KNOWN, groupOf, isRoot, query, matches, shown, things, walkTo, reset, open, suggestedShown,
    data: () => data, off: () => off, showSuggested: () => showSuggested,
  });

  // ---------------------------------------------------------------- loading

  async function load() {
    const p = project() || {};
    const seq = ++loadSeq;
    if (!p.id) { data = null; loadedFor = null; Graph.clear(); drawAll(); say("No project open"); return; }
    // Every project (the Library's All projects): its Catalog only, each thing once with its projects (core, allGlance).
    // Another project: the walk starts again from it.
    if (loadedFor !== p.id) { data = null; if (!keepStart) { from = ""; trail = []; } Graph.clear(); showing = new Map(); drawAll(); }
    keepStart = false;
    loadedFor = p.id;
    say("Reading…");
    try {
      const [got] = await Promise.all([
        p.id === "*" ? api("GET", "/projects/everything?fresh=1") : api("GET", `/projects/${enc(p.id)}/glance?steps=${steps}${from ? `&from=${enc(from)}` : ""}`),
        loadCatalog()]);
      if (seq !== loadSeq) return;
      data = { project: got.project || p, root: got.root, nodes: got.nodes || [], edges: got.edges || [] };
      showing = new Map();
      // What Settings leaves out (finished, archived, older), said, so a thing missing is not taken for a tie that is not there.
      say(got.hidden ? `${got.hidden} not shown — finished, archived or older, as Settings says` : "");
      if (sugg.key === data.root) withSuggested();
      Graph.load(data);
      drawAll();
      if (slide && view === "list" && !still()) ui.list.animate([{ opacity: 0, transform: `translateX(${slide * 24}px)` }, { opacity: 1, transform: "none" }], { duration: 200, easing: "ease-out" });
      slide = 0;
      if (p.id !== "*") loadSuggestions(seq);
    } catch (e) { if (seq === loadSeq) failed(e); }
  }
  function drawAll() { drawProject(); drawKinds(); drawView(); drawBody(); drawSugg(); }


  let showSuggested = store.get("talaris.glance.suggested", true) !== false;
  // ---------------------------------------------------------------- suggested ties

  // The core's kinds for a suggestion, as the glance's.
  const SUG_KIND = { person: "contact", organization: "organization", page: "page", note: "page", task: "task", event: "event", file: "file", project: "project", canvas: "canvas", conversation: "conversation" };
  /** A node for a key not in the glance: enough to walk to it and open it. */
  function nodeFor(s) {
    const body = s.key.slice(s.key.indexOf(":") + 1);
    const at = body.indexOf("/");
    const n = { key: s.key, id: s.id, title: s.title, kind: SUG_KIND[s.kind] || "other", own: false, depth: 1, how: s.why[0] || "", updated: "", sugOnly: true };
    if (s.key.startsWith("page:")) n.place = { kind: "page", project: body.slice(0, at), where: body.slice(at + 1) };
    if (s.key.startsWith("file:")) { n.fileProject = body.slice(0, at); n.path = body.slice(at + 1); }
    if (s.key.startsWith("project:")) n.projectId = body;
    return n;
  }
  /** The suggestions put into the glance: each a dashed tie off the middle, a dashed thing where it is not there already. */
  function withSuggested() {
    if (!data) return;
    data.nodes = data.nodes.filter((n) => !n.sugOnly);
    data.edges = data.edges.filter((e) => !e.suggested);
    // Switched off in Display: not drawn in. They are still listed beside it, to take or turn down.
    if (!showSuggested) return;
    const have = new Set(data.nodes.map((n) => n.key));
    for (const s of sugg.list) {
      if (!have.has(s.key)) data.nodes.push(nodeFor(s));
      data.edges.push({ from: data.root, to: s.key, how: s.why[0] || "possible connection", suggested: true });
    }
  }
  /** Whether suggestions are drawn into the glance, kept as Display's other settings are. */
  function suggestedShown(on) {
    if (showSuggested === on) return;
    showSuggested = on;
    store.set("talaris.glance.suggested", on);
    if (!data) return;
    withSuggested();
    Graph.load(data);
    drawAll();
  }
  async function loadSuggestions(seq) {
    const key = data && data.root;
    if (!key) return;
    let got = { quiet: false, suggestions: [] };
    try { got = await api("GET", `/suggestions?key=${enc(key)}`); } catch { /* none, then */ }
    if (seq !== loadSeq || !data || data.root !== key) return;
    sugg = { key, quiet: Boolean(got.quiet), list: got.suggestions || [], dismissed: got.dismissed || 0 };
    withSuggested();
    Graph.load(data);
    drawSugg();
  }

  function drawSugg() {
    const box = ui.sugg;
    // Every project has no middle to suggest ties to: no column for them.
    box.hidden = !data || everyProject();
    if (!data) return;
    box.classList.toggle("folded", suggFold);
    const fresh = sugg.key === data.root;
    const n = fresh ? sugg.list.length : 0;
    const head = el("div", { class: "shead" },
      el("span", { class: "t", title: suggFold ? "Show possible connections" : "Fold away", onclick: () => { suggFold = !suggFold; store.set("talaris.glance.suggFold", suggFold); drawSugg(); } },
        "Possible connections", n ? el("span", { class: "n" }, String(n)) : null),
      // Those turned down for it, offered again (only when there are some).
      fresh && sugg.dismissed ? el("button", { class: "t-btn small", title: `Suggest the ${sugg.dismissed} turned down for this again`, onclick: resetDismissed }, `Reset dismissed (${sugg.dismissed})`) : null,
      fresh ? el("button", { class: "t-btn small", title: sugg.quiet ? "Suggest connections for this again" : "No more suggestions for this", onclick: quiet }, sugg.quiet ? "Suggest again" : "Stop") : null);
    const body = el("div", { class: "sbody" },
      !fresh ? Kit.empty("Looking…")
        : sugg.quiet ? Kit.empty("Not suggesting for this")
        : !n ? Kit.empty("Nothing more to suggest")
        : sugg.list.map(srow));
    // What the page puts below (Glance's: the project's chat), kept as it is while the suggestions change above it.
    box.classList.toggle("with-side", !!o.side);
    box.replaceChildren(...(o.side ? [el("div", { class: "ssec" }, head, body), o.side] : [head, body]));
  }
  function srow(s) {
    const ki = el("span", { class: "ki" });
    ki.innerHTML = KIND_ICON[SUG_KIND[s.kind]] || KIND_ICON.other;
    const node = () => (data && data.nodes.find((x) => x.key === s.key)) || nodeFor(s);
    return el("div", { class: "srow" },
      el("div", { class: "top" }, ki,
        el("button", { class: "title", title: `${s.title} — click to put it in the middle; double-click to open it`, onclick: () => walkTo(node()), ondblclick: () => open(node()) }, s.title || "Untitled"),
        xBtn(el("button", { class: "x-btn danger", title: "Not connected — don't suggest it again", onclick: () => dismiss(s) }))),
      el("div", { class: "why" }, s.why.join(" · ")),
      el("div", { class: "ways" }, s.ways.map((w) => {
        const id = `${s.key}|${w.how}|${w.text || ""}`;
        // A merge is asked first, as everything is asked (kit.js).
        return el("button", { class: "t-btn small", title: w.says,
          onclick: (e) => {
            if (w.how !== "merge") { take(s, w); return; }
            if (!Kit.ask(e.currentTarget, { key: id, ask: "Make them one?" })) return;
            // Not taken back once done: done when its Undo has gone (kit.js, undoable), the suggestion out of sight meanwhile.
            const row = e.currentTarget.closest(".ways")?.parentElement;
            Kit.undoable({ text: "Made one", hide: () => { if (row) row.hidden = true; }, act: () => take(s, w), undo: () => { if (row) row.hidden = false; } });
          } },
          w.label);
      })));
  }
  async function take(s, w) {
    try {
      const r = await api("POST", "/suggestions/accept", { key: sugg.key, other: s.key, way: w });
      say(r.said || "Done");
      // A merge may have taken away the middle itself: the one kept is the middle now.
      if (r.kept && from === sugg.key) from = r.kept;
      load();
    } catch (e) { failed(e); }
  }
  async function dismiss(s) {
    try {
      await api("POST", "/suggestions/dismiss", { key: sugg.key, other: s.key });
      sugg = { ...sugg, list: sugg.list.filter((x) => x.key !== s.key) };
      withSuggested();
      Graph.load(data);
      drawSugg();
    } catch (e) { failed(e); }
  }
  async function resetDismissed() {
    try {
      const r = await api("POST", "/suggestions/reset", { key: sugg.key });
      say(`${r.reset} suggested again`);
      loadSuggestions(loadSeq);
    } catch (e) { failed(e); }
  }
  async function quiet() {
    try {
      await api("PUT", "/suggestions/quiet", { key: sugg.key, quiet: !sugg.quiet });
      loadSuggestions(loadSeq);
    } catch (e) { failed(e); }
  }

  // ---------------------------------------------------------------- its controls

  // Escape clears it first, as every box that narrows a list does (kit.js).
  Kit.searchBox(ui.q);
  ui.q.addEventListener("input", () => { if (view === "list") drawList(); else Graph.need(); });
  ui.q.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && ui.q.value) { e.preventDefault(); e.stopPropagation(); ui.q.value = ""; if (view === "list") drawList(); else Graph.need(); }
  });

  // How far out from the project's own things: one step is what they touch; each more,
  // what that touches in turn (the core holds each step to a few hundred).
  let steps = Number(store.get("talaris.glance.steps", 1)) || 1;
  function drawSteps() {
    // "Reach", in steps (UX-AUDIT 5.2): "Steps 1 2 3" did not say steps of what.
    const why = "How far out it reaches: one step is what it touches; each more, what that touches in turn";
    ui.steps.replaceChildren(el("span", { class: "steps-l", title: why }, "Reach"), ...[1, 2, 3].map((n) =>
      el("button", { class: n === steps ? "on" : "", title: n === 1 ? (from ? "What it is connected to" : "What the project's own things touch") : `${n} steps out`,
        onclick: () => { if (n === steps) return; steps = n; store.set("talaris.glance.steps", n); drawSteps(); load(); } }, String(n))),
      el("span", { class: "steps-l", title: why }, steps === 1 ? "step" : "steps"));
  }
  drawSteps();
  ui.refresh.innerHTML = REFRESH;
  ui.refresh.addEventListener("click", () => load());

  drawAll();

  return {
    ...ui, main, load,
    /** The project it last asked for: a page compares, to know when to ask again. */
    loadedFor: () => loadedFor,
    /** Every kind on and everything shown, as each opening starts. */
    fresh() { off = new Set(); },
    /** The thing to have at the middle: from wherever the walk was, and kept if the project is new too. */
    startAt(key) { stepping++; from = key; trail = []; keepStart = true; },
    /** Back to the project at the middle. */
    home: reset,
    /** The thing its page has on show, lit in the list. */
    mark(key) { if (key === marked) return; marked = key; if (view === "list") drawList(); },
    /** The theme may have changed under it: the graph's colors read again. */
    palette: () => Graph.palette(),
    drawProject,
    focusFind() { ui.q.focus(); ui.q.select(); },
  };
};
