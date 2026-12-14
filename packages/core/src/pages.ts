// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import type { PageNode } from "@talaris/model";
import { MACHINERY, WRITING, stamp } from "./paths.js";
import { PAGES, attachedFile, findProject, pagesPlace } from "./projects.js";
import { Conflict, NotFound } from "./errors.js";
import { readBytes, readJson, readText, writeAtomic, writeJson } from "./store.js";
import { movedText, syncText } from "./mentions.js";
import { copiedTree, movedTree, removedTree } from "./project-records.js";
import { membersMoved } from "./filelists.js";
import { starredPageMoved } from "./starred.js";
import { addInlineTags, forgetPages, pageTags, setPageTags } from "./tags.js";
import { listVersions, readVersion, saveVersion, versionDir } from "./versions.js";

/**
 * Writing pages are Markdown files in the project's visible `Writing/` folder,
 * and they nest: a page's children live in a folder of its name beside it —
 * `Camp rules.md` and `Camp rules/`. So the tree reads the same in a file
 * manager as in the drawer, and other applications can open any page.
 *
 * The file system keeps no order, so **sibling order is Talaris's**, kept in
 * `.talaris/writing-order.json` by parent path. A page that arrives from
 * outside — written by another app, synced in — is not in that list and is
 * shown at the end, never ignored.
 */

const ORDER = "writing-order.json";
/**
 * How a page looks — its paper's color — kept by path in
 * `.talaris/writing-look.json`, not in the page: the Markdown file stays
 * exactly what was written, and other applications open it unchanged. Beside
 * it, what the list knows of the page: when it was made, and whether it is
 * starred. A page from outside has no made time here; the file's own birth
 * time stands in.
 */
const LOOK = "writing-look.json";
/**
 * `named`: you gave it its name (Rename…), which then stays; `auto`: its name is its first sentence, kept so as it is
 * written (titles.ts). A page with neither is named by you unless its name is the stamp it was made with.
 */
type Look = Record<string, { paper?: string | null; created?: string; starred?: boolean; named?: boolean; auto?: boolean }>;

function readLook(folder: string): Look {
  try {
    return readJson<Look>(join(folder, MACHINERY, LOOK));
  } catch {
    return {};
  }
}

/** A page's look: `{ paper }`, a `#rrggbb` or null for the theme's paper. */
/** Who names a page: you (`named`), or its first sentence (`auto`) — titles.ts. */
export function pageNaming(projectId: string, path: string): { named: boolean; auto: boolean } {
  const { folder } = pagesPlace(projectId);
  const l = readLook(folder)[safe(path)] ?? {};
  return { named: l.named === true, auto: l.auto === true };
}
export function setPageNaming(projectId: string, path: string, by: "you" | "words"): void {
  const { folder } = pagesPlace(projectId, true);
  const all = readLook(folder);
  const key = safe(path);
  const { named: _n, auto: _a, ...rest } = all[key] ?? {};
  all[key] = { ...rest, ...(by === "you" ? { named: true } : { auto: true }) };
  writeJson(join(folder, MACHINERY, LOOK), all);
}

export function pageLook(projectId: string, path: string): { paper: string | null } {
  const { folder } = pagesPlace(projectId);
  return { paper: readLook(folder)[safe(path)]?.paper ?? null };
}

export function setPageLook(projectId: string, path: string, look: { paper?: string | null }): { paper: string | null } {
  const { folder } = pagesPlace(projectId, true);
  const p = safe(path);
  const paper = look.paper ?? null;
  if (paper !== null && !/^#[0-9a-fA-F]{6}$/.test(paper)) throw new Conflict("a paper color is #rrggbb");
  const all = readLook(folder);
  if (paper) all[p] = { ...all[p], paper };
  else delete all[p];
  writeJson(join(folder, MACHINERY, LOOK), all);
  return { paper };
}

function writingDir(folder: string): string {
  return join(folder, WRITING);
}

/** A page path, checked: no escaping `Writing/`, no hidden names. */
function safe(path: string): string {
  const parts = path.split("/").map((p) => p.trim());
  if (!parts.length || parts.some((p) => !p || p.startsWith(".") || p.includes("\\") || p.includes("\0"))) {
    throw new Conflict(`"${path}" is not a page path`);
  }
  return parts.join("/");
}

function pageFile(folder: string, path: string): string {
  const full = resolve(writingDir(folder), `${safe(path)}.md`);
  if (!full.startsWith(resolve(writingDir(folder)) + "/")) throw new Conflict("outside Writing");
  return full;
}

function childDir(folder: string, path: string): string {
  return join(writingDir(folder), safe(path));
}

type Order = Record<string, string[]>;

function readOrder(folder: string): Order {
  try {
    return readJson<Order>(join(folder, MACHINERY, ORDER));
  } catch {
    return {};
  }
}

function writeOrder(folder: string, order: Order): void {
  writeJson(join(folder, MACHINERY, ORDER), order);
}

/** The titles of the pages directly inside `parent` ("" for the top), in order. */
function siblings(folder: string, parent: string, order: Order): string[] {
  const here = parent ? childDir(folder, parent) : writingDir(folder);
  if (!existsSync(here)) return [];
  const names = new Set<string>();
  for (const entry of readdirSync(here)) {
    if (entry.startsWith(".")) continue;
    const full = join(here, entry);
    if (entry.endsWith(".md") && statSync(full).isFile()) names.add(entry.slice(0, -3));
    // A folder with no page of its own name still holds pages, so it is shown
    // as a page — empty until something is written in it.
    else if (statSync(full).isDirectory()) names.add(entry);
  }
  const known = (order[parent] ?? []).filter((n) => names.has(n));
  const arrived = [...names].filter((n) => !known.includes(n)).sort((a, b) => a.localeCompare(b));
  return [...known, ...arrived];
}

export function pageTree(projectId: string): PageNode[] {
  const { folder } = pagesPlace(projectId);
  const order = readOrder(folder);
  const look = readLook(folder);
  const times = (path: string) => {
    for (const f of [pageFile(folder, path), childDir(folder, path)]) {
      try {
        const st = statSync(f);
        const born = st.birthtimeMs > 0 ? st.birthtime : st.mtime;
        return { created: born.toISOString(), modified: st.mtime.toISOString() };
      } catch {
        // Not this one: a folder with no page of its own, or the other way round.
      }
    }
    return { created: "", modified: "" };
  };
  const build = (parent: string): PageNode[] =>
    siblings(folder, parent, order).map((title) => {
      const path = parent ? `${parent}/${title}` : title;
      const t = times(path);
      const l = look[path] ?? {};
      return { path, title, children: build(path), created: l.created ?? t.created, modified: t.modified, ...(l.starred ? { starred: true } : {}) };
    });
  return build("");
}

/** Star a page, or not: a starred one is kept at the top of its list. */
export function starPage(projectId: string, path: string, starred: boolean): void {
  const { folder } = pagesPlace(projectId, true);
  const p = safe(path);
  const all = readLook(folder);
  const next = { ...(all[p] ?? {}) };
  if (starred) next.starred = true;
  else delete next.starred;
  if (Object.keys(next).length) all[p] = next;
  else delete all[p];
  writeJson(join(folder, MACHINERY, LOOK), all);
}

/** The pages inside `parent` ("" for the top) in an order given whole, as a list dragged into it. */
export function orderPages(projectId: string, parent: string, names: string[]): void {
  const { folder } = pagesPlace(projectId, true);
  const under = parent ? safe(parent) : "";
  const order = readOrder(folder);
  const have = siblings(folder, under, order);
  const given = names.filter((n) => have.includes(n));
  order[under] = [...given, ...have.filter((n) => !given.includes(n))];
  writeOrder(folder, order);
}

export function readPage(projectId: string, path: string): string {
  const { folder } = pagesPlace(projectId);
  const file = pageFile(folder, path);
  if (existsSync(file)) return readText(file);
  if (existsSync(childDir(folder, path))) return "";
  throw new NotFound(`no page ${path}`);
}

export function writePage(projectId: string, path: string, text: string): void {
  const { folder } = pagesPlace(projectId, true);
  const file = pageFile(folder, path);
  writeAtomic(file, text);
  saveVersion(versionDir(join(folder, MACHINERY), "page", safe(path)), text, "md");
  // What it mentions, held by an entity standing for the page (mentions.ts).
  syncText({ kind: "page", key: `${projectId}/${safe(path)}` }, safe(path).split("/").pop() ?? path, text);
  // And what it tags in its words (`#word`): on the page, as the tag chips put them.
  addInlineTags(projectId, safe(path), text);
}

/** A title that is free among its siblings: "Untitled", then "Untitled 2"… */
function freeTitle(folder: string, parent: string, title: string): string {
  const taken = new Set(siblings(folder, parent, readOrder(folder)));
  // Nameless, it is called when it was made.
  const base = title.trim().replace(/[/\\\0]/g, "-").replace(/^\.+/, "") || stamp();
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
}

export function createPage(projectId: string, parent: string | null, title: string): PageNode {
  const { folder } = pagesPlace(projectId, true);
  const under = parent ? safe(parent) : "";
  if (under && !existsSync(pageFile(folder, under)) && !existsSync(childDir(folder, under))) {
    throw new NotFound(`no page ${under}`);
  }
  const name = freeTitle(folder, under, title);
  const path = under ? `${under}/${name}` : name;
  writeAtomic(pageFile(folder, path), "");
  const look = readLook(folder);
  look[path] = { ...(look[path] ?? {}), created: new Date().toISOString() };
  writeJson(join(folder, MACHINERY, LOOK), look);
  const order = readOrder(folder);
  order[under] = [...siblings(folder, under, order).filter((n) => n !== name), name];
  writeOrder(folder, order);
  return { path, title: name, children: [] };
}

/**
 * Rename or move a page, taking its children with it — the file and the
 * folder of the same name move together — along with its versions and the
 * order of everything beneath it.
 */
export function movePage(projectId: string, path: string, newParent: string | null, newTitle?: string): PageNode {
  const { folder } = pagesPlace(projectId, true);
  const from = safe(path);
  keepPagesRoot(projectId, from);
  const fromParent = from.includes("/") ? from.slice(0, from.lastIndexOf("/")) : "";
  const oldTitle = from.slice(fromParent ? fromParent.length + 1 : 0);
  const toParent = newParent ? safe(newParent) : "";
  if (toParent === from || toParent.startsWith(`${from}/`)) throw new Conflict("a page cannot go inside itself");
  const title = toParent === fromParent && (newTitle ?? oldTitle).trim() === oldTitle
    ? oldTitle
    : freeTitle(folder, toParent, newTitle ?? oldTitle);
  const to = toParent ? `${toParent}/${title}` : title;
  if (to === from) return { path: from, title, children: [] };

  const order = readOrder(folder);
  const moves: Array<[string, string]> = [];
  if (existsSync(pageFile(folder, from))) moves.push([pageFile(folder, from), pageFile(folder, to)]);
  if (existsSync(childDir(folder, from))) moves.push([childDir(folder, from), childDir(folder, to)]);
  if (!moves.length) throw new NotFound(`no page ${from}`);
  for (const [a, b] of moves) {
    mkdirSync(dirname(b), { recursive: true });
    renameSync(a, b);
    movedTree(a, b);
  }

  // Versions and order are keyed by path, so they follow the page.
  const machinery = join(folder, MACHINERY);
  const versionsRoot = join(machinery, "versions", "page");
  if (existsSync(versionsRoot)) {
    for (const key of readdirSync(versionsRoot)) {
      const p = decodeURIComponent(key);
      if (p === from || p.startsWith(`${from}/`)) {
        const moved = to + p.slice(from.length);
        const target = versionDir(machinery, "page", moved);
        if (!existsSync(target)) renameSync(join(versionsRoot, key), target);
      }
    }
  }
  const next: Order = {};
  for (const [key, names] of Object.entries(order)) {
    const k = key === from || key.startsWith(`${from}/`) ? to + key.slice(from.length) : key;
    next[k] = names;
  }
  if (toParent === fromParent && (next[fromParent] ?? []).includes(oldTitle)) {
    // Renamed where it is: it keeps its place.
    next[fromParent] = next[fromParent]!.map((n) => (n === oldTitle ? title : n));
  } else {
    next[fromParent] = (next[fromParent] ?? []).filter((n) => n !== oldTitle);
    next[toParent] = [...(next[toParent] ?? []).filter((n) => n !== title), title];
  }
  writeOrder(folder, next);
  // And its look, with it and its children.
  const look = readLook(folder);
  if (Object.keys(look).some((k) => k === from || k.startsWith(`${from}/`))) {
    const moved: Look = {};
    for (const [k, v] of Object.entries(look)) moved[k === from || k.startsWith(`${from}/`) ? to + k.slice(from.length) : k] = v;
    writeJson(join(machinery, LOOK), moved);
  }
  movedText({ kind: "page", key: `${projectId}/${from}` }, { kind: "page", key: `${projectId}/${to}` });
  starredPageMoved(projectId, from, to);
  // Its place in the project's lists (filelists.ts), and its children's.
  {
    const was = `p:${projectId}/${WRITING}/${from}`, now = `p:${projectId}/${WRITING}/${to}`;
    membersMoved((k) => (k === `${was}.md` ? `${now}.md` : k.startsWith(`${was}/`) ? now + k.slice(was.length) : null));
  }
  return { path: to, title, children: [] };
}

/** Put a page at a position among its siblings. */
export function reorderPage(projectId: string, path: string, index: number): void {
  const { folder } = pagesPlace(projectId, true);
  const p = safe(path);
  const parent = p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "";
  const title = p.slice(parent ? parent.length + 1 : 0);
  const order = readOrder(folder);
  const list = siblings(folder, parent, order).filter((n) => n !== title);
  list.splice(Math.max(0, Math.min(index, list.length)), 0, title);
  order[parent] = list;
  writeOrder(folder, order);
}

/**
 * Delete a page. With pages beneath it, only when the caller says so
 * (`withChildren`, asked twice in the drawer) — they go with it, which is too
 * much for one keystroke. Each page's text stays in its versions.
 */
export function deletePage(projectId: string, path: string, options: { withChildren?: boolean } = {}): void {
  const { folder } = pagesPlace(projectId, true);
  const p = safe(path);
  keepPagesRoot(projectId, p);
  const dir = childDir(folder, p);
  const below = pagesBelow(projectId, p);
  if (below.length && !options.withChildren) throw new Conflict(`"${p}" still has pages beneath it`);
  // Their entities — tags, mentions — go with them (tags.ts); then each kept in its versions before the folder goes, deepest first.
  forgetPages(projectId, [p, ...below]);
  for (const sub of below.reverse()) {
    const f = pageFile(folder, sub);
    if (existsSync(f)) saveVersion(versionDir(join(folder, MACHINERY), "page", sub), readText(f), "md");
  }
  const file = pageFile(folder, p);
  if (existsSync(file)) {
    saveVersion(versionDir(join(folder, MACHINERY), "page", p), readText(file), "md");
    removedTree(file);
    rmSync(file);
  }
  if (existsSync(dir)) { removedTree(dir); rmSync(dir, { recursive: true }); }
}

/** Every page beneath this one, at any depth, by path: what deleting it with them would take. */
export function pagesBelow(projectId: string, path: string): string[] {
  const { folder } = pagesPlace(projectId);
  const out: string[] = [];
  const walk = (at: string) => {
    const dir = childDir(folder, at);
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
      if (name.startsWith(".")) continue;
      const sub = `${at}/${name.replace(/\.md$/, "")}`;
      if (name.endsWith(".md")) { out.push(sub); continue; }
      if (statSync(join(dir, name)).isDirectory()) {
        // A folder with no page of its own is still pages beneath: walked, not counted.
        walk(sub);
      }
    }
  };
  walk(safe(path));
  return [...new Set(out)];
}

export function pageVersions(projectId: string, path: string) {
  const { folder } = pagesPlace(projectId);
  return listVersions(versionDir(join(folder, MACHINERY), "page", safe(path)));
}

export function pageVersion(projectId: string, path: string, name: string): string {
  const { folder } = pagesPlace(projectId);
  return readVersion(versionDir(join(folder, MACHINERY), "page", safe(path)), name);
}

export function restorePage(projectId: string, path: string, name: string): string {
  const text = pageVersion(projectId, path, name);
  writePage(projectId, path, text);
  return text;
}

/** Where a page lives on disk, for opening it in another application. */
export function pageLocation(projectId: string, path: string): string {
  const { folder } = pagesPlace(projectId);
  return relative(folder, pageFile(folder, path));
}

/**
 * Daily notes: pages at `Writing/Daily/<YYYY-MM-DD>.md`. Ordinary pages in
 * every other way — same editor, same versions — so a day's note is never a
 * second kind of document. A day has a note only once something is written:
 * opening an empty day makes no file.
 *
 * **Only Home keeps them.** Every other project's writing drawer shows Home's,
 * said to be Home's, rather than a calendar of its own; and a day's note is
 * never moved or copied anywhere (`transferPage`).
 */
export const DAILY = "Daily";

export function dailyEnabled(projectId: string): boolean {
  return findProject(projectId).home;
}
export const isDaily = (projectId: string, path: string) => findProject(projectId).home && (path === DAILY || path.startsWith(`${DAILY}/`));
/** Home's `Pages` folder itself (notes.ts): what is in it can go anywhere; it stays. */
const isPagesRoot = (projectId: string, path: string) => path === PAGES && findProject(projectId).home;
function keepPagesRoot(projectId: string, path: string): void {
  if (isPagesRoot(projectId, path)) throw new Conflict("Home's Pages holds the pages of no other project: it stays where it is, as it is");
}

/**
 * A page — and everything beneath it — moved or copied between a project and
 * the undated notes (`notes`), either way. It lands at the top of the other
 * side (or under `toParent`), named freshly if its name is taken there; its
 * place among its new siblings is last. Moved, it takes its look, its stars
 * and its versions, and stays the same thing to anything that mentions it;
 * copied, it is a new page, and the original is untouched. A daily note goes
 * nowhere.
 */
export function transferPage(fromProject: string, path: string, toProject: string, toParent: string | null, copy: boolean): PageNode {
  const from = safe(path);
  if (!copy) keepPagesRoot(fromProject, from);
  if (isDaily(fromProject, from)) throw new Conflict("a daily note stays where it is: it is not moved or copied");
  const under = toParent ? safe(toParent) : "";
  if (under && isDaily(toProject, under)) throw new Conflict("nothing goes in among the daily notes");
  const src = pagesPlace(fromProject, !copy);
  const dst = pagesPlace(toProject, true);
  if (src.folder === dst.folder) {
    if (copy) throw new Conflict("a copy goes to the other side: into a project, or into the undated notes");
    return movePage(fromProject, from, under || null);
  }
  const fromParent = from.includes("/") ? from.slice(0, from.lastIndexOf("/")) : "";
  const oldTitle = from.slice(fromParent ? fromParent.length + 1 : 0);
  const title = freeTitle(dst.folder, under, oldTitle);
  const to = under ? `${under}/${title}` : title;
  const pairs: Array<[string, string]> = [];
  if (existsSync(pageFile(src.folder, from))) pairs.push([pageFile(src.folder, from), pageFile(dst.folder, to)]);
  if (existsSync(childDir(src.folder, from))) pairs.push([childDir(src.folder, from), childDir(dst.folder, to)]);
  if (!pairs.length) throw new NotFound(`no page ${from}`);
  // Everything beneath it, by path, for its look and its versions to follow.
  const below = [from, ...pagesBelow(fromProject, from)];
  for (const [a, b] of pairs) {
    mkdirSync(dirname(b), { recursive: true });
    if (copy) { cpSync(a, b, { recursive: true }); copiedTree(b); }
    else {
      try { renameSync(a, b); } catch { cpSync(a, b, { recursive: true }); rmSync(a, { recursive: true, force: true }); }
      movedTree(a, b);
    }
  }
  const moved = (p: string) => to + p.slice(from.length);
  // The files it links (`Files/…`, its project's) moved to the other side with it, page by page beneath it — a copy's
  // stay where they are, linked across, so there is still one file.
  for (const p of below) {
    if (copy) filesLinkedAcross(fromProject, toProject, moved(p));
    else filesMoved(fromProject, toProject, moved(p));
  }
  // Its place: last on the other side; gone from this one if it went.
  const dOrder = readOrder(dst.folder);
  dOrder[under] = [...siblings(dst.folder, under, dOrder).filter((n) => n !== title), title];
  const sOrder = readOrder(src.folder);
  for (const [key, names] of Object.entries(sOrder)) if (key === from || key.startsWith(`${from}/`)) dOrder[moved(key)] = names;
  writeOrder(dst.folder, dOrder);
  // Its look (stars, when it was made): with it, and the copy's own.
  const sLook = readLook(src.folder);
  const dLook = readLook(dst.folder);
  for (const p of below) if (sLook[p]) dLook[moved(p)] = { ...sLook[p] };
  if (copy) for (const p of below) dLook[moved(p)] = { ...(dLook[moved(p)] ?? {}), created: new Date().toISOString() };
  writeJson(join(dst.folder, MACHINERY, LOOK), dLook);
  if (!copy) {
    sOrder[fromParent] = (sOrder[fromParent] ?? []).filter((n) => n !== oldTitle);
    for (const key of Object.keys(sOrder)) if (key === from || key.startsWith(`${from}/`)) delete sOrder[key];
    writeOrder(src.folder, sOrder);
    for (const p of below) delete sLook[p];
    writeJson(join(src.folder, MACHINERY, LOOK), sLook);
    // Its versions go with it; and to whatever mentions it, it is the same thing in its new place.
    const versionsRoot = join(src.folder, MACHINERY, "versions", "page");
    if (existsSync(versionsRoot)) {
      for (const key of readdirSync(versionsRoot)) {
        const p = decodeURIComponent(key);
        if (p !== from && !p.startsWith(`${from}/`)) continue;
        const target = versionDir(join(dst.folder, MACHINERY), "page", moved(p));
        if (existsSync(target)) continue;
        mkdirSync(dirname(target), { recursive: true });
        try { renameSync(join(versionsRoot, key), target); } catch { cpSync(join(versionsRoot, key), target, { recursive: true }); rmSync(join(versionsRoot, key), { recursive: true, force: true }); }
      }
    }
    for (const p of below) movedText({ kind: "page", key: `${src.id}/${p}` }, { kind: "page", key: `${dst.id}/${moved(p)}` });
  } else {
    // A copy is its own page to anything that mentions it, from the start — and wears the same tags.
    for (const p of below) {
      const f = pageFile(dst.folder, moved(p));
      if (existsSync(f)) syncText({ kind: "page", key: `${dst.id}/${moved(p)}` }, moved(p).split("/").pop() ?? p, readText(f));
      const tags = pageTags(src.id, p);
      if (tags.length) setPageTags(dst.id, moved(p), tags);
    }
  }
  return { path: to, title, children: [] };
}

/** A page's link to one of its project's files, as the editor writes it (files.js): `](talaris-file:Files/a%20b.pdf)`. */
const FILE_LINK = /\]\(talaris-file:([^)\s]+)\)/g;
export const linkOf = (rel: string) => encodeURI(rel).replace(/\(/g, "%28").replace(/\)/g, "%29");
const relOf = (link: string) => { try { return decodeURI(link.replace(/%28/g, "(").replace(/%29/g, ")")); } catch { return link; } };
/** The files a page's words link, each as the link says it (`Files/…`, or `@<project>/Files/…`), in order, once each. */
export function pageFiles(text: string): string[] {
  return [...new Set([...text.matchAll(FILE_LINK)].map((m) => relOf(m[1]!)))];
}
/** A link to a file of the page's project, in the words of a page: `[name](talaris-file:Files/name)` (the editor's own, fileLink). */
export function fileLinkText(name: string, rel: string): string {
  return `[${name.replace(/[[\]]/g, "")}](talaris-file:${linkOf(rel)})`;
}
/** A page's words with every link to this file taken out — the link, not its file; a line left empty by it, gone too. */
export function withoutFileLink(text: string, rel: string): string {
  const lines = text.split("\n").flatMap((line) => {
    const next = line.replace(/\[[^\]\n]*\]\(talaris-file:([^)\s]+)\)[ \t]?/g, (whole, link: string) => (relOf(link) === rel ? "" : whole));
    return next !== line && !next.trim() ? [] : [next];
  });
  const out = lines.join("\n");
  // The blank line that stood before it, not left at the end.
  return out === text ? text : out.replace(/\n{3,}/g, "\n\n").replace(/\n+$/, text.endsWith("\n") ? "\n" : "");
}

/**
 * A page gone to another project (`transferPage`), with what it links in its old project's `Files/`: each file moved
 * into the new one's — one file, never a copy, so what is changed in it is changed for every page — and its links made
 * to point there. A page left behind that links one too is pointed across to where it went (`@<project>/Files/…`,
 * projects.ts' attachedFile). The same file there already, by name and bytes, is linked as it is; one the old project
 * does not have is left linked as it was.
 */
function filesMoved(fromProject: string, toProject: string, path: string): void {
  let text: string;
  try { text = readPage(toProject, path); } catch { return; }
  const went = new Map<string, string>();
  const next = text.replace(FILE_LINK, (whole, link: string) => {
    const rel = relOf(link);
    if (rel.startsWith("@") || !rel.startsWith("Files/")) return whole;
    if (!went.has(rel)) went.set(rel, fileMoved(fromProject, toProject, rel));
    const to = went.get(rel)!;
    return to === rel ? whole : `](talaris-file:${linkOf(to)})`;
  });
  if (next !== text) writePage(toProject, path, next);
  // What else in the old project links them: pointed across.
  const across = new Map([...went].filter(([rel, to]) => to !== rel).map(([rel, to]) => [rel, `@${toProject}/${to}`]));
  if (across.size) for (const other of everyPage(fromProject)) {
    let words: string;
    try { words = readPage(fromProject, other); } catch { continue; }
    const pointed = words.replace(FILE_LINK, (whole, link: string) => {
      const to = across.get(relOf(link));
      return to ? `](talaris-file:${linkOf(to)})` : whole;
    });
    if (pointed !== words) writePage(fromProject, other, pointed);
  }
}

/** One file of a project's moved to another's `Files/`: where it is now (a free name there), or `rel` if it stayed. */
function fileMoved(fromProject: string, toProject: string, rel: string): string {
  let from: string;
  try { from = attachedFile(fromProject, rel).abs; } catch { return rel; }
  const name = rel.split("/").pop()!;
  const dir = join(findProject(toProject).folder, "Files");
  // The same file there already: that one is it, and this one — the same bytes — goes (its links are pointed there).
  try {
    if (readBytes(join(dir, name)).equals(readBytes(from))) { rmSync(from, { force: true }); return `Files/${name}`; }
  } catch { /* not there, or not the same */ }
  mkdirSync(dir, { recursive: true });
  const dot = name.lastIndexOf(".");
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  let free = name;
  for (let n = 2; existsSync(join(dir, free)); n++) free = `${stem} ${n}${ext}`;
  try { renameSync(from, join(dir, free)); } catch { cpSync(from, join(dir, free)); rmSync(from, { force: true }); }
  return `Files/${free}`;
}

/** A copy of a page in another project: its links to the old project's files pointed across to them, still one file. */
function filesLinkedAcross(fromProject: string, toProject: string, path: string): void {
  let text: string;
  try { text = readPage(toProject, path); } catch { return; }
  const next = text.replace(FILE_LINK, (whole, link: string) => {
    const rel = relOf(link);
    return rel.startsWith("Files/") ? `](talaris-file:${linkOf(`@${fromProject}/${rel}`)})` : whole;
  });
  if (next !== text) writePage(toProject, path, next);
}

/** Every page of a project's, by path: its daily notes too. */
function everyPage(projectId: string): string[] {
  const root = writingDir(pagesPlace(projectId).folder);
  const out: string[] = [];
  const walk = (dir: string, under: string) => {
    let names: string[];
    try { names = readdirSync(dir); } catch { return; }
    for (const n of names) {
      if (n.startsWith(".")) continue;
      const full = join(dir, n);
      if (statSync(full).isDirectory()) walk(full, under ? `${under}/${n}` : n);
      else if (n.endsWith(".md")) out.push(under ? `${under}/${n.slice(0, -3)}` : n.slice(0, -3));
    }
  };
  walk(root, "");
  return out;
}

/** The days of `month` (`YYYY-MM`) that have a note, and how many words each holds. */
export function dailyMonth(projectId: string, month: string): Array<{ date: string; words: number }> {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Conflict("a month is YYYY-MM");
  const { folder } = pagesPlace(projectId);
  const dir = join(writingDir(folder), DAILY);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => n.startsWith(`${month}-`) && /^\d{4}-\d{2}-\d{2}\.md$/.test(n))
    .sort()
    .map((n) => {
      const text = readText(join(dir, n));
      return { date: n.slice(0, 10), words: text.split(/\s+/).filter(Boolean).length };
    })
    .filter((d) => d.words > 0);
}

/** When a page was last written, as ISO: what a glance orders it by. */
export function pageModified(projectId: string, path: string): string {
  const { folder } = pagesPlace(projectId);
  try {
    return statSync(pageFile(folder, safe(path))).mtime.toISOString();
  } catch {
    return "";
  }
}

