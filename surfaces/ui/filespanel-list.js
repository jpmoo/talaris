// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The Library: the list — the side column, the rows, the tree of folders, and dragging. Loaded after filespanel.js, as one of its parts (filespanel.html); they share the page's names
// — `$`, `api`, `bridge`, `project`, `rows`, `say`, `draw` — as one closure did before (spaghetti audit, 2026-12-14).

"use strict";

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
    ...section("type", "Type", TYPES.map(([k, label]) => item(label, filters.types.includes(k), () => { filters.types = filters.types.includes(k) ? filters.types.filter((x) => x !== k) : [...filters.types, k]; reload(); }, null, c.type[k] ?? 0))),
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
    onclick: (e) => pick(r.key, e), ondblclick: () => openRow(r) },
    el("span", { class: "ic", style: `background:${TYPE_COLOR[r.type] || TYPE_COLOR.other}` }, MARK_OF[r.type] || (r.name.split(".").pop() || "").slice(0, 3).toUpperCase()),
    el("span", { class: "nm", title: r.url || r.abs || r.name }, shownName(r), where ? el("span", { class: "where" }, where) : null),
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

// Whether search has read it: a small book — grey waiting or on a network drive, lit in the accent read (its tip what it is about), red read with
// nothing in it to find it by. None for what is not read (a page is a page; audio, archives…).
function book(r) {
  const st = readState[r.key];
  const b = el("span", { class: `book ${st || "none"}`, title: st === "read" ? (readAbout[r.key] || "Read") : st === "waiting" ? "Not read yet. Settings → Data sets when files are read."
    : st === "nowords" ? "No words in it, so it's found by its name only" : st === "unreadable" ? "Can't be read, so it's found by its name only" : st === "byname" ? "On a network drive, so it's found by its name only" : "" });
  if (st) { b.innerHTML = Icons.book(); b.setAttribute("role", "img"); b.setAttribute("aria-label", b.title || st); }
  return b;
}

// Drawn again where it was scrolled to (kit.js), as every list is.
function drawRows() { if (!asProject()) Kit.keepScroll($("rows"), drawRowsNow); }
function drawRowsNow() {
  if (!rows.length) {
    $("rows").replaceChildren(Kit.empty(filters.list && !(filters.q || filters.status || filters.types.length || filters.days || filters.tags.length)
      ? `Nothing in ${listName(filters.list)} yet. Drag things onto it on the left, or choose one and Add to a list.`
      : filters.q || filters.status || filters.types.length || filters.days || filters.tags.length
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
      return node(r.key, shownName(r), into, { row: r });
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
const dirIcon = () => { const i = el("span", { class: "ic dir-ic" }); i.innerHTML = Icons.folder(); return i; };
function drawTree() {
  const out = [];
  order = [];
  // Looking for something: everything open, so it is seen where it is.
  const looking = Boolean(filters.q || filters.status || filters.types.length || filters.days || filters.tags.length || readFilter !== "all");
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
