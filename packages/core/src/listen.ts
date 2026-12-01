// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * Listening (DESIGN, *Listening to a meeting*): a meeting you were in, distilled into what it came to — a summary,
 * where it was left, what was decided, and the todos — and nothing else kept.
 *
 * **What arrives** (from the surfaces' listener, listen.py, when you stop it): the words as said, each by a speaker
 * label, and each speaker's voiceprint. Here the voices are matched against the voiceprints on people's cards, the
 * meeting against the calendar, and the words handed to Morgan to distill (heymorgan's `distill`, protocol 1.15).
 * **The words are then let go**: they are never written anywhere. What is kept is the draft that came of them.
 *
 * **A draft is nobody's until you review it.** Kept sealed on this machine only, never synced, and shown nowhere but
 * the review — and the daily note's badge saying one is waiting. Each says plainly that it is unreviewed, from AI
 * listening, and may be wrong. Approved, it becomes what it is: a section of that day's daily note, with an @ link
 * to the event (found, or made) and to each person; each todo a real task, linked there; each voice you confirmed
 * saved to that person's card. Discarded, or left unreviewed for EXPIRE_DAYS, it is gone.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR, storeKey } from "./vault.js";
import { seal, unseal } from "./seal.js";
import { newId, writeAtomic } from "./store.js";
import { Conflict, NotFound } from "./projects.js";
import { bySource, createEntity, getEntity, listPeople, titleOf, updateEntity, type Entity } from "./entities.js";
import { createTask, taskProjects } from "./tasks.js";
import { viewRange } from "./calendar-view.js";
import { ownEvents } from "./own-calendar.js";
import { readPage, writePage } from "./pages.js";
import { homeId } from "./threads.js";
import { localDate } from "./localtime.js";
import { morganCommand } from "./morgan-describe.js";

const DIR = () => join(DATA_DIR, "listenings");
/** Unreviewed this long, a draft is gone. */
export const EXPIRE_DAYS = 14;
/** On a person's card: their voice, as voiceprints (TitaNet's, by Morgan's speech), the newest last. */
export const VOICE = "talaris:voice";
const KEEP_PRINTS = 8;
/** How alike a voice must be to a card's to be taken as that person's without asking; and to be offered as a guess. */
const SURE = 0.62;
const GUESS = 0.45;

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
  keep: boolean;
}
export interface EventRef {
  /** The event's entity, where it has one. */
  entity?: string;
  calendar?: string;
  uid?: string;
  title: string;
  start: number;
  end: number;
}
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
  /** The calendar's events that overlap the listening, nearest first; `event`, the one chosen ("" for none). */
  candidates: EventRef[];
  event: number;
  /** No event chosen: make one on Talaris's calendar, at the listening's times, when approved. */
  makeEvent: boolean;
}

const file = (id: string) => join(DIR(), `${id.replace(/[^A-Za-z0-9_-]/g, "")}.sealed`);
function save(d: Draft): void {
  mkdirSync(DIR(), { recursive: true, mode: 0o700 });
  writeAtomic(file(d.id), seal(storeKey(), JSON.stringify(d)));
}
function read(id: string): Draft {
  if (!existsSync(file(id))) throw new NotFound("no such listening");
  return JSON.parse(unseal(storeKey(), readFileSync(file(id))).toString("utf8")) as Draft;
}
function all(): Draft[] {
  if (!existsSync(DIR())) return [];
  const out: Draft[] = [];
  const old = Date.now() - EXPIRE_DAYS * 86_400_000;
  for (const name of readdirSync(DIR())) {
    if (!name.endsWith(".sealed")) continue;
    try {
      const d = read(name.slice(0, -7));
      if (d.made < old) { rmSync(file(d.id), { force: true }); continue; }
      out.push(d);
    } catch { /* unreadable: left for now */ }
  }
  return out.sort((a, b) => b.from - a.from);
}

/** What the review and the badge are shown: a draft without its voiceprints. */
function shown(d: Draft) {
  return { ...d, speakers: d.speakers.map(({ vector: _v, ...s }) => s), day: localDate(new Date(d.from)), unreviewed: true,
    notice: "Unreviewed. Made by AI listening, and may not be accurate." };
}

export function listListenings(day?: string) {
  const list = all().map(shown);
  return day ? list.filter((d) => d.day === day) : list;
}
export function getListening(id: string) {
  return shown(read(id));
}

// ------------------------------------------------------------ voices

const unit = (v: number[]) => { const n = Math.hypot(...v) || 1; return v.map((x) => x / n); };
const cos = (a: number[], b: number[]) => { let s = 0; for (let i = 0; i < Math.min(a.length, b.length); i++) s += a[i]! * b[i]!; return s; };
function printsOf(o: Entity): number[][] {
  const v = o[VOICE] as { vectors?: unknown } | undefined;
  return Array.isArray(v?.vectors) ? (v!.vectors as unknown[]).filter((x): x is number[] => Array.isArray(x)).map((x) => unit(x.map(Number))) : [];
}

/** The people whose voices are known, for matching. */
function knownVoices(): { id: string; prints: number[][] }[] {
  const out: { id: string; prints: number[][] }[] = [];
  for (const p of listPeople()) {
    try {
      const prints = printsOf(getEntity(p.id));
      if (prints.length) out.push({ id: p.id, prints });
    } catch { /* gone */ }
  }
  return out;
}

/** Each speaker's best match among the cards' voices: taken where sure, offered where likely, else left unknown. */
function matchVoices(speakers: Speaker[]): void {
  const known = knownVoices();
  const taken = new Set<string>();
  const pairs: { s: Speaker; id: string; score: number }[] = [];
  for (const s of speakers) {
    if (!s.vector?.length || s.person) continue;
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

/** A voice confirmed on a card: its print added there, the oldest let go past KEEP_PRINTS. */
function keepVoice(personId: string, vector: number[]): void {
  const o = getEntity(personId);
  const prints = [...printsOf(o), unit(vector)].slice(-KEEP_PRINTS);
  updateEntity(personId, { [VOICE]: { vectors: prints.map((p) => p.map((x) => Number(x.toFixed(5)))), t: Date.now() } });
}

/** A card's voice forgotten. */
export function forgetVoice(personId: string): void {
  updateEntity(personId, { [VOICE]: null });
}
export function hasVoice(personId: string): boolean {
  try { return printsOf(getEntity(personId)).length > 0; } catch { return false; }
}

// ------------------------------------------------------------ the meeting

/** The calendar's events overlapping the listening, by how much of it they cover. */
function eventsAround(from: number, to: number): EventRef[] {
  const out: (EventRef & { cover: number })[] = [];
  const items: Record<string, unknown>[] = [];
  try { items.push(...((viewRange(from - 3_600_000, to + 3_600_000) as { items?: Record<string, unknown>[] }).items ?? [])); } catch { /* none */ }
  try { items.push(...ownEvents(from - 3_600_000, to + 3_600_000)); } catch { /* none */ }
  const seen = new Set<string>();
  for (const e of items) {
    const start = Number(e.start), end = Number(e.end);
    if (e.allDay || !(end > from - 15 * 60_000 && start < to + 15 * 60_000)) continue;
    const key = `${e.uid ?? e.id ?? e.title}/${start}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const cover = Math.max(0, Math.min(end, to) - Math.max(start, from));
    const calendar = String(e.calendar ?? ""), uid = String(e.uid ?? "");
    const entity = typeof e.id === "string" && e.id.startsWith("e") ? e.id
      : calendar && uid ? bySource({ kind: "eds-event", key: `${calendar}/${uid}` } as never)?.id : undefined;
    out.push({ ...(entity ? { entity } : {}), ...(calendar ? { calendar } : {}), ...(uid ? { uid } : {}), title: String(e.title ?? "Busy"), start, end, cover });
  }
  return out.sort((a, b) => b.cover - a.cover || Math.abs(a.start - from) - Math.abs(b.start - from)).slice(0, 6).map(({ cover: _c, ...e }) => e);
}

const personName = (id: string) => { if (id === "me") return "You"; try { return titleOf(getEntity(id)); } catch { return ""; } };

export interface Heard {
  from: number;
  to: number;
  lines: { speaker: string; text: string }[];
  speakers: Speaker[];
}

/**
 * What the listener heard, when it stopped: matched, placed, and distilled. Answers at once with the draft, being
 * distilled; the words are held only until Morgan has answered, then let go.
 */
export function takeHeard(h: Heard) {
  if (!Array.isArray(h.lines) || !h.lines.length) throw new Conflict("nothing was heard");
  const speakers: Speaker[] = (h.speakers ?? []).map((s) => ({
    label: String(s.label), channel: s.channel === "call" ? "call" : "mic", seconds: Math.round(Number(s.seconds) || 0),
    person: "", sample: String(s.sample ?? "").split(/\s+/).slice(0, 14).join(" "), ...(Array.isArray(s.vector) ? { vector: s.vector.map(Number) } : {}),
  }));
  matchVoices(speakers);
  // You, on your microphone: the one who spoke most there and matched no one else.
  const mine = speakers.filter((s) => s.channel === "mic" && !s.person).sort((a, b) => b.seconds - a.seconds)[0];
  if (mine) mine.person = "me";
  const candidates = eventsAround(h.from, h.to);
  const d: Draft = {
    id: newId("lis"), state: "distilling", made: Date.now(), from: h.from, to: h.to,
    title: candidates[0]?.title ?? "Meeting", summary: "", outcome: "", decisions: [], todos: [],
    speakers, candidates, event: candidates.length ? 0 : -1, makeEvent: false,
  };
  save(d);
  void distill(d.id, h.lines, speakers);
  return shown(d);
}

async function distill(id: string, lines: Heard["lines"], speakers: Speaker[]): Promise<void> {
  const nameOf = new Map(speakers.map((s) => [s.label, s.person ? personName(s.person) || s.label : s.label]));
  const projects = taskProjects().filter((p) => !p.archived);
  let d = read(id);
  const asked = {
    lines: lines.map((l) => ({ who: nameOf.get(l.speaker) ?? l.speaker, text: String(l.text) })),
    title: d.candidates[d.event]?.title ?? "",
    people: listPeople().map((p) => p.title).filter(Boolean).slice(0, 80),
    projects: projects.map((p) => p.title),
    today: localDate(new Date(d.from)),
  };
  const got = await morganCommand(`distill ${JSON.stringify(asked)}`, 330_000);
  try { d = read(id); } catch { return; } // discarded meanwhile
  if (!got || got.ok !== true) {
    d.state = "failed";
    d.error = String(got?.error ?? "Morgan could not be asked");
  } else {
    const byTitle = new Map(projects.map((p) => [p.title, p.id]));
    d.state = "ready";
    d.summary = String(got.summary ?? "");
    d.outcome = String(got.outcome ?? "");
    d.decisions = (got.decisions as unknown[] ?? []).map(String);
    d.todos = ((got.todos as Record<string, unknown>[]) ?? []).map((t, i) => ({
      key: `t${i}`, text: String(t.text ?? ""), who: String(t.who ?? ""), project: byTitle.get(String(t.project ?? "")) ?? "", due: String(t.due ?? ""), keep: true,
    }));
  }
  save(d);
}

/** A draft's lines changed in review: what it says, who each voice is, which event, what to keep. */
export function editListening(id: string, p: Partial<Pick<Draft, "title" | "summary" | "outcome" | "decisions" | "todos" | "event" | "makeEvent">> & { people?: Record<string, string> }) {
  const d = read(id);
  if (typeof p.title === "string") d.title = p.title.slice(0, 200);
  if (typeof p.summary === "string") d.summary = p.summary;
  if (typeof p.outcome === "string") d.outcome = p.outcome;
  if (Array.isArray(p.decisions)) d.decisions = p.decisions.map(String).filter((x) => x.trim());
  if (Array.isArray(p.todos)) d.todos = p.todos.map((t, i) => ({ key: String(t.key || `n${i}`), text: String(t.text ?? ""), who: String(t.who ?? ""),
    project: String(t.project ?? ""), due: /^\d{4}-\d\d-\d\d$/.test(String(t.due ?? "")) ? String(t.due) : "", keep: t.keep !== false }));
  if (typeof p.event === "number") d.event = p.event >= 0 && p.event < d.candidates.length ? p.event : -1;
  if (typeof p.makeEvent === "boolean") d.makeEvent = p.makeEvent;
  for (const [label, person] of Object.entries(p.people ?? {})) {
    const s = d.speakers.find((x) => x.label === label);
    if (s) { s.person = String(person); s.matched = false; }
  }
  save(d);
  return shown(d);
}

export function discardListening(id: string): void {
  read(id);
  rmSync(file(id), { force: true });
}

const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const link = (label: string, id: string) => `[${label.replace(/[[\]]/g, "")}](talaris:${id})`;

/**
 * Approved: the event (found, or made), the tasks, the voices kept on their cards, and the section written into
 * that day's daily note. The draft is then gone.
 */
export function approveListening(id: string) {
  const d = read(id);
  if (d.state !== "ready") throw new Conflict(d.state === "distilling" ? "it is still being distilled" : "there is nothing to approve");
  const day = localDate(new Date(d.from));
  // The event.
  let eventId = d.event >= 0 ? d.candidates[d.event]?.entity ?? "" : "";
  let eventTitle = d.event >= 0 ? d.candidates[d.event]?.title ?? d.title : d.title;
  if (d.event < 0 && d.makeEvent) {
    const at = (ms: number) => { const t = new Date(ms); const p = (n: number) => String(n).padStart(2, "0");
      return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}T${p(t.getHours())}:${p(t.getMinutes())}:00`; };
    const made = createEntity({ role: "event", properties: { title: d.title || "Meeting", allDay: false, start: at(d.from), end: at(d.to) }, "talaris:calendar": "talaris" } as never);
    eventId = made.id;
    eventTitle = d.title || "Meeting";
  }
  // Who: everyone named, by card; their voices kept.
  const people: string[] = [];
  for (const s of d.speakers) {
    if (!s.person || s.person === "me") continue;
    if (!people.includes(s.person)) people.push(s.person);
    if (s.vector?.length && !s.matched) keepVoice(s.person, s.vector);
    else if (s.vector?.length && s.matched && (s.score ?? 0) >= SURE) keepVoice(s.person, s.vector);
  }
  const nameFor = new Map(d.speakers.map((s) => [s.label, s.person ? personName(s.person) || s.label : s.label]));
  const named = (text: string) => text.replace(/\b(Speaker \d+)\b/g, (m) => nameFor.get(m) ?? m);
  // The tasks.
  const tasks: { id: string; title: string }[] = [];
  for (const t of d.todos) {
    if (!t.keep || !t.text.trim()) continue;
    const made = createTask({ title: named(t.text.trim()), ...(t.due ? { due: t.due } : {}), ...(t.project ? { projects: [t.project] } : {}),
      ...(eventId ? { description: `From ${link(eventTitle, eventId)}.` } : {}) });
    tasks.push({ id: made.id, title: titleOf(made) });
  }
  // The daily note.
  const head = `### ${eventId ? link(`@${eventTitle}`, eventId) : eventTitle} · ${clock(d.from)}–${clock(d.to)}`;
  const withWhom = people.length ? `With ${people.map((p) => link(`@${personName(p)}`, p)).join(", ")}. ` : "";
  const parts = [head, `${withWhom}*From AI listening, reviewed.*`];
  if (d.summary.trim()) parts.push(named(d.summary.trim()));
  if (d.outcome.trim()) parts.push(`**Where it stands:** ${named(d.outcome.trim())}`);
  if (d.decisions.length) parts.push(`**Decided**\n${d.decisions.map((x) => `- ${named(x)}`).join("\n")}`);
  if (tasks.length) parts.push(`**To do**\n${tasks.map((t) => `- ${link(t.title, t.id)}`).join("\n")}`);
  const home = homeId();
  const path = `Daily/${day}`;
  let before = "";
  try { before = readPage(home, path).replace(/\s+$/, ""); } catch { /* no page yet */ }
  writePage(home, path, `${before ? `${before}\n\n` : ""}${parts.join("\n\n")}\n`);
  rmSync(file(id), { force: true });
  return { ok: true, day, event: eventId || null, tasks: tasks.length, people: people.length };
}

/** For the review's pickers: people and projects. */
export function listeningChoices() {
  return {
    people: listPeople().map((p) => ({ id: p.id, name: p.title, voice: hasVoice(p.id) })),
    projects: taskProjects().filter((p) => !p.archived).map((p) => ({ id: p.id, title: p.title })),
  };
}
