// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// `@` everywhere text is written — a writing page, a canvas note, a task's
// title and notes: what the editor's picker (editor.js, `mentions`) asks of
// the core, through whichever page's door to it (`api(method, path, body)`).
//
// What it finds (`/mentionables`): the store's entities, and every project's
// writing pages and canvases — the current project's first. A page or a
// canvas becomes an entity when it is first linked (`/entities/place`).
// People are also found where the invitee picker finds them: the address
// books and everyone met in the calendars (`/people/find`, answered by the
// surfaces process, which holds the calendar). One who is not a person here
// yet is made on being chosen, by address — so never made twice.
//
// A mention clicked opens where it lives — a page or a canvas in its project
// (`openPlace`) — or else its card (peek.js), unless the page has its own way
// to open a thing (the Tasks panel opens a task in its editor).
//
// `opts`: {project: () => id, openPlace: ({kind, project, where}) => …, openPerson: (id) => …,
// openTask: (id) => …, openEvent: (calendar, uid, start) => …, tags: true where `#` offers tags}. A
// page sets them once as `window.talarisMentionDefaults`, so a picker made
// without them (a canvas note, inside the drawer) still has them; a picker's
// own are laid over those, so passing one does not lose the rest.

"use strict";

window.TalarisMentions = (api, open, opts) => {
  const o = () => ({ ...(window.talarisMentionDefaults || {}), ...(opts || {}) });
  const project = () => (o().project ? o().project() || "" : "");
  // First name first, however the address book has it ("Cruz, Melissa"), as the core names those it knows (names.ts).
  const said = (name) => { const m = /^([^,]+),\s*([^,]+)$/.exec(name.trim()); return m && !/^(jr|sr|i{2,3}|iv|ph\.?d|ed\.?d|m\.?d|esq)\.?$/i.test(m[2].trim()) ? `${m[2].trim()} ${m[1].trim()}` : name.trim(); };
  const WORD = { page: "page", canvas: "canvas", thread: "conversation" };
  return {
    async search(query) {
      let [found, people] = await Promise.all([
        api("GET", `/mentionables?q=${encodeURIComponent(query)}&project=${encodeURIComponent(project())}&limit=20`).catch(() => []),
        query.trim().length >= 2 ? api("GET", `/people/find?q=${encodeURIComponent(query.trim())}`).catch(() => []) : [],
      ]);
      const out = (found || []).map((f) => {
        const detail = f.kind === "thread" ? "conversation with Morgan"
          : WORD[f.kind] ? (f.here ? WORD[f.kind] : `${WORD[f.kind]} · ${f.projectName || "another project"}`) : undefined;
        if (f.id) return { id: f.id, title: f.title, kind: f.kind, detail, cited: f.cited || 0 };
        return {
          id: "", title: f.title, kind: f.kind, detail,
          make: async () => { const made = await api("POST", "/entities/place", { kind: f.kind, project: f.project, where: f.where, title: f.title }); return { id: made.id, title: f.title }; },
        };
      });
      // By name, or the address before its @: "sch" is Schutt, not everyone at a school district.
      const q = query.trim().toLowerCase();
      // An address book's "name" is sometimes just another address: then there is none.
      people = (people || []).map((p) => ({ email: p.email, name: p.name && !p.name.includes("@") ? said(p.name) : "" }))
        .filter((p) => Kit.matches(q, p.name, p.email.split("@")[0]));
      if (!people.length) return out;
      const known = await api("POST", "/entities/people/known", { emails: people.map((p) => p.email) }).catch(() => ({}));
      const have = new Set(out.map((x) => x.id).filter(Boolean));
      // People first after the closest matches: a found person already here
      // joins as itself; one only in an address book, by name and address.
      const extra = [];
      for (const p of people) {
        const k = known[p.email.toLowerCase()];
        if (k) {
          if (!have.has(k.id)) { have.add(k.id); extra.push({ id: k.id, title: k.title, kind: "contact", cited: k.cited || 0 }); }
          continue;
        }
        extra.push({
          id: "", title: p.name || p.email, kind: "contact", detail: p.name ? p.email : "address book",
          make: async () => { const made = await api("POST", "/entities/person", { email: p.email, name: p.name || undefined }); return { id: made.id, title: p.name || p.email }; },
        });
      }
      // In the core's order (what is called just this, then the most often cited); one found here and cited, among them by
      // its count; those never cited after the cited and the closest matches.
      for (const e of extra.filter((x) => x.cited)) {
        const at = out.findIndex((x) => (x.cited || 0) < e.cited && x.title.toLowerCase() !== q);
        out.splice(at < 0 ? out.length : at, 0, e);
      }
      const first = Math.max(4, out.filter((x) => x.cited).length);
      return [...out.slice(0, first), ...extra.filter((x) => !x.cited), ...out.slice(first)].slice(0, 10);
    },
    // The tags there are, most used first (`/tags`): what `#` offers as it is typed (editor.js) — only where a
    // `#word` becomes a tag when saved, a writing page (`opts.tags`); elsewhere `#` is only typed.
    ...(opts && opts.tags ? { async tags() {
      const all = await api("GET", "/tags").catch(() => []);
      return (all || []).map((t) => t.tag).filter(Boolean);
    } } : {}),
    async create(name, kind) {
      // A task is made as tasks are (its default status); the rest as entities of their role.
      const made = kind === "task"
        ? await api("POST", "/tasks", { title: name })
        : await api("POST", "/entities", { role: kind, slots: { title: name } });
      return { id: made.id, title: name };
    },
    async open(id) {
      if (open) { open(id); return; }
      const openPlace = o().openPlace;
      const place = openPlace ? await api("GET", `/entities/${encodeURIComponent(id)}/place`).catch(() => null) : null;
      if (place) openPlace(place);
      else if (window.Peek) Peek.show(id, api, { openPlace, openPerson: o().openPerson, openTask: o().openTask, openEvent: o().openEvent, openUrl: o().openUrl });
    },
  };
};
