// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The Library: collections (lists.ts) — hand-made or by a rule, shown as rows. Loaded after filespanel.js, as one of its parts (filespanel.html); they share the page's names
// — `$`, `api`, `bridge`, `project`, `rows`, `say`, `draw` — as one closure did before (spaghetti audit, 2026-12-14).

"use strict";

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
    api("GET", `/files?project=${enc(n.fileProject)}`).then((got) => { const r = (got.rows || []).find((x) => x.path === n.path); if (r) openRow(r); }).catch(failed);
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
    if (row) { openRow(row); return; }
    say("It has no place of its own to open: its card is all there is");
  } catch (e) { failed(e); }
}

function collRowEl(r, hand, orderable = false) {
  const k = kindOfRow(r);
  const when = r.due || r.start || "";
  const row = el("div", { class: `row crow${r.id === collOn ? " on" : ""}${r.complete ? " done" : ""}`, "data-id": r.id,
    onclick: () => { collOn = r.id; markColl(); showCard(`e:${r.id}`, "said").catch(failed); },
    ondblclick: () => openEntity(r.id),
    oncontextmenu: k === "task" ? (e) => Kit.taskMenu(e, { id: r.id, ask: api, done: r.complete, failed }) : null },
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
    el("button", { class: `chip${collOff.has(k) ? "" : " on"}`, title: `${collOff.has(k) ? "Show" : "Hide"} ${name.toLowerCase()}`,
      onclick: () => { if (collOff.has(k)) collOff.delete(k); else collOff.add(k); draw(); } },
      el("span", { class: "dot", style: `background: var(--k-${k === "journal" ? "page" : k})` }), name, el("span", { class: "n" }, String(kinds[k]))))) : null;
  const shown = collRows();
  const body = el("div");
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
