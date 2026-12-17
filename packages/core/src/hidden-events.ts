// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * Events hidden by hand (DESIGN, *Calendar*): one occurrence of an event, put out of sight on the calendar — a
 * duplicate a feed and an account both carry at slightly different times, say, which no rule should guess at
 * (2026-12-17). Kept by Talaris alone, never told to the account or the feed; the calendar's "Hidden events" brings them
 * back, faded, to be shown again. Effort's busy time leaves them out too (scores.ts).
 *
 * Each by its calendar, its UID and its start (`key`), so hiding today's copy of a weekly meeting leaves next week's.
 * Carried to the other machines by sync (`hidev:<key>`).
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BadRequest } from "./errors.js";
import { write as writeRecord, type Rec } from "./records.js";
import { writeState } from "./store.js";
import { DATA_DIR } from "./vault.js";

const FILE = () => join(DATA_DIR, "hidden-events.json");
let kept: Set<string> | null = null;
function load(): Set<string> {
  if (kept) return kept;
  try { kept = new Set(existsSync(FILE()) ? (JSON.parse(readFileSync(FILE(), "utf8")) as string[]) : []); } catch { kept = new Set(); }
  return kept;
}
const save = () => writeState(FILE(), JSON.stringify([...load()]));

/** An occurrence's key: its calendar, its UID and its start (ms). */
export const eventKey = (e: { calendar: string; uid: string; start: number }) => `${e.calendar}/${e.uid}@${e.start}`;
const OK = /^[^\s]{1,300}@\d{1,15}$/;

export function hiddenEvents(): string[] {
  return [...load()];
}
export function isHidden(e: { calendar: string; uid: string; start: number }): boolean {
  return load().has(eventKey(e));
}

/** One occurrence hidden, or shown again. Carried to the other machines. */
export function hideEvent(b: { key?: string; hidden?: boolean }): { key: string; hidden: boolean } {
  const key = String(b.key ?? "");
  if (!OK.test(key)) throw new BadRequest("an event's key is <calendar>/<uid>@<start>");
  const on = b.hidden !== false, all = load();
  if (on === all.has(key)) return { key, hidden: on };
  if (on) all.add(key); else all.delete(key);
  save();
  writeRecord(on ? { of: `hidev:${key}`, set: { hidden: true } } : { of: `hidev:${key}`, gone: true });
  return { key, hidden: on };
}

/** Another machine's (sync-apply.ts). */
export function applyHiddenEvent(r: Rec): boolean {
  const key = r.of.slice("hidev:".length);
  if (!OK.test(key)) return false;
  const all = load();
  if (r.gone || r.set?.hidden === false) all.delete(key); else all.add(key);
  save();
  return true;
}
