// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The Library: what is shown — the project, the view, the filters — and the page's own buttons and keys. Loaded after filespanel.js, as one of its parts (filespanel.html); they share the page's names
// — `$`, `api`, `bridge`, `project`, `rows`, `say`, `draw` — as one closure did before (spaghetti audit, 2026-12-14).

"use strict";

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
  const name = [project ? projectName(project) : "All", filters.q && `“${filters.q}”`, filters.types.map((t) => TYPE_WORD[t]).join(", "), filters.status && STATUS[filters.status],
    filters.days && `${filters.days}d`, ...filters.tags.map((t) => `#${t}`)].filter(Boolean).join(" · ");
  kept.push({ name, project, view, filters: { ...filters, types: [...filters.types], tags: [...filters.tags] } });
  store.set("talaris.files.kept", kept);
  drawSide();
}
function useKept(k) {
  // Kept when No project was a place of its own: what it held is Home's.
  collection = null;
  project = k.project === "~none" ? (projects.find((p) => p.home) || {}).id || "" : k.project;
  view = k.view;
  // Kept when a view had one type (`type`).
  const { type: oneType, ...was } = k.filters;
  filters = { ...was, types: [...(was.types || (oneType ? [oneType] : []))], tags: [...was.tags] };
  // Kept when these were here too: a page, a canvas or a conversation is a Type now.
  if (filters.status && !STATUS[filters.status]) { filters.types = [filters.status]; filters.status = ""; }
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
    if (v !== "files") filters = { ...filters, status: "", types: [], days: 0, tags: [], list: "" };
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
    if (r) openRow(r);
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
window.pressedAt = Surface.outside(() => !WINDOW && surface.up && bridge);
for (const t of ["pointerdown", "keydown", "wheel"]) addEventListener(t, () => bridge && bridge.activity(), { capture: true, passive: true });
