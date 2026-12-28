// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The Files panel's page (files_panel.py): every file in the projects, and
// what Talaris holds for them, each row saying what it is — in the folder, a
// writing page, a shortcut, linked on a task, a snapshot, missing (the core's
// files.ts). The list is asked of the core again whenever the core says
// something changed (`/files/version`, watched folders), never polled from disk.

"use strict";

// The page is in parts, loaded in order by filespanel.html: this one (what is held, the core, words, loading),
// then filespanel-list, -project, -card, -collections, -bring, -controls, and -main last. They share the page's
// names, as the one closure they were did.

const $ = (id) => document.getElementById(id);
const el = Kit.el; // kit.js: one for every page
const seg = Kit.seg; // kit.js
const store = Kit.store; // kit.js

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
let filters = { q: "", status: "", types: [], days: 0, tags: [], list: "" };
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
let readings = null;   // how much search had read, as last heard (/files/version)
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
  ["audio", "Audio"], ["video", "Video"], ["code", "Code"], ["archive", "Compressed"], ["bookmark", "Bookmarks"], ["other", "Other"]];
const TYPE_WORD = Object.fromEntries(TYPES);
const TYPE_ONE = { page: "Page", canvas: "Canvas", conversation: "Conversation", document: "Document", spreadsheet: "Spreadsheet", presentation: "Presentation",
  pdf: "PDF", image: "Image", audio: "Audio", video: "Video", code: "Code", archive: "Archive", bookmark: "Bookmark", other: "Other" };
// A canvas or a thread is not a file: its row's mark says what it is, as an extension does a file's.
const MARK_OF = { canvas: "CNV", conversation: "TLK" };
// The theme's tints (tokens.css), so a kind keeps its color in either mode; the mark's letters tell apart two that share one.
const TYPE_COLOR = { document: "var(--tint-1)", spreadsheet: "var(--tint-2)", presentation: "var(--accent)", pdf: "var(--danger)", image: "var(--tint-3)", audio: "var(--tint-1)",
  video: "var(--muted)", code: "var(--muted)", archive: "var(--tint-4)", bookmark: "var(--accent)", other: "var(--muted)", canvas: "var(--tint-3)", conversation: "var(--tint-2)" };
/** A row's name as shown: a bookmark's is its title, without its file's ending. */
const shownName = (r) => (r.type === "bookmark" ? r.name.replace(/\.url$/i, "") : r.name);
const ON_KIND = { task: "task", contact: "person", event: "event", note: "note", project: "project", thing: "thing" };
const projectName = (id) => (projects.find((p) => p.id === id) || {}).name || "a project";
/** One project chosen, not all of them. What is in no other project is Home's. */
const oneProject = () => Boolean(project);
/** A project on show as a whole: narrowing it to some of its files shows those, and taking that off comes back. */
// A project as a whole (its Overview, or its Suggestions); All projects as a whole too, in Overview: every project's
// Catalog at once (glanceview.js, everyProject). Files, or any file filter, is the file list.
const asProject = () => shape !== "files" && (oneProject() || shape === "whole") && !(filters.status || filters.types.length || filters.days || filters.tags.length || filters.list);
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
  const pick = el("button", { class: "t-btn" + (shown < total ? " on" : ""), "aria-haspopup": "true", title: "Which kinds of thing are shown" },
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
  for (const t of filters.types) q.append("type", t);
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
    sinceRead++;
    const moved = readings !== null && v.readings !== readings;
    if (v.version !== version) { readings = v.readings; await load(); }
    // Search has read something since: the list again, to see it read — not at every one of a run of them. Files only
    // waiting (for the machine to be idle, say) are no reason: the whole list was read again every ten seconds for as
    // long as any was.
    else if (moved && sinceRead >= 5) { sinceRead = 0; readings = v.readings; await load(); }
    else if (readings === null) readings = v.readings;
  } catch { /* the core is away for a moment */ }
}, 2000);
let sinceRead = 0;
