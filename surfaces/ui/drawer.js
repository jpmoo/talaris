// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// A drawer's page. It reaches the core through `bridge` — a QWebChannel object
// in the process that holds it — never through a URL, so a write is a function
// call with a string, of any size and any characters.

"use strict";

// One closure: nothing here is the page's to share. What other code reaches is put on `window` by name, and only that —
// the canvas's frame (talarisCore, talarisStatus, talarisPickPictures, talarisTakePictures, and the mention and file
// defaults it borrows), the process (talarisChanged, talarisPenEnd, pressedAt; surfaces.py, desktop_api.py, sensor.py).
(() => {
  const NAMES = { canvas: "Canvas", writing: "Notes" };
  /** This page, as against the same drawer's other (its panel, its window): which one asked for something. */
  const PAGE_ID = Math.random().toString(36).slice(2);
  let bridge = null;
  let state = { drawer: "", mode: "filed", edge: "left", project: { id: "", code: "", name: "Home" }, theme: {} };
  // Another project's notes or canvases, looked through from this drawer (its project's name is a menu): the
  // workspace stays where it is. null is the workspace's own. here() is the project the drawer shows.
  let browsing = null;
  const here = () => browsing || state.project;

  // Asked of the core as every page asks it (kit.js): one book of what waits, 2xx the answer, given up on if none comes.
  const asked = Kit.core((id, method, path, body) => !!bridge && (bridge.request(Number(id), method, path, body), true));
  function core(method, path, body) { return asked.call(method, path, body); }
  const onReply = (id, status, text) => asked.reply(id, status, text);

  const $ = (id) => document.getElementById(id);
  const el = Kit.el; // kit.js: one for every page
  // A button of a few: a text one (.t-btn, `cls` adding small, primary or danger), or an icon one with Icons' drawing and a tip.
  const btn = (label, onclick, cls = "") => el("button", { class: ("t-btn " + cls).trim(), onclick }, label);
  function iconBtn(icon, title, onclick) {
    const b = el("button", { class: "icon-btn", title, onclick });
    b.innerHTML = icon;
    return b;
  }
  // The small × that takes one thing off (controls.css .x-btn).
  function xBtn(title, onclick) {
    const b = el("button", { class: "x-btn", title, onclick });
    b.innerHTML = Icons.close();
    return b;
  }
  // Said as every page says it (kit.js): sentence case; an error in the danger color, until something else is said.
  function status(text, error = false) { Kit.say($("status"), text, error, 0); }

  // The look as every page takes it (surface.js): the mode (on the web, the browser's), the accent and its words, the
  // typeface. The drawer's own opacity is set on its body (below), over the page-wide one.
  function applyTheme(theme) {
    Surface.applyTheme(theme);
    const frame = document.querySelector(".canvas-frame");
    if (frame) shareTheme(frame);
  }

  // ---------------------------------------------------------------- motion
  //
  // Slide, draw or none, as Settings says (motion.js has them).
  const motion = () => document.documentElement.dataset.motion || "slide";
  // What were drawers are panels from the bar (workspace.py): centered over the
  // dimmed screen, or — loaded with ?window=1 — an ordinary window, filling it.
  const WINDOW = new URLSearchParams(location.search).has("window");
  if (WINDOW) document.documentElement.dataset.window = "1";

  // How it comes and goes (motion.js), as a panel: from the top, with the rules
  // inside it drawn too — under the header, over the footer, beside the side column.
  function how() {
    return {
      kind: motion(), speed: (state.theme || {}).motionSpeed, edge: "top", flush: false, viewport: state.viewport,
      shown: () => bridge && bridge.drawn(),
      rules: (rule, rel, P) => {
        const header = document.querySelector("header"), footer = document.querySelector("footer"), side = document.querySelector(".tree");
        if (header) { const r = header.getBoundingClientRect(); rule(rel(P.left, r.bottom + 4), rel(P.right, r.bottom + 4)); }
        if (footer) { const r = footer.getBoundingClientRect(); rule(rel(P.left, r.top - 4), rel(P.right, r.top - 4)); }
        if (side && side.offsetParent) {
          const r = side.getBoundingClientRect(), b = $("body").getBoundingClientRect();
          rule(rel(r.right + 6, b.top), rel(r.right + 6, b.bottom));
        }
      },
    };
  }

  function arrive() {
    Motion.arrive($("panel"), how());
  }

  /*
   * Leaving is the arrival backwards: back into the edge it came from, a little
   * quicker and accelerating, the way something is pushed away rather than
   * drawn out. Then the process is told, and moves the surface to its handle.
   */
  function leave() {
    unzen();
    if (writing.saveTimer) save();
    // The panel's leaving; a window is not going anywhere.
    if (WINDOW) return;
    if (state.mode === "filed") { bridge.left(); return; }
    // Held at the edge until the new mode arrives, so the panel never springs
    // back into view between the slide ending and the surface moving. Drawn
    // in, it goes the same way backwards: emptied, its lines shown, the lines
    // drawn back to their marks.
    leaving = Motion.leave($("panel"), how());
    if (!leaving) { bridge.left(); return; }
    leaving.onfinish = () => bridge.left();
  }
  let leaving = null;

  function update(next) {
    if (window.Kit && next.clock) Kit.setClock(next.clock);
    const was = state.mode;
    // Another project: what was open belonged to the last one.
    if (state.project && next.project && state.project.id && next.project.id !== state.project.id) {
      browsing = null;
      canvas.viewing = null;
      writing.open = null;
      canvas.tree = null;
    }
    state = next;
    // A window is always out, and fills itself.
    if (WINDOW) state = { ...state, mode: "expanded", insets: { top: 0, right: 0, bottom: 0, left: 0 } };
    document.body.dataset.mode = state.mode;
    // Called back while still going: everything its leaving touched undone — the
    // contents' fades too, which outlast the frame's and would keep it empty.
    if (leaving) { Motion.reset($("panel")); leaving = null; }
    document.body.dataset.edge = state.edge;
    for (const [side, px] of Object.entries(state.insets || {})) document.body.style.setProperty(`--in-${side}`, `${px}px`);
    // A panel's one button makes it a window (the expand corners); a window's closes it.
    $("grow").innerHTML = WINDOW ? Icons.close() : Icons.grow();
    $("grow").title = WINDOW ? "Close" : "Open as a window";
    const look = state.look || {};
    document.body.dataset.outline = look.outline || "focus";
    if (look.dismissOutside) document.body.dataset.dismiss = "1"; else delete document.body.dataset.dismiss;
    if (look.shadow === false) delete document.body.dataset.shadow; else document.body.dataset.shadow = "1";
    for (const end of ["top", "bottom"]) {
      if ((state.room || {})[end] && state.mode === "pulled") document.body.dataset[`room${end[0].toUpperCase()}${end.slice(1)}`] = "1";
      else delete document.body.dataset[`room${end[0].toUpperCase()}${end.slice(1)}`];
    }
    document.body.style.setProperty("--alpha", `${look.opacity ?? 100}%`);
    document.body.style.setProperty("--type-scale", String(state.typeScale ?? 1));
    // The paper — the writing page, the canvas — is always solid inside a frame
    // that may be see-through: what is written on it is read.
    document.body.style.setProperty("--paper-alpha", "100%");
    document.body.dataset.solidPaper = "1";
    const frame = document.querySelector(".canvas-frame");
    if (frame) shareTheme(frame);
    applyTheme(state.theme || {});
    $("handle").title = NAMES[state.drawer] || state.drawer;
    document.body.dataset.drawer = state.drawer;
    // Canvas: a framed grid with a card on it. Writing: lines of a page.
    $("mark").innerHTML = state.drawer === "writing"
      ? '<path d="M2 3h10M2 6h10M2 9h10M2 12h6"/>'
      : '<rect x="1.5" y="1.5" width="11" height="11" rx="2"/><rect x="4" y="4.5" width="4" height="3" rx=".6"/>';
    if (state.drawer !== "canvas") {
      $("where").replaceChildren(...heading());
    }
    if (!WINDOW && state.mode !== "filed" && was === "filed") arrive();
    if (state.mode !== "filed") load();
    if (state.drawer) placeHere.ready();
  }

  // Where it is — which set, whose, the page or the canvas — carried when it is made a window, or a panel again (kit.js).
  const placeHere = Kit.place(() => ({ scope: daily.scope, browsing, open: writing.open, viewing: canvas.viewing }), async (p) => {
    if (writing.saveTimer) { clearTimeout(writing.saveTimer); await save(); }
    writing.dropEditor();
    browsing = p.browsing || null;
    if (state.drawer === "writing") {
      daily.scope = p.scope === "daily" ? "daily" : "project";
      writing.open = p.open || null;
    } else {
      canvas.viewing = p.viewing || null;
      canvas.tree = null;
    }
    if (state.drawer !== "canvas") $("where").replaceChildren(...heading());
    load();
  });

  // ---------------------------------------------------------------- the project shown

  /**
   * The project's name in the header, a menu of every project: another's notes or
   * canvases looked through here, the workspace left as it is. Said plainly while
   * away, with the way back first in the menu.
   */
  function projectCrumb() {
    const away = Boolean(browsing);
    // Notes' dailies are a set of their own (Home's, the same from every project): the menu's first, named here when shown.
    const onDaily = state.drawer === "writing" && daily.scope === "daily";
    return el("button", {
      class: "crumb proj" + (away && !onDaily ? " away" : ""),
      title: onDaily ? "The daily pages — or another project's notes" : away ? `Looking through ${here().name} — the workspace is still ${state.project.name || "Home"}` : `Look through another project's ${state.drawer === "canvas" ? "canvases" : "notes"}, without leaving this one`,
      onclick: (e) => { e.stopPropagation(); projectMenu(e.currentTarget); },
    }, onDaily ? "Dailies" : here().name || "Home", " ▾");
  }

  /** The header: what this is (Notes, Canvas), then whose — the project's menu. */
  const heading = () => [el("span", { class: "drawer-name" }, NAMES[state.drawer] || state.drawer), el("span", { class: "slash" }, " / "), projectCrumb()];

  async function projectMenu(anchor) {
    let all = [];
    try { all = await core("GET", "/projects"); } catch (e) { status(e.message); return; }
    const shown = (all || []).filter((p) => !p.archived)
      .sort((a, b) => Number(Boolean(b.home)) - Number(Boolean(a.home)) || String(a.name).localeCompare(String(b.name)));
    const notes = state.drawer === "writing";
    const onDaily = notes && daily.scope === "daily";
    // In Notes, a project chosen leaves the dailies for that project's pages.
    const pick = async (p) => { if (onDaily) await setScope("project"); browse(p); };
    const items = shown.map((p) => ({ label: p.id === state.project.id ? `${p.name} (this project)` : p.name, on: !onDaily && p.id === here().id, act: () => pick(p) }));
    const back = browsing ? [{ label: `Back to ${state.project.name || "Home"}`, act: () => pick(state.project) }, "sep"] : [];
    // Notes' dailies first: Home's daily pages, whichever project is shown.
    const dailies = notes ? [{ label: "Dailies", on: onDaily, act: () => setScope("daily") }, "sep"] : [];
    Kit.menu(anchor, [...dailies, ...back, ...items]);
  }

  function browse(p) {
    browsing = p.id === state.project.id ? null : { id: p.id, code: p.code || "", name: p.name, home: Boolean(p.home) };
    canvas.viewing = null;
    writing.open = null;
    canvas.tree = null;
    if (state.drawer !== "canvas") $("where").replaceChildren(...heading());
    load();
  }

  // ---------------------------------------------------------------- trees

  /**
   * The twisty for one node: ▾ open, ▸ shut, · no children. Which branches are
   * shut is the viewer's, not the project's, so it lives in this page's storage
   * under `store`, and survives a restart.
   */
  function shutSet(store) {
    try { return new Set(JSON.parse(localStorage.getItem(store) || "[]")); } catch { return new Set(); }
  }
  function twisty(key, hasKids, kids, shut, store) {
    if (shut.has(key)) kids.classList.add("shut");
    // The fold mark every page has (kit.js): ▾, turned along when shut. A page with nothing in it, a dot.
    const t = el("span", { class: "tw" + (hasKids ? " kit-caret" + (shut.has(key) ? " shut" : "") : "") }, hasKids ? "▾" : "·");
    if (!hasKids) return t;
    t.addEventListener("click", (e) => {
      e.stopPropagation();
      kids.classList.toggle("shut");
      if (kids.classList.contains("shut")) shut.add(key); else shut.delete(key);
      try { localStorage.setItem(store, JSON.stringify([...shut])); } catch { /* fine */ }
      t.classList.toggle("shut", kids.classList.contains("shut"));
    });
    return t;
  }

  // ---------------------------------------------------------------- list order

  /*
   * Both lists — the writing pages, the canvases — in the viewer's chosen order
   * (kept in this page's storage, per list): as dragged (Manual), by when last
   * edited or made, newest first, or by name. Starred ones, however deep, are
   * also gathered at the top of the list — always in an order of their own,
   * by hand (dragged there; the newly starred last). Dragging a row
   * among its siblings sets the order by hand, which the core keeps for
   * everyone, and turns the list to Manual to show it.
   */
  const SORTS = [["manual", "Manual"], ["edited", "Date edited"], ["created", "Date created"], ["name", "Name"]];
  const sortStore = (list) => `talaris.${list}.sort`;
  function sortOf(list) { try { return localStorage.getItem(sortStore(list)) || "manual"; } catch { return "manual"; } }
  function setSort(list, value) { try { localStorage.setItem(sortStore(list), value); } catch { /* fine */ } }
  const newest = (k) => (a, b) => String(b.n[k] || "").localeCompare(String(a.n[k] || ""));
  const ORDERS = {
    manual: (a, b) => a.i - b.i,
    edited: newest("modified"),
    created: newest("created"),
    name: (a, b) => a.n.title.localeCompare(b.n.title, undefined, { numeric: true, sensitivity: "base" }),
  };
  function sorted(nodes, list) {
    const by = ORDERS[sortOf(list)] || ORDERS.manual;
    return nodes.map((n, i) => ({ n, i })).sort((a, b) => by(a, b) || a.i - b.i).map((x) => x.n);
  }

  /**
   * The starred, from anywhere in the tree, as a section of their own at the top:
   * each a row that opens it, with where it lives beneath its name. In the
   * order they were dragged into (`kept`, keys as `keyOf` gives them), then the
   * rest as the tree has them; dragged among themselves, the new order is
   * handed to `commit`.
   */
  function starredSection(roots, list, keyOf, kept, row, commit) {
    const found = [];
    const walk = (nodes, trail) => {
      for (const n of nodes) {
        if (n.starred) found.push({ n, trail });
        walk(n.children || [], [...trail, n.title]);
      }
    };
    walk(roots, []);
    if (!found.length) return "";
    const rank = (f) => { const i = kept.indexOf(keyOf(f.n)); return i < 0 ? kept.length : i; };
    const order = found.map((f, i) => ({ f, i })).sort((a, b) => rank(a.f) - rank(b.f) || a.i - b.i).map((x) => x.f);
    const keys = order.map((f) => keyOf(f.n));
    return el("div", { class: "starred" },
      el("div", { class: "label section" }, "STARRED"),
      ...order.map((f) => {
        const r = row(f.n, f.trail.join(" / "));
        dragRow(r, `${list}-starred`, "", keyOf(f.n), keys, commit);
        return r;
      }));
  }

  /** The list's order, chosen from a small menu under its button. */
  function sortButton(list, reload) {
    const name = (SORTS.find(([k]) => k === sortOf(list)) || SORTS[0])[1];
    const b = el("button", { class: "t-btn small", title: "Order the list" }, `${name} ▾`);
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      if (Kit.openedBy() === b) { closeMenu(); return; }
      Kit.pop(b, el("div", { class: "menu-list" },
        ...SORTS.map(([k, l]) => el("button", { class: "menu-item" + (k === sortOf(list) ? " on" : ""), onclick: () => { closeMenu(); setSort(list, k); reload(); } }, l)),
        el("div", { class: "menu-sep" }), el("div", { class: "hint" }, "Drag to order by hand")));
    });
    return el("div", { class: "list-head" }, findBox(list), b);
  }

  /*
   * Finding in the list by typing (UX-AUDIT 4.8): the rows whose words match, the rest out of sight; Escape clears it.
   * What was typed is kept for each list across a redraw — the list is drawn again whenever the drawer is told anything.
   * It narrows what the list has drawn (an open fold's pages too); every page anywhere is the launcher's to find.
   */
  const listFind = new Map();
  function findBox(list) {
    const input = el("input", { type: "search", class: "list-find", spellcheck: "false",
      placeholder: list === "canvas" ? "Find in Canvas" : "Find in Notes", "aria-label": list === "canvas" ? "Find a canvas" : "Find a page" });
    input.value = listFind.get(list) || "";
    const apply = () => {
      const tree = input.closest(".tree");
      if (!tree) return;
      const q = input.value.trim();
      for (const r of tree.querySelectorAll(".row")) r.classList.toggle("unfound", !!q && !Kit.matches(q, r.textContent));
    };
    input.addEventListener("input", () => { listFind.set(list, input.value); apply(); });
    Kit.searchBox(input);
    requestAnimationFrame(apply);
    return input;
  }

  // ---------------------------------------------------------------- tags

  /*
   * A page's tags (tags.ts: kept on the page's entity, so a rename carries them
   * and an undated note's travel to Hermes Notes): chips under the page, × to
   * take one off, and a + to add one from the tags already in use, or a new one. And
   * the list filtered to one tag — the pages of this set carrying it, flat.
   */
  const tagFilter = new Map((() => { try { return JSON.parse(localStorage.getItem("talaris.writing.tagFilter") || "[]"); } catch { return []; } })());
  function setTagFilter(tag) {
    if (tag) tagFilter.set(wpid(), tag); else tagFilter.delete(wpid());
    try { localStorage.setItem("talaris.writing.tagFilter", JSON.stringify([...tagFilter])); } catch { /* fine */ }
    loadWriting();
  }
  function tagFilterButton() {
    const on = tagFilter.get(wpid());
    const b = el("button", { class: "t-btn small tag-filter" + (on ? " on" : ""), title: on ? `Showing only #${on}` : "Show only pages with a tag" }, on ? `#${on} ▾` : "Tag ▾");
    b.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (Kit.openedBy() === b) { closeMenu(); return; }
      const all = await core("GET", "/tags").catch(() => []);
      // The kit's menu (kit.js): a box on top to narrow the tags as they are typed, then it scrolls.
      Kit.menu(b, [{ label: "All pages", on: !on, act: () => setTagFilter(null) }, ...(all.length ? ["sep"] : []),
        ...all.map(({ tag, count }) => ({ label: `#${tag}`, sub: String(count), title: `#${tag}`, on: tag === on, act: () => setTagFilter(tag) }))]);
    });
    return b;
  }
  /** The pages carrying the filter's tag, flat, each with where it sits. */
  function taggedList(pages, paths) {
    const flat = [];
    const walk = (nodes) => { for (const n of nodes) { if (paths.has(n.path)) flat.push(n); walk(n.children); } };
    walk(pages);
    if (!flat.length) return Kit.empty("No page here has that tag");
    return el("div", {}, ...flat.map((n) => el("div", { class: "row" + (n.path === writing.open ? " on" : ""), onclick: () => edit(n.path) },
      el("span", { class: "starred-t" }, n.title, n.path.includes("/") ? el("span", { class: "where" }, n.path.slice(0, n.path.lastIndexOf("/"))) : ""))));
  }
  async function drawPageTags() {
    const box = $("pageTags");
    if (!box) return;
    if (!writing.open) { box.replaceChildren(); return; }
    const path = writing.open, pid = wpid();
    const tags = await core("GET", `/projects/${pid}/page/tags?path=${encodeURIComponent(path)}`).catch(() => []);
    if (writing.open !== path) return;
    const save = async (next) => {
      try { await core("PUT", `/projects/${pid}/page/tags?path=${encodeURIComponent(path)}`, { tags: next }); }
      catch (e) { status(String(e.message || e), true); }
      drawPageTags();
      if (tagFilter.get(pid)) loadWriting();
    };
    // A + as a task's projects and tags have: the tags in use to choose from, or a new one typed (Kit.pickTag).
    const input = el("button", { class: "add tag-add-btn", title: "Add a tag", onclick: (e) => Kit.pickTag(e.currentTarget, {
      have: tags, all: () => core("GET", "/tags"), add: (t) => { if (t && !tags.includes(t)) save([...tags, t]); } }) }, tags.length ? "+" : "+ tag");
    box.replaceChildren(
      ...tags.map((t) => el("span", { class: "chip" }, el("span", { class: "lbl" }, `#${t}`), xBtn(`Take off #${t}`, () => save(tags.filter((x) => x !== t))))),
      input);
  }

  /** A row's star: on, it is kept at the top of its list. */
  function starButton(starred, set) {
    return el("button", { class: "star" + (starred ? " on" : ""), title: starred ? "Unstar" : "Star: keep it at the top", draggable: "false",
      onclick: (e) => { e.stopPropagation(); set(!starred); } }, starred ? "★" : "☆");
  }

  /*
   * A row dragged among its siblings, as every list's are (kit.js): by pointer, a
   * copy following it, the one drop line; the siblings' new order, as shown, is
   * handed to `commit`. Only within the same parent — moving a page or a canvas
   * to another parent is its own act.
   */
  function dragRow(row, list, parent, key, keys, commit) {
    Kit.draggable(row, { list, parent, key }, { ignore: "button, input, .tw" });
    Kit.dropZone(row, {
      accepts: (p) => p.list === list && p.parent === parent && p.key !== key,
      drop: (p, where) => {
        const next = keys.filter((k) => k !== p.key);
        next.splice(next.indexOf(key) + (where === "below" ? 1 : 0), 0, p.key);
        setSort(list, "manual");
        commit(next);
      },
    });
  }

  // ---------------------------------------------------------------- canvas

  /*
   * A canvas's row, dragged: on the middle of another canvas's row, it goes inside that one; on its top or bottom
   * edge, beside it — among the same canvas's, an order; from elsewhere, moved there (inside that one's parent, or to
   * the top level) and put beside it. Never inside itself, or one inside it.
   */
  function canvasDragRow(row, node, parent, siblings) {
    const pid = here().id;
    Kit.draggable(row, { list: "canvas", parent, key: node.id, title: node.title }, { ignore: "button, input, .tw" });
    const within = (outer, id) => { const t = canvas.tree && pathTo(canvas.tree, id); return !!t && t.some((n) => n.id === outer); };
    Kit.dropZone(row, {
      accepts: (p) => p.list === "canvas" && p.key !== node.id && !within(p.key, node.id),
      where: (ev, n) => Kit.halves(ev, n, true),
      drop: async (p, where) => {
        if (where === "in") { canvasInto(p.key, node.id, node.title); return; }
        try {
          if (p.parent !== parent) await core("POST", `/projects/${pid}/canvases/${p.key}/move`, { project: pid, parent });
          const next = siblings.filter((k) => k !== p.key);
          next.splice(next.indexOf(node.id) + (where === "below" ? 1 : 0), 0, p.key);
          setSort("canvas", "manual");
          await core("PUT", `/projects/${pid}/canvases/${parent}/order`, { children: next });
        } catch (e) { status(String(e.message || e), true); }
        loadCanvas();
      },
    });
  }

  /** A canvas put inside another of this project: its row dropped on that one's in the list. (On a canvas, a card
   * dropped on another is joined to it by a line, as every drop there is.) */
  async function canvasInto(id, into, title = "") {
    const pid = here().id;
    try { await core("POST", `/projects/${pid}/canvases/${id}/move`, { project: pid, parent: into }); }
    catch (e) { status(String(e.message || e), true); return; }
    const shut = shutSet(CANVAS_SHUT);
    shut.delete(into);
    try { localStorage.setItem(CANVAS_SHUT, JSON.stringify([...shut])); } catch { /* fine */ }
    status(title ? `Moved into ${title}` : "Moved");
    loadCanvas();
  }

  const CANVAS_SHUT = "talaris.canvas.shut";
  const TREE_KEY = "talaris.canvas.tree";
  const LIST_KEY = "talaris.writing.list";
  // The canvas drawer's own: the canvas on show (new canvases go inside it), the project's tree of them as last read,
  // and the node on show (loadCanvas) — what the canvas's own right-click acts on.
  const canvas = { viewing: null, tree: null, onShow: null };

  // What the canvas frame asks for, it asks through these: only this frame can
  // reach the process, so the canvas borrows its door.
  window.talarisCore = (method, path, body) => core(method, path, body);
  // Files dropped into a page or a canvas note go with its project (files.js): Home's for a daily page, whatever
  // project is being browsed.
  window.talarisFileDefaults = TalarisFiles(core, () => (state.drawer === "writing" ? wpid() : here().id), () => bridge);
  let lastOpened = { id: "", at: 0 };
  // What every @ in the drawer works from (mentions.js): this project's things
  // first, and a page or a canvas opened where it lives.
  window.talarisMentionDefaults = {
    project: () => here().id,
    openPlace: (p) => bridge && bridge.openPlace(p.kind, p.project, p.where),
    openPerson: (id) => bridge && bridge.openPerson(id),
    openTask: (id) => bridge && bridge.openTask(id),
    openEvent: (calendar, uid, start) => bridge && bridge.openEvent(calendar, uid, start),
    openUrl: (url) => bridge && bridge.openUrl(url),
  };
  /*
   * Pictures for the canvas from the desktop's file chooser, asked for by its frame. They wait here for the canvas that
   * asked: it takes them as they come, or, drawn again while the chooser was out, as it opens.
   */
  const picked = { canvas: "", paths: [] };
  window.talarisPickPictures = (project, canvas) => {
    Object.assign(picked, { canvas, paths: [] });
    if (bridge) bridge.attachToProject(project, `picture:${PAGE_ID}`);
  };
  window.talarisTakePictures = (canvas) => (picked.canvas === canvas ? picked.paths.splice(0) : []);
  window.talarisStatus = (text) => status(text);

  function pathTo(tree, id, trail = []) {
    if (tree.id === id) return [...trail, tree];
    for (const c of tree.children) {
      const found = pathTo(c, id, [...trail, tree]);
      if (found) return found;
    }
    return null;
  }

  /*
   * The canvases, as the pages are: any number at the project's top level (none, at first), each able to hold more.
   * The tree the core gives has the project at its top (`root`, id ""), not a canvas: its children are those at the
   * top level, and nothing opens at it. With none, the pane says so, and offers one.
   */
  async function loadCanvas() {
    const tree = await core("GET", `/projects/${here().id}/canvases`);
    if (goingAway.size) tree.children = pruned(tree.children || [], (n) => goingAway.has(`canvas:${n.id}`));
    canvas.tree = tree;
    if (!canvas.viewing || !pathTo(tree, canvas.viewing) || canvas.viewing === tree.id) canvas.viewing = tree.children.length ? sorted(tree.children, "canvas")[0].id : null;
    const trail = canvas.viewing ? pathTo(tree, canvas.viewing).slice(1) : [];
    const shut = shutSet(CANVAS_SHUT);
    let count = 0;
    const pid = here().id;
    const walk = (node, parent, siblings) => {
      count++;
      const kids = el("div", { class: "kids" });
      const children = sorted(node.children, "canvas");
      for (const c of children) kids.append(walk(c, node.id, children.map((x) => x.id)));
      const row = el("div", { class: "row" + (node.id === canvas.viewing ? " on" : ""), onclick: () => view(node.id), ondblclick: () => renameCanvas(node),
        oncontextmenu: (e) => rowMenu(e, (at) => canvasItems(node, at)) },
        el("span", {}, twisty(node.id, node.children.length > 0, kids, shut, CANVAS_SHUT), node.title),
        star(node));
      canvasDragRow(row, node, parent, siblings);
      return el("div", {}, row, kids);
    };
    const tops = sorted(tree.children, "canvas");

    // The trail is the header: each step goes back up to that canvas.
    const where = $("where");
    where.replaceChildren(...heading());
    for (const step of trail) {
      where.append(el("span", { class: "slash" }, " / "),
        el("span", { class: "crumb", title: "Double-click to rename; right-click for more", onclick: () => view(step.id), ondblclick: () => renameCanvas(step),
          oncontextmenu: (e) => rowMenu(e, (at) => canvasItems(step, at)) }, step.title));
    }

    const frame = canvas.viewing ? el("iframe", {
      class: "canvas-frame",
      src: `canvas/index.html?project=${encodeURIComponent(here().id)}&canvas=${encodeURIComponent(canvas.viewing)}`,
      // Named for what reads it aloud, not titled: a title is a tip (pagetips.js), and it showed over the whole canvas.
      "aria-label": "Canvas",
    }) : el("div", { class: "canvas-none" }, Kit.empty("No canvas yet"), btn("New canvas", () => newCanvas()));
    if (canvas.viewing) frame.addEventListener("load", () => shareTheme(frame));
    const star = (node) => starButton(node.starred, async (on) => { await core("PUT", `/projects/${pid}/canvases/${node.id}/star`, { starred: on }); loadCanvas(); });
    const starredRow = (node, where) => el("div", { class: "row" + (node.id === canvas.viewing ? " on" : ""), onclick: () => view(node.id), ondblclick: () => renameCanvas(node),
      oncontextmenu: (e) => rowMenu(e, (at) => canvasItems(node, at)) },
      el("span", { class: "starred-t" }, node.title, where ? el("span", { class: "where" }, where) : ""), star(node));
    const kept = await core("GET", `/projects/${pid}/starred-order`).catch(() => ({ canvases: [] }));
    const treePane = el("div", { class: "tree canvas-tree" }, sortButton("canvas", loadCanvas),
      starredSection(tree.children, "canvas", (n) => n.id, kept.canvases || [], starredRow,
        async (keys) => { await core("PUT", `/projects/${pid}/starred-order`, { kind: "canvases", keys }); loadCanvas(); }),
      ...tops.map((c) => walk(c, "root", tops.map((x) => x.id))));
    const listKey = `canvas:${pid}`, top = scrolledTo(listKey);
    // More… from the Recent menu: what is recent, in place of the tree, until it is closed.
    const side = recentShown ? await recentPane() : treePane;
    $("body").replaceChildren(side, el("div", { class: "canvas-pane" }, frame));
    if (side === treePane) scrollBack(treePane, listKey, top);
    $("count").textContent = `${here().code} · ${count} CANVAS${count === 1 ? "" : "ES"}`;
    // Making a canvas belongs with the tree it lands in: shown with it. "New canvas", as Notes' is "New page" (UX-AUDIT
    // 4.8): at the top level; one inside another is made from that one's right-click.
    const inside = iconBtn(Icons.newCanvas(), "New canvas", () => newCanvas());
    inside.id = "new-canvas";
    inside.title = "A new canvas, at the top level (inside another: right-click it)";
    const node = trail[trail.length - 1] || null;
    canvas.onShow = node;
    // What is done to a canvas (rename, move, Glance, delete) is its right-click: on its row, its crumb, or the canvas
    // itself (canvasItems); zen is the canvas's own toolbar's. Here, only what makes one.
    $("actions").replaceChildren(sideToggle(side, TREE_KEY, "tree", [inside]), " ", inside, recentButton());
    status("");
    // What is on show, for "what is current" (desktop_api.py).
    if (bridge) bridge.seen(JSON.stringify({ canvas: node ? { id: canvas.viewing, title: node.title, trail: trail.map((t) => t.title) } : null }));
  }

  /*
   * Hide or show the side column — the canvas tree, the writing list —
   * remembered for each. The calendar's button (icons.js), lit while it shows.
   */
  function sideToggle(pane, key, noun, along = []) {
    const shown = () => { try { return localStorage.getItem(key) !== "off"; } catch { return true; } };
    // What goes with the side column (its own buttons) comes and goes with it.
    const follow = () => { for (const e of [pane, ...along]) e.classList.toggle("hidden", !shown()); };
    follow();
    const button = el("button", { class: "icon-btn side-toggle" });
    button.innerHTML = Icons.sideList();
    const label = () => { button.title = `${shown() ? "Hide" : "Show"} the ${noun}`; button.classList.toggle("on", shown()); };
    button.addEventListener("click", () => {
      try { localStorage.setItem(key, shown() ? "off" : "on"); } catch { /* fine */ }
      follow();
      label();
    });
    label();
    return button;
  }

  function view(id) {
    canvas.viewing = id;
    loadCanvas();
  }

  /*
   * Where a list was scrolled, kept across its being drawn again. Choosing a
   * page or a canvas draws the whole tree afresh, and a new one starts at the
   * top: a page chosen far down Home's list sent the list back up past it.
   * Kept only for the same list (`key`: the drawer, the tab, the project).
   */
  function scrolledTo(key) {
    const t = $("body").querySelector(".tree");
    return t && t.dataset.list === key ? t.scrollTop : 0;
  }
  function scrollBack(tree, key, top) {
    tree.dataset.list = key;
    if (top) tree.scrollTop = top;
  }

  // The canvas's own theme follows the drawer's: mode, accent and typeface. The mode is told (protocol.ts, ToCanvas);
  // the canvas decides what it wears (mode.ts), since it may have a mode of its own.
  function shareTheme(frame) {
    try {
      const mine = document.documentElement;
      const theirs = frame.contentDocument.documentElement;
      if (frame.contentWindow) frame.contentWindow.postMessage({ talaris: "mode", mode: mine.dataset.mode === "light" ? "light" : "dark" }, "*");
      for (const v of ["--accent", "--accent-wash", "--font"]) {
        const value = mine.style.getPropertyValue(v);
        if (value) theirs.style.setProperty(v, value);
      }
      // The drawer's opacity, so the canvas's paper is as see-through as its frame.
      theirs.style.setProperty("--alpha", document.body.style.getPropertyValue("--paper-alpha") || "100%");
      // Settings' canvas size: the type in notes and shapes.
      theirs.style.setProperty("--type-scale", document.body.style.getPropertyValue("--type-scale") || "1");
    } catch { /* not loaded yet */ }
  }

  // What the canvas says (packages/canvas/src/protocol.ts, ToDrawer), by name: every message is {talaris: <name>, ...}.
  // A message added there is handled here.
  const fromCanvas = {
    "open-url": (m) => { if (/^https?:/.test(m.url || "")) bridge && bridge.openUrl(m.url); },
    // A mention clicked in a canvas note: the peek opens over the panel. A card's double-click (open-entity) too: a page
    // or a canvas opens where it is, anything else peeks. A card sends both, one after the other: the second is the same.
    "peek": (m) => openedFromCanvas(m.id),
    "open-entity": (m) => openedFromCanvas(m.id),
    "status": (m) => status(String(m.text || "")),
    // A canvas script's `notify` and `play sound` (packages/canvas/src/scripts.ts).
    "notify": (m) => { if (bridge && bridge.notifyText) bridge.notifyText(String(m.text || "")); },
    "sound": (m) => { if (bridge && bridge.playSound) bridge.playSound(String(m.sound || "")); },
    "exported": (m) => {
      // Where it went, said once, and a click away from opening.
      const full = `${m.folder}/${m.path}`;
      $("status").replaceChildren(el("span", { class: "exported", title: "Open it", onclick: () => bridge && bridge.openPath(full) },
        `SAVED TO ${String(m.path).toUpperCase()} — OPEN ↗`));
    },
    "this-canvas": (m) => {
      // The canvas's own right-click (CanvasView): what its row's would do, at the point it was asked.
      if (!canvas.onShow) return;
      const f = document.querySelector(".canvas-frame"), r = f ? f.getBoundingClientRect() : { left: 0, top: 0 };
      const at = { x: r.left + (Number(m.x) || 0), y: r.top + (Number(m.y) || 0) };
      const item = canvasItems(canvas.onShow, at).find((it) => it !== "sep" && it.key === m.act);
      if (item) item.act();
    },
    "zen": (m) => zen(m.leave ? false : !document.body.hasAttribute("data-zen")),
    "open-canvas": async (m) => {
      if (m.project && m.project !== here().id) {
        // Another project's canvas (a prototype's, a link's): looked through, the workspace left as it is.
        const whose = (await core("GET", "/projects").catch(() => [])).find((p) => p.id === m.project);
        if (!whose) { status("That canvas's project isn't here"); return; }
        browsing = whose.id === state.project.id ? null : { id: whose.id, code: whose.code || "", name: whose.name, home: Boolean(whose.home) };
        canvas.tree = null;
        $("where").replaceChildren(...heading());
      }
      view(m.canvas);
    },
  };
  function openedFromCanvas(id) {
    if (typeof id !== "string") return;
    const now = Date.now();
    if (lastOpened.id !== id || now - lastOpened.at > 500) TalarisMentions(core).open(id);
    lastOpened = { id, at: now };
  }
  addEventListener("message", (e) => {
    const frame = document.querySelector(".canvas-frame");
    // Only the canvas's: a message from any other window is not this protocol's.
    if (!frame || e.source !== frame.contentWindow || !e.data || typeof e.data.talaris !== "string") return;
    const act = fromCanvas[e.data.talaris];
    if (act) act(e.data);
  });
  /** A message to the canvas (protocol.ts, ToCanvas), if one is showing. */
  function tellCanvas(m) {
    const frame = document.querySelector(".canvas-frame");
    if (frame && frame.contentWindow) frame.contentWindow.postMessage(m, "*");
  }

  // A new name for a canvas, the top one too; its cards everywhere follow (the core).
  function renameCanvas(node) {
    askName(`Rename “${node.title}”`, node.title, async (title) => {
      await core("PUT", `/projects/${here().id}/canvases/${node.id}/title`, { title });
      loadCanvas();
    });
  }

  function deleteCanvas(node, parent, askFirst = false) {
    const pid = here().id;
    const later = (all) => {
      canvas.viewing = parent ? parent.id : null;
      goLater(`canvas:${node.id}`, `${node.title || "The canvas"}${all ? " and what is inside it" : ""} deleted`,
        () => core("DELETE", `/projects/${pid}/canvases/${node.id}${all ? "?all=1" : ""}`), () => loadCanvas());
    };
    // Asked already, by the button's second press; something inside it is asked again here, saying what else goes.
    core("GET", `/projects/${pid}/canvases/${node.id}/below`).then(async ({ count }) => {
      if (!count) {
        if (askFirst) confirmDelete(`Delete “${node.title}”?`, "A copy is kept in its versions.", async () => later(false));
        else later(false);
        return;
      }
      confirmDelete(`Delete everything inside “${node.title}” too?`,
        `${count === 1 ? "1 canvas is" : `${count} canvases are`} inside it, and ${count === 1 ? "it goes" : "they all go"} with it. A copy of each is kept in its versions.`,
        async () => later(true), `Delete all ${count + 1}`);
    }).catch((e) => status(e.message, true));
  }

  /** A new canvas: inside one (a card on it, opened there), or, none given, at the top level, opened. */
  async function newCanvas(inside = null) {
    // Named for when it was made, until it is renamed.
    let made;
    try { made = await core("POST", `/projects/${here().id}/canvases/${inside || "root"}/children`, { title: "" }); }
    catch (e) { status(String(e.message || e), true); return; }
    if (inside) {
      const shut = shutSet(CANVAS_SHUT);
      shut.delete(inside);
      try { localStorage.setItem(CANVAS_SHUT, JSON.stringify([...shut])); } catch { /* fine */ }
    } else if (made && made.canvas) canvas.viewing = made.canvas.id;
    // The new card lands on the canvas on show, so reload it.
    loadCanvas();
  }

  // ---------------------------------------------------------------- writing

  /*
   * Three ways to look at a page, remembered per viewer:
   *
   * - **Live** — every block rendered except the one the caret is in, which shows
   *   its own Markdown. Talaria's editor, Obsidian's idea. The default.
   * - **Raw** — the whole file as text.
   * - **Preview** — rendered, to read.
   *
   * The text is the same in all three, and the file round-trips byte for byte:
   * the live editor rejoins its blocks exactly as they were cut.
   */
  const WRITING_SHUT = "talaris.writing.shut";
  const MODE_KEY = "talaris.writing.mode";
  // The Notes drawer's own: the page open and its words, the editor, and what waits to be saved.
  const writing = {
    open: null,       // path of the page being edited
    text: "",         // its Markdown, as the page holds it now
    saveTimer: null,  // a save waiting for a pause in typing
    saving: Promise.resolve(), // the saves sent, one after another (save)
    editor: null,     // the one editor, kept across Live and Raw
    edits: 0,         // changes made here, counted: a page read while one was made keeps it (loadWriting)
    seq: 0,           // which load is the latest (loadWriting)
    paperOf: null,    // the page whose paper is on show
    listStale: null,  // the list waiting to be drawn again once a renamed page is let go of (followRename)
    // Live, Raw or Preview, remembered per viewer as it is set.
    _mode: (() => { try { return localStorage.getItem(MODE_KEY) || "live"; } catch { return "live"; } })(),
    get mode() { return this._mode; },
    set mode(m) { this._mode = m; try { localStorage.setItem(MODE_KEY, m); } catch { /* fine */ } },
    /** The editor put away: the next drawing makes a new one. */
    dropEditor() { if (this.editor) { this.editor.destroy(); this.editor = null; } },
    /** The page open is `path`, or beneath it. */
    under(path) { return !!this.open && (this.open === path || this.open.startsWith(`${path}/`)); },
    /** A page moved from `from` to `to`: the page open follows it, if it is that one or beneath it. */
    moved(from, to) {
      if (!this.under(from)) return;
      this.dropEditor();
      this.open = to + this.open.slice(from.length);
    },
  };
  // The editor is CodeMirror 6 with live preview, built from packages/editor; loaded once, when first wanted.
  const editorModules = (() => {
    let modules = null;
    return () => (modules ??= Promise.all([import("./editor.js"), import("./markdown.js")])
      .then(([ed, md]) => ({ createEditor: ed.createEditor, render: md.render })));
  })();

  // The files a page links (`talaris:file` chips), listed under it to open.
  const FILE_LINK = () => /\[([^\]\n]*)\]\(talaris-file:([^)\s]+)\)/g;
  function drawPageFiles() {
    const box = $("pageFiles");
    if (!box) return;
    const seen = new Map();
    for (const m of (writing.open ? writing.text : "").matchAll(FILE_LINK())) {
      const path = decodeURI(m[2]).replace(/%28/g, "(").replace(/%29/g, ")");
      if (!seen.has(path)) seen.set(path, m[1] || path.split("/").pop());
    }
    box.replaceChildren(...(seen.size ? [el("span", { class: "label" }, `FILES · ${seen.size}`),
      ...[...seen].map(([path, name]) => el("button", { class: "chip", title: path, onclick: () => bridge && bridge.openProjectFile(wpid(), path) }, name))] : []));
  }

  function changed(next) {
    writing.edits++;
    writing.wrote = { page: writing.open, at: Passage.where(writing.text || "", next) };
    writing.text = next;
    // The page's map, drawn again on a pause (drawEditor).
    clearTimeout(changed.mapTimer);
    changed.mapTimer = setTimeout(() => pageMap.draw(), 300);
    drawPageFiles();
    zenBar();
    clearTimeout(writing.saveTimer);
    status("Editing");
    writing.saveTimer = setTimeout(save, 600);
  }

  async function drawEditor() {
    const host = $("editorHost");
    if (!host) return;
    host.dataset.mode = writing.mode;
    for (const b of document.querySelectorAll("#modes button")) b.classList.toggle("on", b.dataset.mode === writing.mode);
    if (!writing.open) { host.replaceChildren(Kit.empty("Pick a page, or make one")); return; }
    const { createEditor, render } = await editorModules();
    if (writing.mode === "preview") {
      writing.dropEditor();
      const view = el("div", { class: "preview" });
      view.append(writing.text.trim() ? render(writing.text) : Kit.empty("Nothing written yet"));
      TalarisFiles.show(view, window.talarisFileDefaults);
      // Each set in under its heading, as the editor draws it (packages/editor, outline.ts).
      const over = [];
      for (const part of view.children) {
        const level = Number(part.dataset.level || 0);
        if (level) while (over.length && over[over.length - 1] >= level) over.pop();
        if (over.length) part.classList.add(`in-${Math.min(5, over.length)}`);
        if (level) over.push(level);
      }
      // Ticking a box in Preview writes `[ ]` ↔ `[x]` on its line and nothing else.
      for (const box of view.querySelectorAll('input[type="checkbox"]')) {
        box.disabled = false;
        box.addEventListener("change", () => {
          const lines = writing.text.split("\n");
          const at = Number(box.dataset.line);
          lines[at] = lines[at].replace(/\[([ xX])\]/, box.checked ? "[x]" : "[ ]");
          changed(lines.join("\n"));
          drawEditor();
        });
      }
      host.replaceChildren(view);
      return;
    }
    // Live and Raw are the same editor with the preview on or off, so switching
    // between them keeps the cursor and the undo history.
    if (writing.editor && host.contains(document.querySelector(".cm-editor"))) {
      writing.editor.setLive(writing.mode === "live");
    } else {
      if (writing.editor) writing.editor.destroy();
      host.replaceChildren();
      writing.editor = createEditor(host, writing.text, {
        live: writing.mode === "live",
        outline: true,
        onChange: changed,
        onOpenUrl: (url) => bridge && bridge.openUrl(url),
        // @ names anything; a mention clicked opens it, or peeks at it (mentions.js, peek.js).
        // `#` offers tags here: a writing page takes each `#word` as a tag when saved (core, tags.ts).
        mentions: TalarisMentions(core, null, { tags: true }),
        // A file dropped or pasted is kept in the project and linked (files.js).
        files: window.talarisFileDefaults,
        // Misspelled words underlined by the editor, from the desktop's checker (spelling.py), so a word added or
        // ignored loses its line at once; the web app, with no checker, keeps the browser's own.
        spelling: bridge && typeof bridge.spellCheck === "function" ? { check: spellCheck } : undefined,
      });
      if (typewriterOn() && writing.editor.setTypewriter) writing.editor.setTypewriter(true);
    }
    if (writing.paperOf !== writing.open) paperFor(writing.open);
    drawPageFiles();
    writing.editor.focus();
    // Opened to a section (a meeting's, from its event): there, once the page is in.
    if (writing.reveal && writing.editor.reveal) { writing.editor.reveal(writing.reveal); writing.reveal = null; }
    pageMap.draw();
  }

  // ---------------------------------------------------------------- the page's map
  //
  // The page in small, inside the writing at its upper right (as the canvas has its map, lower left): each line a bar as
  // long as it is, a heading in the accent, and the part on screen as a frame. A press or a drag on it scrolls there. Its ×
  // closes it to a Map button in the same corner, as each machine likes it.
  const pageMap = (() => {
    const KEPT = "talaris-page-map";
    let shown = (() => { try { return localStorage.getItem(KEPT) !== "closed"; } catch { return true; } })();
    // In zen, its own: closed unless opened there (zen's corner button, #zenMap).
    const KEPT_ZEN = "talaris-page-map-zen";
    let zenOpen = (() => { try { return localStorage.getItem(KEPT_ZEN) === "open"; } catch { return false; } })();
    const inZen = () => document.body.hasAttribute("data-zen");
    const isOpen = () => (inZen() ? zenOpen : shown);
    let box = null, opener = null, canvas = null, frame = null, scroller = null, lines = [], drawn = { rows: 0, row: 1 };
    const MAX_H = 690, W = 210;
    const scrollerOf = () => {
      const host = $("editorHost");
      if (!host) return null;
      const cm = host.querySelector(".cm-scroller");
      // Whichever of the two scrolls: the editor's own scroller, or the box it sits in.
      return cm && cm.scrollHeight > cm.clientHeight + 1 ? cm : host;
    };
    const build = () => {
      const host = $("editorHost");
      if (!host) return false;
      if (box && box.isConnected && box.parentElement === host) return true;
      box = el("div", { class: "page-map" });
      canvas = document.createElement("canvas");
      frame = el("div", { class: "page-map-frame" });
      const shut = el("button", { class: "page-map-close", title: "Hide the map", onclick: (e) => { e.stopPropagation(); set(false); } });
      shut.innerHTML = Icons.close();
      box.append(el("div", { class: "page-map-inner" }, canvas, frame), shut);
      // Closed, the map is a button in its corner: Icons' map, drawn as the canvas's is.
      opener = el("button", { class: "page-map-open", title: "Show the map", onclick: () => set(true) });
      opener.innerHTML = Icons.map();
      host.append(box, opener);
      let dragging = false;
      const go = (e) => {
        const r = canvas.getBoundingClientRect();
        const row = Math.max(0, Math.min(drawn.rows - 1, (e.clientY - r.top) / drawn.row));
        const sc = scrollerOf();
        if (!sc) return;
        // The line pressed brought to the middle of what is shown.
        sc.scrollTop = (row / Math.max(1, drawn.rows)) * sc.scrollHeight - sc.clientHeight / 2;
      };
      const stop = () => { dragging = false; box.classList.remove("dragging"); };
      box.addEventListener("pointerdown", (e) => { if (e.target.closest("button")) return; dragging = true; box.classList.add("dragging"); box.setPointerCapture(e.pointerId); go(e); e.preventDefault(); e.stopPropagation(); });
      box.addEventListener("pointermove", (e) => { if (dragging) go(e); });
      box.addEventListener("pointerup", stop);
      box.addEventListener("pointercancel", stop);
      return true;
    };
    const set = (on) => {
      if (inZen()) zenOpen = on; else shown = on;
      try { localStorage.setItem(inZen() ? KEPT_ZEN : KEPT, on ? "open" : "closed"); } catch { /* fine */ }
      draw();
    };
    const place = () => {
      if (!box || !scroller) return;
      const sh = scroller.scrollHeight || 1;
      frame.style.top = `${(scroller.scrollTop / sh) * drawn.rows * drawn.row}px`;
      frame.style.height = `${Math.max(6, (scroller.clientHeight / sh) * drawn.rows * drawn.row)}px`;
    };
    function draw() {
      const writingOn = state.drawer === "writing" && !!$("editorHost") && writing.mode !== "preview";
      if (!build()) return;
      box.hidden = !writingOn || !isOpen();
      opener.hidden = !writingOn || isOpen();
      $("zenMap").classList.toggle("on", zenOpen);
      box.parentElement.classList.toggle("mapped", !box.hidden);
      box.parentElement.classList.toggle("map-shut", !opener.hidden);
      if (box.hidden) return;
      lines = String(writing.text || "").split("\n");
      const row = Math.max(1, Math.min(3, MAX_H / Math.max(1, lines.length)));
      const h = Math.max(20, Math.ceil(lines.length * row));
      drawn = { rows: lines.length, row };
      const dpr = window.devicePixelRatio || 1;
      canvas.width = W * dpr; canvas.height = h * dpr;
      canvas.style.width = `${W}px`; canvas.style.height = `${h}px`;
      const g = canvas.getContext("2d");
      g.scale(dpr, dpr);
      const css = getComputedStyle(document.documentElement);
      const ink = css.getPropertyValue("--muted").trim() || "#888"; // look: only if the token cannot be read
      const accent = css.getPropertyValue("--accent").trim() || "#c98a5b"; // look: only if the token cannot be read
      lines.forEach((line, i) => {
        const t = line.replace(/\t/g, "  ");
        const indent = t.length - t.trimStart().length;
        const len = t.trim().length;
        if (!len) return;
        const head = /^#{1,6}\s/.test(t.trim());
        g.fillStyle = head ? accent : ink;
        g.globalAlpha = head ? 0.95 : 0.55;
        g.fillRect(Math.min(W - 4, indent * 0.9), i * row, Math.max(2, Math.min(W - indent * 0.9, len * 0.9)), Math.max(1, row - (row > 1.5 ? 0.6 : 0)));
      });
      const sc = scrollerOf();
      if (sc !== scroller) {
        if (scroller) scroller.removeEventListener("scroll", place);
        scroller = sc;
        if (scroller) scroller.addEventListener("scroll", place, { passive: true });
      }
      place();
    }
    addEventListener("resize", () => draw());
    return { draw, toggle: () => set(!isOpen()), get open() { return isOpen(); } };
  })();

  function setMode(next) {
    writing.mode = next;
    drawEditor();
  }

  // ---------------------------------------------------------------- daily

  /*
   * Daily notes: pages at `Daily/<date>`, opened from a month calendar. A day is
   * a note once something is written in it, so opening a day makes no file.
   * Each day with a note shows how many words it holds — a number, not a dot,
   * because a number says something.
   */
  const DAILY = "Daily";

  /*
   * Two sets of notes, chosen from the menu in the header (DESIGN, Writing):
   *   Dailies       — Home's daily notes, the only ones there are, the menu's
   *                   first: the same from any project, named "Dailies" in the
   *                   header, so a day written there is not taken for this
   *                   project's;
   *   a project     — its pages (the project shown, or another looked through).
   *                   Home's are the pages of no other project, kept in
   *                   Home/Writing/Pages, and in Hermes Notes as its notes.
   * A note moves between projects, Home too; a daily note stays where it is.
   * Which was last chosen is this page's to keep.
   */
  const PAGES = "Pages";
  const SCOPE_KEY = "talaris.writing.scope";
  // On a phone, Notes opens on today's daily page (WEB.md, *What it shows*): what is written away from the desk.
  const PHONE_NOTES = !!(window.TALARIS_WEB && window.TALARIS_WEB.page === "notes" && matchMedia("(max-width: 760px)").matches);
  const openIn = { project: new Map() }; // the page last open in each project
  const wpid = () => (daily.scope === "daily" ? daily.homeId : here().id);
  const inHome = () => Boolean(here().home);
  async function setScope(next) {
    if (next === daily.scope) return;
    if (writing.saveTimer) { clearTimeout(writing.saveTimer); await save(); }
    writing.dropEditor();
    if (daily.scope === "project") openIn.project.set(here().id, writing.open);
    daily.scope = next;
    $("where").replaceChildren(...heading());
    writing.open = daily.scope === "daily" ? `${DAILY}/${today()}` : openIn.project.get(here().id) ?? null;
    if (daily.scope === "daily") daily.month = today().slice(0, 7);
    loadWriting();
  }
  const pad = (n) => String(n).padStart(2, "0");
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = () => iso(new Date());
  // Which set is shown, and the daily pages' own: Home (whose they are), the month the calendar shows, and whether the
  // dailies are what is shown.
  const daily = {
    // "daily" or "project", remembered as it is set.
    _scope: (() => { if (PHONE_NOTES) return "daily"; try { return localStorage.getItem(SCOPE_KEY) === "daily" ? "daily" : "project"; } catch { return "project"; } })(),
    get scope() { return this._scope; },
    set scope(v) { this._scope = v; try { localStorage.setItem(SCOPE_KEY, v); } catch { /* fine */ } },
    homeId: "",
    month: today().slice(0, 7),
    on: false,
  };
  const isDaily = (path) => path && path.startsWith(`${DAILY}/`);

  function step(date, days) {
    const [y, m, d] = date.split("-").map(Number);
    return iso(new Date(y, m - 1, d + days));
  }

  // The calendar redrawn where it is (a month turned, a day saved), built first and swapped in whole.
  async function drawCalendar() {
    const host = $("calendar");
    if (!host) return;
    const node = await calendarNode();
    if ($("calendar") === host) host.replaceWith(node);
  }
  // A measure said or taken back on the day's gut check: its mark on the calendar comes or goes.
  document.addEventListener("gut-said", () => drawCalendar());

  /**
   * The daily calendar, built whole before it is shown: drawn into an empty
   * place after the drawer was, it flashed blank on every day picked.
   */
  async function calendarNode() {
    const { enabled, days } = await core("GET", `/projects/${wpid()}/daily?month=${daily.month}`);
    daily.on = enabled;
    const words = new Map(days.map((d) => [d.date, d.words]));
    const [y, m] = daily.month.split("-").map(Number);
    // The gut check's measures still to say (gutcheck.js), on today and the days before it, back to the first day any
    // was said: never on a day to come, nor before the measures were kept at all.
    const unsaid = new Map();
    if (`${daily.month}-01` <= today()) {
      try {
        const gut = await core("GET", `/gut?from=2000-01-01&to=${today()}`);
        const first = Object.keys(gut).sort()[0];
        const ROWS = { outcome: "Win/loss", energy: "Energy", mood: "Mood", effort: "Effort" };
        for (let day = 1, n = new Date(y, m, 0).getDate(); first && day <= n; day++) {
          const date = `${daily.month}-${pad(day)}`;
          if (date < first || date > today()) continue;
          const left = Object.entries(ROWS).filter(([k]) => gut[date]?.[k] == null).map(([, name]) => name);
          if (left.length) unsaid.set(date, left);
        }
      } catch { /* no marks */ }
    }
    const first = new Date(y, m - 1, 1);
    const count = new Date(y, m, 0).getDate();
    const name = Kit.month(first);
    const openDate = isDaily(writing.open) ? writing.open.slice(DAILY.length + 1) : null;
    const month = (delta) => () => {
      const d = new Date(y, m - 1 + delta, 1);
      daily.month = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
      drawCalendar();
    };
    const grid = el("div", { class: "cal-grid" });
    for (const w of Kit.weekLetters()) grid.append(el("span", { class: "cal-head" }, w));
    for (let i = 0; i < Kit.weekDay(first); i++) grid.append(el("span"));
    for (let day = 1; day <= count; day++) {
      const date = `${daily.month}-${pad(day)}`;
      const n = words.get(date);
      const left = unsaid.get(date);
      const cls = ["cal-day", n ? "has" : "", date === today() ? "today-ring" : "", date === openDate ? "on" : "", left ? "unsaid" : ""].filter(Boolean).join(" ");
      const title = [n ? `${n} words` : "", left ? `Measures to fill: ${left.join(", ")}` : ""].filter(Boolean).join("\n");
      grid.append(el("button", { class: cls, title, onclick: () => edit(`${DAILY}/${date}`) },
        el("span", {}, String(day)), el("small", {}, n ? String(n) : ""), left ? el("i", { class: "cal-unsaid" }) : ""));
    }
    return el("div", { class: "calendar", id: "calendar" },
      el("div", { class: "cal-bar" },
        el("span", { class: "label" }, "DAILY"),
        el("span", { class: "cal-nav" },
          iconBtn(Icons.prev(), "Previous day", () => edit(`${DAILY}/${step(openDate ?? today(), -1)}`)),
          iconBtn(Icons.today(), "Today", () => { daily.month = today().slice(0, 7); edit(`${DAILY}/${today()}`); }),
          iconBtn(Icons.next(), "Next day", () => edit(`${DAILY}/${step(openDate ?? today(), 1)}`)))),
      el("div", { class: "cal-month" },
        iconBtn(Icons.prev(), "Previous month", month(-1)), el("span", { class: "label" }, name.toUpperCase()),
        iconBtn(Icons.next(), "Next month", month(1))),
      grid);
  }

  /** A daily page's days, back and forward, beside its name: the month calendar's are in the list, which a phone and a tucked list hide. */
  function dayNav() {
    if (daily.scope !== "daily" || !isDaily(writing.open)) return "";
    const open = writing.open.slice(DAILY.length + 1), by = (n) => {
      const [y, m, d] = open.split("-").map(Number), to = new Date(y, m - 1, d + n);
      return `${DAILY}/${to.getFullYear()}-${pad(to.getMonth() + 1)}-${pad(to.getDate())}`;
    };
    const now = iconBtn(Icons.today(), "Today", () => edit(`${DAILY}/${today()}`));
    now.disabled = open === today();
    return el("span", { class: "day-nav" }, iconBtn(Icons.prev(), "Previous day", () => edit(by(-1))), now, iconBtn(Icons.next(), "Next day", () => edit(by(1))));
  }

  function pageHeading() {
    if (!writing.open) return "";
    if (daily.scope === "daily" && isDaily(writing.open)) {
      const [y, m, d] = writing.open.slice(DAILY.length + 1).split("-").map(Number);
      // Said for what it is, the day's own page: "Daily page for Sunday, October 25, 2026" — and, away from Home, whose.
      // In capitals by its style (.label), not its words: a phone's sentence case is the same words (web.css).
      return `Daily page for ${Kit.fullDay(new Date(y, m - 1, d))}${inHome() ? "" : " · in Home"}`;
    }
    return (inHome() && writing.open.startsWith(`${PAGES}/`) ? writing.open.slice(PAGES.length + 1) : writing.open).split("/").join(" / ");
  }

  // Which load is the latest (writing.seq): one overtaken (days clicked quickly) draws nothing, so the day last picked is
  // the one shown.
  async function loadWriting() {
    const mine = ++writing.seq;
    // Counted from the start: a file's link put in while the list below is asked for (coming back from the file
    // chooser draws the page again) is as new as one put in while the page itself is read.
    const editsAtStart = writing.edits;
    // Words not yet saved (a change waits a moment: typing, a file's link just put in) are saved before the page is read
    // again — it is drawn again from what is kept, whenever the drawer is told anything, and would otherwise lose them.
    if (writing.saveTimer) { clearTimeout(writing.saveTimer); await save(); }
    if (!daily.homeId) daily.homeId = ((await core("GET", "/projects")).find((p) => p.home) || {}).id || "";
    daily.on = daily.scope === "daily";
    if (daily.on && !isDaily(writing.open)) writing.open = `${DAILY}/${today()}`;
    if (daily.on && isDaily(writing.open)) daily.month = writing.open.slice(DAILY.length + 1, DAILY.length + 8);
    // A tag chosen to filter by (this set of pages'): the pages carrying it, by path.
    const filterTag = daily.on ? null : tagFilter.get(wpid()) ?? null;
    const filterPaths = filterTag
      ? new Set((await core("GET", `/tags/things?tag=${encodeURIComponent(filterTag)}&kind=page`).catch(() => [])).filter((x) => x.page && x.page.project === wpid()).map((x) => x.page.path))
      : null;
    // Home's own pages hold its daily notes and its Pages too: the dailies on their tab; its Pages are its pages.
    const all = daily.on ? [] : pruned(await core("GET", `/projects/${wpid()}/pages`), (n) => goingAway.has(`page:${wpid()}/${n.path}`));
    const pages = inHome() ? [...((all.find((n) => n.path === PAGES) || {}).children || []), ...all.filter((n) => n.path !== DAILY && n.path !== PAGES)] : all;
    // Where the tree's top is: Pages, for Home.
    const root = inHome() ? PAGES : "";
    const shut = shutSet(WRITING_SHUT);
    let count = 0;
    const pid = wpid();
    const star = (n) => starButton(n.starred, async (on) => { await core("PUT", `/projects/${pid}/page/star?path=${encodeURIComponent(n.path)}`, { starred: on }); loadWriting(); });
    const kept = await core("GET", `/projects/${pid}/starred-order`).catch(() => ({ pages: [] }));
    const starredRow = (n, where) => el("div", { class: "row" + (n.path === writing.open ? " on" : ""), onclick: () => edit(n.path), ondblclick: () => renamePage(n),
      oncontextmenu: (e) => rowMenu(e, (at) => pageItems(n, at)) },
      el("span", { class: "starred-t" }, n.title, where ? el("span", { class: "where" }, where) : ""), star(n));
    const branch = (nodes, parent) => {
      const wrap = el("div");
      const shown = sorted(nodes, "writing");
      const names = shown.map((n) => n.title);
      for (const n of shown) {
        count++;
        const kids = branch(n.children, n.path);
        kids.className = "kids";
        const twist = twisty(n.path, n.children.length > 0, kids, shut, WRITING_SHUT);
        const row = el("div", { class: "row" + (n.path === writing.open ? " on" : ""), title: n.title, onclick: () => edit(n.path), ondblclick: () => renamePage(n),
          oncontextmenu: (e) => rowMenu(e, (at) => pageItems(n, at)) },
          el("span", {}, twist, n.title), star(n));
        pageDragRow(row, n, parent, names);
        wrap.append(el("div", {}, row, kids));
      }
      return wrap;
    };
    const calendar = daily.on ? await calendarNode().catch(() => el("div", { class: "calendar", id: "calendar" })) : "";
    const tree = el("div", { class: "tree" + (daily.scope === "daily" && !inHome() ? " away" : "") },
      calendar,
      !daily.on && (pages.length || filterTag) ? (() => { const head = sortButton("writing", loadWriting); head.append(tagFilterButton()); return head; })() : "",
      daily.on ? "" : starredSection(pages, "writing", (n) => n.path, kept.pages || [], starredRow,
        async (keys) => { await core("PUT", `/projects/${pid}/starred-order`, { kind: "pages", keys }); loadWriting(); }),
      daily.on ? "" : filterTag ? taggedList(pages, filterPaths)
        : pages.length ? branch(pages, root) : Kit.empty("No pages yet"));
    const modes = el("div", { class: "seg modes", id: "modes" },
      ...["live", "raw", "preview"].map((m) => el("button", { "data-mode": m, onclick: () => setMode(m) }, m.toUpperCase())));
    // Files chosen in the desktop's chooser, kept in the project, linked at the cursor:
    // a thing done to the page, so apart from the ways of seeing it.
    // Attach (attach.js): a file of this project's, found by typing; one from another project, moved here or a
    // shortcut made; or one from outside, through the desktop's chooser. Linked where the cursor is, never copied.
    const attach = el("button", { class: "icon-btn attach", title: writing.open ? "Attach a file (or drop one in)" : "Open a page first", onclick: (e) => {
      if (!writing.open) return;
      const pageProject = wpid(), page = writing.open;
      Attach.open(e.currentTarget, {
        api: core,
        project: pageProject,
        pick: (file) => linkFiles(pageProject, page, [Attach.pageLink(file, pageProject)]),
        outside: () => {
          if (window.TALARIS_WEB) TalarisFiles.choose("", (files) => keepHere(files, pageProject, page));
          else if (bridge) bridge.attachToProject(pageProject, PAGE_ID);
        },
      });
    } });
    attach.innerHTML = Icons.clip();
    // A picture, as the canvas's own tool has it: from the clipboard, or a file. Shown where it lands (editor, pictures.ts).
    const picture = el("button", { class: "icon-btn attach", title: writing.open ? "A picture, from the clipboard or a file" : "Open a page first", onclick: (e) => {
      e.stopPropagation();
      const pageProject = wpid(), page = writing.open;
      Kit.menu(e.currentTarget, [
        { label: "From clipboard", act: async () => {
          try {
            const file = await TalarisFiles.fromClipboard();
            if (file) await keepHere([file], pageProject, page); else status("No picture on the clipboard");
          } catch { status("The browser did not let the clipboard be read", true); }
        } },
        { label: "From file…", act: () => {
          if (window.TALARIS_WEB) TalarisFiles.choose("image/*", (files) => keepHere(files, pageProject, page));
          else if (bridge) bridge.attachToProject(pageProject, `picture:${PAGE_ID}`);
        } },
      ]);
    } });
    picture.innerHTML = Icons.picture();
    // Both are a page's: with none open they are shown dimmed, as zen is, and say why.
    if (!writing.open) { attach.disabled = true; picture.disabled = true; }
    const pane = el("div", { class: "pane" },
      el("div", { class: "pane-bar" }, dayNav(), el("span", { class: "label", id: "heading", oncontextmenu: (e) => { if (writing.open) rowMenu(e, (at) => pageItems({ path: writing.open, title: writing.open.split("/").pop() }, at)); } }, pageHeading()), el("span", { class: "spacer" }), attach, picture,
        // Zen is a page's: with none open it is shown dimmed, and says why.
        (() => { const b = el("button", { class: "icon-btn tw-btn" + (typewriterOn() ? " on" : ""), title: writing.open ? "Typewriter: the line you are on kept in the middle, the rest dimmed" : "Open a page first", onclick: () => setTypewriter(!typewriterOn()) });
          b.innerHTML = Icons.typewriter();
          if (!writing.open) b.disabled = true; return b; })(),
        (() => { const b = el("button", { class: "icon-btn", title: writing.open ? "Zen — just the page, full screen (F11; Esc to leave)" : "Open a page first", onclick: () => zen(true) });
          b.innerHTML = Icons.zen();
          if (!writing.open) b.disabled = true; return b; })(), modes),
      // A daily page's gut check (gutcheck.js): how the day went, said without making the page.
      el("div", { id: "gutHost", hidden: true }),
      el("div", { class: "editor", id: "editorHost" }),
      el("div", { class: "page-files", id: "pageFiles" }),
      el("div", { class: "page-tags", id: "pageTags" }));
    const listKey = `writing:${daily.scope}:${pid}`, top = scrolledTo(listKey);
    // The page's words, read before the drawer is swapped, so the editor is drawn at once and never shows empty first.
    const reading = writing.open;
    // What waits to be saved is saved before the page is read, so what is read has it.
    if (writing.saveTimer) { clearTimeout(writing.saveTimer); await save(); }
    let words = writing.open ? await core("GET", `/projects/${wpid()}/page?path=${encodeURIComponent(writing.open)}`).catch(() => "") : "";
    if (mine !== writing.seq) return;
    // Changed here since this began (a file's link put in, a word typed): what is here is newer than what came.
    if (writing.open && writing.open === reading && writing.edits !== editsAtStart) words = writing.text;
    // More… from the Recent menu: what is recent, in place of the list, until it is closed.
    const side = recentShown ? await recentPane() : tree;
    if (mine !== writing.seq) return;
    $("body").replaceChildren(side, pane);
    if (side === tree) scrollBack(tree, listKey, top);
    if (typeof GutCheck !== "undefined" && daily.scope === "daily" && isDaily(writing.open)) { $("gutHost").hidden = false; GutCheck.draw($("gutHost"), writing.open.slice(DAILY.length + 1), core); }
    $("count").textContent = daily.scope === "daily" ? "HOME · DAILY" : `${here().code} · ${count} PAGE${count === 1 ? "" : "S"}`;
    const actions = [sideToggle(side, LIST_KEY, "list")];
    if (!daily.on) { const nb = iconBtn(Icons.newPage(), "New page", () => newPage(inHome() ? PAGES : null)); nb.id = "new-page"; actions.push(" ", nb); }
    actions.push(recentButton());
    // What plugins put on Home's pages (Sync all notes) and on one of them (Sync now): peek.js, as People's and Tasks' are.
    if (daily.scope === "project" && inHome() && window.Peek) {
      actions.push(" ", Peek.actionButtons("notes", null, core, ""));
      if (writing.open) actions.push(" ", Peek.actionButtons("note", `${daily.homeId}/${writing.open}`, core, ""));
    }
    // And on the daily notes as a whole (Sync all with Hermes Notes).
    if (daily.scope === "daily" && window.Peek) actions.push(" ", Peek.actionButtons("daily", null, core, ""));
    // Drafts from listening on this day, unreviewed: a badge saying so, which opens the review (listen.py). Nothing of
    // them is on the page until approved there.
    if (daily.on && isDaily(writing.open)) {
      const badge = el("span", { class: "listen-badge" });
      actions.push(" ", badge);
      const day = writing.open.slice(DAILY.length + 1);
      core("GET", `/listenings?day=${day}`).then((list) => {
        if (!Array.isArray(list) || !list.length) return;
        badge.replaceChildren(el("button", { class: "t-btn small", title: "Made by AI listening, and may not be accurate. Review to approve or discard.",
          onclick: () => bridge && bridge.openListening(list.length === 1 ? list[0].id : "") },
          `${list.length} unreviewed from listening`));
      }).catch(() => {});
    }
    // What is done to a page (rename, move, its projects, Glance, delete) is its right-click: on its row, its heading, or
    // in its words (pageItems).
    $("actions").replaceChildren(...actions);
    // A day with no note yet reads as empty; the file appears when you write.
    if (writing.open) writing.text = words;
    if (bridge) bridge.seen(JSON.stringify({ page: writing.open ? { path: writing.open } : null }));
    drawEditor();
    drawPageTags();
    zenBar();
  }

  // Changes from another machine (surface.js): the canvas or page shown read again — unless you are in the middle of
  // writing it, which the next save would merge with what came (sync-apply.ts) rather than be thrown away.
  addEventListener("talaris:synced", (e) => {
    if (state.mode === "filed") return;
    // What came (surface.js): a canvas read again only when a canvas changed — this one, or another in the tree — and a
    // page only when pages did. Read again for anything at all, a calendar's events every few minutes redrew the canvas
    // under the pen and started its undo over.
    const what = e.detail && e.detail.what;
    const came = (k) => !what || what.some((w) => w.startsWith(k));
    if (state.drawer === "canvas") { if (came("canvas:") || came("project:")) loadCanvas(); }
    else if (state.drawer === "writing" && came("page:") && !writing.saveTimer && !(writing.editor && document.activeElement && document.activeElement.closest && document.activeElement.closest(".cm-editor"))) {
      writing.dropEditor();
      loadWriting();
    }
  });

  /*
   * A page or a canvas changed from outside — by Morgan, through Talaris's MCP
   * (desktop_api.py) — while this drawer shows it: read again. A page's words
   * typed in the last moment and not yet saved give way to the change; a
   * canvas's are refused by the core as stale (`rev`) and the canvas reads
   * itself back.
   */
  window.talarisChanged = (c) => {
    if (!c) return;
    if (c.kind === "canvas" && c.project === here().id && state.drawer === "canvas" && c.where === canvas.viewing) loadCanvas();
    // A page is the set shown's: the project's, or Home's daily.
    if (c.kind === "page" && c.project === wpid() && state.drawer === "writing" && c.where === writing.open) {
      if (writing.saveTimer) { clearTimeout(writing.saveTimer); writing.saveTimer = null; }
      writing.dropEditor();
      loadWriting();
    }
  };

  async function edit(path) {
    if (writing.saveTimer) { clearTimeout(writing.saveTimer); await save(); }
    writing.dropEditor();
    writing.open = path;
    loadWriting();
  }

  /*
   * A page's paper: its own color, kept by the core beside the page (never in
   * its Markdown), or the theme's. The words take a dark or a light ink as the
   * paper is light or dark.
   */
  const PAPERS = ["#fdfaf3", "#fdf3d8", "#e7f1e4", "#e3edf5", "#f5e3e7", "#ece5f6", "#2b2a28", "#1f2a33"]; // look: a page's own paper and ink
  function wearPaper(color) {
    const s = document.body.style;
    if (!color) { s.removeProperty("--page-paper"); s.removeProperty("--page-ink"); return; }
    const n = parseInt(color.slice(1), 16);
    const light = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 140;
    s.setProperty("--page-paper", color);
    s.setProperty("--page-ink", light ? "#26241f" : "#e8e6e1"); // look: a page's own paper and ink
  }
  async function paperFor(path) {
    if (!path || state.drawer !== "writing") return;
    writing.paperOf = path;
    try {
      const look = await core("GET", `/projects/${wpid()}/page/look?path=${encodeURIComponent(path)}`);
      if (writing.paperOf === path) wearPaper(look.paper);
    } catch { wearPaper(null); }
  }
  async function setPaper(color) {
    if (!writing.open) return;
    wearPaper(color);
    try { await core("PUT", `/projects/${wpid()}/page/look?path=${encodeURIComponent(writing.open)}`, { paper: color }); }
    catch (e) { status(String(e.message || e), true); }
  }

  /*
   * A page not named by you is called by its first sentence (the core's titles.ts): a save may answer the path it has
   * now. The page open follows it, its heading and its row in the list renamed where they are — not the list drawn
   * again, which draws the editor again, and the caret with it, in the middle of a sentence. The list is drawn again
   * once the page is let go of (the editor no longer holding the caret, nothing waiting to be saved).
   */
  function followRename(was, now) {
    if (writing.open !== was) return;
    writing.open = now;
    const h = $("heading");
    if (h) h.textContent = pageHeading();
    const row = document.querySelector(".tree .row.on");
    const said = row && row.querySelector("span");
    if (said && said.lastChild && said.lastChild.nodeType === 3) said.lastChild.textContent = now.split("/").pop();
    if (row) row.title = now.split("/").pop();
    if (bridge) bridge.seen(JSON.stringify({ page: { path: writing.open } }));
    if (writing.listStale) return;
    writing.listStale = setInterval(() => {
      const typing = document.activeElement && document.activeElement.closest && document.activeElement.closest(".cm-editor");
      if (typing || writing.saveTimer || state.drawer !== "writing") return;
      clearInterval(writing.listStale);
      writing.listStale = null;
      loadWriting();
    }, 2000);
  }

  // Saves one after another: one sent while another is out would name the page as it was before that one renamed it,
  // and write a second page under the old name.
  function save() {
    writing.saveTimer = null;
    writing.saving = writing.saving.then(saveNow, saveNow);
    return writing.saving;
  }
  async function saveNow() {
    if (!writing.open) return;
    try {
      const was = writing.open;
      const r = await core("PUT", `/projects/${wpid()}/page?path=${encodeURIComponent(writing.open)}`, writing.text);
      if (r && typeof r.path === "string" && r.path !== was) followRename(was, r.path);
      status("Saved");
      if (isDaily(writing.open)) drawCalendar();
    } catch (e) {
      status("Not saved", true);
      console.error(e);
    }
  }

  async function newPage(parent) {
    // Named for when it was made, until it is renamed.
    const made = await core("POST", `/projects/${wpid()}/pages`, { parent, title: "" });
    if (parent) {
      const shut = shutSet(WRITING_SHUT);
      shut.delete(parent);
      try { localStorage.setItem(WRITING_SHUT, JSON.stringify([...shut])); } catch { /* fine */ }
    }
    edit(made.path);
  }

  // A new name for a page, where it is; the one being written follows it, and what is beneath it.
  function renamePage(n) {
    askName(`Rename “${n.title}”`, n.title, async (title) => {
      if (writing.saveTimer) { clearTimeout(writing.saveTimer); await save(); }
      const parent = n.path.includes("/") ? n.path.slice(0, n.path.lastIndexOf("/")) : null;
      const moved = await core("POST", `/projects/${wpid()}/page/move`, { path: n.path, parent, title });
      writing.moved(n.path, moved.path);
      loadWriting();
    });
  }

  // ---------------------------------------------------------------- a page's projects

  /** The projects there are, but Home and the archived, with the entities standing for them (tasks.ts, taskProjects). */
  async function projectChoices() {
    const [all, records] = await Promise.all([core("GET", "/projects"), core("GET", "/tasks/projects").catch(() => [])]);
    const entity = new Map((records || []).filter((r) => r.workspace).map((r) => [r.workspace, r.id]));
    return (all || []).filter((p) => !p.home && !p.archived).sort((a, b) => String(a.name).localeCompare(String(b.name)))
      .map((p) => ({ ...p, entity: entity.get(p.id) || null }));
  }

  /** Followed where it went: its project's writing, or Home's — looked through if not the workspace's. */
  function followTo(projectId, path, name) {
    writing.dropEditor();
    const to = projectId || daily.homeId;
    browsing = to === state.project.id ? null : { id: to, code: "", name: projectId ? name : "Home", home: !projectId };
    daily.scope = "project";
    openIn.project.set(to, path);
    writing.open = path;
    $("where").replaceChildren(...heading());
    loadWriting();
  }

  /**
   * Projects…: where the page is, one menu — Home, and every project, a dot on each it is in; one pressed is added or
   * taken off. It is always somewhere: the last one is not taken off, and Home is chosen by pressing it (which takes
   * it out of every project, to Home's pages). The project it lives in taken off moves it to the next (notes.ts,
   * setPageProjects); what it links in its project's Files go with it (pages.ts, filesMoved). Followed where it went.
   */
  async function projectsMenu(anchor, path = writing.open) {
    if (!path) return;
    const pid = wpid();
    let choices, mine;
    try { [choices, mine] = await Promise.all([projectChoices(), core("GET", `/projects/${pid}/page/projects?path=${encodeURIComponent(path)}`)]); }
    catch (e) { status(String(e.message || e), true); return; }
    const inHomeNow = !mine.length;
    const lives = mine[0] && (choices.find((p) => p.entity === mine[0]) || {}).id === pid ? mine[0] : null;
    const set = async (next, said) => {
      if (writing.saveTimer) { clearTimeout(writing.saveTimer); await save(); }
      try {
        const after = await core("PUT", `/projects/${pid}/page/projects?path=${encodeURIComponent(path)}`, { projects: next });
        status(said);
        if ((after.project !== pid || after.path !== path) && path === writing.open) {
          const went = choices.find((p) => p.id === after.project);
          followTo(went ? went.id : null, after.path, went ? went.name : "Home");
        } else loadWriting();
      } catch (e) { status(String(e.message || e), true); }
    };
    const home = { label: "Home (no project)", on: inHomeNow,
      title: inHomeNow ? "It is in Home: choose a project to move it there" : "Out of every project, to Home's pages",
      act: () => { if (!inHomeNow) set([], "Moved to Home"); } };
    const items = choices.filter((p) => p.entity).map((p) => {
      const inIt = mine.includes(p.entity);
      const last = inIt && mine.length === 1;
      return {
        label: p.entity === lives ? `${p.name} (lives here)` : p.name, on: inIt,
        title: last ? "It is always somewhere: choose another project, or Home, first" : "",
        act: () => {
          if (last) { status("It is always somewhere: choose another project, or Home, first", true); return; }
          set(inIt ? mine.filter((x) => x !== p.entity) : [...mine, p.entity],
            inIt ? (p.entity === lives ? `Taken out of ${p.name}: moved` : `Taken out of ${p.name}`) : inHomeNow ? `Moved to ${p.name}` : `Also in ${p.name}`);
        },
      };
    });
    Kit.menu(anchor, [home, "sep", ...items], { dots: true });
  }

  // ---------------------------------------------------------------- a canvas's and a page's right-click

  /** A row's right-click: its menu at the pointer, before the editor's own (which this is not). */
  function rowMenu(e, items) {
    e.preventDefault();
    e.stopPropagation();
    closeMenu();
    const at = { x: e.clientX, y: e.clientY };
    Kit.menu(at, items(at));
  }

  /** What can be done to a canvas, from its row, its crumb or itself: any canvas, at the top level or inside another. */
  function canvasItems(node, at) {
    const pid = here().id;
    const items = [
      { key: "rename", label: "Rename…", act: () => renameCanvas(node) },
      { key: "new", label: "New canvas inside", act: () => newCanvas(node.id) },
      { key: "move", label: "Move…", title: "To the top level or inside another canvas, here or in another project", act: () => moveCanvasMenu(at, node) },
    ];
    if (window.Peek && bridge && bridge.glanceAt) items.push({ key: "glance", label: "Glance", act: () => bridge.glanceAt(`canvas:${pid}/${node.id}`) });
    items.push("sep", { key: "delete", label: "Delete…", act: () => deleteCanvas(node, node.parent ? { id: node.parent } : null, true) });
    return items;
  }

  /**
   * Where a canvas can go: inside any canvas of any project but an archived one — not itself, nor one inside it. A
   * dot on where it is now; the list narrows as it is typed (Kit.menu).
   */
  async function moveCanvasMenu(at, node) {
    const pid = here().id;
    let projects, trees;
    try {
      projects = ((await core("GET", "/projects")) || []).filter((p) => !p.archived)
        .sort((a, b) => (b.home ? 1 : 0) - (a.home ? 1 : 0) || String(a.name).localeCompare(String(b.name)));
      trees = await Promise.all(projects.map((p) => core("GET", `/projects/${p.id}/canvases`).catch(() => null)));
    } catch (e) { status(String(e.message || e), true); return; }
    const items = [];
    projects.forEach((p, i) => {
      const name = p.home ? "Home" : p.name;
      const walk = (n, trail) => {
        if (p.id === pid && n.id === node.id) return;
        const now = p.id === pid && n.id === node.parent;
        items.push({ label: [name, ...trail].join(" / "), on: now,
          act: () => { if (!now) moveCanvasTo(node, p, n); } });
        for (const c of n.children || []) walk(c, [...trail, c.title]);
      };
      // Its top level first (the tree's top is the project, not a canvas: `root`), then inside each canvas.
      if (trees[i]) {
        const now = p.id === pid && !node.parent;
        items.push({ label: `${name} — top level`, on: now, act: () => { if (!now) moveCanvasTo(node, p, { id: "root", title: "the top level" }); } });
        for (const c of trees[i].children || []) walk(c, [c.title]);
      }
    });
    Kit.menu(at, items, { dots: true });
  }

  async function moveCanvasTo(node, p, target) {
    const pid = here().id;
    try { await core("POST", `/projects/${pid}/canvases/${node.id}/move`, { project: p.id, parent: target.id }); }
    catch (e) { status(String(e.message || e), true); return; }
    if (p.id !== pid) {
      // Gone from this project: the one on show, or one inside it, makes way for where it was.
      const trail = canvas.tree && canvas.viewing ? pathTo(canvas.tree, canvas.viewing) : null;
      if (trail && trail.some((t) => t.id === node.id)) canvas.viewing = node.parent || null;
      status(`Moved to ${p.home ? "Home" : p.name}`);
    } else status(target.id === "root" ? "Moved to the top level" : `Moved into ${target.title}`);
    loadCanvas();
  }

  /** What can be done to a page, from its row, its heading or its words. A daily note is neither moved nor deleted. */
  function pageItems(n, at) {
    const pid = wpid();
    const onDaily = isDaily(n.path);
    const items = onDaily ? [] : [
      { label: "Rename…", act: () => renamePage(n) },
      { label: "New page inside", act: () => newPage(n.path) },
      { label: "Move…", title: "Inside another page, or to the top", act: () => movePageMenu(at, n) },
      { label: "Projects…", title: "Where this page is: Home, or the projects it is in", act: () => projectsMenu(at, n.path) },
    ];
    if (window.Peek && bridge && bridge.glanceAt) items.push({ label: "Glance", act: () => bridge.glanceAt(`page:${pid}/${n.path}`) });
    if (!onDaily) items.push("sep", { label: "Delete…", act: () => deletePage(n.path, true) });
    return items;
  }

  /** Where a page can go in its project: the top, or inside any page but itself and those beneath it; the daily notes not. */
  async function movePageMenu(at, n) {
    let pages;
    try { pages = await core("GET", `/projects/${wpid()}/pages`); } catch (e) { status(String(e.message || e), true); return; }
    const parentNow = n.path.includes("/") ? n.path.slice(0, n.path.lastIndexOf("/")) : "";
    const items = [{ label: "Top level", on: !parentNow, act: () => { if (parentNow) movePageTo(n, null); } }];
    const walk = (nodes) => {
      for (const p of nodes || []) {
        if (p.path === n.path || isDaily(p.path) || p.path === DAILY) continue;
        items.push({ label: p.path.split("/").join(" / "), on: p.path === parentNow, act: () => { if (p.path !== parentNow) movePageTo(n, p.path); } });
        walk(p.children);
      }
    };
    walk(pages);
    Kit.menu(at, items, { dots: true });
  }

  async function movePageTo(n, parent) {
    if (writing.saveTimer) { clearTimeout(writing.saveTimer); await save(); }
    let moved;
    try { moved = await core("POST", `/projects/${wpid()}/page/move`, { path: n.path, parent }); }
    catch (e) { status(String(e.message || e), true); return; }
    writing.moved(n.path, moved.path);
    status(parent ? `Moved into ${parent.split("/").pop()}` : "Moved to the top");
    loadWriting();
  }

  /*
   * A page's row, dragged, as a canvas's is: on the middle of another page's row, it goes inside that one; on its top
   * or bottom edge, beside it — among the same page's, an order; from elsewhere, moved there and put beside it. Never
   * inside itself, or one beneath it.
   */
  function pageDragRow(row, n, parent, names) {
    const pid = wpid();
    Kit.draggable(row, { list: "writing", parent, key: n.title, path: n.path, title: n.title }, { ignore: "button, input, .tw" });
    Kit.dropZone(row, {
      accepts: (p) => p.list === "writing" && p.path && p.path !== n.path && !n.path.startsWith(`${p.path}/`),
      where: (ev, node) => Kit.halves(ev, node, true),
      drop: async (p, where) => {
        if (where === "in") {
          if (p.parent === n.path) return;
          // Opened, so the page dropped in shows where it went.
          const shut = shutSet(WRITING_SHUT);
          shut.delete(n.path);
          try { localStorage.setItem(WRITING_SHUT, JSON.stringify([...shut])); } catch { /* fine */ }
          await movePageTo({ path: p.path }, n.path);
          return;
        }
        try {
          let title = p.key;
          if (p.parent !== parent) {
            if (writing.saveTimer) { clearTimeout(writing.saveTimer); await save(); }
            const moved = await core("POST", `/projects/${pid}/page/move`, { path: p.path, parent: parent || null });
            writing.moved(p.path, moved.path);
            title = moved.path.split("/").pop();
          }
          const next = names.filter((k) => k !== title);
          next.splice(next.indexOf(n.title) + (where === "below" ? 1 : 0), 0, title);
          setSort("writing", "manual");
          await core("PUT", `/projects/${pid}/pages/order`, { parent, names: next });
        } catch (e) { status(String(e.message || e), true); }
        loadWriting();
      },
    });
  }


  /** Open on a page or a canvas, `{page|canvas, project}`: from another surface (`show`), or the Recent menu. */
  async function showTarget(target) {
    if (!(state.drawer === "canvas" ? target.canvas : target.page)) return;
    // A page asked at a section, `<page>#listening:<id>`: a meeting's, kept between its markers (the core's listen.ts).
    if (target.page && target.page.includes("#")) {
      const [page, at] = target.page.split("#");
      target = { ...target, page };
      writing.reveal = at.startsWith("listening:") ? `<!-- talaris:listening ${at.slice(10)} -->` : null;
    }
    // Opened where you are: another project's is looked through, the workspace left as it is; whatever was being
    // looked through gives way. A daily page is the same from every project.
    const onDaily = target.page && target.page.startsWith(`${DAILY}/`);
    const whose = target.project && target.project !== state.project.id && !onDaily
      ? (await core("GET", "/projects").catch(() => [])).find((p) => p.id === target.project) : null;
    browsing = whose ? { id: whose.id, code: whose.code || "", name: whose.name, home: Boolean(whose.home) } : null;
    if (state.drawer === "canvas" && target.canvas) {
      canvas.tree = null;
      canvas.viewing = target.canvas;
      if (state.mode !== "filed") loadCanvas();
    } else if (state.drawer === "writing" && target.page) {
      $("where").replaceChildren(...heading());
      const into = onDaily ? "daily" : "project";
      if (into !== daily.scope) {
        if (daily.scope === "project") openIn.project.set(here().id, writing.open);
        daily.scope = into;
        writing.dropEditor();
      }
      if (state.mode !== "filed") edit(target.page);
      else writing.open = target.page;
    }
  }

  // ---------------------------------------------------------------- recent
  //
  // What was written in last, in any project (core, recent.ts): the footer's clock opens the last five, each with
  // where it is; More… shows more of them in place of the list, until it is closed.
  let recentShown = false;
  const recentKind = () => (state.drawer === "canvas" ? "canvas" : "page");
  /** Where one is: its project, and the pages or canvases it is inside (Home's own Pages left unsaid). */
  function recentWhere(r) {
    const within = r.project.home && r.within[0] === PAGES ? r.within.slice(1) : r.within;
    return [r.project.name, ...within].join(" / ");
  }
  function openRecent(r) {
    showTarget(r.kind === "canvas" ? { canvas: r.id, project: r.project.id } : { page: r.path, project: r.project.id });
  }
  const recentOn = (r) => r.project.id === here().id && (r.kind === "canvas" ? r.id === canvas.viewing : r.path === writing.open);
  async function recentMenu(e) {
    const at = e.currentTarget;
    let got = [];
    try { got = await core("GET", `/recent?kind=${recentKind()}&limit=5`); } catch (err) { status(String(err.message || err), true); return; }
    const items = got.map((r) => ({ label: r.title, sub: recentWhere(r), on: recentOn(r), title: `${recentWhere(r)} / ${r.title} — ${Kit.ago(r.modified)}`, act: () => openRecent(r) }));
    Kit.menu(at, [{ head: "Recent" }, ...(items.length ? items : [{ label: "Nothing yet", disabled: true, act: () => {} }]),
      "sep", { label: "More…", title: "More of them, in place of the list", act: () => { recentShown = true; load(); } }], { width: 340 });
  }
  function recentButton() {
    return iconBtn(Icons.recent(), state.drawer === "canvas" ? "Recent canvases" : "Recent pages", recentMenu);
  }
  /** More of what is recent, in the side column, in place of the list: a row each, the × back to the list. */
  async function recentPane() {
    let got = [];
    try { got = await core("GET", `/recent?kind=${recentKind()}&limit=40`); } catch { got = []; }
    const close = xBtn("Back to the list", () => { recentShown = false; load(); });
    return el("div", { class: "tree" },
      el("div", { class: "recent-head" }, el("span", { class: "label" }, "RECENT"), close),
      ...(got.length ? got.map((r) => el("div", { class: "row" + (recentOn(r) ? " on" : ""), title: `${recentWhere(r)} / ${r.title}`, onclick: () => openRecent(r) },
        el("span", { class: "starred-t" }, r.title, el("span", { class: "where" }, recentWhere(r))))) : [Kit.empty("Nothing yet")]));
  }

  // ---------------------------------------------------------------- undo
  //
  // A page or a canvas deleted is gone from the tree at once, and deleted for real once its Undo has gone (kit.js,
  // undoable): `page:<project>/<path>` and `canvas:<id>`, while it is up.
  const goingAway = new Set();
  /** The tree without what is going (and what is beneath it, which goes with it). */
  function pruned(nodes, going) {
    if (!goingAway.size) return nodes;
    return (nodes || []).filter((n) => !going(n)).map((n) => (n.children ? { ...n, children: pruned(n.children, going) } : n));
  }
  function goLater(key, text, act, reload) {
    Kit.undoable({
      text,
      hide: () => { goingAway.add(key); reload(); },
      act: async () => { try { await act(); } finally { goingAway.delete(key); } reload(); },
      undo: () => { goingAway.delete(key); reload(); },
      failed: (e) => status(e.message, true),
    });
  }

  function deletePage(path = writing.open, askFirst = false) {
    if (!path) return;
    const title = path.split("/").pop();
    const pid = wpid();
    const gone = async (all) => {
      if (writing.saveTimer) { clearTimeout(writing.saveTimer); await save(); }
      // The page being written, or one it is beneath: put away first.
      if (writing.under(path)) {
        writing.dropEditor();
        writing.open = null;
        writing.text = "";
        zenBar();
      }
      goLater(`page:${pid}/${path}`, all ? `${title} and the pages beneath it deleted` : `${title} deleted`,
        () => core("DELETE", `/projects/${pid}/page?path=${encodeURIComponent(path)}${all ? "&all=1" : ""}`), () => loadWriting());
    };
    // Asked already, by the button's second press; pages beneath it are asked about here, saying what else goes.
    core("GET", `/projects/${pid}/page/below?path=${encodeURIComponent(path)}`).then(async ({ pages }) => {
      if (!pages.length) {
        if (askFirst) confirmDelete(`Delete “${title}”?`, "A copy is kept in its versions.", () => gone(false));
        else await gone(false);
        return;
      }
      const n = pages.length;
      confirmDelete(`Delete everything beneath “${title}” too?`,
        `${n === 1 ? "1 page is" : `${n} pages are`} beneath it, and ${n === 1 ? "it goes" : "they all go"} with it. A copy of each is kept in its versions.`,
        () => gone(true), `Delete all ${n + 1}`);
    }).catch((e) => status(e.message, true));
  }

  // ---------------------------------------------------------------- confirming

  /*
   * A confirmation inside the drawer, in the theme — never the browser's own
   * dialog — for a delete that takes more with it, saying how much: a plain
   * delete is asked by its button's second press (Kit.twice). The core has the
   * last word: what it refuses is said here in its words, and nothing is deleted.
   */
  function confirmDelete(title, detail, act, label = "Delete") {
    const said = el("p", { class: "err" });
    const close = () => sheet.remove();
    const yes = btn(label, null, "danger");
    const sheet = el("div", { class: "kit-scrim", role: "dialog" },
      el("div", { class: "kit-sheet" },
        el("div", { class: "label" }, title),
        el("p", {}, detail),
        said,
        el("div", { class: "kit-foot" }, btn("Cancel", close), yes)));
    yes.addEventListener("click", async () => {
      try {
        // An act may answer with a second question (there is more beneath it): asked once this one is gone.
        const next = await act();
        close();
        if (typeof next === "function") next();
      } catch (e) {
        said.textContent = e.message;
        yes.remove();
      }
    });
    sheet.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } });
    $("panel").append(sheet);
    sheet.querySelector("button").focus();
  }

  // A name asked for in the same sheet: Enter keeps it, Escape leaves it.
  function askName(title, value, act) {
    const said = el("p", { class: "err" });
    const close = () => sheet.remove();
    const input = el("input", { type: "text", value, spellcheck: "false" });
    const yes = btn("Rename", null, "primary");
    const sheet = el("div", { class: "kit-scrim", role: "dialog" },
      el("div", { class: "kit-sheet" },
        el("div", { class: "label" }, title),
        input, said,
        el("div", { class: "kit-foot" }, btn("Cancel", close), yes)));
    const go = async () => {
      const name = input.value.trim();
      if (!name || name === value) { close(); return; }
      try { await act(name); close(); } catch (e) { said.textContent = e.message; }
    };
    yes.addEventListener("click", go);
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
    sheet.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } });
    $("panel").append(sheet);
    input.focus();
    input.select();
  }

  // ---------------------------------------------------------------- the rest

  async function load() {
    if (!here().id) { status("Core not answering", true); return; }
    try {
      if (state.drawer === "canvas") await loadCanvas();
      else if (state.drawer === "writing") await loadWriting();
    } catch (e) {
      status("Core not answering", true);
      console.error(e);
    }
    // The page's count: its own, or none where no page is open (the list, a canvas).
    zenBar();
  }

  // The ways back that live in the page: Escape, and telling the process about
  // input so its idle timeout counts from the last of it.
  let lastTouch = 0;
  function touched() {
    const now = Date.now();
    if (now - lastTouch < 2000 || !bridge) return;
    lastTouch = now;
    bridge.activity();
  }
  // Which end of the pen is near (the pen helper, through surfaces.py): to the canvas, which erases with the eraser end.
  window.talarisPenEnd = (end) => {
    tellCanvas({ talaris: "pen-end", end: String(end || "") });
  };

  // Find in the page open, wherever the focus is (the editor hears it first when it has it).
  addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "f" && !e.defaultPrevented) {
      const frame = document.querySelector(".canvas-frame");
      if (frame && frame.contentWindow) { e.preventDefault(); frame.contentWindow.focus(); tellCanvas({ talaris: "find" }); }
      else if (writing.editor && document.querySelector(".editor .cm-editor")) { e.preventDefault(); writing.editor.find(); }
    }
  });
  /*
   * The writing page's type, larger or smaller where it is: Ctrl+= and Ctrl+- a tenth at a time, Ctrl+0 back to the
   * plain size, Ctrl+scroll too. Kept as Settings' Notes size, so it is the same size next time and everywhere. The
   * canvas has its own zoom on those keys, so it keeps them.
   */
  function stepType(step) {
    if (state.drawer !== "writing" || !bridge || !bridge.typeSize) return false;
    const now = Number(state.typeScale ?? 1) || 1;
    const next = step === 0 ? 1 : Math.min(2, Math.max(0.7, Math.round((now + step * 0.1) * 10) / 10));
    if (next === now) return true;
    state.typeScale = next;
    document.body.style.setProperty("--type-scale", String(next));
    bridge.typeSize(next, (kept) => {
      if (typeof kept === "number" && kept !== state.typeScale) { state.typeScale = kept; document.body.style.setProperty("--type-scale", String(kept)); }
    });
    Kit.say($("status"), `Text ${Math.round(next * 100)}%`, false, 1500);
    return true;
  }
  addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.defaultPrevented) return;
    const step = e.key === "=" || e.key === "+" ? 1 : e.key === "-" || e.key === "_" ? -1 : e.key === "0" ? 0 : null;
    if (step !== null && stepType(step)) e.preventDefault();
  }, { capture: true });
  let typeWheelAt = 0;
  addEventListener("wheel", (e) => {
    if (!e.ctrlKey || !e.deltaY || state.drawer !== "writing") return;
    e.preventDefault();
    // A touchpad's pinch is a stream of these: a step at most every so often.
    if (performance.now() - typeWheelAt < 120) return;
    typeWheelAt = performance.now();
    stepType(e.deltaY < 0 ? 1 : -1);
  }, { passive: false });
  for (const type of ["pointerdown", "keydown", "wheel", "pointermove"]) addEventListener(type, touched, { passive: true, capture: true });
  addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || state.mode !== "pulled") return;
    // A confirmation takes Escape to cancel; only an Escape nothing else wanted
    // puts the drawer away.
    if (e.target.closest && e.target.closest(".kit-scrim")) return;
    e.preventDefault();
    if (writing.saveTimer) save();
    bridge.file();
  });
  /*
   * Zen: the page open and nothing else, over the whole screen — no header, list, toolbar or footer; the words in one
   * column down the middle; the pointer hidden while typing, back when it moves. F11 or the pane's Zen button; Esc or
   * F11 again leaves, and so does the × in the corner. As a window, Hyprland makes the window full screen too
   * (workspace.py, zen); on the web the modules' bar goes as well (web.css).
   *
   * The canvas's is the canvas edge to edge, with its own tools: its frame hears the keys and passes on F11, and an
   * Escape nothing in it wanted (canvas/src/main.tsx).
   */
  const zenable = () => (state.drawer === "writing" ? !!writing.open && !!$("editorHost") : state.drawer === "canvas" && !!document.querySelector(".canvas-frame"));
  function zen(on) {
    on = !!on && zenable();
    if (on === document.body.hasAttribute("data-zen")) return;
    if (on) document.body.dataset.zen = "1"; else { delete document.body.dataset.zen; delete document.body.dataset.typing; }
    if (on) zenBar();
    // The canvas's own zen button, lit while it is on (CanvasView).
    tellCanvas({ talaris: "zen-state", on });
    // Told as a panel too: an autohiding bar or dock stays away while in zen (workspace.py).
    if (bridge && bridge.zen) bridge.zen(on);
    if (state.drawer === "canvas") { const f = document.querySelector(".canvas-frame"); if (f) f.focus(); return; }
    if (writing.editor) writing.editor.focus();
    // Zen keeps the map's own open or closed (closed unless opened there).
    pageMap.draw();
  }
  $("zenX").innerHTML = Icons.zen();
  /*
   * Typewriter mode (the editor's typewriter.ts): the line being written kept in the middle and the rest dimmed, in zen
   * and out. One setting for every page, kept; the toolbar's button and zen's corner one both say it and turn it.
   */
  const TYPEWRITER_KEY = "talaris.writing.typewriter";
  function typewriterOn() { try { return localStorage.getItem(TYPEWRITER_KEY) === "on"; } catch { return false; } }
  function setTypewriter(on) {
    try { localStorage.setItem(TYPEWRITER_KEY, on ? "on" : "off"); } catch { /* fine */ }
    paintTypewriter();
    if (writing.editor && writing.editor.setTypewriter) { writing.editor.setTypewriter(on); writing.editor.focus(); }
  }
  function paintTypewriter() {
    const on = typewriterOn();
    for (const b of document.querySelectorAll(".tw-btn, #zenTw")) b.classList.toggle("on", on);
  }
  $("zenTw").innerHTML = Icons.typewriter();
  // The page's map in zen: zen's own, closed until opened here (pageMap).
  $("zenMap").innerHTML = Icons.map();
  $("zenMap").addEventListener("click", () => { pageMap.toggle(); if (writing.editor) writing.editor.focus(); });
  $("zenTw").addEventListener("click", () => setTypewriter(!typewriterOn()));
  paintTypewriter();
  $("zenX").addEventListener("click", () => zen(false));
  // Back, in a browser (the phone's list): out of zen with it.
  addEventListener("popstate", unzen);
  addEventListener("keydown", (e) => {
    const inZen = document.body.hasAttribute("data-zen");
    if (e.key === "F11" && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      if (!inZen && state.drawer === "writing" && !writing.open) { status("Open a page first"); return; }
      zen(!inZen);
      return;
    }
    if (!inZen) return;
    // A pop-up or a sheet takes its own Escape first (kit.js); one nothing else wanted leaves zen.
    if (e.key === "Escape" && !e.defaultPrevented && !(e.target.closest && e.target.closest(".kit-scrim"))) { e.preventDefault(); zen(false); return; }
    if (state.drawer === "writing" && !e.ctrlKey && !e.altKey && !e.metaKey && e.key !== "Shift") document.body.dataset.typing = "1";
  });
  addEventListener("pointermove", () => { if (document.body.dataset.typing) delete document.body.dataset.typing; }, { passive: true });
  /** Zen's foot: the page's project and path, and its characters and words — as it is now. Out of zen, the count alone, in the footer. */
  function zenBar() {
    const counted = () => {
      const words = (writing.text.match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu) || []).length;
      // Characters as a word processor counts them: spaces yes, line breaks no — the file's own last newline was one too many.
      const chars = [...writing.text.replace(/\r?\n/g, "")].length;
      return `${words.toLocaleString("en-US")} word${words === 1 ? "" : "s"} · ${chars.toLocaleString("en-US")} character${chars === 1 ? "" : "s"}`;
    };
    $("pageCount").textContent = state.drawer === "writing" && writing.open ? counted() : "";
    if (!document.body.hasAttribute("data-zen")) return;
    const onDaily = daily.scope === "daily" && isDaily(writing.open);
    const path = !writing.open ? "" : onDaily ? writing.open : (inHome() && writing.open.startsWith(`${PAGES}/`) ? writing.open.slice(PAGES.length + 1) : writing.open);
    // A daily page is Home's, whichever project it is opened from: said by itself.
    $("zenWhere").textContent = [onDaily ? "" : here().name || "", ...path.split("/")].filter(Boolean).join(" / ");
    $("zenCount").textContent = counted();
  }

  // The page put away, or another opened in its place: out of zen.
  function unzen() { zen(false); }

  // The Super key of a compositor bind arrives as a stray keydown; it means nothing here.
  addEventListener("keydown", (e) => { if (e.key === "Meta") e.stopImmediatePropagation(); }, { capture: true });
  $("handle").addEventListener("click", () => bridge && bridge.toggle());
  $("tuck").addEventListener("click", () => { if (writing.saveTimer) save(); bridge && bridge.file(); });
  $("grow").addEventListener("click", () => { if (writing.saveTimer) save(); if (bridge) (WINDOW ? bridge.closeWindow() : bridge.grow()); });
  // A press on the dim, off the panel, puts it away (and from Qt, which hears every press).
  // Its menus and dialogs, drawn outside the panel's box, are the panel's too.
  const offPanel = (target) => !WINDOW && state.mode === "expanded" && target && !target.closest("#panel, .kit-pop, .kit-scrim, .menu");
  document.addEventListener("pointerdown", (e) => { if (bridge && offPanel(e.target)) { if (writing.saveTimer) save(); bridge.file(); } });
  // What is open in it, for the musings (musings.py): `doc`, `page:<project>/<path>` or `canvas:<project>/<id>`. A day's
  // page is about the whole day: with it, as `text`, the part you last wrote in, or nothing said where you have not.
  window.talarisOpen = () => {
    if (state.drawer !== "writing") return { doc: canvas.viewing ? `canvas:${here().id}/${canvas.viewing}` : "" };
    if (!writing.open) return { doc: "" };
    const doc = `page:${wpid()}/${writing.open}`;
    if (!isDaily(writing.open)) return { doc };
    const text = writing.wrote && writing.wrote.page === writing.open ? Passage.around(writing.text, writing.wrote.at) : "";
    return text ? { doc, text } : { doc: "" };
  };
  window.pressedAt = (x, y) => { if (bridge && offPanel(document.elementFromPoint(x, y))) { if (writing.saveTimer) save(); bridge.file(); } };
  // The colors words may take: Google's and Outlook's own, and the accents (as calendars).
  const TEXT_COLORS = Palette.COLORS;
  // One pop-up at a time, the kit's (kit.js): placed, kept on screen, put away by a press elsewhere, a scroll or Escape.
  const closeMenu = () => Kit.popAway();

  /*
   * Right-click in the writing editor: the drawer's own small menu, never the
   * engine's. Everywhere else in the drawer a right-click does nothing; the
   * canvas, in its own frame, has its own menu.
   */
  addEventListener("contextmenu", (e) => {
    e.preventDefault();
    closeMenu();
    if (!e.target.closest || !e.target.closest(".editor .cm-editor")) return;
    // On a thing named by @, a task: the task's own menu. Anything else named has the words'.
    const named = e.target.closest('[data-url^="talaris:"]');
    if (named) {
      const id = named.dataset.url.slice("talaris:".length);
      core("GET", `/entities/${encodeURIComponent(id)}`).then((got) => ((got.kinds || []).includes("task")
        ? Kit.taskMenu(e, { id, ask: core, failed: (err) => status(err.message, true) }) : wordsMenu(e, null))).catch(() => wordsMenu(e, null));
      return;
    }
    // A misspelled word under the click: what it might have been, at the top (spelling.py, through the bridge).
    const word = writing.editor && writing.editor.wordAt ? writing.editor.wordAt(e.clientX, e.clientY) : null;
    if (word && bridge && typeof bridge.spelling === "function") {
      bridge.spelling(word.word, (text) => {
        let got = null;
        try { got = JSON.parse(text || "null"); } catch { got = null; }
        wordsMenu(e, got && !got.known && !ignoredWords.has(word.word) ? { ...word, suggestions: got.suggestions || [] } : null);
      });
      return;
    }
    wordsMenu(e, null);
  });
  /** Words ignored ("Ignore"): right in this drawer until Talaris starts again. */
  const ignoredWords = new Set();
  /** Of these words, the misspelled ones (spelling.py), less those ignored. */
  function spellCheck(words) {
    return new Promise((done) => bridge.spellCheck(JSON.stringify(words), (text) => {
      let wrong = [];
      try { wrong = JSON.parse(text || "[]"); } catch { wrong = []; }
      done(wrong.filter((w) => !ignoredWords.has(w)));
    }));
  }
  /** The writing editor's menu; `spelt`, a misspelled word's suggestions, first. */
  function wordsMenu(e, spelt) {
    const picked = (document.getSelection()?.toString() ?? "").length > 0;
    const item = (label, command, on = true) =>
      el("button", { class: "menu-item" + (on ? "" : " off"), onclick: () => {
        closeMenu();
        if (!on) return;
        writing.editor && writing.editor.focus();
        document.execCommand(command);
      } }, label);
    // Colors for the selected words (or the colored words the cursor is in);
    // the crossed swatch makes them plain again.
    const colors = el("div", { class: "cv-menu-row text-colors" },
      ...TEXT_COLORS.map((c) => el("button", { class: "cv-swatch", style: `background:${c}`, title: c,
        onclick: () => { closeMenu(); writing.editor && writing.editor.setColor(c); } })),
      el("button", { class: "cv-swatch plain", title: "No color", onclick: () => { closeMenu(); writing.editor && writing.editor.setColor(null); } }));
    // The page's paper; the crossed swatch is the theme's own.
    const papers = el("div", { class: "cv-menu-row text-colors" },
      ...PAPERS.map((c) => el("button", { class: "cv-swatch", style: `background:${c}`, title: c, onclick: () => { closeMenu(); setPaper(c); } })),
      el("button", { class: "cv-swatch plain", title: "The theme's paper", onclick: () => { closeMenu(); setPaper(null); } }));
    // The lines' shape, as Markdown names it: a list item nested in or out (a list's indent), a quote a level in or out
    // (words'), a code block. Each offered where it applies.
    const at = writing.editor ? writing.editor.at : { list: false, quote: false };
    const shape = (label, keys, act, on = true) => el("button", { class: "menu-item", disabled: on ? null : "", onclick: () => { closeMenu(); if (writing.editor && on) act(writing.editor); } },
      el("span", { class: "lbl" }, label), el("span", { class: "n" }, keys));
    const spelling = !spelt ? [] : [
      ...(spelt.suggestions.length
        ? spelt.suggestions.map((s) => el("button", { class: "menu-item spell", onclick: () => { closeMenu(); writing.editor && writing.editor.replace(spelt.from, spelt.to, s); } },
          el("span", { class: "lbl" }, s)))
        : [el("div", { class: "hint" }, "No suggestions")]),
      el("div", { class: "menu-sep" }),
      el("button", { class: "menu-item", onclick: () => {
        closeMenu();
        bridge.spellAdd(spelt.word, () => writing.editor && writing.editor.respell([spelt.word]));
      } }, el("span", { class: "lbl" }, "Add to dictionary")),
      el("button", { class: "menu-item", onclick: () => {
        closeMenu();
        ignoredWords.add(spelt.word);
        writing.editor && writing.editor.respell([spelt.word]);
      } }, el("span", { class: "lbl" }, "Ignore")),
      el("div", { class: "menu-sep" })];
    Kit.pop({ x: e.clientX, y: e.clientY }, el("div", { class: "menu-list" },
      ...spelling,
      item("Cut", "cut", picked), item("Copy", "copy", picked), item("Paste", "paste"),
      el("div", { class: "menu-sep" }), item("Select all", "selectAll"),
      el("div", { class: "menu-sep" }),
      shape("Bulleted list", "Ctrl+Shift+8", (ed) => ed.list("bullet")),
      shape("Numbered list", "Ctrl+Shift+7", (ed) => ed.list("number")),
      shape("Time list", "Ctrl+Shift+9", (ed) => ed.list("time")),
      shape("Indent", "Tab", (ed) => ed.indent(1), at.list),
      shape("Outdent", "Shift+Tab", (ed) => ed.indent(-1), at.list),
      shape("Quote", "Ctrl+Shift+.", (ed) => ed.quote(1)),
      shape("Unquote", "Ctrl+Shift+,", (ed) => ed.quote(-1), at.quote),
      shape("Code block", "Ctrl+Shift+`", (ed) => ed.codeBlock()),
      el("div", { class: "menu-sep" }), el("div", { class: "hint" }, "Text color"), colors,
      el("div", { class: "hint" }, "Paper"), papers,
      ...makeNew({ x: e.clientX, y: e.clientY }),
      ...thisPage({ x: e.clientX, y: e.clientY })));
  }
  /**
   * New › a task, a person, an event, from the words: named by what is selected (or asked for, if nothing is), made
   * as the @ picker makes one (mentions.js) — an event on Talaris's own calendar, all day, on the daily page's day or
   * today — linked in place of the selection; Notes stays, the link opening its card when you want it.
   */
  const madeHere = TalarisMentions(core, null, { tags: true });
  function makeNew(at) {
    if (!writing.open || !writing.editor) return [];
    const picked = (document.getSelection()?.toString() ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
    const make = async (kind, name) => {
      const day = isDaily(writing.open) ? writing.open.slice(DAILY.length + 1) : today();
      try {
        const made = kind === "event"
          ? await core("POST", "/entities", { role: "event", "talaris:calendar": "talaris", properties: { title: name, allDay: true, start: day, end: day } })
          : await madeHere.create(name, kind);
        if (!made || !made.id) throw new Error("It was not made");
        writing.editor.focus();
        writing.editor.insert(`[@${name.replace(/[[\]]/g, "")}](talaris:${made.id})`);
        // Left where you are: its card is another panel's, and opening it put Notes away (2026-12-16). The link opens it.
        status(`${{ task: "Task", person: "Person", event: "Event" }[kind]} made and linked here`);
      } catch (x) { status(x.message || "It was not made", true); }
    };
    const ask = (kind, word) => {
      if (picked) { make(kind, picked); return; }
      const input = el("input", { type: "text", placeholder: `The ${word}'s name`, spellcheck: "false" });
      const go = () => { const v = input.value.trim(); Kit.popAway(); if (v) make(kind, v); };
      input.addEventListener("keydown", (k) => { if (k.key === "Enter") { k.preventDefault(); go(); } });
      Kit.pop(at, el("div", { class: "newname" }, input, el("button", { class: "t-btn primary", onclick: go }, "Make")));
      input.focus();
    };
    const item = (label, kind, word) => el("button", { class: "menu-item", title: picked ? `A new ${word}, "${picked}", linked here` : `A new ${word}, linked here`,
      onclick: () => { closeMenu(); setTimeout(() => ask(kind, word), 0); } }, el("span", { class: "lbl" }, label));
    return [el("div", { class: "menu-sep" }), el("div", { class: "hint" }, picked ? `New, named "${picked.length > 24 ? `${picked.slice(0, 24)}…` : picked}"` : "New"),
      item("Task", "task", "task"), item("Person", "person", "person"), item("Event", "event", "event")];
  }
  /** The page's own items (pageItems) at the foot of its words' menu. */
  function thisPage(at) {
    if (!writing.open) return [];
    const items = pageItems({ path: writing.open, title: writing.open.split("/").pop() }, at).filter((it) => it !== "sep");
    if (!items.length) return [];
    return [el("div", { class: "menu-sep" }), el("div", { class: "hint" }, "This page"),
      ...items.map((it) => el("button", { class: "menu-item", title: it.title || null, onclick: () => { closeMenu(); it.act(); } }, el("span", { class: "lbl" }, it.label)))];
  }

  // A link opens in the browser, not in the drawer; a mention, what it names.
  addEventListener("click", (e) => {
    const a = e.target.closest && e.target.closest("a[href]");
    if (!a) return;
    // A mention in Preview opens what it names, as it does in the editor.
    const href = a.getAttribute("href") || "";
    if (href.startsWith("talaris:")) { e.preventDefault(); TalarisMentions(core).open(href.slice(8)); return; }
    if (href.startsWith("talaris-file:")) {
      e.preventDefault();
      window.talarisFileDefaults.open(decodeURI(href.slice("talaris-file:".length)).replace(/%28/g, "(").replace(/%29/g, ")"));
      return;
    }
    if (!/^https?:/.test(a.href)) return;
    e.preventDefault();
    bridge && bridge.openUrl(a.href);
  }, true);
  // The drawer you are in shows it — two pulled out at once must not look alike.
  addEventListener("focus", () => { document.body.dataset.focus = "1"; });
  addEventListener("blur", () => { delete document.body.dataset.focus; });
  if (document.hasFocus()) document.body.dataset.focus = "1";

  /**
   * Links to files put in the page shown, if it is still the one they were chosen for: where the cursor is, or with
   * no editor to put them in (Preview, or the page drawn again while they were on their way), at the page's end, and
   * saved. Never kept and not linked.
   */
  function linkFiles(project, page, links) {
    if (!links.length) return;
    if (project !== wpid() || page !== writing.open) {
      console.warn(`attach: for ${project}/${page}, but the page shown is ${wpid()}/${writing.open}; not linked`);
      status("Not linked: the page changed", true);
      return;
    }
    if (writing.editor) { writing.editor.link(links); return; }
    changed(`${writing.text.trimEnd()}${writing.text.trim() ? "\n\n" : ""}${links.join(" ")}\n`);
    drawEditor();
  }
  /** Files given by the browser, kept in the page's project and linked in it. */
  async function keepHere(files, project, page) {
    const links = [];
    status(`Keeping ${files.length === 1 ? files[0].name : `${files.length} files`}…`);
    for (const f of files) {
      try { links.push(Attach.pageLink({ ...(await window.talarisFileDefaults.attach(f)), project }, project)); } catch (err) { status(err.message || String(err), true); }
    }
    if (links.length === files.length) status("");
    linkFiles(project, page, links);
  }

  // Connected as every page is (surface.js): the theme, the clock, the keyboard's button, links' "Open in…", the peeks —
  // and the state, as it changes and as it is now, to update(). Then the drawer's own signals.
  Surface.connect({ onState: update }).then((b) => {
    bridge = b;
    bridge.replied.connect(onReply);
    bridge.leave.connect(leave);
    bridge.projectFiles.connect((json) => {
      const r = JSON.parse(json);
      // The panel and its window share the bridge: only the page that asked links them (the other may show another page).
      if (r.asker === `picture:${PAGE_ID}` && state.drawer === "canvas") {
        if (r.error) status(r.error, true);
        picked.paths.push(...(r.files || []).map((f) => f.path));
        tellCanvas({ talaris: "pictures" });
        return;
      }
      if (r.asker && r.asker !== PAGE_ID && r.asker !== `picture:${PAGE_ID}`) return;
      if (r.error) status(r.error, true);
      if (!(r.files && r.files.length)) return;
      console.warn(`attach: ${r.files.length} to link, in ${r.project}; shown ${wpid()}/${writing.open}; editor ${writing.editor ? "on" : "off"}`);
      linkFiles(r.project, writing.open, r.files.map((f) => Attach.pageLink({ name: f.name, project: r.project, path: f.path }, r.project)));
    });
    // The launcher found a canvas or a page: open on it. If the drawer is on its
    // way out, arriving will load it; if it is already out, load it now.
    bridge.show.connect((json) => showTarget(JSON.parse(json)));
  });
})();
