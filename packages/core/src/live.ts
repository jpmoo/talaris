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

import { cacheBy } from "./cache.js";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR, storeKey } from "./vault.js";
import { seal, unseal } from "./seal.js";
import { newId, writeAtomic } from "./store.js";
import { Conflict, NotFound, BadRequest } from "./errors.js";
import { listPeople } from "./entities.js";
import { spokenName } from "./names.js";
import { aboutMeeting, meetingsAround, type Meeting } from "./meeting-about.js";
import { gather, similarTurns, turnId, type Named, type Turn, type Voice } from "./voices.js";
import { NEW, draftNotes, eventProjects, guessVoices, keepNotes, makePerson, personName, takeHeard, takeNotes, type AgendaMark } from "./listen.js";
import { morganCommand } from "./morgan-describe.js";
import { taskProjects } from "./tasks.js";

const DIR = () => join(DATA_DIR, "listenings", "live");
const ABOUT = () => join(DIR(), "meeting");
const SAID = () => join(DIR(), "said");
/**
 * Sound the listener could not hand to Morgan (out of reach: a network that blocks the way home), kept here sealed
 * until Morgan has heard it, then gone (you chose this, 2026-12-15: a blocked network had nearly cost a meeting). A
 * stretch a file, `<live>.<n>`; never answered to any page.
 */
const HELD = () => join(DIR(), "held");

type Mark = "done" | "skipped" | "open";
const MARKS = new Set<Mark>(["done", "skipped", "open"]);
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
  /** How many people you said are there: the voices joined until there are no more (voices.ts, `join`). */
  room?: number;
  /** Voices you said are one ("Same as…"), each by its turns then: joined from then on, as more is heard. */
  same?: string[][];
  /** Agenda items you marked, by their text: done, skipped, or not yet (over Morgan's saying it has come up). */
  marks?: Record<string, Mark>;
  /** Morgan's side of the page; let go of with the rest when the meeting stops, and never in the daily note. */
  panel?: Panel;
  /** Projects you said it is for as it went (Morgan's Musings, musings.ts), besides its event's: the draft's. */
  projects?: string[];
  /** Stopped while sound was still held for Morgan (ms): the draft is made when the last of it has been heard. */
  waiting?: number;
}

/**
 * Morgan beside the meeting (heymorgan's `meeting`, protocol 1.21): running notes by section, brought up to date about
 * once a minute with what was said since; what it thought worth saying (a new subject, something left hanging, settled
 * or taken on), not while you have it quiet; the agenda items that have come up; your questions and its answers.
 * Who said what is paraphrased, never quoted — asked so, and anything that repeats eight words running of what was
 * said is dropped here all the same.
 */
interface Panel {
  /** `from`, beside `points`: the turns each point draws on (Morgan says, 1.24), so one can be put right by voice. */
  sections: { title: string; points: string[]; from?: string[][] }[];
  /** How many of the turns the notes have read, and when they last did. */
  upTo: number;
  at: number;
  remarks: { at: number; kind: string; text: string }[];
  asked: { at: number; q: string; a: string }[];
  covered: string[];
  quiet: boolean;
  error?: string;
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
  if (now) for (const k of heldKeys(now.id)) rmSync(join(HELD(), k), { force: true });
  rmSync(ABOUT(), { force: true });
  rmSync(SAID(), { force: true });
  now = null;
  said = [];
  known = new Set();
  told = null;
  numbers = new Map();
  following = false;
}

// ------------------------------------------------------------ begun, heard, stopped

/** Listening begun. One left unfinished (Talaris went down, and it was not gone on with) is made its draft first. */
export function startLive(b: { from?: number }) {
  // One stopped and waiting for Morgan to hear what is held: not ended without it.
  if (current()?.waiting) throw new Conflict("the last meeting is still waiting for Morgan to hear the rest of it");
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
    void follow();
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
  const agenda = agendaMarks(l);
  const there = { notes: l.notes, live: l.id, here: whoHere(l), away: Object.keys(l.here).filter((id) => l.here[id] === false), ...(agenda.length ? { agenda } : {}), ...(l.projects?.length ? { projects: l.projects } : {}),
    event: l.event ? (chosen ? keyOf(chosen) : "none") : undefined };
  if (!said.length) {
    if (!l.notes.trim()) { forget(); throw new Conflict("nothing was heard"); }
    const d = takeNotes({ from: l.from, to, ...there });
    forget();
    return d;
  }
  const heard = { from: l.from, to, parts: parts(l, to), lines: [], speakers: [], said, named: l.named,
    // A count you gave is review's count too, held to there; else the voices as heard, with the event's count in mind.
    ...(l.room ? { room: l.room } : { expected: expectedNow(l, chosen) }), ...(l.same?.length ? { same: l.same } : {}), ...(b.lost ? { lost: b.lost } : {}), ...there };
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
  const { notes, times, here, event, room, marks, projects } = l;
  forget();
  if (q.again) {
    now = { id: newId("live"), from: Date.now(), pauses: [], notes, times, here, named: [], ...(event ? { event } : {}), ...(room ? { room } : {}), ...(marks ? { marks } : {}), ...(projects ? { projects } : {}) };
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
  if (l.room) return l.room;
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
  const by = JSON.stringify([l.named, expected, l.same ?? [], l.room ?? 0]);
  if (!told || told.by !== by || (told.turns !== said.length && Date.now() - told.at > told.cost * 40)) {
    const began = Date.now();
    const { speakers } = gather(said, expected, l.named, { same: l.same, room: l.room });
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

/** The agenda as the page last had it, for the draft (stopping is not waited on to read it again). */
let lastAgenda: { live: string; lines: string[] } | null = null;
/** Each agenda item as you marked it, or as Morgan heard it come up, for the review. */
function agendaMarks(l: Live): AgendaMark[] {
  const covered = new Set(l.panel?.covered ?? []), marks = l.marks ?? {};
  const items = [...new Set([...(lastAgenda?.live === l.id ? lastAgenda.lines : []), ...Object.keys(marks), ...covered])];
  return items.map((item) => ({ item, mark: marks[item] ?? (covered.has(item) ? "heard" : "open") }));
}

/** The agenda's lines: what the notes on it and its invitation say, as given, to be read and made headings of. */
let reading: Meeting | undefined;
const agendas = cacheBy(5 * 60_000, () => readAgenda(reading!), 20);
const agendaOf = (m: Meeting | undefined): Promise<string[]> => { if (!m) return Promise.resolve([]); reading = m; return agendas.get(keyOf(m)); };
async function readAgenda(m: Meeting): Promise<string[]> {
  const about = await aboutMeeting(m).catch(() => null);
  const seen = new Set<string>();
  const lines = (about?.text ?? "").split(/\n\n(?=[^\n]{1,160}:\n)/).filter((s) => !/^Tied to it:/.test(s)).flatMap((s) => s.split("\n").slice(1))
    .map((x) => x.replace(/^\s*(?:[-*•◦▪]|\d{1,2}[.)]|#{1,6})\s+/, "").replace(/\*\*|__/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").trim())
    .filter((x) => x && x.length <= 140 && !/^agenda:?$/i.test(x) && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase())).slice(0, 40);
  return lines;
}

/** The meeting as it stands, for its page: the notes, who is there, the voices by how long and when. None of the words. */
export async function getLive() {
  const l = current();
  if (!l) return { on: false };
  const all = around(l), m = chosenOf(l, all), agenda = await agendaOf(m);
  // Stopped while the agenda was read.
  if (current() !== l) return { on: false };
  lastAgenda = { live: l.id, lines: agenda };
  void follow();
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
    event: m ? all.indexOf(m) : -1, candidates: all.map(({ title, start, end, source }) => ({ title, start, end, source })), agenda, marks: l.marks ?? {}, expected, room: l.room ?? 0,
    notes: l.notes, times: l.times,
    people: [...people.values()].map((p) => ({ ...p, here: l.here[p.id] ?? (whoHere(l).includes(p.id) ? true : null) })),
    panel: panelShown(l),
    voices: voices.map((v) => ({ n: v.n, channel: v.channel, seconds: v.seconds, last: Math.max(0, ...v.turns.map((id) => last.get(id) ?? 0)), person: v.person,
      name: v.person ? personName(v.person) : "", settled: Boolean(v.settled), ...(v.matched ? { score: v.score } : {}) })),
  };
}

/** Whether one is being listened to, or was when Talaris went down: no more than that. */
export function liveBrief() {
  const l = current();
  return l ? { on: true, id: l.id, from: l.from, turns: said.length, seconds: Math.round(said.reduce((s, t) => s + t.seconds, 0)), notes: Boolean(l.notes.trim()), last: Math.round(said.reduce((m, t) => Math.max(m, (t.t + t.seconds) * 1000), 0)),
    paused: Boolean(l.pauses.at(-1) && l.pauses.at(-1)!.to === undefined), held: heldKeys(l.id).length, ...(l.waiting ? { waiting: l.waiting } : {}) } : { on: false };
}

/** The meeting as Morgan's running notes have it, for the musings: what it is called, the points of the notes, and the projects it is in. Never what was said. */
export function liveSoFar(): { page: string; title: string; points: string[]; projects: string[] } | null {
  const l = current();
  if (!l || l.waiting) return null;
  const m = chosenOf(l, around(l));
  return { page: `live:${l.id}`, title: m?.title ?? "This meeting", points: panelOf(l).sections.flatMap((s) => s.points.map((p) => `${s.title}: ${p}`)),
    projects: [...new Set([...(l.projects ?? []), ...eventProjects(m?.entity)])] };
}
/** The meeting filed under a project, by its folder's id: its draft's when it stops. */
export function fileLive(id: string, workspace: string): void {
  const l = the(id), card = taskProjects().find((p) => p.workspace === workspace)?.id;
  if (!card) throw new NotFound("no such project");
  l.projects = [...new Set([...(l.projects ?? []), card])];
  save(l);
}

/** Changed on its page: the notes, which meeting it is, who is there, who a voice is (by its number). */
export function editLive(b: { id?: string; notes?: string; times?: number[]; event?: number; here?: Record<string, boolean | null>; voice?: { n: number; person: string }; agenda?: { item: string; mark: Mark | null }; room?: number | null; same?: { n: number; as: number }; continues?: string; quiet?: boolean; waiting?: number;
  mention?: { in: "title" | "point" | "remark" | "answer"; section?: number; point?: number; at?: number; text: string; nth: number; person: string } }) {
  // The last of the notes, saved as it was stopped: the draft's.
  if (b.id && current()?.id !== b.id && typeof b.notes === "string") { draftNotes(b.id, b.notes); return { ok: true }; }
  const l = the(b.id);
  if (typeof b.notes === "string") {
    l.notes = b.notes.slice(0, 400_000);
    if (Array.isArray(b.times)) l.times = b.times.map((t) => Number(t) || 0);
  }
  if (typeof b.event === "number") { const m = around(l)[b.event]; l.event = m ? keyOf(m) : "none"; }
  if (typeof b.continues === "string") { if (b.continues) l.continues = b.continues; else delete l.continues; }
  if (typeof b.quiet === "boolean") panelOf(l).quiet = b.quiet;
  if (typeof b.waiting === "number") { if (b.waiting > 0) l.waiting = b.waiting; else delete l.waiting; }
  const moved = b.mention ? mentionAs(l, b.mention) : undefined;
  // Someone not invited come in, with a count of how many are here given: one more.
  const invited = b.here && l.room ? new Set((chosenOf(l, around(l))?.people ?? []).map((p) => p.id)) : null;
  for (const [said, is] of Object.entries(b.here ?? {})) {
    if (said === "me" || !(said.startsWith(NEW) ? said.slice(NEW.length).trim() : listPeople().some((p) => p.id === said))) continue;
    // Someone new: a card for them, now (or the one of that name).
    const id = named(said);
    if (invited && is === true && l.here[id] !== true && !invited.has(id)) l.room = Math.min(40, l.room! + 1);
    if (is === null) delete l.here[id]; else l.here[id] = is;
  }
  if (b.room !== undefined) {
    const n = Math.max(0, Math.min(40, Math.round(Number(b.room) || 0)));
    if (n) l.room = n; else delete l.room;
  }
  if (b.same) sameAs(l, Number(b.same.n), Number(b.same.as));
  if (b.agenda && String(b.agenda.item ?? "").trim()) {
    const item = String(b.agenda.item).trim().slice(0, 200), mark = b.agenda.mark;
    l.marks ??= {};
    if (mark && MARKS.has(mark)) l.marks[item] = mark; else delete l.marks[item];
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
  return { ok: true, ...(moved ? { moved } : {}) };
}
/** One voice said to be the same as another: their turns one group, with any group either was already in. */
function sameAs(l: Live, n: number, as: number): void {
  const voices = voicesNow(l, expectedNow(l, chosenOf(l, around(l))));
  const a = voices.find((x) => x.n === n), b = voices.find((x) => x.n === as);
  if (!a || !b) throw new Conflict("that voice has been joined to another");
  if (a === b) return;
  if (a.channel !== b.channel) throw new Conflict("one of those is on the call and the other in the room");
  if (a.settled && b.settled && a.person && b.person && a.person !== b.person) throw new Conflict("those two have been said to be different people");
  const mine = new Set([...a.turns, ...b.turns]);
  const groups = l.same ?? [];
  const touching = groups.filter((g) => g.some((id) => mine.has(id)));
  l.same = [...groups.filter((g) => !touching.includes(g)), [...new Set([...touching.flat(), ...mine])]];
}

/** Someone new: the one of that name there is, or a card made for them as they are named (2026-12-15). */
function named(person: string): string {
  if (!person.startsWith(NEW)) return person;
  const name = person.slice(NEW.length).trim().slice(0, 120);
  if (!name) return "";
  const there = listPeople().filter((p) => spokenName(p.title).toLowerCase() === spokenName(name).toLowerCase());
  return there.length === 1 ? there[0]!.id : makePerson(name);
}

// ------------------------------------------------------------ Morgan beside it

const FOLLOW_EVERY_MS = 60_000;
/** Enough said since to be worth a look: about a minute of talk. */
const FOLLOW_SECONDS = 45;
/** Nothing heard for this long: whoever was speaking has finished, though no one else has spoken. */
const FINISHED_MS = 8000;
/** What a question is answered from, besides the notes: the last few minutes. */
const ASK_RECENT_S = 5 * 60;

let following = false;
const panelOf = (l: Live): Panel => (l.panel ??= { sections: [], upTo: 0, at: 0, remarks: [], asked: [], covered: [], quiet: false });

/**
 * Morgan's side as the page draws it. She writes of each voice by its number ("Voice 2"), always: the page shows that as
 * a chip with whoever the voice has been said to be, and pressing it names or corrects it — so a correction changes
 * every mention at once, and nothing she wrote has to be written again.
 */
function panelShown(l: Live) {
  const p = panelOf(l);
  return { sections: p.sections.map(({ title, points }) => ({ title, points })), remarks: p.remarks.slice(-30), asked: p.asked.slice(-30), covered: p.covered,
    quiet: p.quiet, following, error: p.error ?? "", behind: said.length - p.upTo };
}

/** Each turn by its voice's number, as the page calls it ("Voice 2"): who that is, the page says (panelShown). */
function byWho(l: Live, turns: Turn[]): { who: string; text: string }[] {
  const names = new Map<string, string>();
  for (const v of voicesNow(l, expectedNow(l, chosenOf(l, around(l))))) {
    for (const id of v.turns) names.set(id, `Voice ${v.n}`);
  }
  return turns.map((t) => ({ who: names.get(turnId(t)) ?? "Someone", text: t.text }));
}

/** The eight-word runs of what was said: a line of Morgan's with one of them in it is a quote. */
function quoted(): (text: string) => boolean {
  const words = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, " ").split(/\s+/).filter(Boolean);
  const runs = new Set<string>();
  for (const t of said) { const w = words(t.text); for (let i = 0; i + 8 <= w.length; i++) runs.add(w.slice(i, i + 8).join(" ")); }
  return (text) => { const w = words(text); for (let i = 0; i + 8 <= w.length; i++) if (runs.has(w.slice(i, i + 8).join(" "))) return true; return false; };
}

async function aboutNow(l: Live) {
  const m = chosenOf(l, around(l));
  // Skipped is not to be written up under: Morgan is not told of it.
  const skipped = new Set(Object.keys(l.marks ?? {}).filter((x) => l.marks![x] === "skipped"));
  return { title: m?.title ?? "", agenda: (await agendaOf(m)).filter((x) => !skipped.has(x)), people: (m?.people ?? []).map((p) => p.name).filter(Boolean).slice(0, 60), notes: l.notes.slice(0, 8000) };
}

const morganSaid = (got: Record<string, unknown> | null): string =>
  !got ? "Morgan could not be reached" : /unknown command/.test(String(got.error ?? "")) ? "Morgan needs updating to answer during a meeting" : String(got.error ?? "Morgan could not answer");

/** The running notes brought up to date, when there is enough new and it has been a minute; one at a time. */
async function follow(): Promise<void> {
  const l = current();
  if (!l || following) return;
  const p = panelOf(l), last = l.pauses.at(-1);
  if (last && last.to === undefined) return;
  if (Date.now() - p.at < FOLLOW_EVERY_MS) return;
  // Only what someone has finished saying: up to the last change of voice. Whoever is speaking now is waited for, until
  // another speaks or a pause; half a thought handed over was being finished by the model, wrongly (2026-12-15).
  const waiting = said.slice(p.upTo);
  // Not enough said yet to be worth it: not even who said it worked out (that regathers the voices, which costs).
  if (waiting.reduce((s2, t) => s2 + t.seconds, 0) < FOLLOW_SECONDS) return;
  const who = byWho(l, waiting);
  let cut = 0;
  for (let i = waiting.length - 1; i > 0; i--) if (who[i]!.who !== who[i - 1]!.who) { cut = i; break; }
  const lastEnd = waiting.reduce((m, t) => Math.max(m, (t.t + t.seconds) * 1000), 0);
  if (waiting.length && Date.now() - lastEnd > FINISHED_MS) cut = waiting.length;
  const fresh = waiting.slice(0, cut);
  if (fresh.reduce((s2, t) => s2 + t.seconds, 0) < FOLLOW_SECONDS) return;
  following = true;
  try {
    const upTo = p.upTo + cut;
    const got = await morganCommand(`meeting ${JSON.stringify({ op: "follow", lines: who.slice(0, cut), sections: p.sections.map(({ title, points }) => ({ title, points })), ...await aboutNow(l) })}`, 150_000);
    // Stopped, or another begun, meanwhile.
    if (current() !== l) return;
    p.at = Date.now();
    if (!got?.ok) { p.error = morganSaid(got); save(l); return; }
    delete p.error;
    const quote = quoted();
    const sections = (Array.isArray(got.sections) ? got.sections : []) as { title?: unknown; points?: unknown; from?: unknown }[];
    // The turns behind each point: those of the lines Morgan names, from what was sent; a point she kept as it was keeps
    // its own from before.
    const before = new Map(p.sections.flatMap((x) => x.points.map((t, j) => [t, x.from?.[j] ?? []] as const)));
    const sent = fresh.map((t) => turnId(t));
    // Morgan says what each point draws on (1.24): a new point that draws on nothing said is made up, and let go of.
    const sourced = sections.some((x) => Array.isArray(x.from));
    p.sections = sections.map((x) => {
      const pts = (Array.isArray(x.points) ? x.points : []).map((y, j) => ({ text: String(y).trim(),
        from: (Array.isArray(x.from) && Array.isArray(x.from[j]) ? (x.from[j] as unknown[]) : []).map(Number).filter((n) => sent[n]).map((n) => sent[n]!) }))
        .filter((y) => y.text && !quote(y.text) && (!sourced || y.from.length > 0 || before.has(y.text)));
      return { title: String(x.title ?? "").trim(), points: pts.map((y) => y.text), from: pts.map((y) => (y.from.length ? y.from : before.get(y.text) ?? [])) };
    }).filter((x) => x.title && x.points.length).slice(0, 30);
    // Come up once, come up: Morgan, told only what is new, may not name it again.
    p.covered = [...new Set([...p.covered, ...(Array.isArray(got.covered) ? got.covered : []).map(String)])];
    if (!p.quiet) {
      for (const r of (Array.isArray(got.remarks) ? got.remarks : []) as { kind?: unknown; text?: unknown }[]) {
        const text = String(r.text ?? "").trim();
        if (text && !quote(text)) p.remarks.push({ at: Date.now(), kind: String(r.kind ?? "topic"), text });
      }
      p.remarks = p.remarks.slice(-100);
    }
    p.upTo = upTo;
    save(l);
  } finally { following = false; }
}

/** A question of yours, answered from the notes so far and the last few minutes. */
export async function askLive(b: { id?: string; q?: string }) {
  const l = the(b.id), q = String(b.q ?? "").trim().slice(0, 1000);
  if (!q) throw new BadRequest("nothing was asked");
  const p = panelOf(l);
  const end = said.reduce((m, t) => Math.max(m, t.t + t.seconds), 0);
  const recent = said.filter((t) => t.t + t.seconds >= end - ASK_RECENT_S);
  const got = await morganCommand(`meeting ${JSON.stringify({ op: "ask", question: q, lines: byWho(l, recent), sections: p.sections.map(({ title, points }) => ({ title, points })),
    asked: p.asked.slice(-6).map(({ q: qq, a }) => ({ q: qq, a })), ...await aboutNow(l) })}`, 100_000);
  if (current() !== l) throw new NotFound("the meeting has stopped");
  if (!got?.ok) throw new Conflict(morganSaid(got));
  const a = String(got.answer ?? "").trim();
  const answer = !a ? "I have nothing to say to that yet." : quoted()(a) ? "I can only answer that by quoting what was said, which I don't do." : a;
  p.asked.push({ at: Date.now(), q, a: answer });
  p.asked = p.asked.slice(-100);
  save(l);
  return { answer };
}

// ------------------------------------------------------------ sound held for Morgan

const heldKeys = (live?: string) => {
  try { return readdirSync(HELD()).filter((k) => /^[\w-]+\.[\w-]+$/.test(k) && (!live || k.startsWith(`${live}.`))); } catch { return []; }
};

/** A stretch the listener could not hand to Morgan: kept sealed. Answers its key. */
export function holdLive(b: { id?: string; channel?: string; began?: number; seconds?: number; pcm?: string }) {
  const l = the(b.id);
  if (!b.pcm) throw new BadRequest("no sound to hold");
  mkdirSync(HELD(), { recursive: true, mode: 0o700 });
  const key = `${l.id}.${newId("held")}`;
  const kept = { channel: b.channel === "call" ? "call" : "mic", began: Number(b.began) || 0, seconds: Number(b.seconds) || 0, pcm: String(b.pcm) };
  writeAtomic(join(HELD(), key), seal(storeKey(), JSON.stringify(kept)));
  return { key };
}

/** What is held, oldest first: `pcm` only when asked for one (the listener, to try Morgan again). */
export function heldLive(key?: string) {
  const read = (k: string) => JSON.parse(unseal(storeKey(), readFileSync(join(HELD(), k))).toString("utf8")) as { channel: string; began: number; seconds: number; pcm: string };
  if (key) {
    if (!heldKeys().includes(key)) throw new NotFound("nothing held by that key");
    return { key, ...read(key) };
  }
  return heldKeys().map((k) => { try { const { pcm: _p, ...rest } = read(k); return { key: k, live: k.split(".")[0], ...rest }; } catch { return null; } })
    .filter((x): x is NonNullable<typeof x> => x !== null).sort((a, b) => a.began - b.began);
}

/** Heard by Morgan at last (or let go of): gone from here. */
export function unholdLive(key: string) {
  if (heldKeys().includes(key)) rmSync(join(HELD(), key), { force: true });
  return { ok: true };
}

/**
 * One mention of a voice in what Morgan wrote ("Voice 2" in one point, remark or answer) said to be someone, that one
 * alone: their name written in its place. Only if the line still reads as the page had it — Morgan's notes are written
 * again about once a minute, and a correction must not land on a line that has changed meanwhile.
 */
function mentionAs(l: Live, m: { in: string; section?: number; point?: number; at?: number; text: string; nth: number; person: string }) {
  const p = panelOf(l);
  const person = named(String(m.person ?? ""));
  const name = person === "me" ? "You" : person.startsWith(NEW) ? person.slice(NEW.length) : person ? personName(person) || "Someone" : "Someone";
  const swap = (text: string) => {
    if (text !== m.text) throw new Conflict("Morgan's notes changed just then; try again");
    let k = -1;
    const out = text.replace(/\bVoice \d+\b/g, (whole) => (++k === Number(m.nth) ? name : whole));
    if (k < Number(m.nth)) throw new Conflict("that mention is not there");
    return out;
  };
  let moved: { turns: number; seconds: number } | undefined;
  if (m.in === "point") moved = moveTurnsOf(l, p, Number(m.section), Number(m.point), m.text, Number(m.nth), person);
  if (m.in === "title") {
    const x = p.sections[Number(m.section)];
    if (!x) throw new Conflict("Morgan's notes changed just then; try again");
    x.title = swap(x.title);
  } else if (m.in === "point") {
    const x = p.sections[Number(m.section)];
    if (!x || typeof x.points[Number(m.point)] !== "string") throw new Conflict("Morgan's notes changed just then; try again");
    x.points[Number(m.point)] = swap(x.points[Number(m.point)]!);
  } else if (m.in === "remark") {
    const r = p.remarks.find((x) => x.at === Number(m.at));
    if (!r) throw new Conflict("that remark is not there");
    r.text = swap(r.text);
  } else if (m.in === "answer") {
    const a = p.asked.find((x) => x.at === Number(m.at));
    if (!a) throw new Conflict("that answer is not there");
    a.a = swap(a.a);
  } else throw new BadRequest("a mention is in a title, a point, a remark or an answer");
  return moved;
}

/**
 * The voice behind one mention put right, not only its words: the turns the point draws on that are in the voice
 * mentioned, and every turn that sounds like them (voices.ts, similarTurns), are said to be `person`'s. Nothing, where
 * Morgan did not say what the point draws on (one before 1.24).
 */
function moveTurnsOf(l: Live, p: Panel, section: number, point: number, text: string, nth: number, person: string) {
  const behind = p.sections[section]?.from?.[point] ?? [];
  const n = Number([...text.matchAll(/\bVoice (\d+)\b/g)][nth]?.[1]);
  if (!behind.length || !n) return undefined;
  const voiceOf = new Map<string, string>();
  for (const v of voicesNow(l, expectedNow(l, chosenOf(l, around(l))))) for (const id of v.turns) voiceOf.set(id, String(v.n));
  const seed = behind.filter((id) => voiceOf.get(id) === String(n));
  if (!seed.length) return undefined;
  // Named by hand to someone else: theirs, not taken.
  const keep = new Set(l.named.filter((x) => x.person !== person).flatMap((x) => x.turns));
  const take = similarTurns(seed, said, voiceOf, keep);
  l.named = l.named.map((x) => ({ ...x, turns: x.turns.filter((id) => !take.has(id)) })).filter((x) => x.turns.length);
  // Taken from a voice said to be one with another: no longer held to it.
  if (l.same) l.same = l.same.map((g) => g.filter((id) => !take.has(id))).filter((g) => g.length > 1);
  const mine = l.named.find((x) => x.person === person);
  if (mine) mine.turns = [...new Set([...mine.turns, ...take])];
  else l.named.push({ person, turns: [...take] });
  if (person && person !== "me") l.here[person] = true;
  const length = new Map(said.map((t) => [turnId(t), t.seconds]));
  return { turns: take.size, seconds: Math.round([...take].reduce((s2, id) => s2 + (length.get(id) ?? 0), 0)) };
}
