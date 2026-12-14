// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The Library: the one chosen — a project with nothing in it chosen, what it is about and what it is in. Loaded after filespanel.js, as one of its parts (filespanel.html); they share the page's names
// — `$`, `api`, `bridge`, `project`, `rows`, `say`, `draw` — as one closure did before (spaghetti audit, 2026-12-14).

"use strict";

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
  const aboutHost = el("div");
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
  const linkedHost = el("div");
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
    const host = el("div");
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
