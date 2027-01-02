// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

import { attachFile, editEntity, readEntity } from "./entity-edit.js";
import { getWhereabouts, setWhereabouts } from "./whereabouts.js";
import { setCatalog } from "./catalog.js";
import * as clock from "./clock.js";
import * as review from "./review.js";
import * as fitness from "./fitness.js";
import * as dayNotice from "./day-notice.js";
import * as gut from "./gut.js";
import * as newsState from "./newsstate.js";
import * as predict from "./predict.js";
import { readHandwriting, warm as warmHandwriting } from "./handwriting.js";
import * as scores from "./scores.js";
import * as scraps from "./scraps.js";
import * as hiddenEvents from "./hidden-events.js";
import { publish as publishView, viewRange } from "./calendar-view.js";
import * as calendarFeeds from "./calendar-feeds.js";
import * as notesM from "./notes.js";
import { projectAbout, projectProfile, setProjectAbout } from "./project-describe.js";
import { nameByWords } from "./titles.js";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { connect } from "node:net";
import { chmodSync, existsSync, mkdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { CanvasDocument, Health } from "@talaris/model";
import { FILES, projectsRoot } from "./paths.js";
import { filedUnder, filingPatch, folderProjectOf, resolveProject } from "./filing.js";
import { allGlance, glance, glanceCounts, nearProject } from "./glance.js";
import { recentlyEdited } from "./recent.js";
import * as listening from "./listen.js";
import * as live from "./live.js";
import { archiveProject, archivedContents, listArchive, restoreProject, searchArchive, type Restore } from "./archive.js";
import { setStarredOrder, starredOrder } from "./starred.js";
import { findMentionables, placeEntity, placeOf } from "./mentionables.js";
import { spokenName } from "./names.js";
import { adoptFolder, createProject, ensureHome, findProject, listProjects, withProjectsKept, attachedFile, putProjectFile, readProject, renameProject, readProjectFile, writeExport } from "./projects.js";
import { BadRequest, Conflict, NotFound } from "./errors.js";
import {
  backlinks,
  canvasTree,
  renameCanvas,
  orderCanvases,
  starCanvas,
  canvasVersion,
  canvasVersions,
  createChild,
  deleteCanvas,
  moveCanvas,
  canvasesBelow,
  readCanvas,
  restoreCanvas,
  writeCanvas,
} from "./canvases.js";
import {
  createPage,
  dailyEnabled,
  dailyMonth,
  deletePage,
  pagesBelow,
  movePage,
  setPageNaming,
  pageTree,
  pageVersion,
  pageVersions,
  readPage,
  reorderPage,
  orderPages,
  starPage,
  restorePage,
  writePage,
  pageLook,
  setPageLook,
} from "./pages.js";

import * as entities from "./entities.js";
import * as tasks from "./tasks.js";
import * as lists from "./lists.js";
import { projectBrief } from "./project-brief.js";
import * as tagsM from "./tags.js";
import * as links from "./links.js";
import * as files from "./files.js";
import * as filelists from "./filelists.js";
import * as threads from "./threads.js";
import * as meaning from "./meaning.js";
import { resting, setResting } from "./rest.js";
import * as musings from "./musings.js";
import { contextFor, projectsNamedIn } from "./context.js";
import { MOST_ABOUT, aboutEntity } from "./about.js";
import { mergeEntities, mergedInto } from "./merge.js";
import * as suggest from "./suggest.js";
import { aboutIsYours, keptAbout, saveFileText } from "./filetext.js";
import { liveManifest, createObject, defineCollection, exportEnvelope, getInterchangeFile, patchObject, putInterchangeFile, readEnvelope, type WritePatch } from "./interchange.js";
import { Gone } from "./feed.js";
import { projectLinks, saveLink, todayLinks, unsaveLink } from "./weblinks.js";
import { joinAccountTwins, ownCalendar, ownEvents, setOwnColor, takenElsewhere } from "./own-calendar.js";
import * as plugins from "./plugins.js";
import { DATA_DIR, Locked, recoveryKept, recoveryState, replaceRecovery, unlock } from "./vault.js";
import { SealError } from "./seal.js";
import { backupNow, backupStatus, previewBackup, reviveBackup } from "./backup.js";
import { encryptedProjects, setProjectEncrypted } from "./sealed-projects.js";
import * as activity from "./activity.js";
import { shareClip, takeClip, unshareClip } from "./clipboard-share.js";
import { addClip, clearClips, clipPicture, keepClips, listClips, pinClip, removeClip, type NewClip } from "./clipboard.js";
import { round as syncRound, setFolder as setSyncFolder, syncStatus, tick as syncTick } from "./sync-folder.js";
import { seed } from "./sync-seed.js";
import { setDevice, setSyncing } from "./records.js";
import { prefs, replacedFor, setPrefs } from "./sync-apply.js";
import { keepWallpaper } from "./wallpapers.js";

/**
 * The core's HTTP, on a Unix socket. No port is opened: a port would make every
 * process on the machine a client of something that holds a person's work.
 * Plain `node:http` rather than a framework, because the routes are few and the
 * dependency would be most of the code.
 */

export const VERSION = "0.0.0";

/** A request body larger than this is refused rather than read. */
const MAX_BODY = 64 * 1024 * 1024;


/** A request's body as bytes, as they came: a file handed over (*Files*). */
function bodyBytes(req: IncomingMessage): Promise<Buffer> {
  return new Promise((ok, fail) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        fail(new BadRequest("request too large"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => ok(Buffer.concat(chunks)));
    req.on("error", fail);
  });
}

function body(req: IncomingMessage): Promise<string> {
  return new Promise((ok, fail) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        fail(new BadRequest("request too large"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => ok(Buffer.concat(chunks).toString("utf8")));
    req.on("error", fail);
  });
}

async function json<T>(req: IncomingMessage): Promise<T> {
  const text = await body(req);
  try {
    return (text ? JSON.parse(text) : {}) as T;
  } catch {
    throw new BadRequest("body is not JSON");
  }
}

function send(res: ServerResponse, status: number, value: unknown): void {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  res.writeHead(status, {
    "content-type": typeof value === "string" ? "text/markdown; charset=utf-8" : "application/json",
  });
  res.end(text);
}

type Handler = (req: IncomingMessage, params: string[], query: URLSearchParams) => Promise<unknown> | unknown;
/** An answer with its own status: a create that made something is 201, a refused write 409. */
class Answer {
  constructor(readonly status: number, readonly body: unknown) {}
}
/** Bytes answered as they are — a file — rather than as JSON; for HEAD, the status alone. */
class Bytes {
  constructor(readonly data: Buffer, readonly type = "application/octet-stream") {}
}

/**
 * The routes, most particular first: where two could answer a path, a fixed segment wins over a `:param` at the first
 * place they differ (`/projects/counts` before `/projects/:id`), and otherwise the one declared first. Kept so as they
 * are added — the first match answers — rather than by the order they are written in, which nineteen pairs depended
 * on and one comment guarded (spaghetti audit, 2026-12-14).
 */
const routes: Array<[string, RegExp, Handler, number[]]> = [];
const particular = (pattern: string) => pattern.split("/").map((seg) => (seg.startsWith(":") ? 1 : 0));
const before = (a: number[], b: number[]) => {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i]! < b[i]!;
  return a.length < b.length;
};
function route(method: string, pattern: string, handler: Handler): void {
  const re = new RegExp("^" + pattern.replace(/:[a-z]+/g, "([^/]+)") + "$");
  const key = particular(pattern);
  const at = routes.findIndex((r) => before(key, r[3]));
  routes.splice(at === -1 ? routes.length : at, 0, [method, re, handler, key]);
}

function need(query: URLSearchParams, key: string): string {
  const v = query.get(key);
  if (!v) throw new BadRequest(`?${key}= is required`);
  return v;
}

// Sync with other machines (sync-folder.ts, docs/SYNC.md): its state, and this machine made the first — sync turned
// on with a folder, and everything it has written there as records for others to join from.
route("GET", "/sync", () => ({ ...syncStatus(), first: existsSync(join(DATA_DIR, "sync", "first")) }));
// What another machine's change replaced here (sync-apply.ts, the replaced log), newest first, with what it was on —
// for Settings, Sync: nothing is lost to a conflict without being kept here.
route("GET", "/sync/replaced", (_r, _p, q) => {
  const limit = Math.min(200, Number(q.get("limit") ?? 50) || 50);
  return replacedFor().slice(0, limit).map((r) => {
    let what = r.of;
    if (r.of.startsWith("e:")) { try { what = entities.titleOf(entities.getEntity(r.of.slice(2))); } catch { what = "something since deleted"; } }
    else if (r.of.startsWith("page:")) what = `the page ${r.of.slice(5).split("/").pop()}`;
    else if (r.of === "prefs") what = "your settings";
    else if (r.of.startsWith("plugin:")) what = `the ${r.of.slice(7)} plugin's settings`;
    const value = typeof r.value === "string" ? r.value.slice(0, 300) : JSON.stringify(r.value)?.slice(0, 300);
    return { of: r.of, what, field: r.field, value, when: r.when };
  });
});
// Your settings, as the machines agree on them (sync-apply.ts): read by the screens as they start and when told,
// and a change made here given to them to keep and record.
route("GET", "/sync/prefs", () => prefs());
// This machine's Syncthing device (records.ts, setDevice): said by Settings, Sync, as Syncthing says it.
route("PUT", "/sync/device", async (req) => {
  const { device } = await json<{ device?: string }>(req);
  if (!device) throw new Conflict("a device id is needed");
  return setDevice(device);
});
// A picture chosen as a wallpaper, copied into Talaris's own (wallpapers.ts): its path there, which travels.
route("POST", "/wallpapers", async (req) => {
  const { path } = await json<{ path?: string }>(req);
  if (!path) throw new Conflict("a picture's path is needed");
  try { return { path: keepWallpaper(path) }; } catch (e) { throw new Conflict((e as Error).message); }
});
route("POST", "/sync/prefs", async (req) => {
  const { set = {}, unset = [] } = await json<{ set?: Record<string, unknown>; unset?: string[] }>(req);
  setPrefs(set, unset);
  return { ok: true };
});
// The machine others join, made so by hand (docs/SYNC.md, *Joining*): its whole Talaris seeded as records, and the mark
// that only it may give its settings as where the others start (surfaces/prefsync.py). No page calls it.
route("POST", "/sync/first", async (req) => {
  const { folder } = await json<{ folder?: string }>(req);
  if (!folder) throw new BadRequest("a sync folder is needed");
  setSyncing(true);
  setSyncFolder(folder);
  writeFileSync(join(DATA_DIR, "sync", "first"), new Date().toISOString());
  const seeded = seed();
  syncTick();
  return { seeded, ...syncStatus() };
});
route("GET", "/health", (): Health => ({ ok: true, name: "talaris-core", version: VERSION, projectsRoot: projectsRoot() }));

route("GET", "/projects", () => listProjects());
// A project as it is named — by Morgan's tools, both sets alike (filing.ts, resolveProject). Before /projects/:id, which would take "resolve" for an id.
// How many things each project holds or touches (glance.ts, glanceCounts): the Library's side list, as its Catalog counts.
route("GET", "/projects/counts", () => glanceCounts());
// The Library's Catalog of every project (glance.ts, allGlance): each thing once, with the projects it is in.
// `fresh`: read now, not the minute-old answer kept for the side list's counts (the Catalog, as it is opened).
route("GET", "/projects/everything", (_r, _p, q) => allGlance(q.get("fresh") === "1"));
// The Catalog's stars and hand-made orders, yours on every machine (your settings, sync-apply.ts): the things starred,
// by key, and each order by `<project or all>/<kind>`, as a list of keys.
route("GET", "/projects/catalog", () => {
  const p = prefs();
  return { starred: Array.isArray(p["catalog.starred"]) ? p["catalog.starred"] : [], order: (p["catalog.order"] && typeof p["catalog.order"] === "object") ? p["catalog.order"] : {} };
});
route("PUT", "/projects/catalog", async (req) => { setCatalog(await json<Parameters<typeof setCatalog>[0]>(req)); return { ok: true }; });
route("GET", "/projects/resolve", (_r, _p, q) => {
  tasks.syncProjectEntities(); // every project in use has its entity, so a task can be filed under the one found
  return resolveProject(q.get("name") ?? "");
});
// The archive: a project out of every context, browsed and brought back here (archive.ts).
route("GET", "/archive", () => listArchive());
route("GET", "/archive/search", (_r, _p, q) => searchArchive(q.get("q") ?? "", Number(q.get("limit") ?? 40)));
route("GET", "/archive/:id", (_r, [id]) => archivedContents(id!));
route("POST", "/projects/:id/archive", (_r, [id]) => archiveProject(id!));
route("POST", "/projects/:id/restore", async (req, [id]) => restoreProject(id!, await json<Restore>(req).catch(() => ({}))));
route("POST", "/projects", async (req) => {
  const b = await json<{ name?: string; adopt?: string }>(req);
  if (b.adopt) return adoptFolder(b.adopt, b.name);
  if (!b.name) throw new BadRequest("a project needs a name");
  return createProject(b.name);
});
route("PUT", "/projects/:id/name", async (req, [id]) => {
  const b = await json<{ name?: string }>(req);
  const p = renameProject(id!, b.name ?? "");
  tasks.syncProjectEntities(); // its entity takes the new name
  return p;
});
route("GET", "/projects/:id", (_r, [id]) => {
  const p = findProject(id!);
  return { ...p, project: readProject(p.folder) };
});

route("GET", "/projects/:id/canvases", (_r, [id]) => canvasTree(id!));
// Scraps (scraps.ts): pieces of a canvas kept under a name, to bring in on any.
route("GET", "/scraps", () => scraps.listScraps());
route("POST", "/scraps", async (req) => scraps.saveScrap(await json(req)));
route("PATCH", "/scraps/:id", async (req, [id]) => scraps.renameScrap(id!, (await json<{ name?: string }>(req)).name));
route("DELETE", "/scraps/:id", (_r, [id]) => scraps.deleteScrap(id!));
// The top level, where a canvas is no other's: `root` in a path or a body (`/canvases/root/children`, `parent: "root"`
// or none), as a project's pages are made at the top level by having no parent.
const TOP = "root";
const parentOf = (cid: string | null | undefined) => (!cid || cid === TOP ? null : cid);
route("GET", "/projects/:id/canvases/:cid", (_r, [id, cid]) => readCanvas(id!, cid!));
route("PUT", "/projects/:id/canvases/:cid", async (req, [id, cid], q) => {
  const doc = await json<CanvasDocument>(req);
  if (doc.id !== cid) throw new BadRequest("the body is a different canvas");
  return writeCanvas(id!, doc, { detach: q.get("detach") === "1" });
});
route("PUT", "/projects/:id/canvases/:cid/title", async (req, [id, cid]) => {
  const b = await json<{ title?: string }>(req);
  return renameCanvas(id!, cid!, b.title ?? "");
});
route("DELETE", "/projects/:id/canvases/:cid", (_r, [id, cid], q) => {
  deleteCanvas(id!, cid!, { withChildren: q.get("all") === "1" });
  return { ok: true };
});
// How many are inside: the drawer's second question before deleting them all.
// Moved to be inside another canvas, or to the top level (`parent` "root"), in this project or another (canvases.ts, moveCanvas).
route("POST", "/projects/:id/canvases/:cid/move", async (req, [id, cid]) => {
  const b = await json<{ project?: string; parent?: string | null }>(req);
  if (b.parent === undefined) throw new BadRequest("inside which canvas, or \"root\"?");
  return moveCanvas(id!, cid!, b.project || id!, parentOf(b.parent));
});
route("GET", "/projects/:id/canvases/:cid/below", (_r, [id, cid]) => ({ count: canvasesBelow(id!, cid!) }));
route("POST", "/projects/:id/canvases/:cid/children", async (req, [id, cid]) => {
  const b = await json<{ title?: string; x?: number; y?: number }>(req);
  return createChild(id!, parentOf(cid), b.title ?? "", { x: b.x ?? 0, y: b.y ?? 0 });
});
route("PUT", "/projects/:id/canvases/:cid/star", async (req, [id, cid]) => {
  starCanvas(id!, cid!, Boolean((await json<{ starred?: boolean }>(req)).starred));
  return { ok: true };
});
route("PUT", "/projects/:id/canvases/:cid/order", async (req, [id, cid]) => {
  orderCanvases(id!, parentOf(cid), (await json<{ children?: string[] }>(req)).children ?? []);
  return { ok: true };
});
route("GET", "/projects/:id/canvases/:cid/backlinks", (_r, [id, cid]) => backlinks(id!, cid!));
route("GET", "/projects/:id/canvases/:cid/versions", (_r, [id, cid]) => canvasVersions(id!, cid!));
route("GET", "/projects/:id/canvases/:cid/versions/:name", (_r, [id, cid, name]) => canvasVersion(id!, cid!, name!));
route("POST", "/projects/:id/canvases/:cid/versions/:name/restore", (_r, [id, cid, name]) =>
  restoreCanvas(id!, cid!, name!));

route("POST", "/projects/:id/exports", async (req, [id]) => {
  const b = await json<{ name?: string; kind?: string; data?: string }>(req);
  if (!b.data || !b.kind) throw new BadRequest("an export needs its kind and its data, base64");
  const path = writeExport(id!, b.name ?? "Canvas", b.kind, Buffer.from(b.data, "base64"));
  return { path, folder: findProject(id!).folder };
});
// A project's files (projects.ts, `Files/`): attached to a page or a canvas note, linked by their path.
route("POST", "/projects/:id/files", async (req, [id]) => {
  const b = await json<{ name?: string; data?: string }>(req);
  if (!b.name || !b.data) throw new BadRequest("a file has a name and data (base64)");
  return putProjectFile(id!, b.name, Buffer.from(b.data, "base64"));
});
// Where it is, to be opened as it is — or, sealed, its bytes, to be opened as a copy.
route("GET", "/projects/:id/file", (_r, [id], q) => {
  const at = attachedFile(id!, need(q, "path"));
  return { path: need(q, "path"), abs: at.abs, sealed: at.sealed };
});
route("GET", "/projects/:id/file/data", (_r, [id], q) => ({ data: readProjectFile(id!, need(q, "path")).toString("base64") }));
// Files (files.ts): every project's files, and what Talaris holds for each project that is not a file there.
route("GET", "/files", (_r, _p, q) => withProjectsKept(() => {
  const got = files.listFiles({ project: q.get("project") ?? "", q: q.get("q") ?? "", types: q.getAll("type").filter(Boolean),
    status: q.get("status") ?? "", tags: q.getAll("tag"), days: Number(q.get("days") ?? 0) || undefined,
    sort: q.get("sort") === "date" ? "date" : "name", limit: Number(q.get("limit") ?? 2000), ...(q.get("list") ? { list: q.get("list")! } : {}) });
  // How far search has read each (meaning.ts): what the panel marks as not read yet.
  return { ...got, ...meaning.fileReadStates(got.rows) };
}));
route("GET", "/files/version", () => ({ version: files.filesVersion(), readings: meaning.readingsSoFar() }));
// A canvas or one of Morgan's threads brought into another project: a shortcut there (files.ts).
route("POST", "/files/thing-shortcut", async (req) => {
  const b = await json<{ project?: string; key?: string }>(req);
  if (!b.project || !b.key) throw new BadRequest("a project, and the canvas or thread to bring into it");
  return files.makeThingShortcut(b.project, b.key);
});
route("GET", "/projects/:id/profile", (_r, [id]) => projectProfile(id!));
// A project's description, as the Library shows and edits it (project-describe.ts).
route("GET", "/projects/:id/about", (_r, [id]) => projectAbout(id!));
// What a project chat is told of the project at each turn (project-brief.ts): plain text, from Talaris's own things.
route("GET", "/projects/:id/brief", (_r, [id]) => projectBrief(id!));
route("PUT", "/projects/:id/about", async (req, [id]) => setProjectAbout(id!, String((await json<{ about?: string }>(req)).about ?? "")));
// One thread, by its id (one merged away leads to where it went): what a canvas card of it shows.
route("GET", "/threads/:id", (_r, [id]) => {
  const t = threads.threadById(id!);
  if (!t) throw new NotFound(`no thread ${id}`);
  const { ts: _ts, ...rest } = t;
  return rest;
});
// A conversation deleted from the Library: Morgan's to do, and for good. Under /files, where the Library may go.
route("GET", "/files/conversation/:id/deleting", (_r, [id]) => threads.deletingThread(id!));
route("DELETE", "/files/conversation/:id", (_r, [id], q) => threads.deleteThread(id!, q.get("notes") === "1"));
route("GET", "/threads", () => ({ ...threads.threadsStatus(), threads: threads.threads().map(({ ts: _ts, ...t }) => t) }));
// Lists (filelists.ts): a project's, as a tree with counts; made, renamed, moved, deleted; things put in and taken out, and ordered.
route("GET", "/files/lists", (_r, _p, q) => filelists.listTree(need(q, "project")));
route("GET", "/files/lists/holding", (_r, _p, q) => filelists.listsHolding(need(q, "project"), need(q, "key")));
route("POST", "/files/lists", async (req) => {
  const b = await json<{ project?: string; name?: string; parent?: string | null }>(req);
  if (!b.project || !b.name) throw new BadRequest("a project, and the list's name");
  return filelists.createList(b.project, b.name, b.parent ?? null);
});
route("PUT", "/files/lists/:id", async (req, [id]) => {
  const b = await json<{ project?: string; name?: string; parent?: string | null; index?: number }>(req);
  if (!b.project) throw new BadRequest("the list's project");
  if (b.name !== undefined) filelists.renameList(b.project, id!, b.name);
  if (b.parent !== undefined) filelists.moveList(b.project, id!, b.parent, b.index);
  return { ok: true };
});
route("DELETE", "/files/lists/:id", (_r, [id], q) => ({ ok: true, gone: filelists.deleteList(need(q, "project"), id!) }));
route("POST", "/files/lists/:id/items", async (req, [id]) => {
  const b = await json<{ project?: string; keys?: string[] }>(req);
  if (!b.project || !Array.isArray(b.keys)) throw new BadRequest("the list's project, and what to put in it");
  const mine = new Set(files.listFiles({ project: b.project }).rows.map((r) => r.key));
  return filelists.addToList(b.project, id!, b.keys, (k) => mine.has(k));
});
route("DELETE", "/files/lists/:id/items", async (req, [id]) => {
  const b = await json<{ project?: string; keys?: string[] }>(req);
  if (!b.project || !Array.isArray(b.keys)) throw new BadRequest("the list's project, and what to take out of it");
  return { ok: true, removed: filelists.removeFromList(b.project, id!, b.keys) };
});
route("PUT", "/files/lists/:id/order", async (req, [id]) => {
  const b = await json<{ project?: string; keys?: string[] }>(req);
  if (!b.project || !Array.isArray(b.keys)) throw new BadRequest("the list's project, and its order");
  filelists.orderList(b.project, id!, b.keys);
  return { ok: true };
});
// How many of each thing Files' left side lists (files.ts): projects, and in the project chosen, statuses, types, tags.
route("GET", "/files/counts", (_r, _p, q) => files.fileCounts(q.get("project") || undefined));
// Linked folders (files.ts): what one holds, before linking it; linked, and watched; no longer watched; those watched.
route("GET", "/files/folder", (_r, _p, q) => { const f = files.folderFiles(need(q, "path")); return { folder: f.folder, count: f.paths.length, most: f.most }; });
route("POST", "/files/folder", async (req) => {
  const b = await json<{ project?: string; path?: string }>(req);
  if (!b.project || !b.path) throw new BadRequest("a folder, and the project to link it into");
  return files.linkFolder(b.project, b.path);
});
// Unlinked: no longer watched, and its files out of the project (the files themselves untouched).
route("DELETE", "/files/folder", (_r, _p, q) => ({ gone: files.unlinkFolder(need(q, "project"), need(q, "path")) }));
// Looked at now, rather than when it next changes: what is new linked, what is gone let go.
route("POST", "/files/folder/refresh", async (req) => {
  const b = await json<{ project?: string; path?: string }>(req);
  if (!b.project || !b.path) throw new BadRequest("a linked folder, and its project");
  if (!files.foldersLinked(b.project).some((f) => f.folder === b.path)) throw new NotFound("not a folder linked into that project");
  return { changed: await files.syncFolder(b.project, b.path) };
});
// What a project has linked from elsewhere: its folders and its files linked on their own (the Library's project pane).
route("GET", "/files/linked", (_r, _p, q) => files.linkedInto(need(q, "project")));
route("POST", "/files/rename", async (req) => {
  const b = await json<{ project?: string; path?: string; name?: string }>(req);
  if (!b.project || !b.path || !b.name) throw new BadRequest("the project, the file's path, and its new name");
  files.renameFile(b.project, b.path, b.name);
  return { ok: true };
});
route("POST", "/files/move", async (req) => {
  const b = await json<{ project?: string; path?: string; toProject?: string; toDir?: string }>(req);
  if (!b.project || !b.path) throw new BadRequest("the project and the file's path");
  return files.moveWithin(b.project, b.path, b.toProject || b.project, b.toDir ?? "");
});
route("POST", "/files/trash", async (req) => {
  const b = await json<{ project?: string; path?: string }>(req);
  if (!b.project || !b.path) throw new BadRequest("the project and the file's path");
  files.trashFile(b.project, b.path);
  return { ok: true };
});
route("PUT", "/files/tags", async (req) => {
  const b = await json<{ project?: string; path?: string; entity?: string; tags?: string[] }>(req);
  if (b.entity) return { tags: entities.updateEntity(b.entity, { tags: tagsM.cleanTags(b.tags ?? []) }).tags ?? [] };
  if (!b.project || !b.path) throw new BadRequest("the project and the file's path, or its entity");
  return { tags: files.setFileTags(b.project, b.path, b.tags ?? []) };
});
route("POST", "/files/shortcut", async (req) => {
  const b = await json<{ project?: string; path?: string }>(req);
  if (!b.project || !b.path) throw new BadRequest("the project and the file");
  return files.makeShortcut(b.project, b.path);
});
route("DELETE", "/files/shortcut/:id", (_r, [id]) => ({ ok: true, ...files.removeShortcut(id!) }));
route("POST", "/files/bring-in/check", async (req) => {
  const b = await json<{ project?: string; path?: string; dir?: string }>(req);
  if (!b.project || !b.path) throw new BadRequest("the project and the file");
  return files.checkBringIn(b.path, b.project, b.dir ?? "");
});
route("POST", "/files/bring-in", async (req) => {
  const b = await json<{ project?: string; path?: string; dir?: string; name?: string; confirmed?: boolean }>(req);
  if (!b.project || !b.path) throw new BadRequest("the project and the file");
  // Moving a file in is asked first, always: what it would disturb was shown (`/files/bring-in/check`).
  if (b.confirmed !== true) throw new Conflict("moving a file in is confirmed first");
  return files.bringIn(b.path, b.project, b.dir ?? "", b.name);
});
route("POST", "/files/snapshot/save", async (req) => {
  const b = await json<{ holder?: string; sha256?: string; project?: string; dir?: string }>(req);
  if (!b.holder || !b.sha256 || !b.project) throw new BadRequest("the thing it is on, which copy, and the project");
  return files.saveSnapshot(b.holder, b.sha256, b.project, b.dir || undefined);
});
route("POST", "/files/open-copy", async (req) => ({ path: files.openableCopy(await json<{ sha256?: string; project?: string; path?: string; name?: string }>(req)) }));
// Search by meaning (meaning.ts): what is nearest what was asked; how the index stands; a pass now.
route("GET", "/meaning", async (_r, _p, q) => meaning.searchMeaning(q.get("q") ?? "", { limit: Number(q.get("limit") ?? 20),
  ...(q.get("kind") ? { kind: q.get("kind")! } : {}), ...(q.get("project") ? { project: q.get("project")! } : {}), ...(q.get("floor") ? { floor: Number(q.get("floor")) } : {}) }));
route("GET", "/meaning/status", () => meaning.meaningStatus());
// How alike in meaning some short texts are, each to each (the news's headlines); null with no model server in reach.
route("POST", "/meaning/likeness", async (req) => {
  const { texts } = await json<{ texts?: unknown }>(req);
  if (!Array.isArray(texts) || texts.length > 400 || !texts.every((t) => typeof t === "string")) throw new BadRequest("up to 400 texts");
  return { rows: (await meaning.likeness(texts as string[], texts as string[]))?.map((r) => r.map((n) => Math.round(n * 1000) / 1000)) ?? null };
});
// Where the words themselves are written: no model server needed.
route("GET", "/meaning/words", (_r, _p, q) => meaning.findWords(q.get("q") ?? "", { ...(q.get("first") ? { first: q.get("first")! } : {}), ...(q.get("off") ? { off: q.get("off")!.split(",") } : {}) }));
// Files looked at for anything new or changed, now (Settings, Data, Scan now).
route("POST", "/meaning/scan", async () => meaning.scanFiles());
// The files that gave no words when read; some (or all) read again, now.
route("GET", "/meaning/nowords", () => meaning.filesWithNoWords());
route("POST", "/meaning/read-again", async (req) => {
  const b = await json<{ keys?: string[] }>(req);
  const keys = b.keys?.length ? b.keys : meaning.filesWithNoWords().map((f) => f.key);
  const again = meaning.readAgain(keys);
  const r = await meaning.scanFiles();
  return { again, read: r.read };
});
// Away, or back: Talaris's hypridle says (power.py) — what "while idle" reads files by.
route("POST", "/meaning/idle", async (req) => { meaning.setIdle((await json<{ idle?: boolean }>(req)).idle !== false); return { ok: true }; });
// The screen Morgan's alone, or the desktop back (surfaces/resting.py): what runs by itself waits; back, synced at once.
route("POST", "/rest", async (req) => {
  const was = resting();
  setResting((await json<{ on?: boolean }>(req)).on !== false);
  if (was && !resting()) setImmediate(syncRound);
  return { resting: resting() };
});
route("POST", "/meaning/reindex", async () => ({ embedded: await meaning.reindex() }));
route("GET", "/meaning/models", async (_r, _p, q) => {
  // The models a server offers that make vectors, for Settings to choose from.
  const url = need(q, "url").replace(/\/+$/, "");
  if (!/^https?:\/\//.test(url)) throw new BadRequest("an http(s) address");
  const r = await fetch(`${url}/api/tags`, { signal: AbortSignal.timeout(8000) }).catch((e) => { throw new Conflict(`could not reach it: ${(e as Error).message}`); });
  if (!r.ok) throw new Conflict(`it answered ${r.status}`);
  const models = ((await r.json()) as { models?: { name: string; details?: { family?: string } }[] }).models ?? [];
  return models.filter((m) => /embed|bge|minilm|e5|gte/i.test(m.name) || ["bert", "nomic-bert"].includes(m.details?.family ?? "")).map((m) => m.name.replace(/:latest$/, ""));
});
// A project at a glance (glance.ts): its own things, one step out, and how they are tied.
route("GET", "/projects/:id/glance", (_r, [id], q) => glance(id!, Number(q.get("steps") ?? 1), q.get("from") ?? ""));
route("GET", "/projects/:id/pages", (_r, [id]) => pageTree(id!));
route("GET", "/projects/:id/daily", (_r, [id], q) => ({ enabled: dailyEnabled(id!), days: dailyMonth(id!, need(q, "month")) }));
route("POST", "/projects/:id/pages", async (req, [id]) => {
  const b = await json<{ parent?: string | null; title?: string }>(req);
  return createPage(id!, b.parent ?? null, b.title ?? "");
});
route("PUT", "/projects/:id/page/star", async (req, [id], q) => {
  starPage(id!, need(q, "path"), Boolean((await json<{ starred?: boolean }>(req)).starred));
  return { ok: true };
});
route("GET", "/projects/:id/starred-order", (_r, [id]) => starredOrder(id!));
route("PUT", "/projects/:id/starred-order", async (req, [id]) => {
  const b = await json<{ kind?: string; keys?: string[] }>(req);
  if (b.kind !== "pages" && b.kind !== "canvases") throw new BadRequest("kind is pages or canvases");
  return setStarredOrder(id!, b.kind, b.keys ?? []);
});
route("PUT", "/projects/:id/pages/order", async (req, [id]) => {
  const b = await json<{ parent?: string | null; names?: string[] }>(req);
  orderPages(id!, b.parent ?? "", b.names ?? []);
  return { ok: true };
});
route("GET", "/projects/:id/page", (_r, [id], q) => readPage(id!, need(q, "path")));
route("PUT", "/projects/:id/page", async (req, [id], q) => {
  const path = need(q, "path");
  const text = await body(req);
  writePage(id!, path, text);
  notesM.dayWritten(id!, path);
  // Not named by you: called by its first sentence (titles.ts) — the page's new path said, for the page open on it.
  const renamed = nameByWords(id!, path, text);
  return { ok: true, ...(renamed ? { path: renamed } : {}) };
});
route("DELETE", "/projects/:id/page", (_r, [id], q) => {
  deletePage(id!, need(q, "path"), { withChildren: q.get("all") === "1" });
  return { ok: true };
});
// The web pages a project points at, read from its words, and one saved into them (weblinks.ts): the browser's.
route("GET", "/projects/:id/weblinks", (_r, [id]) => projectLinks(id!));
route("POST", "/projects/:id/weblinks", async (req, [id]) => saveLink(id!, await json<Parameters<typeof saveLink>[1]>(req)));
route("DELETE", "/projects/:id/weblinks", (_r, [id], q) => unsaveLink(id!, need(q, "url")));
// The links in today's events, a meeting's own first.
route("GET", "/calendar/today/links", () => todayLinks());
route("GET", "/projects/:id/page/below", (_r, [id], q) => ({ pages: pagesBelow(id!, need(q, "path")) }));
route("POST", "/projects/:id/page/move", async (req, [id]) => {
  const b = await json<{ path?: string; parent?: string | null; title?: string; index?: number }>(req);
  if (!b.path) throw new BadRequest("path is required");
  const was = b.path.slice(b.path.lastIndexOf("/") + 1);
  const moved = movePage(id!, b.path, b.parent ?? null, b.title);
  if (typeof b.index === "number") reorderPage(id!, moved.path, b.index);
  // Renamed by you: your name stays, no longer its first sentence's to give (titles.ts).
  if (typeof b.title === "string" && b.title.trim() && b.title.trim() !== was) setPageNaming(id!, moved.path, "you");
  return moved;
});
route("GET", "/projects/:id/page/look", (_r, [id], q) => pageLook(id!, need(q, "path")));
route("PUT", "/projects/:id/page/look", async (req, [id], q) =>
  setPageLook(id!, need(q, "path"), await json<{ paper?: string | null }>(req)));
route("GET", "/projects/:id/page/versions", (_r, [id], q) => pageVersions(id!, need(q, "path")));
route("GET", "/projects/:id/page/versions/:name", (_r, [id, name], q) => pageVersion(id!, need(q, "path"), name!));
route("POST", "/projects/:id/page/versions/:name/restore", (_r, [id, name], q) =>
  restorePage(id!, need(q, "path"), name!));

// ------------------------------------------------------------ entities

route("GET", "/entities", (_r, _p, q) => {
  // `near`: a project, whose own things and what they touch come first, and say so.
  const near = q.get("near") ? nearProject(q.get("near")!) : undefined;
  const found = entities.findEntities({ q: q.get("q") ?? "", kind: q.get("kind") ?? undefined, limit: Number(q.get("limit") ?? 50), archived: q.get("archived") === "1", prefer: q.get("prefer") ?? undefined, near });
  return near ? found.map((s) => ({ ...s, near: near.has(s.id) })) : found;
});
route("POST", "/entities", async (req) => entities.createEntity(await json<entities.NewEntity>(req)));
// Context for what was typed (context.ts): what holds its words, and everything the things it names touch.
route("GET", "/context", (_r, _p, q) => contextFor(q.get("q") ?? "", { limit: Number(q.get("limit") ?? 20) }));
route("POST", "/context/projects", async (req) => {
  const b = await json<{ texts?: unknown }>(req);
  return (Array.isArray(b.texts) ? b.texts : []).slice(0, 200).map((t) => projectsNamedIn(String(t ?? "")));
});
route("GET", "/entities/by-source", (_r, _p, q) => entities.bySource({ kind: need(q, "kind"), key: need(q, "key") }));
route("POST", "/entities/mirror/events", async (req) => {
  const b = await json<{ events?: entities.MirroredEvent[] }>(req);
  const ids = (b.events ?? []).map((e) => entities.mirrorEvent(e).id);
  // A meeting a sync brought before its account's reached here: one, now (own-calendar.ts) — answered as the one kept.
  if (joinAccountTwins()) return { ids: ids.map((id) => mergedInto(id) ?? id) };
  return { ids };
});
// The projects a thing is filed under, by its type's own field (filing.ts): what an event's sheet shows and changes.
route("GET", "/entities/:id/projects", (_r, [id]) => ({ projects: filedUnder(entities.getEntity(id!)) }));
route("PUT", "/entities/:id/projects", async (req, [id]) => {
  const o = entities.getEntity(id!);
  const type = entities.types().find((t) => t.id === o.type);
  const patch = filingPatch(type, (await json<{ projects?: string[] }>(req)).projects ?? []);
  if (!Object.keys(patch).length) throw new Conflict("this kind of thing is filed under no project");
  entities.updateEntity(o.id, { properties: patch });
  return { projects: filedUnder(entities.getEntity(o.id)) };
});
route("POST", "/entities/person", async (req) => {
  const b = await json<{ email?: string; name?: string }>(req);
  if (!b.email) throw new BadRequest("a person is found by email");
  if (!entities.isPersonAddress(b.email)) throw new BadRequest("that address is a calendar's, not a person's");
  return entities.personFor(b.email, b.name);
});
// What an @ can link (mentionables.ts): entities, pages and canvases, this project's first.
route("GET", "/mentionables", (_r, _p, q) =>
  findMentionables(q.get("q") ?? "", q.get("project") ?? "", Math.min(Number(q.get("limit") ?? 12), 40), q.get("project") ? nearProject(q.get("project")!) : undefined));
// A page or a canvas, as the entity that stands for it (made the first time it is linked).
route("POST", "/entities/place", async (req) => {
  const b = await json<{ kind?: string; project?: string; where?: string; title?: string }>(req);
  if (b.kind === "thread" && b.where) return threads.threadEntity(b.where);
  if ((b.kind !== "page" && b.kind !== "canvas") || !b.project || !b.where) throw new BadRequest("a place is a page, a canvas, or one of Morgan's threads");
  return placeEntity(b.kind, b.project, b.where, b.title ?? "");
});
// Where an entity standing for a page or a canvas points, to open it there; null for any other.
// Not a page's or a canvas's entity: a 404, not an empty answer — a null here
// was answered {ok: true}, which every page took for a place.
// All of it that Glance shows, in words, for Morgan (about.ts): what goes with an `@` in a message.
route("GET", "/entities/:id/about", (_r, [id], q) => ({ text: aboutEntity(id!, Math.max(1000, Math.min(MOST_ABOUT, Number(q.get("most")) || MOST_ABOUT))) }));
route("GET", "/entities/:id/place", (_r, [id]) => {
  const place = placeOf(entities.getEntity(id!));
  if (!place) throw new NotFound(`${id} is not a page or a canvas`);
  return place;
});
// People (DESIGN, People): each as a row, and their ties to contact cards.
route("GET", "/people", () => entities.listPeople());
// The organizations marked as one's own, for People's "My organizations".
route("GET", "/people/my-organizations", () => entities.myOrganizations());
// Tags across everything (tags.ts): every tag with its count; what carries one (or several: ?tag=a&tag=b, &all=1 for every one);
// a page's own, read and set whole.
route("GET", "/tags", () => tagsM.allTags());
route("GET", "/tags/things", (_r, _p, q) => tagsM.tagged(q.getAll("tag"), { all: q.get("all") === "1", ...(q.get("kind") ? { kind: q.get("kind")! } : {}) }));
route("GET", "/projects/:id/page/tags", (_r, [id], q) => tagsM.pageTags(id!, need(q, "path")));
route("PUT", "/projects/:id/page/tags", async (req, [id], q) => tagsM.setPageTags(id!, need(q, "path"), (await json<{ tags?: string[] }>(req)).tags ?? []));
// A page's projects (notes.ts): the one it lives in first, then any it is also in, by the entities standing for them;
// set whole — the one it lives in taken off moves it to the first left, or among Home's Pages. Answers where it is now.
route("GET", "/projects/:id/page/projects", (_r, [id], q) => notesM.pageProjects(id!, need(q, "path")));
route("PUT", "/projects/:id/page/projects", async (req, [id], q) => notesM.setPageProjects(id!, need(q, "path"), (await json<{ projects?: string[] }>(req)).projects ?? []));
route("GET", "/people/organizations", () => entities.listOrganizations());
route("PUT", "/people/my-organizations", async (req) => entities.setMyOrganizations((await json<{ names?: string[] }>(req)).names ?? []));
// Address-book cards as people (People: everyone in your address books).
route("POST", "/people/from-cards", async (req) => {
  const b = await json<{ cards?: entities.Card[] }>(req);
  let made = 0, tied = 0;
  for (const card of b.cards ?? []) {
    const before = entities.bySource({ kind: "eds-contact", key: card.key });
    const p = entities.personFromCard(card);
    // Made from the card just now, or someone already here tied to it.
    if (p && !before) {
      if (p.version === 1) made++;
      else tied++;
    }
  }
  return { made, tied };
});
route("POST", "/people/:id/ties", async (req, [id]) => {
  const b = await json<{ key?: string }>(req);
  return entities.tieContact(id!, b.key ?? "", true);
});
route("DELETE", "/people/:id/ties", (_r, [id], q) => entities.tieContact(id!, need(q, "key"), false));
// Everyone swept for one person entered twice (People, Review), and one answer for "the same person": merged with
// another here, or tied to a card (and made one with anyone else tied to it) — suggest.ts.
route("GET", "/people/review", () => suggest.peopleReview());
// A nameless person left as they are: not shown in the review again.
route("POST", "/people/:id/leave-nameless", (_r, [id]) => { suggest.leaveNameless(id!); return { ok: true }; });
route("POST", "/people/:id/same", async (req, [id]) => {
  const b = await json<{ person?: string; card?: string }>(req);
  if (!b.person && !b.card) throw new Conflict("the same as whom: a person, or a card");
  if (b.card && !/^[^/]+\/.+/.test(b.card)) throw new Conflict("a card is known by its book and its id");
  return { ok: true, ...suggest.samePerson(id!, b) };
});
// Others tied to a card this person is tied to: the same person twice, to be made one (People).
route("GET", "/people/:id/same-card", (_r, [id]) => entities.sharingCards(id!));
// Which of these addresses are people already: an @ picker's address-book finds, told apart from the new.
route("POST", "/entities/people/known", async (req) => {
  const b = await json<{ emails?: string[] }>(req);
  const out: Record<string, entities.Summary & { cited: number }> = {};
  for (const e of b.emails ?? []) {
    const p = entities.byEmail(e);
    if (p) { const s = entities.summary(p); out[e.toLowerCase()] = { ...s, title: spokenName(s.title), cited: entities.citations(p.id) }; }
  }
  return out;
});
// A card's fields for a canvas script (lists.ts): title, status, done, due, start, modified, words.
route("GET", "/entities/:id/fields", (_r, [id]) => {
  const f = lists.cardFields(id!);
  // A page's card keeps its words in the page: counted there.
  const place = placeOf(entities.getEntity(id!));
  if (place?.kind === "page") {
    try { f.words = readPage(place.project, place.where).split(/\s+/).filter(Boolean).length; } catch { /* the page gone */ }
  }
  return f;
});
route("GET", "/entities/:id", (_r, [id], q) => readEntity(id!, q.has("shown")));
// Two of one kind made one (merge.ts): this one into `into`.
route("POST", "/entities/:id/merge", async (req, [id]) => {
  const b = await json<{ into?: string }>(req);
  if (!b.into) throw new Conflict("merged into what?");
  return mergeEntities(id!, b.into);
});
// Suggested ties (suggest.ts): for a thing by its glance key; one taken, one turned down; a thing told to stop.
route("GET", "/suggestions", (_r, _p, q) => suggest.suggestionsFor(need(q, "key"), { limit: Number(q.get("limit") ?? 12) }));
route("POST", "/suggestions/accept", async (req) => {
  const b = await json<{ key?: string; other?: string; way?: suggest.Way }>(req);
  if (!b.key || !b.other || !b.way?.how) throw new Conflict("a suggestion is taken with its key, the other's, and a way");
  return { ok: true, ...suggest.accept(b.key, b.other, b.way) };
});
route("POST", "/suggestions/dismiss", async (req) => {
  const b = await json<{ key?: string; other?: string }>(req);
  if (!b.key || !b.other) throw new Conflict("a suggestion is turned down with its key and the other's");
  suggest.dismiss(b.key, b.other);
  return { ok: true };
});
route("POST", "/suggestions/reset", async (req) => {
  const b = await json<{ key?: string }>(req);
  if (!b.key) throw new Conflict("which thing?");
  return { reset: suggest.undismiss(b.key) };
});
route("PUT", "/suggestions/quiet", async (req) => {
  const b = await json<{ key?: string; quiet?: boolean }>(req);
  if (!b.key) throw new Conflict("which thing?");
  return { quiet: suggest.setQuiet(b.key, b.quiet !== false) };
});
// A page's description, as read and as written by the person (Files): by its glance key, page:<project>/<path>.
route("GET", "/files/page-about", (_r, _p, q) => meaning.thingDescription(need(q, "key")));
route("PUT", "/files/page-about", async (req) => {
  const b = await json<{ key?: string; about?: string }>(req);
  if (!/^(page|canvas|thread):/.test(b.key ?? "") || typeof b.about !== "string") throw new BadRequest("a page, canvas or thread, and what it is about");
  if (!meaning.editPageDescription(b.key!, b.about)) throw new Conflict("only something already read can be described");
  return { ok: true };
});
// A file's description, written by the person (Files): by its glance key.
route("PUT", "/files/about", async (req) => {
  const b = await json<{ key?: string; about?: string }>(req);
  if (!b.key || typeof b.about !== "string") throw new BadRequest("a file, and what it is about");
  const t = suggest.thing(b.key);
  if (!t.file || !meaning.editDescription(t.meaning!, b.about)) throw new Conflict("only a file already read can be described");
  return { ok: true };
});
// What a file says, as read for search (filetext.ts): by its glance key.
route("GET", "/files/text", async (_r, _p, q) => {
  const t = suggest.thing(need(q, "key"));
  if (!t.file) throw new Conflict(`${t.title} is not a file`);
  const doc = meaning.indexed(t.meaning!) ?? { key: t.meaning!, kind: "file" as const, title: t.file.name, ...(t.file.abs ? { abs: t.file.abs } : {}),
    ...(t.file.sha256 ? { sha256: t.file.sha256 } : {}), stamp: t.file.sha256 ?? `${t.file.size ?? ""}|${t.file.mtime ?? ""}` };
  const text = await meaning.docText(doc);
  saveFileText();
  return { name: t.file.name, project: t.file.project, text, about: keptAbout(t.meaning!) ?? "", aboutByYou: aboutIsYours(t.meaning!) };
});
route("PATCH", "/entities/:id", async (req, [id]) => editEntity(id!, await json<entities.Patch>(req)));
route("DELETE", "/entities/:id", (_r, [id]) => {
  // A person who came from a contact card is not made again from it.
  entities.forgetCardsOf(id!);
  entities.deleteEntity(id!);
  return { ok: true };
});
route("POST", "/entities/:id/connect", async (req, [id]) => {
  const b = await json<{ to?: string; type?: string; via?: string }>(req);
  if (!b.to) throw new BadRequest("connect to what?");
  return entities.connect(id!, b.to, b);
});
route("DELETE", "/entities/:id/connect/:to", (_r, [id, to]) => {
  entities.disconnect(id!, to!);
  // Taken apart by hand: not to be suggested again.
  suggest.dismiss(suggest.keyOfEntity(entities.getEntity(id!)), suggest.keyOfEntity(entities.getEntity(to!)));
  return { ok: true };
});
route("POST", "/entities/:id/files", async (req, [id]) => {
  const b = await json<{ filename?: string; mediaType?: string; data?: string; field?: string }>(req);
  if (!b.filename || !b.data) throw new BadRequest("a file has a name and data (base64)");
  return attachFile(id!, Buffer.from(b.data, "base64"), b.filename, b.mediaType, b.field);
});
route("GET", "/entity-types", () => entities.types());
route("GET", "/interchange/export", () => exportEnvelope());
// Plugins (plugins.ts): installed, enabled, set, supervised; their tools, for Talaris's MCP.
route("GET", "/plugins", () => plugins.listPlugins());
route("GET", "/plugins/tools", () => plugins.pluginTools());
route("GET", "/plugins/apps", () => plugins.pluginApps());
// The plugins installed and turned off: a card leaves out the ways back they wrote (`<id>:link`, peek.js), so a plugin
// retired (Hermes Notes' sync) is not still offered — what it wrote is kept, and shown again if it is turned on.
route("GET", "/plugins/links", () => ({ off: plugins.listPlugins().filter((p) => !p.enabled).map((p) => p.id) }));
// The calendars the core keeps or brings: Talaris's own (own-calendar.ts) first, then the plugins'.
route("GET", "/plugins/calendars", () => [ownCalendar(), ...plugins.pluginCalendars()]);
route("GET", "/plugins/calendars/events", (_r, _p, q) => {
  const from = Number(q.get("from") ?? 0), to = Number(q.get("to") ?? 0);
  return [...ownEvents(from, to), ...plugins.pluginCalendarEvents(from, to)];
});
// The occurrences elsewhere that Talaris's own events stand for — a feed's made yours, an account's joined — not shown twice.
route("GET", "/plugins/calendars/taken", () => takenElsewhere());
// The accounts' calendars, shared (calendar-view.ts): published by a desktop machine's calendar, read where there are none.
route("PUT", "/calendar/view", async (req) => publishView(await json<Parameters<typeof publishView>[0]>(req)));
// The calendar's feeds, the same on every machine (calendar-feeds.ts): the list, and one brought in, changed or put away.
// Listening (listen.ts): what the listener heard, in; the drafts, reviewed, changed, approved or discarded.
route("POST", "/listenings", async (req) => listening.takeHeard(await json<listening.Heard>(req)));
route("GET", "/listenings", (_r, _p, q) => listening.listListenings(q.get("day") || undefined));
route("GET", "/listenings/choices", () => listening.listeningChoices());
// Meetings approved before Morgan kept them, read out of the daily notes and sent (heymorgan 1.25).
// Who was there and not invited, tied to the events of meetings approved before that was done; again does nothing.
route("POST", "/listenings/tie-attended", () => listening.tieAttendedBefore());
route("POST", "/listenings/backfill-morgan", () => listening.backfillMorgan());
route("GET", "/listenings/recent", () => listening.recentListenings());
// What was written in last, in any project (recent.ts): `kind` page or canvas, newest first.
route("GET", "/recent", (_r, _p, q) => recentlyEdited(q.get("kind") === "canvas" ? "canvas" : "page", Number(q.get("limit") ?? 5)));
route("GET", "/listenings/:id", (_r, [id]) => listening.getListening(id!));
route("PATCH", "/listenings/:id", async (req, [id]) => listening.editListening(id!, await json<Parameters<typeof listening.editListening>[1]>(req)));
route("POST", "/listenings/:id/approve", (_r, [id]) => listening.approveListening(id!));
route("POST", "/listenings/:id/revise", async (req, [id]) => listening.reviseListening(id!, (await json<{ said: string }>(req)).said));
route("POST", "/listenings/:id/reread", (_r, [id]) => listening.rereadListening(id!));
route("POST", "/listenings/:id/retry", (_r, [id]) => listening.retryListening(id!));
route("POST", "/listenings/:id/match", (_r, [id]) => listening.rematchListening(id!));
route("DELETE", "/listenings/:id", (_r, [id], q) => ({ ok: true, ...listening.discardListening(id!, q.get("notes") === "keep") }));
// A meeting while it is listened to (live.ts): never its words.
route("GET", "/live", (_r, _p, q) => (q.has("brief") ? live.liveBrief() : live.getLive()));
route("POST", "/live", async (req) => live.startLive(await json<Parameters<typeof live.startLive>[0]>(req)));
route("PATCH", "/live", async (req) => live.editLive(await json<Parameters<typeof live.editLive>[0]>(req)));
route("POST", "/live/heard", async (req) => live.heardLive(await json<Parameters<typeof live.heardLive>[0]>(req)));
route("POST", "/live/pause", async (req) => live.pauseLive(await json<Parameters<typeof live.pauseLive>[0]>(req)));
route("POST", "/live/ask", async (req) => live.askLive(await json<Parameters<typeof live.askLive>[0]>(req)));
route("POST", "/live/stop", async (req) => live.stopLive(await json<Parameters<typeof live.stopLive>[0]>(req)));
// Sound the listener could not hand to Morgan, kept sealed until it can (live.ts). The listener's only: no page asks.
route("POST", "/live/held", async (req) => live.holdLive(await json<Parameters<typeof live.holdLive>[0]>(req)));
route("GET", "/live/held", () => live.heldLive());
route("GET", "/live/held/:key", (_r, [key]) => live.heldLive(key!));
route("DELETE", "/live/held/:key", (_r, [key]) => live.unholdLive(key!));
route("DELETE", "/live", (_r, _p, q) => live.discardLive({ ...(q.get("id") ? { id: q.get("id")! } : {}), keep: q.get("notes") === "keep", again: q.has("again") }));
route("GET", "/people/:id/voice", (_r, [id]) => ({ voice: listening.hasVoice(id!) }));
route("DELETE", "/people/:id/voice", (_r, [id]) => { listening.forgetVoice(id!); return { ok: true }; });
// Health, from a tracker through Google Health (fitness.ts): your client and signing in, for Settings; today's, for the bar.
route("GET", "/health/status", () => fitness.healthStatus());
route("PUT", "/health/client", async (req) => fitness.setHealthClient(await json<{ clientId?: string; clientSecret?: string }>(req)));
route("POST", "/health/sign-in", async (req) => fitness.beginSignIn(Number((await json<{ port?: number }>(req).catch((): { port?: number } => ({}))).port) || 0));
route("DELETE", "/health/sign-in", () => fitness.signOut());
// With last night's sleep quality (scores.ts) beside its figures, once it can be worked out.
route("GET", "/health/today", async (_r, _p, q) => {
  const t = await fitness.healthToday(q.has("fresh"));
  const sleep = (t as { sleep?: { end?: string } | null }).sleep;
  if (!sleep?.end) return t;
  const e = new Date(sleep.end), day = `${e.getFullYear()}-${String(e.getMonth() + 1).padStart(2, "0")}-${String(e.getDate()).padStart(2, "0")}`;
  const q2 = scores.nightScore(day);
  return q2 ? { ...t, sleepQuality: q2 } : t;
});
route("GET", "/health/profile", () => fitness.healthProfile());
route("PUT", "/health/profile", async (req) => fitness.setHealthProfile(await json<Record<string, unknown>>(req)));
route("GET", "/health/raw", (_r, _p, q) => fitness.healthRaw(q.get("path") ?? ""));
// Day by day (fitness.ts, gut.ts): each day's health and how you said it went, for the trends and Morgan.
route("GET", "/health/days", (_r, _p, q) => scores.scoredDays(q.get("from") ?? "", q.get("to") ?? ""));
route("GET", "/gut", (_r, _p, q) => gut.gutDays(q.get("from") ?? "", q.get("to") ?? ""));
route("PUT", "/gut/:day", async (req, [day]) => gut.setGut(day!, await json<Record<string, number | null>>(req) as never));
// What of the news is read, muted and tracked (newsstate.ts): as it stands; and something done with it.
route("GET", "/news/state", () => newsState.newsState());
route("POST", "/news/state", async (req) => newsState.sayNews(await json(req)));
// What is being typed, finished (predict.ts): from the library, and for the on-screen keyboard from words; one accepted.
// Asked by POST: what is being written is nobody's address line.
route("POST", "/predict", async (req) => {
  const b = await json<{ before?: string; strip?: boolean; limit?: number }>(req);
  return predict.predict(typeof b.before === "string" ? b.before : "", { strip: b.strip === true, ...(Number.isInteger(b.limit) && b.limit! > 0 ? { limit: b.limit! } : {}) });
});
route("POST", "/predict/accepted", async (req) => predict.accept(await json(req)));
// Handwriting, read (handwriting.ts); and its model loaded, as the writing block opens.
route("POST", "/handwriting", async (req) => readHandwriting(await json(req)));
route("POST", "/handwriting/warm", () => warmHandwriting());
// Events hidden by hand (hidden-events.ts): each occurrence by its key, hidden or shown again.
route("GET", "/calendar/hidden", () => hiddenEvents.hiddenEvents());
route("PUT", "/calendar/hidden", async (req) => hiddenEvents.hideEvent(await json<{ key?: string; hidden?: boolean }>(req)));
route("GET", "/calendar/feeds", () => calendarFeeds.feeds());
route("PUT", "/calendar/feeds/:id", async (req, [id]) => calendarFeeds.tell(id, await json<Record<string, unknown>>(req)));
// `without`: calendars switched off on the machine asking, by id. `untaken`: nor what Talaris's own events stand for, for
// a reader that shows those beside it.
route("GET", "/calendar/view", (_r, _p, q) => {
  const v = viewRange(Number(q.get("from") ?? 0), Number(q.get("to") ?? 0), q.has("hidden"), new Set(q.getAll("without")));
  if (!q.has("untaken")) return v;
  const taken = new Set(takenElsewhere());
  return { ...v, items: v.items.filter((e) => !taken.has(`${e.calendar}/${e.uid}/${e.rid ?? ""}`) && !taken.has(`*/${e.uid}/${e.rid ?? ""}`)) };
});
// The weekly review (review.ts): its state, its schedule, its steps; adopting a task already there as its task.
route("GET", "/review", () => review.state());
route("PUT", "/review/config", async (req) => review.configure(await json<Parameters<typeof review.configure>[0]>(req)));
route("POST", "/review/steps", async (req) => review.addStep(await json<Parameters<typeof review.addStep>[0]>(req)));
route("PUT", "/review/steps/order", async (req) => review.order((await json<{ ids?: string[] }>(req)).ids ?? []));
route("PATCH", "/review/steps/:id", async (req, [id]) => review.changeStep(id!, await json<Parameters<typeof review.changeStep>[1]>(req)));
route("DELETE", "/review/steps/:id", (_r, [id]) => review.removeStep(id!));
route("POST", "/review/steps/:id/done", async (req, [id]) => review.tick(id!, (await json<{ done?: boolean }>(req)).done !== false));
// Talaris's own calendar's color (its row's right-click, in the calendar).
route("PUT", "/plugins/calendars/talaris", async (req) => {
  const b = await json<{ color?: string }>(req);
  if (typeof b.color !== "string") throw new BadRequest("a color, or empty for the accent's");
  try { setOwnColor(b.color); } catch (e) { throw new BadRequest((e as Error).message); }
  return ownCalendar();
});
// Buttons plugins put on a sheet (`[[actions]]`), and one pressed.
route("GET", "/plugins/decisions", (_r, _p, q) => plugins.decisionsOn(q.get("on") ?? ""));
route("GET", "/plugins/actions", (_r, _p, q) => plugins.pluginActions(q.get("kind") ?? "", q.get("entity") ?? undefined));
route("POST", "/plugins/:id/actions/:action", async (req, [id, action]) => {
  const b = await json<{ entity?: string; kind?: string }>(req);
  if (!b.kind) throw new BadRequest("pressed on what?");
  return plugins.runAction(id!, action!, b.entity, b.kind);
});
route("POST", "/plugins/install", async (req) => {
  const b = await json<{ from?: string; replace?: boolean }>(req);
  if (!b.from) throw new BadRequest("install from a folder or a git address");
  return plugins.install(b.from, { replace: b.replace === true });
});
route("POST", "/plugins/:id/enable", async (req, [id]) => {
  plugins.enable(id!, (await json<{ on?: boolean }>(req)).on === true);
  return { ok: true };
});
route("POST", "/plugins/:id/restart", (_r, [id]) => { plugins.restart(id!); return { ok: true }; });
// A one-at-a-time plugin run on this machine (plugins.ts, `runHere`): `now` without waiting for the other's state.
route("POST", "/plugins/:id/run-here", async (req, [id]) => {
  const b = await json<{ now?: boolean }>(req);
  plugins.runHere(id!, b.now === true);
  return { ok: true };
});
route("PUT", "/plugins/:id/settings", async (req, [id]) => {
  plugins.setSettings(id!, (await json<{ values?: Record<string, unknown> }>(req)).values ?? {});
  return { ok: true };
});
route("GET", "/plugins/:id/log", (_r, [id]) => plugins.pluginLog(id!));
route("POST", "/plugins/:id/decide", async (req, [id], q) => {
  const b = await json<{ item?: string; choice?: string; value?: string }>(req);
  if (!b.item || !b.choice) throw new BadRequest("which, and what was chosen");
  return plugins.decide(id!, b.item, b.choice, typeof b.value === "string" ? b.value : undefined, q.get("on") ?? undefined);
});
route("POST", "/plugins/:id/call", async (req, [id]) => {
  const b = await json<{ tool?: string; arguments?: Record<string, unknown> }>(req);
  if (!b.tool) throw new BadRequest("call which tool?");
  return plugins.callPluginTool(id!, b.tool, b.arguments ?? {});
});
route("DELETE", "/plugins/:id", (_r, [id]) => { plugins.uninstall(id!); return { ok: true }; });
// The live binding (pkm-interchange): what this answers, the store as an envelope to follow, and the two writes.
route("GET", "/conformance", () => ({ format: "pkm-interchange/0", ...liveManifest() }));
route("GET", "/interchange", (_r, _p, q) =>
  readEnvelope({ since: q.get("since") ?? undefined, profile: q.get("profile") ?? undefined, q: q.get("q") ?? undefined }));
route("PUT", "/interchange/objects/:id", async (req, [id]) => {
  const answer = createObject(id!, await json<{ id?: string; type?: string; properties?: Record<string, unknown> }>(req));
  // An event a sync brings that an account already keeps: one (own-calendar.ts).
  if (answer.ok && answer.created) joinAccountTwins();
  return new Answer(!answer.ok ? (answer.reports.includes("create.unknown-type") ? 422 : 400) : answer.created ? 201 : 200, answer);
});
route("PATCH", "/interchange/objects/:id", async (req, [id]) => {
  const answer = patchObject(id!, await json<WritePatch>(req));
  return new Answer(answer.ok ? 200 : answer.conflict ? 409 : 400, answer);
});
// Files by their hash (*Files*): raw bytes in and out; no DELETE — a file goes when nothing names it.
route("PUT", "/interchange/files/:sha", async (req, [sha]) => {
  const answer = putInterchangeFile(sha!, await bodyBytes(req));
  return new Answer(!answer.ok ? 422 : answer.created ? 201 : 200, answer);
});
for (const verb of ["GET", "HEAD"]) {
  route(verb, "/interchange/files/:sha", (_r, [sha]) => {
    const got = getInterchangeFile(sha!);
    return got.ok ? new Bytes(got.bytes!) : new Answer(404, got);
  });
}

// ------------------------------------------------------------ tasks and lists (DESIGN, Tasks)

route("GET", "/tasks/projects", () => tasks.taskProjects());
// Tasks' column, in the order dragged into: the projects (with their groups), and the groups.
route("PUT", "/tasks/projects/order", async (req) => {
  tasks.orderProjects((await json<{ order?: { id: string; group?: string | null }[] }>(req)).order ?? []);
  return { ok: true };
});
// The column as one list — groups and ungrouped projects in one order — read and arranged whole.
route("GET", "/tasks/column", () => tasks.projectColumn());
// How many open tasks each project has: for the numbers in Tasks' list of projects.
route("GET", "/tasks/open-counts", () => {
  const out: Record<string, number> = {};
  for (const r of lists.findTasks({ status: "open" })) for (const p of r.projects ?? []) out[p.id] = (out[p.id] ?? 0) + 1;
  return out;
});
route("PUT", "/tasks/column", async (req) => tasks.arrangeColumn((await json<{ entries?: Parameters<typeof tasks.arrangeColumn>[0] }>(req)).entries ?? []));
route("GET", "/tasks/groups/order", () => tasks.groupOrder());
route("PUT", "/tasks/groups/order", async (req) => tasks.setGroupOrder((await json<{ names?: string[] }>(req)).names ?? []));
route("POST", "/tasks/projects", async (req) => {
  const b = await json<{ title?: string }>(req);
  return tasks.createTaskProject(b.title ?? "");
});
route("GET", "/tasks/projects/:id", (_r, [id]) => lists.showProject(id!));
// A project's tasks in the order dragged into; none (or an empty one) goes back to by due date.
route("PUT", "/tasks/projects/:id/order", async (req, [id]) => {
  lists.setProjectTaskOrder(id!, (await json<{ ids?: string[] | null }>(req)).ids ?? null);
  return { ok: true };
});
route("POST", "/tasks", async (req) => {
  const b = await json<tasks.NewTask & { list?: string; region?: string }>(req);
  if (!b.title) throw new BadRequest("a task has a title");
  const t = tasks.createTask(b);
  // Made from inside a list by hand (or a board's column): it lands there.
  if (b.list) lists.landIn(b.list, t.id, b.region);
  return entities.getEntity(t.id);
});
route("GET", "/tasks/days", (_r, _p, q) => {
  const from = q.get("from") ?? "", to = q.get("to") ?? "";
  if (!/^\d{4}-\d\d-\d\d$/.test(from) || !/^\d{4}-\d\d-\d\d$/.test(to)) throw new BadRequest("from and to, as dates");
  return lists.tasksOnDays(from, to, q.get("overdue") === "1");
});
// A task changed by what it means (title, notes, dates, status, projects, tags), written where its type keeps each.
route("PATCH", "/tasks/:id", async (req, [id]) => tasks.updateTask(id!, await json<tasks.TaskPatch>(req)));
route("POST", "/tasks/:id/done",async (req, [id]) => tasks.setDone(id!, (await json<{ done?: boolean }>(req)).done !== false));
// Pinned for the day, for the date pill and Today: those that are, and one pinned or let go of.
route("GET", "/tasks/pinned", () => lists.pinnedRows());
route("POST", "/tasks/:id/pin", async (req, [id]) => { tasks.pinTask(id!, (await json<{ on?: boolean }>(req)).on !== false); return lists.pinnedRows(); });
// Morgan's Musings (musings.ts): a page you are at, answered once it is judged; those waiting in Today; and your answer to one.
route("POST", "/musings/looked", async (req) => musings.looked(await json<musings.Looked>(req)));
route("POST", "/musings/meeting", () => musings.meetingNow());
route("POST", "/musings/coming", () => musings.comingUp());
route("POST", "/musings/day", () => dayNotice.dayNotice());
route("POST", "/musings/gut", () => dayNotice.gutReminder());
route("GET", "/musings", () => musings.musings());
route("POST", "/musings/:id", async (req, [id]) => musings.answerMusing(id!, (await json<{ yes?: boolean }>(req)).yes === true));
route("POST", "/tasks/:id/shift", async (req, [id]) => tasks.shiftTask(id!, Number((await json<{ days?: number }>(req)).days)));
route("GET", "/tasks/find", (_r, _p, q) => lists.findTasks({
  status: q.get("status") ?? undefined, when: q.get("when") ?? undefined, project: q.get("project") ?? undefined,
  tag: q.get("tag") ?? undefined, text: q.get("text") ?? undefined, list: q.get("list") ?? undefined,
  limit: q.get("limit") ? Number(q.get("limit")) : undefined,
}));
route("PUT", "/tasks/statuses", async (req) => {
  const b = await json<{ statuses?: tasks.StatusDef[]; default?: string; moveTo?: Record<string, string> }>(req);
  if (!b.statuses || !b.default) throw new BadRequest("the statuses, and which a new task starts in");
  return tasks.setStatuses(b.statuses, b.default, b.moveTo ?? {});
});
route("POST", "/tasks/:id/attachments", async (req, [id]) => {
  const b = await json<{ filename?: string; mediaType?: string; data?: string }>(req);
  if (!b.filename || !b.data) throw new BadRequest("a file has a name and data (base64)");
  return tasks.attachFile(id!, Buffer.from(b.data, "base64"), b.filename, b.mediaType);
});
// Linked files (links.ts): a file in the home folder linked where it is; and a link made a copy, or a copy saved and linked.
route("POST", "/entities/:id/links", async (req, [id]) => {
  const b = await json<{ path?: string }>(req);
  if (!b.path) throw new BadRequest("link which file?");
  return links.linkFile(id!, b.path);
});
route("POST", "/entities/:id/attachments/:sha/snapshot", (_r, [id, sha]) => links.toSnapshot(id!, sha!));
route("POST", "/entities/:id/attachments/:sha/link", async (req, [id, sha]) => {
  const b = await json<{ folder?: string }>(req);
  return links.toLink(id!, sha!, b.folder || filesFolderFor(id!));
});
// A linked file moved into the thing's project's folder (every link to it following), or deleted to the Trash.
route("POST", "/entities/:id/attachments/:sha/move", async (req, [id, sha]) => {
  const b = await json<{ folder?: string }>(req);
  return links.moveLinked(id!, sha!, b.folder || filesFolderFor(id!));
});
route("POST", "/entities/:id/attachments/:sha/trash", (_r, [id, sha]) => { links.trashLinked(id!, sha!); return { ok: true }; });
// Missing linked files put back from held copies (links.ts, restoreLinks); and what is in no folder.
route("POST", "/entities/:id/links/restore", (_r, [id]) => links.restoreLinks(id!));
route("GET", "/files/unbacked", () => links.unbacked());
links.setFallbackFolder(filesFolderFor);
// Where a thing's files go: its project's folder (Home's, if it is in none), and that project, for the Attach picker.
route("GET", "/entities/:id/folder", (_r, [id]) => {
  const folder = dirname(filesFolderFor(id!));
  const project = folderProjectOf(entities.getEntity(id!));
  let known = "";
  try { known = findProject(project).id; } catch { known = ensureHome().id; }
  return { folder, project: known };
});
/** Where a copy saved to be linked goes: the Files folder of the project the thing is filed under, or Home's. */
function filesFolderFor(id: string): string {
  const project = folderProjectOf(entities.getEntity(id));
  try { return join(findProject(project).folder, FILES); } catch { return join(ensureHome().folder, FILES); }
}
route("DELETE", "/tasks/:id/attachments/:sha", (_r, [id, sha]) => {
  tasks.detachFile(id!, sha!);
  return { ok: true };
});
route("GET", "/files/:sha", (_r, [sha]) => {
  const bytes = entities.getFile(sha!);
  if (!bytes) throw new NotFound(`no file ${sha}`);
  return { sha256: sha, data: bytes.toString("base64") };
});
route("GET", "/tasks/types", () => {
  const t = entities.typeFor("task");
  return { type: t, shape: tasks.taskShape(t) };
});
route("GET", "/tasks/:id/recurrence", (_r, [id]) => tasks.recurrenceOf(id!));
route("PUT", "/tasks/:id/recurrence", async (req, [id]) => {
  const b = await json<{ rule?: unknown }>(req);
  return tasks.setRecurrence(id!, (b.rule ?? null) as never);
});
// `tasks=1`: only the collections Tasks lists (lists.ts, holdsTasks); the Library asks for them all.
route("GET", "/lists", (_r, _p, q) => lists.allLists({ archived: q.get("archived") === "1" }).filter((l) => q.get("tasks") !== "1" || lists.holdsTasks(l)));
route("POST", "/lists", async (req) => lists.createList(await json<lists.NewList>(req)));
route("POST", "/lists/preview", async (req) => {
  const b = await json<{ query?: lists.Condition }>(req);
  if (!b.query) throw new BadRequest("a query to preview");
  const found = lists.runQuery(b.query);
  return { count: found.length, rows: found.slice(0, 50).map((o) => ({ id: o.id, title: entities.titleOf(o), kinds: entities.profilesOf(o) })) };
});
// The collections one thing is in, by hand or by rule (lists.ts, `containing`): before /lists/:id, which would take it.
route("GET", "/lists/containing", (_r, _p, q) => lists.containing(need(q, "object")));
route("GET", "/lists/:id", (_r, [id]) => lists.showList(id!));
route("PATCH", "/lists/:id", async (req, [id]) => lists.updateList(id!, await json<lists.ListPatch>(req)));
route("DELETE", "/lists/:id", (_r, [id]) => {
  lists.deleteList(id!);
  return { ok: true };
});
route("POST", "/lists/:id/refresh", (_r, [id]) => lists.refresh(id!));
// A collection a plugin kept in step (Hermes Notes' sync, now off) made Talaris's own: the mark taken off, the
// collection kept as it stands — its rule, regions and order — and editable as any other (interchange.ts).
route("POST", "/lists/:id/own", (_r, [id]) => defineCollection(id!, { synced: false }, { id: "", name: "" }));
route("POST", "/lists/:id/members", async (req, [id]) => {
  const b = await json<{ object?: string; region?: string; after?: string | null; before?: string | null }>(req);
  if (!b.object) throw new BadRequest("which object?");
  return lists.addMember(id!, b.object, b);
});
route("DELETE", "/lists/:id/members/:object", (_r, [id, object]) => lists.removeMember(id!, object!));

// ------------------------------------------------------------ the vault, backups, encrypted projects

route("GET", "/vault", () => ({ ...recoveryState(), encryptedProjects: safely(encryptedProjects, []), backups: backupStatus() }));
route("POST", "/vault/recovery-kept", () => {
  recoveryKept();
  return recoveryState();
});
route("POST", "/vault/recovery/replace", () => ({ recoveryKey: replaceRecovery() }));
route("POST", "/vault/unlock", async (req) => {
  const b = await json<{ recoveryKey?: string }>(req);
  if (!b.recoveryKey) throw new BadRequest("the recovery key, please");
  unlock(b.recoveryKey);
  entities.reloadEntities();
  return recoveryState();
});
route("POST", "/backups/now", () => backupNow("asked"));
route("POST", "/backups/preview", async (req) => {
  const b = await json<{ file?: string; recoveryKey?: string }>(req);
  if (!b.file || !b.recoveryKey) throw new BadRequest("a backup file and its recovery key");
  return previewBackup(b.file, b.recoveryKey);
});
route("POST", "/backups/revive", async (req) => {
  const b = await json<{ file?: string; recoveryKey?: string }>(req);
  if (!b.file || !b.recoveryKey) throw new BadRequest("a backup file and its recovery key");
  return reviveBackup(b.file, b.recoveryKey);
});
route("PUT", "/projects/:id/encrypted", async (req, [id]) => {
  const b = await json<{ on?: boolean }>(req);
  return setProjectEncrypted(id!, b.on === true);
});

// Clipboard history (clipboard.ts): the surfaces hand each copy here, and the bar's list reads it back. Not Morgan's.
route("GET", "/clipboard", () => listClips().map((c) => (c.paths ? { ...c, missing: c.paths.some((p) => !existsSync(p)) } : c)));
route("POST", "/clipboard", async (req, _p, q) => {
  try {
    const kept = addClip(await json<NewClip>(req), Number(q.get("keep")) || undefined);
    if (q.has("share")) shareClip(kept.clip);
    return kept;
  }
  catch (e) { throw e instanceof Error && !(e instanceof Locked) && !(e instanceof SealError) ? new BadRequest(e.message) : e; }
});
route("PUT", "/clipboard/keep", async (req) => { keepClips(Number((await json<{ keep?: number }>(req)).keep)); return { ok: true }; });
route("DELETE", "/clipboard", () => { clearClips(); unshareClip(); return { ok: true }; });
// Shared between your machines (clipboard-share.ts): the latest from another, `since` the last copy made here; one put
// back on the clipboard here, sent as a copy is; and nothing of this machine's shared any more.
route("POST", "/clipboard/take", (_r, _p, q) => ({ clip: takeClip(Number(q.get("since")) || 0, Number(q.get("keep")) || undefined) }));
route("POST", "/clipboard/:id/share", (_r, [id]) => {
  const c = listClips().find((x) => x.id === id);
  if (!c) throw new NotFound("no such clip");
  return { shared: shareClip(c) };
});
route("DELETE", "/clipboard/shared", () => { unshareClip(); return { ok: true }; });
route("GET", "/clipboard/:id/picture", (_r, [id]) => {
  const p = clipPicture(id!);
  if (!p) throw new NotFound("no such picture");
  return new Bytes(p.bytes, p.mime);
});
route("PUT", "/clipboard/:id/pinned", async (req, [id]) => {
  const c = pinClip(id!, (await json<{ pinned?: boolean }>(req)).pinned === true);
  if (!c) throw new NotFound("no such clip");
  return c;
});
route("DELETE", "/clipboard/:id", (_r, [id]) => {
  if (!removeClip(id!)) throw new NotFound("no such clip");
  unshareClip(id);
  return { ok: true };
});

// The activity log (activity.ts): the surfaces send what is done and read the summary for their suggestions,
// whatever `share` says; Morgan's tools ask /activity/settings first and read only what it allows.
const checked = <T>(f: () => T): T => {
  try { return f(); } catch (e) { throw e instanceof Error && !(e instanceof Locked) && !(e instanceof SealError) ? new BadRequest(e.message) : e; }
};
route("POST", "/activity", async (req) => { const b = await json<Record<string, unknown>>(req); return checked(() => activity.appendAct(b)); });
route("GET", "/activity", (_r, _p, q) => activity.listActs(q.get("days") ?? 7, q.get("limit") ?? 2000));
route("DELETE", "/activity", () => { activity.clearActs(); return { ok: true }; });
route("GET", "/activity/summary", (_r, _p, q) => activity.activitySummary(q.get("days") ?? 30));
route("GET", "/activity/settings", () => activity.activitySettings());
route("PUT", "/activity/settings", async (req) => { const b = await json<{ keep?: unknown; share?: unknown }>(req); return checked(() => activity.setActivitySettings(b)); });
route("GET", "/activity/dismissed", () => activity.dismissedSuggestions());
route("POST", "/activity/dismissed", async (req) => { const b = await json<{ key?: unknown }>(req); return checked(() => activity.dismissSuggestion(b.key)); });

// ------------------------------------------------------------ where you are (the surfaces' location.py)

/*
 * Roughly where you are, for Morgan (mcp.ts, `where`): told by the surfaces
 * only while Settings, Location lets Morgan know — rounded to about a
 * kilometre — and held in memory only, never written. Null: not to be known.
 */
route("PUT", "/location", async (req) => { setWhereabouts(await json<Parameters<typeof setWhereabouts>[0]>(req)); return { ok: true }; });
// Wrapped: a bare null would go out as {ok: true}.
route("GET", "/location", () => ({ location: getWhereabouts() }));
// The machine's time zone changed (location.py keeps it where you are): this process's dates follow it.
// The zone where the user is (clock.ts): this machine's changed (location.py), taken up here — Node reads the zone
// again when TZ is set — and shared, for the machines without a screen to answer in it.
route("PUT", "/time/zone", async (req) => {
  const b = await json<{ zone?: unknown }>(req);
  if (!clock.validZone(b.zone)) throw new BadRequest(`not a time zone: ${String(b.zone)}`);
  clock.share(b.zone);
  return { zone: b.zone, now: new Date().toString() };
});
// The zone this core answers in, and the shared one: asked by the MCP before it says a time (mcp.ts).
route("GET", "/time/zone", () => { clock.takeUp(); return clock.describe(); });

function safely<T>(f: () => T, fallback: T): T {
  try { return f(); } catch { return fallback; }
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://talaris");
  // A path read differently from how it was written (a dot segment, an escaped dot or slash, a backslash)
  // is refused: whatever let it through checked the written one.
  const written = (req.url ?? "/").split("?")[0]!;
  if (written !== url.pathname || /%2e|%2f|%5c/i.test(written)) {
    send(res, 400, { error: "a path that does not say what it means" });
    return;
  }
  const path = url.pathname.split("/").map(decodeURIComponent).join("/");
  try {
    for (const [method, re, handler] of routes) {
      const m = re.exec(url.pathname);
      if (!m || method !== req.method) continue;
      const params = m.slice(1).map(decodeURIComponent);
      // Something only read looks for the projects once, not once a thing (withProjectsKept: for as long as it runs in
      // one go, so not past its first wait — another request may change them there).
      const out = await (req.method === "GET" ? withProjectsKept(() => handler(req, params, url.searchParams)) : handler(req, params, url.searchParams));
      if (out instanceof Bytes) {
        res.writeHead(200, { "content-type": out.type, "content-length": String(out.data.length) });
        res.end(req.method === "HEAD" ? undefined : out.data);
      } else if (out instanceof Answer) send(res, out.status, out.body);
      else send(res, 200, out ?? { ok: true });
      return;
    }
    send(res, 404, { error: `no route ${req.method} ${path}` });
  } catch (e) {
    // Locked is its own answer: the store is there, and needs its key.
    const status = e instanceof NotFound ? 404 : e instanceof Conflict ? 409 : e instanceof Gone ? 410 : e instanceof BadRequest || e instanceof SealError ? 400
      : e instanceof Locked ? 423 : 500;
    if (status === 500) console.error("talaris-core:", e);
    send(res, status, { error: e instanceof Error ? e.message : String(e) });
  }
}

/** Is something already answering on this socket? */
function alive(path: string): Promise<boolean> {
  return new Promise((ok) => {
    const s = connect(path);
    s.once("connect", () => { s.destroy(); ok(true); });
    s.once("error", () => ok(false));
  });
}

/**
 * Listen, carefully. A socket file left by a crash is removed — but only when
 * nothing answers on it, so a second copy never steals the first one's socket.
 * And on the way out, the socket is unlinked only if it is still *ours*: two
 * cores overlap on every restart, and Talaria's daemon once deleted the socket
 * its successor had just bound, leaving a process listening on a name nobody
 * could find.
 */
export async function listen(socket: string): Promise<Server> {
  mkdirSync(dirname(socket), { recursive: true });
  if (existsSync(socket)) {
    if (await alive(socket)) throw new Error(`another talaris-core is answering on ${socket}`);
    unlinkSync(socket);
  }
  const server = createServer((req, res) => void handle(req, res));
  await new Promise<void>((ok, fail) => {
    server.once("error", fail);
    server.listen(socket, () => ok());
  });
  chmodSync(socket, 0o600);
  const inode = statSync(socket).ino;
  server.on("close", () => {
    try {
      if (statSync(socket).ino === inode) unlinkSync(socket);
    } catch {
      // Already gone.
    }
  });
  return server;
}
