// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * The clipboard, shared between your machines (Settings, Clipboard; off until switched on): the latest copy made on
 * each, ready to paste on the others.
 *
 *   <sync folder>/<machine>/clipboard   the last copy made there, sealed: words or a picture, and when
 *
 * One file a machine, written over by its next copy and taken away an hour after: never a record in the log
 * (records.ts), which would keep every password ever copied. Files are not shared: their paths are one machine's.
 *
 * A round of the sync (`look`) sees another's file change and tells the screens; they ask for it (`take`), and put it
 * on the clipboard. So a machine with no screens (home-server) carries them and keeps none.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { addClip, clipPicture, listClips, type Clip } from "./clipboard.js";
import { machine, syncing } from "./records.js";
import { seal, unseal } from "./seal.js";
import { writeAtomic } from "./store.js";
import { syncFolder } from "./sync-folder.js";
import { DATA_DIR, storeKey } from "./vault.js";

/** One older than this is not put on another's clipboard, and is taken out of the folder. */
export const SHARED_FOR_MS = 60 * 60 * 1000;
/** A picture past this stays where it was copied: the folder is no place for it. */
export const MOST_SHARED = 10 * 1024 * 1024;
const NAME = "clipboard";

interface Shared { id: string; at: number; kind: "text" | "image"; text?: string; image?: string; mime?: string }

const folderHere = () => (syncing() ? syncFolder() : null);
const mine = (folder: string) => join(folder, machine().id, NAME);
/** When the last one taken was copied: one removed here is not taken again. */
const TAKEN = () => join(DATA_DIR, "clipboard", "taken");
function takenAt(): number {
  try { return Number(readFileSync(TAKEN(), "utf8")) || 0; } catch { return 0; }
}

/** A copy made here, or put back on the clipboard, for the others. Says whether it went. */
export function shareClip(c: Clip, now = Date.now()): boolean {
  const folder = folderHere();
  if (!folder || (c.kind !== "text" && c.kind !== "image")) return false;
  const pic = c.kind === "image" ? clipPicture(c.id) : null;
  if (c.kind === "image" && (!pic || pic.bytes.length > MOST_SHARED)) return false;
  const said: Shared = { id: c.id, at: now, kind: c.kind, ...(pic ? { image: pic.bytes.toString("base64"), mime: pic.mime } : { text: c.text }) };
  mkdirSync(join(folder, machine().id), { recursive: true });
  writeAtomic(mine(folder), seal(storeKey(), JSON.stringify(said)));
  return true;
}

function read(path: string): Shared | null {
  // Not whole yet, or not sealed with this key: looked at again when it changes.
  try { return JSON.parse(unseal(storeKey(), readFileSync(path)).toString("utf8")) as Shared; } catch { return null; }
}

/** What is shared from here taken back: all of it, or only if it is this clip (removed from the history). */
export function unshareClip(id?: string): void {
  const folder = syncFolder();
  if (!folder || !existsSync(mine(folder))) return;
  if (id === undefined || read(mine(folder))?.id === id) rmSync(mine(folder), { force: true });
}

function others(folder: string): { path: string; from: string }[] {
  return readdirSync(folder).filter((n) => n.startsWith("m_") && n !== machine().id)
    .map((n) => ({ path: join(folder, n, NAME), from: join(folder, n, "machine.json") })).filter((o) => existsSync(o.path));
}

const looked = new Map<string, string>();
/** Each round of the sync: whether another machine's copy has come since the last; and this one's own, once old, gone. */
export function lookForClips(folder: string, now = Date.now()): boolean {
  const own = mine(folder);
  if (existsSync(own) && now - statSync(own).mtimeMs > SHARED_FOR_MS) rmSync(own, { force: true });
  let came = false;
  for (const { path } of others(folder)) {
    const st = statSync(path, { throwIfNoEntry: false });
    if (!st) continue;
    const as = `${st.ino} ${st.size} ${st.mtimeMs}`;
    if (looked.get(path) !== as) { looked.set(path, as); came = true; }
  }
  return came;
}

/**
 * The latest copy made on another machine, into the history here, for the clipboard: null when there is none newer
 * than the last made here (`since`, which knows of copies the history does not keep), or taken already, or an hour old.
 */
export function takeClip(since = 0, keep?: number, now = Date.now()): Clip | null {
  const folder = folderHere();
  if (!folder || !existsSync(folder)) return null;
  let best: { s: Shared; from: string } | null = null;
  for (const o of others(folder)) {
    const s = read(o.path);
    if (s && typeof s.at === "number" && (!best || s.at > best.s.at)) best = { s, from: o.from };
  }
  if (!best || now - best.s.at > SHARED_FOR_MS) return null;
  const { s } = best;
  if (s.at <= Math.max(since, takenAt(), ...listClips().map((c) => c.at))) return null;
  let from = "";
  try { from = String((JSON.parse(readFileSync(best.from, "utf8")) as { name?: string }).name ?? ""); } catch { /* not said */ }
  const { clip } = addClip({ kind: s.kind, ...(s.kind === "image" ? { image: s.image, mime: s.mime } : { text: s.text }) }, keep, { at: s.at, from });
  writeAtomic(TAKEN(), String(s.at));
  return clip;
}
