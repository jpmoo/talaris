// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * What a word being typed is probably going to be (DESIGN, *Predictive text*): a thing in the library by its name —
 * "Cha" is Charles Sampson — and, for the on-screen keyboard's strip, a word: one you use, or one commonly used.
 *
 * **What is accepted comes first.** Each name or word taken (Tab, or a tap) is counted, a count that halves every two
 * months, and goes ahead of what has not been: the Adams written about before the Adam met once. Counted by each
 * machine, added up on all of them (`pick:<machine>` in the sync log), and kept sealed.
 *
 * The words you use are read from your notes and pages, in memory and never written down; a sealed project's are left
 * out, since the strip shows in any program.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cache } from "./cache.js";
import { canvasTree } from "./canvases.js";
import { COMMON } from "./common-words.js";
import { allRecords, bodyOf, bySource, citations, profilesOf, titleOf } from "./entities.js";
import { BadRequest } from "./errors.js";
import { placeEntity, placeOf, placeSource, type PlaceKind } from "./mentionables.js";
import { spokenName } from "./names.js";
import { pageTree, readPage } from "./pages.js";
import { listProjects } from "./projects.js";
import { machine, write as writeRecord, type Rec } from "./records.js";
import { encryptedProjects } from "./sealed-projects.js";
import { seal, unseal } from "./seal.js";
import { writeAtomic } from "./store.js";
import { DATA_DIR, storeKey } from "./vault.js";
import type { CanvasNode, PageNode } from "@talaris/model";

export interface Prediction {
  /** The whole of it, as it is written. */
  text: string;
  /** How many characters before the cursor it stands in place of: what was typed of it. */
  typed: number;
  /** What it is: "contact", "page"…; "word" for one that is no thing. */
  kind: string;
  /** A thing's entity, for a mention of it; a page or canvas with none yet, where it is. */
  id?: string;
  place?: { kind: PlaceKind; project: string; where: string };
}

// ------------------------------------------------------------ what was accepted

const HALF_MS = 60 * 24 * 60 * 60 * 1000;
const MOST_PICKS = 4000;
const FILE = () => join(DATA_DIR, "predict.sealed");
/** By machine, by what was accepted (small letters): how many, as of when (ms). */
type Picks = Record<string, Record<string, [n: number, t: number]>>;
let picks: Picks | null = null;
function load(): Picks {
  if (!picks) {
    try { picks = existsSync(FILE()) ? JSON.parse(unseal(storeKey(), readFileSync(FILE())).toString("utf8")) as Picks : {}; } catch { picks = {}; }
  }
  return picks;
}
const faded = ([n, t]: [number, number], now: number) => n * 0.5 ** (Math.max(0, now - t) / HALF_MS);
const save = () => writeAtomic(FILE(), seal(storeKey(), JSON.stringify(load())));

/** How much it has been accepted, lately above all: on every machine together. */
function accepted(text: string, now = Date.now()): number {
  const key = text.toLowerCase();
  let sum = 0;
  for (const of of Object.values(load())) if (Object.hasOwn(of, key)) sum += faded(of[key]!, now);
  return sum;
}

/** One taken: counted. A thing's answer is its entity (made, for a page or canvas that had none), to mention it by. */
export function accept(b: { text?: string; id?: string; place?: Prediction["place"] }): { id?: string } {
  const text = typeof b.text === "string" ? b.text.trim() : "";
  if (!text || text.length > 200) throw new BadRequest("what was accepted, in up to 200 characters");
  const all = load(), me = machine().id, now = Date.now(), key = text.toLowerCase();
  const mine = all[me] ??= {};
  const next: [number, number] = [Math.round(((Object.hasOwn(mine, key) ? faded(mine[key]!, now) : 0) + 1) * 1000) / 1000, now];
  mine[key] = next;
  const keys = Object.keys(mine);
  if (keys.length > MOST_PICKS) for (const k of keys.sort((a, c) => faded(mine[a]!, now) - faded(mine[c]!, now)).slice(0, keys.length - MOST_PICKS)) delete mine[k];
  save();
  writeRecord({ of: `pick:${me}`, set: { [key]: next } });
  if (b.id) return { id: b.id };
  const p = b.place;
  if (p && (p.kind === "page" || p.kind === "canvas") && p.project && p.where) return { id: placeEntity(p.kind, p.project, p.where, text).id };
  return {};
}

/** Another machine's count (sync-apply.ts): its own, so the later of two is the whole of it. */
export function applyPicks(r: Rec): boolean {
  const who = r.of.slice("pick:".length);
  if (!who || who === machine().id) return false;
  const of = load()[who] ??= {};
  let changed = false;
  for (const [key, v] of Object.entries(r.set ?? {})) {
    if (!key || key.length > 200 || !Array.isArray(v) || v.length !== 2 || !v.every((x) => typeof x === "number" && Number.isFinite(x) && x >= 0)) continue;
    const [n, t] = v as [number, number];
    if (Object.hasOwn(of, key) && of[key]![1] >= t) continue;
    of[key] = [n, t];
    changed = true;
  }
  if (changed) save();
  return changed;
}

// ------------------------------------------------------------ the library's names

interface Name { text: string; low: string; starts: number[]; kind: string; cited: number; id?: string; place?: Prediction["place"] }
/** People first, then what work is organized by, then what is written; a task or an event, whose titles are sentences, last. */
const KIND_ORDER = ["contact", "organization", "project", "canvas", "page", "collection", "note", "event", "task"];
const rankOf = (kind: string) => { const i = KIND_ORDER.indexOf(kind); return i < 0 ? 6 : i; };
const SENTENCES = new Set(["event", "task"]);

/** Read again at most every so often, not at each change: writing a page changes it every second. */
const names = cache<Name[]>(20_000, () => {
  const out: Name[] = [], seen = new Set<string>();
  const put = (text: string, kind: string, more: Partial<Name>) => {
    text = text.replace(/[\[\]]/g, "").replace(/\s+/g, " ").trim();
    const key = `${kind}:${text.toLowerCase()}`;
    // Long titles are sentences, an address is no name, and a date is a daily page's.
    if (text.length < 3 || text.length > 60 || text.split(" ").length > 7 || seen.has(key) || /[@\n]|^\d{4}-\d\d/.test(text) || text === "Untitled") return;
    seen.add(key);
    const low = text.toLowerCase(), starts = [0];
    // A person is found by any of their names; the rest from their start.
    if (kind === "contact") for (const m of low.matchAll(/\s(?=\S)/g)) starts.push(m.index + 1);
    out.push({ text, low, starts, kind, cited: more.id ? citations(more.id) : 0, ...more });
  };
  for (const { object: o } of allRecords()) {
    if (o.archived || o.stub || placeOf(o)) continue;
    const kind = profilesOf(o)[0] ?? "thing";
    put(kind === "contact" ? spokenName(titleOf(o)) : titleOf(o), kind, { id: o.id });
  }
  for (const p of listProjects()) {
    const at = (kind: "page" | "canvas", where: string, title: string) => {
      const e = bySource(placeSource(kind, p.id, where));
      put(title, kind, { ...(e ? { id: e.id } : {}), place: { kind, project: p.id, where } });
    };
    try {
      const pages = (ns: PageNode[]) => { for (const n of ns) { at("page", n.path, n.title); pages(n.children); } };
      pages(pageTree(p.id));
      const canvases = (n: CanvasNode) => { if (n.empty) return; at("canvas", n.id, n.title); n.children.forEach(canvases); };
      canvasTree(p.id).children.forEach(canvases);
    } catch { /* one that cannot be read (locked, gone) offers nothing */ }
  }
  return out;
});

// ------------------------------------------------------------ the words you use

const WORD = /\p{L}[\p{L}\p{M}]*(?:['’-]\p{L}[\p{L}\p{M}]*)*/gu;
interface Words { count: Map<string, number>; after: Map<string, Map<string, number>> }
let yours: Words = { count: new Map(), after: new Map() };
let readAt = 0, reading = false;
const WORDS_MS = 30 * 60_000;

/** What is written said as words alone: links as what they show, addresses and code gone. */
const said = (t: string) => t.replace(/```[\s\S]*?```/g, " ").replace(/`[^`\n]*`/g, " ").replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, "$1").replace(/\bhttps?:\/\/\S+/g, " ").replace(/\S+@\S+/g, " ");
function count(into: Words, text: string): void {
  for (const line of said(text).split(/[\n.!?;:]+/)) {
    let before = "";
    for (const [w] of line.matchAll(WORD)) {
      // A word written only with a capital is a name, and keeps it; one at a line's start may only be starting it.
      const word = (before ? w : w.toLowerCase() === w || COMMON_LOW.has(w.toLowerCase()) ? w.toLowerCase() : w).replaceAll("’", "'");
      if (word.length > 30) { before = ""; continue; }
      into.count.set(word, (into.count.get(word) ?? 0) + 1);
      if (before) {
        const next = into.after.get(before) ?? new Map<string, number>();
        next.set(word, (next.get(word) ?? 0) + 1);
        into.after.set(before, next);
      }
      before = word.toLowerCase();
    }
  }
}
const COMMON_LOW = new Set(COMMON.map((w) => w.toLowerCase()));
const breath = () => new Promise<void>((ok) => setImmediate(ok));

/** Your notes and pages read for their words, a little at a time so nothing waits on it. */
export async function readWords(): Promise<void> {
  if (reading) return;
  reading = true;
  try {
    const w: Words = { count: new Map(), after: new Map() };
    let n = 0;
    for (const { object: o } of allRecords()) {
      if (o.archived || o.stub) continue;
      const body = bodyOf(o);
      if (body) count(w, body.slice(0, 50_000));
      if (++n % 50 === 0) await breath();
    }
    const sealed = new Set(encryptedProjects());
    for (const p of listProjects()) {
      if (sealed.has(p.id)) continue;
      const paths: string[] = [];
      const walk = (ns: PageNode[]) => { for (const x of ns) { paths.push(x.path); walk(x.children); } };
      try { walk(pageTree(p.id)); } catch { continue; }
      for (const path of paths) {
        try { count(w, readPage(p.id, path).slice(0, 50_000)); } catch { /* gone as it was read */ }
        await breath();
      }
    }
    // Written once or twice is as likely a slip as a word.
    for (const [k, c] of w.count) if (c < 3) w.count.delete(k);
    for (const [k, next] of w.after) {
      for (const [x, c] of next) if (c < 2 || !(w.count.has(x) || COMMON_LOW.has(x.toLowerCase()))) next.delete(x);
      if (!next.size) w.after.delete(k);
    }
    yours = w;
    readAt = Date.now();
  } finally { reading = false; }
}

// ------------------------------------------------------------ predicting

/** Started from what: the words just before the cursor, longest first ("Charles Sa", "Sa"), each with where it begins. */
function endings(line: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < line.length; i++) {
    if (/\s/.test(line[i]!) || (i > 0 && !/[\s([{"“'‘*_>/#-]/.test(line[i - 1]!))) continue;
    out.push(line.slice(i));
  }
  return out.slice(-4);
}

const sameCase = (word: string, typed: string): string =>
  typed.length > 1 && typed === typed.toUpperCase() && typed !== typed.toLowerCase() ? word.toUpperCase()
    : typed[0] !== typed[0]?.toLowerCase() ? word[0]!.toUpperCase() + word.slice(1) : word;

/**
 * `before`, the text up to the cursor. `strip`: for the on-screen keyboard — as soon as a letter is typed, with words
 * among them, and the next word after a space; else for a field, where one dimmed guess stands in the text and so has
 * to be likelier: a capital and a letter more, or four small ones, and not where what is typed is a word already.
 */
export function predict(before: string, options: { strip?: boolean; limit?: number } = {}): Prediction[] {
  const strip = Boolean(options.strip), limit = Math.min(options.limit ?? (strip ? 6 : 1), 12);
  const line = before.slice(-200).split("\n").pop()!;
  const now = Date.now();
  const found: { p: Prediction; score: number; order: number[] }[] = [];
  // Being chosen by @ or #, or an address: those have pickers of their own, or none.
  const last = /\S*$/.exec(line)![0];
  if (/[@#\\]|:\/\/|\]\(/.test(last)) return [];

  const seen = new Set<string>();
  for (const typed of endings(line)) {
    const low = typed.toLowerCase(), one = !low.includes(" ");
    const capital = typed[0] !== typed[0]!.toLowerCase();
    if (one && typed.length < (strip ? (capital ? 1 : 3) : capital ? 2 : 4)) continue;
    for (const n of names.get()) {
      // A sentence's title only once enough of it is there to be meant.
      if (SENTENCES.has(n.kind) && typed.length < 6) continue;
      if (seen.has(n.low)) continue;
      const at = n.starts.find((s) => n.low.startsWith(low, s) && n.low.length - s > low.length);
      if (at === undefined) continue;
      const picked = accepted(n.text, now);
      if (!strip && one && !picked && COMMON_LOW.has(low)) continue;
      seen.add(n.low);
      // Found by their last name, a person is still written whole: the typed letters are replaced.
      found.push({ p: { text: n.text, typed: typed.length, kind: n.kind, ...(n.id ? { id: n.id } : {}), ...(n.place ? { place: n.place } : {}) }, score: picked, order: [0, at ? 1 : 0, rankOf(n.kind), -n.cited, n.text.length] });
    }
  }
  if (!strip) return sorted(found).slice(0, limit);

  if (!readAt || now - readAt > WORDS_MS) void readWords();
  const typed = /[\p{L}\p{M}'’]*$/u.exec(line)![0], low = typed.toLowerCase().replaceAll("’", "'");
  const previous = (line.slice(0, line.length - typed.length).match(WORD)?.pop() ?? "").toLowerCase();
  const next = /[\p{L}'’]\s+$/u.test(line.slice(0, line.length - typed.length)) ? yours.after.get(previous) : undefined;
  const words = new Map<string, number>();
  const offer = (w: string, score: number) => {
    const key = w.toLowerCase();
    if (!key.startsWith(low) || key === low || seen.has(key)) return;
    words.set(w, Math.max(score, words.get(w) ?? 0));
  };
  for (const [w, c] of next ?? []) offer(w, 1000 + c);
  if (low) for (const [w, c] of yours.count) offer(w, c + (COMMON_LOW.has(w.toLowerCase()) ? 5 : 0));
  COMMON.forEach((w, i) => { if (low || i < 40) offer(w, 300 / (i + 3)); });
  const unique = new Set<string>();
  for (const [w, score] of [...words].sort((a, b) => b[1] - a[1])) {
    if (unique.size >= limit * 3) break;
    if (unique.has(w.toLowerCase())) continue;
    unique.add(w.toLowerCase());
    const start = /(^|[.!?]\s+)$/.test(line.slice(0, line.length - typed.length));
    found.push({ p: { text: start && !typed ? w[0]!.toUpperCase() + w.slice(1) : sameCase(w, typed), typed: typed.length, kind: "word" }, score: accepted(w, now), order: [1, -score] });
  }
  // Both kinds to be had: three things at most ahead of the words, but for what has been accepted.
  const all = sorted(found), things = all.filter((x) => x.kind !== "word");
  const ahead = new Set(things.filter((x, i) => i < 3 || accepted(x.text, now) > 0));
  return [...all.filter((x) => x.kind === "word" || ahead.has(x)), ...things.filter((x) => !ahead.has(x))].slice(0, limit);
}

const sorted = (found: { p: Prediction; score: number; order: number[] }[]): Prediction[] => found.sort((a, b) => {
  if (Math.abs(a.score - b.score) > 0.01) return b.score - a.score;
  for (let i = 0; i < Math.max(a.order.length, b.order.length); i++) {
    const d = (a.order[i] ?? 0) - (b.order[i] ?? 0);
    if (d) return d;
  }
  return 0;
}).map((x) => x.p);

/** For tests: everything read again. */
export function forget(): void { names.clear(); picks = null; }
