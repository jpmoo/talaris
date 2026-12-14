// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

import { spokenName } from "./names.js";
import { readSlot, writeSlots } from "./profile.js";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Conflict, NotFound } from "./projects.js";
import { seal, unseal } from "./seal.js";
import { newId, writeAtomic } from "./store.js";
import { ENTITIES_DIR, storeKey } from "./vault.js";
import { record, reloadFeed } from "./feed.js";
import { diff, write as writeRecord } from "./records.js";

/**
 * Entities: people, notes, projects, tasks and events — the things with
 * standing of their own (DESIGN, *Entities*).
 *
 * **Each one is a pkm-interchange object**, stored as the format has it:
 * `properties` keyed by its type's own fields, `content` for a body, declared
 * `reference` fields for the links a type declares, and `relations` for the
 * ones nobody declared. Keys this code does not know are kept as they came.
 * Talaris's own keys go under `talaris:`.
 *
 * **Kinds are read from types, never from names.** A type is found by the
 * profile it declares (`contact`, `event`, `task`, `note`) or, for the one
 * thing the format has no profile for, by `talaris:role` on the type — so a
 * person renaming "Person" to "Contact" changes nothing here.
 *
 * On disk, sealed: one file per entity, holding it and the relations going out
 * of it; one per type; one per attached file, named by its hash. What links to
 * what, and what came from where, is read from those at start into an index
 * that is only ever a cache.
 */

export interface Field {
  key: string;
  kind: string;
  required?: boolean;
  many?: boolean;
  targetType?: string;
  options?: string[];
  [extra: string]: unknown;
}

export interface EntityType {
  id: string;
  name: string;
  fields: Field[];
  profiles?: Record<string, Record<string, unknown>>;
  [extra: string]: unknown;
}

export interface Entity {
  id: string;
  type?: string;
  stub?: boolean;
  suggests?: string;
  properties: Record<string, unknown>;
  content?: string;
  tags?: string[];
  archived?: boolean;
  created: string;
  updated: string;
  version: number;
  [extra: string]: unknown;
}

export interface Relation {
  from: string;
  to: string;
  type: string;
  via?: string;
  field?: string;
  [extra: string]: unknown;
}

/** Where an entity also lives — a calendar's event, a canvas's note, a page. */
export interface Source {
  kind: string;
  key: string;
}

export interface Attachment {
  kind: "attachment";
  filename: string;
  mediaType?: string;
  sha256: string;
}

/** The roles Talaris itself needs a type for, each found by what the type declares. */
export type Role = "person" | "event" | "task" | "note" | "project" | "organization" | "file" | "daily";
const PROFILE_OF: Record<Role, string | null> = { person: "contact", event: "event", task: "task", note: "note", project: null, organization: "organization", file: null, daily: "journal" };

/**
 * The types Talaris starts with. Their names are only names — the user's to
 * change; what makes each what it is is its profile, or `talaris:role`.
 */
/**
 * Fields a built-in type once had and gave up. A type grown since keeps every
 * field it does not know as one a person added — but these were its own, and
 * kept they come back as a second copy of what replaced them. The task's own
 * date (`due`) went when its days became one `schedule` (Available, Due), and
 * New offered Due twice (2026-10-28). Taken off only while empty: one a person
 * has filled stays, theirs.
 */
const RETIRED: Record<string, string[]> = { t_task: ["due"] };
const empty = (v: unknown) => v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length);

export const BUILT_IN: EntityType[] = [
  {
    // A contact card's fields (vCard's, by and large), so a person can be tied
    // to cards in contacts accounts and say what they say. Version 2 added role
    // and the rest; `notes` is shown as the description. Version 3: the
    // `contact` profile's slots, as the format now names them. Version 4: the
    // projects a person is part of (pkm-interchange: contact.project). Version 5:
    // called Projects, as a person may be in several. Version 6: organizations
    // are things (settleOrganizations), and a person may be at several.
    id: "t_person", name: "Person", "talaris:role": "person", "talaris:version": 6,
    fields: [
      { key: "title", kind: "text", required: true, "talaris:label": "Name" },
      { key: "emails", kind: "text", many: true },
      { key: "phones", kind: "text", many: true },
      { key: "organization", kind: "reference", targetType: "t_organization", many: true, "talaris:label": "Organizations" },
      { key: "role", kind: "text" },
      { key: "pronouns", kind: "text" },
      { key: "project", kind: "reference", targetType: "t_project", many: true, "talaris:label": "Projects" },
      { key: "notes", kind: "richtext", "talaris:label": "Description" },
      { key: "image", kind: "attachment" },
      { key: "files", kind: "attachment", many: true },
      { key: "addresses", kind: "text", many: true },
      { key: "birthday", kind: "date" },
      { key: "websites", kind: "text", many: true },
    ],
    profiles: { contact: { title: "title", email: "emails", phone: "phones", organization: "organization", role: "role", project: "project", body: "notes" } },
  },
  {
    // Version 2: files kept with an event (an agenda, the slides). Version 3:
    // the `event` profile's slots, its people among them. Version 4: the
    // projects it is for (pkm-interchange: event.project). Version 5: called
    // Projects, as it may be for several.
    id: "t_event", name: "Event", "talaris:role": "event", "talaris:version": 5,
    fields: [
      { key: "title", kind: "text", required: true },
      { key: "start", kind: "datetime" },
      { key: "end", kind: "datetime" },
      { key: "allDay", kind: "boolean" },
      { key: "location", kind: "text" },
      { key: "organizer", kind: "reference", targetType: "t_person" },
      { key: "attendees", kind: "reference", targetType: "t_person", many: true },
      { key: "project", kind: "reference", targetType: "t_project", many: true, "talaris:label": "Projects" },
      { key: "notes", kind: "richtext" },
      { key: "files", kind: "attachment", many: true },
    ],
    profiles: { event: { title: "title", start: "start", end: "end", location: "location", attendees: "attendees", organizer: "organizer", project: "project", body: "notes" } },
  },
  {
    // Hermes' task, field for field, so a sync maps one to one (DESIGN, Tasks).
    // Version 5: the task profile says which field is its project. Version 6:
    // and which is its notes (`body`), so a sync carries them.
    id: "t_task", name: "Task", "talaris:role": "task", "talaris:version": 7,
    fields: [
      { key: "title", kind: "text", required: true },
      { key: "description", kind: "richtext" },
      { key: "schedule", kind: "datespan", startLabel: "Available", endLabel: "Due" },
      {
        key: "status", kind: "enum",
        options: ["not_started", "in_progress", "blocked", "done", "archived", "wont_do"],
        "talaris:labels": { not_started: "Not started", in_progress: "In progress", blocked: "Blocked", done: "Done", archived: "Archived", wont_do: "Won't do" },
        "talaris:colors": { not_started: "#868c92", in_progress: "#5fa4b5", blocked: "#c26b6b", done: "#8aa878", archived: "#6c7277", wont_do: "#6c7277" },
      },
      { key: "project", kind: "reference", targetType: "t_project", many: true },
      // Stamped by the core when a task is finished: shown, never asked for (talaris:auto).
      { key: "done_at", kind: "datetime", "talaris:auto": true },
      // Files kept with the task: the format's attachment values, the bytes
      // sealed beside the entities, once each by their hash.
      { key: "attachments", kind: "attachment", many: true },
    ],
    "talaris:defaultStatus": "not_started",
    profiles: {
      task: {
        title: "title", start: { field: "schedule", part: "start" }, due: { field: "schedule", part: "end" },
        status: "status", completeValues: ["done", "archived", "wont_do"], project: "project", body: "description",
      },
    },
  },
  {
    // Version 2: the note profile says which field is its project (pkm-interchange: note.project), so a sync carries
    // a project's pages as its notes (notes.ts). Version 3: its files — the ones its page links, as links (notes.ts,
    // placeFiles), as a day's are — so a sync carries them, and one brought to it is filed in its project and linked.
    id: "t_note", name: "Note", "talaris:role": "note", "talaris:version": 3,
    fields: [
      { key: "title", kind: "text" },
      { key: "body", kind: "richtext" },
      { key: "people", kind: "reference", targetType: "t_person", many: true },
      { key: "events", kind: "reference", targetType: "t_event", many: true },
      { key: "project", kind: "reference", targetType: "t_project", many: true },
      { key: "files", kind: "attachment", many: true },
    ],
    // The body is a declared field, not the reserved `content`: a mention
    // found in it has to name a field the type declares (the format's
    // `inline.field-not-declared`), and `content` is not one.
    profiles: { note: { title: "title", body: "body", project: "project" } },
  },
  {
    // Version 2: it says it is a project (the format's `project` profile).
    id: "t_project", name: "Project", "talaris:role": "project", "talaris:version": 2,
    fields: [
      { key: "title", kind: "text", required: true },
      { key: "description", kind: "richtext" },
    ],
    profiles: { project: { title: "title", body: "description" } },
  },
  {
    // An organization: a thing people are at, with no surface of its own. Its home is People (the format's `organization`).
    // Version 2: the projects it is in (pkm-interchange: organization.project), as a person's.
    id: "t_organization", name: "Organization", "talaris:role": "organization", "talaris:version": 2,
    fields: [
      { key: "title", kind: "text", required: true, "talaris:label": "Name" },
      { key: "description", kind: "richtext", "talaris:label": "About" },
      { key: "parent", kind: "reference", targetType: "t_organization", many: true, "talaris:label": "Part of" },
      { key: "project", kind: "reference", targetType: "t_project", many: true, "talaris:label": "Projects" },
      { key: "files", kind: "attachment", many: true },
    ],
    profiles: { organization: { title: "title", body: "description", parent: "parent", project: "project" } },
  },
  {
    // A daily note (pages.ts, Home's `Daily/<date>`), as the live binding hands
    // it out (notes.ts): a note that is the page for a day — the format's
    // `journal` profile, its date the day's identity. Version 2: its files —
    // the ones its page links, as links (notes.ts, dayFiles), so a sync
    // carries them, and one brought to it is filed in Home and linked there.
    id: "t_daily", name: "Daily note", "talaris:role": "daily", "talaris:version": 2,
    fields: [
      { key: "title", kind: "text" },
      { key: "date", kind: "date", required: true },
      { key: "body", kind: "richtext" },
      { key: "files", kind: "attachment", many: true },
    ],
    profiles: { note: { title: "title", body: "body" }, journal: { date: "date" } },
  },
  {
    // A file in Files (files.ts): one in a project's folder, given an entity
    // when it is first tagged (a `file` source, `<project>/<path>`), or a
    // shortcut to a file elsewhere (`talaris:shortcut`, its project), whose
    // `file` is a link. No profile: the format has no kind for a file, and a
    // sync carries none.
    id: "t_file", name: "File", "talaris:role": "file",
    fields: [
      { key: "title", kind: "text", required: true, "talaris:label": "Name" },
      { key: "file", kind: "attachment" },
    ],
  },
];

// ------------------------------------------------------------ on disk

const dir = (part: string) => join(ENTITIES_DIR, part);
const safe = (id: string) => {
  if (!/^[A-Za-z0-9_.:-]{1,120}$/.test(id) || id.startsWith(".")) throw new NotFound(`no entity ${id}`);
  return id.replace(/:/g, "%3A");
};

function writeSealed(path: string, value: unknown): void {
  writeAtomic(path, seal(storeKey(), JSON.stringify(value)));
}

function readSealed<T>(path: string): T {
  return JSON.parse(unseal(storeKey(), readFileSync(path)).toString("utf8")) as T;
}

interface Record_ {
  object: Entity;
  relations: Relation[];
}

// ------------------------------------------------------------ the index

interface Index {
  types: Map<string, EntityType>;
  records: Map<string, Record_>;
  /** Who points at an id: by a reference field, or a relation. */
  incoming: Map<string, Set<string>>;
  sources: Map<string, string>;
  emails: Map<string, string>;
}

let index: Index | null = null;

const sourceKey = (s: Source) => `${s.kind}\u0000${s.key}`;
const sourcesOf = (o: Entity): Source[] => (Array.isArray(o["talaris:sources"]) ? (o["talaris:sources"] as Source[]) : []);

function referenceTargets(o: Entity, types: Map<string, EntityType>): { field: string; to: string }[] {
  const type = o.type ? types.get(o.type) : undefined;
  if (!type) return [];
  const out: { field: string; to: string }[] = [];
  for (const f of type.fields) {
    if (f.kind !== "reference") continue;
    const v = o.properties[f.key];
    for (const to of Array.isArray(v) ? v : v ? [v] : []) if (typeof to === "string") out.push({ field: f.key, to });
  }
  return out;
}

function indexIn(ix: Index, rec: Record_): void {
  const o = rec.object;
  ix.records.set(o.id, rec);
  for (const { to } of referenceTargets(o, ix.types)) addIn(ix, to, o.id);
  for (const r of rec.relations) addIn(ix, r.to, o.id);
  for (const s of sourcesOf(o)) ix.sources.set(sourceKey(s), o.id);
  for (const e of emailsOf(ix, o)) ix.emails.set(e, o.id);
}

function indexOut(ix: Index, id: string): void {
  const rec = ix.records.get(id);
  if (!rec) return;
  for (const { to } of referenceTargets(rec.object, ix.types)) ix.incoming.get(to)?.delete(id);
  for (const r of rec.relations) ix.incoming.get(r.to)?.delete(id);
  for (const s of sourcesOf(rec.object)) if (ix.sources.get(sourceKey(s)) === id) ix.sources.delete(sourceKey(s));
  for (const e of emailsOf(ix, rec.object)) if (ix.emails.get(e) === id) ix.emails.delete(e);
  ix.records.delete(id);
}

function addIn(ix: Index, to: string, from: string): void {
  let set = ix.incoming.get(to);
  if (!set) ix.incoming.set(to, (set = new Set()));
  set.add(from);
}

function emailsOf(ix: Index, o: Entity): string[] {
  const type = o.type ? ix.types.get(o.type) : undefined;
  const field = type?.profiles?.contact?.email;
  if (typeof field !== "string") return [];
  const v = o.properties[field];
  return (Array.isArray(v) ? v : v ? [v] : []).filter((x): x is string => typeof x === "string").map((x) => x.trim().toLowerCase());
}

function load(): Index {
  if (index) return index;
  storeKey(); // locked stops here, before anything is read
  for (const d of ["objects", "types", "blobs"]) mkdirSync(dir(d), { recursive: true });
  const ix: Index = { types: new Map(), records: new Map(), incoming: new Map(), sources: new Map(), emails: new Map() };
  for (const name of readdirSync(dir("types"))) {
    if (name.startsWith(".")) continue;
    const t = readSealed<EntityType>(join(dir("types"), name));
    ix.types.set(t.id, t);
  }
  // Read before the types are settled, so a retired field still holding something is seen to (RETIRED); indexed after.
  const recs = readdirSync(dir("objects")).filter((name) => !name.startsWith(".")).map((name) => readSealed<Record_>(join(dir("objects"), name)));
  const inUse = (type: string, key: string) => recs.some(({ object: o }) => o.type === type && !empty(o.properties?.[key]));
  for (const t of BUILT_IN) {
    const had = ix.types.get(t.id);
    const behind = had && Number(t["talaris:version"] ?? 1) > Number(had["talaris:version"] ?? 1);
    if (!had || behind) {
      // A built-in type grown since: the new shape, keeping the name it was
      // given and any fields somebody added to it.
      const mine = new Set(t.fields.map((f) => f.key));
      // A field a person set (its statuses, say: talaris:edited) stays theirs.
      const theirs = new Map((had?.fields ?? []).filter((f) => f["talaris:edited"]).map((f) => [f.key, f]));
      const fields = t.fields.map((f) => theirs.get(f.key) ?? f);
      // Its profiles: a slot new in the built-in added, every slot already there kept as it was (its statuses, set by hand).
      const profiles = had ? { ...(had.profiles ?? {}), ...Object.fromEntries(Object.entries(t.profiles ?? {}).map(([n, m]) => [n, { ...m, ...(had.profiles?.[n] ?? {}) }])) } : t.profiles;
      const retired = new Set((RETIRED[t.id] ?? []).filter((k) => !inUse(t.id, k)));
      const merged = had ? { ...t, name: had.name, fields: [...fields, ...had.fields.filter((f) => !mine.has(f.key) && !retired.has(f.key))], ...(profiles ? { profiles } : {}),
        ...(had["talaris:defaultStatus"] !== undefined ? { "talaris:defaultStatus": had["talaris:defaultStatus"] } : {}) } : t;
      writeSealed(join(dir("types"), safe(t.id)), merged);
      ix.types.set(t.id, merged);
    }
  }
  // An attachment field that holds one, found holding a list (links.ts wrote
  // lists whatever the field, until 2026-10-28): put right where it is kept,
  // as it was meant to be written — not an edit, so nothing hears of it.
  for (const rec of recs) {
    const t = ix.types.get(rec.object.type ?? "");
    let fixed = false;
    for (const f of t?.fields ?? []) {
      const v = rec.object.properties?.[f.key];
      if (f.kind === "attachment" && f.many !== true && Array.isArray(v)) {
        rec.object.properties[f.key] = v.length ? v[v.length - 1] : null;
        if (!v.length) delete rec.object.properties[f.key];
        fixed = true;
      }
    }
    if (fixed) writeSealed(join(dir("objects"), safe(rec.object.id)), rec);
  }
  for (const rec of recs) indexIn(ix, rec);
  return (index = ix);
}

/** Read again from disk (after a revival, or under test). */
export function reloadEntities(): void {
  index = null;
  reloadFeed();
}

// ------------------------------------------------------------ what else is kept

/**
 * Other sealed records beside the entities — series, lists — each a folder of
 * their own, one file per record, by id.
 */
export function sealedList<T>(folder: string): T[] {
  load();
  const d = dir(folder);
  mkdirSync(d, { recursive: true });
  return readdirSync(d).filter((n) => !n.startsWith(".")).map((n) => readSealed<T>(join(d, n)));
}
/**
 * A record of a small sealed store (lists, task series, preferences, forgotten cards), as sync records it
 * (records.ts): what changed in it, `sealed:<folder>/<id>`; a list's members as members added and removed.
 */
const asFields = (v: unknown): Record<string, unknown> | null => (v == null ? null : typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : { value: v });
export function sealedPut(folder: string, id: string, value: unknown): void {
  load();
  const path = join(dir(folder), safe(id));
  let before: unknown = null;
  try { if (existsSync(path)) before = readSealed<unknown>(path); } catch { before = null; }
  writeSealed(path, value);
  writeRecord(diff(`sealed:${folder}/${id}`, asFields(before), asFields(value) ?? {}, new Set(["members"])));
}
export function sealedDrop(folder: string, id: string): void {
  rmSync(join(dir(folder), safe(id)), { force: true });
  writeRecord({ of: `sealed:${folder}/${id}`, gone: true });
}
/** Every record of a small sealed store with its id, and what it has been through once (sync-seed.ts). */
export function sealedEntries(folder: string): { records: [string, unknown][]; once: string[] } {
  load();
  const d = dir(folder);
  if (!existsSync(d)) return { records: [], once: [] };
  const names = readdirSync(d);
  return {
    records: names.filter((n) => !n.startsWith(".")).map((n) => [n.replace(/%3A/g, ":"), readSealed<unknown>(join(d, n))] as [string, unknown]),
    once: names.filter((n) => n.startsWith(".")).map((n) => n.slice(1)),
  };
}
/** Every entity as sync records a made one (sync-seed.ts): all its fields. */
export function seedEntities(): number {
  const ix = load();
  for (const rec of ix.records.values()) recorded(undefined, rec, ix.types);
  return ix.records.size;
}

/** Whether a store has been through something once (a dotfile, so never read as one of its records); marked when asked. */
export function sealedOnce(folder: string, what: string): boolean {
  const mark = join(dir(folder), "." + safe(what));
  if (existsSync(mark)) return true;
  mkdirSync(dir(folder), { recursive: true });
  writeFileSync(mark, "");
  // Done once here, done everywhere: a machine joining is not to make the starter lists again (records.ts).
  writeRecord({ of: `once:${folder}/${what}`, set: { done: true } });
  return false;
}

/**
 * What happens when an entity is made or changed, beyond the change itself:
 * completing a task stamps it, and a recurring one brings its next (tasks.ts).
 * Hooks see the entity before and after; a hook that changes it again goes
 * through `updateEntity` like anything else.
 */
type Hook = (before: Entity | null, after: Entity) => void;
const hooks: Hook[] = [];
export function onChange(hook: Hook): void {
  hooks.push(hook);
}
function changed(before: Entity | null, after: Entity): Entity {
  for (const h of hooks) h(before, after);
  return load().records.get(after.id)?.object ?? after;
}

/**
 * An entity as sync records it (records.ts): its fields flat — each property its own, `p.<key>` — with what is
 * set-like marked so (tags, sources, relations, a reference field of many), and what is the machine's own
 * bookkeeping left out (`updated`, `version`: each machine keeps its own).
 */
const NOT_SYNCED = new Set(["id", "updated", "version"]);
function flat(rec: Record_ | undefined, types: Map<string, EntityType>): { fields: Record<string, unknown>; sets: Set<string> } | null {
  if (!rec) return null;
  const { properties, relations: _r, ...top } = rec.object as Entity & { relations?: unknown };
  const fields: Record<string, unknown> = { ...top };
  for (const [k, v] of Object.entries(properties ?? {})) fields[`p.${k}`] = v;
  fields.relations = rec.relations.map((r) => JSON.stringify(Object.fromEntries(Object.entries(r).sort())));
  const sets = new Set(["tags", "talaris:sources", "relations"]);
  const type = rec.object.type ? types.get(rec.object.type) : undefined;
  // A field of many is a set: a project added here and another there, both kept; an address, a file, the same.
  for (const f of type?.fields ?? []) if (f.many) sets.add(`p.${f.key}`);
  return { fields, sets };
}
function recorded(before: Record_ | undefined, after: Record_, types: Map<string, EntityType>): void {
  const a = flat(after, types)!;
  const b = flat(before, types);
  writeRecord(diff(`e:${after.object.id}`, b?.fields ?? null, a.fields, a.sets, NOT_SYNCED));
}

function put(rec: Record_): Entity {
  const ix = load();
  const existed = ix.records.has(rec.object.id);
  // What it was, for sync's record of what changed (records.ts): only the change travels.
  recorded(ix.records.get(rec.object.id), rec, ix.types);
  indexOut(ix, rec.object.id);
  writeSealed(join(dir("objects"), safe(rec.object.id)), rec);
  indexIn(ix, rec);
  // Every write, in order, for a follower (feed.ts): one row about the object.
  record(rec.object.id, existed ? "update" : "create");
  return rec.object;
}

// ------------------------------------------------------------ types

export function types(): EntityType[] {
  return [...load().types.values()];
}

export function typeFor(role: Role): EntityType {
  const ix = load();
  const profile = PROFILE_OF[role];
  for (const t of ix.types.values()) if (t["talaris:role"] === role) return t;
  if (profile) for (const t of ix.types.values()) if (t.profiles?.[profile]) return t;
  throw new NotFound(`no type is a ${role}`);
}

export function putType(t: EntityType): EntityType {
  const ix = load();
  if (!t.id || !t.name || !Array.isArray(t.fields)) throw new Conflict("a type has an id, a name and fields");
  writeSealed(join(dir("types"), safe(t.id)), t);
  ix.types.set(t.id, t);
  return t;
}

/** The profiles an entity's type declares — what kind of thing it is, read from the type. */
export function profilesOf(o: Entity): string[] {
  const t = o.type ? load().types.get(o.type) : undefined;
  const out = Object.keys(t?.profiles ?? {});
  if (t?.["talaris:role"] === "project") out.push("project");
  return out;
}

export type EntityKind = "person" | "task" | "event" | "project" | "organization" | "note" | "thing";

/**
 * What kind of thing it is, in a word, read from its profiles: a person, a
 * task, an event, a project, a note — in that order where a type declares
 * more than one — and a thing when it declares none of them (a file's entity,
 * a type of the person's own).
 */
export function kindOfEntity(o: Entity): EntityKind {
  const k = profilesOf(o);
  return k.includes("contact") ? "person" : k.includes("task") ? "task" : k.includes("event") ? "event"
    : k.includes("project") ? "project" : k.includes("organization") ? "organization" : k.includes("note") ? "note" : "thing";
}

/** Its title, read through its type's profiles; else the property called title; else its first line. */
/** What an entity holds in one of its type's profile slots — its event's start, its task's due — read through its own type. */
export function slotValue(o: Entity, key: string, profile: string): unknown {
  return readSlot(o.type ? load().types.get(o.type) : undefined, o, key, profile);
}

export function titleOf(o: Entity): string {
  const t = o.type ? load().types.get(o.type) : undefined;
  for (const map of Object.values(t?.profiles ?? {})) {
    const key = map.title;
    if (typeof key === "string" && typeof o.properties[key] === "string" && o.properties[key]) return plainText(o.properties[key] as string);
  }
  if (typeof o.properties.title === "string" && o.properties.title) return plainText(o.properties.title);
  return firstLine(plainText(bodyOf(o))) ?? "Untitled";
}

/** A mention (`[@Name](talaris:id)`) read as the words it shows. */
const plainText = (t: string) => t.replace(/\[([^\]\n]*)\]\(talaris:[A-Za-z0-9_-]+\)/g, "$1");

/** Its body: where its type's note profile says, else the reserved `content`. */
export function bodyOf(o: Entity): string {
  const t = o.type ? load().types.get(o.type) : undefined;
  const key = t?.profiles?.note?.body;
  if (typeof key === "string" && key !== "content" && typeof o.properties[key] === "string") return o.properties[key] as string;
  return typeof o.content === "string" ? o.content : "";
}

function firstLine(text: string): string | undefined {
  // A line of Markdown, as words: no heading marks, no colored-text tags.
  const line = text.split("\n").find((l) => l.trim());
  return line?.replace(/<[^>]+>/g, "").replace(/^#+\s*/, "").trim().slice(0, 80) || undefined;
}

// ------------------------------------------------------------ reading

export function getEntity(id: string): Entity {
  const rec = load().records.get(id);
  if (!rec) throw new NotFound(`no entity ${id}`);
  return rec.object;
}

export function relationsFrom(id: string): Relation[] {
  return load().records.get(id)?.relations ?? [];
}

export function bySource(source: Source): Entity | null {
  const ix = load();
  const id = ix.sources.get(sourceKey(source));
  return id ? ix.records.get(id)!.object : null;
}

export function byEmail(email: string): Entity | null {
  const ix = load();
  const id = ix.emails.get(email.trim().toLowerCase());
  return id ? ix.records.get(id)?.object ?? null : null;
}

export interface Summary {
  id: string;
  title: string;
  kinds: string[];
  type?: string;
  stub?: boolean;
  archived?: boolean;
  /** When it last changed (or was made): what lists of connections are ordered by, newest first. */
  updated?: string;
}

export function summary(o: Entity): Summary {
  return {
    id: o.id, title: titleOf(o), kinds: profilesOf(o), type: o.type, updated: o.updated,
    ...(o.stub ? { stub: true } : {}), ...(o.archived ? { archived: true } : {}),
  };
}

/**
 * Entities matching words, of a kind if asked: every word somewhere in the
 * title, the text properties, or the body. Titles first, then the rest.
 */
export function findEntities(options: { q?: string; kind?: string; limit?: number; archived?: boolean; prefer?: string; near?: Set<string> } = {}): Summary[] {
  const words = (options.q ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const found: { s: Summary; score: number }[] = [];
  for (const { object: o } of load().records.values()) {
    if (o.archived && !options.archived) continue;
    if (options.kind && !profilesOf(o).includes(options.kind)) continue;
    const title = titleOf(o).toLowerCase();
    const rest = [JSON.stringify(o.properties), o.content ?? ""].join(" ").toLowerCase();
    if (!words.every((w) => title.includes(w) || rest.includes(w))) continue;
    // A title that starts with what was typed, then one with a word that does,
    // then one holding it anywhere, then a match only in its other words: "chu"
    // finds Chuck before dschumacher@…. Within each, the kind preferred first
    // (people, for an @).
    const wordStart = (w: string) => new RegExp(`(^|[^\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u").test(title);
    const score = words.length === 0 ? 0
      : title.startsWith(words[0]!) && words.every((w) => title.includes(w)) ? 4
      : words.every(wordStart) ? 3
      : words.every((w) => title.includes(w)) ? 2 : 1;
    const preferred = options.prefer && profilesOf(o).includes(options.prefer) ? 1 : 0;
    // Tied to the project being worked in: ahead of all but a much closer match.
    const near = options.near?.has(o.id) ? 3 : 0;
    found.push({ s: summary(o), score: score * 2 + preferred + near });
  }
  found.sort((a, b) => b.score - a.score || a.s.title.localeCompare(b.s.title));
  return found.slice(0, options.limit ?? 50).map((f) => f.s);
}

/** How many things cite it with an @: each page, note, task or event once, however often it does. */
export function citations(id: string): number {
  const ix = load();
  let n = 0;
  for (const from of ix.incoming.get(id) ?? []) {
    const f = ix.records.get(from);
    if (f && !f.object.archived && f.relations.some((r) => r.to === id && r.type === "mentions")) n++;
  }
  return n;
}

export interface Connection {
  /** `field` for a declared reference (its key), `relation` for an edge (its type). */
  by: "field" | "relation";
  name: string;
  via?: string;
  /** Held by something else, so not to be undone here: the words of its text, or the calendar's event. */
  fixed?: "text" | "calendar";
  entity: Summary;
}

/**
 * Everything an entity touches, both ways: what its fields and edges point at,
 * and what points at it. "Who was at this event" is its `attendees` going out;
 * "what is this person in" is everything coming in.
 */
export function connections(id: string): { entity: Entity; out: Connection[]; in: Connection[] } {
  const ix = load();
  const rec = ix.records.get(id);
  if (!rec) throw new NotFound(`no entity ${id}`);
  const known = (to: string) => ix.records.get(to)?.object;
  // An event's people, as its profile names them, are the calendar's: read from it again each time it is looked at.
  const fromCalendar = (o: Entity, field: string): boolean => {
    if (!((o as Record<string, unknown>)["talaris:sources"] as { kind?: string }[] | undefined)?.some((s) => s.kind === "eds-event")) return false;
    const p = (o.type ? ix.types.get(o.type) : undefined)?.profiles?.event;
    return Boolean(p) && (p!.attendees === field || p!.organizer === field);
  };
  const byField = (o: Entity, field: string, other: Entity): Connection =>
    ({ by: "field", name: field, ...(fromCalendar(o, field) ? { fixed: "calendar" as const } : {}), entity: summary(other) });
  const byRelation = (r: Relation, other: Entity): Connection =>
    ({ by: "relation", name: r.type, ...(r.via ? { via: r.via } : {}), ...(r.via === "inline" ? { fixed: "text" as const } : {}), entity: summary(other) });
  const out: Connection[] = [];
  for (const { field, to } of referenceTargets(rec.object, ix.types)) {
    const t = known(to);
    if (t) out.push(byField(rec.object, field, t));
  }
  for (const r of rec.relations) {
    const t = known(r.to);
    if (t) out.push(byRelation(r, t));
  }
  const in_: Connection[] = [];
  for (const from of ix.incoming.get(id) ?? []) {
    const f = ix.records.get(from);
    if (!f) continue;
    for (const { field, to } of referenceTargets(f.object, ix.types)) {
      if (to === id) in_.push(byField(f.object, field, f.object));
    }
    for (const r of f.relations) {
      if (r.to === id) in_.push(byRelation(r, f.object));
    }
  }
  return { entity: rec.object, out, in: in_ };
}

// ------------------------------------------------------------ writing

const now = () => new Date().toISOString();

/*
 * A linked file (links.ts) is an attachment saying where a file is on disk;
 * whatever holds the link has the file read when it is looked at again, and
 * its bytes handed to whoever may read the thing. So a link is made only by
 * Talaris's own code — linking a file the person chose, moving one, putting
 * one back — never taken from a write: a plugin, a sync or Morgan writing a
 * task could otherwise name any file of the person's, and have it read and
 * carried off. A write that carries a link the thing already had, unchanged,
 * keeps it (a sync rewriting a task's files keeps their links).
 */
const LINK_MARKS = ["talaris:link", "talaris:missing"];
let trustedDepth = 0;
/** Writes made inside `f` may make links: Talaris's own linking, and a revived backup of the person's own. */
export function trusted<T>(f: () => T): T {
  trustedDepth++;
  try { return f(); } finally { trustedDepth--; }
}
const isAttachment = (x: unknown): x is Record<string, unknown> => Boolean(x) && typeof x === "object" && (x as { kind?: unknown }).kind === "attachment";
/** A write's properties, with any link it did not have before taken off. */
function withoutNewLinks(props: Record<string, unknown> | undefined, before: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!props || trustedDepth > 0) return props;
  const had = (key: string) => {
    const v = before?.[key];
    return (Array.isArray(v) ? v : v ? [v] : []).filter(isAttachment);
  };
  const clean = (key: string, x: unknown) => {
    if (!isAttachment(x) || !LINK_MARKS.some((m) => m in x)) return x;
    const link = x["talaris:link"] as { path?: unknown } | undefined;
    const same = had(key).some((a) => a.sha256 === x.sha256 && (a["talaris:link"] as { path?: unknown } | undefined)?.path === link?.path);
    if (same) return x;
    const { ["talaris:link"]: _l, ["talaris:missing"]: _m, ...rest } = x;
    return rest;
  };
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(props)) out[k] = Array.isArray(v) ? v.map((x) => clean(k, x)) : clean(k, v);
  return out;
}

export interface NewEntity {
  id?: string;
  /** What outside thing it is, its id worked out from that (`idFromKey`): two machines importing it make one. */
  source?: Source;
  type?: string;
  role?: Role;
  stub?: boolean;
  suggests?: string;
  properties?: Record<string, unknown>;
  /**
   * Values by what they are to the type's profile — `title`, `body`, `start`, `due`… — written where the type says
   * (profile.ts, `writeSlots`), under whatever its fields are called. What `properties` says outright comes on top.
   */
  slots?: Record<string, unknown>;
  content?: string;
  tags?: string[];
  sources?: Source[];
  [extra: string]: unknown;
}

/**
 * The id of the entity an outside thing becomes, the same on every machine: a UUID (v5's shape) from its kind and
 * key. Two machines mirroring one calendar event, one address-book card, or a plugin's one import, before either
 * has seen the other's, make one entity, whose fields sync then merges — not two (docs/SYNC.md, *Mirrors*, *Ids*).
 */
export function idFromKey(kind: string, key: string): string {
  const h = createHash("sha1").update(`talaris\0${kind}\0${key}`).digest();
  h[6] = (h[6]! & 0x0f) | 0x50;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

/**
 * Make an entity. A caller may name it (`id`): asked again with the same id,
 * it answers with the one already made rather than making a second. Or it may say what outside thing it is
 * (`source`): its id is then that thing's (`idFromKey`), and the source is kept with it.
 */
/**
 * Values by slot written as a type keeps them — the writing half of `titleOf`/`readSlot`. Each slot goes where the
 * role's profile says, else where the first of the type's profiles that has it says; a title no profile places is
 * written as `title`, which is where `titleOf` looks last. A slot nothing places is left out.
 */
export function slotted(t: EntityType | undefined, slots: Record<string, unknown>, profile?: string): { properties: Record<string, unknown>; content?: string } {
  const properties: Record<string, unknown> = {};
  let content: string | undefined;
  for (const [key, value] of Object.entries(slots)) {
    if (value === undefined) continue;
    const from = (profile && t?.profiles?.[profile]?.[key] !== undefined ? profile : undefined)
      ?? Object.keys(t?.profiles ?? {}).find((p) => t!.profiles![p]?.[key] !== undefined);
    if (!from) { if (key === "title") properties.title = value; continue; }
    const one = writeSlots(t, { [key]: value }, from);
    if (one.content !== undefined) content = one.content;
    for (const [f, v] of Object.entries(one.properties)) {
      properties[f] = v && typeof v === "object" && !Array.isArray(v) && properties[f] && typeof properties[f] === "object"
        ? { ...(properties[f] as Record<string, unknown>), ...(v as Record<string, unknown>) } : v;
    }
  }
  return { properties, ...(content !== undefined ? { content } : {}) };
}

export function createEntity(input: NewEntity): Entity {
  const ix = load();
  if (input.source && !input.id) {
    const { source, ...restOf } = input;
    const sources = [source, ...(input.sources ?? []).filter((s) => sourceKey(s) !== sourceKey(source))];
    return createEntity({ ...restOf, id: idFromKey(source.kind, source.key), sources });
  }
  if (input.id && ix.records.has(input.id)) return ix.records.get(input.id)!.object;
  const { id, role, sources, properties: named, slots, ...rest } = input;
  const type = input.stub && !input.type && !role ? undefined : input.type ?? typeFor(role ?? "note").id;
  if (type && !ix.types.has(type)) throw new Conflict(`no type ${type}`);
  // By slot: each value under the field its type gives it; then whatever was named outright.
  let given = named;
  if (slots) {
    const written = slotted(type ? ix.types.get(type) : undefined, slots, role ? PROFILE_OF[role] ?? undefined : undefined);
    given = { ...written.properties, ...(named ?? {}) };
    if (written.content !== undefined && rest.content === undefined) rest.content = written.content;
  }
  const properties = withoutNewLinks(given, undefined);
  for (const s of sources ?? []) {
    if (ix.sources.has(sourceKey(s))) throw new Conflict(`${s.kind} ${s.key} is already an entity`);
  }
  const o: Entity = {
    id: id ?? newId("e"),
    ...(type ? { type } : {}),
    ...rest,
    properties: keptOrganizations(type, properties ?? {}),
    created: now(),
    updated: now(),
    version: 1,
    ...(sources?.length ? { "talaris:sources": sources } : {}),
  };
  delete (o as { role?: unknown }).role;
  return changed(null, put({ object: o, relations: [] }));
}

export interface Patch {
  type?: string;
  properties?: Record<string, unknown>;
  content?: string | null;
  tags?: string[];
  archived?: boolean;
  stub?: boolean;
  sources?: Source[];
  /** Only if the entity is still at this version. */
  version?: number;
  [extra: string]: unknown;
}

/**
 * Change an entity. `properties` are merged — a key set to null is removed —
 * so a write names only what it changes, and what it does not know stays.
 */
export function updateEntity(id: string, patch: Patch): Entity {
  const ix = load();
  const rec = ix.records.get(id);
  if (!rec) throw new NotFound(`no entity ${id}`);
  const o = rec.object;
  if (patch.version !== undefined && patch.version !== o.version) {
    throw new Conflict(`entity ${id} has changed since version ${patch.version}`);
  }
  const { properties: given, content, sources, version: _v, ...rest } = patch;
  const kept = withoutNewLinks(given, o.properties);
  const properties = kept && keptOrganizations(patch.type ?? o.type, kept);
  const next: Entity = { ...o, ...rest, properties: { ...o.properties }, updated: now(), version: o.version + 1 };
  if (patch.type !== undefined && !ix.types.has(patch.type)) throw new Conflict(`no type ${patch.type}`);
  for (const [k, v] of Object.entries(properties ?? {})) {
    if (v === null || v === "") delete next.properties[k];
    else next.properties[k] = v;
  }
  if (content === null) delete next.content;
  else if (content !== undefined) next.content = content;
  if (patch.stub === false) delete next.stub;
  if (sources) {
    const all = [...sourcesOf(o)];
    for (const s of sources) {
      const owner = ix.sources.get(sourceKey(s));
      if (owner && owner !== id) throw new Conflict(`${s.kind} ${s.key} is already another entity`);
      if (!all.some((x) => sourceKey(x) === sourceKey(s))) all.push(s);
    }
    next["talaris:sources"] = all;
  }
  return changed(o, put({ object: next, relations: rec.relations }));
}

/**
 * Sync's way in (sync-apply.ts): an entity as another machine's records left it, written as it is — through the
 * index and the change feed (a follower here, a plugin, hears it), but not through the hooks a change made here
 * goes through: what they would do (a completed task's next occurrence) the other machine did, and its records
 * bring that too. Its fields as the records keep them (`flat`): `p.<key>` a property, `relations` the edges.
 */
export function readFlat(id: string): Record<string, unknown> | null {
  const ix = load();
  return flat(ix.records.get(id), ix.types)?.fields ?? null;
}
export function setsOf(type: string | undefined): Set<string> {
  const ix = load();
  const sets = new Set(["tags", "talaris:sources", "relations"]);
  for (const f of (type ? ix.types.get(type) : undefined)?.fields ?? []) if (f.many) sets.add(`p.${f.key}`);
  return sets;
}
export function writeFlat(id: string, fields: Record<string, unknown>): Entity {
  const ix = load();
  const was = ix.records.get(id)?.object;
  const object: Entity = { id, properties: {} } as Entity;
  let relations: Relation[] = [];
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined) continue;
    if (k.startsWith("p.")) object.properties[k.slice(2)] = v;
    else if (k === "relations") relations = (Array.isArray(v) ? v : []).map((x) => (typeof x === "string" ? JSON.parse(x) : x) as Relation);
    else (object as Record<string, unknown>)[k] = v;
  }
  object.created = (object.created as string | undefined) ?? was?.created ?? now();
  object.updated = now();
  object.version = (was?.version ?? 0) + 1;
  return put({ object, relations });
}
export function deleteFlat(id: string): void {
  if (load().records.has(id)) deleteEntity(id);
}

/** Removed for good. What pointed at it now points at nothing, and says so when read. */
export function deleteEntity(id: string): void {
  const ix = load();
  if (!ix.records.has(id)) throw new NotFound(`no entity ${id}`);
  // Its files go with it, unless something else still names them (`forgetFiles`).
  const files = hashesNamed(ix.records.get(id)!.object.properties);
  indexOut(ix, id);
  rmSync(join(dir("objects"), safe(id)), { force: true });
  record(id, "delete");
  writeRecord({ of: `e:${id}`, gone: true });
  if (files.length) forgetFiles(files);
}

/** The hashes of the files a property bag names. */
function hashesNamed(props: Record<string, unknown> | undefined): string[] {
  const out: string[] = [];
  for (const v of Object.values(props ?? {})) {
    for (const x of Array.isArray(v) ? v : [v]) {
      if (x && typeof x === "object" && (x as { kind?: string }).kind === "attachment" && typeof (x as { sha256?: unknown }).sha256 === "string") out.push((x as { sha256: string }).sha256);
    }
  }
  return out;
}

const sameEdge = (a: Relation, b: Relation) => a.to === b.to && a.type === b.type && (a.via ?? "") === (b.via ?? "") && (a.field ?? "") === (b.field ?? "");

/** An edge from one entity to another. Making the same one twice is one edge. */
export function link(r: Relation): Relation {
  const ix = load();
  const rec = ix.records.get(r.from);
  if (!rec) throw new NotFound(`no entity ${r.from}`);
  if (!ix.records.has(r.to)) throw new NotFound(`no entity ${r.to}`);
  if (!r.type) throw new Conflict("a relation has a type");
  if (rec.relations.some((x) => sameEdge(x, r))) return r;
  put({ object: { ...rec.object, updated: now(), version: rec.object.version + 1 }, relations: [...rec.relations, r] });
  return r;
}

/**
 * Connect one entity to another the way the format would want it said: in a
 * field its type declares for that kind of thing, where there is one (a note's
 * `people`, an event's `attendees`), else as an edge. A declared reference is
 * what other tools keep — Hermes stores fields and mentions, and carries a bare
 * edge without showing it — and the format says not to state it twice.
 */
export function connect(from: string, to: string, edge: { type?: string; via?: string } = {}): Connection {
  const ix = load();
  const rec = ix.records.get(from);
  const target = ix.records.get(to)?.object;
  if (!rec) throw new NotFound(`no entity ${from}`);
  if (!target) throw new NotFound(`no entity ${to}`);
  const type = rec.object.type ? ix.types.get(rec.object.type) : undefined;
  const field = type?.fields.find((f) => f.kind === "reference" && f.targetType && f.targetType === target.type);
  if (field) {
    const v = rec.object.properties[field.key];
    const list = Array.isArray(v) ? v : v ? [v] : [];
    if (!list.includes(to)) updateEntity(from, { properties: { [field.key]: field.many ? [...list, to] : to } });
    return { by: "field", name: field.key, entity: summary(target) };
  }
  link({ from, to, type: edge.type || "links", via: edge.via ?? "edge" });
  return { by: "relation", name: edge.type || "links", via: edge.via ?? "edge", entity: summary(target) };
}

/** Undo a connection, field or edge, whichever it was. What its words make stays: that is theirs, while they say it. */
export function disconnect(from: string, to: string): void {
  const ix = load();
  const rec = ix.records.get(from);
  if (!rec) throw new NotFound(`no entity ${from}`);
  const type = rec.object.type ? ix.types.get(rec.object.type) : undefined;
  const props: Record<string, unknown> = {};
  for (const f of type?.fields ?? []) {
    if (f.kind !== "reference") continue;
    const v = rec.object.properties[f.key];
    if (Array.isArray(v) && v.includes(to)) props[f.key] = v.filter((x) => x !== to).length ? v.filter((x) => x !== to) : null;
    else if (v === to) props[f.key] = null;
  }
  if (Object.keys(props).length) updateEntity(from, { properties: props });
  const after = load().records.get(from)!;
  const kept = after.relations.filter((x) => x.to !== to || x.via === "inline");
  if (kept.length !== after.relations.length) put({ object: { ...after.object, updated: now(), version: after.object.version + 1 }, relations: kept });
}

/**
 * The edges an entity's text makes (`mentions`, `via: "inline"`), set to
 * exactly these: the others it has are left alone. Unchanged, nothing is
 * written. Not a change of the entity's own, so its hooks are not run again.
 */
export function setInlineRelations(from: string, edges: { to: string; field: string }[]): void {
  const ix = load();
  const rec = ix.records.get(from);
  if (!rec) return;
  const others = rec.relations.filter((r) => r.via !== "inline");
  const inline = edges.map((e) => ({ from, to: e.to, type: "mentions", via: "inline", field: e.field }));
  const before = rec.relations.filter((r) => r.via === "inline").map((r) => `${r.to} ${r.field}`).sort().join("|");
  const after = inline.map((r) => `${r.to} ${r.field}`).sort().join("|");
  if (before === after) return;
  put({ object: rec.object, relations: [...others, ...inline] });
}

export function unlink(r: Relation): void {
  const ix = load();
  const rec = ix.records.get(r.from);
  if (!rec) throw new NotFound(`no entity ${r.from}`);
  const kept = rec.relations.filter((x) => !(x.to === r.to && (!r.type || x.type === r.type)));
  if (kept.length === rec.relations.length) return;
  put({ object: { ...rec.object, updated: now(), version: rec.object.version + 1 }, relations: kept });
}

// ------------------------------------------------------------ people and events

/**
 * The person with this email: known already, or made now. A name given later
 * fills an empty one, never replaces one somebody chose.
 */
/**
 * Addresses that are not anybody: a calendar's own (Google gives every shared
 * calendar and every room an address, and they turn up as invitees), and the
 * no-reply kind. An event's people are made from its invitees, so these are
 * left out there rather than made into people.
 */
const NOT_A_PERSON = /@(group|resource|import|group\.v)\.calendar\.google\.com$|^(no-?reply|do-?not-?reply|calendar-notification)@/i;
export const isPersonAddress = (email: string): boolean => /@/.test(email) && !NOT_A_PERSON.test(email.trim());

/** A name that is only an address — what a person is called until their name is known. */
const onlyAddress = (title: unknown): boolean => typeof title !== "string" || !title.trim() || /^[^\s@]+@[^\s@]+$/.test(title.trim());

export function personFor(email: string, name?: string, extra: { sources?: Source[] } = {}): Entity {
  const known = byEmail(email);
  if (known) {
    const type = typeFor("person");
    const titleKey = String(type.profiles?.contact?.title ?? "title");
    // Known by name once a name is known: an address stands in only until then.
    const real = name && !/@/.test(name) ? spokenName(name) : "";
    if (real && onlyAddress(known.properties[titleKey]) && known.type === type.id) return updateEntity(known.id, { properties: { [titleKey]: real } });
    return known;
  }
  const type = typeFor("person");
  const contact = type.profiles?.contact ?? {};
  return createEntity({
    type: type.id,
    properties: { [String(contact.title ?? "title")]: name ? spokenName(name) : email, [String(contact.email ?? "emails")]: [email.trim()] },
    sources: extra.sources,
  });
}

export interface MirroredEvent {
  /** Where it lives: the calendar's own id for it. */
  source: Source;
  /**
   * What else it is known by — its iCalendar UID, the same in every account
   * that sees it — so one meeting seen through two accounts is one entity.
   */
  also?: Source[];
  title: string;
  start?: string;
  end?: string;
  allDay?: boolean;
  location?: string;
  organizer?: { email: string; name?: string };
  attendees?: { email: string; name?: string; status?: string }[];
  /** One of a series: its entity stands for them all, its start the next to come (calendar_panel.py, mirrored). */
  recurring?: boolean;
}

/**
 * An event from a calendar, as an entity: made the first time, brought up to
 * date after. Only what the calendar owns is overwritten; anything Talaris
 * added — notes, links, tags — is left. Its people are made or found by email.
 * Unchanged, it is not written at all.
 */
export function mirrorEvent(e: MirroredEvent): Entity {
  const type = typeFor("event");
  const organizer = e.organizer?.email && isPersonAddress(e.organizer.email) ? personFor(e.organizer.email, e.organizer.name).id : undefined;
  const seen = new Set<string>();
  const attendees: string[] = [];
  const attendance: Record<string, string> = {};
  for (const a of e.attendees ?? []) {
    if (!a.email || !isPersonAddress(a.email)) continue;
    const p = personFor(a.email, a.name).id;
    if (seen.has(p)) continue;
    seen.add(p);
    attendees.push(p);
    if (a.status) attendance[p] = a.status;
  }
  const properties: Record<string, unknown> = {
    title: e.title || "Untitled",
    start: e.start ?? null,
    end: e.end ?? null,
    allDay: e.allDay ? true : null,
    location: e.location || null,
    organizer: organizer ?? null,
    attendees: attendees.length ? attendees : null,
  };
  const sources = [e.source, ...(e.also ?? [])];
  const known = sources.map(bySource).find((x) => x) ?? null;
  const recurring = e.recurring ? true : undefined;
  // A meeting another app keeps in step, joined to this account's event (own-calendar.ts, joinAccountTwins), when that
  // turns out to be a series: its times are its own, never moved on to the series' next — said so, and left.
  if (known && recurring && Object.keys(known.properties).some((k) => k.endsWith(":link") && !k.startsWith("talaris:"))) {
    return known["talaris:recurring"] === true ? known : updateEntity(known.id, { "talaris:recurring": true });
  }
  if (!known) {
    const clean = Object.fromEntries(Object.entries(properties).filter(([, v]) => v !== null));
    // At the event's own id (its iCalendar UID), so a machine mirroring the same calendar makes the same entity.
    const uid = sources.find((s) => s.kind === "ical-uid");
    return createEntity({ ...(uid ? { id: idFromKey(uid.kind, uid.key) } : {}), type: type.id, properties: clean, sources, ...(attendees.length ? { "talaris:attendance": attendance } : {}), ...(recurring ? { "talaris:recurring": true } : {}) });
  }
  const newSource = sources.some((s) => !sourcesOf(known).some((x) => sourceKey(x) === sourceKey(s)));
  const changed = newSource || Object.entries(properties).some(([k, v]) => JSON.stringify(known.properties[k] ?? null) !== JSON.stringify(v))
    || JSON.stringify(known["talaris:attendance"] ?? {}) !== JSON.stringify(attendees.length ? attendance : {})
    || known["talaris:recurring"] !== recurring;
  if (!changed) return known;
  return updateEntity(known.id, { properties, sources, "talaris:attendance": attendees.length ? attendance : undefined, "talaris:recurring": recurring });
}

// ------------------------------------------------------------ attachments

/**
 * A file kept for an entity, by its hash: the same file twice is stored once.
 * Answers the attachment value to put in a field.
 */
export function putFile(bytes: Buffer, filename: string, mediaType?: string): Attachment {
  load();
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const path = join(dir("blobs"), sha256);
  if (!existsSync(path)) writeAtomic(path, seal(storeKey(), bytes));
  return { kind: "attachment", filename, ...(mediaType ? { mediaType } : {}), sha256 };
}

export function getFile(sha256: string): Buffer | null {
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new NotFound(`no file ${sha256}`);
  const path = join(dir("blobs"), sha256);
  if (!existsSync(path)) return null;
  const bytes = unseal(storeKey(), readFileSync(path));
  if (createHash("sha256").update(bytes).digest("hex") !== sha256) throw new Conflict(`file ${sha256} does not match its hash`);
  return bytes;
}

export function allRecords(): Record_[] {
  return [...load().records.values()];
}

/**
 * Files no entity names any more, freed (*Files*: a file nothing names is the
 * producer's to free). Only the hashes given are looked at — those an
 * attachment was just taken away from — and one still named anywhere stays.
 */
export function forgetFiles(hashes: string[]): string[] {
  const named = new Set<string>();
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (v && typeof v === "object") {
      const a = v as { kind?: string; sha256?: unknown };
      // A link keeps no copy (links.ts): only a value the store holds the bytes for keeps them here.
      if (a.kind === "attachment" && typeof a.sha256 === "string" && !(v as Record<string, unknown>)["talaris:link"]) named.add(a.sha256);
    }
  };
  for (const r of load().records.values()) for (const v of Object.values(r.object.properties ?? {})) walk(v);
  const freed: string[] = [];
  for (const h of new Set(hashes)) {
    if (!/^[0-9a-f]{64}$/.test(h) || named.has(h)) continue;
    rmSync(join(dir("blobs"), h), { force: true });
    freed.push(h);
  }
  return freed;
}

export function fileHashes(): string[] {
  load();
  return readdirSync(dir("blobs")).filter((n) => /^[0-9a-f]{64}$/.test(n));
}

/**
 * People made, before it was known better, from addresses that are nobody's
 * (`isPersonAddress`): taken out of the events that list them, then gone.
 * Run as the core starts; with none left, it costs one look at the people.
 * Answers how many went.
 */
export function forgetNonPeople(): number {
  const type = typeFor("person");
  const emailKey = String(type.profiles?.contact?.email ?? "emails");
  const gone = new Set<string>();
  for (const { object: o } of load().records.values()) {
    if (o.type !== type.id) continue;
    const emails = (Array.isArray(o.properties[emailKey]) ? o.properties[emailKey] : []) as string[];
    if (emails.length && emails.every((e) => !isPersonAddress(String(e)))) gone.add(o.id);
  }
  if (!gone.size) return 0;
  for (const { object: o } of [...load().records.values()]) {
    if (gone.has(o.id)) continue;
    const patch: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o.properties)) {
      if (Array.isArray(v) && v.some((x) => gone.has(x as string))) {
        const rest = v.filter((x) => !gone.has(x as string));
        patch[k] = rest.length ? rest : null;
      } else if (typeof v === "string" && gone.has(v)) patch[k] = null;
    }
    if (Object.keys(patch).length) updateEntity(o.id, { properties: patch });
  }
  for (const id of gone) deleteEntity(id);
  return gone.size;
}

// ------------------------------------------------------------ people

export interface PersonRow {
  id: string;
  title: string;
  /** The first of their organizations by name, and all of them as things. */
  organization?: string;
  organizations?: { id: string; title: string }[];
  role?: string;
  email?: string;
  /** Their picture, a kept file by hash (`GET /files/:sha`). */
  image?: string;
  updated: string;
  /** Contact cards they are tied to: "book/uid", as the address books know them. */
  ties: string[];
  /** Not to be offered contact cards to tie to (`talaris:noContact`). */
  noContact?: boolean;
  /** When they were first in Talaris. */
  created: string;
  /** Edited in Talaris: changed here by hand, or given anything an address book, a calendar or mail would not — an
   *  organization, a project or any other field, notes, tags, a voice, links of theirs or anything made here linking to them. */
  edited?: boolean;
}

// ------------------------------------------------------------ organizations

const isOrganization = (o: Entity) => Boolean(o.type && load().types.get(o.type)?.profiles?.organization);

/** The organization of this name, without regard to case; made if there is none. */
function organizationNamed(name: string): Entity {
  const low = name.trim().toLowerCase();
  for (const { object: o } of load().records.values()) {
    if (isOrganization(o) && !o.archived && !o.stub && titleOf(o).trim().toLowerCase() === low) return o;
  }
  return createEntity({ role: "organization", properties: { [String(typeFor("organization").profiles?.organization?.title ?? "title")]: name.trim() } });
}

/**
 * A person's organizations as things, whatever said them. An address book, a
 * form or an older record says a name; held in a reference to an organization,
 * that name is the thing of that name, found or made, so there is one place
 * that turns words into one.
 */
function keptOrganizations(typeId: string | undefined, props: Record<string, unknown>): Record<string, unknown> {
  const ix = load();
  const type = typeId ? ix.types.get(typeId) : undefined;
  const key = type?.profiles?.contact?.organization;
  if (typeof key !== "string" || !(key in props)) return props;
  const f = type!.fields.find((x) => x.key === key);
  if (f?.kind !== "reference" || !(f.targetType && ix.types.get(f.targetType)?.profiles?.organization)) return props;
  const v = props[key];
  const said = (Array.isArray(v) ? v : v === null || v === undefined ? [] : [v]).filter((x): x is string => typeof x === "string" && Boolean(x.trim()));
  const ids = [...new Set(said.map((x) => (ix.records.has(x) ? x : organizationNamed(x).id)))];
  return { ...props, [key]: ids.length ? (f.many === false ? ids[0] : ids) : null };
}

/** The organizations a person is at: the things their field points at. */
export function organizationsOf(o: Entity): { id: string; title: string }[] {
  const ix = load();
  const key = (o.type ? ix.types.get(o.type) : undefined)?.profiles?.contact?.organization;
  const v = typeof key === "string" ? o.properties[key] : undefined;
  const out: { id: string; title: string }[] = [];
  for (const id of Array.isArray(v) ? v : v ? [v] : []) {
    const org = typeof id === "string" ? ix.records.get(id)?.object : undefined;
    if (org) out.push({ id: org.id, title: titleOf(org) });
  }
  return out;
}

export interface OrganizationRow { id: string; title: string; mine?: boolean }

/** Every organization, people or none: what People groups under, and shows when it has nobody yet. */
export function listOrganizations(): OrganizationRow[] {
  const out: OrganizationRow[] = [];
  for (const { object: o } of load().records.values()) {
    if (isOrganization(o) && !o.archived && !o.stub) out.push({ id: o.id, title: titleOf(o), ...(o["talaris:mine"] ? { mine: true } : {}) });
  }
  return out.sort((a, b) => a.title.localeCompare(b.title));
}

/**
 * The organizations that are the person's own — work, a board they sit on —
 * marked in People, for its "My organizations" filter: each one marked, by
 * name here, as the page has them.
 */
export function myOrganizations(): string[] {
  return listOrganizations().filter((o) => o.mine).map((o) => o.title);
}
export function setMyOrganizations(names: string[]): string[] {
  const low = new Set(names.filter((n) => typeof n === "string" && n.trim()).map((n) => n.trim().toLowerCase()));
  for (const o of listOrganizations()) {
    const on = low.has(o.title.trim().toLowerCase());
    if (on !== Boolean(o.mine)) updateEntity(o.id, { "talaris:mine": on ? true : undefined });
  }
  return myOrganizations();
}

/**
 * What came before organizations were things, made so: a person's words become
 * the organization of that name, and the names once marked as one's own mark
 * those. Run at each start, and does nothing once there is nothing to do.
 */
export function settleOrganizations(): void {
  const ix = load();
  for (const { object: o } of [...ix.records.values()]) {
    const key = (o.type ? ix.types.get(o.type) : undefined)?.profiles?.contact?.organization;
    if (typeof key !== "string") continue;
    const v = o.properties[key];
    if ((typeof v === "string" && !ix.records.has(v)) || (Array.isArray(v) && v.some((x) => typeof x === "string" && !ix.records.has(x)))) updateEntity(o.id, { properties: { [key]: v } });
  }
  const prefs = sealedList<{ id?: string; names?: string[] }>("people-prefs").find((x) => x.id === "mine");
  if (prefs?.names?.length) {
    for (const name of prefs.names) updateEntity(organizationNamed(name).id, { "talaris:mine": true });
    sealedPut("people-prefs", "mine", { id: "mine", names: [] });
  }
}

/** Every person, as People lists them: enough to group, sort and show a row. */

export function listPeople(): PersonRow[] {
  const type = typeFor("person");
  const c = type.profiles?.contact ?? {};
  const titleKey = String(c.title ?? "title"), emailKey = String(c.email ?? "emails");
  const out: PersonRow[] = [];
  for (const { object: o } of load().records.values()) {
    if (o.type !== type.id || o.stub || o.archived) continue;
    const p = o.properties;
    const emails = Array.isArray(p[emailKey]) ? (p[emailKey] as unknown[]).map(String) : [];
    const image = p.image as { sha256?: string } | undefined;
    const ties = ((o["talaris:sources"] as Source[] | undefined) ?? []).filter((s) => s.kind === "eds-contact").map((s) => s.key);
    const orgs = organizationsOf(o);
    // What comes in by itself (an address book's card, mail, a calendar) is a name, addresses, phones and a role;
    // anything else, or a hand's change (`talaris:edited`, PATCH /entities/:id), is edited in Talaris.
    const comesBy = new Set([titleKey, emailKey, String(c.phone ?? "phones"), "role"]);
    const edited = Boolean(o["talaris:edited"]) || orgs.length > 0 || Boolean(String(o.content ?? "").trim()) || Boolean(o.tags?.length)
      || Boolean(o["talaris:voice"])
      || Object.entries(p).some(([k, v]) => !comesBy.has(k) && !(v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length)))
      || Boolean(load().records.get(o.id)?.relations?.length)
      // Linked to from something made here — not a calendar's event listing them, nor anything else an account brings.
      || [...(load().incoming.get(o.id) ?? [])].some((from) => { const f = load().records.get(from)?.object; return f && !(f["talaris:sources"] as Source[] | undefined)?.length; });
    out.push({
      id: o.id, title: String(p[titleKey] ?? "") || emails[0] || "Unnamed", updated: o.updated, created: o.created, ties,
      ...(edited ? { edited: true } : {}),
      ...(orgs.length ? { organization: orgs[0]!.title, organizations: orgs } : {}),
      ...(typeof p.role === "string" && p.role.trim() ? { role: p.role.trim() } : {}),
      ...(emails[0] ? { email: emails[0] } : {}),
      ...(image?.sha256 ? { image: image.sha256 } : {}),
      ...(o["talaris:noContact"] ? { noContact: true } : {}),
    });
  }
  return out.sort((a, b) => a.title.localeCompare(b.title));
}

/** A person tied to a contact card ("book/uid"), or untied from it. Nothing of the card is copied. */
export function tieContact(id: string, key: string, on: boolean): Entity {
  const o = getEntity(id);
  if (o.type !== typeFor("person").id) throw new Conflict("only a person is tied to a contact");
  if (!/^[^/]+\/.+/.test(key)) throw new Conflict("a card is known by its book and its id");
  const sources = ((o["talaris:sources"] as Source[] | undefined) ?? []).filter((s) => !(s.kind === "eds-contact" && s.key === key));
  return updateEntity(id, { "talaris:sources": on ? [...sources, { kind: "eds-contact", key }] : sources });
}

/** The other people tied to a card this one is tied to: the same person twice, each card by its key. */
export function sharingCards(id: string): { id: string; title: string; key: string }[] {
  const o = getEntity(id);
  const mine = new Set(((o["talaris:sources"] as Source[] | undefined) ?? []).filter((s) => s.kind === "eds-contact").map((s) => s.key));
  if (!mine.size) return [];
  const out: { id: string; title: string; key: string }[] = [];
  for (const { object: x } of load().records.values()) {
    if (x.id === id || x.type !== o.type || x.stub || x.archived) continue;
    const key = ((x["talaris:sources"] as Source[] | undefined) ?? []).find((s) => s.kind === "eds-contact" && mine.has(s.key))?.key;
    if (key) out.push({ id: x.id, title: titleOf(x), key });
  }
  return out;
}

/** Cards a person was deleted from: not brought back as people on the next reading. */
const FORGOTTEN = "forgotten-cards";

export interface Card {
  key: string;
  name?: string;
  emails?: string[];
  phones?: string[];
  org?: string;
  role?: string;
}

/**
 * An address-book card as a person: the one already tied to it; else the
 * one with its address, tied to it now; else one made from it, tied. What
 * the card says fills only what the person has empty. A card forgotten (its
 * person deleted) and a person marked never to be offered a contact are left
 * alone. Answers the person, or null.
 */
export function personFromCard(card: Card): Entity | null {
  if (!/^[^/]+\/.+/.test(card.key)) throw new Conflict("a card is known by its book and its id");
  const source: Source = { kind: "eds-contact", key: card.key };
  // A card's key is its address book's id here and the account's own id for the card; the book's id is this
  // machine's (Evolution's), the card's the account's — the same on every machine signed in to it. So a card is
  // known, and a person deleted remembered, by the card's own id too: on another machine, the same card.
  const cardId = card.key.slice(card.key.indexOf("/") + 1);
  const sameCard = (key: string) => key === card.key || key.slice(key.indexOf("/") + 1) === cardId;
  if (sealedList<{ key: string }>(FORGOTTEN).some((f) => sameCard(f.key))) return null;
  const tied = bySource(source);
  if (tied) return tied;
  const elsewhere = allRecords().map((r) => r.object).find((o) =>
    ((o["talaris:sources"] as Source[] | undefined) ?? []).some((x) => x.kind === "eds-contact" && sameCard(x.key)));
  if (elsewhere) {
    const sources = ((elsewhere["talaris:sources"] as Source[] | undefined) ?? []);
    return updateEntity(elsewhere.id, { "talaris:sources": [...sources, source] });
  }
  const type = typeFor("person");
  const c = type.profiles?.contact ?? {};
  const titleKey = String(c.title ?? "title"), emailKey = String(c.email ?? "emails"), phoneKey = String(c.phone ?? "phones");
  const emails = (card.emails ?? []).map((e) => e.trim().toLowerCase()).filter((e) => e.includes("@") && isPersonAddress(e));
  const found = emails.map((e) => byEmail(e)).find((x) => x && x.type === type.id) ?? null;
  if (found?.["talaris:noContact"]) return null;
  const name = (card.name ?? "").trim();
  if (!found && !name && !emails.length) return null;
  const fill = (o: Entity | null): Record<string, unknown> => {
    const p = o?.properties ?? {};
    const out: Record<string, unknown> = {};
    const empty = (k: string) => p[k] === undefined || p[k] === null || p[k] === "" || (Array.isArray(p[k]) && !(p[k] as unknown[]).length);
    if (name && (empty(titleKey) || /^[^\s@]+@[^\s@]+$/.test(String(p[titleKey] ?? "")))) out[titleKey] = name;
    const had = new Set(((p[emailKey] as string[] | undefined) ?? []).map((e) => e.toLowerCase()));
    const moreEmails = emails.filter((e) => !had.has(e));
    if (moreEmails.length) out[emailKey] = [...(p[emailKey] as string[] | undefined ?? []), ...moreEmails];
    if (card.phones?.length && empty(phoneKey)) out[phoneKey] = card.phones;
    if (card.org && empty("organization")) out.organization = card.org;
    if (card.role && empty("role")) out.role = card.role;
    return out;
  };
  if (found) {
    const sources = ((found["talaris:sources"] as Source[] | undefined) ?? []);
    return updateEntity(found.id, { properties: fill(found), "talaris:sources": [...sources, source] });
  }
  // At the card's own id (its uid, without the book it is in), so a machine with the same address book makes the
  // same person.
  return createEntity({ id: idFromKey("eds-contact", cardId), type: type.id, properties: fill(null), sources: [source] });
}

/** A person deleted: the cards they were tied to are not to make them again. */
export function forgetCardsOf(id: string): void {
  const o = getEntity(id);
  for (const s of ((o["talaris:sources"] as Source[] | undefined) ?? []).filter((x) => x.kind === "eds-contact")) {
    sealedPut(FORGOTTEN, s.key.replace(/[^A-Za-z0-9_-]/g, "_"), { key: s.key });
  }
}

