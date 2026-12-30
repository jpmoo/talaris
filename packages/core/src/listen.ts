// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * Listening (DESIGN, *Listening to a meeting*): a meeting you were in, distilled into what it came to — a summary,
 * where it was left, what was decided, and the todos — and nothing else kept.
 *
 * **What arrives** (from the surfaces' listener, listen.py, when you stop it): what was said, turn by
 * turn, each with its voiceprint. Here the turns are gathered into voices (voices.ts), the voices matched against the voiceprints on people's cards, the
 * meeting against the calendar, and the words handed to Morgan to distill (heymorgan's `distill`, protocol 1.15).
 * **The words are kept only while the draft is**, sealed beside it, so that Morgan can revise it at your word in
 * review ("I was interrupted partway through; ignore that": heymorgan's `revise`, 1.16) — and **never shown**: no
 * route answers them, the review never sees them, and Morgan is told never to quote them. Approved, discarded or
 * expired, they are gone with the draft. What is kept after is what the draft came to.
 *
 * **A draft is nobody's until you review it.** Kept sealed on this machine only, never synced, and shown nowhere but
 * the review — and the daily note's badge saying one is waiting. Each says plainly that it is unreviewed, from AI
 * listening, and may be wrong. Approved, it becomes what it is: a section of that day's daily note, with an @ link
 * to the event (found, or made) and to each person; each todo a real task, linked there; each voice you confirmed
 * saved to that person's card. Discarded, or left unreviewed for EXPIRE_DAYS, it is gone.
 *
 * **A meeting continued after a break** is listened to as a continuation of the earlier part (`continues`). The
 * earlier part's words are long gone, so what carries over is what it came to: its draft (summary, decisions, todos)
 * is the start the new words are distilled onto, and its voiceprints know the voices coming back. An earlier part
 * still a draft simply grows. One already approved is remembered for a while (APPROVED_DAYS: what its daily-note
 * section says, its tasks, its voices) so that it can be continued: the continuation is a draft again, unreviewed —
 * its section in the daily note says the rest waits for review — and approved, it rewrites that section, the tasks
 * already made kept as they are and only the new ones made.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR, storeKey } from "./vault.js";
import { seal, unseal } from "./seal.js";
import { newId, writeAtomic } from "./store.js";
import { Conflict, NotFound } from "./errors.js";
import { bySource, createEntity, getEntity, link as tie, listPeople, mirrorEvent, relationsFrom, titleOf, typeFor, updateEntity, type Entity } from "./entities.js";
import { createTask, taskProjects } from "./tasks.js";
import { findTasks } from "./lists.js";
import { likeness } from "./meaning.js";
import { aboutMeeting, meetingsAround, type Meeting } from "./meeting-about.js";
import { spokenName } from "./names.js";
import { gather, type Named, type Turn, type Voice } from "./voices.js";
import { pageTree, readPage, writePage } from "./pages.js";
import { homeId } from "./threads.js";
import { localDate } from "./localtime.js";
import { morganCommand } from "./morgan-describe.js";

const DIR = () => join(DATA_DIR, "listenings");
const APPROVED = () => join(DIR(), "approved");
/** Unreviewed this long, a draft is gone. */
export const EXPIRE_DAYS = 14;
/** An approved meeting, remembered this long to be continued after a break. */
export const APPROVED_DAYS = 3;
/** Offered to continue: meetings this recent. */
const RECENT_MS = 36 * 3_600_000;
/** On a person's card: their voice, as voiceprints (TitaNet's, by Morgan's speech), the newest last. */
export const VOICE = "talaris:voice";
const KEEP_PRINTS = 8;
/** How alike a voice must be to a card's to be taken as that person's without asking; and to be offered as a guess. */
const SURE = 0.62;
const GUESS = 0.45;
/** A voice back after a break: this alike to one heard before it, the same speaker. */
const SAME = 0.68;
/** Said in the daily note while a continuation of an approved meeting waits for review. */
const WAITING_LINE = "*Continued after a break; the rest waits for your review.*";

export interface Speaker {
  label: string;
  /** Where it was heard: your microphone, or the call's sound (what played to your headphones or speakers). */
  channel: "mic" | "call";
  seconds: number;
  /** Who you (or the match) say it is: a person's entity id; "me" for you; "" for not known. */
  person: string;
  /** Matched by voice, not set by you: shown as a guess until you confirm or change it. */
  matched?: boolean;
  score?: number;
  /** A few words they said, to tell who it was by. Gone when the draft is. */
  sample?: string;
  vector?: number[];
}
export interface Todo {
  key: string;
  text: string;
  /** Who is to do it, as said: a speaker's label or a name. */
  who: string;
  /** A project's entity id, only where the meeting said; "" otherwise. */
  project: string;
  due: string;
  /** When the task is to show as ready to work on (its span's start, the card's Available): "" for at once. */
  available?: string;
  keep: boolean;
  /** A task already made of it (an approved earlier part's), or an open task you said it is: kept, not made again. */
  task?: string;
  /** The task is one you chose of the matches, in this review (and so can be unchosen); not one made before. */
  chosen?: boolean;
  /** Open tasks it may be, by their words (`matchTasks`): offered in the review, taken only if you choose one. */
  matches?: { id: string; title: string; due: string; score: number }[];
}
/** A project a meeting may be about, and why, in a few words. */
export interface ProjectIdea { id: string; why: string }
/** A meeting on the calendar it may be: its time, where it is from, the other copies of it, who was invited. */
export type EventRef = Omit<Meeting, "source"> & { source?: string };
export interface Draft {
  id: string;
  state: "distilling" | "ready" | "failed";
  error?: string;
  made: number;
  from: number;
  to: number;
  title: string;
  summary: string;
  outcome: string;
  decisions: string[];
  todos: Todo[];
  speakers: Speaker[];
  /** The calendar's events that overlap the listening, nearest first; `event`, the one chosen (-1 for none). */
  candidates: EventRef[];
  event: number;
  /** No event chosen: make one on Talaris's calendar, at the listening's times, when approved. */
  makeEvent: boolean;
  /** The times listened, each part of a meeting continued after a break. */
  parts?: { from: number; to: number }[];
  /** A continuation of an approved meeting: that meeting, whose daily-note section this rewrites when approved. */
  continues?: string;
  /** Seconds of speech that could not be heard (Morgan out of reach for too long): said in the review. */
  lost?: number;
  /** The words are still held (in memory, never on disk) for distilling to be tried again: Morgan was out of reach. */
  canRetry?: boolean;
  /** How many people you say were in the room: the microphone's voices gathered into that many (`regroup`). */
  room?: number;
  /** The count is a guess, and this says from what (the event's `expect`); gone once you say it yourself. */
  roomFrom?: string;
  /** Who each voice was taken to be when the words were last read: changed since, they may be read again. */
  readAs?: string;
  /** Your own notes, taken on the meeting page: into the daily note as they are, beside what listening made of it. */
  notes?: string;
  /** The meeting as it was listened to (live.ts): the last of its notes may come after it is stopped. */
  live?: string;
  /** Who you said was there, whether heard or not; and who was not. */
  here?: string[];
  away?: string[];
  /** The projects it is filed under: the event's card's own at first, then as you choose. */
  projects?: string[];
  /** Projects it may be about, and what says so: offered in the review, taken only if you choose one. */
  ideas?: ProjectIdea[];
  /** You said the count (0, as heard, too): not guessed again when another event is chosen. */
  roomSaid?: boolean;
  /** The agenda as the meeting page left it: each item done or skipped as you marked it, or heard come up by Morgan. */
  agenda?: AgendaMark[];
  /** The agenda items Morgan said were not heard, as it said them: the summary's line of them made again as marks change. */
  notReached?: string[];
  /** Which way of matching todos to open tasks it was matched by (`MATCHING`); an older one, matched again. */
  matched?: number;
  /** The voices as heard, before they were gathered: kept so the count can be changed again. */
  heard?: Speaker[];
  /** Gathered to a count: each heard voice's label to its group's (`regroup`), for the words, which keep the heard ones. */
  grouped?: Record<string, string>;
  /** The meeting it was distilled knowing (`meetingKey`), and what of it was known: another chosen since can be read again. */
  readWith?: string;
  used?: string[];
  /** What you told Morgan in review, and what Morgan said it changed. */
  chat?: { said: string; reply: string; at: number }[];
}

/**
 * A draft's words: sealed beside it, never served, gone with it. `lines` by voice as heard (`grouped` says whose
 * group); `before`, what an approved earlier part came to, for a continuation of one; `keep`, the todos carried
 * from it, kept when the words are distilled again; `left`, the lines you said to ignore.
 */
interface Words { lines: Heard["lines"]; before: Before | null; keep: string[]; left: number[] }
/** An approved meeting, as its daily-note section says it, remembered to be continued. */
interface Approved {
  id: string;
  day: string;
  approved: number;
  from: number;
  to: number;
  parts: { from: number; to: number }[];
  title: string;
  event: string;
  eventTitle: string;
  summary: string;
  outcome: string;
  decisions: string[];
  tasks: { id: string; title: string; who: string }[];
  /** The projects it was filed under. */
  projects?: string[];
  /** Todos for someone else: in the note, not made your tasks. */
  theirs?: { title: string; who: string }[];
  /** Your notes from the meeting page, in the section above what was decided; a continuation's after the earlier's. */
  notes?: string;
  speakers: Speaker[];
}

const safe = (id: string) => id.replace(/[^A-Za-z0-9_-]/g, "");
const file = (id: string) => join(DIR(), `${safe(id)}.sealed`);
const approvedFile = (id: string) => join(APPROVED(), `${safe(id)}.sealed`);
const WORDS = () => join(DIR(), "words");
const wordsFile = (id: string) => join(WORDS(), `${safe(id)}.sealed`);
const saveWords = (id: string, w: Words) => put(wordsFile(id), WORDS(), w);
function readWords(id: string): Words | null {
  try { return existsSync(wordsFile(id)) ? take<Words>(wordsFile(id)) : null; } catch { return null; }
}
const dropWords = (id: string) => rmSync(wordsFile(id), { force: true });
/** The words as the draft's voices now are: each by its group's label. */
const wordsNow = (d: Draft, w: Words) => w.lines.map((l, n) => ({ n, speaker: d.grouped?.[l.speaker] ?? l.speaker, text: l.text })).filter((l) => !w.left.includes(l.n));
function put(path: string, dir: string, v: unknown): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeAtomic(path, seal(storeKey(), JSON.stringify(v)));
}
const take = <T>(path: string): T => JSON.parse(unseal(storeKey(), readFileSync(path)).toString("utf8")) as T;
const save = (d: Draft) => put(file(d.id), DIR(), d);
function read(id: string): Draft {
  if (!existsSync(file(id))) throw new NotFound("no such listening");
  return take<Draft>(file(id));
}
function readApproved(id: string): Approved | null {
  try { return existsSync(approvedFile(id)) ? take<Approved>(approvedFile(id)) : null; } catch { return null; }
}
function all(): Draft[] {
  if (!existsSync(DIR())) return [];
  const out: Draft[] = [];
  const old = Date.now() - EXPIRE_DAYS * 86_400_000;
  for (const name of readdirSync(DIR())) {
    if (!name.endsWith(".sealed")) continue;
    try {
      const d = read(name.slice(0, -7));
      if (d.made < old) { gone(d); continue; }
      out.push(d);
    } catch { /* unreadable: left for now */ }
  }
  // Words whose draft is gone (by a path that did not take them with it): gone too.
  if (existsSync(WORDS())) {
    const have = new Set(out.map((d) => safe(d.id)));
    for (const name of readdirSync(WORDS())) if (name.endsWith(".sealed") && !have.has(name.slice(0, -7)) && !existsSync(join(DIR(), name))) rmSync(join(WORDS(), name), { force: true });
  }
  return out.sort((a, b) => b.from - a.from);
}
function allApproved(): Approved[] {
  if (!existsSync(APPROVED())) return [];
  const old = Date.now() - APPROVED_DAYS * 86_400_000;
  const out: Approved[] = [];
  for (const name of readdirSync(APPROVED())) {
    const a = name.endsWith(".sealed") ? readApproved(name.slice(0, -7)) : null;
    if (!a) continue;
    if (a.approved < old) { rmSync(approvedFile(a.id), { force: true }); continue; }
    out.push(a);
  }
  return out;
}

/**
 * A draft's words name its voices by their labels ("Speaker 2"), whoever they are taken to be: so a voice named, or
 * named otherwise, or let go as someone else, is so in the summary too, at once, and back again. Morgan and the review
 * read and write names: `asNames` puts them in, `toLabels` takes them out (as `who` had them, for what came back).
 *
 * A first name alone ("Connect Jackie with John", as Morgan mostly writes a todo) is the voice's too, where only one
 * person in the meeting has it: its label with `FIRST` after it, an invisible mark, so it is read back as a first name.
 */
const FIRST = "\u2060";
const firstOf = (name: string) => name.trim().split(/\s+/)[0] ?? "";
/** First names that are also words: at the start of a sentence, taken for the word ("Will send the plan"). */
const ALSO_WORDS = new Set(["Will", "Mark", "May", "Grace", "Hope", "Rich", "Bill", "Art", "Pat", "Drew", "Chase", "Grant", "Rob", "Sue", "Frank", "Faith", "Joy", "Dawn", "June", "April", "August"]);
const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const voiceNames = (speakers: Speaker[]) => new Map(speakers.map((s) => [s.label, s.person ? personName(s.person) || s.label : s.label]));
const ONE: Record<string, string> = { are: "is", were: "was", have: "has", do: "does" };
const YOU: Record<string, string> = { is: "are", was: "were", has: "have", does: "do" };
function asNames(text: string, who: Map<string, string>): string {
  return text.replace(/(\band |, )?\b(Speaker \d+)\b(\u2060)?(?: (are|were|have|do|is|was|has|does)\b)?/g, (all, lead: string | undefined, label: string, first: string | undefined, verb: string | undefined) => {
    const whole = who.get(label);
    if (!whole) return all.replace(FIRST, "");
    const name = first && whole !== label ? firstOf(whole) : whole;
    // "You were" of a voice that is now someone else: "Tina was"; and the other way. Not after "and": that is several.
    const said = !verb || lead ? verb : name === "You" ? YOU[verb] ?? verb : ONE[verb] ?? verb;
    return `${lead ?? ""}${name}${said ? ` ${said}` : ""}`;
  });
}
/** The first names that say which voice: of one person here, and of no one else in the meeting (`others`, their names). */
function firstNames(who: Map<string, string>, others: string[]): Map<string, string> {
  const people = [...new Set([...who].filter(([l, name]) => name !== l && name !== "You").map(([, name]) => name))];
  const out = new Map<string, string>();
  for (const [l, name] of who) {
    const first = firstOf(name);
    if (name === l || name === "You" || first.length < 2 || out.has(first)) continue;
    if ([...people, ...others].some((x) => x !== name && firstOf(x) === first)) continue;
    out.set(first, l);
  }
  return out;
}
function toLabels(text: string, who: Map<string, string>, others: string[] = []): string {
  let out = text;
  // Two voices the same person: the first's (the one heard longest). The longest names first, one within another.
  const label = new Map<string, string>();
  for (const [l, name] of who) if (name !== l && !label.has(name)) label.set(name, l);
  for (const [name, l] of [...label].sort((a, b) => b[0].length - a[0].length)) {
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}@])${esc(name)}(?![\\p{L}\\p{N}]|['’](?!s\\b))`, "gu"), l);
  }
  // A first name alone: not one with another surname after it, which is someone else.
  for (const [first, l] of firstNames(who, others)) {
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}@])${esc(first)}(?![\\p{L}\\p{N}]|['’](?!s\\b)| \\p{Lu}\\p{Ll})`, "gu"), (all, at: number, whole: string) =>
      (ALSO_WORDS.has(first) && /(^|[.!?:\n]\s*|[-*•]\s+)$/.test(whole.slice(0, at)) ? all : l + FIRST));
  }
  return out;
}
function retext(d: Draft, f: (text: string) => string): void {
  d.summary = f(d.summary);
  d.outcome = f(d.outcome);
  d.decisions = d.decisions.map(f);
  // A task already made says what it says; one only linked in this review is still the todo as heard.
  d.todos = d.todos.map((t) => (t.task && !t.chosen ? t : { ...t, text: f(t.text) }));
}
function labelled(d: Draft, who = voiceNames(d.speakers)): void {
  const voices = new Set(d.speakers.map((s) => s.person));
  const others = [...(d.candidates[d.event]?.people ?? []).filter((p) => !voices.has(p.id)).map((p) => p.name), ...(d.here ?? []).filter((id) => !voices.has(id)).map((id) => personName(id))].filter(Boolean).map(spokenName);
  retext(d, (t) => toLabels(t, who, others));
  // Whose a todo is: the voice, by either name, so it follows who the voice is said to be.
  const voiceOf = new Map([...[...firstNames(who, others)], ...[...who].reverse().map(([l, name]) => [name, l] as [string, string])].map(([name, l]) => [name.toLowerCase(), l]));
  d.todos = d.todos.map((t) => { const l = voiceOf.get(t.who.trim().toLowerCase()); return l && !(t.task && !t.chosen) ? { ...t, who: l } : t; });
}
/** The draft's text as it is read: by name. A copy. */
function byName(d: Draft): Draft {
  const x = { ...d }, who = voiceNames(d.speakers);
  retext(x, (t) => asNames(t, who));
  return x;
}
const voicesKey = (d: Draft) => JSON.stringify(d.speakers.map((s) => [s.label, s.person]).sort());

/** What the review and the badge are shown: a draft without its voiceprints. */
function shown(d: Draft) {
  const renamed = d.readAs !== undefined && d.readAs !== voicesKey(d);
  return { ...byName(d), projects: d.projects ?? [], series: d.event >= 0 && inSeries(d.candidates[d.event]), readAs: undefined, rereadNames: d.state === "ready" && renamed && existsSync(wordsFile(d.id)), canRetry: d.state === "failed" && (heldWords.has(d.id) || existsSync(wordsFile(d.id))), heard: undefined, grouped: undefined,
    reread: d.state === "ready" && meetingKey(d) !== "" && meetingKey(d) !== (d.readWith ?? "") && existsSync(wordsFile(d.id)), revisable: existsSync(wordsFile(d.id)), rematch: d.state === "ready" && (d.matched ?? 0) < MATCHING && d.todos.length > 0, speakers: d.speakers.map(({ vector: _v, ...s }) => s), day: localDate(new Date(d.from)), unreviewed: true,
    notice: "Unreviewed. Made by AI listening, and may not be accurate.",
    ...(d.continues ? { continuesApproved: true } : {}) };
}

export function listListenings(day?: string) {
  const list = all().map(shown);
  return day ? list.filter((d) => d.day === day) : list;
}
export function getListening(id: string) {
  return shown(read(id));
}

/** What a listening may be said to continue: the recent meetings, drafts and approved. */
export function recentListenings() {
  const since = Date.now() - RECENT_MS;
  const drafts = all().filter((d) => d.to >= since && !d.continues).map((d) => ({ id: d.id, kind: "draft" as const, title: d.title, from: d.from, to: d.to }));
  // An approved one with a continuation already waiting: that draft is the one to continue.
  const waiting = new Set(all().map((d) => d.continues).filter(Boolean));
  const cont = all().filter((d) => d.continues && d.to >= since).map((d) => ({ id: d.id, kind: "draft" as const, title: d.title, from: d.from, to: d.to }));
  const approved = allApproved().filter((a) => a.to >= since && !waiting.has(a.id)).map((a) => ({ id: a.id, kind: "approved" as const, title: a.title, from: a.from, to: a.to }));
  return [...drafts, ...cont, ...approved].sort((a, b) => b.to - a.to);
}

// ------------------------------------------------------------ voices

const unit = (v: number[]) => { const n = Math.hypot(...v) || 1; return v.map((x) => x / n); };
const cos = (a: number[], b: number[]) => { let s = 0; for (let i = 0; i < Math.min(a.length, b.length); i++) s += a[i]! * b[i]!; return s; };
function printsOf(o: Entity): number[][] {
  const v = o[VOICE] as { vectors?: unknown } | undefined;
  return Array.isArray(v?.vectors) ? (v!.vectors as unknown[]).filter((x): x is number[] => Array.isArray(x)).map((x) => unit(x.map(Number))) : [];
}

/** A voice named as someone not yet in Talaris: "new:" and their name, made a person only when the draft is approved. */
export const NEW = "new:";

/** The people whose voices are known, for matching. */
/** Your own voice: you have no card for it, so it is kept here (sealed, as the drafts are), and matched as "me". */
const MINE = () => join(DIR(), "you.voice");
function myPrints(): number[][] {
  try {
    const v = take<{ vectors?: unknown }>(MINE());
    return Array.isArray(v?.vectors) ? (v.vectors as unknown[]).filter((x): x is number[] => Array.isArray(x)).map((x) => unit(x.map(Number))) : [];
  } catch { return []; }
}

function knownVoices(): { id: string; prints: number[][] }[] {
  const out: { id: string; prints: number[][] }[] = [];
  const mine = myPrints();
  if (mine.length) out.push({ id: "me", prints: mine });
  for (const p of listPeople()) {
    try {
      const prints = printsOf(getEntity(p.id));
      if (prints.length) out.push({ id: p.id, prints });
    } catch { /* gone */ }
  }
  return out;
}

/** Each speaker's best match among the cards' voices: taken where sure, offered where likely, else left unknown. */
function matchVoices(speakers: Speaker[], taken = new Set<string>()): void {
  const known = knownVoices();
  const pairs: { s: Speaker; id: string; score: number }[] = [];
  for (const s of speakers) {
    if (!s.vector?.length || s.person || (s as { settled?: boolean }).settled) continue;
    const v = unit(s.vector);
    for (const k of known) pairs.push({ s, id: k.id, score: Math.max(...k.prints.map((p) => cos(v, p))) });
  }
  // The likeliest first, each person to one speaker.
  for (const { s, id, score } of pairs.sort((a, b) => b.score - a.score)) {
    if (s.person || taken.has(id) || score < GUESS) continue;
    s.person = id; s.matched = true; s.score = Number(score.toFixed(2));
    taken.add(id);
  }
}

/** Voices heard so far (live.ts), each not yet named guessed at from the cards: a guess, until you say. */
export function guessVoices<T extends Voice>(voices: T[]): (T & { matched?: boolean; score?: number })[] {
  const out = voices.map((v) => ({ ...v }));
  matchVoices(out as unknown as Speaker[], new Set(out.map((v) => v.person).filter(Boolean)));
  return out;
}

/**
 * You, on your microphone, where your voice did not say so: the only one there; or, your voice not known yet, the one
 * who spoke most and is no one else. Your voice known, and several in the room: not guessed, or whoever led the
 * meeting would be you.
 */
function takeMe(speakers: Speaker[]): void {
  if (speakers.some((s) => s.person === "me")) return;
  const mic = speakers.filter((s) => s.channel === "mic");
  const mine = mic.filter((s) => !s.person && !(s as { settled?: boolean }).settled).sort((a, b) => b.seconds - a.seconds)[0];
  if (mine && (mic.length === 1 || !myPrints().length)) mine.person = "me";
}

/** A voice confirmed on a card: its print added there, the oldest let go past KEEP_PRINTS. */
function keepVoice(personId: string, vector: number[]): void {
  if (personId === "me") {
    const prints = [...myPrints(), unit(vector)].slice(-KEEP_PRINTS);
    put(MINE(), DIR(), { vectors: prints.map((p) => p.map((x) => Number(x.toFixed(5)))), t: Date.now() });
    return;
  }
  const o = getEntity(personId);
  const prints = [...printsOf(o), unit(vector)].slice(-KEEP_PRINTS);
  updateEntity(personId, { [VOICE]: { vectors: prints.map((p) => p.map((x) => Number(x.toFixed(5)))), t: Date.now() } });
}

/** A card's voice forgotten. */
/**
 * The voices taken as `n` people who spoke, the room's and the call's together. One person's voice drifts over a
 * meeting (a laugh, a cough, across the table, louder, quieter, a call's line changing) and is heard as many; told how
 * many people really spoke, the voices most alike are put together, two at a time, until that many are left — only
 * ever two of the same sound (the room's microphone, or the call), since a voice in the room is not one on the call.
 * Each group is its longest voice's label and who that was; a voice too short to have a print goes to the longest of
 * its sound. Always from the voices as heard (kept on the draft), so the count can be changed, or set to 0 for as
 * heard; whatever names the draft's words gave a voice now gathered, they say the group's label instead. Only ever
 * gathers: a count at or above the voices heard leaves them as heard. (Once, the room's alone, 2026-12-09.)
 */
function regroup(d: Draft, n: number): Map<string, string> {
  const was = new Map(d.speakers.map((s) => [s.label, s]));
  const heard = (d.heard ?? d.speakers).map((s) => ({ ...s }));
  // Who each heard voice was, as the review now says: by its own label, or the group it was gathered into.
  const into = new Map<string, string>();
  for (const s of heard) into.set(s.label, s.label);
  d.heard = heard;
  if (!(n > 0) || n >= heard.length) {
    d.room = undefined;
    d.speakers = heard.map((s) => ({ ...s, ...(was.get(s.label) ? { person: was.get(s.label)!.person, matched: was.get(s.label)!.matched, score: was.get(s.label)!.score } : {}) }));
    d.heard = undefined;
    d.grouped = undefined;
    return into;
  }
  d.room = n;
  const w = (s: Speaker) => Math.max(1, s.seconds);
  const sound = (s: Speaker) => (s.channel === "call" ? "call" : "mic");
  // Each voice with a print its own group; one without goes with the longest of its sound (or alone, if none has one).
  type Group = { voices: Speaker[]; sound: string; v: number[] | null; weight: number };
  const groups: Group[] = heard.filter((s) => s.vector?.length).map((s) => ({ voices: [s], sound: sound(s), v: unit(s.vector!), weight: w(s) }));
  for (const s of heard.filter((x) => !x.vector?.length)) {
    const home = groups.filter((g) => g.sound === sound(s)).sort((a, b) => b.weight - a.weight)[0];
    if (home) home.voices.push(s); else groups.push({ voices: [s], sound: sound(s), v: null, weight: w(s) });
  }
  // The two most alike of one sound, together, until there are `n` (or nothing left of one sound to put together).
  while (groups.length > n) {
    let best: [number, number] | null = null, top = -Infinity;
    for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
      const a = groups[i]!, b = groups[j]!;
      if (a.sound !== b.sound || !a.v || !b.v) continue;
      const x = cos(a.v, b.v);
      if (x > top) { top = x; best = [i, j]; }
    }
    if (!best) break;
    const [i, j] = best, a = groups[i]!, b = groups[j]!;
    a.v = unit(a.v!.map((x, m) => x * a.weight + (b.v![m] ?? 0) * b.weight));
    a.voices.push(...b.voices);
    a.weight += b.weight;
    groups.splice(j, 1);
  }
  const taken = new Set<string>();
  const merged: Speaker[] = groups.map((g) => g.voices.sort((x, y) => y.seconds - x.seconds))
    .sort((x, y) => y.reduce((t, s) => t + s.seconds, 0) - x.reduce((t, s) => t + s.seconds, 0))
    .map((g) => {
      const head = g[0]!;
      const vec = new Array(head.vector?.length ?? 0).fill(0) as number[];
      for (const s of g) if (s.vector?.length) unit(s.vector).forEach((x, m) => { vec[m] = (vec[m] ?? 0) + x * w(s); });
      for (const s of g) into.set(s.label, head.label);
      // Who it was: who the review (or the match) said its longest-heard voice with someone was.
      const said = g.map((s) => was.get(s.label) ?? s).find((s) => s.person && !taken.has(s.person));
      if (said) taken.add(said.person);
      return { label: head.label, channel: sound(head), seconds: g.reduce((t, s) => t + s.seconds, 0), person: said?.person ?? "",
        ...(said?.matched ? { matched: true, score: said.score } : {}), sample: head.sample ?? "", ...(vec.some((x) => x) ? { vector: unit(vec) } : {}) } as Speaker;
    });
  matchVoices(merged, taken);
  takeMe(merged);
  d.speakers = merged;
  // The words name a voice now gathered: they name its group.
  const rename = (t: string) => t.replace(/\bSpeaker \d+\b/g, (m) => into.get(m) ?? m);
  d.summary = rename(d.summary);
  d.outcome = rename(d.outcome);
  d.decisions = d.decisions.map(rename);
  d.todos = d.todos.map((t) => ({ ...t, text: rename(t.text), who: rename(t.who) }));
  d.grouped = Object.fromEntries(into);
  return into;
}

/** A call heard for longer than this: who was invited was on it, and says nothing of how many were in the room. */
const ON_CALL_S = 60;
/** How many the event then says were expected in the room, 0 for not known, before the voices are told apart. */
function expectedInRoom(from: number, to: number, said: Turn[]): number {
  if (said.filter((t) => t.channel === "call").reduce((s, t) => s + t.seconds, 0) >= ON_CALL_S) return 0;
  return meetingsAround(from, to)[0]?.expect?.n ?? 0;
}
/**
 * How many spoke, guessed from the event unless you have said it: as many as were expected. It only ever gathers —
 * fewer voices heard than were expected are left as they are.
 */
function guessRoom(d: Draft): Map<string, string> | null {
  if (d.roomSaid) return null;
  // As many as were expected, in the room or on the call: who spoke, wherever they were (`regroup`).
  const expect = d.event >= 0 ? d.candidates[d.event]?.expect : undefined;
  const n = expect ? expect.n : 0;
  d.roomFrom = undefined;
  if (!n && !d.room) return null;
  const into = regroup(d, n);
  if (d.room) d.roomFrom = expect!.from;
  return into;
}

export function forgetVoice(personId: string): void {
  updateEntity(personId, { [VOICE]: null });
}
export function hasVoice(personId: string): boolean {
  try { return printsOf(getEntity(personId)).length > 0; } catch { return false; }
}

// ------------------------------------------------------------ the meeting

/** Which meeting a draft is taken to be, "" for none on the calendar. */
const meetingKey = (d: Draft): string => { const e = d.event >= 0 ? d.candidates[d.event] : undefined; return e ? `${e.entity ?? `${e.calendar}/${e.uid}`}@${e.start}` : ""; };

export const personName = (id: string) => { if (id === "me") return "You"; if (id.startsWith(NEW)) return id.slice(NEW.length); try { return spokenName(titleOf(getEntity(id))); } catch { return ""; } };

export interface AgendaMark { item: string; mark: "done" | "skipped" | "heard" | "open" }

export interface Heard {
  from: number;
  to: number;
  /** What was said, turn by turn, each with its voiceprint: gathered into voices here (voices.ts). */
  said?: Turn[];
  /** Voices you named as it went, and how many were expected, as you put it right: told with `said`. */
  named?: Named[];
  expected?: number;
  /** Voices you said are one as it went (voices.ts, `Joins`): by their turns. */
  same?: string[][];
  agenda?: AgendaMark[];
  /** The times listened to, where it was paused. */
  parts?: { from: number; to: number }[];
  notes?: string;
  live?: string;
  here?: string[];
  away?: string[];
  /** Projects you said it is for, as it went. */
  projects?: string[];
  /** The meeting you said it was: `<its id>@<start>`, "none" for none of them. */
  event?: string;
  /** Or gathered already: the lines by voice, and the voices. */
  lines: { speaker: string; text: string }[];
  speakers: Speaker[];
  /** An earlier part this continues, after a break: a draft's id, or an approved meeting's. */
  continues?: string;
  /** Seconds of speech the listener could not have heard (Morgan out of reach). */
  lost?: number;
  /** How many were in the room, said when listening began: the microphone's voices gathered into that many. */
  room?: number;
}

/**
 * The words of a draft whose distilling failed for want of Morgan, held in this process's memory to be tried again:
 * by itself every RETRY_EVERY_MS for RETRY_FOR_MS, or by Try again in the review. After a restart of the core, Try
 * again reads them from where they are sealed beside the draft.
 */
const heldWords = new Map<string, { lines: Heard["lines"]; before: Before | null; until: number; timer?: NodeJS.Timeout }>();
const RETRY_EVERY_MS = 60_000;
const RETRY_FOR_MS = 30 * 60_000;
type Before = { summary: string; outcome: string; decisions: string[]; todos: string[] };

const cleanSpeakers = (list: Speaker[] | undefined): Speaker[] => (list ?? []).map((s) => ({
  label: String(s.label), channel: s.channel === "call" ? "call" : "mic", seconds: Math.round(Number(s.seconds) || 0),
  person: String(s.person ?? ""), ...((s as { settled?: boolean }).settled ? { settled: true } : {}), sample: String(s.sample ?? "").split(/\s+/).slice(0, 14).join(" "), ...(Array.isArray(s.vector) ? { vector: s.vector.map(Number) } : {}),
}));

/**
 * The new part's voices joined to the earlier part's: one back after the break takes its earlier label (and who it
 * was); the rest numbered on from there and matched to the cards. Answers the new part's lines, relabelled.
 */
function joinVoices(earlier: Speaker[], fresh: Speaker[], lines: Heard["lines"]): { speakers: Speaker[]; lines: Heard["lines"] } {
  const rename = new Map<string, string>();
  const speakers = earlier.map((s) => ({ ...s }));
  let n = Math.max(0, ...speakers.map((s) => Number(/^Speaker (\d+)$/.exec(s.label)?.[1] ?? 0)));
  const added: Speaker[] = [];
  for (const s of fresh) {
    let best: Speaker | null = null, score = -1;
    if (s.vector?.length) {
      for (const e of speakers) {
        if (!e.vector?.length) continue;
        const sim = cos(unit(s.vector), unit(e.vector));
        if (sim > score) { best = e; score = sim; }
      }
    }
    if (best && score >= SAME) {
      rename.set(s.label, best.label);
      best.seconds += s.seconds;
      // Named in the new part: them, if the earlier part did not say.
      if (s.person && (!best.person || best.matched)) { best.person = s.person; best.matched = false; }
      if (!best.sample) best.sample = s.sample;
      continue;
    }
    const label = `Speaker ${++n}`;
    rename.set(s.label, label);
    added.push({ ...s, label });
  }
  matchVoices(added, new Set([...speakers, ...added].map((s) => s.person).filter(Boolean)));
  if (!speakers.some((s) => s.person === "me")) takeMe(added);
  return { speakers: [...speakers, ...added], lines: lines.map((l) => ({ speaker: rename.get(l.speaker) ?? l.speaker, text: l.text })) };
}

/**
 * What the listener heard, when it stopped: matched, placed, and distilled. Answers at once with the draft, being
 * distilled; the words are held only until Morgan has answered, then let go.
 */
export function takeHeard(h: Heard) {
  if (Array.isArray(h.said) && h.said.length) {
    const said = h.said.map((t) => ({ t: Number(t.t) || 0, channel: t.channel === "call" ? "call" : "mic", seconds: Number(t.seconds) || 0, text: String(t.text ?? ""),
      vector: Array.isArray(t.vector) ? t.vector.map(Number) : null }));
    h = { ...h, ...gather(said, Number(h.room) || (h.expected ?? expectedInRoom(h.from, h.to, said)), h.named, { same: h.same }) };
  }
  if (!Array.isArray(h.lines) || !h.lines.length) throw new Conflict("nothing was heard");
  const fresh = cleanSpeakers(h.speakers);
  if (h.continues) return continueWith(h.continues, h, fresh);
  matchVoices(fresh, new Set(fresh.map((s) => s.person).filter(Boolean)));
  takeMe(fresh);
  const candidates = meetingsAround(h.from, h.to), at = whichEvent(candidates, h.event);
  const d: Draft = {
    id: newId("lis"), state: "distilling", made: Date.now(), from: h.from, to: h.to, parts: h.parts?.length ? h.parts : [{ from: h.from, to: h.to }],
    title: candidates[at]?.title ?? "Meeting", summary: "", outcome: "", decisions: [], todos: [],
    speakers: fresh.map(({ settled: _s, ...s }: Speaker & { settled?: boolean }) => s), candidates, event: at, makeEvent: false, ...ofPage(h), ...(h.lost ? { lost: Math.round(h.lost) } : {}),
  };
  // Said to be for, as it went: with its event's own.
  if (h.projects?.length) d.projects = [...new Set([...cardProjects(d), ...h.projects])];
  // Said up front how many were in the room: gathered now, before the words are distilled, so they name the groups.
  // Not said: guessed from who was invited.
  if (h.room) d.roomSaid = true;
  // Gathered with the count in mind already: not forced to it.
  const into = h.expected !== undefined ? null : h.room ? regroup(d, Math.max(0, Math.min(40, Math.round(Number(h.room) || 0)))) : guessRoom(d);
  save(d);
  saveWords(d.id, { lines: h.lines.map((l) => ({ speaker: String(l.speaker), text: String(l.text) })), before: null, keep: [], left: [] });
  void distill(d.id, into ? h.lines.map((l) => ({ speaker: into.get(l.speaker) ?? l.speaker, text: l.text })) : h.lines, null);
  return shown(d);
}

const whichEvent = (all: Meeting[], said?: string) => (said === undefined ? (all.length ? 0 : -1) : all.findIndex((e) => `${e.entity ?? `${e.calendar}/${e.uid}`}@${e.start}` === said));
/** What the meeting page brought: your notes, and who you said was there. */
const ofPage = (h: Pick<Heard, "notes" | "live" | "here" | "away" | "agenda">) => ({ ...(h.live ? { live: h.live } : {}), ...(h.notes?.trim() ? { notes: h.notes } : {}),
  ...(h.here?.length ? { here: h.here } : {}), ...(h.away?.length ? { away: h.away } : {}), ...(h.agenda?.length ? { agenda: h.agenda } : {}) });
/** An earlier part's agenda and a later one's: what the later part says of an item, unless it only did not hear it. */
const laterAgenda = (was: AgendaMark[] = [], now: AgendaMark[] = []): AgendaMark[] => {
  const by = new Map(was.map((x) => [x.item, x]));
  for (const x of now) { const old = by.get(x.item); if (!old || old.mark === "open" || x.mark === "done" || x.mark === "skipped") by.set(x.item, x); }
  return [...by.values()];
};

/** Nothing was heard, but notes were taken: a draft of them alone. */
export function takeNotes(h: Pick<Heard, "from" | "to" | "notes" | "live" | "here" | "away" | "event" | "agenda" | "projects">) {
  const candidates = meetingsAround(h.from, h.to), at = whichEvent(candidates, h.event);
  const d: Draft = { id: newId("lis"), state: "ready", made: Date.now(), from: h.from, to: h.to, parts: [{ from: h.from, to: h.to }], title: candidates[at]?.title ?? "Meeting",
    summary: "", outcome: "", decisions: [], todos: [], speakers: [], candidates, event: at, makeEvent: false, ...ofPage(h) };
  d.projects = [...new Set([...cardProjects(d), ...(h.projects ?? [])])];
  d.ideas = projectIdeas(d, taskProjects().filter((p) => !p.archived), []);
  save(d);
  return shown(d);
}
/** The last of a meeting page's notes, saved as it was stopped: its draft's, if it is there still. */
export function draftNotes(live: string, notes: string): void {
  const d = all().find((x) => x.live === live);
  if (d) { d.notes = notes; save(d); }
}

/** A continuation after a break: onto a draft, which grows; or onto an approved meeting, made a draft again. */
function continueWith(earlierId: string, h: Heard, fresh: Speaker[]) {
  let d: Draft;
  if (existsSync(file(earlierId))) {
    d = read(earlierId);
    if (d.state === "distilling") throw new Conflict("the earlier part is still being distilled; try again in a moment");
  } else {
    const a = readApproved(earlierId);
    if (!a) throw new NotFound("the earlier part is no longer remembered");
    d = {
      id: newId("lis"), state: "ready", made: Date.now(), from: a.from, to: a.to, parts: a.parts, title: a.title,
      summary: a.summary, outcome: a.outcome, decisions: a.decisions,
      todos: [...a.tasks.map((t, i) => ({ key: `k${i}`, text: t.title, who: t.who, project: "", due: "", keep: true, task: t.id })),
        ...(a.theirs ?? []).map((t, i) => ({ key: `o${i}`, text: t.title, who: t.who, project: "", due: "", keep: true }))],
      speakers: a.speakers.map((s) => ({ ...s, matched: false })),
      candidates: a.event ? [{ entity: a.event, title: a.eventTitle, start: a.from, end: a.to }] : [], event: a.event ? 0 : -1, makeEvent: false,
      continues: a.id, ...(a.projects ? { projects: a.projects } : {}),
    };
    markWaiting(a, true);
  }
  const joined = joinVoices(d.speakers, fresh, h.lines);
  const told = byName(d);
  const before = { summary: told.summary, outcome: told.outcome, decisions: told.decisions, todos: told.todos.filter((t) => t.keep).map((t) => t.text) };
  // The words: a draft's earlier ones, by its voices as they are now, and the new; an approved part's are long gone.
  const had = existsSync(file(earlierId)) ? readWords(earlierId) : null;
  const earlierLines = had ? wordsNow(d, had).map(({ speaker, text }) => ({ speaker, text })) : [];
  saveWords(d.id, { lines: [...earlierLines, ...joined.lines], before: had ? had.before : before, keep: had ? had.keep : d.todos.map((t) => t.key), left: [] });
  d.speakers = joined.speakers;
  // Gathered to a count before the break: the new part's voices too (from here, as heard is this joining).
  d.heard = undefined;
  d.grouped = undefined;
  if (d.room) { const n = d.room; d.room = undefined; regroup(d, n); } else guessRoom(d);
  d.parts = [...(d.parts ?? [{ from: d.from, to: d.to }]), { from: h.from, to: h.to }];
  d.to = Math.max(d.to, h.to);
  if (h.lost) d.lost = Math.round((d.lost ?? 0) + h.lost);
  if (h.projects?.length) d.projects = [...new Set([...(d.projects ?? cardProjects(d)), ...h.projects])];
  const page = ofPage(h);
  Object.assign(d, page, { ...(d.notes && page.notes ? { notes: `${d.notes.trimEnd()}\n\n${page.notes}` } : {}), here: [...new Set([...(d.here ?? []), ...(h.here ?? [])])],
    ...(d.agenda || h.agenda ? { agenda: laterAgenda(d.agenda, h.agenda) } : {}) });
  d.state = "distilling";
  d.error = undefined;
  save(d);
  void distill(d.id, joined.lines.map((l) => ({ speaker: d.grouped?.[l.speaker] ?? l.speaker, text: l.text })), before);
  return shown(d);
}

/**
 * The summary as it is kept and edited, one text: what it came to, then each subject by its name, then what was planned
 * and not heard — less what you marked done or skipped on the meeting page, or Morgan heard come up — and what you skipped.
 */
function bySubject(got: Record<string, unknown>, agenda: AgendaMark[] = []): string {
  const topics = (Array.isArray(got.topics) ? got.topics as { title?: unknown; said?: unknown }[] : [])
    .map((t) => ({ title: String(t?.title ?? "").replace(/[*\n]+/g, " ").trim(), said: String(t?.said ?? "").replace(/\n{2,}/g, "\n").trim() })).filter((t) => t.title && t.said);
  return [String(got.summary ?? "").trim(), ...topics.map((t) => `**${t.title}:** ${t.said}`), ...agendaLines(notReachedOf(got), agenda)].filter(Boolean).join("\n\n");
}
const notReachedOf = (got: Record<string, unknown>) => (Array.isArray(got.notReached) ? got.notReached : []).map((x) => String(x).trim()).filter(Boolean);
const NOT_HEARD = "**On the agenda, not heard:** ", SKIPPED = "**Skipped:** ";
/** The summary's lines of the agenda: what Morgan did not hear, less what is marked; then what was skipped. */
function agendaLines(notReached: string[], agenda: AgendaMark[] = []): string[] {
  const settled = new Set(agenda.filter((x) => x.mark !== "open").map((x) => x.item.toLowerCase()));
  const skipped = agenda.filter((x) => x.mark === "skipped").map((x) => x.item);
  const missed = notReached.filter((x) => !settled.has(x.toLowerCase()));
  return [...(missed.length ? [NOT_HEARD + missed.join("; ")] : []), ...(skipped.length ? [SKIPPED + skipped.join("; ")] : [])];
}
/** A mark changed in review: the summary's agenda lines made again, whatever else in it you have written kept as it is. */
function restateAgenda(d: Draft): void {
  const rest = d.summary.split(/\n{2,}/).filter((x) => !x.startsWith(NOT_HEARD) && !x.startsWith(SKIPPED));
  d.summary = [...rest, ...agendaLines(d.notReached ?? [], d.agenda)].filter((x) => x.trim()).join("\n\n");
}

/** One time of a meeting that repeats: the calendar says so, or its card does. */
function inSeries(e: EventRef | undefined): boolean {
  if (!e) return false;
  if (e.series) return true;
  try { return Boolean(e.entity) && getEntity(e.entity!)["talaris:recurring"] === true; } catch { return false; }
}

/** The projects the chosen event's card is in already: the meeting's, unless you say otherwise. */
const cardProjects = (d: Draft): string[] => eventProjects(d.event >= 0 ? d.candidates[d.event]?.entity : undefined);
/** The projects an event's card is in. */
export function eventProjects(id: string | undefined): string[] {
  if (!id) return [];
  try {
    const o = getEntity(id), key = typeFor("event")?.profiles?.event?.project;
    return typeof key === "string" ? [o.properties[key]].flat().filter((x): x is string => typeof x === "string" && personName(x) !== "") : [];
  } catch { return []; }
}

/**
 * The projects a meeting may be about, the surest first, each with what says so: what Morgan, having read it, says it
 * concerns (heymorgan 1.27; an older one says nothing); a project a todo of it was said to be for; one whose whole name
 * is in the meeting's title or its summary. At most four, and only offered.
 */
function projectIdeas(d: Draft, projects: { id: string; title: string }[], concerns: unknown): ProjectIdea[] {
  const out = new Map<string, string>();
  const add = (id: string | undefined, why: string) => { if (id && !out.has(id)) out.set(id, why); };
  for (const c of Array.isArray(concerns) ? concerns as { project?: unknown; why?: unknown }[] : []) {
    add(projects.find((p) => p.title === String(c?.project ?? ""))?.id, String(c?.why ?? "").replace(/\s+/g, " ").trim().slice(0, 160) || "Morgan heard it come up");
  }
  for (const t of d.todos) if (t.project) add(projects.find((p) => p.id === t.project)?.id, `A todo is for it: ${asNames(t.text, voiceNames(d.speakers)).slice(0, 80)}`);
  const title = d.candidates[d.event]?.title ?? d.title;
  // A name of one short word is as likely the word ("Budget" is looked for in the title only).
  const says = (text: string, name: string) => new RegExp(`(?<![\\p{L}\\p{N}])${esc(name)}(?![\\p{L}\\p{N}])`, "iu").test(text);
  for (const p of projects) {
    if (p.title.trim().length < 4) continue;
    if (says(title, p.title)) add(p.id, "It is in the meeting's name");
    else if (/\s/.test(p.title.trim()) && says(d.summary, p.title)) add(p.id, "It is named in the summary");
  }
  return [...out].slice(0, 4).map(([id, why]) => ({ id, why }));
}

async function distill(id: string, lines: Heard["lines"], before: Before | null, again?: { guidance: string; keep: string[] }): Promise<void> {
  let d = read(id);
  const nameOf = voiceNames(d.speakers), readAs = voicesKey(d);
  // What the calendar and Talaris know of the meeting: what it was to be about, and who was to be there.
  const event = d.candidates[d.event], key = meetingKey(d);
  const about = event ? await aboutMeeting({ ...event, source: event.source ?? "" }).catch(() => null) : null;
  const projects = taskProjects().filter((p) => !p.archived);
  const asked = {
    lines: lines.map((l) => ({ who: nameOf.get(l.speaker) ?? l.speaker, text: String(l.text) })),
    title: d.candidates[d.event]?.title ?? (d.continues ? d.title : ""),
    people: [...new Set([...(about?.invited ?? []), ...listPeople().map((p) => spokenName(p.title))])].filter(Boolean).slice(0, 80),
    projects: projects.map((p) => p.title),
    // What each is, where its card says: for telling which the meeting is about (heymorgan 1.27).
    projectsAbout: projects.filter((p) => p.description?.trim()).map((p) => ({ title: p.title, about: p.description!.replace(/\s+/g, " ").trim().slice(0, 300) })),
    today: localDate(new Date(d.from)),
    ...(before ? { before } : {}),
    ...(again?.guidance ? { guidance: again.guidance } : {}),
    ...(about ? { about: { when: about.when, where: about.where, organizer: about.organizer,
      // Not there, as you said: left out of who was invited, and who came besides put in.
      invited: [...new Set([...about.invited.filter((n) => !(d.away ?? []).some((id) => personName(id) === n)), ...(d.here ?? []).map(personName)])].filter(Boolean), text: about.text } } : {}),
    ...(d.notes?.trim() ? { notes: d.notes.slice(0, 20_000) } : {}),
  };
  const got = await morganCommand(`distill ${JSON.stringify(asked)}`, 330_000);
  try { d = read(id); } catch { return; } // discarded meanwhile
  if (!got || got.ok !== true) {
    d.state = "failed";
    d.error = String(got?.error ?? "Morgan could not be reached");
    // Held to be tried again, in memory: by itself a while, or by hand.
    const had = heldWords.get(id);
    const until = had?.until ?? Date.now() + RETRY_FOR_MS;
    if (had?.timer) clearTimeout(had.timer);
    const timer = Date.now() < until ? setTimeout(() => { void retryListening(id).catch(() => {}); }, RETRY_EVERY_MS) : undefined;
    timer?.unref?.();
    heldWords.set(id, { lines, before, until, ...(timer ? { timer } : {}) });
    d.canRetry = true;
  } else {
    const had = heldWords.get(id);
    if (had?.timer) clearTimeout(had.timer);
    heldWords.delete(id);
    d.canRetry = false;
    d.error = undefined;
    const byTitle = new Map(projects.map((p) => [p.title, p.id]));
    d.state = "ready";
    d.summary = bySubject(got, d.agenda);
    d.notReached = notReachedOf(got);
    // A Morgan older than 1.17 knew nothing of it: not said to have been used.
    d.used = Array.isArray(got.topics) ? about?.used ?? [] : [];
    d.readWith = Array.isArray(got.topics) ? key : "";
    d.outcome = String(got.outcome ?? "");
    d.decisions = (got.decisions as unknown[] ?? []).map(String);
    const fresh = ((got.todos as Record<string, unknown>[]) ?? []).map((t, i) => ({
      key: `t${Date.now()}${i}`, text: String(t.text ?? ""), who: String(t.who ?? ""), project: byTitle.get(String(t.project ?? "")) ?? "", due: String(t.due ?? ""), keep: true,
    }));
    // Each new one beside the open tasks it may already be.
    await matchTasks(fresh, new Set(d.todos.map((t) => t.task).filter((x): x is string => Boolean(x))));
    d.matched = MATCHING;
    // A continuation: the earlier part's todos as they were (and as reviewed), the new ones after them.
    // Distilled again: the todos carried from an approved earlier part kept, the rest made anew.
    d.todos = again ? [...d.todos.filter((t) => again.keep.includes(t.key) || (t.task && !t.chosen)), ...fresh] : before ? [...d.todos, ...fresh] : fresh;
    d.readAs = readAs;
    labelled(d, nameOf);
    d.projects ??= cardProjects(d);
    d.ideas = projectIdeas(d, projects, got.concerns);
  }
  save(d);
}

/** Distilling tried again, with the words held for it; gone (the core restarted) is said so. */
export async function retryListening(id: string) {
  const d = read(id);
  const sealed = readWords(id);
  const held = heldWords.get(id);
  if (!held && sealed && d.state !== "distilling") {
    // Kept sealed beside the draft: the whole of the words, distilled again, the todos carried from an approved part kept.
    d.state = "distilling";
    save(d);
    void distill(id, wordsNow(d, sealed).map(({ speaker, text }) => ({ speaker, text })), sealed.before, { guidance: "", keep: sealed.keep });
    return shown(d);
  }
  if (!held) {
    d.canRetry = false;
    d.error = "The words are gone (Talaris restarted), so it cannot be tried again. Discard it, or approve what is here.";
    save(d);
    return shown(d);
  }
  if (d.state === "distilling") return shown(d);
  d.state = "distilling";
  save(d);
  void distill(id, held.lines, held.before);
  return shown(d);
}

/** Distilled again knowing the meeting now chosen for it, its notes made anew from the sealed words. */
export function rereadListening(id: string) {
  const d = read(id);
  if (d.state !== "ready") throw new Conflict(d.state === "distilling" ? "it is still being distilled" : "there is nothing to read again");
  const words = readWords(id);
  if (!words) throw new Conflict("the words are gone, so it cannot be read again");
  d.state = "distilling";
  save(d);
  void distill(id, wordsNow(d, words).map(({ speaker, text }) => ({ speaker, text })), words.before, { guidance: "", keep: words.keep });
  return shown(d);
}

// ------------------------------------------------------------ told to Morgan, in review

/** Who Morgan said a voice is, as the draft says it: you, a card of that name, or someone new by it; "" not known. */
function personSaid(said: string): string {
  const name = said.trim();
  if (!name) return "";
  if (/^(you|me|myself)$/i.test(name)) return "me";
  const there = listPeople().find((p) => spokenName(p.title).toLowerCase() === spokenName(name).toLowerCase());
  return there?.id ?? NEW + name.slice(0, 120);
}

/**
 * The draft changed at your word, by Morgan (heymorgan's `revise`): who was there and who each voice is, what to
 * ignore, what to drop or reword — read with the words, which Morgan never gives back. What must be read again from
 * the words (a stretch left out) is distilled again, with what you said. Answers the draft, Morgan's line among its
 * `chat`.
 */
export async function reviseListening(id: string, said: string) {
  const asked = String(said ?? "").trim().slice(0, 2000);
  if (!asked) throw new Conflict("say what to change");
  let d = read(id);
  if (d.state !== "ready") throw new Conflict(d.state === "distilling" ? "it is still being distilled" : "there is nothing to change yet");
  const words = readWords(id);
  const read0 = byName(d), asked0 = voiceNames(d.speakers);
  const got = await morganCommand(`revise ${JSON.stringify({
    instruction: asked,
    draft: { title: d.title, summary: read0.summary, outcome: read0.outcome, decisions: read0.decisions, room: d.room ?? 0,
      todos: read0.todos.map((t) => ({ key: t.key, text: t.text, who: t.who, keep: t.keep })),
      speakers: d.speakers.map((s) => ({ label: s.label, channel: s.channel, seconds: s.seconds, is: s.person ? personName(s.person) : "", sample: s.sample ?? "" })) },
    lines: words ? wordsNow(d, words).map((l) => ({ n: l.n, who: l.speaker, text: l.text })) : [],
    people: listPeople().map((p) => p.title).filter(Boolean).slice(0, 200),
  })}`, 330_000);
  if (!got || got.ok !== true) throw new Conflict(String(got?.error ?? "Morgan could not be reached"));
  d = read(id); // changed meanwhile, in review
  if (d.state !== "ready") throw new Conflict("it changed while Morgan was reading it; say it again");
  let reply = String(got.reply ?? "").trim().slice(0, 400);
  const title = String(got.title ?? "").trim();
  if (title) d.title = title.slice(0, 200);
  if (got.content === "edit") {
    d.summary = String(got.summary ?? read0.summary);
    d.outcome = String(got.outcome ?? read0.outcome);
    if (Array.isArray(got.decisions)) d.decisions = (got.decisions as unknown[]).map(String).filter((x) => x.trim());
    const fresh: Todo[] = [];
    for (const [i, t] of ((got.todos as Record<string, unknown>[] | undefined) ?? []).entries()) {
      const was = d.todos.find((x) => x.key === String(t.key ?? ""));
      // A task already made stays what it is: changed in Tasks, not here.
      if (was?.task && !was.chosen) continue;
      if (was) { Object.assign(was, { text: String(t.text ?? was.text), who: String(t.who ?? was.who), keep: t.keep !== false }); continue; }
      if (String(t.text ?? "").trim() && t.keep !== false) fresh.push({ key: `r${Date.now()}${i}`, text: String(t.text).trim(), who: String(t.who ?? ""), project: "", due: "", keep: true });
    }
    if (fresh.length) await matchTasks(fresh, new Set(d.todos.map((t) => t.task).filter((x): x is string => Boolean(x))));
    d.todos.push(...fresh);
    labelled(d, asked0);
  }
  // How many were in the room, then who each voice is: a voice named that was gathered names its group, if no one has.
  const room = Math.round(Number(got.room) || 0);
  if (room > 0) { d.roomSaid = true; d.roomFrom = undefined; }
  if (room > 0 && room !== (d.room ?? 0)) regroup(d, Math.min(40, room));
  const named: string[] = [];
  for (const { label, person } of (got.speakers as { label: string; person: string }[] | undefined) ?? []) {
    const who = personSaid(String(person ?? ""));
    if (who && who !== "me") named.push(who);
    const head = d.speakers.find((s) => s.label === label);
    const s = head ?? d.speakers.find((x) => x.label === d.grouped?.[label]);
    // Its group named already, by you (a guess by voice gives way): left so.
    if (!s || (!head && s.person && !s.matched)) continue;
    s.person = who;
    s.matched = false;
  }
  // Named but not placed (its voice gathered into another's), with one voice left no one's: that one.
  const unplaced = [...new Set(named)].filter((p) => !d.speakers.some((s) => s.person === p));
  const open = d.speakers.filter((s) => !s.person);
  if (unplaced.length === 1 && open.length === 1) { open[0]!.person = unplaced[0]!; open[0]!.matched = false; }
  // The lines to ignore, kept with the words, so a later reading leaves them out too.
  if (words) {
    const leave = new Set(words.left);
    for (const r of (got.leaveOut as { from: number; to: number }[] | undefined) ?? []) {
      for (let n = Math.max(0, r.from); n <= Math.min(words.lines.length - 1, r.to); n++) leave.add(n);
    }
    words.left = [...leave].sort((a, b) => a - b);
    saveWords(id, words);
  }
  // Named in the text as they are now said to be: by their voices too.
  labelled(d);
  const redo = got.content === "redo" || (words && words.left.length && Array.isArray(got.leaveOut) && (got.leaveOut as unknown[]).length);
  if (redo && !words) reply = `${reply} The words are gone, so it could not be read again.`.trim();
  d.chat = [...(d.chat ?? []), { said: asked, reply: reply || "Done.", at: Date.now() }].slice(-30);
  if (redo && words) {
    d.state = "distilling";
    save(d);
    void distill(id, wordsNow(d, words).map(({ speaker, text }) => ({ speaker, text })), words.before, { guidance: asked, keep: words.keep });
    return shown(d);
  }
  save(d);
  return shown(d);
}

// ------------------------------------------------------------ todos that may be tasks already

const STOP = new Set(("a an and the to of for on in at by with from about into over up out it its is be are was were this that these those "
  + "i you we he she they me my our your their them us do does did get go make send set see check follow ask need needs will would should "
  + "can could re re: up-to-date next new").split(" "));
const wordsOf = (text: string) => new Set(text.toLowerCase().replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").split(/[^a-z0-9]+/)
  .filter((w) => w.length > 2 && !STOP.has(w)).map((w) => w.replace(/(ing|ed|es|s)$/, "")));

/** How alike in meaning (the meaning model's, `likeness`) a todo and a task must be to be offered: the same work said
 * two ways came to 0.87 on real ones, an unrelated task of the same kind of work about 0.6–0.75. */
const SAME_WORK = 0.82;
/** How the matching is done now: a draft matched by an older way is matched again when it is reviewed. */
export const MATCHING = 2;

/**
 * Each todo beside the open tasks it may be — all of them, not a page of them: by meaning where the meaning model is
 * set and in reach, and by the words they share (stemmed a little, the common ones left out), as much of the shorter
 * as the longer. At most three, the likeliest first. Only offered: taken if you choose.
 */
async function matchTasks(todos: Todo[], skip: Set<string>): Promise<void> {
  let open: { id: string; title: string; due?: string }[] = [];
  try { open = findTasks({ status: "open", limit: 100_000 }) as never; } catch { return; }
  const bag = open.filter((t) => !skip.has(t.id)).map((t) => ({ ...t, words: wordsOf(String(t.title ?? "")) })).filter((t) => t.words.size);
  const asked = todos.filter((t) => !t.task && t.text.trim());
  const meant = asked.length && bag.length ? await likeness(asked.map((t) => t.text), bag.map((t) => String(t.title))) : null;
  asked.forEach((todo, i) => {
    const mine = wordsOf(todo.text);
    const scored = bag.map((t, j) => {
      let shared = 0;
      for (const w of mine) if (t.words.has(w)) shared += 1;
      const words = mine.size ? shared / Math.min(mine.size, t.words.size) * (shared >= 2 ? 1 : 0.6) * Math.sqrt(shared / Math.max(mine.size, t.words.size)) : 0;
      const sense = meant?.[i]?.[j] ?? 0;
      // Either way, one scale: by meaning, how far past the line; by words, as it was.
      return { t, score: Math.max(words >= 0.4 ? words : 0, sense >= SAME_WORK ? 0.4 + (sense - SAME_WORK) * 3 : 0) };
    }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 3);
    delete todo.matches;
    if (scored.length) todo.matches = scored.map(({ t, score }) => ({ id: t.id, title: String(t.title ?? ""), due: String(t.due ?? ""), score: Number(Math.min(1, score).toFixed(2)) }));
  });
}

/** A draft's todos matched again to the open tasks (a draft matched before the matching was what it is now). */
export async function rematchListening(id: string) {
  const d = read(id);
  if (d.state !== "ready") return shown(d);
  const todos = d.todos.map((t) => ({ ...t }));
  await matchTasks(todos, new Set(d.todos.map((t) => t.task).filter((x): x is string => Boolean(x))));
  // Changed meanwhile in review: kept, with the matches set beside each todo still there.
  const now = read(id);
  const by = new Map(todos.map((t) => [t.key, t.matches]));
  now.todos = now.todos.map((t) => { const m = by.get(t.key); const { matches: _m, ...rest } = t; return t.task && !t.chosen ? t : m ? { ...rest, matches: m } : rest; });
  now.matched = MATCHING;
  save(now);
  return shown(now);
}

/** A draft's lines changed in review: what it says, who each voice is, which event, what to keep. */
export function editListening(id: string, p: Partial<Pick<Draft, "projects" | "title" | "summary" | "outcome" | "decisions" | "todos" | "event" | "makeEvent" | "notes">> & { people?: Record<string, string>; room?: number;
  agenda?: { item: string; mark: AgendaMark["mark"] } }) {
  const d = read(id);
  if (typeof p.title === "string") d.title = p.title.slice(0, 200);
  if (typeof p.notes === "string") d.notes = p.notes;
  if (typeof p.summary === "string") d.summary = p.summary;
  // An agenda item marked again: done, skipped, heard come up, or not marked.
  if (p.agenda && ["done", "skipped", "heard", "open"].includes(p.agenda.mark)) {
    const item = String(p.agenda.item ?? "").trim(), x = d.agenda?.find((y) => y.item === item);
    if (x) { x.mark = p.agenda.mark; restateAgenda(d); }
  }
  if (Array.isArray(p.projects)) { const have = new Set(taskProjects().map((x) => x.id)); d.projects = [...new Set(p.projects.map(String))].filter((x) => have.has(x)); }
  if (typeof p.outcome === "string") d.outcome = p.outcome;
  if (Array.isArray(p.decisions)) d.decisions = p.decisions.map(String).filter((x) => x.trim());
  if (Array.isArray(p.todos)) {
    // Made before (an approved earlier part's): fixed. Chosen as an open task in this review: still yours to change.
    const made = new Map(d.todos.filter((t) => t.task && !t.chosen).map((t) => [t.key, t]));
    d.todos = p.todos.map((t, i) => {
      const key = String(t.key || `n${i}`);
      // A task already made stays what it is: changed in Tasks, not here.
      const had = made.get(key);
      if (had) return had;
      const was = d.todos.find((x) => x.key === key);
      // One of the open tasks it was offered as, chosen: that task, not a new one.
      const chosen = typeof t.task === "string" && was?.matches?.some((m) => m.id === t.task) ? t.task : undefined;
      return { key, text: String(t.text ?? ""), who: String(t.who ?? ""), project: String(t.project ?? ""),
        due: /^\d{4}-\d\d-\d\d$/.test(String(t.due ?? "")) ? String(t.due) : "",
        ...(/^\d{4}-\d\d-\d\d$/.test(String(t.available ?? "")) ? { available: String(t.available) } : {}), keep: t.keep !== false,
        ...(was?.matches ? { matches: was.matches } : {}), ...(chosen ? { task: chosen, chosen: true } : {}) };
    });
    for (const t of made.values()) if (!d.todos.includes(t)) d.todos.unshift(t);
  }
  // What was written by name, kept by voice: before who each voice is changes, and what was written with it.
  labelled(d);
  const was = d.event, hadCard = cardProjects(d);
  if (typeof p.event === "number") d.event = p.event >= 0 && p.event < d.candidates.length ? p.event : -1;
  // Another event: its card's projects in place of the last one's, what you chose besides kept.
  if (d.event !== was) d.projects = [...new Set([...(d.projects ?? []).filter((x) => !hadCard.includes(x)), ...cardProjects(d)])];
  if (typeof p.makeEvent === "boolean") d.makeEvent = p.makeEvent;
  for (const [label, person] of Object.entries(p.people ?? {})) {
    const s = d.speakers.find((x) => x.label === label);
    if (!s) continue;
    // Someone new: by their name, trimmed; no name, no one.
    const said = String(person), name = said.startsWith(NEW) ? said.slice(NEW.length).trim().slice(0, 120) : null;
    s.person = name === null ? said : name ? NEW + name : "";
    s.matched = false;
  }
  // How many were in the room: after who each voice is, so a voice just named carries into its group.
  if (typeof p.room === "number") { d.roomSaid = true; d.roomFrom = undefined; }
  else if (d.event !== was) guessRoom(d);
  if (typeof p.room === "number" && p.room !== (d.room ?? 0)) regroup(d, Math.max(0, Math.min(40, Math.round(p.room))));
  save(d);
  return shown(d);
}

function gone(d: Draft): void {
  rmSync(file(d.id), { force: true });
  dropWords(d.id);
  const held = heldWords.get(d.id);
  if (held?.timer) clearTimeout(held.timer);
  heldWords.delete(d.id);
  // A continuation let go: the approved meeting's section no longer says the rest waits.
  const a = d.continues ? readApproved(d.continues) : null;
  if (a) markWaiting(a, false);
}

/** Let go of; `keep`, your own notes put in the daily note all the same. */
export function discardListening(id: string, keep = false): { day: string } {
  const d = read(id);
  const e = d.event >= 0 ? d.candidates[d.event] : undefined;
  const day = keep && d.notes?.trim() ? keepNotes({ from: d.from, notes: d.notes, eventId: e ? cardFor(e) : "", title: e?.title ?? d.title }) : "";
  gone(d);
  return { day };
}

// ------------------------------------------------------------ the daily note

const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const link = (label: string, id: string) => `[${label.replace(/[[\]]/g, "")}](talaris:${id})`;
const opener = (id: string) => `<!-- talaris:listening ${safe(id)} -->`;
const CLOSER = "<!-- /talaris:listening -->";
const dayPath = (day: string) => `Daily/${day}`;
function readDay(day: string): string {
  try { return readPage(homeId(), dayPath(day)); } catch { return ""; }
}
/** A meeting's section in a daily note: where it begins and ends, or null where it is not (taken out by hand). */
function sectionAt(text: string, id: string): { start: number; end: number } | null {
  const start = text.indexOf(opener(id));
  if (start < 0) return null;
  const close = text.indexOf(CLOSER, start);
  return { start, end: close < 0 ? text.length : close + CLOSER.length };
}
/** The approved section's line saying the rest waits for review: put in, or taken out. */
function markWaiting(a: Approved, on: boolean): void {
  const text = readDay(a.day);
  const at = sectionAt(text, a.id);
  if (!at) return;
  let section = text.slice(at.start, at.end).split(`\n${WAITING_LINE}`).join("");
  if (on) {
    const head = section.indexOf("\n", section.indexOf("### "));
    section = head < 0 ? section : `${section.slice(0, head)}\n${WAITING_LINE}${section.slice(head)}`;
  }
  writePage(homeId(), dayPath(a.day), text.slice(0, at.start) + section + text.slice(at.end));
}

/** A local time as an event's start is written: `2026-12-21T09:00:00`. */
const localStamp = (ms: number) => { const t = new Date(ms); const p = (n: number) => String(n).padStart(2, "0");
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}T${p(t.getHours())}:${p(t.getMinutes())}:00`; };

/**
 * The card of the calendar's meeting: its own if it has one, else made from the calendar's event now, as opening it
 * from the calendar would (eventcard.js) — so the daily note's heading links it. "" when it can't be.
 */
export function cardFor(e: EventRef | undefined): string {
  if (!e) return "";
  if (e.entity) return e.entity;
  if (!e.calendar || !e.uid) return "";
  try {
    return mirrorEvent({ source: { kind: "eds-event", key: `${e.calendar}/${e.uid}` } as never, also: [{ kind: "ical-uid", key: e.uid } as never],
      title: e.title || "", start: localStamp(e.start), end: localStamp(e.end), allDay: false, ...(e.series ? { recurring: true } : {}) }).id;
  } catch { return ""; }
}

const MENTION = /\[@?([^\]\n]*)\]\(talaris:([A-Za-z0-9_-]+)\)/g;
/** Words with what they name by @ as plain names: for a link's label, which can't hold links of its own. */
const plainWords = (s: string) => s.replace(MENTION, (_m, label: string) => label);
/** What a todo names by @, each once, as links: said after it, beside the link to its task. */
const namedIn = (s: string) => [...new Map([...s.matchAll(MENTION)].map((m) => [m[2]!, link(`@${m[1]!.replace(/^@/, "")}`, m[2]!)])).values()];

/**
 * Your notes, put inside the meeting's section: a heading of theirs under the section's own (`###`), so the note's
 * outline still reads — the highest made `####`, the rest kept as far below it as they were.
 */
function notesInSection(notes: string): string {
  const lines = notes.trim().split("\n");
  let fence = false;
  const heads: number[] = [];
  for (const l of lines) {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    else if (!fence) { const h = /^(#{1,6})\s/.exec(l); if (h) heads.push(h[1]!.length); }
  }
  const shift = heads.length ? Math.max(0, 4 - Math.min(...heads)) : 0;
  if (!shift) return notes.trim();
  fence = false;
  return lines.map((l) => {
    if (/^\s*(```|~~~)/.test(l)) { fence = !fence; return l; }
    if (fence) return l;
    return l.replace(/^(#{1,6})(\s)/, (_m, h: string, sp: string) => `${"#".repeat(Math.min(6, h.length + shift))}${sp}`);
  }).join("\n");
}

function sectionText(id: string, x: { title: string; eventId: string; eventTitle: string; parts: { from: number; to: number }[]; people: string[]; projects?: string[];
  summary: string; outcome: string; decisions: string[]; tasks: { id: string; title: string }[]; theirs: { title: string; who: string }[]; notes?: string }): string {
  const times = x.parts.map((p) => `${clock(p.from)}–${clock(p.to)}`).join(", ");
  const head = `### ${x.eventId ? link(`@${x.eventTitle}`, x.eventId) : x.title} · ${times}`;
  const withWhom = x.people.length ? `With ${x.people.map((p) => link(`@${personName(p)}`, p)).join(", ")}. ` : "";
  // Its projects by @, as who was there: so each has this meeting among what links to it, that day's.
  const forWhat = x.projects?.length ? `For ${x.projects.map((p) => link(`@${personName(p)}`, p)).join(", ")}. ` : "";
  const parts = [opener(id), head, `${withWhom}${forWhat}*From AI listening, reviewed.*`];
  if (x.summary.trim()) parts.push(x.summary.trim());
  if (x.outcome.trim()) parts.push(`**Where it stands:** ${x.outcome.trim()}`);
  if (x.notes?.trim()) parts.push(`**My notes**\n\n${notesInSection(x.notes)}`);
  if (x.decisions.length) parts.push(`**Decided**\n${x.decisions.map((d) => `- ${d}`).join("\n")}`);
  const todo = [...x.tasks.map((t) => `- ${link(plainWords(t.title), t.id)}${namedIn(t.title).length ? ` — ${namedIn(t.title).join(", ")}` : ""}`), ...x.theirs.map((t) => `- ${t.title}${t.who ? ` — ${t.who}` : ""}`)];
  if (todo.length) parts.push(`**To do**\n${todo.join("\n")}`);
  parts.push(CLOSER);
  return parts.join("\n\n");
}

/**
 * The event's card put in the meeting's projects, beside any it is in. Not a series' (`inSeries`): that has one card
 * for every time it meets, and one meeting being about a project does not make them all.
 */
function fileEvent(id: string, projects: string[]): void {
  const key = typeFor("event")?.profiles?.event?.project;
  if (!id || !projects.length || typeof key !== "string") return;
  try {
    const o = getEntity(id);
    const had = [o.properties[key]].flat().filter((x): x is string => typeof x === "string");
    const all = [...new Set([...had, ...projects])];
    if (all.length > had.length) updateEntity(id, { properties: { [key]: all } } as never);
  } catch { /* the event gone meanwhile */ }
}

/** Who was at a meeting and not on its invitation: tied to its event by this. */
const ATTENDED = "attended";
/**
 * Who was there, tied to the event itself: those its card does not already name. An edge, not its invitees, which are
 * the calendar's and are read from it again; so the event, and all that is reached through it (a project's Glance),
 * knows who came, not only the daily note. Which meeting each came to is kept with where
 * its notes are (`talaris:meetings`' `there`), a series' event being every time's. Answers how many were tied.
 */
function tieAttended(event: string, people: string[], section: string): number {
  let n = 0;
  try {
    const o = getEntity(event), p = typeFor("event")?.profiles?.event;
    const named = new Set([p?.attendees, p?.organizer].flatMap((k) => (typeof k === "string" ? [o.properties[k]].flat() : [])));
    const had = new Set(relationsFrom(event).filter((r) => r.type === ATTENDED).map((r) => r.to));
    const there = [...new Set(people)].filter((who) => who !== "me" && !named.has(who));
    const kept = (o as unknown as Record<string, unknown>)["talaris:meetings"];
    if (Array.isArray(kept) && kept.some((x) => x?.id === section && JSON.stringify(x.there ?? []) !== JSON.stringify(there)))
      updateEntity(event, { "talaris:meetings": kept.map((x) => (x?.id === section ? { ...x, there } : x)) } as never);
    for (const who of there) {
      if (had.has(who)) continue;
      try { tie({ from: event, to: who, type: ATTENDED }); n++; } catch { /* their card gone */ }
    }
  } catch { /* the event gone */ }
  return n;
}
/** The same for meetings approved before (2026-12-30), from who their daily notes' sections say was there. */
export function tieAttendedBefore(): { meetings: number; tied: number } {
  let meetings = 0, tied = 0;
  for (const day of listenedDays()) {
    for (const m of readDay(day).matchAll(/<!-- talaris:listening (\S+) -->\s*### \[@[^\]\n]*\]\(talaris:([A-Za-z0-9_-]+)\)[^\n]*\n+([^\n]*\*From AI listening[^\n]*)/g)) {
      const who = /^With (.*?\))\. /.exec(m[3]!);
      if (!who) continue;
      meetings++;
      tied += tieAttended(m[2]!, [...who[1]!.matchAll(/\(talaris:([A-Za-z0-9_-]+)\)/g)].map((x) => x[1]!), m[1]!);
    }
  }
  return { meetings, tied };
}

/** Someone named who had no card: one made, or the one of that exact name, if made since. */
export function makePerson(name: string): string {
  const there = listPeople().find((p) => p.title.trim().toLowerCase() === name.toLowerCase());
  return there?.id ?? createEntity({ role: "person", slots: { title: name } }).id;
}

/** Your notes from a meeting, put in that day's daily note as you wrote them, under a heading of their own. Answers the day. */
export function keepNotes(x: { from: number; notes: string; eventId: string; title: string; day?: string }): string {
  const day = x.day ?? localDate(new Date(x.from));
  const text = readDay(day).replace(/\s+$/, "");
  const block = `### My notes · ${x.eventId ? link(`@${x.title}`, x.eventId) : x.title} · ${clock(x.from)}\n\n${x.notes.trim()}`;
  writePage(homeId(), dayPath(day), `${text ? `${text}\n\n` : ""}${block}\n`);
  return day;
}

/**
 * Approved: the event (found, or made), the tasks, the voices kept on their cards, and the section written into
 * that day's daily note — or, for a continuation, the approved meeting's section rewritten. The draft is then gone,
 * and what the section says remembered a while, to be continued after a break.
 */
export function approveListening(id: string) {
  const d = read(id);
  if (d.state !== "ready") throw new Conflict(d.state === "distilling" ? "it is still being distilled" : "there is nothing to approve");
  const earlier = d.continues ? readApproved(d.continues) : null;
  const day = earlier?.day ?? localDate(new Date(d.from));
  // The event.
  // A calendar's meeting with no card yet gets one, as opening it would: the heading links it.
  let eventId = d.event >= 0 ? cardFor(d.candidates[d.event]) : "";
  let eventTitle = d.event >= 0 ? d.candidates[d.event]?.title ?? d.title : d.title;
  if (d.event < 0 && d.makeEvent) {
    const at = (ms: number) => { const t = new Date(ms); const p = (n: number) => String(n).padStart(2, "0");
      return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}T${p(t.getHours())}:${p(t.getMinutes())}:00`; };
    const made = createEntity({ role: "event", slots: { title: d.title || "Meeting", start: at(d.from), end: at(d.to) }, properties: { allDay: false }, "talaris:calendar": "talaris" } as never);
    eventId = made.id;
    eventTitle = d.title || "Meeting";
  }
  // Someone named who had no card: one made now (or the one of that exact name, if made since), each name once.
  const made = new Map<string, string>();
  for (const s of d.speakers) {
    if (!s.person.startsWith(NEW)) continue;
    const name = s.person.slice(NEW.length);
    const key = name.toLowerCase();
    if (!made.has(key)) made.set(key, makePerson(name));
    s.person = made.get(key)!;
  }
  // Who: everyone named, by card; their voices kept.
  const people: string[] = [];
  for (const s of d.speakers) {
    if (!s.person) continue;
    if (s.person !== "me" && !people.includes(s.person)) people.push(s.person);
    if (s.vector?.length && (!s.matched || (s.score ?? 0) >= SURE)) keepVoice(s.person, s.vector);
  }
  // There, as you said on the meeting page, though not heard by name.
  for (const who of d.here ?? []) {
    const id = who.startsWith(NEW) ? made.get(who.slice(NEW.length).toLowerCase()) ?? makePerson(who.slice(NEW.length)) : who;
    if (id !== "me" && personName(id) && !people.includes(id)) people.push(id);
  }
  const nameFor = voiceNames(d.speakers);
  const named = (text: string) => asNames(text, nameFor);
  // Whose a todo is: a voice (by its label, or by the name it was given), or whoever the meeting said.
  const speakerFor = (who: string) => { const w = spokenName(who).toLowerCase();
    return w ? d.speakers.find((s) => s.label.toLowerCase() === w || (s.person && personName(s.person).toLowerCase() === w)) : undefined; };
  const isMine = (who: string) => !who.trim() || /^(you|me)$/i.test(who.trim()) || speakerFor(who)?.person === "me";
  const whoSaid = (who: string) => { const s = speakerFor(who);
    if (s) return s.person && s.person !== "me" ? link(`@${personName(s.person)}`, s.person) : s.label;
    // Someone not heard, or not known by voice: their card, by that exact name.
    const card = who.trim() ? listPeople().filter((p) => spokenName(p.title).toLowerCase() === spokenName(who).toLowerCase()) : [];
    return card.length === 1 ? link(`@${spokenName(card[0]!.title)}`, card[0]!.id) : who.trim(); };
  // The tasks: those made already kept as they are; yours (or no one's) made, into your tasks; someone else's in the note only.
  const tasks: { id: string; title: string; who: string }[] = [];
  const theirs: { title: string; who: string }[] = [];
  for (const t of d.todos) {
    if (t.task) {
      if (t.chosen && !t.keep) continue;
      try { tasks.push({ id: t.task, title: titleOf(getEntity(t.task)), who: t.who }); } catch { /* deleted since */ }
      continue;
    }
    if (!t.keep || !t.text.trim()) continue;
    if (!isMine(t.who)) { theirs.push({ title: named(t.text.trim()), who: t.who }); continue; }
    const made = createTask({ title: named(t.text.trim()), ...(t.available ? { start: t.available } : {}), ...(t.due ? { due: t.due } : {}), ...(t.project ? { projects: [t.project] } : {}),
      ...(eventId ? { description: `From ${link(eventTitle, eventId)}.` } : {}) });
    // As written, with what it names by @: the section links those beside it (a title read back is the words alone).
    tasks.push({ id: made.id, title: named(t.text.trim()), who: t.who });
  }
  const parts = d.parts ?? [{ from: d.from, to: d.to }];
  // Nothing was heard: your notes, and nothing said to be from listening.
  if (!d.speakers.length && !earlier && ![d.summary, d.outcome, ...d.decisions].some((x) => x.trim()) && !tasks.length && !theirs.length) {
    if (d.notes?.trim()) keepNotes({ from: d.from, notes: d.notes, eventId, title: eventId ? eventTitle : d.title, day });
    gone(d);
    return { ok: true, day, event: eventId || null, tasks: 0, theirs: 0, people: people.length, meeting: "" };
  }
  const keepId = earlier?.id ?? newId("met");
  // Your notes inside the section, above what was decided; gone on after a break, after the earlier part's.
  const notes = [earlier?.notes?.trim() ?? "", d.notes?.trim() ?? ""].filter(Boolean).join("\n\n");
  const projects = (d.projects ?? []).filter((x) => personName(x));
  const section = sectionText(keepId, { title: d.title, eventId, eventTitle, parts, people, projects, summary: named(d.summary), outcome: named(d.outcome),
    decisions: d.decisions.map(named), tasks, theirs: theirs.map((t) => ({ title: t.title, who: whoSaid(t.who) })), notes });
  const text = readDay(day).replace(/\s+$/, "");
  const at = earlier ? sectionAt(text, earlier.id) : null;
  writePage(homeId(), dayPath(day), `${at ? text.slice(0, at.start) + section + text.slice(at.end) : `${text ? `${text}\n\n` : ""}${section}`}\n`);
  // Remembered, to be continued after a break.
  const kept: Approved = { id: keepId, day, approved: Date.now(), from: d.from, to: d.to, parts, title: d.title, event: eventId, eventTitle,
    summary: named(d.summary), outcome: named(d.outcome), decisions: d.decisions.map(named), tasks, theirs, ...(projects.length ? { projects } : {}), ...(notes ? { notes } : {}), speakers: d.speakers.map((s) => ({ ...s, sample: "" })) };
  put(approvedFile(keepId), APPROVED(), kept);
  // The event says where its meeting's notes are (its card opens the daily note there): kept on its entity, Talaris's
  // own, which the account never hears of; a series' entity has each occurrence's, by day.
  if (eventId) {
    try {
      const had = (getEntity(eventId) as unknown as Record<string, unknown>)["talaris:meetings"];
      const list = (Array.isArray(had) ? had as { id: string }[] : []).filter((x) => x?.id !== keepId);
      updateEntity(eventId, { "talaris:meetings": [...list, { id: keepId, day, at: d.from, project: homeId(), where: dayPath(day) }].slice(-200) } as never);
    } catch { /* the event gone meanwhile */ }
    tieAttended(eventId, people, keepId);
  }
  // One time of a meeting that repeats: its card is every time's, so it is left as it is, and the section says it.
  if (!(d.event >= 0 && inSeries(d.candidates[d.event]))) fileEvent(eventId, projects);
  // Morgan keeps it too (heymorgan 1.25), to bring back when talk turns to it: by the id the daily note's section has,
  // so a meeting gone on with after a break is kept again in its place.
  const plain = (x: string) => x.replace(/\[@?([^\]]*)\]\([^)]*\)/g, "$1").trim();
  const forMorgan = [projects.length ? `For the project${projects.length === 1 ? "" : "s"}: ${projects.map(personName).join(", ")}` : "", plain(kept.summary), kept.outcome.trim() ? `Where it stands: ${plain(kept.outcome)}` : "",
    kept.decisions.length ? `Decided:\n${kept.decisions.map((x) => `- ${plain(x)}`).join("\n")}` : "",
    tasks.length || theirs.length ? `To do:\n${[...tasks.map((x) => `- ${plain(x.title)} (the user's)`), ...theirs.map((x) => `- ${plain(x.title)}${x.who ? ` (${plain(whoSaid(x.who))})` : ""}`)].join("\n")}` : ""]
    .filter(Boolean).join("\n\n");
  if (forMorgan) tellMorgan({ op: "keep", id: keepId, at: d.from, title: eventId ? eventTitle : d.title, people: people.map(personName).filter(Boolean), text: forMorgan });
  rmSync(file(id), { force: true });
  dropWords(id);
  heldWords.delete(id);
  return { ok: true, day, event: eventId || null, tasks: tasks.length, theirs: theirs.length, people: people.length, meeting: keepId };
}

/**
 * Meetings for Morgan to keep (heymorgan 1.25, `meeting`'s `keep`), sent as they are approved: one Morgan could not take
 * then (not reached, its memory held) is held here, sealed, and sent again a while later, the oldest first. A Morgan
 * older than 1.25 answers without the id: held, and tried again only every few hours, as that one runs a model for it.
 */
const FOR_MORGAN = () => join(DIR(), "for-morgan");
type ForMorgan = { op: "keep"; id: string; at: number; title: string; people: string[]; text: string };
let telling: Promise<void> | null = null;
let tooOldUntil = 0;
export function tellMorgan(x: ForMorgan): Promise<void> {
  put(join(FOR_MORGAN(), `${safe(x.id)}.sealed`), FOR_MORGAN(), x);
  return tellHeld(true);
}
export function tellHeld(now = false): Promise<void> {
  if (telling) return telling;
  if (!now && Date.now() < tooOldUntil) return Promise.resolve();
  telling = (async () => {
    const dir = FOR_MORGAN();
    const held = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".sealed")).map((f) => join(dir, f)).sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs) : [];
    for (const path of held) {
      let x: ForMorgan;
      try { x = take<ForMorgan>(path); } catch { rmSync(path, { force: true }); continue; }
      const got = await morganCommand(`meeting ${JSON.stringify(x)}`, 60_000).catch(() => null);
      if (got?.ok && got.id === x.id) { rmSync(path, { force: true }); continue; }
      if (got?.ok) tooOldUntil = Date.now() + 6 * 3_600_000;
      break;
    }
  })().finally(() => { telling = null; });
  return telling;
}
setInterval(() => { void tellHeld(); }, 10 * 60_000).unref();

/**
 * Meetings approved before Morgan kept them (2026-12-15): read back out of the daily notes' sections — the title and the
 * time from the heading, who from "With …", the rest as written there, links made plain — and sent as one approved now
 * would be, by the section's id, so Morgan keeps each once however often this is run. Answers how many were found and
 * how many Morgan took.
 */
export async function backfillMorgan(): Promise<{ found: number; sent: number; held: number }> {
  const days = listenedDays();
  let found = 0;
  for (const day of days) {
    for (const x of sectionsIn(day, readDay(day))) { put(join(FOR_MORGAN(), `${safe(x.id)}.sealed`), FOR_MORGAN(), x); found++; }
  }
  const before = heldCount();
  await tellHeld(true);
  // Sent a batch at a time: what is still held after one go is tried again while Morgan keeps taking them.
  for (let last = before, now = heldCount(); now && now < last; last = now, now = heldCount()) await tellHeld(true);
  const held = heldCount();
  return { found, sent: Math.max(0, before - held), held };
}
const listenedDays = () => (pageTree(homeId()).find((n) => n.path === "Daily")?.children ?? []).map((n) => n.path.replace(/^Daily\//, "")).filter((d) => /^\d{4}-\d\d-\d\d$/.test(d));
const heldCount = () => (existsSync(FOR_MORGAN()) ? readdirSync(FOR_MORGAN()).filter((f) => f.endsWith(".sealed")).length : 0);
/** A day's meeting sections, as Morgan is sent them. */
export function sectionsIn(day: string, text: string): ForMorgan[] {
  const out: ForMorgan[] = [];
  const plain = (x: string) => x.replace(/\[@?([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*([^*]+)\*\*/g, "$1").replace(/(^|\s)\*([^*\n]+)\*/g, "$1$2").trim();
  for (const m of text.matchAll(/<!-- talaris:listening (\S+) -->([\s\S]*?)<!-- \/talaris:listening -->/g)) {
    const blocks = m[2]!.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
    const head = blocks.find((b) => b.startsWith("### "));
    if (!head) continue;
    const cut = head.lastIndexOf(" · ");
    const title = plain(head.slice(4, cut > 0 ? cut : undefined)) || "Meeting";
    const time = cut > 0 ? /(\d{1,2}):(\d\d)\s*([AP]M)?/i.exec(head.slice(cut)) : null;
    const [y, mo, d] = day.split("-").map(Number);
    const hour = time ? (Number(time[1]) % 12) + (/p/i.test(time[3] ?? "") ? 12 : 0) + (!time[3] && Number(time[1]) === 12 ? 12 : 0) : 9;
    const at = new Date(y!, mo! - 1, d!, hour, time ? Number(time[2]) : 0).getTime();
    const by = blocks.find((b) => /\*From AI listening/.test(b)) ?? "";
    const who = /^With (.*?)\.\s/.exec(by);
    const people = who ? plain(who[1]!).split(/,\s*/).filter(Boolean) : [];
    const rest = blocks.filter((b) => b !== head && b !== by && !/waits for your review/.test(b)).map(plain).filter(Boolean).join("\n\n");
    const about = /(?:^|\. )For (\[@.*?)\. \*From AI/.exec(by);
    if (rest) out.push({ op: "keep", id: m[1]!, at, title, people, text: `${about ? `For: ${plain(about[1]!)}\n\n` : ""}${rest}`.slice(0, 6000) });
  }
  return out;
}

/** For the review's pickers: people and projects. */
export function listeningChoices() {
  return {
    people: listPeople().map((p) => ({ id: p.id, name: spokenName(p.title), voice: hasVoice(p.id) })),
    projects: taskProjects().filter((p) => !p.archived).map((p) => ({ id: p.id, title: p.title })),
  };
}
