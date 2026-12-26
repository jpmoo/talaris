// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/*
 * Linked files: an attachment that points at a file where it is, rather than
 * keeping a copy of it (a snapshot, `putFile`).
 *
 * A link is an ordinary attachment value — a name, a media type, the hash of
 * its contents — carrying where the file is (`talaris:link`: its path, in the
 * home folder, and the size and time it was last seen at). So to the format,
 * and to Hermes Notes, it is an attachment like any other; only Talaris knows
 * it is a link. Its bytes are never kept: asked for by hash (the live
 * binding's /interchange/files, a sync handing it over), they are read from
 * the file, and checked against the hash first.
 *
 * Looked at again (`refreshLinks`) whenever the binding is read and when a
 * task is opened: a file changed is a new hash — which a sync then carries as
 * a new version — and a file gone is marked missing and keeps its last hash,
 * so the other side keeps its last copy rather than losing it.
 *
 * Nothing here ever deletes a linked file. Taking a link off a task takes the
 * link off; the file stays where it is.
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, createReadStream, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { allRecords, forgetFiles, getEntity, getFile, putFile, trusted, types, updateEntity as storeUpdate, type Entity } from "./entities.js";
/** Every write here makes or keeps links, which only this file and its callers may (entities.ts, `trusted`). */
const updateEntity: typeof storeUpdate = (id, patch) => trusted(() => storeUpdate(id, patch));
import { Conflict, NotFound } from "./errors.js";
import { machine, syncing } from "./records.js";
import { DATA_DIR } from "./vault.js";
import { onNetwork } from "./netmount.js";

import { LINK, MISSING } from "./keys.js";
export { LINK } from "./keys.js";

/** Where a linked file is: its path, size and time, and the machine it is on (its id, and its name to show). */
type Link = { path: string; size: number; mtime: number; machine?: string; on?: string };
type Value = { kind: "attachment"; filename: string; mediaType?: string; sha256: string; [LINK]?: Link; [MISSING]?: boolean; [k: string]: unknown };

/**
 * A link made here: on this machine (docs/SYNC.md, *Shortcuts*). A path is a path on one machine; between machines
 * the record travels and the file does not, so a link says whose it is.
 */
const here = (path: string, size: number, mtime: number): Link => ({ path, size, mtime, machine: machine().id, on: machine().name });

/**
 * Whether a link is this machine's to look after — to mark missing, or read again. One made elsewhere is not:
 * looked at here, its file is not there, and marking it missing went back to the machine it is on. A link from
 * before links said their machine is the first machine's (the one the others joined), or this one's while it is
 * the only one.
 */
export function mine(link: Link): boolean {
  if (link.machine) return link.machine === machine().id;
  return !syncing() || existsSync(join(DATA_DIR, "sync", "first"));
}

/** For a link not usable here — another machine's, its file not at its path here — the name of the machine it is on. */
export function elsewhere(link: Link | undefined): string | null {
  if (!link || mine(link)) return null;
  if (onNetwork(link.path)) return null; // the same drive at the same place here: not looked at, which could wait on it
  if (homeHolds(link.path) && existsSync(link.path)) return null; // the same file at the same path here: it works here too
  return link.on ?? "another machine";
}

/** An entity as shown here: each link that is another machine's, said so (`talaris:elsewhere`, its name). Never kept. */
export function shownHere(o: Entity): Entity {
  let any = false;
  const properties: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(o.properties ?? {})) {
    const list = valuesIn(v);
    if (!list.some((a) => elsewhere(a[LINK]))) { properties[key] = v; continue; }
    any = true;
    const next = list.map((a) => { const on = elsewhere(a[LINK]); return on ? { ...a, "talaris:elsewhere": on } : a; });
    properties[key] = Array.isArray(v) ? next : next[0];
  }
  return any ? { ...o, properties } : o;
}

const home = () => resolve(process.env.TALARIS_LINK_HOME ?? homedir());

/** Where a path really is: through any symlink, as far as it exists; the rest as written. */
export function real(path: string): string {
  let at = path, rest = "";
  for (;;) {
    try { return join(realpathSync(at), rest); } catch { /* not there yet */ }
    const up = dirname(at);
    if (up === at) return path;
    rest = join(basename(at), rest);
    at = up;
  }
}
/** Whether a path is in the home folder — really, through symlinks: a link reaches no further. */
export function homeHolds(path: string): boolean {
  const h = real(home()), full = real(resolve(path));
  return full === h || full.startsWith(h + "/");
}
/** A path inside the home folder, resolved — or refused. */
function inHome(path: string): string {
  const full = resolve(path.replace(/^~(?=$|\/)/, home()));
  if (!homeHolds(full)) throw new Conflict(`a link can only point into your home folder, and ${full} is not in it`);
  return full;
}

const TYPES: Record<string, string> = {
  ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
  ".svg": "image/svg+xml", ".txt": "text/plain", ".md": "text/markdown", ".csv": "text/csv", ".html": "text/html",
  ".odt": "application/vnd.oasis.opendocument.text", ".ods": "application/vnd.oasis.opendocument.spreadsheet",
  ".odp": "application/vnd.oasis.opendocument.presentation",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};
const typeOf = (name: string) => TYPES[extname(name).toLowerCase()];
const hashOf = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/** The field a thing keeps its files in: the first `attachment` field its type declares, found by its kind. */
export function filesField(o: Entity): string {
  const f = types().find((x) => x.id === o.type)?.fields.find((x) => x.kind === "attachment");
  if (!f) throw new Conflict("this kind of thing keeps no files");
  return f.key;
}
const valuesIn = (v: unknown): Value[] => (Array.isArray(v) ? v : v ? [v] : []).filter((x): x is Value => Boolean(x) && typeof x === "object" && (x as Value).kind === "attachment");

/**
 * A file's hash, read off the core's thread: a file on a cloud folder (rclone,
 * a Drive) is fetched whole as it is read, and the core keeps answering while
 * it is.
 */
export function hashFile(path: string): Promise<string> {
  return new Promise((ok, fail) => {
    const h = createHash("sha256");
    createReadStream(path).on("data", (c) => h.update(c)).on("error", fail).on("end", () => ok(h.digest("hex")));
  });
}

/** linkFile, its hash read off the core's thread: for files that may be on a cloud folder, and for many at once. */
export async function linkFileAsync(entityId: string, path: string): Promise<Value> {
  const full = inHome(path);
  const st = await stat(full).catch(() => null);
  if (!st || !st.isFile()) throw new NotFound(`no file at ${full}`);
  const sha256 = await hashFile(full);
  return linked(entityId, full, sha256, st.size, st.mtimeMs);
}

/**
 * Attachments as their field holds them: a list where the type says `many`,
 * else the one (the newest). Written as a list whatever the field, a File's
 * one `file` broke the format's cardinality rule in every backup (2026-10-28).
 */
function asField(o: Entity, key: string, list: Value[]): Value[] | Value | null {
  const field = types().find((t) => t.id === o.type)?.fields.find((f) => f.key === key);
  return field && field.many !== true ? (list[list.length - 1] ?? null) : list;
}

function linked(entityId: string, full: string, sha256: string, size: number, mtime: number): Value {
  const filename = basename(full);
  const value: Value = { kind: "attachment", filename, ...(typeOf(filename) ? { mediaType: typeOf(filename) } : {}), sha256, [LINK]: here(full, size, mtime) };
  const o = getEntity(entityId);
  const key = filesField(o);
  const now = valuesIn(o.properties[key]);
  // The same file linked again, or the same contents already kept: one value.
  if (now.some((a) => a[LINK]?.path === full || a.sha256 === value.sha256)) return now.find((a) => a[LINK]?.path === full || a.sha256 === value.sha256)!;
  updateEntity(entityId, { properties: { [key]: asField(o, key, [...now, value]) } });
  return value;
}

/** A file in the home folder, linked on a thing: its hash now, and where it is. */
export function linkFile(entityId: string, path: string): Value {
  const full = inHome(path);
  if (!existsSync(full) || !statSync(full).isFile()) throw new NotFound(`no file at ${full}`);
  const st = statSync(full);
  return linked(entityId, full, hashOf(readFileSync(full)), st.size, st.mtimeMs);
}

/** Every linked file of this machine's, with the thing it is on: what a pass over them will look at. */
export function linkedPaths(): { id: string; path: string }[] {
  const out: { id: string; path: string }[] = [];
  for (const { object: o } of allRecords()) {
    for (const v of Object.values(o.properties ?? {})) for (const a of valuesIn(v)) {
      const link = a[LINK];
      if (link && mine(link)) out.push({ id: o.id, path: link.path });
    }
  }
  return out;
}

/**
 * Linked files looked at again (every thing's, or only those named): changed
 * since last seen, a new hash; gone, marked missing and its hash kept; back,
 * no longer missing. Answers how many things changed.
 *
 * One on a network drive is left as it was unless it is in `reached`, those that have just answered (reach.ts): a
 * look at it here holds the whole core until the drive answers. At a start with Google Drive refusing questions, that
 * was a minute and a half with nothing answered at all (2026-12-26).
 */
export function refreshLinks(ids?: string[], reached?: Set<string>): number {
  let changed = 0;
  const records = ids ? ids.map((id) => { try { return getEntity(id); } catch { return null; } }).filter((x): x is Entity => Boolean(x)) : allRecords().map((r) => r.object);
  for (const o of records) {
    let dirty = false;
    const props: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(o.properties ?? {})) {
      const list = valuesIn(v);
      if (!list.some((a) => a[LINK])) continue;
      const next = list.map((a) => {
        const link = a[LINK];
        if (!link || !mine(link)) return a;
        if (onNetwork(link.path) && !reached?.has(link.path)) return a;
        // A path outside the home folder (however it got there) is never read: taken as missing.
        if (!homeHolds(link.path) || !existsSync(link.path)) { if (a[MISSING]) return a; dirty = true; return { ...a, [MISSING]: true }; }
        const st = statSync(link.path);
        if (st.size === link.size && st.mtimeMs === link.mtime && !a[MISSING]) return a;
        // Changed: its new hash read off the core's thread, and written when it is known (a cloud folder fetches it whole).
        rehash(o.id, link.path);
        if (!a[MISSING]) return a;
        dirty = true;
        const { [MISSING]: _gone, ...rest } = a;
        return rest as Value;
      });
      props[key] = Array.isArray(v) ? next : next[0];
    }
    if (dirty) { updateEntity(o.id, { properties: props }); changed++; }
  }
  return changed;
}

/** Links being read again, by path: each once at a time. */
const rehashing = new Map<string, Promise<void>>();
/** Every link being read again, read: for what must see the new hashes (a test, a sync about to export). */
export async function rehashed(): Promise<void> { await Promise.all([...rehashing.values()]); }
function rehash(entityId: string, path: string): void {
  if (rehashing.has(path)) return;
  rehashing.set(path, (async () => {
    try {
      const st = await stat(path);
      const sha256 = await hashFile(path);
      const o = getEntity(entityId);
      const props: Record<string, unknown> = {};
      for (const [key, v] of Object.entries(o.properties ?? {})) {
        const list = valuesIn(v);
        if (!list.some((a) => a[LINK]?.path === path)) continue;
        const next = list.map((a) => (a[LINK]?.path === path ? { ...a, sha256, [LINK]: here(path, st.size, st.mtimeMs) } : a));
        props[key] = Array.isArray(v) ? next : next[0];
      }
      if (Object.keys(props).length) updateEntity(entityId, { properties: props });
    } catch { /* gone, or changed again: looked at next time */ }
    finally { rehashing.delete(path); }
  })());
}

/**
 * A page's files as links on its entity, in `key`: exactly the files at these
 * paths (the ones the page links, notes.ts) — each hashed when first seen or
 * changed, kept as it was otherwise. Never touches a file. Answers whether
 * the field changed.
 */
export function setPageLinks(entityId: string, key: string, paths: string[]): boolean {
  const o = getEntity(entityId);
  const now = valuesIn(o.properties[key]);
  const next: Value[] = [];
  for (const full of new Set(paths)) {
    if (!homeHolds(full) || !existsSync(full)) continue;
    const st = statSync(full);
    if (!st.isFile()) continue;
    const was = now.find((a) => a[LINK]?.path === full);
    if (was && !was[MISSING] && was[LINK]!.size === st.size && was[LINK]!.mtime === st.mtimeMs) { next.push(was); continue; }
    const filename = basename(full);
    next.push({ kind: "attachment", filename, ...(typeOf(filename) ? { mediaType: typeOf(filename) } : {}), sha256: hashOf(readFileSync(full)), [LINK]: here(full, st.size, st.mtimeMs) });
  }
  if (JSON.stringify(next) === JSON.stringify(now)) return false;
  updateEntity(entityId, { properties: { [key]: next.length ? next : null } });
  return true;
}

/** The bytes of a linked file with this hash, read from where it is — and only if they still are that file. */
export function linkedBytes(sha256: string): Buffer | null {
  for (const { object: o } of allRecords()) {
    for (const v of Object.values(o.properties ?? {})) {
      for (const a of valuesIn(v)) {
        if (a.sha256 !== sha256 || !a[LINK] || !homeHolds(a[LINK].path) || !existsSync(a[LINK].path)) continue;
        const bytes = readFileSync(a[LINK].path);
        if (hashOf(bytes) === sha256) return bytes;
      }
    }
  }
  return null;
}

/**
 * A write naming files by hash, as a sync does (it knows nothing of links):
 * where it names one this thing links, the link is kept — its path, its
 * missing mark — rather than the link becoming a copy nobody holds.
 */
export function keepLinks(before: Record<string, unknown> | undefined, set: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!set) return set;
  const out: Record<string, unknown> = { ...set };
  for (const [key, v] of Object.entries(set)) {
    const had = valuesIn(before?.[key]).filter((a) => a[LINK]);
    if (!had.length) continue;
    const bySha = new Map(had.map((a) => [a.sha256, a]));
    const keep = (x: unknown) => {
      const a = x as Value;
      return a && typeof a === "object" && a.kind === "attachment" && bySha.has(a.sha256) ? { ...a, ...bySha.get(a.sha256)!, filename: a.filename ?? bySha.get(a.sha256)!.filename } : x;
    };
    out[key] = Array.isArray(v) ? v.map(keep) : keep(v);
  }
  return out;
}

/** One of a thing's attachments, by hash, with the field it is in. */
function find(entityId: string, sha256: string): { o: Entity; key: string; list: Value[]; at: number } {
  const o = getEntity(entityId);
  const key = filesField(o);
  const list = valuesIn(o.properties[key]);
  const at = list.findIndex((a) => a.sha256 === sha256);
  if (at < 0) throw new NotFound(`no file ${sha256} on ${entityId}`);
  return { o, key, list, at };
}

/** A path not taken in `dir`: the name as it is, or "name 2", "name 3"… */
function freePath(dir: string, filename: string): string {
  const ext = extname(filename), stem = filename.slice(0, filename.length - ext.length) || "attachment";
  let path = join(dir, filename);
  for (let n = 2; existsSync(path); n++) path = join(dir, `${stem} ${n}${ext}`);
  return path;
}

/** Every thing's link to `from`, pointed at `to` instead (a file moved: what links it follows). */
function relink(from: string, to: string): void {
  const st = statSync(to);
  for (const r of allRecords()) {
    const o = r.object;
    for (const [key, v] of Object.entries(o.properties ?? {})) {
      const list = valuesIn(v);
      if (!list.some((a) => a[LINK]?.path === from)) continue;
      updateEntity(o.id, { properties: { [key]: asField(o, key, list.map((a) => (a[LINK]?.path === from
        ? { ...a, filename: basename(to), [LINK]: here(to, st.size, st.mtimeMs) } : a))) } });
    }
  }
}

/**
 * A linked file moved into a folder (the thing's project's), and every link
 * to it following — the file is the same file, somewhere else. Already in
 * that folder, nothing moves.
 */
export function moveLinked(entityId: string, sha256: string, folder: string): Value {
  const { list, at } = find(entityId, sha256);
  const link = list[at]![LINK];
  if (!link) throw new Conflict("it is stored on the thing, not linked: save it to the folder instead");
  const from = inHome(link.path);
  if (!existsSync(from)) throw new NotFound(`${basename(from)} is missing from its folder`);
  const dir = inHome(folder);
  if (dirname(from) === dir) return list[at]!;
  mkdirSync(dir, { recursive: true });
  const to = freePath(dir, basename(from));
  // Across disks a rename cannot: copied, then the old one removed.
  try { renameSync(from, to); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
    copyFileSync(from, to);
    unlinkSync(from);
  }
  relink(from, to);
  return find(entityId, sha256).list.find((a) => a.sha256 === sha256)!;
}

/**
 * A linked file deleted — put in the Trash, as Files deletes (`gio trash`),
 * so it can be brought back from there — and taken off the thing. Anything
 * else linking it finds it missing at its next look.
 */
export function trashLinked(entityId: string, sha256: string): void {
  const { key, list, at } = find(entityId, sha256);
  const link = list[at]![LINK];
  if (!link) throw new Conflict("it is stored on the thing, not linked: remove it from the thing instead");
  const full = inHome(link.path);
  if (existsSync(full)) {
    try { execFileSync("gio", ["trash", full], { timeout: 15000 }); } catch (e) {
      throw new Conflict(`could not put it in the Trash: ${String((e as { stderr?: Buffer }).stderr ?? (e as Error).message).trim()}`);
    }
  }
  updateEntity(entityId, { properties: { [key]: asField(getEntity(entityId), key, list.filter((_, i) => i !== at)) } });
  refreshLinks();
}

/** A link made a copy: its contents kept, as they are now, and the link let go. The file itself is untouched. */
export function toSnapshot(entityId: string, sha256: string): Value {
  const { key, list, at } = find(entityId, sha256);
  const a = list[at]!;
  if (!a[LINK]) return a;
  const bytes = linkedBytes(a.sha256) ?? (existsSync(a[LINK].path) ? readFileSync(a[LINK].path) : null);
  if (!bytes) throw new NotFound(`${a.filename} is not where it was linked, so there is nothing to copy`);
  const kept = putFile(bytes, a.filename, a.mediaType) as Value;
  const next = [...list];
  next[at] = kept;
  updateEntity(entityId, { properties: { [key]: asField(getEntity(entityId), key, next) } });
  return kept;
}

/**
 * A copy made a link: written as a file into `folder` (a free name there), and
 * linked; the copy freed if nothing else keeps it — the file now holds it.
 */
export function toLink(entityId: string, sha256: string, folder: string): Value {
  const { key, list, at } = find(entityId, sha256);
  const a = list[at]!;
  if (a[LINK]) return a;
  const bytes = getFile(a.sha256);
  if (!bytes) throw new NotFound(`${a.filename} is not held, so there is nothing to save`);
  const dir = inHome(folder);
  mkdirSync(dir, { recursive: true });
  const path = freePath(dir, a.filename);
  writeFileSync(path, bytes);
  const st = statSync(path);
  const linked: Value = { kind: "attachment", filename: basename(path), ...(a.mediaType ? { mediaType: a.mediaType } : {}), sha256: a.sha256,
    [LINK]: here(path, st.size, st.mtimeMs) };
  const next = [...list];
  next[at] = linked;
  updateEntity(entityId, { properties: { [key]: asField(getEntity(entityId), key, next) } });
  forgetFiles([a.sha256]);
  return linked;
}

/** Where to put back a file whose folder is gone: set by the server (a thing's project's Files, or Home's). */
let fallbackFolder: (entityId: string) => string = () => join(home(), "Documents");
export function setFallbackFolder(f: (entityId: string) => string): void { fallbackFolder = f; }

/**
 * Missing linked files put back from copies the store holds — a sync hands
 * them over first (Restore missing files, the Hermes Notes plugin). Each goes
 * to where it was; its folder gone, to the thing's project's Files; something
 * else at that path now, beside it as "… (restored)", never over it. The
 * copy is freed once the file holds it. Answers how many came back.
 */
export function restoreLinks(entityId: string): { restored: number; still: string[] } {
  const o = getEntity(entityId);
  let restored = 0;
  const still: string[] = [];
  const props: Record<string, unknown> = {};
  const freed: string[] = [];
  for (const [key, v] of Object.entries(o.properties ?? {})) {
    const list = valuesIn(v);
    if (!list.some((a) => a[LINK] && a[MISSING])) continue;
    props[key] = (Array.isArray(v) ? list : list.slice(0, 1)).map((a) => {
      const link = a[LINK];
      if (!link || !a[MISSING]) return a;
      const bytes = getFile(a.sha256);
      if (!bytes) { still.push(a.filename); return a; }
      let path = link.path;
      // Put back only inside the home folder, checked before any folder is made for it.
      if (!homeHolds(path)) { still.push(a.filename); return a; }
      if (!existsSync(join(path, ".."))) path = join(fallbackFolder(entityId), basename(path));
      if (!homeHolds(path)) { still.push(a.filename); return a; }
      if (existsSync(path)) {
        const ext = extname(path), stem = path.slice(0, path.length - ext.length);
        path = `${stem} (restored)${ext}`;
        for (let n = 2; existsSync(path); n++) path = `${stem} (restored ${n})${ext}`;
      }
      mkdirSync(join(path, ".."), { recursive: true });
      writeFileSync(inHome(path), bytes);
      const st = statSync(path);
      restored++;
      freed.push(a.sha256);
      const { [MISSING]: _gone, ...rest } = a;
      return { ...rest, filename: basename(path), [LINK]: here(path, st.size, st.mtimeMs) } as Value;
    });
    if (!Array.isArray(v)) props[key] = (props[key] as Value[])[0];
  }
  if (restored) { updateEntity(entityId, { properties: props }); forgetFiles(freed); }
  return { restored, still };
}

/** The plugin's mark on a copy that came from Hermes Notes, stored only in Talaris, in no folder. */
export const FROM_HERMES = "hermes-sync:origin";

/**
 * Files in no folder: links whose file is gone, and
 * copies that came in from elsewhere (a sync's mark) and were never saved as
 * a file. For Tasks' header and its warnings.
 */
export function unbacked(): { id: string; title: string; missing: string[]; onlyHere: string[] }[] {
  const out: { id: string; title: string; missing: string[]; onlyHere: string[] }[] = [];
  for (const { object: o } of allRecords()) {
    if (o.archived) continue;
    const missing: string[] = [], onlyHere: string[] = [];
    for (const v of Object.values(o.properties ?? {})) {
      for (const a of valuesIn(v)) {
        if (a[LINK] && a[MISSING]) missing.push(a.filename);
        else if (!a[LINK] && a[FROM_HERMES]) onlyHere.push(a.filename);
      }
    }
    if (missing.length || onlyHere.length) out.push({ id: o.id, title: String(o.properties?.title ?? "Untitled"), missing, onlyHere });
  }
  return out;
}
