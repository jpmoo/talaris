// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The Files panel's page (files_panel.py): every file in the projects, and
// what Talaris holds for them, each row saying what it is — in the folder, a
// writing page, a shortcut, linked on a task, a snapshot, missing (the core's
// files.ts). The list is asked of the core again whenever the core says
// something changed (`/files/version`, watched folders), never polled from disk.

"use strict";

(() => {
  const $ = (id) => document.getElementById(id);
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
  function seg(host, choices, current, pick) {
    $(host).replaceChildren(...choices.map(([value, label]) =>
      el("button", { class: value === current ? "on" : "", onclick: () => pick(value) }, label)));
  }
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* fine */ } },
  };

  let bridge = null;
  let surface = { up: false };
  const WINDOW = new URLSearchParams(location.search).has("window");
  if (WINDOW) document.documentElement.dataset.window = "1";

  // What is shown: a project ("" is all of them), a view, and the filters.
  // Folders was a view once: the tree shows them now.
  let view = store.get("talaris.files.view", "tree");
  if (view === "folders") view = "tree";
  let project = null;
  // A project is shown as a whole, everything it holds or touches (its glance); or everything suggested in it; or the files of it.
  let shape = store.get("talaris.files.shape", "whole");
  let filters = { q: "", status: "", type: "", days: 0, tags: [], list: "" };
  // The chosen project's lists (the core's filelists.ts), as a tree; and the lists of each project asked for, by id.
  let lists = [];
  const listsOf = new Map();
  let kept = store.get("talaris.files.kept", []);
  let projects = [];
  let rows = [];
  // What is going, while its Undo is up: rows by key, file lists as `list:<id>`, collections as `coll:<id>`.
  const goingAway = new Set();
  /** Gone from sight now, and for real once its Undo has gone (kit.js, undoable); put back if undone or if it fails. */
  function goLater(keys, text, act, after = () => {}) {
    Kit.undoable({
      text,
      hide: () => { for (const k of keys) goingAway.add(k); after(); load().catch(failed); },
      act: async () => { try { await act(); } finally { for (const k of keys) goingAway.delete(k); } await load().catch(failed); },
      undo: () => { for (const k of keys) goingAway.delete(k); load().catch(failed); },
      failed,
    });
  }
  // Read or not: all, read (lit), or not (grey waiting, red unreadable or with nothing in it).
  let readFilter = store.get("talaris.files.read", "all");
  // Picked with Shift or Ctrl (or ⌘): several at once, acted on together; the last picked plainly, the anchor for Shift.
  const picked = new Set();
  let anchor = null;
  let order = [];   // the keys as drawn, top to bottom: what Shift picks between
  let counts = null;  // how many of each thing the left side lists (/files/counts)
  // How many things each project holds or touches, its Catalog's All (the core's /projects/counts): the projects' numbers
  // in Overview and Suggestions, where a project is everything it holds, not only its files. Asked apart, since it is slow
  // the first time, and drawn in when it comes.
  let everything = null;
  let everythingAsked = 0;
  function askEverything() {
    if (Date.now() - everythingAsked < 30_000) return;
    everythingAsked = Date.now();
    api("GET", "/projects/counts").then((got) => { everything = got; drawSide(); }).catch(() => {});
  }
  /** A project's number in the side list: everything in it, or its files when Files is what is shown. */
  const projectCount = (id) => (shape !== "files" && everything ? everything.projects[id] ?? 0 : (counts || { projects: {} }).projects[id] ?? 0);
  // How far search has read each file (the core's meaning.ts): `waiting` until it has; and whether it reads at all.
  let readState = {};
  let readAbout = {};   // what each read file is about (its description, or its first words): the book's tip
  let reading = { on: false, pending: 0, indexing: false };
  let total = 0;
  let chosen = null;
  let visiting = null;   // the chosen row when it is another project's: its card, with this project still on show
  let version = -1;
  let glanceOld = true;  // something changed since the glance was read
  // Collections (the core's lists.ts): the same ones Tasks shows, of any kind of thing. One chosen is the whole of the
  // middle, its members as rows, each opening its card; nothing is a project's while it is on show.
  let collections = [];
  let collection = null;   // the one on show, by id
  let collShown = null;    // what the core says of it (GET /lists/:id): {list, rows, groups, manual}
  let collOn = null;       // the member whose card is on show
  const collCounts = new Map();
  let collCounted = "";    // what the counts were taken of: taken again when the collections change

  // ---------------------------------------------------------------- the core

  // Asked of the core as every page asks it (kit.js): one book of what waits, 2xx the answer, given up on if none comes.
  const asked = Kit.core((id, method, path, body) => !!bridge && (bridge.core(id, method, path, body), true));
  const api = (method, path, body) => asked.call(method, path, body);
  const enc = encodeURIComponent;
  // Said as every page says it (kit.js): one line, sentence case, an error in the danger color.
  function say(text, error = false) { Kit.say($("msg"), text, error, 0); }
  const failed = (e) => say(e.message, true);

  // ---------------------------------------------------------------- words

  // Where a thing really is; what kind of thing it is, is Type's.
  const STATUS = { folder: "In the folder", shortcut: "Shortcut", linked: "Linked on a task", snapshot: "Stored on a task", missing: "Missing from its folder" };
  // A row says only where its file really is, when that is not simply the project's folder: a shortcut, a link, a copy
  // stored on a task, gone missing. A page is plain from its group (Writing) and Open; what it is on, and whether it is
  // read, are the details' to say, not the list's.
  const MARK = { shortcut: "↗ shortcut", linked: "↗ linked", snapshot: "stored on a task", missing: "missing" };
  const TYPES = [["page", "Pages"], ["canvas", "Canvases"], ["conversation", "Conversations"], ["document", "Documents"], ["spreadsheet", "Spreadsheets"], ["presentation", "Presentations"], ["pdf", "PDFs"], ["image", "Images"],
    ["audio", "Audio"], ["video", "Video"], ["code", "Code"], ["archive", "Compressed"], ["other", "Other"]];
  const TYPE_WORD = Object.fromEntries(TYPES);
  const TYPE_ONE = { page: "Page", canvas: "Canvas", conversation: "Conversation", document: "Document", spreadsheet: "Spreadsheet", presentation: "Presentation",
    pdf: "PDF", image: "Image", audio: "Audio", video: "Video", code: "Code", archive: "Archive", other: "Other" };
  // A canvas or a thread is not a file: its row's mark says what it is, as an extension does a file's.
  const MARK_OF = { canvas: "CNV", conversation: "TLK" };
  // The theme's tints (tokens.css), so a kind keeps its color in either mode; the mark's letters tell apart two that share one.
  const TYPE_COLOR = { document: "var(--tint-1)", spreadsheet: "var(--tint-2)", presentation: "var(--accent)", pdf: "var(--danger)", image: "var(--tint-3)", audio: "var(--tint-1)",
    video: "var(--muted)", code: "var(--muted)", archive: "var(--tint-4)", other: "var(--muted)", canvas: "var(--tint-3)", conversation: "var(--tint-2)" };
  const ON_KIND = { task: "task", contact: "person", event: "event", note: "note", project: "project", thing: "thing" };
  const projectName = (id) => (projects.find((p) => p.id === id) || {}).name || "a project";
  /** One project chosen, not all of them. What is in no other project is Home's. */
  const oneProject = () => Boolean(project);
  /** A project on show as a whole: narrowing it to some of its files shows those, and taking that off comes back. */
  // A project as a whole (its Overview, or its Suggestions); All projects as a whole too, in Overview: every project's
  // Catalog at once (glanceview.js, everyProject). Files, or any file filter, is the file list.
  const asProject = () => shape !== "files" && (oneProject() || shape === "whole") && !(filters.status || filters.type || filters.days || filters.tags.length || filters.list);
  const whole = () => asProject() && shape === "whole";
  const reviewing = () => asProject() && shape === "review";
  const rowOf = (key) => rows.find((x) => x.key === key) || (visiting && visiting.key === key ? visiting : null);
  // The small × that takes one thing off; a span where it stands inside a button.
  function xBtn(title, onclick, tag = "button") {
    const b = el(tag, { class: "x-btn", title, onclick });
    b.innerHTML = Icons.close();
    return b;
  }
  const size = (n) => (n == null ? "" : n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);
  function when(iso) {
    if (!iso) return "";
    return Kit.ago(iso);
  }
  function dateGroup(iso) {
    if (!iso) return "No date";
    const age = (Date.now() - Date.parse(iso)) / 86_400_000;
    const d = new Date(iso), today = new Date();
    if (d.toDateString() === today.toDateString()) return "Today";
    if (age < 7) return "This week";
    if (age < 31) return "This month";
    return "Earlier";
  }
  /** Where a file is, in words: its folder in the project, or where it lives elsewhere. */
  function whereOf(r) {
    if (r.path) return r.path.includes("/") ? r.path.slice(0, r.path.lastIndexOf("/")) : "";
    if (r.abs) return r.abs.replace(/^\/home\/[^/]+/, "~").replace(/\/[^/]*$/, "");
    return "";
  }

  /** A tree of lists, flat: each with its depth and the names it is inside. */
  function flat(tree, depth = 0, path = []) {
    return tree.flatMap((l) => [{ ...l, depth, path }, ...flat(l.children, depth + 1, [...path, l.name])]);
  }
  /** A project's lists, asked once and kept until the next load. */
  async function listsFor(projectId) {
    if (!listsOf.has(projectId)) listsOf.set(projectId, await api("GET", `/files/lists?project=${enc(projectId)}`).catch(() => []));
    return listsOf.get(projectId);
  }
  const listName = (id) => (flat(lists).find((l) => l.id === id) || {}).name || "the list";

  // ---------------------------------------------------------------- loading

  async function loadProjects() {
    // The pages of no other project are Home's, in its Pages.
    projects = await api("GET", "/projects");
  }

  /** Find: while there is something in the box, what it found is the whole of the middle, each opening its card. */
  const finding = () => Boolean($("q").value.trim());
  const SAID_KIND = { page: "page", canvas: "canvas", thread: "conversation", task: "task", person: "person", organization: "organization", project: "project", event: "event", file: "file" };
  // As the glance's chips are (glanceview.css): the same set, in its order, each in its color with how many, pressed to leave it out.
  const SAID_TYPES = [["page", "Pages", "page"], ["canvas", "Canvases", "canvas"], ["task", "Tasks", "task"], ["file", "Files", "file"], ["person", "People", "contact"], ["organization", "Organizations", "organization"], ["event", "Events", "event"], ["thread", "Conversations", "conversation"], ["project", "Projects", "project"], ["other", "Other", "other"]];
  const saidOff = new Set();   // the types Find leaves out: for as long as there is something in the box
  /** When an event or a task is, with the year where it is not this one's, and a time where it has one. */
  function saidWhen(f) {
    if (!f.when) return f.done ? "done" : "";
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(f.when.at);
    if (!m) return f.done ? "done" : "";
    const d = new Date(+m[1], m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0));
    const day = Kit.day(d);
    const said = [f.when.word, day, m[4] ? Kit.clock(d) : ""].filter(Boolean).join(" ");
    return f.done ? `${said}, done` : said;
  }
  let saidSeq = 0;
  async function drawSaid() {
    const words = $("q").value.trim();
    const seq = ++saidSeq;
    showFinding();
    if (!words) { saidOff.clear(); return; }
    const host = $("said");
    if (words.length < 2) { host.replaceChildren(Kit.empty("Keep typing")); return; }
    const ask = () => api("GET", `/meaning/words?q=${enc(words)}${oneProject() ? `&first=${enc(project)}` : ""}${saidOff.size ? `&off=${[...saidOff].join(",")}` : ""}`).catch(() => ({ found: [], more: false, total: 0, kinds: {} }));
    const got = await ask();
    if (seq !== saidSeq) return;
    const everyKind = Object.values(got.kinds || {}).reduce((a, b) => a + b, 0);
    if (!everyKind) { host.replaceChildren(Kit.empty(`Nothing found for “${words}”`)); return; }
    const row = (f) => el("button", { class: "said-row", onclick: () => showCard(f.open, "said").catch(failed) },
      f.title, el("span", { class: "w" }, [SAID_KIND[f.kind], saidWhen(f), f.project && !f.here ? projectName(f.project) : ""].filter(Boolean).join(" · ")),
      el("span", { class: "line" }, f.before, el("mark", {}, f.hit), f.after));
    const here = got.found.filter((f) => f.here), rest = got.found.filter((f) => !f.here);
    const part = (name, list) => (list.length ? [el("div", { class: "s-head" }, name), ...list.map(row)] : []);
    // The kinds found: one pick with their counts, as a glance's (glanceview.js, UX-AUDIT 5.2), not a row of chips.
    const types = el("div", { class: "gv-kinds" }, kindsPick(got.kinds));
    if (!got.found.length) { host.replaceChildren(el("div", { class: "said-head" }, `No results of those kinds for “${words}”`), types); return; }
    host.replaceChildren(el("div", { class: "said-head" }, `${got.total} result${got.total === 1 ? "" : "s"} for “${words}”${got.more ? `, the first ${got.found.length} shown` : ""}`), types,
      ...(oneProject() ? [...part(`In ${projectName(project)}`, here), ...part(here.length ? "Elsewhere" : `Elsewhere, none in ${projectName(project)}`, rest)] : got.found.map(row)));
  }
  /**
   * Find's kinds: "Kinds ▾" (or "3 of 10 kinds ▾"), whose pop-up has a row for each kind with how many were found, each
   * on or off, and All or None. Up while kinds are turned on and off: drawn again in place as Find draws again.
   */
  let saidKindsOpen = null;
  function kindsPick(counts) {
    const total = SAID_TYPES.length, shown = total - SAID_TYPES.filter(([k]) => saidOff.has(k)).length;
    const list = () => el("div", { class: "menu-list gv-kinds-list" },
      ...SAID_TYPES.map(([k, name, color]) => {
        const n = counts[k] || 0;
        return el("button", { class: "menu-item" + (saidOff.has(k) ? "" : " on") + (n ? "" : " none"), role: "menuitemcheckbox", "aria-checked": String(!saidOff.has(k)),
          onclick: (e) => { e.stopPropagation(); if (saidOff.has(k)) saidOff.delete(k); else saidOff.add(k); drawSaid(); } },
          el("span", { class: "tick" }, saidOff.has(k) ? "" : "✓"), el("span", { class: "dot", style: `background: var(--k-${color})` }),
          el("span", { class: "lbl" }, name), el("span", { class: "n" }, String(n)));
      }),
      el("div", { class: "menu-sep" }),
      el("button", { class: "t-btn small kall", title: saidOff.size ? "Show every kind" : "Hide every kind", onclick: (e) => {
        e.stopPropagation();
        if (saidOff.size) saidOff.clear(); else for (const [k] of SAID_TYPES) saidOff.add(k);
        drawSaid();
      } }, saidOff.size ? "All" : "None"));
    const pick = el("button", { class: "t-btn kpick" + (shown < total ? " on" : ""), "aria-haspopup": "true", title: "Which kinds of thing are shown" },
      shown === total ? "Kinds ▾" : `${shown} of ${total} kinds ▾`);
    pick.addEventListener("click", (e) => {
      e.stopPropagation();
      if (saidKindsOpen) { Kit.popAway(); return; }
      saidKindsOpen = list();
      Kit.pop(pick, saidKindsOpen, { onClose: () => { saidKindsOpen = null; } });
    });
    if (saidKindsOpen && saidKindsOpen.isConnected) { const next = list(); saidKindsOpen.replaceWith(next); saidKindsOpen = next; }
    return pick;
  }

  /** What the middle shows, and the buttons that are about it: none of them while finding. */
  function showFinding() {
    const on = finding(), others = asProject(), coll = Boolean(collection);
    $("said").hidden = !on;
    $("coll").hidden = on || !coll;
    $("glance").hidden = on || coll || !whole();
    $("review").hidden = on || coll || !reviewing();
    $("rows").hidden = on || coll || others;
    drawControls();
    if (on) $("count").textContent = "";
  }

  let loadSeq = 0;
  async function load() {
    const q = new URLSearchParams();
    if (project) q.set("project", project);
    if (filters.q) q.set("q", filters.q);
    if (filters.status) q.set("status", filters.status);
    if (filters.type) q.set("type", filters.type);
    if (filters.days) q.set("days", String(filters.days));
    for (const t of filters.tags) q.append("tag", t);
    const inProject = oneProject();
    if (filters.list && inProject) q.set("list", filters.list);
    q.set("sort", view === "date" ? "date" : "name");
    // Asked together, not one after another.
    // One overtaken by a later one (a collection or a card asked for while the first was out) leaves what it read: read
    // before the collection was chosen, it would take the collection for gone and go back to the project.
    const mine = ++loadSeq;
    const [got, c, l, cl, shownNow] = await Promise.all([
      api("GET", `/files?${q}`),
      api("GET", `/files/counts${project ? `?project=${enc(project)}` : ""}`).catch(() => counts),
      inProject ? api("GET", `/files/lists?project=${enc(project)}`).catch(() => []) : [],
      api("GET", "/lists").catch(() => collections),
      collection ? api("GET", `/lists/${enc(collection)}`).catch(() => null) : null]);
    if (mine !== loadSeq) return;
    counts = c; lists = (l || []).filter((x) => !goingAway.has(`list:${x.id}`));
    askEverything();
    collections = (cl || []).filter((x) => !goingAway.has(`coll:${x.id}`));
    if (collection) {
      collShown = shownNow;
      if (collShown) collCounts.set(collection, collShown.rows.length);
      // Gone (deleted in Tasks, say): back to what was there before it.
      if (!collShown) { collection = null; collOn = null; }
    }
    countCollections();
    if (inProject) listsOf.set(project, lists);
    if (filters.list && !flat(lists).some((l) => l.id === filters.list)) filters.list = "";
    readState = got.read || {};
    readAbout = got.about || {};
    reading = got.reading || reading;
    // Read or not (the book's colour): lit, or grey and red — told here, from what the core says of each.
    const readOk = (r) => asProject() || readFilter === "all" || (readFilter === "read" ? readState[r.key] === "read" : readState[r.key] && readState[r.key] !== "read");
    // Deleted or put in the trash, its Undo still up (Kit.undoable): not shown, whatever the core still says.
    rows = got.rows.filter((r) => readOk(r) && !goingAway.has(r.key));
    total = readFilter === "all" ? got.total : rows.length;
    for (const k of [...picked]) if (!rows.some((r) => r.key === k)) picked.delete(k);
    if (got.version !== version) glanceOld = true;
    version = got.version;
    if (chosen && !rowOf(chosen)) chosen = null;
    draw();
    if (got.unwatched.length) say(`Too large to watch, read when asked: ${got.unwatched.map(projectName).join(", ")}`);
  }
  const reload = () => load().catch(failed);
  // Changes from another machine (surface.js): the list read again.
  addEventListener("talaris:synced", () => { load().catch(() => undefined); });

  // Looked at again when the core says something changed, while it is out.
  setInterval(async () => {
    if (!bridge || !(surface.up || WINDOW)) return;
    try {
      const v = await api("GET", "/files/version");
      if (v.version !== version) await load();
      // Files still to be read: looked at again now and then, to see them read.
      else if (reading.pending && ++sinceRead >= 5) { sinceRead = 0; await load(); }
    } catch { /* the core is away for a moment */ }
  }, 2000);
  let sinceRead = 0;

  // ---------------------------------------------------------------- drawing

  function draw() {
    const asWhole = whole();
    const others = asProject();
    showFinding();
    drawSide();
    drawRows();
    drawColl();
    drawDetail();
    if (collection) { $("count").textContent = finding() || !collShown ? "" : String(collRows().length); return; }
    if (asWhole && !finding() && (glanceOld || glance.loadedFor() !== (project || "*"))) { glanceOld = false; glance.load(); }
    if (reviewing() && !finding()) review();
    // Each counts its own.
    if (others || finding()) { $("count").textContent = ""; return; }
    $("count").textContent = total > rows.length ? `${rows.length} of ${total}` : String(total);
    // Still to be read, across what is listed: said beside the count.
    const waiting = rows.filter((r) => readState[r.key] === "waiting").length;
    if (waiting) $("count").textContent += ` · ${waiting} not read yet`;
  }

  // Sections of the left side folded away, and lists folded on the lists inside them: kept between visits.
  const folded = new Set(store.get("talaris.files.folded", []));
  function fold(key) {
    if (folded.has(key)) folded.delete(key); else folded.add(key);
    store.set("talaris.files.folded", [...folded]);
    drawSide();
  }

  // The order of the projects on the left: as they were made, by name, by how much is in them, by what changed last.
  // Home stays at the top whichever.
  const ORDERS = [["made", "As made"], ["name", "By name"], ["items", "Most items"], ["edited", "Last edited"]];
  let projectOrder = store.get("talaris.files.projectOrder", "made");
  if (!ORDERS.some(([k]) => k === projectOrder)) projectOrder = "made";
  function orderedProjects() {
    const c = counts || { projects: {}, edited: {} };
    const by = {
      made: () => 0,
      name: (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }),
      items: (a, b) => (c.projects[b.id] ?? 0) - (c.projects[a.id] ?? 0),
      edited: (a, b) => ((c.edited || {})[b.id] ?? 0) - ((c.edited || {})[a.id] ?? 0),
    }[projectOrder];
    return [...projects].sort((a, b) => Number(Boolean(b.home)) - Number(Boolean(a.home)) || by(a, b));
  }

  function drawSide() {
    const here = surface.project;
    // Each with how many there are (the core's /files/counts): in each project; and, in the project chosen, of each kind.
    const item = (label, on, onclick, extra, count) => el("button", { class: `s-item${on ? " on" : ""}`, onclick }, el("span", { class: "nm" }, label), extra,
      count !== undefined ? el("span", { class: "n" }, String(count)) : null);
    // A section: its heading folds it; folded, only what is chosen in it still shows, so a filter on is never out of sight.
    const section = (key, title, items, extra = null) => {
      const shut = folded.has(key);
      const head = el("div", { class: `s-head fold${shut ? " shut" : ""}`, title: shut ? "Show" : "Fold away", onclick: () => fold(key) },
        Kit.caret(!shut), el("span", { class: "s-title" }, title), extra);
      return [head, ...(shut ? items.filter((x) => x && x.classList.contains("on")) : items)];
    };
    const c = counts || { all: undefined, projects: {}, status: {}, type: {}, tags: {} };
    const tagsHere = [...new Set(rows.flatMap((r) => r.tags))].sort();
    const shown = [...new Set([...tagsHere, ...filters.tags])];
    // Lists inside a folded list are not shown; the folded one says so with its twist.
    const listRows = [];
    const walkLists = (nodes, depth) => {
      for (const l of nodes) {
        const has = l.children.length > 0;
        const shut = folded.has(`list:${l.id}`);
        const tw = Kit.caret(has && !shut);
        tw.classList.add("tw");
        if (has) tw.addEventListener("click", (e) => { e.stopPropagation(); fold(`list:${l.id}`); }); else tw.classList.add("none");
        const b = item(l.name, filters.list === l.id, () => { filters.list = filters.list === l.id ? "" : l.id; chosen = null; picked.clear(); reload(); }, null, l.count);
        b.prepend(tw);
        b.style.paddingLeft = `${8 + depth * 14}px`;
        dropOnList(b, { ...l, depth });
        listRows.push(b);
        if (has && !shut) walkLists(l.children, depth + 1);
      }
    };
    if (oneProject()) walkLists(lists, 0);
    $("side").replaceChildren(...[
      ...section("projects", "Projects", [
        item("All projects", project === "" && !collection, () => setProject(""), null, shape !== "files" && everything ? everything.all : c.all),
        ...orderedProjects().map((p) => item(p.name, project === p.id && !collection, () => setProject(p.id), p.id === here ? el("span", { class: "here" }, "here") : null, projectCount(p.id))),
        // The archived ones, at the foot (UX-AUDIT 5.3): the Archive panel, the desktop's (not on the web: data-verb).
        bridge && bridge.openArchive ? (() => { const a = item("Archived projects", false, () => bridge.openArchive(), null, undefined); a.dataset.verb = "openArchive"; a.classList.add("archived-foot"); a.title = "Browse them, search them, bring one back"; return a; })() : null].filter(Boolean),
        el("button", { class: "add order", onclick: (e) => {
          e.stopPropagation();
          projectOrder = ORDERS[(ORDERS.findIndex(([k]) => k === projectOrder) + 1) % ORDERS.length][0];
          store.set("talaris.files.projectOrder", projectOrder);
          drawSide();
        },
          title: `Order: ${ORDERS.find(([k]) => k === projectOrder)[1]} — press for ${ORDERS[(ORDERS.findIndex(([k]) => k === projectOrder) + 1) % ORDERS.length][1].toLowerCase()}` }, "⇅", el("span", { class: "lbl" }, ORDERS.find(([k]) => k === projectOrder)[1]))),
      // Collections, Tasks' as well as any other: of any kind of thing, belonging to no project. Not the lists below,
      // which are one project's grouping of its files.
      ...section("collections", "Collections", collections.map((l) => item(l.name, collection === l.id, () => openCollection(l.id),
        l["talaris:syncedBy"] ? el("span", { class: "here", title: `Synced by ${l["talaris:syncedBy"]}` }, "⇄") : null, collCounts.get(l.id))),
        el("button", { class: "add", title: "A new collection", onclick: (e) => { e.stopPropagation(); editCollection(null); } }, "+")),
      // The project's lists, inside one another: one chosen shows what it holds; its own things, then its lists'.
      ...(oneProject() && !collection ? section("lists", "Lists", listRows,
        el("button", { class: "add", title: "A new list", onclick: (e) => { e.stopPropagation(); newList(null); } }, "+")) : []),
      ...(shown.length ? section("tags", "Tags", shown.map((t) => item(`#${t}`, filters.tags.includes(t), () => {
        filters.tags = filters.tags.includes(t) ? filters.tags.filter((x) => x !== t) : [...filters.tags, t];
        reload();
      }, null, c.tags[t] ?? 0))) : []),
      ...section("status", "Where it is", Object.entries(STATUS).map(([k, label]) => item(label, filters.status === k, () => { filters.status = filters.status === k ? "" : k; reload(); }, null, c.status[k] ?? 0))),
      ...section("type", "Type", TYPES.map(([k, label]) => item(label, filters.type === k, () => { filters.type = filters.type === k ? "" : k; reload(); }, null, c.type[k] ?? 0))),
      ...section("kept", "Kept views", [
        ...kept.map((k, i) => item(k.name, false, () => useKept(k), xBtn("Forget it", (e) => {
          e.stopPropagation(); kept.splice(i, 1); store.set("talaris.files.kept", kept); drawSide();
        }, "span"))),
        el("button", { class: "t-btn small s-keep", onclick: keepView }, "+ Keep this view")])].filter(Boolean));
  }

  function groupsOf(list) {
    const out = new Map();
    const put = (k, r, rank) => { if (!out.has(k)) out.set(k, { rank, rows: [] }); out.get(k).rows.push(r); };
    const DATES = ["Today", "This week", "This month", "Earlier", "No date"];
    const order = orderedProjects(); const pIndex = (id) => { const i = order.findIndex((p) => p.id === id); return i < 0 ? order.length : i; };
    for (const r of list) {
      const pre = project ? "" : `${projectName(r.project)} · `;
      if (view === "type") put(TYPE_WORD[r.type] || "Other", r, [TYPES.findIndex((t) => t[0] === r.type)]);
      else if (view === "date") put(dateGroup(r.mtime), r, [DATES.indexOf(dateGroup(r.mtime))]);
      // By folder, project by project in their order: the top first, the folders by name, then what is not in the folder.
      else if (filters.list) put(listName(filters.list), r, [0]);
      else if (r.status.includes("canvas")) put(`${pre}Canvases`, r, [pIndex(r.project), 3, ""]);
      else if (r.status.includes("conversation")) put(`${pre}Conversations with Morgan`, r, [pIndex(r.project), 4, ""]);
      else if (!r.path) put(`${pre}From elsewhere`, r, [pIndex(r.project), 2, ""]);
      else put(`${pre}${whereOf(r) || "Top"}`, r, [pIndex(r.project), whereOf(r) ? 1 : 0, whereOf(r).toLowerCase()]);
    }
    const cmp = (a, b) => { for (let i = 0; i < a.length; i++) { if (a[i] < b[i]) return -1; if (a[i] > b[i]) return 1; } return 0; };
    return [...out].sort((a, b) => cmp(a[1].rank, b[1].rank)).map(([k, g]) => [k, g.rows]);
  }

  function rowEl(r) {
    const gone = r.status.includes("missing");
    const where = project ? whereOf(r) : `${projectName(r.project)}${whereOf(r) ? ` / ${whereOf(r)}` : ""}`;
    const row = el("div", { class: `row${r.key === chosen || picked.has(r.key) ? " on" : ""}${gone ? " gone" : ""}`, "data-key": r.key,
      onclick: (e) => pick(r.key, e), ondblclick: () => open(r) },
      el("span", { class: "ic", style: `background:${TYPE_COLOR[r.type] || TYPE_COLOR.other}` }, MARK_OF[r.type] || (r.name.split(".").pop() || "").slice(0, 3).toUpperCase()),
      el("span", { class: "nm", title: r.abs || r.name }, r.name, where ? el("span", { class: "where" }, where) : null),
      el("span", { class: "marks" },
        // Another machine's shortcut (docs/SYNC.md, *Shortcuts*): "on XPS 13", not "missing".
        ...r.status.filter((s) => MARK[s]).map((s) => el("span", { class: `mk ${s}` }, s === "missing" && r.elsewhere ? `on ${r.elsewhere}` : MARK[s])),
        r.alsoIn && r.alsoIn.length ? el("span", { class: "mk on", title: r.alsoIn.map(projectName).join(", ") }, `also in ${r.alsoIn.length === 1 ? projectName(r.alsoIn[0]) : `${r.alsoIn.length} projects`}`) : null,
        ...r.tags.slice(0, 3).map((t) => el("span", { class: "mk tag" }, `#${t}`))),
      book(r),
      // What kind of file, in the words of the Type list on the left: a page is a page.
      el("span", { class: "type" }, r.status.includes("page") ? "Page" : TYPE_ONE[r.type] || "Other"),
      el("span", { class: "date" }, when(r.mtime)),
      el("span", { class: "size" }, size(r.size)));
    // Dragged as every list's are (kit.js): this row, or every row picked if it is one of them, as it is picked up.
    Kit.draggable(row, () => ({ project: r.project, keys: picked.has(r.key) ? [...picked] : [r.key] }));
    if (filters.list) dropToOrder(row, r);
    return row;
  }

  // Whether search has read it: a small book — grey waiting, lit in the accent read (its tip what it is about), red read with
  // nothing in it to find it by. None for what is not read (a page is a page; audio, archives…).
  function book(r) {
    const st = readState[r.key];
    const b = el("span", { class: `book ${st || "none"}`, title: st === "read" ? (readAbout[r.key] || "Read") : st === "waiting" ? "Not read yet. Settings → Data sets when files are read."
      : st === "nowords" ? "No words in it, so it's found by its name only" : st === "unreadable" ? "Can't be read, so it's found by its name only" : "" });
    if (st) { b.innerHTML = Icons.book(); b.setAttribute("role", "img"); b.setAttribute("aria-label", b.title || st); }
    return b;
  }

  // Drawn again where it was scrolled to (kit.js), as every list is.
  function drawRows() { if (!asProject()) Kit.keepScroll($("rows"), drawRowsNow); }
  function drawRowsNow() {
    if (!rows.length) {
      $("rows").replaceChildren(Kit.empty(filters.list && !(filters.q || filters.status || filters.type || filters.days || filters.tags.length)
        ? `Nothing in ${listName(filters.list)} yet. Drag things onto it on the left, or choose one and Add to a list.`
        : filters.q || filters.status || filters.type || filters.days || filters.tags.length
        ? "Nothing matches" : `No files here yet. Add some with Add…${WINDOW ? ", or drop them on this window" : ""}.`));
      return;
    }
    // Where each lives, nested — but a list is its own order, so it is shown as one.
    if (view === "tree" && !filters.list) { drawTree(); return; }
    const groups = groupsOf(rows);
    order = groups.flatMap(([, list]) => list.map((r) => r.key));
    $("rows").replaceChildren(...groups.flatMap(([name, list]) => [
      el("div", { class: "g-head" }, name, el("span", { class: "n" }, String(list.length))), ...list.map(rowEl)]));
  }

  // ---------------------------------------------------------------- the tree

  // What is open in the tree, by key: kept between visits.
  const openNodes = new Set(store.get("talaris.files.open", []));
  function toggle(key) {
    if (openNodes.has(key)) openNodes.delete(key); else openNodes.add(key);
    store.set("talaris.files.open", [...openNodes]);
    drawRows();
  }

  /**
   * Where each thing lives, nested: in each project its folders and their files,
   * a page under the page it is in (its children live in a folder of its name),
   * a canvas under its canvas; Morgan's conversations, and what lives elsewhere
   * (shortcuts, links, copies kept on tasks), each apart at the end.
   */
  function treeOf(list) {
    const roots = [];
    const nodes = new Map();
    const node = (key, name, into, extra = {}) => {
      let n = nodes.get(key);
      if (!n) { n = { key, name, kids: [], ...extra }; nodes.set(key, n); into.push(n); }
      return n;
    };
    const byKey = new Map(list.map((r) => [r.key, r]));
    const order = orderedProjects(); const pIndex = (id) => { const i = order.findIndex((x) => x.id === id); return i < 0 ? order.length : i; };
    const mine = new Map();
    for (const r of list) mine.set(r.project, [...(mine.get(r.project) || []), r]);
    for (const p of [...mine.keys()].sort((a, b) => pIndex(a) - pIndex(b))) {
      // One project chosen: its things at the top. All of them: each project a folder of its own.
      const top = project ? roots : node(`d:${p}`, projectName(p), roots, { dir: true }).kids;
      const container = (dir) => {
        if (!dir) return top;
        const page = byKey.get(`p:${p}/${dir}.md`);
        if (page && page.status.includes("page")) return place(page).kids;
        const at = dir.lastIndexOf("/");
        return node(`d:${p}/${dir}`, dir.slice(at + 1), container(at < 0 ? "" : dir.slice(0, at)), { dir: true }).kids;
      };
      const place = (r) => {
        if (nodes.has(r.key)) return nodes.get(r.key);
        let into;
        if (r.path) { const at = r.path.lastIndexOf("/"); into = container(at < 0 ? "" : r.path.slice(0, at)); }
        else if (r.under && byKey.has(r.under)) into = place(byKey.get(r.under)).kids;
        else if (r.status.includes("canvas")) into = top;
        else if (r.status.includes("conversation")) into = node(`d:${p}/~talk`, "Conversations with Morgan", top, { dir: true, last: 2 }).kids;
        else into = node(`d:${p}/~elsewhere`, "From elsewhere", top, { dir: true, last: 1 }).kids;
        return node(r.key, r.name, into, { row: r });
      };
      for (const r of mine.get(p)) place(r);
    }
    // Folders first, then what is in them, by name; the apart ones last. Each folder counts what is under it.
    const tidy = (list) => {
      list.sort((a, b) => (a.last || 0) - (b.last || 0) || Number(Boolean(b.dir)) - Number(Boolean(a.dir))
        || a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }));
      let n = 0;
      for (const x of list) { x.count = tidy(x.kids); n += x.count + (x.row ? 1 : 0); }
      return n;
    };
    tidy(roots);
    return roots;
  }

  // A folder, drawn as one: the twist before it is what opens it.
  const dirIcon = () => { const i = el("span", { class: "ic dir-ic" }); i.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M2 4.5h4l1.5 1.5H14v6.5H2z"/></svg>'; return i; };
  function drawTree() {
    const out = [];
    order = [];
    // Looking for something: everything open, so it is seen where it is.
    const looking = Boolean(filters.q || filters.status || filters.type || filters.days || filters.tags.length || readFilter !== "all");
    const walk = (list, depth) => {
      for (const n of list) {
        const has = n.kids.length > 0;
        const open = looking || openNodes.has(n.key);
        const tw = Kit.caret(has && open);
        tw.classList.add("tw");
        if (has) tw.addEventListener("click", (e) => { e.stopPropagation(); toggle(n.key); }); else tw.classList.add("none");
        const indent = `padding-left:${8 + depth * 16}px`, pad = `${8 + depth * 16}px`;
        if (n.dir) {
          out.push(el("div", { class: "row tree dir", style: indent, onclick: () => toggle(n.key) }, tw,
            dirIcon(), el("span", { class: "nm" }, n.name), el("span", { class: "n" }, String(n.count))));
        } else {
          const r = rowEl(n.row);
          r.classList.add("tree");
          r.style.paddingLeft = pad;
          r.prepend(tw);
          out.push(r);
          order.push(n.row.key);
        }
        if (has && open) walk(n.kids, depth + 1);
      }
    };
    walk(treeOf(rows), 0);
    $("rows").replaceChildren(...out);
  }

  // ---------------------------------------------------------------- dragging

  /** Dropped on a list on the left: put in it (a list holds only its project's). */
  function dropOnList(target, l) {
    Kit.dropZone(target, { accepts: (d) => !!(d && d.keys), where: () => null, drop: (d) => {
      api("POST", `/files/lists/${enc(l.id)}/items`, { project, keys: d.keys }).then((x) => {
        say(`${x.added ? `${x.added} in ${l.name}` : `Already in ${l.name}`}${x.refused.length ? `; ${x.refused.length} not in ${projectName(project)}, so not` : ""}`);
        return load();
      }).catch(failed);
    } });
  }

  /** In a list shown, its own things dragged into an order: dropped before the one under the pointer. */
  function dropToOrder(target, r) {
    const l = flat(lists).find((x) => x.id === filters.list);
    if (!l || !l.items.includes(r.key)) return;
    Kit.dropZone(target, { accepts: (d) => !!(d && d.keys), drop: (d, where) => {
      const after = where === "below";
      const moving = d.keys.filter((k) => l.items.includes(k) && k !== r.key);
      if (!moving.length) return;
      const rest = l.items.filter((k) => !moving.includes(k));
      const at = rest.indexOf(r.key) + (after ? 1 : 0);
      rest.splice(at, 0, ...moving);
      api("PUT", `/files/lists/${enc(l.id)}/order`, { project, keys: rest }).then(reload, failed);
    } });
  }

  /** A row pressed: alone; with Ctrl (or ⌘) added or taken out; with Shift, everything from the last one picked to it. */
  function pick(key, e) {
    if (e.shiftKey && anchor && order.includes(anchor)) {
      const [a, b] = [order.indexOf(anchor), order.indexOf(key)].sort((x, y) => x - y);
      if (!e.ctrlKey && !e.metaKey) picked.clear();
      for (const k of order.slice(a, b + 1)) picked.add(k);
    } else if (e.ctrlKey || e.metaKey) {
      if (!picked.size && chosen) picked.add(chosen);
      if (picked.has(key)) picked.delete(key); else picked.add(key);
      anchor = key;
    } else {
      picked.clear();
      anchor = key;
    }
    chosen = picked.size === 1 ? [...picked][0] : picked.size ? null : key;
    if (picked.size === 1) picked.clear();
    drawRows();
    drawDetail();
  }

  // ---------------------------------------------------------------- the one chosen

  /**
   * A project chosen and nothing in it: the project itself — what it is about (Morgan's, from its tasks, or yours,
   * edited here), what is in it, and what it might be connected to (suggest.ts, by its description), with Glance a
   * press away.
   */
  let libraryChat = null;
  function drawProject() {
    const id = project;
    const key = `project:${id}`;
    const p = projects.find((x) => x.id === id) || {};
    const c = counts || { projects: {} };
    const aboutHost = el("div", { class: "d-read" });
    api("GET", `/projects/${enc(id)}/about`).then((t) => {
      if (project !== id || chosen) return;
      if (!t.can) { aboutHost.replaceChildren(el("div", { class: "d-sub" }, p.home ? "Home: what is in no other project" : "")); return; }
      aboutHost.replaceChildren(...aboutEditor("About it", t.about, t.aboutByYou,
        "What the project is for — Morgan writes it from the project's tasks, or write it yourself",
        (about) => api("PUT", `/projects/${enc(id)}/about`, { about })));
    }).catch(() => {});
    const acts = [];
    if (!p.home && id !== surface.project) acts.push(el("button", { class: "t-btn small", "data-verb": "goProject", onclick: () => bridge.goProject(id) }, "Go to this project"));
    // Shown as a whole, its glance is here already.
    if (window.Peek && bridge.glanceAt && !whole()) acts.push(Peek.glanceButton(key, glanceAt, "t-btn small"));
    const linkedHost = el("div", { class: "d-linked" });
    drawLinked(id, linkedHost);
    // What Talaris has come to know of it: read from what is in it, as that changes (project-profile.ts).
    const knownHost = el("div", {});
    api("GET", `/projects/${enc(id)}/profile`).then((pf) => {
      if (project !== id || chosen || (!pf.keywords.length && !pf.summary)) return;
      knownHost.replaceChildren(...[el("div", { class: "d-sub", title: "Worked out from what is in the project, and kept up as that changes" }, "What it seems to be about"),
        pf.summary ? el("div", { class: "d-said" }, pf.summary) : null,
        pf.keywords.length ? el("div", { class: "chips d-known" }, pf.keywords.map((w) => el("span", { class: "chip" }, el("span", { class: "lbl" }, w)))) : null].filter(Boolean));
    }).catch(() => {});
    const sugg = window.Peek ? Peek.suggestions(key, api, {
      open: (eid) => Peek.show(eid, api, { openTask: (t) => bridge.openTask(t), openPerson: (x) => bridge.openPerson(x),
        openPlace: (x) => bridge.openPlace(x.kind, x.project, x.where), openEvent: (cal, u, st) => bridge.openEvent(cal, u, st), openUrl: (u) => bridge.openUrl(u) }),
      openPlace: (x) => bridge.openPlace(x.kind, x.project, x.where),
      changed: (res) => { say(res.said || "Done"); reload(); },
    }) : null;
    // Its chat (projectchat.js): the project itself to talk with, on Morgan's brain, briefed from Talaris at each turn.
    // Drawn again (the Library reloads): the same chat kept, with what is being typed and a reply on its way.
    if (libraryChat && libraryChat.id !== id) { libraryChat.chat.destroy(); libraryChat = null; }
    if (!libraryChat && window.ProjectChat && p.name) {
      const host = el("div", { class: "d-chat" });
      libraryChat = { id, host, chat: ProjectChat.mount(host, { bridge, id, name: p.name }) };
    }
    const chatHost = libraryChat ? libraryChat.host : null;
    $("detail").replaceChildren(...[
      el("h2", {}, p.name || "A project"),
      el("div", { class: "d-status" }, el("span", {}, el("b", {}, "A project"), whole() ? "" : (c.projects[id] ?? 0) ? ` — ${c.projects[id]} here in the Library; choose one to see it.` : " — nothing of it in the Library yet.")),
      aboutHost,
      knownHost,
      linkedHost,
      acts.length ? el("div", { class: "d-sub" }, "Do") : null,
      acts.length ? el("div", { class: "d-acts" }, ...acts) : null,
      libraryChat ? el("div", { class: "d-sub" }, "Chat") : null,
      libraryChat ? chatHost : null,
      sugg,
    ].filter(Boolean));
  }

  /**
   * What the project has linked from elsewhere: each folder (watched, so what
   * changes in it changes here; refreshed now by hand) and each file linked on
   * its own — each unlinked on a second press. Nothing on disk is touched.
   */
  function drawLinked(id, host) {
    api("GET", `/files/linked?project=${enc(id)}`).then((got) => {
      if (project !== id || chosen) return;
      const home = (p) => p.replace(/^\/home\/[^/]+/, "~");
      const files = (n) => `${n} file${n === 1 ? "" : "s"}`;
      // A linked folder or file is on the desktop machine that linked it: from the web (bridge.can) it is not missing,
      // only elsewhere, and only that machine can look at it again.
      const elsewhere = Boolean(bridge && bridge.can && !bridge.can("refreshFolder"));
      const where = (path, exists, more) => el("small", { class: exists || elsewhere ? "" : "bad" },
        exists ? `${home(path)}${more ? ` · ${more}` : ""}` : `${home(path)} · ${elsewhere ? "on a desktop machine" : "not there now"}`);
      const folders = got.folders.map((f) => el("div", { class: "d-link" },
        el("span", { class: "nm", title: f.folder }, el("b", {}, f.folder.split("/").pop()),
          where(f.folder, f.exists, files(f.files))),
        el("button", { class: "t-btn small", "data-verb": "refreshFolder", title: "Look at it now for what is new or gone", onclick: async (e) => {
          e.currentTarget.disabled = true;
          try { const r = await api("POST", "/files/folder/refresh", { project: id, path: f.folder }); say(r.changed ? `${files(r.changed)} changed` : "Up to date"); } catch (x) { failed(x); }
          reload();
        } }, "Refresh"),
        el("button", { class: "t-btn small", title: "Take its files out of this project; nothing on disk changes", onclick: async (e) => {
          if (!Kit.ask(e.currentTarget, { key: `unlink:${f.folder}`, ask: "Unlink it?" })) return;
          try { const r = await api("DELETE", `/files/folder?project=${enc(id)}&path=${enc(f.folder)}`); say(`${f.folder.split("/").pop()} unlinked; ${files(r.gone)} out of the project, none deleted`); } catch (x) { failed(x); }
          reload();
        } }, "Unlink")));
      const singles = got.files.map((f) => el("div", { class: "d-link" },
        el("span", { class: "nm", title: f.path }, el("b", {}, f.name),
          where(f.path, f.exists, "")),
        el("button", { class: "t-btn small", title: "Take it out of this project; the file stays where it is", onclick: async (e) => {
          if (!Kit.ask(e.currentTarget, { key: `unlink:${f.entity}`, ask: "Unlink it?" })) return;
          try { await api("DELETE", `/files/shortcut/${enc(f.entity)}`); say(`${f.name} unlinked; the file is where it was`); } catch (x) { failed(x); }
          reload();
        } }, "Unlink")));
      host.replaceChildren(...(folders.length ? [el("div", { class: "d-sub" }, "Linked folders"), ...folders] : []),
        ...(singles.length ? [el("div", { class: "d-sub" }, "Linked files"), ...singles] : []));
    }).catch(() => {});
  }

  /** The projects a thing is in, each to go to; only Home's, said so. */
  function projectsOf(r) {
    const home = (projects.find((p) => p.home) || {}).id;
    const lives = r.status.includes("shortcut") ? [...(r.alsoIn || []).slice(0, 1), r.project, ...(r.alsoIn || []).slice(1)] : [r.project, ...(r.alsoIn || [])];
    const ids = [...new Set(lives.filter(Boolean))];
    const go = (id) => el("button", { class: "d-proj", title: `Show ${projectName(id)}'s`, onclick: () => { project = id; collection = null; filters.list = ""; reload(); } }, projectName(id));
    if (ids.length === 1 && ids[0] === home) return el("span", {}, go(home), el("span", { class: "d-dim" }, " only — in no project"));
    return el("span", {}, ...ids.flatMap((id, i) => [i ? ", " : null, go(id)]).filter((x) => x !== null));
  }

  // ---------------------------------------------------------------- a thing's card
  //
  // Everything has a card here, and that is what everything opens to (peek.js, openCard). A file, a page, a canvas, a
  // conversation or a project has its place in the list, and its card is what the list already shows of it; anything
  // else — a person, an organization, a task, an event — is drawn from what the core says of it.

  let cardOf = null;    // the entity whose card is on show: the list's own choosing puts it away
  let cardDrawn = null; // the one drawn: left as it is, and as typed, until it is asked to be drawn again
  let cardSeq = 0;
  let entityTypes = null;
  let startSeen = 0;    // the last "open on this thing" taken (surface.start.n)

  /** Whatever narrows the list, off: what was asked for is to be found in it. */
  function clearFilters() {
    filters = { q: "", status: "", type: "", days: 0, tags: [], list: "" };
    collection = null; collOn = null;
    readFilter = "all";
    if ($("q")) $("q").value = "";
    saidSeq++;
    picked.clear();
    drawControls();
  }
  /** The row a key is shown by, for a thing in the list. */
  function rowKeyOf(kind, body, inProject, rest) {
    if (kind === "page") return `p:${inProject}/Writing/${rest}.md`;
    if (kind === "canvas") return `v:${inProject}/${rest}`;
    if (kind === "thread") return `t:${rest}`;
    if (kind === "file") return `p:${inProject}/${rest}`;
    return kind === "att" ? body : "";
  }
  /** Glance on a thing: here, in the project on show as a whole; or in its own window. */
  function glanceAt(key) {
    if (whole()) { glance.startAt(key); glance.load(); } else bridge.glanceAt(key);
  }
  /**
   * A thing's card, by the key Glance and suggestions know it by. `stay`: asked from within, where a project shown as a
   * whole stays on show, whoever's the thing is, until a project is what was asked for. "said": found by its words,
   * and what was being looked through stays, however it is shown.
   */
  async function showCard(key, stay = false) {
    const at = key.indexOf(":");
    const kind = key.slice(0, at), body = key.slice(at + 1);
    const slash = body.indexOf("/");
    const inProject = slash > 0 ? body.slice(0, slash) : "", rest = slash > 0 ? body.slice(slash + 1) : "";
    // A collection (`l:<id>`, files_panel.py `open_on`): it fills the middle, as when chosen in the side column.
    if (kind === "l") { await openCollection(body); return; }
    if (kind === "e") {
      // One standing for a place or a project is shown as that; the rest have a card of their own.
      const place = await api("GET", `/entities/${enc(body)}/place`).catch(() => null);
      if (place && place.kind) { await showCard(`${place.kind}:${place.project}/${place.where}`, stay); return; }
      const got = await api("GET", `/entities/${enc(body)}`);
      const standsFor = ((got.entity && got.entity["talaris:sources"]) || []).find((s) => s.kind === "talaris-project");
      if (standsFor) { await showCard(`project:${standsFor.key}`, stay); return; }
      // A shortcut is shown as the file it is, with everything that can be done with one; not as a bare card.
      const shortcutIn = got.entity && got.entity["talaris:shortcut"];
      if (typeof shortcutIn === "string") {
        cardOf = null;
        visiting = null;
        const key = `s:${body}`;
        if (rows.some((r) => r.key === key)) { chosen = key; drawDetail(); return; }
        clearFilters();
        project = shortcutIn;
        chosen = key;
        await load();
        const row = document.querySelector(`[data-key="${CSS.escape(key)}"]`);
        if (row) row.scrollIntoView({ block: "nearest" });
        return;
      }
      cardOf = body;
      chosen = null;
      visiting = null;
      drawDetail();
      markColl();
      return;
    }
    cardOf = null;
    visiting = null;
    if (stay === "said" || (stay && asProject())) {
      if (kind === "project" && body === project) { chosen = null; drawDetail(); return; }
      const rowKey = rowKeyOf(kind, body, inProject, rest);
      if (rowKey && !rows.some((r) => r.key === rowKey)) {
        const there = await api("GET", `/files${inProject && kind !== "att" ? `?project=${enc(inProject)}` : ""}`);
        visiting = there.rows.find((r) => r.key === rowKey) || null;
      }
      if (rowKey && rowOf(rowKey)) { chosen = rowKey; drawDetail(); return; }
    }
    clearFilters();
    if (kind === "project") { project = body; chosen = null; }
    else if (kind === "att") { project = ""; chosen = body; }
    else { project = inProject; chosen = rowKeyOf(kind, body, inProject, rest); }
    await load();
    if (chosen) { const row = document.querySelector(`[data-key="${CSS.escape(chosen)}"]`); if (row) row.scrollIntoView({ block: "nearest" }); }
  }

  // The calendar's process, for an event's card (eventcard.js): every calendar there is, and what is asked of it.
  let calendarLists = [];
  const calendarList = () => calendarLists;
  let calendarReq = 0;
  const calendarWaits = new Map();
  function calendarSend(msg) {
    return new Promise((ok, no) => {
      // Numbered from where neither Calendar's page nor New's reach.
      const req = 4_000_000_000 + ++calendarReq;
      calendarWaits.set(req, { ok, no });
      bridge.calendarAsk(JSON.stringify({ ...msg, req }));
      setTimeout(() => { if (calendarWaits.delete(req)) no(new Error("The calendar did not answer")); }, 8000);
    });
  }
  async function calendarsRead() {
    const [real, brought] = await Promise.all([new Promise((ok) => bridge.calendarList((t) => ok(JSON.parse(t || "[]")))), api("GET", "/plugins/calendars").catch(() => [])]);
    calendarLists = [...real, ...(brought || [])];
  }

  // A card's changes come in runs (a date picked, then a time): the middle read again once they settle.
  let reloadTimer = null;
  function reloadSoon() {
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => load().catch(failed), 250);
  }

  async function drawCard(id) {
    await calendarsRead().catch(() => {});
    const seq = ++cardSeq;
    const again = cardDrawn === id;
    cardDrawn = id;
    const top = $("detail").scrollTop;
    const part = await ThingCard.draw(id, { api, say, failed, open: (key) => showCard(key, true).catch(failed), glance: bridge.glanceAt ? glanceAt : null, bridge,
      // Changed on its card: what the middle shows read again (a collection's view, its dates and order), the card kept open.
      types: () => entityTypes, kept: (t) => { entityTypes = t; }, redraw: () => drawCard(id).catch(failed), changed: () => { glanceOld = true; reloadSoon(); },
      attachTask: (t) => bridge.attachTask(t), linkTask: (t) => bridge.linkTask(t),
      calendars: calendarList, send: calendarSend,
      saved: () => { glanceOld = true; reloadSoon(); },
      gone: () => { cardOf = null; cardDrawn = null; ThingCard.putAway(); glanceOld = true; reload(); } });
    if (seq !== cardSeq || cardOf !== id) return;
    // Which collections hold it, and putting it in one: the Library's, beside what the card says of itself.
    if (part) { $("detail").replaceChildren(...part, holdingSection(id)); $("detail").scrollTop = again ? top : 0; }
    else { cardOf = null; cardDrawn = null; $("detail").replaceChildren(Kit.empty("It is not here now")); }
  }

  function drawDetail() {
    const r = rowOf(chosen);
    glance.mark(cardOf ? `e:${cardOf}` : r ? glanceKey(r) : "");
    if (cardOf) { if (cardDrawn !== cardOf) drawCard(cardOf); return; }
    cardDrawn = null;
    ThingCard.putAway();
    if (picked.size > 1) { drawMany(rows.filter((x) => picked.has(x.key))); return; }
    if (!r && collection) { drawCollection(); return; }
    if (!r && filters.list) { drawList(); return; }
    if (!r && oneProject()) { drawProject(); return; }
    if (!r) { $("detail").replaceChildren(Kit.empty("Choose a file to see what it is and what can be done with it")); return; }
    const s = r.status;
    const said = [];
    if (s.includes("folder")) said.push(el("span", {}, "In ", el("b", {}, `${projectName(r.project)}'s folder`), "."));
    if (s.includes("page")) said.push(el("span", {}, el("b", {}, "A notes page."), " Open it in Notes to edit, move or rename it."));
    if (s.includes("canvas")) said.push(el("span", {}, el("b", {}, "A canvas"), ` in ${projectName(r.project)}.`));
    if (s.includes("conversation")) said.push(el("span", {}, el("b", {}, "A conversation with Morgan"), `, kept in ${projectName(r.project)}.`));
    if (s.includes("shortcut") && r.thing) said.push(el("span", {}, el("b", {}, "A shortcut"), ` to a ${r.type === "canvas" ? "canvas" : "conversation with Morgan"} kept in ${projectName((r.alsoIn || [])[0])}.`));
    else if (s.includes("shortcut")) said.push(el("span", {}, el("b", {}, "A shortcut"), ` to a file ${r.livesIn ? `in ${projectName(r.livesIn.project)}'s folder` : "elsewhere on this computer"}. The file itself isn't in this project's folder.`));
    if (r.alsoIn && r.alsoIn.length) said.push(el("span", {}, el("b", {}, "Also in"), ` ${r.alsoIn.map(projectName).join(", ")}${r.status.includes("folder") ? ", through a shortcut" : ""}.`));
    if (s.includes("linked")) said.push(el("span", {}, el("b", {}, "Linked from a task."), " The file itself is outside every project."));
    if (s.includes("snapshot")) said.push(el("span", {}, el("b", {}, "Stored on a task"), `${r.fromHermes ? ", from Hermes Notes" : ""}. It isn't in any folder until you save it to the project's.`));
    if (r.elsewhere) said.push(el("span", { class: "bad" }, el("b", {}, `On ${r.elsewhere}:`), " its file is on that machine, not this one. It opens there."));
    else if (s.includes("missing")) said.push(el("span", { class: "bad" }, el("b", {}, "Missing:"), " moved or deleted from its folder."));
    if (r.sealed) said.push(el("span", {}, el("b", {}, "Encrypted."), " It opens as a copy, since only Talaris can read it."));
    // What search knows of what it says.
    const rs = readState[r.key];
    if (rs === "read") said.push(el("span", {}, el("b", {}, "Searchable"), " by what it says, not just its name."));
    else if (rs === "nowords") said.push(el("span", {}, el("b", {}, "No words in it,"), " so it's found by its name only."));
    else if (rs === "waiting") said.push(el("span", {}, el("b", {}, "Not read yet."), " Settings → Data sets when files are read."));
    else if (!reading.on && !s.includes("page") && !s.includes("missing")) said.push(el("span", {}, el("b", {}, "Not read:"), " search by meaning is off (Settings → Data)."));
    const lines = [
      r.path ? ["Where", r.path] : r.abs ? ["Where", r.abs.replace(/^\/home\/[^/]+/, "~")] : null,
      ["Type", s.includes("page") ? "Page" : TYPE_ONE[r.type] || "Other"],
      r.size != null ? ["Size", size(r.size)] : null,
      // Every project it is in: where it lives, then each with a shortcut to it; each a press away.
      ["Projects", projectsOf(r)],
      r.mtime ? ["Changed", Kit.stamp(r.mtime)] : null,
    ].filter(Boolean);
    const acts = [];
    const act = (label, fn, cls = "") => acts.push(el("button", { class: `t-btn small ${cls}`, onclick: fn }, label));
    if (s.includes("page")) act("Open in Notes", () => bridge.page(r.project, r.path));
    else if (r.thing && !s.includes("missing")) act(r.type === "conversation" ? "Open the conversation" : "Open the canvas", () => open(r));
    else if (!s.includes("missing")) act(s.includes("snapshot") || r.sealed ? "Open a copy" : "Open", () => open(r));
    // A canvas or a conversation, in another project too: a shortcut there; one there already, gone to.
    if (r.thing && !s.includes("shortcut")) act("Also in another project…", () => inline("also-thing", r));
    if (r.thing && s.includes("shortcut") && r.alsoIn && r.alsoIn[0]) act(`Go to it in ${projectName(r.alsoIn[0])}`, () => {
      project = r.alsoIn[0]; collection = null; chosen = r.type === "conversation" ? `t:${r.thing.split("/").pop()}` : `v:${r.thing.slice(7)}`; filters.list = ""; reload();
    });
    // In this project's lists (a list holds only what is in its project).
    if (!s.includes("missing")) act("Add to a list…", () => inline("list", r));
    // In a collection, which holds things, not files: a page, a canvas, a conversation, or a shortcut, by the entity
    // that stands for it (made the first time, as an @ makes it).
    if (!s.includes("missing") && (r.entity || (gkeyPlace(r)))) act("Add to a collection…", () => {
      const host = $("inline"); host.className = "inline";
      collectionPicker(host, () => entityOfRow(r), r.name.replace(/\.md$/, ""), r.entity || null);
    });
    if (r.abs && !s.includes("missing")) act("Show in the file manager", () => bridge.reveal(r.abs, r.project));
    if (r.abs && !s.includes("missing") && !s.includes("page")) act("Pin to the dock", () => { bridge.pin(r.abs, r.name); say(`${r.name} pinned to the dock, in this project`); });
    if (s.includes("folder") && !s.includes("page")) {
      act("Rename", () => inline("rename", r));
      act("Move", () => inline("move", r));
    }
    if (s.includes("shortcut") && !s.includes("missing")) act("Move it in…", () => bringIn([r.abs], "move", r.project, null, true));
    if (s.includes("linked") && !s.includes("missing")) act("Make it a shortcut here", () => api("POST", "/files/shortcut", { project: r.project, path: r.abs }).then(reload, failed));
    if (s.includes("snapshot")) act("Save to the project folder", () => api("POST", "/files/snapshot/save", { holder: r.holder, sha256: r.sha256, project: r.project })
      .then((x) => { say(`Saved as ${x.path}`); chosen = `p:${r.project}/${x.path}`; return load(); }).catch(failed));
    if (r.abs && !s.includes("missing") && !s.includes("page")) act("Connect to a task…", () => inline("attach", r));
    if (r.abs && !s.includes("missing") && !s.includes("page")) act("Also in another project…", () => inline("also", r));
    if (r.livesIn) act(`Go to it in ${projectName(r.livesIn.project)}`, () => { project = r.livesIn.project; collection = null; chosen = `p:${r.livesIn.project}/${r.livesIn.path}`; reload(); });
    if (s.includes("conversation") && !s.includes("shortcut")) act("Delete…", (e) => {
      // Asked as everything is asked (kit.js). For good, and Morgan's to do; notes that may have come from it are kept, and said.
      if (!Kit.ask(e.currentTarget, { key: `talk:${r.key}`, ask: "Delete it for good?" })) return;
      const id = enc(r.thing.split("/").pop());
      api("GET", `/files/conversation/${id}/deleting`)
        .then((p) => api("DELETE", `/files/conversation/${id}`).then((x) => {
          const notes = p.notes.length ? `; ${p.notes.length === 1 ? "1 note" : `${p.notes.length} notes`} in Morgan's memory that may have come from it ${p.notes.length === 1 ? "is" : "are"} kept (Settings → Morgan → Memory)` : "";
          say(`Deleted: ${x.exchanges === 1 ? "1 exchange" : `${x.exchanges} exchanges`}${notes}`);
          chosen = null;
          return load();
        })).catch(failed);
    }, "danger");
    if (s.includes("shortcut")) act("Remove the shortcut", (e) => {
      // Asked as everything is asked (kit.js).
      if (!Kit.ask(e.currentTarget, { key: `sc:${r.key}`, ask: "Take the shortcut away?" })) return;
      api("DELETE", `/files/shortcut/${enc(r.entity)}`).then((x) => { say(x && x.fromWatched ? "Shortcut removed, and not linked again from its watched folder; the file is where it was" : "Shortcut removed; the file is where it was"); return load(); }).catch(failed);
    }, "danger");
    if (s.includes("folder") && !s.includes("page")) act("Delete…", (e) => {
      // Asked as everything is asked (kit.js).
      if (!Kit.ask(e.currentTarget, { key: `tr:${r.key}`, ask: "Move it to the trash?" })) return;
      goLater([r.key], `${r.name} moved to the trash`, () => api("POST", "/files/trash", { project: r.project, path: r.path }), () => { chosen = null; });
    }, "danger");

    // Glance on it, and what it might be connected to (its words read for search: suggest.ts) — by its key there.
    const gkey = glanceKey(r);
    if (gkey && window.Peek && bridge.glanceAt) acts.push(Peek.glanceButton(gkey, glanceAt, "t-btn small"));
    // What takes something away, last: delete, the trash, a shortcut removed.
    acts.sort((a, b) => Number(a.classList.contains("danger")) - Number(b.classList.contains("danger")));
    const sugg = gkey && window.Peek ? Peek.suggestions(gkey, api, {
      open: (id) => Peek.show(id, api, { openTask: (t) => bridge.openTask(t), openPerson: (p) => bridge.openPerson(p),
        openPlace: (p) => bridge.openPlace(p.kind, p.project, p.where), openEvent: (c, u, st) => bridge.openEvent(c, u, st), openUrl: (u) => bridge.openUrl(u) }),
      openPlace: (p) => bridge.openPlace(p.kind, p.project, p.where),
      changed: (res) => { say(res.said || "Done"); reload(); },
    }) : null;

    // What it was read as, once read: what it is about — Morgan's description, or yours, edited here — and, for a
    // document, the start of its words. The description is what it is found by first; saved, it is read again with it.
    // A shortcut is known to Glance by its entity; its file, by its row.
    const textKey = s.includes("shortcut") ? `att:${r.key}` : gkey;
    const readHost = rs === "read" && gkey ? el("div", { class: "d-read" }) : null;
    // A page: its description alone (its words are Writing's to show), as written by Morgan or by you.
    if (readHost && (s.includes("page") || r.thing)) {
      api("GET", `/files/page-about?key=${enc(gkey)}`).then((t) => {
        if (chosen !== r.key || !t || !t.read) return;
        readHost.replaceChildren(...aboutEditor("About it", t.about, t.aboutByYou, `What the ${r.type === "conversation" ? "conversation" : r.type === "canvas" ? "canvas" : "page"} is, and what it is about — being described…`,
          (about) => api("PUT", "/files/page-about", { key: gkey, about })));
      }).catch(() => {});
    } else if (readHost) {
      api("GET", `/files/text?key=${enc(textKey)}`).then((t) => {
        const text = String((t && t.text) || "").trim();
        if (!text || chosen !== r.key) return;
        const picture = text.startsWith("Picture: ");
        const about = String((t && t.about) || "");
        const box = el("textarea", { class: "d-about", rows: "4", spellcheck: "true",
          placeholder: picture ? "What it shows" : "What it is, and what it is about — being described…" });
        box.value = about;
        const saveB = el("button", { class: "t-btn", onclick: async () => {
          try { await api("PUT", "/files/about", { key: textKey, about: box.value }); say("Description saved; read again with it"); saveB.remove(); who.textContent = "Yours"; }
          catch (e) { failed(e); }
        } }, "Save");
        const who = el("span", { class: "d-who" }, t.aboutByYou ? "Yours" : about ? "Morgan's" : "");
        // Save, only once something is changed.
        const acts = el("div", { class: "d-about-acts" });
        box.addEventListener("input", () => { if (box.value.trim() === about.trim()) saveB.remove(); else if (!saveB.isConnected) acts.append(saveB); });
        const words = picture ? "" : text.replace(/^About: [^\n]*\n\n/, "");
        readHost.replaceChildren(...[
          el("div", { class: "d-sub" }, picture ? "What it shows" : "About it", who),
          box, acts,
          words ? el("div", { class: "d-sub" }, "What it says") : null,
          words ? el("div", { class: "d-said" }, words.length > 900 ? `${words.slice(0, 900)}…` : words) : null].filter(Boolean));
      }).catch(() => {});
    }

    const taggable = (s.includes("folder") && !s.includes("page")) || s.includes("shortcut");
    // The lists it is in, each to take it out of.
    const inLists = el("div", { class: "chips d-lists" });
    api("GET", `/files/lists/holding?project=${enc(r.project)}&key=${enc(r.key)}`).then((held) => {
      if (chosen !== r.key || !held.length) return;
      inLists.replaceChildren(el("div", { class: "d-sub" }, "In lists"), ...held.map((l) => el("span", { class: "chip" }, el("span", { class: "lbl" }, l.name),
        xBtn("Take it out of this list (nothing is deleted)", () => api("DELETE", `/files/lists/${enc(l.id)}/items`, { project: r.project, keys: [r.key] })
          .then(() => { say(`Out of ${l.name}`); return load(); }).catch(failed)))));
    }).catch(() => {});
    $("detail").replaceChildren(...[
      el("h2", {}, r.name),
      el("div", { class: "d-status" }, ...said.flatMap((x, i) => (i ? [" ", x] : [x]))),
      ...lines.map(([k, v]) => el("div", { class: "d-line" }, el("span", { class: "k" }, k), el("span", { class: "v" }, v))),
      r.on.length ? el("div", { class: "d-sub" }, "On") : null,
      ...r.on.map((o) => el("button", { class: "on-item", onclick: () => showCard(`e:${o.id}`, true).catch(failed) }, o.title, el("span", { class: "kind" }, ON_KIND[o.kind] || o.kind))),
      taggable ? el("div", { class: "d-sub" }, "Tags") : null,
      taggable ? tagEditor(r) : null,
      inLists,
      el("div", { class: "d-sub" }, "Do"),
      el("div", { class: "d-acts" }, ...acts),
      el("div", { id: "inline" }),
      readHost,
      sugg].filter(Boolean));
  }

  /** What Glance knows a file by: a folder's by its place, a page as a page, a shortcut by its entity, anything else by its row. */
  function glanceKey(r) {
    if (r.thing && !r.status.includes("missing")) return r.thing;
    if (r.status.includes("page") && r.path) return `page:${r.project}/${r.path.replace(/^Writing\//, "").replace(/\.md$/, "")}`;
    if (r.status.includes("folder") && r.path) return `file:${r.project}/${r.path}`;
    if (r.status.includes("shortcut") && r.entity) return `e:${r.entity}`;
    return r.status.includes("missing") ? "" : `att:${r.key}`;
  }

  /**
   * Several picked: what they are, and what can be done to them together — each action saying how many of them it
   * applies to (a shortcut can be taken away, a folder's file trashed, a readable file read again). What takes
   * something away asks once more, and comes last.
   */
  function drawMany(list) {
    const n = (f) => list.filter(f);
    const readable = n((r) => readState[r.key] && readState[r.key] !== "unreadable" && !r.status.includes("page") && !r.status.includes("missing"));
    const linkable = n((r) => r.abs && !r.status.includes("missing") && !r.status.includes("page"));
    const taggable = n((r) => (r.status.includes("folder") && !r.status.includes("page")) || r.status.includes("shortcut"));
    const shortcuts = n((r) => r.status.includes("shortcut"));
    const trashable = n((r) => r.status.includes("folder") && !r.status.includes("page"));
    const of = (part) => (part.length === list.length ? "" : ` (${part.length} of them)`);
    const acts = [];
    const act = (label, fn, cls = "") => acts.push(el("button", { class: `t-btn small ${cls}`, onclick: fn }, label));
    const done = async (word, jobs) => {
      let ok = 0;
      for (const j of jobs) { try { await j(); ok++; } catch (e) { failed(e); } }
      say(`${ok} ${word}`);
      picked.clear();
      return load();
    };
    if (readable.length) act(`Read again${of(readable)}`, async () => {
      try { const r = await api("POST", "/meaning/read-again", { keys: readable.map((x) => x.key) }); say(`${r.again} read again`); } catch (e) { failed(e); }
      reload();
    });
    if (linkable.length) act(`Connect to a task…${of(linkable)}`, () => inlineMany("attach", linkable));
    if (taggable.length) act(`Add a tag…${of(taggable)}`, () => inlineMany("tag", taggable));
    // Into a list: all of one project's, since a list holds only its project's.
    const theirs = [...new Set(list.map((r) => r.project))];
    if (theirs.length === 1) act("Add to a list…", () => { const host = $("inline"); host.className = "inline"; listPicker(host, theirs[0], list); });
    if (filters.list) act(`Take out of ${listName(filters.list)}`, () => done(`out of ${listName(filters.list)}; nothing deleted`,
      [() => api("DELETE", `/files/lists/${enc(filters.list)}/items`, { project, keys: list.map((r) => r.key) })]));
    if (shortcuts.length) act(`Remove the shortcuts${of(shortcuts)}`, (e) => {
      // Asked as everything is asked (kit.js).
      if (!Kit.ask(e.currentTarget, { key: "many-sc", ask: `Take ${shortcuts.length} shortcuts away?` })) return;
      done("shortcuts removed; the files are where they were", shortcuts.map((r) => () => api("DELETE", `/files/shortcut/${enc(r.entity)}`)));
    }, "danger");
    if (trashable.length) act(`Delete…${of(trashable)}`, (e) => {
      // Asked as everything is asked (kit.js).
      if (!Kit.ask(e.currentTarget, { key: "many-tr", ask: `Move ${trashable.length} to the trash?` })) return;
      const these = [...trashable];
      goLater(these.map((r) => r.key), `${these.length} moved to the trash`, async () => {
        for (const r of these) { try { await api("POST", "/files/trash", { project: r.project, path: r.path }); } catch (err) { failed(err); } }
      }, () => { picked.clear(); chosen = null; });
    }, "danger");
    act("Clear the selection", () => { picked.clear(); chosen = null; drawRows(); drawDetail(); });
    const names = list.slice(0, 8).map((r) => el("div", { class: "d-line" }, el("span", { class: "v" }, r.name)));
    $("detail").replaceChildren(
      el("h2", {}, `${list.length} files`),
      el("div", { class: "d-status" }, "Shift picks a run of them, Ctrl (or ⌘) one more or one less."),
      ...names, list.length > 8 ? el("div", { class: "d-line" }, el("span", { class: "v" }, `and ${list.length - 8} more`)) : null,
      el("div", { class: "d-sub" }, "Do, to all of them"),
      el("div", { class: "d-acts" }, ...acts),
      el("div", { id: "inline" }));
  }

  /** The lists of a project to put things in: each a button, and one more made by name. */
  async function listPicker(host, projectId, list) {
    const all = flat(await listsFor(projectId));
    const put = (id, name) => api("POST", `/files/lists/${enc(id)}/items`, { project: projectId, keys: list.map((r) => r.key) }).then((x) => {
      say(`${x.added ? `${x.added === 1 && list.length === 1 ? list[0].name : `${x.added}`} in ${name}` : `Already in ${name}`}${x.refused.length ? `; ${x.refused.length} not in ${projectName(projectId)}, so not` : ""}`);
      listsOf.delete(projectId);
      return load();
    }).catch(failed);
    const name = el("input", { type: "text", placeholder: "A new list, then Enter", spellcheck: "false" });
    name.addEventListener("keydown", async (e) => {
      if (e.key !== "Enter" || !name.value.trim()) return;
      try { const l = await api("POST", "/files/lists", { project: projectId, name: name.value.trim() }); await put(l.id, l.name); } catch (err) { failed(err); }
    });
    host.replaceChildren(all.length ? el("div", { class: "pick-list" }, ...all.map((l) => el("button", { class: "t-btn small", onclick: () => put(l.id, l.name) }, [...l.path, l.name].join(" › ")))) : null, name);
    name.focus();
  }

  /** A new list, at the top or inside another, named where it will be. */
  function newList(parent) {
    const host = $("detail");
    const name = el("input", { type: "text", placeholder: parent ? `A list inside ${listName(parent)}` : `A new list in ${projectName(project)}`, spellcheck: "false" });
    const go = () => name.value.trim() && api("POST", "/files/lists", { project, name: name.value.trim(), parent }).then((l) => { filters.list = l.id; chosen = null; say(`${l.name} made: add to it from any file's details`); return load(); }).catch(failed);
    // Escape gives the naming up, and goes no further (the panel stays).
    name.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); if (e.key === "Escape") { e.preventDefault(); drawDetail(); } });
    host.replaceChildren(el("h2", {}, parent ? `A list inside ${listName(parent)}` : "A new list"),
      el("div", { class: "d-status" }, "A list holds things of this project's without moving them: a file can be in any number of lists."),
      el("div", { class: "inline" }, name, el("button", { class: "t-btn", onclick: go }, "Make it")));
    name.focus();
  }

  /** The list chosen, with nothing in it chosen: what it is, and renaming, a list inside, moving it, deleting it. */
  function drawList() {
    const all = flat(lists);
    const l = all.find((x) => x.id === filters.list);
    if (!l) return;
    const acts = [];
    const act = (label, fn, cls = "") => acts.push(el("button", { class: `t-btn small ${cls}`, onclick: fn }, label));
    act("Rename", () => {
      const host = $("inline"); host.className = "inline";
      const name = el("input", { type: "text", value: l.name, spellcheck: "false" });
      const go = () => api("PUT", `/files/lists/${enc(l.id)}`, { project, name: name.value }).then(reload, failed);
      name.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
      host.replaceChildren(name, el("button", { class: "t-btn", onclick: go }, "Rename"));
      name.focus(); name.select();
    });
    act("A list inside it…", () => newList(l.id));
    act("Move it…", () => {
      const host = $("inline"); host.className = "inline";
      // Anywhere but inside itself.
      const inside = new Set([l.id, ...flat(l.children).map((x) => x.id)]);
      const to = (parent) => api("PUT", `/files/lists/${enc(l.id)}`, { project, parent }).then(reload, failed);
      host.replaceChildren(el("div", { class: "pick-list" }, l.parent ? el("button", { class: "t-btn small", onclick: () => to(null) }, "To the top") : null,
        ...all.filter((x) => !inside.has(x.id) && x.id !== l.parent).map((x) => el("button", { class: "t-btn small", onclick: () => to(x.id) }, `Inside ${[...x.path, x.name].join(" › ")}`))));
    });
    act("Delete the list…", (e) => {
      // Asked as everything is asked (kit.js).
      if (!Kit.ask(e.currentTarget, { key: `list:${l.id}`, ask: `Delete ${l.name}${l.children.length ? " and the lists in it" : ""}?` })) return;
      const inProject = project;
      goLater([`list:${l.id}`, ...(l.children || []).map((c) => `list:${c.id ?? c}`)], `${l.name} deleted; what it held is where it was`,
        () => api("DELETE", `/files/lists/${enc(l.id)}?project=${enc(inProject)}`), () => { filters.list = ""; });
    }, "danger");
    $("detail").replaceChildren(...[
      el("h2", {}, l.name),
      el("div", { class: "d-status" }, `${l.count} thing${l.count === 1 ? "" : "s"}${l.children.length ? `, with ${l.children.length} list${l.children.length === 1 ? "" : "s"} inside it` : ""}${l.path.length ? `. Inside ${l.path.join(" › ")}.` : "."} A list holds without moving: deleting it, or taking something out, deletes nothing.`),
      el("div", { class: "d-sub" }, "Do"),
      el("div", { class: "d-acts" }, ...acts),
      el("div", { id: "inline" })]);
  }

  /** A description, editable: its label (and whose it is), the box, and Save once it is changed; `put` saves it. */
  function aboutEditor(label, about, byYou, placeholder, put) {
    about = String(about || "");
    const box = el("textarea", { class: "d-about", rows: "4", spellcheck: "true", placeholder });
    box.value = about;
    const who = el("span", { class: "d-who" }, byYou ? "Yours" : about ? "Morgan's" : "");
    const acts = el("div", { class: "d-about-acts" });
    const saveB = el("button", { class: "t-btn", onclick: async () => {
      try { await put(box.value); say("Description saved; read again with it"); saveB.remove(); who.textContent = "Yours"; about = box.value.trim(); }
      catch (e) { failed(e); }
    } }, "Save");
    box.addEventListener("input", () => { if (box.value.trim() === about.trim()) saveB.remove(); else if (!saveB.isConnected) acts.append(saveB); });
    return [el("div", { class: "d-sub" }, label, who), box, acts];
  }

  /** Connect several to one task, or put one tag on several: found or typed once. */
  function inlineMany(what, list) {
    const host = $("inline");
    host.className = "inline";
    if (what === "attach") {
      const q = Kit.searchBox(el("input", { type: "text", placeholder: "Find a task", spellcheck: "false" }));
      const found = el("div", { style: "width:100%" });
      let timer = 0;
      q.addEventListener("input", () => {
        clearTimeout(timer);
        timer = setTimeout(async () => {
          try {
            const got = await api("GET", `/tasks/find?text=${enc(q.value)}&limit=8`);
            const tasks = Array.isArray(got) ? got : got.tasks || got.rows || [];
            found.replaceChildren(...tasks.map((t) => el("button", { class: "on-item", onclick: async () => {
              let ok = 0;
              for (const r of list) { try { await api("POST", `/entities/${enc(t.id)}/links`, { path: r.abs }); ok++; } catch (e) { failed(e); } }
              say(`${ok} connected to ${t.title}`);
              picked.clear();
              load();
            } }, t.title)));
          } catch (e) { failed(e); }
        }, 200);
      });
      host.replaceChildren(q, found);
      q.focus();
    } else if (what === "tag") {
      const q = el("input", { type: "text", placeholder: "A tag, then Enter", spellcheck: "false" });
      q.addEventListener("keydown", async (e) => {
        if (e.key !== "Enter") return;
        const tag = q.value.trim().replace(/^#/, "");
        if (!tag) return;
        let ok = 0;
        for (const r of list) {
          const tags = [...new Set([...(r.tags || []), tag])];
          try { await api("PUT", "/files/tags", r.entity && r.status.includes("shortcut") ? { entity: r.entity, tags } : { project: r.project, path: r.path, tags }); ok++; } catch (err) { failed(err); }
        }
        say(`#${tag} on ${ok}`);
        load();
      });
      host.replaceChildren(q);
      q.focus();
    }
  }

  function tagEditor(r) {
    const put = (tags) => api("PUT", "/files/tags", r.entity && r.status.includes("shortcut") ? { entity: r.entity, tags } : { project: r.project, path: r.path, tags })
      .then(reload, failed);
    // A + as a task's projects and tags have: the tags in use to choose from, or a new one typed (Kit.pickTag).
    const add = el("button", { class: "add tag-add-btn", title: "Add a tag", onclick: (e) => Kit.pickTag(e.currentTarget, {
      have: r.tags, all: () => api("GET", "/tags"), add: (t) => put([...r.tags, t]) }) }, "+");
    return el("div", { class: "chips" }, ...r.tags.map((t) => el("span", { class: "chip" }, el("span", { class: "lbl" }, `#${t}`), xBtn("Take it off", () => put(r.tags.filter((x) => x !== t))))), add);
  }

  /** Rename, move, or attach: asked for under the buttons. */
  function inline(what, r) {
    const host = $("inline");
    host.className = "inline";
    if (what === "rename") {
      const name = el("input", { type: "text", value: r.name, spellcheck: "false" });
      const go = () => api("POST", "/files/rename", { project: r.project, path: r.path, name: name.value })
        .then(() => { const dir = whereOf(r); chosen = `p:${r.project}/${dir ? `${dir}/` : ""}${name.value.trim()}`; return load(); }).catch(failed);
      name.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
      host.replaceChildren(name, el("button", { class: "t-btn", onclick: go }, "Rename"));
      name.focus();
      const dot = r.name.lastIndexOf(".");
      name.setSelectionRange(0, dot > 0 ? dot : r.name.length);
    } else if (what === "move") {
      // No browser pickers on a layer surface: the projects as buttons, the one chosen lit.
      const to = { value: r.project };
      const picks = el("div", { class: "pick-list" });
      // To another project, it goes into that one's Files, where a project's files are, unless a folder is typed;
      // within its own, it stays in the folder it is in.
      let typed = false;
      const folderFor = (project) => (project === r.project ? whereOf(r) : "Files");
      const drawPicks = () => picks.replaceChildren(...projects.filter((p) => !p.pagesOnly).map((p) => el("button", { class: `t-btn small${p.id === to.value ? " on" : ""}`, onclick: () => {
        to.value = p.id;
        if (!typed) dir.value = folderFor(p.id);
        drawPicks();
      } }, p.name)));
      const folders = [...new Set(rows.filter((x) => x.project === r.project && x.path).map(whereOf).filter(Boolean))].sort();
      const list = el("datalist", { id: "folders" }, ...folders.map((f) => el("option", { value: f })));
      const dir = el("input", { type: "text", placeholder: "Folder (empty: the top)", list: "folders", value: folderFor(r.project), spellcheck: "false" });
      dir.addEventListener("input", () => { typed = true; });
      drawPicks();
      const go = () => api("POST", "/files/move", { project: r.project, path: r.path, toProject: to.value, toDir: dir.value.trim().replace(/^\/+|\/+$/g, "") })
        .then((x) => { chosen = `p:${to.value}/${x.path}`; say(`Moved to ${projectName(to.value)}${x.path.includes("/") ? ` / ${x.path.slice(0, x.path.lastIndexOf("/"))}` : ""}`); return load(); }).catch(failed);
      host.replaceChildren(picks, dir, list, el("button", { class: "t-btn", onclick: go }, "Move"));
    } else if (what === "also") {
      // A shortcut in each project chosen: the file stays where it is, and is in all of them.
      const taken = new Set([r.project, ...(r.alsoIn || []), ...(r.livesIn ? [r.livesIn.project] : [])]);
      const left = projects.filter((p) => !taken.has(p.id) && !p.pagesOnly);
      host.replaceChildren(left.length ? el("div", { class: "pick-list" }, ...left.map((p) => el("button", { class: "t-btn small", onclick: () => api("POST", "/files/shortcut", { project: p.id, path: r.abs })
        .then(() => { say(`${r.name} is in ${projectName(p.id)} too`); return load(); }).catch(failed) }, p.name)))
        : el("span", { class: "hint" }, "It is in every project already."));
    } else if (what === "also-thing") {
      // A shortcut in the project chosen: the canvas or conversation stays where it lives, and is in that one too.
      const left = projects.filter((p) => p.id !== r.project && !p.pagesOnly);
      host.replaceChildren(el("div", { class: "pick-list" }, ...left.map((p) => el("button", { class: "t-btn small", onclick: () => api("POST", "/files/thing-shortcut", { project: p.id, key: r.thing })
        .then(() => { say(`${r.name} is in ${projectName(p.id)} too`); return load(); }).catch(failed) }, p.name))));
    } else if (what === "list") {
      listPicker(host, r.project, [r]);
    } else if (what === "attach") {
      const q = Kit.searchBox(el("input", { type: "text", placeholder: "Find a task", spellcheck: "false" }));
      const found = el("div", { style: "width:100%" });
      let timer = 0;
      q.addEventListener("input", () => {
        clearTimeout(timer);
        timer = setTimeout(async () => {
          try {
            const got = await api("GET", `/tasks/find?text=${enc(q.value)}&limit=8`);
            const list = Array.isArray(got) ? got : got.tasks || got.rows || [];
            found.replaceChildren(...list.map((t) => el("button", { class: "on-item", onclick: () => api("POST", `/entities/${enc(t.id)}/links`, { path: r.abs })
              .then(() => { say(`Attached to ${t.title}`); return load(); }).catch(failed) }, t.title)));
          } catch (e) { failed(e); }
        }, 200);
      });
      host.replaceChildren(q, found);
      q.focus();
    }
  }

  function open(r) {
    if (r.status.includes("page")) { bridge.page(r.project, r.path); return; }
    if (r.thing && !r.status.includes("missing")) {
      const kind = r.thing.slice(0, r.thing.indexOf(":")), rest = r.thing.slice(kind.length + 1), at = rest.indexOf("/");
      bridge.openPlace(kind, rest.slice(0, at), rest.slice(at + 1));
      return;
    }
    if (r.status.includes("missing")) { say(`${r.name} is missing from its folder`, true); return; }
    if (r.status.includes("snapshot") || r.sealed) {
      api("POST", "/files/open-copy", r.sha256 ? { sha256: r.sha256, name: r.name } : { project: r.project, path: r.path })
        .then((x) => bridge.open(x.path, r.project)).catch(failed);
      return;
    }
    // On the desktop of the project it is in, and you there with it.
    if (r.abs) bridge.open(r.abs, r.project);
  }

  // ---------------------------------------------------------------- collections
  //
  // The core's lists (lists.ts), which Tasks calls collections: hand-made (members put in by hand) or by a rule (a
  // query, of any kind of thing, by its profile — never its type's name). Shown here as Library rows, each opening its
  // card on the right as any row does; made and edited in Tasks' own editor (listeditor.js), its view left to Tasks.

  // The kinds a member can be, by profile, as the glance's chips are: in this order, each in its color. A daily note is
  // also a note, so it is asked for first.
  const COLL_KINDS = [["task", "Tasks"], ["journal", "Daily notes"], ["note", "Pages"], ["contact", "People"], ["organization", "Organizations"],
    ["event", "Events"], ["project", "Projects"], ["other", "Other"]];
  const COLL_ONE = { task: "task", journal: "daily note", note: "page", contact: "person", organization: "organization", event: "event", project: "project", other: "thing" };
  const kindOfRow = (r) => (COLL_KINDS.find(([k]) => (r.kinds || []).includes(k)) || ["other"])[0];
  const collOff = new Set();   // kinds left out of the one on show: for as long as it is
  const collOf = (id) => collections.find((l) => l.id === id) || null;
  /** Put in and taken out by hand: one with no rule, or a rule's snapshot. A matrix or a board places what is put in, so is Tasks' to fill. */
  const byHand = (l) => l && (l.membership.mode === "explicit" || l.membership.materialized) && l.kind !== "matrix" && l.kind !== "board";
  const collRows = () => (collShown ? collShown.rows.filter((r) => !collOff.has(kindOfRow(r))) : []);

  /**
   * How many each holds, beside its name. Read from the list for one filled by hand; asked of the core for a rule,
   * one at a time and only when the collections have changed, so the left side never waits on it.
   */
  let countSeq = 0;
  async function countCollections() {
    const sig = JSON.stringify(collections.map((l) => [l.id, l.membership, l.members.length]));
    if (sig === collCounted) return;
    collCounted = sig;
    const seq = ++countSeq;
    for (const l of collections) {
      // A matrix shows what is placed in it and still matches its rule: only showing it says how many.
      const matrix = l.kind === "matrix" && l.membership.mode === "query";
      if (!matrix && (l.membership.mode !== "query" || l.membership.materialized)) { collCounts.set(l.id, l.members.length); continue; }
      try {
        const n = matrix ? (await api("GET", `/lists/${enc(l.id)}`)).rows.length : (await api("POST", "/lists/preview", { query: l.membership.query })).count;
        if (seq !== countSeq) return;
        collCounts.set(l.id, n);
      } catch { collCounts.delete(l.id); }
    }
    if (seq === countSeq) drawSide();
  }
  /** Counted again at the next load: something was put in, taken out, or the rule changed. */
  const recount = () => { collCounted = ""; };

  async function openCollection(id) {
    if (finding()) { $("q").value = ""; saidSeq++; }
    collection = id;
    collOn = null; chosen = null; cardOf = null; visiting = null;
    collOff.clear();
    collAdd = null;
    picked.clear();
    collShown = null;
    drawColl();
    await load().catch(failed);
  }

  /** One member, as a Library row: its kind's dot, its name, what it is filed under and tagged, its kind, its date. */
  /**
   * A thing opened where it lives, as a double-click does: a page in Notes, a canvas on the canvas, a conversation
   * with Morgan, a task in Tasks, a person in People, an event in the calendar, a file in its application. Anything
   * with no place of its own (a note) has only its card, which a single click shows already.
   */
  /** A thing in a glance, opened where it lives: by its entity, or a project's file or page by its place. */
  function openGlanced(n) {
    if (n.id) { openEntity(n.id); return; }
    if (n.place && bridge.openPlace) { bridge.openPlace(n.place.kind, n.place.project, n.place.where); return; }
    if (n.kind === "project" && n.projectId) { setProject(n.projectId); return; }
    if (n.path && n.fileProject) {
      api("GET", `/files?project=${enc(n.fileProject)}`).then((got) => { const r = (got.rows || []).find((x) => x.path === n.path); if (r) open(r); }).catch(failed);
    }
  }

  async function openEntity(id) {
    try {
      const place = await api("GET", `/entities/${enc(id)}/place`).catch(() => null);
      if (place && place.kind && bridge.openPlace) { bridge.openPlace(place.kind, place.project, place.where); return; }
      const got = await api("GET", `/entities/${enc(id)}`);
      const kinds = got.kinds || [];
      const o = got.entity || {};
      if (kinds.includes("task") && bridge.openTask) { bridge.openTask(id); return; }
      if ((kinds.includes("contact") || kinds.includes("organization")) && bridge.openPerson) { bridge.openPerson(id); return; }
      if (kinds.includes("event") && bridge.openEvent) {
        const on = (o["talaris:sources"] || []).find((x) => x.kind === "eds-event");
        const start = String((got.when && got.when.start) || (o.properties && o.properties.start) || "");
        if (on) { const cut = on.key.indexOf("/"); bridge.openEvent(on.key.slice(0, cut), on.key.slice(cut + 1), start); }
        else bridge.openEvent("talaris", id, start);
        return;
      }
      // A file kept as a thing (a shortcut, a file in a collection): its row, opened as the list opens files.
      const files = await api("GET", "/files").catch(() => null);
      const row = files && files.rows ? files.rows.find((x) => x.entity === id) : null;
      if (row) { open(row); return; }
      say("It has no place of its own to open: its card is all there is");
    } catch (e) { failed(e); }
  }

  function collRowEl(r, hand, orderable = false) {
    const k = kindOfRow(r);
    const when = r.due || r.start || "";
    const row = el("div", { class: `row crow${r.id === collOn ? " on" : ""}${r.complete ? " done" : ""}`, "data-id": r.id,
      onclick: () => { collOn = r.id; markColl(); showCard(`e:${r.id}`, "said").catch(failed); },
      ondblclick: () => openEntity(r.id) },
      el("span", { class: "kdot", style: `background: var(--k-${k === "journal" ? "page" : k})` }),
      el("span", { class: "nm", title: r.title || "Untitled" }, r.title || "Untitled",
        r.projects && r.projects.length ? el("span", { class: "where" }, r.projects.map((p) => p.title).join(", ")) : null),
      el("span", { class: "marks" }, ...(r.tags || []).slice(0, 3).map((t) => el("span", { class: "mk tag" }, `#${t}`))),
      el("span", { class: "type" }, COLL_ONE[k]),
      // A task's due, or failing that when it is available: the day only, as near as it is ("Tomorrow", "Oct 30").
      el("span", { class: `date${r.overdue ? " late" : ""}`, title: r.due ? "Due" : r.start ? "Available" : "" }, when ? Kit.relDay(`${when.slice(0, 10)}T12:00`) : ""),
      hand ? xBtn("Take it out of this collection (nothing is deleted)", (e) => { e.stopPropagation(); takeOut(collection, r.id, r.title); }) : el("span", {}));
    if (orderable) {
      // Its own order (no sort, no groups): carried above or below another, by the pointer or a held finger (kit.js).
      const coll = collection;
      Kit.draggable(row, { coll, member: r.id });
      Kit.dropZone(row, {
        accepts: (p) => p && p.coll === coll && p.member !== r.id,
        drop: (p, where) => {
          const order = [...document.querySelectorAll("#coll .row.crow[data-id]")].map((x) => x.dataset.id).filter((x) => x !== p.member);
          const i = order.indexOf(r.id);
          const after = where === "above" ? (order[i - 1] ?? null) : r.id;
          const before = where === "above" ? r.id : (order[i + 1] ?? null);
          api("POST", `/lists/${enc(coll)}/members`, { object: p.member, after, before }).then(() => load()).catch(failed);
        },
      });
    }
    return row;
  }
  /** The member whose card is on show, lit; the rest not. */
  function markColl() {
    for (const x of document.querySelectorAll("#coll .row[data-id]")) x.classList.toggle("on", x.dataset.id === collOn);
  }

  /** The middle, while a collection is on show: its name and kinds above, its members below, in its own order and groups. */
  function drawColl() {
    const host = $("coll");
    if (!collection) { host.replaceChildren(); return; }
    const l = collShown ? collShown.list : collOf(collection);
    if (!l) { host.replaceChildren(); return; }
    const hand = byHand(l);
    const edit = el("button", { class: "t-btn small", title: "Its name, and what is in it: by hand, or by a rule", onclick: () => editCollection(l) }, "Edit…");
    const add = hand ? el("button", { class: `t-btn small${collAdd && collAdd.id === l.id ? " on" : ""}`, onclick: () => addToCollection(l) }, "Add…") : null;
    const head = el("div", { class: "c-bar" }, el("span", { class: "c-name" }, l.name), el("span", { class: "c-how" }, ruleSaid(l)), el("span", { class: "sp" }), add, edit);
    const adding = hand && collAdd && collAdd.id === l.id ? collAdd.node : null;
    if (!collShown) { host.replaceChildren(head, Kit.empty("Reading it…")); return; }
    const all = collShown.rows;
    const kinds = {};
    for (const r of all) kinds[kindOfRow(r)] = (kinds[kindOfRow(r)] || 0) + 1;
    // As Find's and a glance's: a chip for each kind it has, pressed to leave that kind out; shown once there are two.
    const present = COLL_KINDS.filter(([k]) => kinds[k]);
    const chips = present.length > 1 ? el("div", { class: "gv-kinds" }, present.map(([k, name]) =>
      el("button", { class: `chip kchip${collOff.has(k) ? "" : " on"}`, title: `${collOff.has(k) ? "Show" : "Hide"} ${name.toLowerCase()}`,
        onclick: () => { if (collOff.has(k)) collOff.delete(k); else collOff.add(k); draw(); } },
        el("span", { class: "dot", style: `background: var(--k-${k === "journal" ? "page" : k})` }), name, el("span", { class: "n" }, String(kinds[k]))))) : null;
    const shown = collRows();
    const body = el("div", { class: "c-rows" });
    if (!all.length) body.append(Kit.empty(hand ? "Nothing in it yet. Add… finds something to put in, and any card's Add to a collection puts that thing in." : "Nothing matches its rule just now"));
    else if (!shown.length) body.append(Kit.empty("Every kind in it is hidden"));
    else if (collShown.groups && collShown.groups.length) {
      const byId = new Map(shown.map((r) => [r.id, r]));
      for (const g of collShown.groups) {
        const inIt = g.rows.map((id) => byId.get(id)).filter(Boolean);
        if (!inIt.length) continue;
        body.append(el("div", { class: "g-head" }, g.label || "None", el("span", { class: "n" }, String(inIt.length))), ...inIt.map((r) => collRowEl(r, hand)));
      }
    } else {
      // Put in order by hand, where nothing else orders it: no sort and no groups, and every kind on show.
      const order = l.order || {};
      const orderable = hand && !(order.sort && order.sort.length) && !order.groupBy && !collOff.size;
      body.append(...shown.map((r) => collRowEl(r, hand, orderable)));
    }
    Kit.keepScroll(host, () => host.replaceChildren(...[head, adding, chips, body].filter(Boolean)));
  }

  // The kinds in a rule's words: "people", "not tasks".
  const KIND_MANY = { task: "tasks", journal: "daily notes", note: "pages", contact: "people", organization: "organizations", event: "events", project: "projects" };
  /** What a rule asks, in a line: enough to know the collection by, not the editor's every word. */
  function ruleWords(c, top = true) {
    switch (c.kind) {
      case "group": {
        const parts = c.items.map((x) => ruleWords(x, false)).filter(Boolean);
        if (!parts.length) return top ? "everything" : "";
        const said = parts.join(c.match === "any" ? " or " : ", ");
        return top || parts.length === 1 ? said : `(${said})`;
      }
      case "profile": return c.profile ? `${c.op === "isNot" ? "not " : ""}${KIND_MANY[c.profile] || c.profile}` : "a kind still to choose";
      case "type": return c.op === "isNot" ? "not of one type" : "of one type";
      case "state": return c.value === "complete" ? "done" : "open";
      case "tag": return `${c.op === "exclude" ? "without" : "with"} #${c.tag}`;
      case "text": return `saying “${c.value}”`;
      case "created": case "edited": return `${c.kind} ${c.op} ${c.date}`;
      case "hasAttachment": return c.has ? "with files" : "without files";
      case "property": return `${c.key} ${({ eq: "is", neq: "is not", contains: "has", lt: "before", gt: "after", empty: "empty", notEmpty: "not empty" })[c.op] || c.op}${c.value !== undefined && c.value !== "" ? ` ${c.value}` : ""}`;
      default: return "";
    }
  }
  function ruleSaid(l) {
    if (l.membership.mode !== "query") return "By hand";
    return `${l.membership.materialized ? "A snapshot of" : "By a rule:"} ${ruleWords(l.membership.query)}`;
  }

  /** The collection itself, on the right while nothing in it is chosen: what it is, and what can be done with it. */
  function drawCollection() {
    const l = collShown ? collShown.list : collOf(collection);
    if (!l) { $("detail").replaceChildren(Kit.empty("Reading it…")); return; }
    const n = collShown ? collShown.rows.length : collCounts.get(l.id);
    const acts = [];
    const act = (label, fn, cls = "", title = "") => acts.push(el("button", { class: `t-btn small ${cls}`, title: title || null, onclick: fn }, label));
    act("Edit…", () => editCollection(l), "", "Its name, and what is in it: by hand, or by a rule");
    act("Rename", () => {
      const host = $("inline"); host.className = "inline";
      const name = el("input", { type: "text", value: l.name, spellcheck: "false" });
      const go = () => name.value.trim() && api("PATCH", `/lists/${enc(l.id)}`, { name: name.value.trim() }).then(() => { say(`Renamed ${name.value.trim()}`); return load(); }).catch(failed);
      name.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); if (e.key === "Escape") { e.preventDefault(); drawDetail(); } });
      host.replaceChildren(name, el("button", { class: "t-btn", onclick: go }, "Rename"));
      name.focus(); name.select();
    });
    if (byHand(l)) act("Add…", () => addToCollection(l), "", "Find something to put in it");
    if (l.membership.mode === "query" && l.membership.materialized) act("Refresh", () => api("POST", `/lists/${enc(l.id)}/refresh`)
      .then(() => { say("Filled again from its rule"); recount(); return load(); }).catch(failed), "", "Filled again from its rule: what was put in or taken out by hand is replaced");
    act("Delete…", (e) => {
      // Asked as everything is asked (kit.js). The collection only: what is in it is untouched, in Tasks too.
      if (!Kit.ask(e.currentTarget, { key: `coll:${l.id}`, ask: `Delete ${l.name}?` })) return;
      goLater([`coll:${l.id}`], `${l.name} deleted; what it held is where it was`, async () => { await api("DELETE", `/lists/${enc(l.id)}`); recount(); },
        () => { if (collection === l.id) { collection = null; collShown = null; } });
    }, "danger");
    const how = l.membership.mode !== "query" ? "Put together by hand: things are added to it, and taken out, one by one."
      : l.membership.materialized ? "Filled from its rule when it was made or last refreshed, then changed by hand."
      : "Whatever matches its rule, as it is now.";
    $("detail").replaceChildren(...[
      el("h2", {}, l.name),
      el("div", { class: "d-status" }, el("b", {}, "A collection"), n !== undefined ? ` — ${n} thing${n === 1 ? "" : "s"}. ` : ". ", how,
        " It is in Tasks too", l.kind !== "list" ? `, as a ${l.kind}` : "", ". Deleting it, or taking something out, deletes nothing."),
      l.membership.mode === "query" ? el("div", { class: "d-line" }, el("span", { class: "k" }, "Rule"), el("span", { class: "v" }, ruleWords(l.membership.query))) : null,
      l["talaris:syncedBy"] ? el("div", { class: "d-line" }, el("span", { class: "k" }, "Synced"), el("span", { class: "v" }, `by ${l["talaris:syncedBy"]}, whose it is`)) : null,
      el("div", { class: "d-sub" }, "Do"),
      el("div", { class: "d-acts" }, ...acts),
      el("div", { id: "inline" })].filter(Boolean));
  }

  /** Taken out of a collection: the collection changes; the thing does not. */
  function takeOut(id, object, title) {
    const l = collOf(id);
    return api("DELETE", `/lists/${enc(id)}/members/${enc(object)}`).then(async () => {
      say(`${title || "It"} is out of ${l ? l.name : "the collection"}`);
      await afterMembers();
    }).catch(failed);
  }
  /** Read again after something is put in or taken out: the counts, the list on show, and a card's "In collections". */
  async function afterMembers() {
    recount();
    await load();
    if (cardOf) await drawCard(cardOf);
  }

  /** Put in a collection by hand, at its end. */
  function putIn(l, object, title) {
    return api("POST", `/lists/${enc(l.id)}/members`, { object }).then(() => {
      say(`${title || "It"} is in ${l.name}`);
      return afterMembers();
    });
  }

  /**
   * Finding something to put in the collection on show, as an @ finds it: people, notes, tasks, events, pages and
   * canvases, by their names. A page or a canvas becomes an entity the first time, as it does when it is linked.
   */
  // Above its rows, not on the right: on a phone the right is not out while the list is. Kept as it is (what is typed,
  // what was found) while the list is drawn again after each thing put in; pressed again, put away.
  let collAdd = null;   // {id, node, q}
  function addToCollection(l) {
    if (collAdd && collAdd.id === l.id) { collAdd = null; drawColl(); return; }
    const host = el("div", { class: "c-add inline" });
    const q = Kit.searchBox(el("input", { type: "text", placeholder: "Find something to put in it", spellcheck: "false" }));
    const found = el("div", { style: "width:100%" });
    let timer = 0;
    q.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const words = q.value.trim();
        if (!words) { found.replaceChildren(); return; }
        try {
          const got = await api("GET", `/mentionables?q=${enc(words)}&limit=12`);
          const have = new Set((collShown ? collShown.rows : []).map((r) => r.id));
          found.replaceChildren(...(got.length ? got.map((m) => el("button", { class: "on-item", disabled: m.id && have.has(m.id) ? "" : null, onclick: async (e) => {
            e.currentTarget.disabled = true;
            try {
              const id = m.id || (await api("POST", "/entities/place", { kind: m.kind, project: m.project, where: m.where, title: m.title })).id;
              await putIn(l, id, m.title);
              q.dispatchEvent(new Event("input"));
            } catch (x) { failed(x); }
          } }, m.title || "Untitled", el("span", { class: "kind" }, [m.kind === "contact" ? "person" : m.kind, m.projectName].filter(Boolean).join(" · ")),
          m.id && have.has(m.id) ? el("span", { class: "kind" }, "in it") : null)) : [el("span", { class: "hint" }, "Nothing by that name")]));
        } catch (x) { failed(x); }
      }, 200);
    });
    host.replaceChildren(q, found);
    collAdd = { id: l.id, node: host };
    drawColl();
    q.focus();
  }

  /** What Glance knows a page, a canvas or a conversation by, as the place to make its entity for: null for a file. */
  function gkeyPlace(r) {
    const key = glanceKey(r);
    const m = /^(page|canvas|thread):([^/]+)\/(.+)$/.exec(key || "");
    return m ? { kind: m[1], project: m[2], where: m[3] } : null;
  }
  /** A row's entity, for a collection to hold: a shortcut's own; a page's, a canvas's or a conversation's, made if need be. */
  async function entityOfRow(r) {
    if (r.entity) return r.entity;
    const p = gkeyPlace(r);
    return (await api("POST", "/entities/place", { ...p, title: r.name.replace(/\.md$/, "") })).id;
  }

  /**
   * The collections to put a thing in: each filled by hand a button, and a new one made by name with it in. `idOf`
   * gives the thing's entity, asked only when one is chosen (a page's is made then).
   */
  function collectionPicker(host, idOf, title, known = null) {
    const put = async (l) => {
      try { await putIn(l, await idOf(), title); } catch (e) { failed(e); }
    };
    // Those it is in already are not offered again: `known`, its entity when that is known without making it.
    const open = collections.filter((l) => byHand(l) && !(known && l.members.some((m) => m.object === known)));
    const name = el("input", { type: "text", placeholder: "A new collection, then Enter", spellcheck: "false" });
    name.addEventListener("keydown", async (e) => {
      if (e.key !== "Enter" || !name.value.trim()) return;
      try { const l = await api("POST", "/lists", { name: name.value.trim() }); collections.push(l); await put(l); } catch (err) { failed(err); }
    });
    host.replaceChildren(open.length ? el("div", { class: "pick-list" }, ...open.map((l) => el("button", { class: "t-btn small", onclick: () => put(l) }, l.name))) : null, name);
    name.focus();
  }

  /**
   * Under a thing's card: the collections it is in — put in by hand, each to take it out of, and those whose live rule
   * holds it (the core's /lists/containing, the rule tested against this one thing), each marked so and with no ×,
   * since only changing the rule, or the thing, takes it out — and putting it in another.
   */
  function holdingSection(id) {
    const holding = collections.filter((l) => l.members.some((m) => m.object === id));
    const host = el("div", { class: "d-colls" });
    const picker = el("div", {});
    const add = el("button", { class: "t-btn small", onclick: () => { picker.className = "inline"; collectionPicker(picker, async () => id, null, id); } }, "Add to a collection…");
    const chip = (l, rule) => el("span", { class: "chip" + (rule ? " by-rule" : "") },
      el("button", { class: "d-proj lbl", title: rule ? `Show ${l.name} — in it by its rule` : `Show ${l.name}`, onclick: () => openCollection(l.id) }, l.name),
      rule ? el("span", { class: "chip-how" }, "by its rule") : byHand(l) ? xBtn("Take it out of this collection (nothing is deleted)", () => takeOut(l.id, id, null)) : null);
    const chips = el("div", { class: "chips" }, ...holding.map((l) => chip(l, false)));
    host.append(...[el("div", { class: "d-sub", title: "Collections it was put in, and those whose rule holds it" }, "In collections"),
      chips, el("div", { class: "d-acts" }, add), picker].filter(Boolean));
    api("GET", `/lists/containing?object=${enc(id)}`).then((found) => {
      for (const f of found || []) if (f.how === "rule") chips.append(chip({ id: f.id, name: f.name }, true));
    }).catch(() => { /* by hand only, as before */ });
    return host;
  }

  /**
   * Made or changed in Tasks' editor (listeditor.js), opened for any kind: its fields every type's, its projects
   * Tasks' own. Saved, it is shown; deleted or archived, it goes.
   */
  async function editCollection(l) {
    if (!window.ListEditor) return;
    try {
      const [types, taskProjects] = await Promise.all([api("GET", "/entity-types").catch(() => []), api("GET", "/tasks/projects").catch(() => [])]);
      // Every field of every type, once by its key: what a rule's Field condition may name, whatever it holds.
      const fields = [];
      for (const t of types || []) for (const f of t.fields || []) if (!fields.some((x) => x.key === f.key)) fields.push(f);
      const saved = await ListEditor.open({ list: l, anyKind: true, starter: { kind: "group", match: "all", items: [{ kind: "profile", profile: "", op: "is" }] } },
        { api, taskType: { fields, profiles: {} }, projects: taskProjects || [] });
      if (!saved) return;
      recount();
      if (saved.deleted || saved.archived) { if (collection === saved.id) { collection = null; collShown = null; } say(`${saved.name} ${saved.deleted ? "deleted" : "archived"}; what it held is where it was`); }
      else { collection = saved.id; collOn = null; cardOf = null; chosen = null; visiting = null; say(l ? `${saved.name} saved` : `${saved.name} made`); }
      await load();
    } catch (e) { failed(e); }
  }

  // ---------------------------------------------------------------- bringing in

  /** Files from elsewhere: shortcuts (nothing moved), or moved in after saying what that would disturb. */
  /**
   * A whole folder: what is in it said, then — asked — every file in it and its
   * folders linked into the project as shortcuts, read for search, and the
   * folder watched from then on for files new in it (the core's files.ts).
   */
  async function linkFolder(path) {
    const to = project || surface.project;
    if (!to) { say("Choose a project on the left first: that is where they go", true); return; }
    let f;
    try { f = await api("GET", `/files/folder?path=${enc(path)}`); } catch (e) { failed(e); return; }
    const name = f.folder.split("/").pop();
    const sheet = $("sheet");
    const close = () => { sheet.hidden = true; sheet.replaceChildren(); };
    sheet.replaceChildren(el("div", { class: "sheet" },
      el("div", { class: "label" }, `Link ${name} into ${projectName(to)}`),
      el("p", {}, `${f.count}${f.most ? "+" : ""} file${f.count === 1 ? "" : "s"} in it and its folders${f.most ? ` (the first ${f.count})` : ""}, hidden ones aside, as shortcuts: each stays where it is, shows here, and is read for search. The folder is watched: a file put in it later is linked too, and a file changed is read again.`),
      el("div", { class: "acts" }, el("button", { class: "t-btn", onclick: close }, "Cancel"),
        el("button", { class: "t-btn primary", onclick: async () => {
          close();
          say(`Linking ${name}…`);
          try {
            const r = await api("POST", "/files/folder", { project: to, path: f.folder });
            say(`${r.made} linked from ${name}${r.skipped ? `; ${r.skipped} already here` : ""} — being read for search, and ${name} watched`);
          } catch (e) { failed(e); }
          load();
        } }, "Link and watch it"))));
    sheet.hidden = false;
  }

  // `shortcutAlready`: moving in what is a shortcut here now — so "Shortcuts instead" would only be Cancel.
  async function bringIn(paths, how = "", into = null, folder = null, shortcutAlready = false) {
    const to = into || project || surface.project;
    if (!paths.length) return;
    if (!to) { say("Choose a project on the left first: that is where they go", true); return; }
    if (how === "shortcut") {
      let made = 0, skipped = 0, n = 0;
      for (const p of paths) {
        if (paths.length > 20 && ++n % 25 === 0) say(`Linking… ${n} of ${paths.length}`);
        try { await api("POST", "/files/shortcut", { project: to, path: p }); made++; } catch (e) { if (paths.length === 1) failed(e); else skipped++; }
      }
      // Read for search, in the background, as every file is: within a minute or so.
      if (made || skipped) say(`${made === 1 ? "A shortcut" : `${made} shortcuts`} in ${projectName(to)}${skipped ? `; ${skipped} already here or in its folder` : ""}${made ? " — being read for search" : ""}`);
      return load();
    }
    const sheet = $("sheet");
    const close = () => { sheet.hidden = true; sheet.replaceChildren(); };
    if (how !== "move") {
      // Asked first: a shortcut, which disturbs nothing, or moved in. A whole folder is linked, not moved.
      sheet.replaceChildren(el("div", { class: "sheet" },
        el("div", { class: "label" }, folder ? `Link ${paths.length}${folder.most ? "+" : ""} file${paths.length === 1 ? "" : "s"} from ${folder.folder} into ${projectName(to)}`
          : `Bring ${paths.length === 1 ? paths[0].split("/").pop() : `${paths.length} files`} into ${projectName(to)}`),
        el("p", {}, folder ? `Everything in it and its folders${folder.most ? ` (the first ${paths.length})` : ""}, hidden ones aside, as shortcuts: each stays where it is, shows here, and is read for search.`
          : "A shortcut leaves the file where it is and shows it here. Moving it puts the file itself in the project's folder."),
        el("div", { class: "acts" }, el("button", { class: "t-btn", onclick: close }, "Cancel"),
          folder ? null : el("button", { class: "t-btn", onclick: () => bringIn(paths, "move", to) }, "Move in…"),
          el("button", { class: "t-btn primary", onclick: () => { close(); bringIn(paths, "shortcut", to); } }, "Make shortcuts"))));
      sheet.hidden = false;
      return;
    }
    // Moving: each file checked, and every warning said before anything moves.
    const checks = [];
    for (const p of paths) {
      try { checks.push({ path: p, ...(await api("POST", "/files/bring-in/check", { project: to, path: p })) }); }
      catch (e) { checks.push({ path: p, error: e.message }); }
    }
    const ok = checks.filter((c) => !c.error);
    sheet.replaceChildren(el("div", { class: "sheet" },
      el("div", { class: "label" }, `Move into ${projectName(to)}?`),
      ...checks.map((c) => el("div", { class: "file" },
        el("div", { class: "fn" }, c.error ? c.path.split("/").pop() : c.name),
        el("div", { class: "from" }, `from ${c.path.replace(/^\/home\/[^/]+/, "~")}`),
        c.error ? el("ul", {}, el("li", {}, c.error))
          : c.warnings.length ? el("ul", {}, ...c.warnings.map((w) => el("li", {}, w.text))) : el("ul", { class: "fine" }, el("li", {}, "Nothing else is disturbed.")))),
      el("div", { class: "acts" }, el("button", { class: "t-btn", onclick: close }, "Cancel"),
        shortcutAlready ? null : el("button", { class: "t-btn", onclick: () => { close(); bringIn(ok.map((c) => c.path), "shortcut", to); } }, "Shortcuts instead"),
        ok.length ? el("button", { class: "t-btn primary", onclick: async () => {
          close();
          let moved = 0;
          for (const c of ok) {
            try { const row = await api("POST", "/files/bring-in", { project: to, path: c.path, confirmed: true }); chosen = row.key; moved++; } catch (e) { failed(e); }
          }
          if (moved) say(`${moved === 1 ? "Moved in" : `${moved} moved in`} to ${projectName(to)}`);
          await load();
        } }, ok.length === 1 ? "Move it in" : `Move ${ok.length} in`) : null)));
    sheet.hidden = false;
  }

  // Dropped on the panel: brought in, asked how.
  addEventListener("dragover", (e) => {
    if (![...(e.dataTransfer?.types || [])].includes("text/uri-list")) return;
    e.preventDefault();
    document.body.classList.add("dropping");
  });
  addEventListener("dragleave", (e) => { if (!e.relatedTarget) document.body.classList.remove("dropping"); });
  addEventListener("drop", (e) => {
    document.body.classList.remove("dropping");
    const uris = (e.dataTransfer?.getData("text/uri-list") || "").split(/\r?\n/).filter((u) => u.startsWith("file://"));
    if (!uris.length) return;
    e.preventDefault();
    bringIn(uris.map((u) => decodeURIComponent(u.slice(7))));
  });

  // ---------------------------------------------------------------- what is shown

  function setProject(id) {
    // The one on show, chosen again: back to it, from wherever the walk was.
    if (id === project && whole() && !collection) glance.home();
    collection = null; collOn = null;
    project = id;
    chosen = null;
    // A list is one project's: another project, no list.
    filters.list = "";
    reload();
  }
  function keepView() {
    const name = [project ? projectName(project) : "All", filters.q && `“${filters.q}”`, filters.type && TYPE_WORD[filters.type], filters.status && STATUS[filters.status],
      filters.days && `${filters.days}d`, ...filters.tags.map((t) => `#${t}`)].filter(Boolean).join(" · ");
    kept.push({ name, project, view, filters: { ...filters, tags: [...filters.tags] } });
    store.set("talaris.files.kept", kept);
    drawSide();
  }
  function useKept(k) {
    // Kept when No project was a place of its own: what it held is Home's.
    collection = null;
    project = k.project === "~none" ? (projects.find((p) => p.home) || {}).id || "" : k.project;
    view = k.view;
    filters = { ...k.filters, tags: [...k.filters.tags] };
    // Kept when these were here too: a page, a canvas or a conversation is a Type now.
    if (filters.status && !STATUS[filters.status]) { filters.type = filters.status; filters.status = ""; }
    $("q").value = filters.q;
    filters.q = "";
    if (finding()) drawSaid();
    reload();
  }

  function drawControls() {
    const asWhole = whole(), looking = finding();
    $("shape").hidden = looking || Boolean(collection);
    // Suggestions are a project's; All projects has its Overview (every project's Catalog) and its Files.
    seg("shape", oneProject() ? [["whole", "Overview"], ["review", "Suggestions"], ["files", "Files"]] : [["whole", "Overview"], ["files", "Files"]],
      asProject() ? shape : "files", (v) => {
      shape = v;
      store.set("talaris.files.shape", v);
      if (v !== "files") filters = { ...filters, status: "", type: "", days: 0, tags: [], list: "" };
      chosen = null; cardOf = null; visiting = null; picked.clear();
      reload();
    });
    for (const id of ["view", "days", "readf"]) $(id).hidden = asProject() || looking || Boolean(collection);
    seg("view", [["tree", "Tree"], ["type", "Type"], ["date", "Date"]], view, (v) => { view = v; store.set("talaris.files.view", v); drawControls(); reload(); });
    seg("days", [["0", "Any"], ["1", "Today"], ["7", "Week"], ["31", "Month"]], String(filters.days), (v) => { filters.days = Number(v); drawControls(); reload(); });
    seg("readf", [["all", "All"], ["read", "Read"], ["unread", "Unread"]], readFilter, (v) => { readFilter = v; store.set("talaris.files.read", v); drawControls(); reload(); });
  }

  let typing = 0;
  // Escape clears it first, as every box that narrows a list does (kit.js).
  Kit.searchBox($("q"));
  $("q").addEventListener("input", () => { clearTimeout(typing); typing = setTimeout(() => {
    drawSaid();
    // Out of it again: what the middle shows, brought up to date.
    if (!finding()) draw();
  }, Kit.SEARCH_MS); });
  // Files, or a whole folder (every file in it and its folders): asked which first.
  $("bring").addEventListener("click", () => {
    if (!bridge) return;
    const sheet = $("sheet");
    const close = () => { sheet.hidden = true; sheet.replaceChildren(); };
    sheet.replaceChildren(el("div", { class: "sheet" },
      el("div", { class: "label" }, "Add from elsewhere"),
      el("p", {}, "Some files, or a folder: everything in it and in its folders, linked where it is and read for search."),
      el("div", { class: "acts" }, el("button", { class: "t-btn", onclick: close }, "Cancel"),
        el("button", { class: "t-btn", onclick: () => { close(); bridge.chooseFolder(); } }, "A folder…"),
        el("button", { class: "t-btn primary", onclick: () => { close(); bridge.choose(); } }, "Files…"))));
    sheet.hidden = false;
  });
  $("reveal").addEventListener("click", () => {
    const p = projects.find((x) => x.id === (project || surface.project));
    if (p && bridge) bridge.reveal(p.folder, p.id);
  });

  // Keys: arrows through the rows, Enter opens, / finds, Escape puts away what is open, then the panel.
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      // What has heard Escape already (the list-name field, a box cleared) keeps it: the innermost first, then the panel.
      if (e.defaultPrevented) return;
      e.preventDefault();
      if (!$("sheet").hidden) { $("sheet").hidden = true; return; }
      if (bridge) bridge.file();
      return;
    }
    const inField = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName || "");
    if (e.key === "/" && !inField) { e.preventDefault(); $("q").focus(); $("q").select(); return; }
    if (inField) return;
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && collection) {
      e.preventDefault();
      const ids = [...document.querySelectorAll("#coll .row[data-id]")].map((x) => x.dataset.id);
      const at = ids.indexOf(collOn);
      const next = ids[Math.max(0, Math.min(ids.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))];
      if (next) { collOn = next; showCard(`e:${next}`, "said").catch(failed); document.querySelector(`#coll .row[data-id="${CSS.escape(next)}"]`)?.scrollIntoView({ block: "nearest" }); }
    } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !asProject()) {
      e.preventDefault();
      const order = [...document.querySelectorAll("#rows .row[data-key]")].map((x) => x.dataset.key);
      const at = order.indexOf(chosen);
      chosen = order[Math.max(0, Math.min(order.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))] ?? null;
      drawRows(); drawDetail();
      document.querySelector("#rows .row.on")?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      const r = rowOf(chosen);
      if (r) open(r);
    }
  });

  $("grow").addEventListener("click", () => bridge && bridge.grow());
  $("close").addEventListener("click", () => bridge && bridge.closeWindow());
  $("grow").innerHTML = Icons.grow();
  $("bring").innerHTML = Icons.addFiles();
  $("reveal").innerHTML = Icons.folder();
  $("grow").title = "Open as a window";
  $("grow").hidden = WINDOW;
  $("close").innerHTML = Icons.close();
  $("close").title = "Close";
  $("close").hidden = !WINDOW;
  document.addEventListener("pointerdown", (e) => { if (!WINDOW && e.target === document.documentElement && bridge && surface.up) bridge.file(); });
  window.pressedAt = (x, y) => { if (!WINDOW && bridge && surface.up && document.elementFromPoint(x, y) === document.documentElement) bridge.file(); };
  for (const t of ["pointerdown", "keydown", "wheel"]) addEventListener(t, () => bridge && bridge.activity(), { capture: true, passive: true });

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
})();
