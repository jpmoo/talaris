// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * What you have done with the news (DESIGN, *News*): the stories read, by their links; the outlets muted; the stories
 * tracked as headlines. The news itself is not here: each machine reads the feeds for itself (surfaces/news.py).
 *
 * **Kept sealed, and carried** to your other machines by Talaris's own sync, so a story read on the phone is read on
 * the laptop: a link at a time, the latest said winning. Links by the day they were marked (`news:<day>`), let go of in
 * days, as the stories are, and out of the log with them (records.ts, `compact`); the rest under `news:kept`.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BadRequest } from "./errors.js";
import { NEWS_KEEP_MS, spent, write as writeRecord, type Rec } from "./records.js";
import { seal, unseal } from "./seal.js";
import { writeAtomic } from "./store.js";
import { DATA_DIR, storeKey } from "./vault.js";

/** Each as last said, and when (ms): read or not; an outlet muted or not; a story tracked, or null let go of. */
interface Said<T> { is: T; t: number }
interface Kept { read: Record<string, Said<boolean>>; muted: Record<string, Said<boolean>>; tracked: Record<string, Said<Story | null>> }
/** A tracked story, as surfaces/news.py's `tracks` keeps it. */
interface Story { id: string; title: string; summary: string; place: unknown; links: string[] }

const MOST = 5000, LONGEST = 2000;
const FILE = () => join(DATA_DIR, "news.sealed");
let kept: Kept | null = null;
function load(): Kept {
  if (kept) return kept;
  const none: Kept = { read: {}, muted: {}, tracked: {} };
  try { kept = existsSync(FILE()) ? { ...none, ...JSON.parse(unseal(storeKey(), readFileSync(FILE())).toString("utf8")) as Kept } : none; } catch { kept = none; }
  return kept;
}
function save(): void {
  const k = load(), since = Date.now() - NEWS_KEEP_MS;
  for (const [link, s] of Object.entries(k.read)) if (s.t < since) delete k.read[link];
  writeAtomic(FILE(), seal(storeKey(), JSON.stringify(k)));
}

const isWord = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= LONGEST;
function isStory(v: unknown): v is Story {
  const s = v as Story;
  return !!s && typeof s === "object" && isWord(s.id) && isWord(s.title) && typeof s.summary === "string" && Array.isArray(s.links) && s.links.every(isWord) && JSON.stringify(s).length < 20_000;
}
/** The later said stands; at the same moment, the one being told. */
function put<T>(into: Record<string, Said<T>>, key: string, is: T, t: number): boolean {
  const had = Object.hasOwn(into, key) ? into[key] : undefined;
  if (had && had.t > t) return false;
  into[key] = { is, t };
  return !had || JSON.stringify(had.is) !== JSON.stringify(is);
}

/** As it stands: `links` read, each with when (seconds), `muted`, and `tracked`, the oldest first. */
export function newsState(): { links: Record<string, number>; muted: string[]; tracked: Story[] } {
  const k = load(), since = Date.now() - NEWS_KEEP_MS;
  return {
    links: Object.fromEntries(Object.entries(k.read).filter(([, s]) => s.is && s.t >= since).map(([link, s]) => [link, Math.floor(s.t / 1000)])),
    muted: Object.entries(k.muted).filter(([, s]) => s.is).map(([o]) => o).sort(),
    tracked: Object.entries(k.tracked).filter(([, s]) => s.is).sort(([, a], [, b]) => a.t - b.t).map(([, s]) => s.is!),
  };
}

/**
 * Something done with it: `read`, links with when (seconds; those a machine had before it shared them), `unread`,
 * `mute`, `unmute`, `track` and `untrack` (by a story's id). Answers it as it then stands.
 */
export function sayNews(b: { read?: Record<string, number>; unread?: string[]; mute?: string[]; unmute?: string[]; track?: Story[]; untrack?: string[] }): ReturnType<typeof newsState> {
  const list = (v: unknown, name: string): string[] => {
    if (v === undefined) return [];
    if (!Array.isArray(v) || v.length > MOST || !v.every(isWord)) throw new BadRequest(`${name} is a list of up to ${MOST}`);
    return v as string[];
  };
  const read = b.read ?? {};
  if (typeof read !== "object" || Array.isArray(read) || Object.keys(read).length > MOST || !Object.entries(read).every(([l, at]) => isWord(l) && Number.isFinite(at))) throw new BadRequest("read is links, each with when");
  const unread = list(b.unread, "unread"), mute = list(b.mute, "mute"), unmute = list(b.unmute, "unmute"), untrack = list(b.untrack, "untrack");
  const track = b.track ?? [];
  if (!Array.isArray(track) || track.length > 100 || !track.every(isStory)) throw new BadRequest("track is stories: { id, title, summary, place, links }");

  const k = load(), now = Date.now();
  // By the day each was read, so it goes from the log with its day.
  const days = new Map<string, { set: Record<string, number>; unset: string[] }>();
  const day = (t: number) => { const d = new Date(t).toISOString().slice(0, 10); if (!days.has(d)) days.set(d, { set: {}, unset: [] }); return days.get(d)!; };
  for (const [link, at] of Object.entries(read)) {
    const t = Math.min(now, Math.floor(at) * 1000 + 999);
    if (t >= now - NEWS_KEEP_MS && put(k.read, link, true, t)) day(t).set[link] = t;
  }
  for (const link of unread) if (put(k.read, link, false, now)) day(now).set[link] = -now;
  const set: Record<string, unknown> = {};
  for (const o of mute) if (put(k.muted, o, true, now)) set[`mute/${o}`] = true;
  for (const o of unmute) if (put(k.muted, o, false, now)) set[`mute/${o}`] = false;
  track.forEach((s, n) => { if (put(k.tracked, s.id, s, now + n)) set[`track/${s.id}`] = s; });
  for (const id of untrack) if (put(k.tracked, id, null, now)) set[`track/${id}`] = null;
  save();
  for (const [d, { set: links }] of days) if (Object.keys(links).length) writeRecord({ of: `news:${d}`, set: links });
  if (Object.keys(set).length) writeRecord({ of: "news:kept", set });
  return newsState();
}

/** Another machine's say (sync-apply.ts). A link's value is when it was read; or, less than nothing, when it was made unread. */
export function applyNews(r: Rec): boolean {
  if (spent(r.of)) return false;
  const k = load(), what = r.of.slice("news:".length);
  let changed = false;
  for (const [key, v] of Object.entries(r.set ?? {})) {
    if (what === "kept") {
      const cut = key.indexOf("/"), kind = key.slice(0, cut), name = key.slice(cut + 1);
      if (!isWord(name)) continue;
      if (kind === "mute" && typeof v === "boolean") changed = put(k.muted, name, v, r.at.t) || changed;
      if (kind === "track" && (v === null || isStory(v))) changed = put(k.tracked, name, v, r.at.t) || changed;
    } else if (isWord(key) && typeof v === "number" && Number.isFinite(v) && v) changed = put(k.read, key, v > 0, Math.min(Math.abs(v), Date.now())) || changed;
  }
  if (changed) save();
  return changed;
}
