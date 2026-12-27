// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * Web links (docs/DESIGN.md, *The browser*): the web pages a project points at, gathered from where they are written.
 *
 * **A bookmark is a link in a note.** There is no bookmark type and no list kept apart: a page saved from the browser
 * is a line of Markdown, `- [title](address)`, in the project's own page called Links, or in the page, the task or the
 * canvas chosen. So it syncs, is searched, versioned and edited as any words are, and a link typed by hand in a note
 * is as much the project's as one saved.
 *
 * **Read, not kept.** What a project links is read from its words when asked: its writing pages, the things filed
 * under it (a task's notes, an event's), and its canvases. A mention (`talaris:`) and a file (`talaris-file:`) are
 * links too, but not to the web, and are not here; nor is a picture's address.
 *
 * **Today's** are the links in today's events, whichever project they are for — a meeting's own first.
 */

import type { CanvasItem, CanvasNode, PageNode } from "@talaris/model";
import { viewRange } from "./calendar-view.js";
import { canvasName, canvasTree, projectCanvases, readCanvas, writeCanvas } from "./canvases.js";
import { allRecords, getEntity, kindOfEntity, titleOf, type Entity } from "./entities.js";
import { BadRequest, Conflict, NotFound } from "./errors.js";
import { filedUnder, projectEntity } from "./filing.js";
import { placeOf } from "./mentionables.js";
import { plain } from "./mentions.js";
import { dayWritten, ensurePagesFolder } from "./notes.js";
import { newId } from "./store.js";
import { ownEvents, takenElsewhere } from "./own-calendar.js";
import { createPage, pageModified, pageTree, readPage, setPageNaming, writePage } from "./pages.js";
import { PAGES, findProject, withProjectsKept, writableProject } from "./projects.js";
import { isComplete, notesOf, shapeOf, updateTask } from "./tasks.js";

/** The page of a project's a link is saved to, unless somewhere else is said. */
export const LINKS = "Links";

export interface Found { url: string; title: string }

/** A Markdown link or picture; an HTML link; an address as it is. In that order, so one inside another is met once.
 *  Each part held to a length, so a text made to be slow to read is not. */
const ANY = () => new RegExp([
  String.raw`(!?)\[((?:[^\[\]\n]|\[[^\[\]\n]{0,300}\]){0,500})\]\((https?:\/\/(?:[^\s()<>]|\([^\s()<>]*\))+)(?:\s+"[^"\n]*")?\)`,
  String.raw`<a\b[^>]{0,500}?\bhref=["'](https?:[^"'\s]+)["'][^>]*>([^<]*)`,
  String.raw`(https?:\/\/[^\s<>"'\x60]{1,4000})`,
].join("|"), "gi");

/** An address as written in a sentence, without the sentence's punctuation: a closing bracket stays only if it was opened. */
function trimmed(url: string): string {
  let u = url;
  for (;;) {
    const last = u.at(-1)!;
    const open = { ")": "(", "]": "[", "}": "{" }[last];
    if (/[.,;:!?*_|\\]/.test(last) || (open && u.split(open).length < u.split(last).length)) u = u.slice(0, -1);
    else return u;
  }
}

/** Where an address leads, out of the wrapping a mail or calendar service puts round it (Outlook's Safe Links, Google's). */
export function unwrapped(address: string): string | null {
  let u: URL;
  try { u = new URL(address); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const inner = u.hostname.endsWith(".safelinks.protection.outlook.com") ? u.searchParams.get("url")
    : /^(www\.)?google\.[a-z.]+$/.test(u.hostname) && u.pathname === "/url" ? u.searchParams.get("q") ?? u.searchParams.get("url") : null;
  if (inner && /^https?:\/\//i.test(inner)) { try { return new URL(inner).href; } catch { /* the wrapping, then */ } }
  return u.href;
}

/** Two addresses of one page are one: no trailing slash, no trackers' parameters, the host's `www.` as none. */
export function linkKey(url: string): string {
  try {
    const u = new URL(url);
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$|mc_[ce]id$)/i.test(k)) u.searchParams.delete(k);
    return `${u.hostname.replace(/^www\./, "")}${u.port ? `:${u.port}` : ""}${u.pathname.replace(/\/+$/, "")}${u.search}${u.hash}`;
  } catch {
    return url;
  }
}

/** An address as words, for a link with no title: its site and the last of its path. */
function said(url: string): string {
  try {
    const u = new URL(url);
    const last = u.pathname.split("/").filter(Boolean).pop() ?? "";
    let word = last;
    try { word = decodeURIComponent(last); } catch { /* as it is */ }
    const host = u.hostname.replace(/^www\./, "");
    return word && word.length <= 60 ? `${host} · ${word}` : host;
  } catch {
    return url;
  }
}

/** The web links in a text, in order, each address once: its Markdown title, or its address in words. */
export function linksIn(text: string): Found[] {
  if (!/https?:/i.test(text)) return [];
  const out = new Map<string, Found & { named: boolean }>();
  for (const m of text.matchAll(ANY())) {
    if (m[1] === "!") continue; // a picture
    const raw = m[3] ?? m[4]?.replace(/&amp;/g, "&") ?? trimmed(m[6]!);
    const url = unwrapped(raw);
    if (!url) continue;
    const words = plain(m[2] ?? m[5] ?? "").replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/[*_`]/g, "").replace(/\s+/g, " ").trim();
    const named = Boolean(words) && !/^https?:\/\//i.test(words);
    const key = linkKey(url);
    const had = out.get(key);
    // The same page twice: the one that was given a name.
    if (!had || (named && !had.named)) out.set(key, { url: had?.url ?? url, title: named ? words : said(url), named });
  }
  return [...out.values()].map(({ url, title }) => ({ url, title }));
}

// ------------------------------------------------------------ a project's

/** Where a link is written: a page (`where` its path), a canvas (its id), or a thing (`task`, `event`…, its id). */
export interface From { kind: string; project?: string; where: string; title: string; updated: string; done?: boolean }
export interface ProjectLink extends Found {
  /** Every place it is written, the last written first. */
  from: From[];
  /** On the project's Links page. */
  saved: boolean;
}

const flat = (nodes: PageNode[]): PageNode[] => nodes.flatMap((n) => [n, ...flat(n.children)]);
/** A page's words, or none where they cannot be read (a sealed project's, locked). */
const wordsOf = (project: string, path: string): string => { try { return readPage(project, path); } catch { return ""; } };
/** Everything an entity says: each of its fields that is words. Read by what it holds, not by what type it is. */
function entityWords(o: Entity): string {
  const bits: string[] = typeof o.content === "string" ? [o.content] : [];
  for (const v of Object.values(o.properties)) {
    for (const x of Array.isArray(v) ? v : [v]) if (typeof x === "string" && x.includes("http")) bits.push(x);
  }
  return bits.join("\n");
}

/** The path of the project's Links page: at the top of its writing, or among Home's Pages. */
export const linksPath = (projectId: string): string => (findProject(projectId).home ? `${PAGES}/${LINKS}` : LINKS);

export function projectLinks(projectId: string): ProjectLink[] {
  return withProjectsKept(() => {
    findProject(projectId);
    const out = new Map<string, ProjectLink>();
    const mine = linksPath(projectId);
    const put = (text: string, from: From) => {
      for (const l of linksIn(text)) {
        const key = linkKey(l.url);
        const had = out.get(key);
        const saved = from.kind === "page" && from.project === projectId && from.where === mine;
        if (!had) out.set(key, { ...l, from: [from], saved });
        else {
          had.from.push(from);
          if (saved) { had.saved = true; had.title = l.title; }
        }
      }
    };
    for (const p of flat(pageTree(projectId))) {
      put(wordsOf(projectId, p.path), { kind: "page", project: projectId, where: p.path, title: p.title, updated: p.modified ?? "" });
    }
    const entity = projectEntity(projectId)?.id;
    if (entity) {
      for (const { object: o } of allRecords()) {
        if (o.stub || o.archived || !filedUnder(o).includes(entity)) continue;
        const at = placeOf(o);
        // A page standing in the store: its words are its file's, and this project's own were read above.
        if (at?.kind === "page") {
          if (at.project !== projectId) put(wordsOf(at.project, at.where), { kind: "page", project: at.project, where: at.where, title: titleOf(o), updated: pageModified(at.project, at.where) });
          continue;
        }
        if (at) continue;
        put(entityWords(o), { kind: kindOfEntity(o), where: o.id, title: titleOf(o), updated: o.updated, ...(shapeOf(o) && isComplete(o) ? { done: true } : {}) });
      }
    }
    const changed = new Map<string, string>();
    const walk = (n: CanvasNode): void => { changed.set(n.id, n.modified ?? ""); n.children.forEach(walk); };
    walk(canvasTree(projectId));
    for (const c of projectCanvases(projectId)) {
      const text = c.items.filter((i) => i.kind !== "card" && typeof i.text === "string").map((i) => i.text).join("\n");
      put(text, { kind: "canvas", project: projectId, where: c.id, title: canvasName(projectId, c), updated: changed.get(c.id) ?? "" });
    }
    const links = [...out.values()];
    for (const l of links) l.from.sort((a, b) => b.updated.localeCompare(a.updated));
    return links.sort((a, b) => b.from[0]!.updated.localeCompare(a.from[0]!.updated));
  });
}

// ------------------------------------------------------------ saving one

/** Where to save: a page by its path, a canvas or a task by its id; none, the project's Links page. */
export interface To { kind?: "page" | "canvas" | "task"; where?: string }
export interface Saved { kind: "page" | "canvas" | "task"; project: string; where: string; title: string; already: boolean }

/** A link as a line of Markdown, whatever its title and address hold. */
export function linkText(url: string, title: string): string {
  const name = title.replace(/[[\]\\]/g, "").replace(/\s+/g, " ").trim().slice(0, 200) || said(url);
  return `[${name}](${url.replace(/\(/g, "%28").replace(/\)/g, "%29")})`;
}
/** A text with the link added below: on from a list it ends in, else a list of its own. */
function withLine(text: string, line: string): string {
  const body = text.replace(/\s+$/, "");
  if (!body) return `- ${line}\n`;
  const last = body.slice(body.lastIndexOf("\n") + 1);
  return `${body}${/^\s*([-*+]|\d+[.)])\s/.test(last) ? "\n" : "\n\n"}- ${line}\n`;
}
const holds = (text: string, url: string) => linksIn(text).some((l) => linkKey(l.url) === linkKey(url));

export function saveLink(projectId: string, link: { url?: string; title?: string; to?: To }): Saved {
  const url = link.url ? unwrapped(link.url) : null;
  if (!url) throw new BadRequest("a link has a web address");
  const line = linkText(url, link.title ?? "");
  const kind = link.to?.kind ?? "page";
  const where = link.to?.where ?? "";

  if (kind === "task") {
    const o = getEntity(where);
    if (!shapeOf(o)) throw new Conflict("not a task");
    const already = holds(notesOf(o), url);
    if (!already) updateTask(where, { body: withLine(notesOf(o), line).trimEnd() });
    return { kind, project: projectId, where, title: titleOf(o), already };
  }
  writableProject(projectId);
  if (kind === "canvas") {
    const doc = readCanvas(projectId, where);
    const already = doc.items.some((i) => typeof i.text === "string" && holds(i.text, url));
    if (!already) {
      // Below everything, at its left: where the next one saved goes under it.
      const low = doc.items.length ? Math.max(...doc.items.map((i) => i.y + i.h)) + 30 : 0;
      const left = doc.items.length ? Math.min(...doc.items.map((i) => i.x)) : 0;
      const item: CanvasItem = { id: newId("it"), x: left, y: low, w: 260, h: 80, text: line };
      writeCanvas(projectId, { ...doc, items: [...doc.items, item] });
    }
    return { kind, project: projectId, where, title: canvasName(projectId, doc), already };
  }
  if (kind !== "page") throw new BadRequest("a link is saved to a page, a task or a canvas");
  let path = where || linksPath(projectId);
  let text = "";
  try { text = readPage(projectId, path); } catch (e) {
    // The Links page is made the first time there is a link for it; any other has to be there.
    if (!(e instanceof NotFound) || where) throw e;
    const home = findProject(projectId).home;
    if (home) ensurePagesFolder();
    path = createPage(projectId, home ? PAGES : null, LINKS).path;
    setPageNaming(projectId, path, "you"); // not renamed by its first link (titles.ts)
  }
  const already = holds(text, url);
  if (!already) {
    writePage(projectId, path, withLine(text, line));
    dayWritten(projectId, path);
  }
  return { kind, project: projectId, where: path, title: path.split("/").pop()!, already };
}

/** A saved link taken off the project's Links page: its line, where it is alone on it, else the link in the line. */
export function unsaveLink(projectId: string, url: string): { removed: boolean } {
  writableProject(projectId);
  const path = linksPath(projectId);
  let text: string;
  try { text = readPage(projectId, path); } catch { return { removed: false }; }
  const lines = text.split("\n");
  const kept = lines.filter((l) => !(holds(l, url) && linksIn(l).length === 1));
  if (kept.length === lines.length) return { removed: false };
  writePage(projectId, path, kept.join("\n"));
  return { removed: true };
}

// ------------------------------------------------------------ today's events'

export interface EventLinks {
  title: string; start: number; end: number; allDay: boolean;
  /** To open its card: its calendar, its uid and occurrence. */
  calendar: string; uid: string; rid: string;
  links: (Found & { meeting: boolean })[];
}

/** The meeting service an address joins, in its button's words; none, it is a page like any other. (kit.js, linkName.) */
export function meetingName(url: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  const host = u.hostname.replace(/^www\./, "");
  if (/(^|\.)zoom\.(us|com)$/.test(host)) return /^\/(j|my|s|w|wc)\//.test(u.pathname) ? "Join Zoom" : null;
  if (host === "meet.google.com") return u.pathname.length > 1 ? "Join Meet" : null;
  if (/(^|\.)teams\.(microsoft|live)\.com$/.test(host)) return /^\/(l\/meetup-join|meet)\//.test(u.pathname) ? "Join Teams" : null;
  if (/(^|\.)webex\.com$/.test(host)) return /\/(j\.php|meet\/|join\/|wbxmjs\/)/.test(u.pathname) || u.searchParams.has("MTID") ? "Join Webex" : null;
  if (/(^|\.)(gotomeet\.me|meet\.goto\.com|whereby\.com)$/.test(host) && u.pathname.length > 1) return "Join";
  return null;
}
/** What an invitation adds round its meeting: dial-in numbers, options, help. Nobody means to open these from a list. */
function boilerplate(url: string): boolean {
  const u = new URL(url);
  const host = u.hostname.replace(/^www\./, "");
  return /(^|\.)zoom\.(us|com)$/.test(host) || /(^|\.)teams\.(microsoft|live)\.com$/.test(host) || /(^|\.)webex\.com$/.test(host)
    || host === "tel.meet" || host === "dialin.teams.microsoft.com" || host === "support.google.com"
    || (host === "aka.ms" && /jointeams|teams|lync/i.test(u.pathname)) || (host === "calendar.google.com" && u.pathname.startsWith("/calendar"))
    || (/(^|\.)microsoft\.com$/.test(host) && /microsoft-teams|\/meet/i.test(u.pathname));
}

/** An event's links: the one that joins it first (one, however many times the invitation says it), then its others. */
export function eventLinks(location: string, notes: string): (Found & { meeting: boolean })[] {
  const all = linksIn(`${location}\n${notes}`);
  const join = all.map((l) => ({ l, name: meetingName(l.url) })).find((x) => x.name);
  return [
    ...(join ? [{ url: join.l.url, title: join.name!, meeting: true }] : []),
    ...all.filter((l) => !meetingName(l.url) && !boilerplate(l.url)).map((l) => ({ ...l, meeting: false })),
  ];
}

/** The events of the day `at` is in that have links, by when they start; all-day ones last. */
export function todayLinks(at = new Date()): EventLinks[] {
  const from = new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime();
  const to = new Date(at.getFullYear(), at.getMonth(), at.getDate() + 1).getTime();
  const taken = takenElsewhere();
  // An event of an account's that one of Talaris's own stands for is shown once, as the calendar does.
  const elsewhere = (e: { calendar: string; uid: string; rid?: string }) =>
    taken.some((k) => k === `${e.calendar}/${e.uid}/${e.rid ?? ""}` || k === `${e.calendar}/${e.uid}/` || k === `*/${e.uid}/`);
  const events = [...viewRange(from, to).items.filter((e) => !elsewhere(e)), ...ownEvents(from, to)] as Record<string, unknown>[];
  const out: EventLinks[] = [];
  for (const e of events) {
    const start = Number(e.start), end = Number(e.end);
    // One that only touches the day — over at midnight, or starting at the next — is not in it.
    if (start >= to || (end <= from && start < from)) continue;
    const links = eventLinks(String(e.location ?? ""), String(e.notes ?? ""));
    if (links.length) out.push({ title: plain(String(e.title ?? "")), start, end, allDay: Boolean(e.allDay), calendar: String(e.calendar ?? ""), uid: String(e.uid ?? ""), rid: String(e.rid ?? ""), links });
  }
  return out.sort((a, b) => Number(a.allDay) - Number(b.allDay) || a.start - b.start || a.title.localeCompare(b.title));
}
