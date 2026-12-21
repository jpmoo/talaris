// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import {
  FORMAT_VERSION,
  type Backlink,
  type CanvasDocument,
  type CanvasItem,
  type CanvasNode,
  type Project,
} from "@talaris/model";
import { MACHINERY, stamp } from "./paths.js";
import { findProject, listProjects, readProject, writableProject, writeProjectFile } from "./projects.js";
import { Conflict, NotFound, BadRequest } from "./errors.js";
import { newId, readJson, writeJson, bornOf } from "./store.js";
import { listVersions, readVersion, saveVersion, versionDir } from "./versions.js";
import { movedText, syncText } from "./mentions.js";
import { removed } from "./project-records.js";

/**
 * A project's canvases are a tree, as its pages are: any number at the top
 * level (none, at first), each able to hold more, each with at most one parent —
 * so "where does this live" always has an answer. (Once there was one top
 * canvas, the project's own, that nothing could move or delete; `settleTopCanvas`
 * turns an old project's into this.)
 * Anywhere else a canvas is wanted, it is a `canvas-link` item, as many as you
 * like, in any project.
 *
 * Each canvas is its own file, naming its parent inside it, versioned on its
 * own. The tree is read from those files rather than kept separately, so it
 * cannot disagree with them.
 */

function dir(folder: string): string {
  return join(folder, MACHINERY, "canvases");
}

function file(folder: string, id: string): string {
  if (!/^[a-z]+_[a-z0-9]+$/.test(id)) throw new NotFound(`no canvas ${id}`);
  return join(dir(folder), `${id}.json`);
}

function machinery(folder: string): string {
  return join(folder, MACHINERY);
}

export function readCanvas(projectId: string, id: string): CanvasDocument {
  const { folder } = findProject(projectId);
  const path = file(folder, id);
  if (!existsSync(path)) throw new NotFound(`no canvas ${id}`);
  return readJson<CanvasDocument>(path);
}

function allCanvases(folder: string): CanvasDocument[] {
  if (!existsSync(dir(folder))) return [];
  return readdirSync(dir(folder))
    .filter((n) => n.endsWith(".json") && !n.startsWith("."))
    .map((n) => readJson<CanvasDocument>(join(dir(folder), n)));
}

/** One canvas script prototype, as the canvases' "New from prototype" lists it (docs/CANVAS-SCRIPT.md, "Prototypes"). */
export interface PrototypeListed {
  /** `project/canvas/item`: what an item made from it keeps as its `talaris:prototype`. */
  id: string;
  name: string;
  project: string;
  projectName: string;
  canvas: string;
  canvasTitle: string;
}

/** A note's name as a script reads it (@talaris/script's `nameOf`): its card's title, or its first line, bare. */
function itemName(o: Record<string, unknown>): string {
  const seen = o.seen as { title?: string } | undefined;
  if ((o.kind === "card" || o.kind === "canvas") && seen?.title) return seen.title;
  const t = typeof o.text === "string" ? o.text : "";
  const line = t.split("\n").find((l) => l.trim()) ?? "";
  return line.replace(/^#+\s*/, "").replace(/<[^>]+>/g, "").trim();
}

/**
 * Every prototype on every canvas of every project: a prototype is system-wide, so a *Person* set up once serves every
 * canvas. Read from the canvases themselves, so it cannot disagree with them.
 */
export function listPrototypes(): PrototypeListed[] {
  const out: PrototypeListed[] = [];
  for (const p of listProjects()) {
    for (const c of allCanvases(p.folder)) {
      for (const item of c.items ?? []) {
        const o = item as unknown as Record<string, unknown>;
        if (!o["talaris:isPrototype"]) continue;
        out.push({ id: `${p.id}/${c.id}/${item.id}`, name: itemName(o) || "Untitled", project: p.id, projectName: p.name, canvas: c.id, canvasTitle: c.title });
      }
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.projectName.localeCompare(b.projectName));
}

/*
 * What the drawer's list knows of each canvas, kept apart from the canvases in
 * `.talaris/canvas-list.json` so a star or a drag is not an edit: `created`
 * (an older canvas has none; its file's birth stands in), `starred`, and
 * `childOrder` — the order its children were dragged into, those not in it
 * after, by name.
 */
type Listed = { created?: string; starred?: boolean; childOrder?: string[] };
const LIST = "canvas-list.json";
function readListed(folder: string): Record<string, Listed> {
  try {
    return readJson<Record<string, Listed>>(join(machinery(folder), LIST));
  } catch {
    return {};
  }
}
function listed(folder: string, id: string, change: (l: Listed) => void): void {
  const all = readListed(folder);
  const l = { ...(all[id] ?? {}) };
  change(l);
  if (Object.keys(l).length) all[id] = l;
  else delete all[id];
  writeJson(join(machinery(folder), LIST), all);
}

/** Nothing drawn on a canvas, and no titled region: its own children aside. */
const bare = (d: CanvasDocument) => !(d.items ?? []).length && !(d.regions ?? []).some((r) => r.title?.trim());

/** A canvas with nothing on it, nor on any canvas inside it (of `docs`, its project's): not shown as a thing. */
export function canvasIsEmpty(doc: CanvasDocument, docs: CanvasDocument[]): boolean {
  return bare(doc) && docs.filter((c) => c.parent === doc.id).every((c) => canvasIsEmpty(c, docs));
}

/** What the top level's order is kept under, in the list (`Listed`): it is no canvas, so has no id of its own. */
const ROOT = "#root";
/** At the top level: no parent, or one that is not there (gone on another machine, say), which is no parent. */
const atTop = (d: CanvasDocument, ids: Set<string>) => !d.parent || !ids.has(d.parent);

/**
 * The tree: its top is the project (`root`, id ""), not a canvas; its children are the canvases at the top level.
 * One node, as it always was, so what walks it walks the same; only nothing is to be opened at its top.
 */
export function canvasTree(projectId: string): CanvasNode {
  settleTopCanvas(projectId);
  const p = findProject(projectId);
  const { folder } = p;
  const docs = allCanvases(folder);
  const ids = new Set(docs.map((d) => d.id));
  const list = readListed(folder);
  const times = (id: string) => {
    try {
      const st = statSync(file(folder, id));
      return { created: bornOf(st).toISOString(), modified: st.mtime.toISOString() };
    } catch {
      return { created: "", modified: "" };
    }
  };
  const ranked = (order: string[]) => (a: CanvasDocument, b: CanvasDocument) => {
    const rank = (c: CanvasDocument) => (order.includes(c.id) ? order.indexOf(c.id) : order.length);
    return rank(a) - rank(b) || a.title.localeCompare(b.title);
  };
  const node = (d: CanvasDocument): CanvasNode => {
    const l = list[d.id] ?? {};
    const t = times(d.id);
    const children = docs.filter((c) => c.parent === d.id).sort(ranked(l.childOrder ?? [])).map(node);
    return {
      id: d.id,
      title: d.title,
      parent: atTop(d, ids) ? null : d.parent,
      children,
      ...(bare(d) && children.every((c) => c.empty) ? { empty: true } : {}),
      created: l.created ?? t.created,
      modified: t.modified,
      ...(l.starred ? { starred: true } : {}),
    };
  };
  const top = docs.filter((d) => atTop(d, ids)).sort(ranked(list[ROOT]?.childOrder ?? [])).map(node);
  return { id: "", title: p.name, parent: null, root: true, children: top, ...(top.every((c) => c.empty) ? { empty: true } : {}) };
}

/**
 * An old project's top canvas — once every project's own, made with it, that nothing could move or delete — made
 * as any other is, once (its project file stops naming it). Holding nothing of its own, only the canvases inside it
 * (as a new project's did), it goes, and they come up to the top level; with anything on it, it stays, at the top
 * level, with what is inside it. Every machine does the same with the same canvas, so they agree; one not updated
 * yet finds its top canvas gone, until it is.
 */
export function settleTopCanvas(projectId: string): void {
  const p = findProject(projectId);
  let project: Project;
  try { project = readProject(p.folder); } catch { return; }
  const topId = project.topCanvas;
  if (!topId) return;
  if (p.archived) return;
  const docs = allCanvases(p.folder);
  const top = docs.find((d) => d.id === topId);
  // Not here yet (a project arriving from another machine, its canvases after it): looked at again when it is.
  if (!top) return;
  if (top.parent === null && top.items.every((i) => i.kind === "canvas") && !top.links.length && !(top.regions ?? []).length) {
    const list = readListed(p.folder);
    for (const c of docs) if (c.parent === topId) persist(p.folder, { ...c, parent: null });
    const order = list[topId]?.childOrder;
    if (order?.length) listed(p.folder, ROOT, (l) => { l.childOrder = order; });
    listed(p.folder, topId, (l) => { for (const k of Object.keys(l)) delete l[k as keyof Listed]; });
    saveVersion(versionDir(machinery(p.folder), "canvas", topId), JSON.stringify(top, null, 2) + "\n", "json");
    removed(file(p.folder, topId));
    rmSync(file(p.folder, topId), { force: true });
  }
  const { topCanvas: _was, ...rest } = project;
  writeProjectFile(p.folder, rest as Project);
}

/*
 * Each save counts (`talaris:rev`), so a page holding an older copy cannot
 * write it back over a newer one — a canvas changed by Morgan through the MCP
 * while its drawer had it open. A writer that sends a count must send the
 * current one (writeCanvas); a writer that sends none is not checked.
 */
const REV = "talaris:rev";
const revOf = (doc: CanvasDocument) => (typeof doc[REV] === "number" ? (doc[REV] as number) : 0);

function persist(folder: string, doc: CanvasDocument): void {
  const path = file(folder, doc.id);
  const before = existsSync(path) ? revOf(readJson<CanvasDocument>(path)) : 0;
  doc[REV] = before + 1;
  const content = JSON.stringify(doc, null, 2) + "\n";
  writeJson(path, doc);
  saveVersion(versionDir(machinery(folder), "canvas", doc.id), content, "json");
}

/**
 * Save a canvas as the page sent it. **The document is kept whole**: whatever
 * keys it carries — a newer Talaris's, a plugin's — are written back as they
 * came. Only what makes the tree what it is gets checked.
 *
 * A write that drops a child canvas's card is refused unless the caller says it
 * meant it (`detach`): the child would still exist, reachable only from the
 * tree, and that is a decision, not an accident of a stale page.
 */
export function writeCanvas(projectId: string, doc: CanvasDocument, options: { detach?: boolean } = {}): CanvasDocument {
  const { folder } = writableProject(projectId);
  const current = readCanvas(projectId, doc.id);
  if (typeof doc[REV] === "number" && doc[REV] !== revOf(current)) {
    throw new Conflict("stale: this canvas has changed since it was read");
  }
  if (doc.project !== current.project || doc.parent !== current.parent) {
    throw new Conflict("a canvas's project and parent are changed by moving it, not by saving it");
  }
  if (!Array.isArray(doc.items) || !Array.isArray(doc.links) || !Array.isArray(doc.regions)) {
    throw new Conflict("a canvas has items, links and regions");
  }
  if (!options.detach) {
    const kept = new Set(doc.items.filter((i) => i.kind === "canvas").map((i) => i.canvas));
    const children = allCanvases(folder).filter((c) => c.parent === doc.id);
    const dropped = children.filter((c) => !kept.has(c.id));
    if (dropped.length) {
      throw new Conflict(`this would take ${dropped.map((c) => `"${c.title}"`).join(", ")} off the canvas`);
    }
  }
  // A canvas's title is changed by renaming it: a page that held the canvas
  // from before a rename must not put the old one back by saving.
  const kept = { ...doc, title: current.title, format: doc.format ?? FORMAT_VERSION };
  // A note that mentions something is an entity, holding those mentions as
  // its edges (mentions.ts); its card keeps the entity's id.
  for (const item of kept.items) {
    // A card shows an entity (a task, a person); it has no words of its own to hold mentions.
    if ((item as { kind?: string }).kind === "card") continue;
    const text = typeof (item as { text?: unknown }).text === "string" ? (item as { text: string }).text : "";
    if (!text.includes("](talaris:") && !(item as { entity?: string }).entity) continue;
    const id = syncText({ kind: "canvas-note", key: `${projectId}/${doc.id}/${item.id}` }, text.split("\n").find((l) => l.trim())?.trim() ?? "Note", text);
    if (id && !(item as { entity?: string }).entity) (item as { entity?: string }).entity = id;
  }
  persist(folder, kept);
  return kept;
}

/**
 * Rename a canvas — the top one too. Every card showing it, here or in another
 * project, shows the new name: its `seen` title, and its text where that was
 * still the old name (a card whose words someone wrote keeps them).
 */
export function renameCanvas(projectId: string, id: string, title: string): CanvasDocument {
  const name = title.trim();
  if (!name) throw new BadRequest("a canvas needs a name");
  const { folder } = writableProject(projectId);
  const doc = readCanvas(projectId, id);
  const old = doc.title;
  const renamed = { ...doc, title: name };
  persist(folder, renamed);
  for (const p of listProjects()) {
    for (const other of allCanvases(p.folder)) {
      let changed = false;
      const items = other.items.map((item) => {
        if (!(item.kind === "canvas" || item.kind === "canvas-link") || item.canvas !== id) return item;
        if ((item.project ?? p.id) !== projectId) return item;
        changed = true;
        const next = { ...item, seen: { ...(item.seen ?? {}), title: name } } as CanvasItem & { text?: string };
        if (next.text === old) next.text = name;
        return next;
      });
      if (changed) persist(p.folder, { ...(other.id === id ? renamed : other), items });
    }
  }
  return renamed;
}

/** Star a canvas, or not: a starred one is kept at the top of its list. */
export function starCanvas(projectId: string, id: string, starred: boolean): void {
  const { folder } = writableProject(projectId);
  readCanvas(projectId, id);
  listed(folder, id, (l) => {
    if (starred) l.starred = true;
    else delete l.starred;
  });
}

/** A canvas's children in an order given whole, as its list was dragged into. */
export function orderCanvases(projectId: string, id: string | null, children: string[]): void {
  const { folder } = writableProject(projectId);
  // The top level's: no canvas's own (`ROOT`).
  if (id) readCanvas(projectId, id);
  const docs = allCanvases(folder), ids = new Set(docs.map((d) => d.id));
  const mine = new Set(docs.filter((c) => (id ? c.parent === id : atTop(c, ids))).map((c) => c.id));
  listed(folder, id || ROOT, (l) => {
    l.childOrder = children.filter((c) => mine.has(c));
  });
}

export function createChild(
  projectId: string,
  /** Where it goes: inside this canvas, as a card on it; or, null, at the top level, as a page can be. */
  parentId: string | null,
  title: string,
  at: { x: number; y: number } = { x: 0, y: 0 },
): { canvas: CanvasDocument; parent: CanvasDocument | null } {
  const { folder } = writableProject(projectId);
  const parent = parentId ? readCanvas(projectId, parentId) : null;
  const child: CanvasDocument = {
    format: FORMAT_VERSION,
    id: newId("cv"),
    project: projectId,
    parent: parentId,
    // Nameless, it is called when it was made.
    title: title.trim() || stamp(),
    items: [],
    links: [],
    regions: [],
  };
  const card: CanvasItem = {
    id: newId("it"),
    kind: "canvas",
    canvas: child.id,
    x: at.x,
    y: at.y,
    w: 200,
    h: 120,
    seen: { title: child.title },
  };
  // The child first: a crash between the two leaves a canvas in the tree with
  // no card yet, which is recoverable, rather than a card pointing at nothing.
  persist(folder, child);
  listed(folder, child.id, (l) => {
    l.created = new Date().toISOString();
  });
  if (!parent) return { canvas: child, parent: null };
  const updated = { ...parent, items: [...parent.items, card] };
  persist(folder, updated);
  return { canvas: child, parent: updated };
}

/**
 * Delete a canvas. Its own act, never a side effect of removing a card; any
 * canvas, at the top level or inside another. One with canvases inside it goes only when the
 * caller says so (`withChildren`, asked twice in the drawer): then they all
 * go, deepest first. Each stays in its versions.
 */
export function deleteCanvas(projectId: string, id: string, options: { withChildren?: boolean } = {}): void {
  const { folder } = writableProject(projectId);
  const doc = readCanvas(projectId, id);
  const children = allCanvases(folder).filter((c) => c.parent === id);
  if (children.length && !options.withChildren) throw new Conflict(`"${doc.title}" still has ${children.length} canvas(es) below it`);
  for (const child of children) deleteCanvas(projectId, child.id, options);
  saveVersion(versionDir(machinery(folder), "canvas", id), JSON.stringify(doc, null, 2) + "\n", "json");
  // Its card off the canvas it was inside, if it was inside one (and that one is still there).
  const parent = doc.parent ? (() => { try { return readCanvas(projectId, doc.parent!); } catch { return null; } })() : null;
  if (parent) persist(folder, { ...parent, items: parent.items.filter((i) => !(i.kind === "canvas" && i.canvas === id)) });
  listed(folder, id, (l) => { for (const k of Object.keys(l)) delete l[k as keyof Listed]; });
  removed(file(folder, id));
  rmSync(file(folder, id));
}

/**
 * Move a canvas, and every canvas inside it, to be inside another: in this project, or in another (`toProject`). Its
 * card leaves the old parent and is put on the new one, below what is there. Across projects it takes with it its
 * versions, its star and order, the pictures it shows (copied into the other project's files, where not there
 * already), and what its notes mention; and every link to it, from anywhere, follows. `toParent` null: to the top
 * level of `toProject`, as no card on anything.
 */
export function moveCanvas(projectId: string, id: string, toProject: string, toParent: string | null): CanvasDocument {
  const src = writableProject(projectId);
  const dst = writableProject(toProject);
  const doc = readCanvas(projectId, id);
  if (toParent) readCanvas(toProject, toParent);
  const all = allCanvases(src.folder);
  const below = (parent: string): CanvasDocument[] => all.filter((c) => c.parent === parent).flatMap((c) => [c, ...below(c.id)]);
  const moving = [doc, ...below(id)];
  if (toProject === projectId && toParent && moving.some((c) => c.id === toParent)) throw new Conflict("a canvas cannot go inside itself");
  if (toProject === projectId && (doc.parent ?? null) === (toParent ?? null)) return doc;

  // Its card, off the old parent (if it had one, still there); kept, to be put on the new one.
  const oldParent = doc.parent ? (() => { try { return readCanvas(projectId, doc.parent!); } catch { return null; } })() : null;
  const card = oldParent?.items.find((i) => i.kind === "canvas" && i.canvas === id)
    ?? ({ id: newId("it"), kind: "canvas", canvas: id, x: 0, y: 0, w: 200, h: 120, seen: { title: doc.title } } as CanvasItem);
  if (oldParent) persist(src.folder, { ...oldParent, items: oldParent.items.filter((i) => !(i.kind === "canvas" && i.canvas === id)) });

  let moved: CanvasDocument;
  if (toProject === projectId) {
    moved = { ...doc, parent: toParent };
    persist(src.folder, moved);
  } else {
    const srcList = readListed(src.folder);
    for (const c of moving) {
      const next: CanvasDocument = { ...c, project: toProject, ...(c.id === id ? { parent: toParent } : {}) };
      next.items = next.items.map((item) => {
        // A link with no project named meant this one: said so, now that it is read from another.
        if (item.kind === "canvas-link" && !item.project) return { ...item, project: projectId };
        return item;
      });
      // The pictures it shows: in the other project's files too.
      for (const item of next.items) {
        const it = item as CanvasItem & { image?: string | null; images?: string[] };
        for (const rel of [it.image, ...(it.images ?? [])]) {
          if (typeof rel !== "string" || !rel || rel.startsWith("/") || rel.includes("://") || normalize(rel).startsWith("..")) continue;
          const from = join(src.folder, rel), to = join(dst.folder, rel);
          if (existsSync(from) && !existsSync(to)) { mkdirSync(dirname(to), { recursive: true }); cpSync(from, to); }
        }
      }
      // Its versions, before the move is itself a version there.
      const fromV = versionDir(machinery(src.folder), "canvas", c.id), toV = versionDir(machinery(dst.folder), "canvas", c.id);
      if (existsSync(fromV) && !existsSync(toV)) {
        mkdirSync(dirname(toV), { recursive: true });
        try { renameSync(fromV, toV); } catch { cpSync(fromV, toV, { recursive: true }); rmSync(fromV, { recursive: true, force: true }); }
      }
      mkdirSync(dir(dst.folder), { recursive: true });
      persist(dst.folder, next);
      if (srcList[c.id]) listed(dst.folder, c.id, (l) => Object.assign(l, srcList[c.id]));
      listed(src.folder, c.id, (l) => { for (const k of Object.keys(l)) delete l[k as keyof Listed]; });
      // Not `removed`: to the other machines it is not gone, it is the same canvas in another project (its record's
      // `project`, sync-apply.ts). Said gone, they took the move as a deletion, and kept it deleted (2026-12-09).
      rmSync(file(src.folder, c.id), { force: true });
      // What its notes mention: the same notes, in their new place.
      for (const item of next.items) {
        if ((item as { entity?: string }).entity) movedText({ kind: "canvas-note", key: `${projectId}/${c.id}/${item.id}` }, { kind: "canvas-note", key: `${toProject}/${c.id}/${item.id}` });
      }
      if (c.id === id) moved = next;
    }
    // Every link to any of them, from anywhere, follows.
    const ids = new Set(moving.map((c) => c.id));
    for (const p of listProjects()) {
      for (const other of allCanvases(p.folder)) {
        let changed = false;
        const items = other.items.map((item) => {
          if (item.kind !== "canvas-link" || !ids.has(item.canvas ?? "") || (item.project ?? p.id) !== projectId) return item;
          changed = true;
          return { ...item, project: toProject };
        });
        if (changed) persist(p.folder, { ...other, items });
      }
    }
    moved = readCanvas(toProject, id);
  }

  // At the top level: no card on anything.
  if (!toParent) return moved!;
  // The card, on the new parent: below what is there, at its left.
  const parent = readCanvas(toProject, toParent);
  const placed = parent.items.filter((i) => i.kind !== "ink");
  const x = placed.length ? Math.min(...placed.map((i) => i.x)) : 0;
  const y = placed.length ? Math.max(...placed.map((i) => i.y + i.h)) + 40 : 0;
  persist(dst.folder, { ...parent, items: [...parent.items, { ...card, x, y, seen: { ...(card.seen ?? {}), title: doc.title } }] });
  return moved!;
}

/**
 * Every `canvas-link` that points here, from any project. Read by looking,
 * like everything else; at the size a person's projects reach, that is
 * quicker than keeping an index honest.
 */
/** How many canvases are inside this one, at any depth: what deleting it with them would take. */
export function canvasesBelow(projectId: string, id: string): number {
  const { folder } = findProject(projectId);
  const all = allCanvases(folder);
  const count = (parent: string): number => all.filter((c) => c.parent === parent).reduce((n, c) => n + 1 + count(c.id), 0);
  return count(id);
}

export function backlinks(projectId: string, id: string): Backlink[] {
  const found: Backlink[] = [];
  for (const p of listProjects()) {
    for (const doc of allCanvases(p.folder)) {
      for (const item of doc.items) {
        if (item.kind !== "canvas-link" || item.canvas !== id) continue;
        if ((item.project ?? p.id) !== projectId) continue;
        found.push({ project: p.id, canvas: doc.id, title: doc.title, item: item.id });
      }
    }
  }
  return found;
}

export function canvasVersions(projectId: string, id: string) {
  const { folder } = findProject(projectId);
  return listVersions(versionDir(machinery(folder), "canvas", id));
}

export function canvasVersion(projectId: string, id: string, name: string): CanvasDocument {
  const { folder } = findProject(projectId);
  return JSON.parse(readVersion(versionDir(machinery(folder), "canvas", id), name)) as CanvasDocument;
}

/** Restoring is a save of the old state — so it is itself a version, and can be undone the same way. */
export function restoreCanvas(projectId: string, id: string, name: string): CanvasDocument {
  const { folder } = writableProject(projectId);
  const old = canvasVersion(projectId, id, name);
  const current = readCanvas(projectId, id);
  const restored = { ...old, parent: current.parent, project: current.project };
  persist(folder, restored);
  return restored;
}

/** A project's canvases, whole: what is on them, for a glance. */
export function projectCanvases(projectId: string): CanvasDocument[] {
  return allCanvases(findProject(projectId).folder);
}


/**
 * A canvas's name where it is seen apart from its project (search, suggestions):
 * a project's top canvas is called "Canvas", which says nothing there, so it
 * is called by its project's name.
 */
export function canvasName(projectId: string, doc: { title: string; parent: string | null }): string {
  if (doc.parent || doc.title.trim().toLowerCase() !== "canvas") return doc.title;
  try { return `${findProject(projectId).name} canvas`; } catch { return doc.title; }
}

/**
 * What a canvas says, as words to read (meaning.ts): its title, its regions'
 * titles, then each thing on it — a note's words, a card's or a child's
 * title — top to bottom and left to right, so it reads about as it is laid out.
 */
export function canvasWords(doc: CanvasDocument, withTitle = true): string {
  const bits = withTitle ? [doc.title] : [];
  for (const r of doc.regions ?? []) if (r.title?.trim()) bits.push(r.title.trim());
  // Rows: things whose tops are within half a typical height of each other read left to right.
  const items = [...(doc.items ?? [])].sort((a, b) => (Math.abs(a.y - b.y) < 40 ? a.x - b.x : a.y - b.y));
  for (const i of items) {
    const kind = i.kind ?? "note";
    const said = kind === "note" ? String(i.text ?? "").replace(/<[^>]+>/g, " ") : String(i.seen?.title ?? i.text ?? "");
    const t = said.replace(/[ \t]+/g, " ").trim();
    if (t) bits.push(t);
  }
  return bits.join("\n\n");
}

// ------------------------------------------------------------ sync's way in (sync-apply.ts)

/** Which project a canvas is in, by its id: its file's folder. */
export function canvasPlace(id: string): { projectId: string; folder: string } | null {
  for (const p of listProjects()) if (existsSync(file(p.folder, id))) return { projectId: p.id, folder: p.folder };
  return null;
}
/** A canvas as another machine's records left it, written whole — none of a page's checks, which are a page's. */
export function writeCanvasSynced(projectId: string, doc: CanvasDocument): void {
  const { folder } = findProject(projectId);
  mkdirSync(dir(folder), { recursive: true });
  persist(folder, doc);
}
export function deleteCanvasSynced(projectId: string, id: string): void {
  const { folder } = findProject(projectId);
  rmSync(file(folder, id), { force: true });
}
