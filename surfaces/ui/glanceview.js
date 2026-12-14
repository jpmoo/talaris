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
  function el(tag, attrs = {}, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else if (k === "class") e.className = v;
      else if (k === "style") e.setAttribute("style", v);
      else if (k === "value") e.value = v;
      else e.setAttribute(k, v);
    }
    for (const k of kids.flat()) if (k != null && k !== "" && k !== false) e.append(k);
    return e;
  }
  // A small ×'s mark (icons.js).
  const xBtn = (b) => { b.innerHTML = Icons.close(); return b; };
  function seg(host, choices, current, pick) {
    host.replaceChildren(...choices.map(([value, label]) =>
      el("button", { class: value === current ? "on" : "", onclick: (e) => { e.stopPropagation(); pick(value); } }, label)));
  }
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* fine */ } },
  };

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

  // A 16-point grid, a 1.5 line, as icons.js draws.
  const ic = (body) => `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  const KIND_ICON = {
    page: ic('<path d="M4 2h5l3 3v9H4z"/><path d="M9 2v3h3M6 8.5h4M6 11h4"/>'),
    canvas: ic('<rect x="2" y="2" width="12" height="12" rx="2"/><rect x="4.5" y="5" width="4.5" height="3.5" rx=".6"/>'),
    conversation: ic('<path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z"/>'),
    task: ic('<rect x="2.5" y="2.5" width="11" height="11" rx="2"/><path d="M5.5 8.2 7.3 10l3.4-4"/>'),
    file: ic('<path d="M11 6.5 7 10.5a1.4 1.4 0 0 1-2-2l4.6-4.6a2.6 2.6 0 0 1 3.7 3.7L8.6 12.3a3.9 3.9 0 0 1-5.5-5.5L6.5 3.4"/>'),
    contact: ic('<circle cx="8" cy="5.5" r="2.6"/><path d="M3 13.5c.6-2.6 2.6-4 5-4s4.4 1.4 5 4"/>'),
    organization: ic('<path d="M3 14V3h6v11M9 7h4v7M2 14h12M5.2 5.5h1.6M5.2 8h1.6M5.2 10.5h1.6"/>'),
    event: ic('<rect x="2.5" y="3.5" width="11" height="10" rx="1.5"/><path d="M2.5 6.5h11M5.5 2v3M10.5 2v3"/>'),
    note: ic('<path d="M3 3h10v7l-3 3H3z"/><path d="M13 10h-3v3"/>'),
    project: ic('<path d="M2 4h4l1.5 1.5H14v7.5H2z"/>'),
    other: ic('<circle cx="8" cy="8" r="4.5"/>'),
  };
  const REFRESH = ic('<path d="M13 8a5 5 0 1 1-1.6-3.7"/><path d="M12 1.8v3h-3"/>');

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
    const pick = el("button", { class: "t-btn kpick" + (shown < GROUPS.length ? " on" : ""), "aria-haspopup": "true",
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
  // masonry), each in its kind's color: a tab for all of it and one for each kind. All is in sections by type, or in one
  // run by date edited, date made or name; a kind's tab by those, by hand (dragged), and a task's by when it is available
  // or due. Starred things come first, whatever the order. The tab and the orders are kept on this machine; the stars and
  // the hand-made orders are yours on every machine (the core's /projects/catalog, your settings).

  const FIRST = 20;
  let showing = new Map();   // how many of each group are out, this load
  let tab = store.get("talaris.glance.tab", "all");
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
    if (tab !== "all" && !by.has(tab) && !q) tab = "all";
    const tabBtn = (k, label, n) => el("button", { class: "gv-tab" + (tab === k ? " on" : ""), role: "tab", "aria-selected": String(tab === k),
      style: k === "all" ? null : `--kc: var(--k-${k})`,
      onclick: () => { tab = k; store.set("talaris.glance.tab", k); drawList(); ui.list.scrollTop = 0; } },
      k === "all" ? null : kindIcon(k), el("span", {}, label), el("span", { class: "n" }, String(n)));
    const orderPick = tab === "all"
      ? Kit.choice(ALL_ORDERS, orderAll, (v) => { orderAll = v; store.set("talaris.glance.orderAll", v); drawList(); }, { cls: "gv-order", title: "How it is laid out" })
      : Kit.choice(kindOrders(tab), kindOrder(tab), (v) => { orderKind = { ...orderKind, [tab]: v }; store.set("talaris.glance.orderKind", orderKind); drawList(); },
        { cls: "gv-order", title: "In what order" });
    const tabs = el("div", { class: "gv-tabs", role: "tablist" },
      tabBtn("all", "All", rows.length), ...kinds.map((k) => tabBtn(k, NAME[k], by.get(k).length)), el("span", { class: "gv-tabs-sp" }), doneToggle(doneCount), orderPick);
    if (!rows.length) { ui.list.replaceChildren(tabs, Kit.empty("Nothing matches")); return; }
    let body;
    if (tab !== "all") {
      const k = tab, list = starredFirst([...(by.get(k) || [])].sort(sorter(kindOrder(k), k)));
      body = [masonry(k, list, FIRST * 3, kindOrder(k) === "manual")];
    } else if (orderAll === "type") {
      const starred = rows.filter((n) => catalog.starred.has(n.key)).sort(newest("updated"));
      body = [starred.length ? section("starred", "Starred", starred) : null,
        ...kinds.map((k) => [k, by.get(k).filter((n) => !catalog.starred.has(n.key)).sort(sorter(kindOrder(k), k))])
          .filter(([, list]) => list.length).map(([k, list]) => section(k, NAME[k], list))];
    } else {
      body = [masonry("all", starredFirst([...rows].sort(sorter(orderAll, "all"))), FIRST * 3, false)];
    }
    ui.list.replaceChildren(tabs, ...body.filter(Boolean));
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
      el("span", { class: "top" }, kindIcon(k), el("span", { class: "mine", title: n.own ? "This project's own" : "" }),
        when ? el("span", { class: "when" }, when) : null, starBtn),
      el("span", { class: "t" }, n.title || "Untitled"),
      dates, where);
    return c;
  }

  // ---------------------------------------------------------------- the graph

  const Graph = (() => {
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
    const asideHere = () => (data && aside[data.root]) || {};
    function keepAside(n, put) {
      if (!data) return;
      const here = { ...asideHere() };
      if (put) here[n.key] = [Math.round(n.fx), Math.round(n.fy)]; else delete here[n.key];
      if (Object.keys(here).length) aside[data.root] = here; else delete aside[data.root];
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
      g.hidden = vis.length > 1 || !data;
      g.textContent = data && !things().length ? "Nothing in this project yet" : "Nothing of those kinds";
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
      if (!data) return;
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
      const kinds = Object.entries(n.beyond).map(([k, c]) => [KNOWN.has(k) ? k : "other", c]).filter(([k]) => !off.has(k));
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
    // Right-click on one set aside: let go, back into the flow.
    cv.addEventListener("contextmenu", (e) => {
      const [x, y] = at(e);
      const n = hit(x, y);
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
            el("button", { class: showSuggested === k ? "on" : "", title: k ? "Suggested connections drawn in, dashed" : "Only what is connected",
              onclick: () => { suggestedShown(k); drawDisplay(); } }, l)))),
        el("div", { class: "drow" }, el("span", { class: "dl" }, "Labels"),
          el("span", { class: "seg dseg" }, ...[["all", "All"], ["hubs", "Main"], ["hover", "Hover"]].map(([k, l]) =>
            el("button", { class: gs.labels === k ? "on" : "", onclick: () => { setDisplay("labels", k); drawDisplay(); } }, l)))),
        el("div", { class: "drow dacts" },
          Object.keys(asideHere()).length ? el("button", { class: "t-btn", title: "Every thing set aside here back into the flow (or right-click one)",
            onclick: () => { for (const p of nodes) if (!isRoot(p) && p.fx != null) { p.fx = null; p.fy = null; } if (data) { delete aside[data.root]; store.set("talaris.glance.aside", aside); } heat(1); drawDisplay(); need(); } }, "Let all go") : null,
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
  })();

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
