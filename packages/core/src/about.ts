// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * What Glance shows round a thing, written out in words: what goes to Morgan with an `@` in a message ("Tell me about
 * @Lorraine"), so the answer draws on all of it — tasks with their dates, meetings to come and past, what the notes and
 * pages that name them say there, files, projects. One step out, as Glance opens, and leaving out what Settings has
 * Glance leave out (shown.ts). Held to a size: the most current of each kind, and how many more there are.
 */

import { eventTimes } from "./context.js";
import { getEntity, types } from "./entities.js";
import { glanceAround, type GlanceNode } from "./glance.js";
import { mentionsIn, plain } from "./mentions.js";
import { readPage } from "./pages.js";
import { ensureHome } from "./projects.js";

export const MOST_ABOUT = 12_000;
const EXCERPTS = 12;
const EXCERPT = 600;

const pad = (n: number) => String(n).padStart(2, "0");
const day = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso.slice(0, 10) : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
/** A time as it reads here; a date alone as it is written. */
const when = (start: string, allDay?: boolean) => {
  if (allDay || start.length <= 10) return start.slice(0, 10);
  const d = new Date(start);
  return Number.isNaN(d.getTime()) ? start : `${day(start)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** Where a text names a thing: each paragraph that does, or, of a long one, the lines. "" where it does not. */
export function passagesNaming(text: string, id: string, most = EXCERPT): string {
  const has = (s: string) => mentionsIn(s).some((m) => m.id === id);
  const found = text.split(/\n\s*\n/).filter(has)
    .map((p) => (p.length > most ? p.split("\n").filter(has).join("\n") : p));
  const said = plain(found.join("\n")).replace(/\s*\n\s*/g, " / ").trim();
  return said.length > most ? `${said.slice(0, most)}…` : said;
}

/** An entity's own words, by its type's declared body (never by a field's name). */
function bodyOf(id: string): string {
  const o = getEntity(id);
  const key = types().find((t) => t.id === o.type)?.profiles?.note?.body;
  const v = typeof key === "string" ? o.properties[key] : "";
  return typeof v === "string" ? v : "";
}

/** The words of a note or page on this thing: where it names it, or, tied some other way, how it begins. */
function excerpt(n: GlanceNode, id: string): string {
  try {
    const text = n.place?.kind === "page" ? readPage(n.place.project, n.place.where) : n.id ? bodyOf(n.id) : "";
    if (!text) return "";
    const named = passagesNaming(text, id);
    if (named) return named;
    const start = plain(text).replace(/\s*\n\s*/g, " / ").trim();
    return start.length > 200 ? `${start.slice(0, 200)}…` : start;
  } catch {
    return ""; // sealed and locked, or gone
  }
}

export function aboutEntity(id: string, most = MOST_ABOUT, now = Date.now()): string {
  const me = getEntity(id);
  const g = glanceAround(ensureHome().id, me);
  const near = g.nodes.filter((n) => n.key !== g.root);
  const of = (...kinds: string[]) => near.filter((n) => kinds.includes(n.kind));
  const latest = (a: GlanceNode, b: GlanceNode) => (b.updated || "").localeCompare(a.updated || "");
  const parts: string[] = [];
  const section = (head: string, lines: string[], keep: number, how = "") => {
    if (!lines.length) return;
    const more = lines.length - keep;
    parts.push(`${head} (${lines.length}${more > 0 ? `; ${how || "the most recent"} ${keep} here` : ""}):\n${lines.slice(0, keep).map((l) => `- ${l}`).join("\n")}`);
  };

  // What there is to do, soonest due first; then what is done.
  const tasks = of("task");
  section("Open tasks", tasks.filter((n) => !n.done).sort((a, b) => (a.due || "9").localeCompare(b.due || "9"))
    .map((n) => `${n.title}${n.due ? ` — due ${n.due.slice(0, 10)}` : ""}`), 25, "the soonest");
  section("Finished tasks", tasks.filter((n) => n.done).sort(latest).map((n) => n.title), 8);

  // Meetings: to come, the nearest first; then past, the latest first.
  const events = of("event").flatMap((n) => {
    if (!n.id) return [];
    const { start = "", allDay } = eventTimes(getEntity(n.id));
    return [{ title: n.title, start, allDay, at: Date.parse(allDay ? `${start.slice(0, 10)}T23:59` : start) || 0 }];
  });
  const said = (e: (typeof events)[number]) => `${e.start ? `${when(e.start, e.allDay)} — ` : ""}${e.title}`;
  section("Coming events", events.filter((e) => e.at >= now).sort((a, b) => a.at - b.at).map(said), 15, "the nearest");
  section("Past events", events.filter((e) => e.at < now).sort((a, b) => b.at - a.at).map(said), 20);

  // What is written, with what it says of this.
  const written = of("page", "note").sort(latest);
  section("Notes and pages", written.map((n, i) => {
    const words = i < EXCERPTS ? excerpt(n, id) : "";
    return `${n.title}${n.updated ? ` (${day(n.updated)})` : ""}${words ? `: ${words}` : ""}`;
  }), 25);

  for (const [head, kinds] of [["People", ["contact", "person"]], ["Organizations", ["organization"]], ["Projects", ["project"]],
    ["Conversations with Morgan", ["conversation"]], ["Canvases", ["canvas"]], ["Files", ["file"]]] as const) {
    section(head, of(...kinds).sort(latest).map((n) => n.title), 20);
  }
  const known = new Set(["task", "event", "page", "note", "contact", "person", "organization", "project", "conversation", "canvas", "file"]);
  section("Other things", near.filter((n) => !known.has(n.kind)).map((n) => `${n.title} (${n.kind})`), 15);
  if (g.hidden) parts.push(`(${g.hidden} finished, archived or older things are not listed.)`);

  const text = parts.length ? parts.join("\n\n") : "Nothing else in Talaris is connected to it.";
  return text.length > most ? `${text.slice(0, most)}\n…(cut)` : text;
}
