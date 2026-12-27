// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The sidebar (docs/DESIGN.md, *The browser*): the window's project beside the page — today's links, its own, its
// tasks and its notes — and Morgan.

"use strict";

const $ = (s, from = document) => from.querySelector(s);
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== null && v !== false && v !== undefined) e.setAttribute(k, v === true ? "" : v);
  }
  e.append(...kids.filter((x) => x !== null && x !== undefined));
  return e;
};
const rows = (id, ...kids) => $(`#${id} .rows`).replaceChildren(...kids.filter(Boolean));

let here = 0, project = null, state = {}, projects = [], links = [], places = null;
const quietly = (e) => note(e.message, true);

let noteGone = 0;
function note(text, bad = false) {
  clearTimeout(noteGone);
  const n = $("#note");
  n.textContent = text || "";
  n.hidden = !text;
  n.classList.toggle("bad", bad);
  if (text) noteGone = setTimeout(() => { n.hidden = true; }, bad ? 6000 : 2500);
}
const visit = (url, background) => Page.ask("visit", { window: here, url, background: Boolean(background) }).catch(quietly);
/** Opened by a press; behind the page by Ctrl or the middle button. */
const opens = (url) => ({ title: url, onclick: (e) => visit(url, e.ctrlKey || e.metaKey), onauxclick: (e) => { if (e.button === 1) { e.preventDefault(); visit(url, true); } } });

// ---------------------------------------------------------------- the project

const nameOf = (id) => projects.find((p) => p.id === id)?.name || (state.project?.id === id ? state.project.name : "");
function heading() {
  $("#project span").textContent = project ? nameOf(project) || "…" : "Talaris";
  $("#project").disabled = $("#save").disabled = $("#where").disabled = !state.here || !project;
}
function setProject(id) {
  if (id === project) return;
  project = id;
  links = [];
  places = null;
  heading();
  refresh();
}
/** Everything shown read again. Only while the sidebar is in sight: hidden, it is read when next looked at. */
let stale = false;
function refresh() {
  if (document.hidden) { stale = true; return; }
  stale = false;
  if (!state.here || !project) {
    for (const id of ["today", "sets", "notes"]) $(`#${id}`).hidden = true;
    rows("links", el("p", { class: "empty" }, "Talaris is not answering"));
    rows("tasks");
    return;
  }
  drawToday(); drawSets(); drawLinks(); drawTasks(); drawNotes();
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && stale) refresh(); });
/** An answer drawn only if the project is still the one it was asked for. */
const forProject = (what, draw) => { const asked = project; return Page.talaris(what, { project }).then((r) => { if (asked === project) draw(r); }).catch(quietly); };

const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
let todayAgain = 0;
function drawToday() {
  clearTimeout(todayAgain);
  Page.talaris("today").then(({ events }) => {
    const now = Date.now();
    $("#today").hidden = !events.length;
    rows("today", ...events.flatMap((e) => {
      const on = !e.allDay && e.start - 10 * 60_000 <= now && e.end > now, over = !e.allDay && e.end <= now;
      const [first, ...rest] = e.links[0].meeting ? e.links : [null, ...e.links];
      return [
        el("div", { class: `row${on ? " now" : ""}${over ? " over" : ""}` },
          el("span", { class: "time" }, e.allDay ? "All day" : clock(e.start)),
          el("span", { class: "open" }, el("span", { class: "t", title: e.title }, e.title)),
          first ? el("button", { class: "join", "aria-label": `${first.title}: ${e.title}`, ...opens(first.url) }, first.title.replace(/^Join /, "")) : null),
        ...rest.map((l) => el("div", { class: `row${over ? " over" : ""}` }, el("span", { class: "time" }), el("button", { class: "open", ...opens(l.url) }, el("span", { class: "s" }, l.title)))),
      ];
    }));
    // Drawn again when the next meeting starts or ends, so the one on now is marked without being asked about.
    const next = Math.min(...events.flatMap((e) => (e.allDay ? [] : [e.start - 10 * 60_000, e.end])).filter((t) => t > now), now + 60 * 60_000);
    todayAgain = setTimeout(() => (document.hidden ? (stale = true) : drawToday()), next - now + 500);
  }).catch(() => { $("#today").hidden = true; });
}

function drawSets() {
  const asked = project;
  Page.ask("sets", { project }).then(({ sets }) => {
    if (asked !== project) return;
    $("#sets").hidden = !sets.length;
    rows("sets", ...sets.map((s) => el("div", { class: "row" },
      el("span", { class: "open", title: s.titles.join("\n") }, el("span", { class: "t" }, s.count === 1 ? s.titles[0] : `${s.count} tabs`), el("span", { class: "s" }, new Date(s.at).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" }))),
      el("button", { class: "join", onclick: () => Page.ask("reopen", { window: here, project, at: s.at }).catch(quietly) }, "Reopen"))));
  }).catch(quietly);
}

const host = (url) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; } };
const SOME = 30;
let all = false;
function drawLinks() { return forProject("links", (r) => { links = r.links; all = false; listLinks(); }); }
function listLinks() {
  const find = $("#links input"), q = find.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  $("#links h2 b").textContent = links.length || "";
  find.hidden = links.length < 8 && !find.value;
  const found = links.filter((l) => { const t = `${l.title} ${l.url} ${l.from.map((f) => f.title).join(" ")}`.toLowerCase(); return q.every((w) => t.includes(w)); });
  const shown = all ? found : found.slice(0, SOME);
  rows("links", ...shown.map((l) => el("div", { class: "row" },
    el("div", { class: "open" },
      el("button", { class: "t", style: "max-width:100%", ...opens(l.url) }, l.title),
      el("span", { class: "s" }, `${host(l.url)} · `, ...l.from.slice(0, 3).flatMap((f, i) => [i ? ", " : "", el("button", { title: `Open ${f.title} in Talaris`, onclick: () => openIn(f) }, f.title)]), l.from.length > 3 ? ` +${l.from.length - 3}` : "")),
    l.saved ? el("button", { class: "x", title: "Take off Links", "aria-label": `Take ${l.title} off Links`, onclick: () => Page.talaris("unsave", { project, url: l.url }).then(drawLinks).catch(quietly) }, "×") : null)),
  !links.length ? el("p", { class: "empty" }, "None yet") : !found.length ? el("p", { class: "empty" }, "None found") : null,
  ...(found.length > shown.length ? [el("button", { class: "more", onclick: () => { all = true; listLinks(); } }, `${found.length - shown.length} more`)] : []));
}
$("#links input").addEventListener("input", listLinks);
const openIn = (f) => Page.talaris("open", { kind: f.kind, project: f.project || project, where: f.where }).catch(quietly);

const day = (d) => { const [y, m, n] = d.slice(0, 10).split("-").map(Number); return new Date(y, m - 1, n).toLocaleDateString([], { month: "short", day: "numeric" }); };
function drawTasks() {
  return forProject("tasks", ({ tasks, files }) => {
    $("#tasks").hidden = !files; // Home: nothing is filed under it
    $("#tasks h2 b").textContent = tasks.length || "";
    rows("tasks", ...tasks.map((t) => {
      const row = el("div", { class: "row" },
        el("button", { class: "ring", "aria-label": `Done: ${t.title}`, title: "Done", onclick: () => {
          const done = row.classList.toggle("done");
          Page.talaris("task-done", { task: t.id, done }).catch((e) => { row.classList.toggle("done"); quietly(e); });
        } }),
        el("button", { class: "open", onclick: () => openIn({ kind: "task", where: t.id }) }, el("span", { class: "t" }, plain(t.title)), t.due ? el("span", { class: `s${t.overdue ? " late" : ""}` }, day(t.due)) : null));
      return row;
    }));
  });
}
const plain = (t) => String(t).replace(/\[([^\]\n]*)\]\([^)\s]*\)/g, "$1");
$("#with-page").addEventListener("click", (e) => e.target.setAttribute("aria-pressed", String(e.target.getAttribute("aria-pressed") !== "true")));
$("#tasks form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target, title = f.title.value.trim();
  if (!title) return;
  const tab = $("#with-page").getAttribute("aria-pressed") === "true" ? await front() : null;
  Page.talaris("task-new", { project, title, ...(tab && Plan.web(tab.url) ? { notes: `[${(tab.title || tab.url).replace(/[[\]]/g, "")}](${tab.url.replace(/\(/g, "%28").replace(/\)/g, "%29")})` } : {}) })
    .then(() => { f.reset(); $("#with-page").setAttribute("aria-pressed", "false"); drawTasks(); if (tab) drawLinks(); }).catch(quietly);
});

function drawNotes() {
  return forProject("places", (p) => {
    places = p;
    const recent = [...p.pages.map((x) => ({ ...x, kind: "page" })), ...p.canvases.map((x) => ({ ...x, kind: "canvas" }))].sort((a, b) => b.updated.localeCompare(a.updated)).slice(0, 6);
    $("#notes").hidden = !recent.length;
    rows("notes", ...recent.map((r) => el("div", { class: "row" }, el("button", { class: "open", onclick: () => openIn(r) }, el("span", { class: "t" }, r.title), r.kind === "canvas" ? el("span", { class: "s" }, "Canvas") : null))));
  });
}

// ---------------------------------------------------------------- choosing: a project, or where to save

const picking = { groups: [], from: null };
function pick(from, groups) {
  picking.groups = groups;
  picking.from = from;
  from.setAttribute("aria-expanded", "true");
  $("#pick").hidden = false;
  $("#pick").setAttribute("aria-label", from.getAttribute("aria-label") || "Project");
  $("#pick-find").value = "";
  listPick();
  $("#pick-find").focus();
}
function unpick(back = true) {
  if ($("#pick").hidden) return;
  $("#pick").hidden = true;
  picking.from.removeAttribute("aria-expanded");
  if (back) picking.from.focus();
}
function listPick() {
  const q = $("#pick-find").value.trim().toLowerCase();
  const list = $("#pick-list");
  list.replaceChildren(...picking.groups.flatMap(({ name, items }) => {
    const found = items.filter((i) => i.always || i.title.toLowerCase().includes(q)).slice(0, q ? 40 : 12);
    return found.length ? [name ? el("h3", {}, name) : null, ...found.map((i) => el("button", { class: "opt", role: "option", tabindex: "-1", "aria-selected": String(Boolean(i.on)), title: i.where || null, onclick: () => { unpick(); i.act(q ? $("#pick-find").value.trim() : ""); } }, i.title))].filter(Boolean) : [];
  }));
  $(".opt", list)?.classList.add("at");
}
$("#pick-find").addEventListener("input", listPick);
$("#pick").addEventListener("keydown", (e) => {
  if (e.key === "Escape") { e.preventDefault(); return unpick(); }
  const opts = [...document.querySelectorAll(".opt")], at = opts.findIndex((o) => o.classList.contains("at"));
  if (e.key === "Enter") { e.preventDefault(); opts[at]?.click(); }
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  e.preventDefault();
  opts[at]?.classList.remove("at");
  const to = opts[(at + (e.key === "ArrowDown" ? 1 : -1) + opts.length) % opts.length];
  to?.classList.add("at");
  to?.scrollIntoView({ block: "nearest" });
});
document.addEventListener("pointerdown", (e) => { if (!e.target.closest("#pick, #project, #where")) unpick(false); });

$("#project").addEventListener("click", async () => {
  if (!$("#pick").hidden) return unpick();
  try { projects = (await Page.ask("projects")).projects; } catch (e) { return quietly(e); }
  heading();
  const own = Boolean(state.settings?.own?.[project]);
  pick($("#project"), [
    { items: projects.map((p) => ({ title: p.name, on: p.id === project, act: () => Page.ask("turn", { window: here, project: p.id }).catch(quietly) })) },
    { name: nameOf(project), items: [{ title: own ? "Share logins with other projects" : "Its own logins", always: true, act: () => Page.ask("own", { project, on: !own }).then(() => note(own ? "New tabs share your logins" : "New tabs keep logins of their own")).catch(quietly) }] },
  ]);
});
const front = async () => (await browser.tabs.query({ active: true, windowId: here }))[0];
async function save(to, name) {
  const tab = await front();
  if (!Plan.web(tab?.url)) return note("Not a web page", true);
  Page.talaris("save", { project, url: tab.url, title: tab.title, ...(to ? { to } : {}) })
    .then(({ saved }) => { note(saved.already ? `Already in ${plain(saved.title)}` : `Saved to ${plain(name || saved.title)}`); drawLinks(); }).catch(quietly);
}
$("#save").addEventListener("click", () => save());
$("#where").addEventListener("click", async () => {
  if (!$("#pick").hidden) return unpick();
  await drawNotes();
  if (!places) return;
  const some = (kind, list) => list.map((x) => ({ title: plain(x.title), where: kind === "page" ? x.where : null, act: () => save({ kind, where: x.where }, x.title) }));
  pick($("#where"), [
    { items: [{ title: "Links", act: () => save() }, { title: "New task", always: true, act: async (typed) => {
      const tab = await front();
      if (!Plan.web(tab?.url)) return note("Not a web page", true);
      Page.talaris("task-new", { project, title: typed || tab.title, notes: `[${tab.title.replace(/[[\]]/g, "")}](${tab.url.replace(/\(/g, "%28").replace(/\)/g, "%29")})` }).then(() => { note("Task made"); drawTasks(); drawLinks(); }).catch(quietly);
    } }] },
    { name: "Notes", items: some("page", places.pages.filter((p) => !/^(Pages\/)?Links$/.test(p.where))) },
    { name: "Canvases", items: some("canvas", places.canvases) },
    { name: "Tasks", items: some("task", places.tasks) },
  ]);
});

// ---------------------------------------------------------------- Morgan

let morgan = "Morgan", answer = null, busy = false, given = null, mine = 0;
const bottom = () => { const t = $("#talk"); t.scrollTop = t.scrollHeight; };
const say = (cls, ...kids) => { const e = el("div", { class: `said ${cls}` }, ...kids); $("#talk").append(e); bottom(); return e; };
function setBusy(on) {
  busy = on;
  $("#send").textContent = on ? "Stop" : "Ask";
}
function heard(e) {
  // Only what was asked from a sidebar: a conversation spoken aloud stays where it is heard.
  if (!mine) return;
  if (e.type === "partial" || e.type === "assistant") {
    answer ||= say("morgan");
    answer.replaceChildren(Markdown.draw(e.text, visit));
    bottom();
    if (e.type === "assistant") { answer = null; setBusy(false); }
  } else if (e.type === "error") { say("bad", e.message || "That did not work"); answer = null; setBusy(false); }
  else if (e.type === "confirm" && e.done === undefined) say("small", `${morgan} is waiting for a yes`);
  else if (e.type === "state" && e.state === "idle" && busy && !answer) setTimeout(() => { if (!answer) setBusy(false); }, 500);
}
function give(page) {
  given = page;
  $("#given").hidden = !page;
  $("#given span").textContent = page ? `${page.chosen ? "Selection from " : ""}${page.title || page.url}` : "";
}
$("#given button").addEventListener("click", () => { give(null); pressRead(false); });
const pressRead = (on) => $("#read").setAttribute("aria-pressed", String(on));
$("#read").addEventListener("click", async () => {
  if ($("#read").getAttribute("aria-pressed") === "true") { pressRead(false); return give(null); }
  // Firefox asks, the first time, whether the add-on may read pages at all; it has to be asked in the press itself.
  if (!await browser.permissions.request({ origins: ["<all_urls>"] })) return;
  const got = await Page.ask("read", { window: here }).catch((e) => ({ refused: e.message }));
  if (got.refused) return note(got.refused, true);
  pressRead(true);
  give({ title: got.title, url: got.url, text: got.chosen || got.text, chosen: Boolean(got.chosen) });
});
$("#fresh").addEventListener("click", () => { mine++; Page.talaris("new").then(() => { $("#talk").replaceChildren(); answer = null; setBusy(false); }).catch(quietly); });
$("#ask").addEventListener("submit", (e) => {
  e.preventDefault();
  if (busy) { Page.talaris("stop").catch(quietly); answer = null; return setBusy(false); }
  const box = $("#ask textarea"), text = box.value.trim();
  if (!text) return;
  say("you", text);
  if (given) say("small", `Read: ${given.title || given.url}`);
  mine++;
  setBusy(true);
  Page.talaris("ask", { text, ...(given ? { page: { title: given.title, url: given.url, text: given.text } } : {}) }).catch((err) => { say("bad", err.message); setBusy(false); });
  box.value = "";
  give(null);
  pressRead(false);
});
$("#ask textarea").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("#ask").requestSubmit(); } });

function view(which) {
  for (const v of ["project", "morgan"]) {
    $(`#view-${v}`).hidden = v !== which;
    $(`#tab-${v}`).setAttribute("aria-selected", String(v === which));
    $(`#tab-${v}`).tabIndex = v === which ? 0 : -1;
  }
  if (which === "morgan") {
    $("#ask textarea").focus();
    Page.talaris("morgan").then((r) => { morgan = r.name; $("#tab-morgan").textContent = morgan; $("#ask textarea").placeholder = `Ask ${morgan}`; if (!r.here) note(`${morgan} is not running`, true); }).catch(quietly);
  }
}
for (const v of ["project", "morgan"]) $(`#tab-${v}`).addEventListener("click", () => view(v));
$("nav").addEventListener("keydown", (e) => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { const to = $("nav [aria-selected=false]"); view(to.id.slice(4)); to.focus(); } });
function intended(i) {
  if (!i?.morgan) return;
  view("morgan");
  if (i.page) give(i.page);
}

// ---------------------------------------------------------------- begun, and told

function told(s) {
  const back = !state.here && s.here;
  state = s;
  if (s.look) Look.apply(s.look);
  heading();
  return back;
}
Page.hear((m) => {
  if (m.state) {
    if (told(m.state)) { if (!project) project = m.state.project?.id || null; heading(); refresh(); }
    else if (!m.state.here) refresh();
  }
  if ("window" in m && m.window === here) setProject(m.project || state.project?.id || null);
  if (m.links === project) drawLinks();
  if (m.sets) drawSets();
  if (m.error) note(m.error, true);
  if (m.morgan) heard(m.morgan);
  if (m.intent?.window === here) intended(m.intent);
});
(async () => {
  here = (await browser.windows.getCurrent()).id;
  const s = await Page.ask("start", { window: here });
  told(s.state);
  project = s.project;
  refresh();
  heading();
  if (s.intent) intended(s.intent);
  Page.ask("projects").then((r) => { projects = r.projects; heading(); }).catch(() => {});
})();
