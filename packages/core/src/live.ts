// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/**
 * A meeting while it is listened to (DESIGN, *The meeting page*): what listening has heard so far, the voices in it, who
 * you say they are, who is there, and the notes you take. One at a time.
 *
 * **What was said is kept here as it is heard**, turn by turn, each line of its file sealed, so that a restart of
 * Talaris loses none of it — and **never shown**: no route answers the words. The page is told only how long each voice
 * has spoken and when it last did. Stopped, it all goes to the draft (listen.ts), and is gone from here; discarded, gone.
 *
 * **The voices are told apart as it goes**: all the turns gathered again (voices.ts) when the page asks and there is
 * more, no oftener than the gathering costs. A voice keeps its number from one gathering to the next by the turns it
 * has. One you name is held to by its turns, so more talk does not undo it.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR, storeKey } from "./vault.js";
import { seal, unseal } from "./seal.js";
import { newId, writeAtomic } from "./store.js";
import { Conflict, NotFound } from "./projects.js";
import { listPeople } from "./entities.js";
import { spokenName } from "./names.js";
import { aboutMeeting, meetingsAround, type Meeting } from "./meeting-about.js";
import { gather, turnId, type Named, type Turn, type Voice } from "./voices.js";
import { NEW, draftNotes, guessVoices, keepNotes, personName, takeHeard, takeNotes } from "./listen.js";

const DIR = () => join(DATA_DIR, "listenings", "live");
const ABOUT = () => join(DIR(), "meeting");
const SAID = () => join(DIR(), "said");

interface Live {
  id: string;
  from: number;
  /** Not listened to between these: paused. The last is open while it is. */
  pauses: { from: number; to?: number }[];
  /** The calendar's event you said it is (`keyOf`), "none" for none of them; not said, the likeliest. */
  event?: string;
  continues?: string;
  notes: string;
  /** When each line of the notes was begun (ms), 0 for a blank one. */
  times: number[];
  /** Who you said is there, or not, by id. */
  here: Record<string, boolean>;
  named: Named[];
}

let now: Live | null | undefined;
let said: Turn[] = [];
let known = new Set<string>();

function current(): Live | null {
  if (now !== undefined) return now;
  now = null;
  said = [];
  try { if (existsSync(ABOUT())) now = JSON.parse(unseal(storeKey(), readFileSync(ABOUT())).toString("utf8")) as Live; } catch { /* unreadable: none */ }
  if (now && existsSync(SAID())) {
    for (const line of readFileSync(SAID(), "utf8").split("\n")) {
      // A line cut short as the machine went down is let go; the rest stand.
      try { if (line) said.push(...JSON.parse(unseal(storeKey(), Buffer.from(line, "base64")).toString("utf8")) as Turn[]); } catch { /* not whole */ }
    }
  }
  known = new Set(said.map(turnId));
  return now;
}
function the(id?: string): Live {
  const l = current();
  if (!l || (id && l.id !== id)) throw new NotFound("no meeting is being listened to");
  return l;
}
function save(l: Live): void {
  mkdirSync(DIR(), { recursive: true, mode: 0o700 });
  writeAtomic(ABOUT(), seal(storeKey(), JSON.stringify(l)));
}
function forget(): void {
  rmSync(ABOUT(), { force: true });
  rmSync(SAID(), { force: true });
  now = null;
  said = [];
  known = new Set();
  told = null;
  numbers = new Map();
}

// ------------------------------------------------------------ begun, heard, stopped

/** Listening begun. One left unfinished (Talaris went down, and it was not gone on with) is made its draft first. */
export function startLive(b: { from?: number }) {
  if (current()) { try { stopLive({}); } catch (e) { if (current()) throw e; /* else nothing was heard, and nothing written */ } }
  now = { id: newId("live"), from: Number(b.from) || Date.now(), pauses: [], notes: "", times: [], here: {}, named: [] };
  save(now);
  return { id: now.id };
}

/** What was heard, as it is heard: kept sealed. Sent again (an answer lost), kept once. */
export function heardLive(b: { id?: string; turns?: Partial<Turn>[] }) {
  the(b.id);
  const fresh = (Array.isArray(b.turns) ? b.turns : []).map((t): Turn => ({ t: Number(t.t) || 0, channel: t.channel === "call" ? "call" : "mic",
    seconds: Number(t.seconds) || 0, text: String(t.text ?? ""), vector: Array.isArray(t.vector) ? t.vector.map(Number) : null }))
    .filter((t) => t.text.trim() && !known.has(turnId(t)));
  if (fresh.length) {
    mkdirSync(DIR(), { recursive: true, mode: 0o700 });
    appendFileSync(SAID(), `${seal(storeKey(), JSON.stringify(fresh)).toString("base64")}\n`, { mode: 0o600 });
    for (const t of fresh) { said.push(t); known.add(turnId(t)); }
  }
  return { ok: true, turns: said.length };
}

export function pauseLive(b: { id?: string; on: boolean; at?: number }) {
  const l = the(b.id), at = Number(b.at) || Date.now(), last = l.pauses.at(-1);
  if (b.on && !(last && last.to === undefined)) l.pauses.push({ from: at });
  if (!b.on && last && last.to === undefined) last.to = at;
  save(l);
  return { ok: true };
}

/** The times it was listened to, its pauses left out. */
function parts(l: Live, to: number): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  let from = l.from;
  // A moment's pause is not a break in it.
  for (const p of l.pauses.filter((x) => (x.to ?? to) - x.from >= 60_000)) { if (p.from > from) out.push({ from, to: p.from }); from = p.to ?? to; }
  if (to > from || !out.length) out.push({ from, to: Math.max(to, from) });
  return out;
}

/** Stopped: the draft made of it. What was heard and the notes are its; here, nothing is left. */
export function stopLive(b: { id?: string; to?: number; lost?: number; continues?: string; turns?: Partial<Turn>[] }) {
  const l = the(b.id);
  if (b.turns?.length) heardLive(b);
  // Finished late (Talaris went down meanwhile): it ended when last something was heard.
  const last = said.reduce((m, t) => Math.max(m, (t.t + t.seconds) * 1000), l.from);
  const to = Number(b.to) || Math.round(last);
  const all = meetingsAround(l.from, to), chosen = chosenOf(l, all);
  const there = { notes: l.notes, live: l.id, here: whoHere(l), away: Object.keys(l.here).filter((id) => l.here[id] === false),
    event: l.event ? (chosen ? keyOf(chosen) : "none") : undefined };
  if (!said.length) {
    if (!l.notes.trim()) { forget(); throw new Conflict("nothing was heard"); }
    const d = takeNotes({ from: l.from, to, ...there });
    forget();
    return d;
  }
  const heard = { from: l.from, to, parts: parts(l, to), lines: [], speakers: [], said, named: l.named, expected: expectedNow(l, chosen), ...(b.lost ? { lost: b.lost } : {}), ...there };
  const earlier = b.continues || l.continues;
  let d;
  // The earlier part gone, or not to be gone on with just now: a meeting of its own, rather than not kept.
  try { d = takeHeard({ ...heard, ...(earlier ? { continues: earlier } : {}) }); } catch (e) { if (!earlier) throw e; d = takeHeard(heard); }
  forget();
  return d;
}

/** Let go of, unkept; `keep`, the notes put in the daily note all the same; `again`, begun afresh with the notes and who is there. */
export function discardLive(q: { id?: string; keep?: boolean; again?: boolean }) {
  const l = the(q.id);
  let day = "";
  if (q.keep && l.notes.trim()) {
    const c = chosenOf(l, around(l));
    day = keepNotes({ from: l.from, notes: l.notes, eventId: c?.entity ?? "", title: c?.title ?? "Meeting" });
  }
  const { notes, times, here, event } = l;
  forget();
  if (q.again) {
    now = { id: newId("live"), from: Date.now(), pauses: [], notes, times, here, named: [], ...(event ? { event } : {}) };
    save(now);
    return { ok: true, id: now.id };
  }
  return { ok: true, day };
}

// ------------------------------------------------------------ what the page is told

/** The meetings it may be, so far. */
const around = (l: Live) => meetingsAround(l.from, Math.max(l.from + 1000, Date.now()));
const keyOf = (m: Meeting) => `${m.entity ?? `${m.calendar}/${m.uid}`}@${m.start}`;
const chosenOf = (l: Live, all: Meeting[]): Meeting | undefined => (l.event ? all.find((m) => keyOf(m) === l.event) : all[0]);
const whoHere = (l: Live) => [...new Set([...Object.keys(l.here).filter((id) => l.here[id]), ...l.named.map((n) => n.person)])].filter((id) => id && id !== "me");

/** How many to expect in the room: whoever was invited, as you have put it right. 0 where the event says nothing and neither do you. */
function expectedNow(l: Live, m: Meeting | undefined): number {
  if (said.filter((t) => t.channel === "call").reduce((s, t) => s + t.seconds, 0) >= 60) return 0;
  if (!m?.expect) return 0;
  const invited = new Set((m.people ?? []).map((p) => p.id));
  const more = whoHere(l).filter((id) => !invited.has(id)).length, fewer = [...invited].filter((id) => l.here[id] === false).length;
  return Math.max(1, m.expect.n + more - fewer);
}

/** The voices as last gathered, and when, and what it cost: gathered again no oftener than forty times that. */
let told: { voices: Voice[]; turns: number; at: number; cost: number; by: string } | null = null;
/** Each voice's number, kept by its turns: "Voice 3" stays Voice 3. */
let numbers = new Map<string, number>();
function voicesNow(l: Live, expected: number): (Voice & { n: number })[] {
  const by = JSON.stringify([l.named, expected]);
  if (!told || told.by !== by || (told.turns !== said.length && Date.now() - told.at > told.cost * 40)) {
    const began = Date.now();
    const { speakers } = gather(said, expected, l.named);
    told = { voices: speakers, turns: said.length, at: Date.now(), cost: Date.now() - began, by };
    const length = new Map(said.map((t) => [turnId(t), t.seconds]));
    const used = new Set<number>(), next = new Map<string, number>();
    let top = Math.max(0, ...numbers.values());
    for (const v of speakers) {
      const was = new Map<number, number>();
      for (const id of v.turns) { const n = numbers.get(id); if (n) was.set(n, (was.get(n) ?? 0) + (length.get(id) ?? 0)); }
      const n = [...was].sort((a, b) => b[1] - a[1]).find(([k]) => !used.has(k))?.[0] ?? ++top;
      used.add(n);
      for (const id of v.turns) next.set(id, n);
    }
    numbers = next;
  }
  return told.voices.map((v) => ({ ...v, n: numbers.get(v.turns[0] ?? "") ?? 0 }));
}

/** The agenda's lines: what the notes on it and its invitation say, as given, to be read and made headings of. */
const agendas = new Map<string, { at: number; lines: string[] }>();
async function agendaOf(m: Meeting | undefined): Promise<string[]> {
  if (!m) return [];
  const key = keyOf(m), had = agendas.get(key);
  if (had && Date.now() - had.at < 5 * 60_000) return had.lines;
  const about = await aboutMeeting(m).catch(() => null);
  const seen = new Set<string>();
  const lines = (about?.text ?? "").split(/\n\n(?=[^\n]{1,160}:\n)/).filter((s) => !/^Tied to it:/.test(s)).flatMap((s) => s.split("\n").slice(1))
    .map((x) => x.replace(/^\s*(?:[-*•◦▪]|\d{1,2}[.)]|#{1,6})\s+/, "").replace(/\*\*|__/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").trim())
    .filter((x) => x && x.length <= 140 && !/^agenda:?$/i.test(x) && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase())).slice(0, 40);
  if (agendas.size > 20) agendas.clear();
  agendas.set(key, { at: Date.now(), lines });
  return lines;
}

/** The meeting as it stands, for its page: the notes, who is there, the voices by how long and when. None of the words. */
export async function getLive() {
  const l = current();
  if (!l) return { on: false };
  const all = around(l), m = chosenOf(l, all), agenda = await agendaOf(m);
  // Stopped while the agenda was read.
  if (current() !== l) return { on: false };
  const expected = expectedNow(l, m);
  const voices = guessVoices(voicesNow(l, expected));
  const last = new Map(said.map((t) => [turnId(t), (t.t + t.seconds) * 1000]));
  const people = new Map((m?.people ?? []).map((p) => [p.id, { id: p.id, name: p.name, invited: true }]));
  for (const id of [...Object.keys(l.here), ...l.named.map((n) => n.person), ...voices.map((v) => v.person)]) {
    if (id && id !== "me" && !people.has(id)) people.set(id, { id, name: personName(id) || "Someone", invited: false });
  }
  const pause = l.pauses.at(-1);
  return {
    on: true, id: l.id, from: l.from, paused: Boolean(pause && pause.to === undefined), continues: l.continues ?? "",
    event: m ? all.indexOf(m) : -1, candidates: all.map(({ title, start, end, source }) => ({ title, start, end, source })), agenda, expected,
    notes: l.notes, times: l.times,
    people: [...people.values()].map((p) => ({ ...p, here: l.here[p.id] ?? (whoHere(l).includes(p.id) ? true : null) })),
    voices: voices.map((v) => ({ n: v.n, channel: v.channel, seconds: v.seconds, last: Math.max(0, ...v.turns.map((id) => last.get(id) ?? 0)), person: v.person,
      name: v.person ? personName(v.person) : "", settled: Boolean(v.settled), ...(v.matched ? { score: v.score } : {}) })),
  };
}

/** Whether one is being listened to, or was when Talaris went down: no more than that. */
export function liveBrief() {
  const l = current();
  return l ? { on: true, id: l.id, from: l.from, turns: said.length, seconds: Math.round(said.reduce((s, t) => s + t.seconds, 0)), notes: Boolean(l.notes.trim()), last: Math.round(said.reduce((m, t) => Math.max(m, (t.t + t.seconds) * 1000), 0)),
    paused: Boolean(l.pauses.at(-1) && l.pauses.at(-1)!.to === undefined) } : { on: false };
}

/** Changed on its page: the notes, which meeting it is, who is there, who a voice is (by its number). */
export function editLive(b: { id?: string; notes?: string; times?: number[]; event?: number; here?: Record<string, boolean | null>; voice?: { n: number; person: string }; continues?: string }) {
  // The last of the notes, saved as it was stopped: the draft's.
  if (b.id && current()?.id !== b.id && typeof b.notes === "string") { draftNotes(b.id, b.notes); return { ok: true }; }
  const l = the(b.id);
  if (typeof b.notes === "string") {
    l.notes = b.notes.slice(0, 400_000);
    if (Array.isArray(b.times)) l.times = b.times.map((t) => Number(t) || 0);
  }
  if (typeof b.event === "number") { const m = around(l)[b.event]; l.event = m ? keyOf(m) : "none"; }
  if (typeof b.continues === "string") { if (b.continues) l.continues = b.continues; else delete l.continues; }
  for (const [id, is] of Object.entries(b.here ?? {})) {
    if (id === "me" || !(id.startsWith(NEW) ? id.length > NEW.length : listPeople().some((p) => p.id === id))) continue;
    if (is === null) delete l.here[id]; else l.here[id] = is;
  }
  if (b.voice) {
    const v = voicesNow(l, expectedNow(l, chosenOf(l, around(l)))).find((x) => x.n === b.voice!.n);
    if (!v) throw new Conflict("that voice has been joined to another");
    const person = named(String(b.voice.person ?? ""));
    const mine = new Set(v.turns);
    l.named = l.named.map((n) => ({ ...n, turns: n.turns.filter((id) => !mine.has(id)) })).filter((n) => n.turns.length);
    l.named.push({ person, turns: v.turns });
    // Heard, so there.
    if (person && person !== "me") l.here[person] = true;
  }
  save(l);
  return { ok: true };
}
/** Someone new by the name of someone there is: them. */
function named(person: string): string {
  if (!person.startsWith(NEW)) return person;
  const name = person.slice(NEW.length).trim().slice(0, 120);
  const there = listPeople().filter((p) => spokenName(p.title).toLowerCase() === spokenName(name).toLowerCase());
  return there.length === 1 ? there[0]!.id : name ? NEW + name : "";
}
