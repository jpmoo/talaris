// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * A meeting on the calendar, and everything Talaris knows of it (DESIGN, *Listening to a meeting*): for a listening
 * to be placed on the right one, and distilled knowing what it was to be about and who was to be there.
 *
 * **One meeting is often several events**: Talaris's own copy, with your notes; an account's, with the invitation and
 * who was invited; a feed's, perhaps still at the time before it was moved. They are taken as one — the same UID, or
 * the same title (a time written into it aside), and overlapping — led by Talaris's copy, then an account's, then a
 * feed's, and each said with its own time and where it is from.
 *
 * **What is known** (`aboutMeeting`): the notes and the agenda on Talaris's copy, what the invitation says, the files
 * kept on it and the notes tied to it, who called it and who was invited — by their cards' names where they have one.
 */

import { viewRange, type ViewCalendar } from "./calendar-view.js";
import { ownEvents, OWN_ID } from "./own-calendar.js";
import { byEmail, listPeople, bySource, connections, getEntity, getFile, kindOfEntity, titleOf, typeFor, types, type Entity } from "./entities.js";
import { linkedBytes } from "./links.js";
import { textOfBytes } from "./filetext.js";
import { placeOf } from "./mentionables.js";
import { readPage } from "./pages.js";
import { spokenName } from "./names.js";

/** One event a meeting is: where it is from, as it is named to you, and its time there. */
export interface Version { entity?: string; calendar?: string; uid?: string; title: string; start: number; end: number; source: string; /** One time of a meeting that repeats. */ series?: true }
/** A meeting proposed: the event that leads, the others it also is, and who was invited (a card's id, or "new:Name"). */
export interface Meeting extends Version { also?: Version[]; people?: { id: string; name: string }[]; expect?: Expected }
/** How many people it is likely to be, you among them, and what says so. */
export interface Expected { n: number; from: string }

interface Found extends Version { rank: number; notes: string; location: string; organizer: string; attendees: { email?: string; name?: string; answer?: string }[]; mine: string }

const HOUR = 3_600_000;
/** A title without a time written before it ("8:45- Staff") or what a calendar puts there, for telling one meeting by. */
const plainTitle = (t: string): string => t.toLowerCase()
  .replace(/^\s*(updated|canceled|cancelled|fw|fwd|re)\s*:\s*/, "").replace(/^\s*\d{1,2}([:.]\d\d)?\s*([ap]\.?m\.?)?\s*[-–—:]\s*/, "")
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const sourceName = (c: ViewCalendar | undefined): string =>
  !c ? "" : c.feed ? `${c.name} (feed)` : c.account && c.account !== c.name ? `${c.name} (${c.account})` : c.name;

function found(from: number, to: number): Found[] {
  const out: Found[] = [];
  try {
    const v = viewRange(from, to);
    const calendars = new Map(v.calendars.map((c) => [c.id, c]));
    for (const e of v.items) {
      if (e.allDay) continue;
      const c = calendars.get(e.calendar);
      const entity = bySource({ kind: "eds-event", key: `${e.calendar}/${e.uid}` } as never);
      out.push({ ...(entity && !entity.archived ? { entity: entity.id } : {}), calendar: e.calendar, uid: e.uid, title: String(e.title || "Busy"), start: e.start, end: e.end,
        ...(e.recurring || e.rid ? { series: true as const } : {}), source: sourceName(c), rank: c?.feed ? 2 : 1, notes: String(e.notes ?? ""), location: String(e.location ?? ""), organizer: String(e.organizer ?? ""),
        attendees: Array.isArray(e.attendees) ? e.attendees as Found["attendees"] : [], mine: String(c?.email || c?.account || "").toLowerCase() });
    }
  } catch { /* no calendar read yet */ }
  try {
    for (const e of ownEvents(from, to)) {
      if (e.allDay) continue;
      out.push({ entity: String(e.entity), calendar: OWN_ID, uid: String(e.uid), title: String(e.title || "Busy"), start: Number(e.start), end: Number(e.end),
        source: "Talaris", rank: 0, notes: "", location: String(e.location ?? ""), organizer: "", attendees: [], mine: "" });
    }
  } catch { /* none */ }
  return out;
}

/** The UIDs an event answers to: its own, and those of what its Talaris copy was made from or joined to. */
function uidsOf(e: Found): string[] {
  const uids = e.calendar === OWN_ID ? [] : [e.uid ?? ""];
  if (e.entity) {
    try {
      const o = getEntity(e.entity);
      for (const s of (o["talaris:sources"] as { kind: string; key: string }[] | undefined) ?? []) {
        if (s.kind === "ical-uid") uids.push(s.key);
        if (s.kind === "eds-event") uids.push(s.key.slice(s.key.indexOf("/") + 1));
      }
      const feed = o["talaris:fromFeed"];
      if (typeof feed === "string") uids.push(feed.split("/")[1] ?? "");
    } catch { /* gone */ }
  }
  return uids.filter(Boolean);
}

/** The events between two moments, the same meeting's gathered: each group led by the one that says most. */
function gathered(from: number, to: number): Found[][] {
  const groups: { list: Found[]; uids: Set<string>; titles: Set<string> }[] = [];
  for (const e of found(from, to).sort((a, b) => a.rank - b.rank || b.attendees.length - a.attendees.length)) {
    const uids = uidsOf(e), title = plainTitle(e.title);
    const g = groups.find((x) => x.list.some((y) => y.start < e.end && e.start < y.end)
      && (uids.some((u) => x.uids.has(u)) || (title !== "" && title !== "busy" && x.titles.has(title))));
    if (!g) { groups.push({ list: [e], uids: new Set(uids), titles: new Set([title]) }); continue; }
    g.list.push(e);
    uids.forEach((u) => g.uids.add(u));
    g.titles.add(title);
  }
  return groups.map((g) => g.list);
}

const versionOf = ({ entity, calendar, uid, title, start, end, source }: Found): Version =>
  ({ ...(entity ? { entity } : {}), ...(calendar ? { calendar } : {}), ...(uid ? { uid } : {}), title, start, end, source });

/** Who was invited, you left out: by their card where they have one. */
function invited(list: Found[]): { id: string; name: string }[] {
  const out = new Map<string, { id: string; name: string }>();
  for (const e of list) {
    const all = [...(e.organizer ? [{ email: e.organizer.replace(/^mailto:/i, "") }] : []), ...e.attendees] as Found["attendees"];
    for (const a of all) {
      const email = String(a.email ?? "").trim().toLowerCase();
      if (email && email === e.mine) continue;
      const card = email ? byEmail(email) : null;
      const name = card ? spokenName(titleOf(card)) : spokenName(String(a.name ?? ""));
      if (!name || (!card && /@/.test(name))) continue;
      const id = card?.id ?? `new:${name}`;
      if (!out.has(id)) out.set(id, { id, name });
    }
  }
  // On Talaris's copy alone (no account has it): the people it names — you, by any of your accounts' addresses, left out.
  if (!out.size) {
    const you = new Set(viewRange(0, 0).calendars.map((c) => byEmail(String(c.email || c.account || ""))?.id).filter(Boolean));
    const p = typeFor("event")?.profiles?.event;
    for (const e of list) {
      if (!e.entity) continue;
      try {
        const o = getEntity(e.entity);
        for (const key of [p?.organizer, p?.attendees]) {
          for (const id of typeof key === "string" ? [o.properties[key]].flat() : []) {
            if (typeof id !== "string" || out.has(id) || you.has(id)) continue;
            try { out.set(id, { id, name: spokenName(titleOf(getEntity(id))) }); } catch { /* not a card */ }
          }
        }
      } catch { /* gone */ }
    }
  }
  return [...out.values()].slice(0, 80);
}

/** More are there than are invited: the count says nothing. */
const OPEN = /(?<!\b(?:pre|post)[- ]?)\b(observation|obs?(?= |$)|class(room)?|lesson|assembly|concert|performance|workshop|training|webinar|open house|town hall|presentation|conference|board of ed\w*|boe (meeting|session|curriculum)|faculty|parent night|back to school)\b/i;
const A_ROOM = /\b(room|rm|conf|conference|auditorium|library|cafeteria|gym|projector|calendar)\b/i;
const A_GROUP = /\b(all|everyone|staff|team|teachers?|faculty|council|committee|group|dept|department|office|principals|administrators|admins?|parents|board|list|distribution|school)\b/i;

/**
 * How many to expect, where the event says: you and whoever was invited and has not declined; or, with no one invited,
 * whoever the title names ("1:1", "Budget with Robert Hohn", "Jeff / Robert"). Null where it would mislead — a mailing
 * list invited, a class observed, a public meeting.
 */
function expected(list: Found[]): Expected | null {
  if (list.some((e) => OPEN.test(e.title))) return null;
  const declined = new Set(list.flatMap((e) => e.attendees).filter((a) => a.answer === "declined").map((a) => String(a.email ?? "").toLowerCase()));
  const raw = list.flatMap((e) => e.attendees);
  if (raw.some((a) => A_GROUP.test(`${a.name ?? ""} ${String(a.email ?? "").split("@")[0]!.replace(/[._-]+/g, " ")}`) && !A_ROOM.test(String(a.name ?? "")))) return null;
  const there = invited(list.map((e) => ({ ...e, attendees: e.attendees.filter((a) => !declined.has(String(a.email ?? "").toLowerCase())) })))
    .filter((p) => !A_ROOM.test(p.name));
  if (there.length) return there.length < 40 ? { n: there.length + 1, from: `${there.length} invited and you` } : null;
  const title = list[0]!.title.replace(/^\s*\d{1,2}([:.]\d\d)?\s*([ap]\.?m\.?)?\s*[-–—]\s*/i, "");
  if (/(^|\s)1\s?(:|-|on|-on-)\s?1(\s|$)|\bone[- ]on[- ]one\b/i.test(title)) return { n: 2, from: "the title" };
  // Names, each a card's: whole, or a first name said alone. Anything else there, and it is not a list of people.
  const cards = listPeople().map((p) => spokenName(p.title).toLowerCase());
  const person = (x: string) => {
    const w = x.trim().toLowerCase(), formal = /^(?:dr|mr|mrs|ms|mx)\.?\s+(\S+)$/.exec(w)?.[1];
    return w !== "" && cards.some((c) => c === w || c.split(" ")[0] === w || (formal !== undefined && c.split(" ").at(-1) === formal));
  };
  const split = (x: string) => x.split(/\s*(?:,|\/|&|\+|<>|\band\b)\s*/i).filter(Boolean);
  const withWhom = /(?:\bwith\b|\bw[/.])\s*(.+?)(?:\s+(?:re|about|regarding|for|on|in|at|to)\b.*|\s+[-–—(].*)?$/i.exec(title)?.[1];
  if (withWhom && split(withWhom).every(person)) return { n: split(withWhom).length + 1, from: "the title" };
  const names = split(title);
  if (names.length < 2 || !names.every(person)) return null;
  const you = viewRange(0, 0).calendars.map((c) => byEmail(String(c.email || c.account || ""))).filter((o): o is Entity => o !== null).map((o) => spokenName(titleOf(o)).toLowerCase());
  const named = names.some((x) => you.some((y) => y === x.trim().toLowerCase() || y.split(" ")[0] === x.trim().toLowerCase()));
  return { n: names.length + (named ? 0 : 1), from: "the title" };
}

/** The meetings a listening may be of, the one it covers most first. */
export function meetingsAround(from: number, to: number): Meeting[] {
  return gathered(from - 12 * HOUR, to + 12 * HOUR)
    .map((list) => {
      const lead = list[0]!;
      const entity = lead.entity ?? list.find((e) => e.entity)?.entity;
      // Each other copy once, by where and when: a feed can publish the same one twice.
      const also = list.slice(1).map(versionOf).filter((v, i, all) => !(v.source === lead.source && v.start === lead.start && v.end === lead.end)
        && all.findIndex((x) => x.source === v.source && x.start === v.start && x.end === v.end) === i);
      const people = invited(list);
      const expect = expected(list);
      // One time of a meeting that repeats, if any copy of it says so.
      const series = list.some((e) => e.series);
      return { m: { ...versionOf(lead), ...(entity ? { entity } : {}), ...(series ? { series: true } : {}), ...(also.length ? { also } : {}), ...(people.length ? { people } : {}), ...(expect ? { expect } : {}) } as Meeting,
        // A copy still at an old time says nothing of when it was: an account's time, where there is one, is the meeting's.
        at: list.find((e) => e.rank === 1) ?? lead };
    })
    .filter(({ at }) => at.end > from - 15 * 60_000 && at.start < to + 15 * 60_000)
    .map(({ m, at }) => ({ m, cover: Math.max(0, Math.min(at.end, to) - Math.max(at.start, from)), start: at.start }))
    .sort((a, b) => b.cover - a.cover || Math.abs(a.start - from) - Math.abs(b.start - from))
    .slice(0, 6).map(({ m }) => m);
}

/** Where the notes are of the last time a meeting was listened to: its own event's, or one of the same name in the last two months (a series the calendar has as many). */
export function lastTime(m: Meeting, now: number): { at: number; project: string; where: string } | null {
  const name = plainTitle(m.title);
  const ids = new Set([m.entity, ...(name && name !== "busy" ? found(now - 60 * 24 * HOUR, now).filter((e) => plainTitle(e.title) === name).map((e) => e.entity) : [])].filter((x): x is string => Boolean(x)));
  let last: { at: number; project: string; where: string } | null = null;
  for (const id of ids) {
    try {
      const had = (getEntity(id) as unknown as Record<string, unknown>)["talaris:meetings"];
      for (const x of Array.isArray(had) ? had as { at?: number; project?: string; where?: string }[] : []) {
        if (typeof x?.at === "number" && x.at < now && x.project && x.where && (!last || x.at > last.at)) last = { at: x.at, project: x.project, where: x.where };
      }
    } catch { /* gone */ }
  }
  return last;
}

// ------------------------------------------------------------ what is known of it

const ABOUT_MOST = 12_000, FILE_MOST = 4_000;
/** An invitation's words without the joining instructions a call puts under them. */
function invitation(text: string): string {
  const t = text.replace(/\r/g, "").replace(/<[^>\n]{1,400}>/g, " ");
  const cut = t.search(/^\s*(_{10,}|-{10,}|.{0,40}\bis inviting you to a scheduled Zoom meeting\b|Microsoft Teams (meeting|Need help)|Join (Zoom|the) meeting|Join on your computer)/im);
  return (cut >= 0 ? t.slice(0, cut) : t).replace(/https?:\/\/\S{60,}/g, "").replace(/[ \t ]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export interface About { title: string; when: string; where: string; organizer: string; invited: string[]; text: string; used: string[] }

/** The files kept on an entity, read: an agenda is often one. */
async function filesOn(o: Entity): Promise<{ name: string; text: string }[]> {
  const out: { name: string; text: string }[] = [];
  const fields = types().find((t) => t.id === o.type)?.fields.filter((f) => f.kind === "attachment") ?? [];
  for (const f of fields) {
    for (const v of [o.properties[f.key]].flat() as ({ sha256?: string; filename?: string } | undefined)[]) {
      if (!v || typeof v !== "object" || !v.sha256 || out.length >= 4) continue;
      try {
        const bytes = getFile(v.sha256) ?? linkedBytes(v.sha256);
        const text = bytes ? (await textOfBytes(bytes, String(v.filename ?? ""))).trim() : "";
        if (text) out.push({ name: String(v.filename ?? "a file"), text: text.slice(0, FILE_MOST) });
      } catch { /* not readable */ }
    }
  }
  return out;
}

/** Everything known of a meeting chosen for a listening; null if it is no longer on any calendar. */
export async function aboutMeeting(ref: Version): Promise<About | null> {
  const list = gathered(ref.start - 12 * HOUR, ref.end + 12 * HOUR).find((g) =>
    g.some((e) => (ref.entity ? e.entity === ref.entity : e.calendar === ref.calendar && e.uid === ref.uid) && Math.abs(e.start - ref.start) < 12 * HOUR));
  if (!list) return null;
  const said: string[] = [], used: string[] = [], had: string[] = [];
  const add = (head: string, text: string, use: string) => {
    const t = text.trim(), key = t.replace(/\s+/g, " ").toLowerCase();
    if (!key || had.some((h) => h.includes(key))) return;
    had.push(key);
    said.push(`${head}:\n${t}`);
    used.push(use);
  };
  // Talaris's copy: your notes first — an agenda put there is the surest — then what is kept on it and tied to it.
  for (const id of new Set(list.map((e) => e.entity).filter((x): x is string => Boolean(x)))) {
    let o: Entity;
    try { o = getEntity(id); } catch { continue; }
    const body = typeFor("event")?.profiles?.event?.body;
    const notes = [typeof body === "string" ? o.properties[body] : "", o.content].filter((x): x is string => typeof x === "string" && Boolean(x.trim())).join("\n\n");
    add("The user's own notes on it", notes, "your notes");
    for (const f of await filesOn(o)) add(`The file "${f.name}", kept on it`, f.text, f.name);
    let tied: string[] = [], pages = 0;
    try {
      const c = connections(id);
      for (const { entity: s } of [...c.out, ...c.in]) {
        const x = getEntity(s.id), kind = kindOfEntity(x);
        if (kind === "person") continue;
        const place = placeOf(x);
        // A note tied to it, read; a daily note only mentions it.
        if (place?.kind === "page" && !place.where.startsWith("Daily/")) {
          if (pages++ < 3) { try { add(`The note "${s.title}", tied to it`, readPage(place.project, place.where).slice(0, FILE_MOST), `the note ${s.title}`); } catch { /* gone */ } }
        } else if (!place) tied.push(`${kind} "${s.title}"`);
      }
    } catch { /* none */ }
    tied = [...new Set(tied)].slice(0, 20);
    if (tied.length) add("Tied to it", tied.join("; "), "what is tied to it");
  }
  for (const e of list) if (e.rank) add(`The invitation, from ${e.source}`, invitation(e.notes), `the invitation from ${e.source}`);
  const people = invited(list);
  if (people.length) used.push(`${people.length} invited`);
  const at = list.find((e) => e.rank === 1) ?? list[0]!;
  const time = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const called = list.find((e) => e.organizer)?.organizer.replace(/^mailto:/i, "") ?? "";
  const by = called ? byEmail(called) : null;
  return { title: list[0]!.title, when: `${time(at.start)}–${time(at.end)}`, where: list.find((e) => e.location.trim())?.location.trim() ?? "",
    organizer: by ? spokenName(titleOf(by)) : "", invited: people.map((p) => p.name), text: said.join("\n\n").slice(0, ABOUT_MOST), used };
}
