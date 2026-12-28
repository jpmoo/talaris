// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The Library: a thing's card, on the right — what everything opens to. Loaded after filespanel.js, as one of its parts (filespanel.html); they share the page's names
// — `$`, `api`, `bridge`, `project`, `rows`, `say`, `draw` — as one closure did before (spaghetti audit, 2026-12-14).

"use strict";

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
  filters = { q: "", status: "", types: [], days: 0, tags: [], list: "" };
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
  else if (rs === "byname") said.push(el("span", {}, el("b", {}, "On a network drive,"), " so it isn't downloaded to be read. It's found by its name only."));
  else if (rs === "waiting") said.push(el("span", {}, el("b", {}, "Not read yet."), " Settings → Data sets when files are read."));
  else if (!reading.on && !s.includes("page") && !s.includes("missing")) said.push(el("span", {}, el("b", {}, "Not read:"), " search by meaning is off (Settings → Data)."));
  const lines = [
    r.path ? ["Where", r.path] : r.abs ? ["Where", r.abs.replace(/^\/home\/[^/]+/, "~")] : null,
    r.url ? ["Address", el("button", { class: "d-proj", title: r.url, onclick: () => openRow(r) }, r.url)] : null,
    ["Type", s.includes("page") ? "Page" : TYPE_ONE[r.type] || "Other"],
    r.size != null ? ["Size", size(r.size)] : null,
    // Every project it is in: where it lives, then each with a shortcut to it; each a press away.
    ["Projects", projectsOf(r)],
    r.mtime ? ["Changed", Kit.stamp(r.mtime)] : null,
  ].filter(Boolean);
  const acts = [];
  const act = (label, fn, cls = "") => acts.push(el("button", { class: `t-btn small ${cls}`, onclick: fn }, label));
  if (s.includes("page")) act("Open in Notes", () => bridge.page(r.project, r.path));
  else if (r.thing && !s.includes("missing")) act(r.type === "conversation" ? "Open the conversation" : "Open the canvas", () => openRow(r));
  else if (!s.includes("missing")) act(!r.url && (s.includes("snapshot") || r.sealed) ? "Open a copy" : "Open", () => openRow(r));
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
    goLater([r.key], `${shownName(r)} moved to the trash`, () => api("POST", "/files/trash", { project: r.project, path: r.path }), () => { chosen = null; });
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
  const readHost = rs === "read" && gkey ? el("div") : null;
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
    el("h2", {}, shownName(r)),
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
  const readable = n((r) => readState[r.key] && !["unreadable", "byname"].includes(readState[r.key]) && !r.status.includes("page") && !r.status.includes("missing"));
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
  const names = list.slice(0, 8).map((r) => el("div", { class: "d-line" }, el("span", { class: "v" }, shownName(r))));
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
    const name = el("input", { type: "text", value: shownName(r), spellcheck: "false" });
    const as = () => { const n = name.value.trim(); return r.type === "bookmark" && !/\.url$/i.test(n) ? `${n}.url` : n; };
    const go = () => api("POST", "/files/rename", { project: r.project, path: r.path, name: as() })
      .then(() => { const dir = whereOf(r); chosen = `p:${r.project}/${dir ? `${dir}/` : ""}${as()}`; return load(); }).catch(failed);
    name.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
    host.replaceChildren(name, el("button", { class: "t-btn", onclick: go }, "Rename"));
    name.focus();
    const shown = shownName(r), dot = r.type === "bookmark" ? -1 : shown.lastIndexOf(".");
    name.setSelectionRange(0, dot > 0 ? dot : shown.length);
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

// A row opened where it lives: a page in Notes, a canvas or conversation in its drawer, a file in its app. Not open():
// a page's top-level function is window's, and would be window.open.
function openRow(r) {
  if (r.status.includes("page")) { bridge.page(r.project, r.path); return; }
  if (r.thing && !r.status.includes("missing")) {
    const kind = r.thing.slice(0, r.thing.indexOf(":")), rest = r.thing.slice(kind.length + 1), at = rest.indexOf("/");
    bridge.openPlace(kind, rest.slice(0, at), rest.slice(at + 1));
    return;
  }
  if (r.status.includes("missing")) { say(`${r.name} is missing from its folder`, true); return; }
  // A bookmark: its page, in the browser.
  if (r.url) { bridge.openUrl(r.url); return; }
  if (r.status.includes("snapshot") || r.sealed) {
    api("POST", "/files/open-copy", r.sha256 ? { sha256: r.sha256, name: r.name } : { project: r.project, path: r.path })
      .then((x) => bridge.open(x.path, r.project)).catch(failed);
    return;
  }
  // On the desktop of the project it is in, and you there with it.
  if (r.abs) bridge.open(r.abs, r.project);
}
