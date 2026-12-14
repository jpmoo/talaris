// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

// Paths and the key are decided at import: the sandbox and a test key first.
// Under TALARIS_KEY nothing touches the real keyring.
const sandbox = mkdtempSync(join(tmpdir(), "talaris-entities-"));
process.env.TALARIS_DATA_DIR = join(sandbox, "data");
process.env.TALARIS_PROJECTS = join(sandbox, "Projects");
process.env.TALARIS_CONFIG_DIR = join(sandbox, "config");
process.env.TALARIS_STATE_DIR = join(sandbox, "state");
process.env.TALARIS_KEY = randomBytes(32).toString("base64");

const seal = await import("../src/seal.js");
const vault = await import("../src/vault.js");
const entities = await import("../src/entities.js");
const ix = await import("../src/interchange.js");

after(() => rmSync(sandbox, { recursive: true, force: true }));

// The hooks that keep the store consistent, as the core starts them (start.ts).
(await import("../src/start.js")).startCore();

test("sealing round-trips, and the wrong key is refused rather than read", () => {
  const k = randomBytes(32);
  const sealed = seal.seal(k, "the roofer is Tuesday");
  assert.ok(seal.isSealed(sealed));
  assert.equal(seal.unseal(k, sealed).toString(), "the roofer is Tuesday");
  assert.throws(() => seal.unseal(randomBytes(32), sealed), /different key/);
});

test("a recovery key opens what was sealed to its public half, and nothing else does", () => {
  const { recoveryKey, publicKey } = seal.newRecovery();
  assert.match(recoveryKey, /^([A-Z2-7]{4}-){12}[A-Z2-7]{4}$/);
  assert.equal(seal.recoveryPublic(recoveryKey), publicKey);
  const sealed = seal.sealTo(publicKey, "backup");
  assert.equal(seal.unsealWith(recoveryKey.toLowerCase().replace(/-/g, " "), sealed).toString(), "backup", "forgiving of how it is typed");
  assert.throws(() => seal.unsealWith(seal.newRecovery().recoveryKey, sealed), /does not open/);
});

test("nothing in the store is readable on disk", () => {
  const p = entities.personFor("ada@example.com", "Ada Lovelace");
  const raw = readFileSync(join(process.env.TALARIS_DATA_DIR!, "entities", "objects", p.id));
  assert.ok(seal.isSealed(raw));
  assert.ok(!raw.toString("latin1").includes("Lovelace"));
});

test("the recovery key is shown until kept, then nowhere; it can open the store's key", () => {
  const state = vault.recoveryState();
  assert.equal(state.locked, null);
  assert.ok(state.pending, "pending until it is said to be kept");
  const recoveryKey = state.pending!;
  vault.recoveryKept();
  assert.equal(vault.recoveryState().pending, null);
  vault.forgetKeyForTests();
  vault.unlock(recoveryKey);
  assert.ok(entities.findEntities({ q: "ada" }).length >= 1, "the store opens with the key the recovery key unsealed");
  assert.throws(() => vault.unlock(seal.newRecovery().recoveryKey), /not this store's recovery key/);
});

test("kinds are read from types, never from names", () => {
  const person = entities.typeFor("person");
  entities.putType({ ...person, name: "Contact" });
  entities.reloadEntities();
  assert.equal(entities.typeFor("person").name, "Contact");
  assert.ok(entities.profilesOf(entities.personFor("ada@example.com")).includes("contact"));
  entities.putType({ ...person, name: "Person" });
});

test("an event's invitees are people it references, made or found by email", () => {
  const source = { kind: "eds-event", key: "cal-1/uid-1" };
  const e = entities.mirrorEvent({
    source, title: "Board meeting", start: "2026-10-27T09:00", end: "2026-10-27T10:00",
    organizer: { email: "ADA@example.com" },
    attendees: [{ email: "ada@example.com", status: "accepted" }, { email: "grace@example.com", name: "Grace Hopper" }],
  });
  const ada = entities.byEmail("ada@example.com")!;
  assert.equal(entities.titleOf(ada), "Ada Lovelace", "an existing person is found, not made again");
  const people = entities.connections(e.id).out.filter((c) => c.name === "attendees").map((c) => c.entity.title).sort();
  assert.deepEqual(people, ["Ada Lovelace", "Grace Hopper"]);
  const adaIn = entities.connections(ada.id).in.map((c) => `${c.name}:${c.entity.title}`).sort();
  assert.deepEqual(adaIn, ["attendees:Board meeting", "organizer:Board meeting"]);
  // Mirrored again, unchanged: not written. Changed: only what the calendar owns.
  entities.updateEntity(e.id, { tags: ["governance"] });
  const before = entities.getEntity(e.id).version;
  entities.mirrorEvent({ source, title: "Board meeting", start: "2026-10-27T09:00", end: "2026-10-27T10:00",
    organizer: { email: "ada@example.com" }, attendees: [{ email: "ada@example.com", status: "accepted" }, { email: "grace@example.com" }] });
  assert.equal(entities.getEntity(e.id).version, before, "unchanged is not a write");
  entities.mirrorEvent({ source, title: "Board meeting (moved)", start: "2026-10-28T09:00", attendees: [{ email: "grace@example.com" }] });
  const after = entities.getEntity(e.id);
  assert.equal(after.properties.title, "Board meeting (moved)");
  assert.deepEqual(after.tags, ["governance"], "what Talaris added stays");
  assert.equal(after.properties.organizer, undefined);
});

test("one meeting seen through two accounts is one entity, known by both", () => {
  const a = entities.mirrorEvent({ source: { kind: "eds-event", key: "google/u-77" }, also: [{ kind: "ical-uid", key: "u-77" }], title: "Shared" });
  const b = entities.mirrorEvent({ source: { kind: "eds-event", key: "m365/u-77" }, also: [{ kind: "ical-uid", key: "u-77" }], title: "Shared" });
  assert.equal(a.id, b.id);
  assert.equal(entities.bySource({ kind: "eds-event", key: "m365/u-77" })?.id, a.id);
});

test("a mirrored event, card or import has the id its outside key gives, the same on every machine", () => {
  const id = entities.idFromKey("ical-uid", "u-sync-1");
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(entities.idFromKey("ical-uid", "u-sync-1"), id, "the same key, the same id");
  assert.notEqual(entities.idFromKey("eds-contact", "u-sync-1"), id, "another kind, another id");
  const e = entities.mirrorEvent({ source: { kind: "eds-event", key: "machine-a-source/u-sync-1" }, also: [{ kind: "ical-uid", key: "u-sync-1" }], title: "Planning" });
  assert.equal(e.id, id, "made at its iCalendar UID's id, whatever this machine calls the calendar");
  const p = entities.createEntity({ source: { kind: "plugin:demo", key: "row-9" }, properties: { title: "Imported" } });
  assert.equal(p.id, entities.idFromKey("plugin:demo", "row-9"));
  assert.equal(entities.createEntity({ source: { kind: "plugin:demo", key: "row-9" }, properties: { title: "Again" } }).id, p.id, "asked again, the same one");
});

test("connecting a note to a person uses the note's declared field; with none, an edge", () => {
  const note = entities.createEntity({ role: "note", properties: { body: "Asked about the engine" } });
  const grace = entities.byEmail("grace@example.com")!;
  const c = entities.connect(note.id, grace.id);
  assert.deepEqual([c.by, c.name], ["field", "people"]);
  assert.deepEqual(entities.getEntity(note.id).properties.people, [grace.id]);
  entities.connect(note.id, grace.id);
  assert.deepEqual(entities.getEntity(note.id).properties.people, [grace.id], "twice is once");
  const task = entities.createEntity({ role: "task", properties: { title: "Write back" } });
  const edge = entities.connect(task.id, note.id);
  assert.deepEqual([edge.by, edge.name, edge.via], ["relation", "links", "edge"]);
  assert.ok(entities.connections(grace.id).in.some((x) => x.entity.id === note.id && x.name === "people"));
  entities.disconnect(note.id, grace.id);
  assert.equal(entities.getEntity(note.id).properties.people, undefined);
});

test("a stub keeps its id when it becomes real", () => {
  const stub = entities.createEntity({ stub: true, suggests: "contact", properties: { title: "the roofer" } });
  const note = entities.createEntity({ role: "note", properties: { body: "Call the roofer" } });
  entities.link({ from: note.id, to: stub.id, type: "mentions", via: "inline", field: "body" });
  entities.updateEntity(stub.id, { stub: false, type: entities.typeFor("person").id });
  assert.ok(entities.connections(stub.id).in.some((x) => x.entity.id === note.id), "the link was already right");
});

test("files are kept once by their hash, sealed, and checked on the way out", () => {
  const a = entities.putFile(Buffer.from('{"app":"firefox"}'), "launch.json", "application/vnd.talaris.launch+json");
  const b = entities.putFile(Buffer.from('{"app":"firefox"}'), "other-name.json");
  assert.equal(a.sha256, b.sha256);
  assert.equal(entities.fileHashes().filter((h) => h === a.sha256).length, 1);
  assert.equal(entities.getFile(a.sha256)!.toString(), '{"app":"firefox"}');
  const card = entities.createEntity({ role: "note", properties: { title: "Browser", "talaris:launch": a } });
  assert.ok(card.id);
});

test("unknown keys survive, in the store and through the format", () => {
  const o = entities.createEntity({ role: "note", properties: { title: "Odd", "plugin:x": { deep: [1, 2] } }, "hermes:id": "blk_9" });
  entities.updateEntity(o.id, { properties: { title: "Odd one" } });
  const back = entities.getEntity(o.id);
  assert.deepEqual(back.properties["plugin:x"], { deep: [1, 2] });
  assert.equal(back["hermes:id"], "blk_9");
});

test("an export comes back whole, files and all", () => {
  const before = ix.exportEnvelope({ bytes: true });
  assert.equal(before.producer.stableIds, true);
  const text = JSON.stringify(before);
  const { findings, counts } = ix.importEnvelope(JSON.parse(text));
  assert.deepEqual(findings, []);
  assert.equal(counts.objects, before.objects!.length);
  assert.ok(counts.files >= 1);
  const again = ix.exportEnvelope({ bytes: true });
  const norm = (e: typeof before) => JSON.stringify({ ...e, objects: [...e.objects!].sort((a, b) => a.id.localeCompare(b.id)),
    relations: [...e.relations!].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    types: [...e.types!].sort((a, b) => a.id.localeCompare(b.id)) });
  assert.equal(norm(again), norm(before), "byte-identical, in the format's sense");
});

test("a file that does not match its hash fails the import, and nothing is touched", () => {
  const env = ix.exportEnvelope({ bytes: true });
  const count = ix.onDisk();
  const o = env.objects!.find((x) => JSON.stringify(x).includes('"bytes"'))!;
  const a = Object.values(o.properties).find((v: any) => v && v.kind === "attachment") as any;
  a.bytes = Buffer.from("tampered").toString("base64");
  assert.throws(() => ix.importEnvelope(env), /does not match its hash/);
  assert.equal(ix.onDisk(), count);
});

// The format's own checker, where this machine has it: the export is scored by
// the same tool that scores Hermes'.
const CHECKER = process.env.PKM_CHECK ?? join(homedir(), "Documents/Scripts/hermesnotes/pkm-interchange/check/src/cli.js");
test("the checker finds nothing wrong with an export", { skip: !existsSync(CHECKER) && "no pkm-interchange checker here" }, () => {
  const file = join(sandbox, "export.json");
  writeFileSync(file, JSON.stringify(ix.exportEnvelope()));
  let out = "";
  try {
    out = execFileSync("node", [CHECKER, file], { encoding: "utf8" });
  } catch (e) {
    out = String((e as { stdout?: string }).stdout ?? "") + String((e as { stderr?: string }).stderr ?? "");
    assert.fail(`the checker refused the export:\n${out}`);
  }
  assert.doesNotMatch(out, /\bFAIL\b/, out);
  assert.match(out, /produce: level 1/, "what the manifest claims, and no more");
});

test("an encrypted project reads as before, and is sealed on disk; turned off, plain again", async () => {
  const projects = await import("../src/projects.js");
  const pages = await import("../src/pages.js");
  const sealed = await import("../src/sealed-projects.js");
  sealed.startSealing();
  const p = projects.createProject("Secret plans");
  const page = pages.createPage(p.id, null, "Diary");
  pages.writePage(p.id, page.path, "Dear diary, the roofer came.");
  const file = join(p.folder, "Writing", "Diary.md");
  sealed.setProjectEncrypted(p.id, true);
  assert.ok(seal.isSealed(readFileSync(file)), "the page is sealed on disk");
  assert.equal(pages.readPage(p.id, page.path), "Dear diary, the roofer came.");
  pages.writePage(p.id, page.path, "Dear diary, again.");
  assert.ok(seal.isSealed(readFileSync(file)), "and stays sealed when written");
  assert.ok(!readFileSync(join(p.folder, ".talaris", "project.json"), "utf8").includes("TLS1"), "project.json stays readable");
  sealed.setProjectEncrypted(p.id, false);
  assert.equal(readFileSync(file, "utf8"), "Dear diary, again.");
});

test("a project's files: kept in Files/ by name, made unique, sealed in an encrypted project, never read above it", async () => {
  const projects = await import("../src/projects.js");
  const sealed = await import("../src/sealed-projects.js");
  sealed.startSealing();
  const p = projects.createProject("Letters");
  const a = projects.putProjectFile(p.id, "to Chuck.pdf", Buffer.from("%PDF one"));
  const b = projects.putProjectFile(p.id, "to Chuck.pdf", Buffer.from("%PDF two"));
  assert.deepEqual([a.path, b.path], ["Files/to Chuck.pdf", "Files/to Chuck 2.pdf"]);
  assert.equal(readFileSync(join(p.folder, "Files", "to Chuck.pdf"), "utf8"), "%PDF one", "plain where the project is");
  assert.equal(projects.attachedFile(p.id, a.path).sealed, false);
  assert.throws(() => projects.attachedFile(p.id, "Files/../.talaris/project.json"), /not a file/);
  assert.throws(() => projects.attachedFile(p.id, ".talaris/project.json"), /not a file/, "never Talaris's own");
  assert.throws(() => projects.attachedFile(p.id, "Files/../../elsewhere.txt"), /not a file/, "never above the folder");
  const exported = projects.writeExport(p.id, "Board", "png", Buffer.from("png"));
  assert.equal(projects.attachedFile(p.id, exported).sealed, false, "an export opens too");
  sealed.setProjectEncrypted(p.id, true);
  assert.ok(seal.isSealed(readFileSync(join(p.folder, "Files", "to Chuck.pdf"))), "sealed once the project is encrypted");
  assert.equal(projects.attachedFile(p.id, a.path).sealed, true);
  assert.equal(projects.readProjectFile(p.id, a.path).toString(), "%PDF one");
  const c = projects.putProjectFile(p.id, "new.txt", Buffer.from("hello"));
  assert.ok(seal.isSealed(readFileSync(join(p.folder, "Files", "new.txt"))), "and a new one is sealed as it is written");
  assert.equal(projects.readProjectFile(p.id, c.path).toString(), "hello");
  sealed.setProjectEncrypted(p.id, false);
});

test("@ finds pages and canvases with entities, this project's first; a place is one entity, found again", async () => {
  const projects = await import("../src/projects.js");
  const pages = await import("../src/pages.js");
  const m = await import("../src/mentionables.js");
  const here = projects.createProject("Garden");
  const there = projects.createProject("Roof");
  pages.createPage(there.id, null, "Planting list (roof)");
  pages.createPage(here.id, null, "Planting list");
  entities.createEntity({ role: "note", properties: { title: "Planting ideas" } });
  const found = m.findMentionables("planting", here.id);
  assert.equal(found[0]!.title, "Planting list", "this project's page first");
  assert.equal(found[0]!.kind, "page");
  assert.equal(found[0]!.id, "", "no entity until it is linked");
  assert.ok(found.some((f) => f.kind === "page" && f.project === there.id), "another project's too, after");
  assert.ok(found.some((f) => f.title === "Planting ideas"));
  const a = m.placeEntity("page", here.id, "Planting list", "Planting list");
  const b = m.placeEntity("page", here.id, "Planting list", "Planting list");
  assert.equal(a.id, b.id, "one entity for one page");
  assert.deepEqual(m.placeOf(a), { kind: "page", project: here.id, where: "Planting list" });
  assert.equal(m.findMentionables("planting", here.id)[0]!.id, a.id, "and the page is listed with it now");
  // A canvas with nothing on it is not offered; with something on it, it is.
  assert.ok(!m.findMentionables("canvas", here.id, 40).some((f) => f.kind === "canvas" && f.project === here.id), "an empty canvas, not");
  const canvases = await import("../src/canvases.js");
  const top = canvases.readCanvas(here.id, canvases.createChild(here.id, null, "Canvas").canvas.id);
  top.items.push({ id: "n1", x: 0, y: 0, w: 100, h: 60, text: "Beds" });
  canvases.writeCanvas(here.id, top);
  assert.ok(m.findMentionables("canvas", here.id, 40).some((f) => f.kind === "canvas" && f.project === here.id && f.here), "a project's canvases, by their titles");
});

test("a calendar's own address is nobody; a person known by address takes their name when it comes", () => {
  const ev = entities.mirrorEvent({
    source: { kind: "eds-event", key: "cal/u-room" }, title: "Board meeting",
    attendees: [{ email: "c_abc123@group.calendar.google.com" }, { email: "pat@example.org" }],
  });
  assert.equal((ev.properties.attendees as string[]).length, 1, "the calendar is not an invitee");
  const pat = entities.byEmail("pat@example.org")!;
  assert.equal(entities.titleOf(pat), "pat@example.org", "an address until a name is known");
  assert.equal(entities.titleOf(entities.personFor("pat@example.org", "Pat Doyle")), "Pat Doyle");
  assert.equal(entities.titleOf(entities.personFor("pat@example.org", "Someone Else")), "Pat Doyle", "a name is not replaced");
  // One made before this was known: taken out of what lists it, then gone.
  const stray = entities.createEntity({ role: "person", properties: { title: "c_x@group.calendar.google.com", emails: ["c_x@group.calendar.google.com"] } });
  const e2 = entities.createEntity({ role: "event", properties: { title: "Old one", attendees: [stray.id, pat.id] } });
  assert.equal(entities.forgetNonPeople(), 1);
  assert.deepEqual(entities.getEntity(e2.id).properties.attendees, [pat.id]);
  assert.throws(() => entities.getEntity(stray.id));
});

test("people listed with their organization; tied to a card and untied, nothing else touched", () => {
  const p = entities.createEntity({ role: "person", properties: { title: "Rosa Diaz", emails: ["rosa@nine-nine.example"], organization: "Nine-Nine", role: "Detective" } });
  const row = entities.listPeople().find((r) => r.id === p.id)!;
  assert.deepEqual([row.organization, row.role, row.email, row.ties], ["Nine-Nine", "Detective", "rosa@nine-nine.example", []]);
  entities.tieContact(p.id, "book-1/card-9", true);
  assert.deepEqual(entities.listPeople().find((r) => r.id === p.id)!.ties, ["book-1/card-9"]);
  assert.equal(entities.bySource({ kind: "eds-contact", key: "book-1/card-9" })?.id, p.id, "found by the card");
  entities.tieContact(p.id, "book-1/card-9", false);
  assert.deepEqual(entities.listPeople().find((r) => r.id === p.id)!.ties, []);
  assert.deepEqual(entities.organizationsOf(entities.getEntity(p.id)).map((o) => o.title), ["Nine-Nine"]);
  assert.throws(() => entities.tieContact(p.id, "nobook", true), /book and its id/);
});

test("a contact card becomes a person, or ties the one with its address; filled only where empty; a deleted one stays gone", () => {
  const made = entities.personFromCard({ key: "book/u1", name: "Gina Linetti", emails: ["gina@nine-nine.example"], phones: ["555-0199"], org: "Nine-Nine", role: "Administrator" })!;
  assert.equal(entities.titleOf(made), "Gina Linetti");
  assert.deepEqual([made.properties.phones, entities.organizationsOf(made)[0]?.title, made.properties.role], [["555-0199"], "Nine-Nine", "Administrator"]);
  assert.equal(entities.personFromCard({ key: "book/u1", name: "Gina L." })!.id, made.id, "the same card, the same person, unchanged");
  assert.equal(entities.titleOf(entities.getEntity(made.id)), "Gina Linetti");
  // Someone already here by address: tied, their own words kept, the card's only where empty.
  const terry = entities.createEntity({ role: "person", properties: { title: "terry@nine-nine.example", emails: ["terry@nine-nine.example"], role: "Sergeant" } });
  const tied = entities.personFromCard({ key: "book/u2", name: "Terry Jeffords", emails: ["Terry@nine-nine.example"], role: "Lieutenant", org: "Nine-Nine" })!;
  assert.equal(tied.id, terry.id);
  assert.deepEqual([entities.titleOf(tied), tied.properties.role, entities.organizationsOf(tied)[0]?.title], ["Terry Jeffords", "Sergeant", "Nine-Nine"]);
  assert.equal(entities.organizationsOf(tied)[0]?.id, entities.organizationsOf(made)[0]?.id, "one name, one organization");
  // One who wants no contact is left alone; one deleted is not made again.
  const hitch = entities.createEntity({ role: "person", properties: { title: "Hitchcock", emails: ["hitch@nine-nine.example"] }, "talaris:noContact": true });
  assert.equal(entities.personFromCard({ key: "book/u3", emails: ["hitch@nine-nine.example"] }), null);
  assert.equal(entities.getEntity(hitch.id)["talaris:sources"], undefined);
  entities.forgetCardsOf(made.id);
  entities.deleteEntity(made.id);
  assert.equal(entities.personFromCard({ key: "book/u1", name: "Gina Linetti", emails: ["gina@nine-nine.example"] }), null);
});

test("a project at a glance: its pages, canvases, filed things and files, and one step out", async () => {
  const projects = await import("../src/projects.js");
  const pages = await import("../src/pages.js");
  const { glance } = await import("../src/glance.js");
  const tasks = await import("../src/tasks.js");
  const p = projects.createProject("Theater");
  const amy = entities.createEntity({ role: "person", properties: { title: "Amy Santiago" } });
  const show = entities.createEntity({ role: "event", properties: { title: "Opening night", attendees: [amy.id] } });
  const page = pages.createPage(p.id, null, "Program");
  const file = projects.putProjectFile(p.id, "poster.png", Buffer.from("png"));
  pages.writePage(p.id, page.path, `For [@Opening night](talaris:${show.id}), see [poster.png](talaris-file:${encodeURI(file.path)}).`);
  const projectEntity = tasks.taskProjects().find((x) => x.workspace === p.id)!;
  const task = tasks.createTask({ title: "Print programs", projects: [projectEntity.id] });
  assert.ok(!glance(p.id).nodes.some((n) => n.kind === "canvas"), "an empty canvas is not shown");
  const canvases = await import("../src/canvases.js");
  const top = canvases.readCanvas(p.id, canvases.createChild(p.id, null, "Top").canvas.id);
  top.items.push({ id: "n1", x: 0, y: 0, w: 100, h: 60, text: "Seating plan" });
  canvases.writeCanvas(p.id, top);
  const g = glance(p.id);
  const by = (k: string) => g.nodes.find((n) => n.key === k);
  assert.equal(by(`page:${p.id}/Program`)?.own, true);
  assert.ok(g.nodes.some((n) => n.kind === "canvas" && n.own), "its top canvas, once something is on it");
  assert.equal(by(`e:${task.id}`)?.how, "filed here");
  assert.equal(by(`file:${p.id}/${file.path}`)?.own, true, "the file, in its folder");
  assert.ok(g.edges.some((e) => e.from === `page:${p.id}/Program` && e.to === `file:${p.id}/${file.path}` && e.how === "links"), "the page links the file");
  assert.equal(by(`e:${show.id}`)?.own, false, "the event the page mentions, one step out");
  assert.ok(g.edges.some((e) => e.from === `page:${p.id}/Program` && e.to === `e:${show.id}`));
  assert.equal(by(`e:${amy.id}`), undefined, "and not two steps: the event's people stay out");
  const two = glance(p.id, 2);
  assert.ok(two.nodes.some((n) => n.key === `e:${amy.id}`), "two steps out: the people at the meeting the page mentions");
  assert.ok(two.edges.some((e) => e.from === `e:${show.id}` && e.to === `e:${amy.id}`));
  assert.equal(by(`e:${show.id}`)?.beyond?.contact, 1, "at one step, the event says it has a person past the edge");
  // From the event: its people and the page that mentions it, and that page's project two out.
  const fromShow = glance(p.id, 1, `e:${show.id}`);
  assert.equal(fromShow.root, `e:${show.id}`);
  const near = (k: string) => fromShow.nodes.find((n) => n.key === k);
  assert.equal(near(`e:${show.id}`)?.depth, 0);
  assert.equal(near(`e:${amy.id}`)?.depth, 1);
  assert.equal(near(`page:${p.id}/Program`)?.depth, 1, "the page that mentions it, found from the event's side");
  assert.equal(near(`project:${p.id}`), undefined, "the project is two steps away");
  assert.ok(near(`page:${p.id}/Program`)?.beyond?.project, "and the page says so");
  // From the file: its project, and the page that links it.
  const fromFile = glance(p.id, 1, `file:${p.id}/${file.path}`);
  assert.ok(fromFile.edges.some((e) => e.from === `page:${p.id}/Program` && e.to === `file:${p.id}/${file.path}`));
  assert.ok(fromFile.nodes.some((n) => n.key === `project:${p.id}`));
  // A search in the project puts what is tied to it first: the task filed here
  // before another of the same name, and the person at the meeting the page mentions.
  const { nearProject } = await import("../src/glance.js");
  const elsewhere = tasks.createTask({ title: "Print programs again" });
  const tied = nearProject(p.id);
  assert.ok(tied.has(task.id) && tied.has(show.id) && !tied.has(elsewhere.id));
  const found = entities.findEntities({ q: "print", kind: "task", near: tied });
  assert.equal(found[0]?.id, task.id);
});

test("pages and canvases: named for when they were made, starred, and in an order dragged", async () => {
  const projects = await import("../src/projects.js");
  const pages = await import("../src/pages.js");
  const canvases = await import("../src/canvases.js");
  const p = projects.createProject("Lists");
  const a = pages.createPage(p.id, null, "");
  assert.match(a.title, /^\d{4}-\d\d-\d\d \d\d:\d\d$/, "a nameless page is called when it was made");
  pages.createPage(p.id, null, "Beta");
  pages.createPage(p.id, null, "Alpha");
  pages.starPage(p.id, "Alpha", true);
  pages.orderPages(p.id, "", ["Alpha", "Beta"]);
  const tree = pages.pageTree(p.id);
  assert.deepEqual(tree.map((n) => n.title), ["Alpha", "Beta", a.title]);
  assert.equal(tree[0]?.starred, true);
  const starred = await import("../src/starred.js");
  pages.createPage(p.id, "Beta", "Inner");
  starred.setStarredOrder(p.id, "pages", ["Beta/Inner", "Alpha"]);
  pages.movePage(p.id, "Beta", null, "Gamma");
  assert.deepEqual(starred.starredOrder(p.id).pages, ["Gamma/Inner", "Alpha"], "the starred order follows a rename");
  pages.movePage(p.id, "Gamma", null, "Beta");
  assert.ok(tree.every((n) => n.created && n.modified));
  const top = canvases.canvasTree(p.id);
  const one = canvases.createChild(p.id, top.id, "One").canvas;
  const two = canvases.createChild(p.id, top.id, "").canvas;
  assert.match(two.title, /^\d{4}-/);
  const before = canvases.readCanvas(p.id, one.id);
  canvases.starCanvas(p.id, one.id, true);
  canvases.orderCanvases(p.id, top.id, [two.id, one.id]);
  assert.deepEqual(canvases.readCanvas(p.id, one.id), before, "a star is not an edit of the canvas");
  const kids = canvases.canvasTree(p.id).children;
  assert.deepEqual(kids.map((c) => c.id), [two.id, one.id]);
  assert.equal(kids[1]?.starred, true);
  assert.ok(kids[0]?.created);
});

test("an archived project leaves every list, is read and not written, and comes back — beside one of its name, or merged into it", async () => {
  const projects = await import("../src/projects.js");
  const pages = await import("../src/pages.js");
  const tasks = await import("../src/tasks.js");
  const archive = await import("../src/archive.js");
  const p = projects.createProject("Retreat");
  pages.createPage(p.id, null, "Agenda");
  pages.writePage(p.id, "Agenda", "Day one");
  projects.putProjectFile(p.id, "map.pdf", Buffer.from("pdf"));
  const pe = tasks.taskProjects().find((x) => x.workspace === p.id)!;
  const task = tasks.createTask({ title: "Book the room", projects: [pe.id] });
  const page = entities.bySource({ kind: "page", key: `${p.id}/Agenda` });

  const gone = archive.archiveProject(p.id);
  assert.match(gone.folder, new RegExp(`Archived/${new Date().getFullYear()}/Retreat$`));
  assert.ok(!projects.listProjects().some((x) => x.id === p.id), "out of the lists");
  assert.equal(projects.findProject(p.id).archived, gone.archived, "still found by its id");
  assert.equal(pages.readPage(p.id, "Agenda"), "Day one", "read");
  assert.throws(() => pages.writePage(p.id, "Agenda", "changed"), /archived/, "not written");
  assert.ok(entities.getEntity(task.id).archived, "its task goes quiet with it");
  if (page) assert.ok(entities.getEntity(page.id).archived);
  assert.ok(!entities.findEntities({ q: "Book the room" }).length, "and is out of searches");
  assert.equal(archive.listArchive()[0]?.name, "Retreat");
  assert.equal(archive.searchArchive("day one")[0]?.where, "Agenda", "searched on purpose");

  // Back, with nothing in its way.
  const back = archive.restoreProject(p.id);
  assert.ok(back.done && back.project.folder.endsWith("/Projects/Retreat"));
  assert.ok(!entities.getEntity(task.id).archived);

  // Archived again, and a new Retreat made meanwhile: the choice is asked for.
  archive.archiveProject(p.id);
  const other = projects.createProject("Retreat");
  pages.createPage(other.id, null, "Agenda");
  pages.writePage(other.id, "Agenda", "Day two");
  const asked = archive.restoreProject(p.id);
  assert.ok(!asked.done && asked.clash.id === other.id);
  // A mention of the archived project in a thing's own words, which a merge must follow too (merge.ts repoint).
  const theirsId = tasks.taskProjects().find((x) => x.workspace === p.id)!.id;
  const mentioning = entities.createEntity({ type: "t_event", properties: { title: "Retreat notes" }, content: `See [@Retreat](talaris:${theirsId}) for the plan.` });
  // Merging: the page both have is asked about; the file only it has just comes.
  const merging = archive.restoreProject(p.id, { mode: "merge" });
  assert.ok(!merging.done && merging.conflicts?.includes("Writing/Agenda.md"));
  const merged = archive.restoreProject(p.id, { mode: "merge", decisions: { "Writing/Agenda.md": "both" } });
  assert.ok(merged.done);
  assert.equal(pages.readPage(other.id, "Agenda"), "Day two", "the one in use kept its page");
  assert.equal(pages.readPage(other.id, "Agenda (restored)"), "Day one", "and the archived one sits beside it");
  assert.ok(existsSync(join(other.folder, "Files", "map.pdf")), "its files came");
  const otherEntity = tasks.taskProjects().find((x) => x.workspace === other.id)!;
  assert.ok(JSON.stringify(entities.getEntity(task.id).properties).includes(otherEntity.id), "its task is filed under the one in use");
  assert.ok(!entities.getEntity(task.id).archived);
  assert.throws(() => projects.findProject(p.id), /no project/, "and the archived one is gone, folded in");
  assert.ok(String(entities.getEntity(mentioning.id).content).includes(`talaris:${otherEntity.id}`), "a mention in words follows it");
  const { mergedInto } = await import("../src/merge.js");
  assert.equal(mergedInto(theirsId), otherEntity.id, "and a link to the one gone leads to the one kept");
});

test("the live binding files a thing away and brings it back; a patch not naming it leaves it (fixtures/archive.json)", async () => {
  const live = await import("../src/interchange.js");
  live.createObject("e_arch_1", { type: "t_event", properties: { title: "Archive test" } });
  assert.equal(live.patchObject("e_arch_1", { archived: true }).object?.archived, true);
  assert.equal(entities.getEntity("e_arch_1").archived, true);
  assert.equal(live.patchObject("e_arch_1", { set: { title: "Renamed" } }).object?.archived, true, "a title changed is not brought back");
  assert.ok(!live.patchObject("e_arch_1", { archived: false }).object?.archived);
  const v = entities.getEntity("e_arch_1").version;
  assert.equal(live.patchObject("e_arch_1", { archived: true, version: v - 1 }).ok, false, "a stale patch files nothing away");
  assert.ok(!entities.getEntity("e_arch_1").archived);
  // The rule alone, as the fixtures put it.
  assert.equal(live.applyPatch({ properties: {}, archived: true }, { set: { title: "x" } }).object?.archived, true);
  assert.equal(live.applyPatch({ properties: {}, archived: true }, { archived: false }).object?.archived, false);
});

test("the live binding writes bodies and hands files over by hash; a file goes when nothing names it", async () => {
  const live = await import("../src/interchange.js");
  const { createHash } = await import("node:crypto");
  // The body: written beside `set`, removed by `unset`.
  live.createObject("e_body_1", { type: "t_event", properties: { title: "Body test" } });
  const wrote = live.patchObject("e_body_1", { content: "The words." });
  assert.equal(wrote.object?.content, "The words.");
  assert.equal(live.patchObject("e_body_1", { unset: ["content"] }).object?.content ?? null, null);
  // A file by its hash: the wrong hash refused, the right one kept once, fetched back.
  const bytes = Buffer.from("a file for the binding\n");
  const sha = createHash("sha256").update(bytes).digest("hex");
  assert.deepEqual(live.putInterchangeFile("0".repeat(64), bytes).reports, ["file.hash-mismatch"]);
  assert.equal(live.putInterchangeFile(sha, bytes).created, true);
  assert.equal(live.putInterchangeFile(sha, bytes).created, false, "a repeat is a success that changes nothing");
  assert.equal(live.getInterchangeFile(sha).bytes?.toString(), bytes.toString());
  assert.deepEqual(live.getInterchangeFile("1".repeat(64)).reports, ["file.not-held"]);
  // Attached by its hash; a hash not held is kept and said.
  const tasks = await import("../src/tasks.js");
  const t = tasks.createTask({ title: "Has a file" });
  const key = Object.keys(entities.typeFor("task").fields.reduce((o, f) => (f.kind === "attachment" ? { ...o, [f.key]: 1 } : o), {} as Record<string, number>))[0] ?? "files";
  const value = { kind: "attachment", filename: "f.txt", mediaType: "text/plain", sha256: sha };
  assert.equal(live.patchObject(t.id, { set: { [key]: [value] } }).fidelity, "full");
  const missing = live.patchObject(t.id, { set: { [key]: [value, { kind: "attachment", filename: "gone.pdf", sha256: "2".repeat(64) }] } });
  assert.deepEqual(missing.reports, ["attachment.known-missing"]);
  // Named by another thing too, it stays when one lets go; named by nothing, it goes.
  const u = tasks.createTask({ title: "Also has it" });
  live.patchObject(u.id, { set: { [key]: [value] } });
  live.patchObject(t.id, { set: { [key]: [] } });
  assert.ok(entities.getFile(sha), "still named by the other task");
  live.patchObject(u.id, { unset: [key] });
  assert.equal(entities.getFile(sha), null, "named by nothing, freed");
});

test("a task's file goes when the task is deleted or the file taken off — unless something else still has it", async () => {
  const tasks = await import("../src/tasks.js");
  const a = tasks.createTask({ title: "Holds a file" });
  const b = tasks.createTask({ title: "Holds the same file" });
  const one = tasks.attachFile(a.id, Buffer.from("shared file\n"), "s.txt", "text/plain");
  tasks.attachFile(b.id, Buffer.from("shared file\n"), "s.txt", "text/plain");
  entities.deleteEntity(a.id);
  assert.ok(entities.getFile(one.sha256), "the other task still has it");
  tasks.detachFile(b.id, one.sha256);
  assert.equal(entities.getFile(one.sha256), null, "taken off the last thing naming it: gone");
  const c = tasks.createTask({ title: "Deleted with its file" });
  const own = tasks.attachFile(c.id, Buffer.from("only mine\n"), "m.txt", "text/plain");
  entities.deleteEntity(c.id);
  assert.equal(entities.getFile(own.sha256), null);
});

test("tags: a page tagged gets an entity; renames and copies keep its tags; a tag finds pages and tasks alike; a deleted page drops out", async () => {
  const pagesM = await import("../src/pages.js");
  const projectsM = await import("../src/projects.js");
  const tags = await import("../src/tags.js");
  const tasks = await import("../src/tasks.js");
  const p = projectsM.createProject("Tagging");
  pagesM.createPage(p.id, null, "Budget notes");
  assert.deepEqual(tags.setPageTags(p.id, "Budget notes", ["#finance", " board ", "finance"]), ["finance", "board"], "trimmed, # dropped, once each");
  pagesM.movePage(p.id, "Budget notes", null, "Budget, FY27");
  assert.deepEqual(tags.pageTags(p.id, "Budget, FY27"), ["finance", "board"], "renamed, its tags go with it");
  // Copied into Home's Pages (the pages of no other project).
  const H = projectsM.ensureHome().id;
  (await import("../src/notes.js")).ensurePagesFolder();
  pagesM.transferPage(p.id, "Budget, FY27", H, "Pages", true);
  assert.deepEqual(tags.pageTags(H, "Pages/Budget, FY27"), ["finance", "board"], "a copy wears them too");
  tasks.createTask({ title: "Pay the auditors", tags: ["finance"] });
  const found = tags.tagged(["finance"]);
  assert.deepEqual(found.map((x) => x.title).sort(), ["Budget, FY27", "Budget, FY27", "Pay the auditors"]);
  assert.ok(found.some((x) => x.page?.project === H && x.page.path === "Pages/Budget, FY27"), "one in Home's Pages says where it is");
  assert.equal(tags.tagged(["finance", "board"], { all: true }).length, 2, "every tag asked for: the two pages");
  assert.ok(tags.allTags().some((t) => t.tag === "finance" && t.count >= 3));
  pagesM.deletePage(p.id, "Budget, FY27");
  assert.equal(tags.tagged(["board"]).length, 1, "the deleted page's tags went with it");
});

test("links: a file in the home folder linked where it is, served from there, followed as it changes, kept through a sync's write, converted both ways, never deleted", async () => {
  const { mkdirSync, writeFileSync, rmSync: rm, existsSync: there } = await import("node:fs");
  const homeDir = join(sandbox, "home");
  mkdirSync(join(homeDir, "Documents"), { recursive: true });
  process.env.TALARIS_LINK_HOME = homeDir;
  const links = await import("../src/links.js");
  const live = await import("../src/interchange.js");
  const tasks = await import("../src/tasks.js");
  const t = tasks.createTask({ title: "Read the report" });
  const file = join(homeDir, "Documents", "report.odt");
  writeFileSync(file, "first draft");
  assert.throws(() => links.linkFile(t.id, "/etc/hostname"), /home folder/);
  const v = links.linkFile(t.id, file);
  assert.equal(v["talaris:link"]?.path, file);
  assert.equal(entities.getFile(v.sha256), null, "no copy kept");
  assert.equal(live.getInterchangeFile(v.sha256).bytes?.toString(), "first draft", "its bytes, read from the file");
  // Changed where it is: a new hash on the next look.
  writeFileSync(file, "second draft, longer");
  links.refreshLinks([t.id]);
  // Read off the core's thread (a cloud folder fetches it whole): known a moment later.
  await links.rehashed();
  const key = links.filesField(entities.getEntity(t.id));
  const now = () => (entities.getEntity(t.id).properties[key] as Record<string, unknown>[])[0]!;
  assert.notEqual(now().sha256, v.sha256);
  // A sync's write names files by hash and nothing else: the link stays a link.
  live.patchObject(t.id, { set: { [key]: [{ kind: "attachment", filename: "report.odt", sha256: now().sha256 }] } });
  assert.equal((now()["talaris:link"] as { path: string }).path, file);
  // Gone: marked missing, its last hash kept.
  const last = now().sha256;
  rm(file);
  links.refreshLinks([t.id]);
  assert.equal(now()["talaris:missing"], true);
  assert.equal(now().sha256, last);
  // Back, made a copy: kept in the store, the link let go, the file untouched.
  writeFileSync(file, "second draft, longer");
  links.refreshLinks([t.id]);
  const copy = links.toSnapshot(t.id, now().sha256 as string);
  assert.ok(entities.getFile(copy.sha256));
  assert.equal(now()["talaris:link"], undefined);
  assert.ok(there(file));
  // And a copy saved and linked: a file in the folder, the copy freed.
  const saved = links.toLink(t.id, copy.sha256, join(homeDir, "Saved"));
  assert.ok(there(saved["talaris:link"]!.path));
  assert.equal(entities.getFile(copy.sha256), null, "the file holds it now");
  // Taken off: the link goes, the file stays.
  live.patchObject(t.id, { unset: [key] });
  assert.ok(there(saved["talaris:link"]!.path), "a link taken off never deletes its file");
});

test("missing links put back from a held copy, never over a file that is there now; and what has no file behind it is listed", async () => {
  const { mkdirSync, writeFileSync, readFileSync: rd, rmSync: rm, existsSync: there } = await import("node:fs");
  const homeDir = join(sandbox, "home");
  mkdirSync(join(homeDir, "Docs"), { recursive: true });
  process.env.TALARIS_LINK_HOME = homeDir;
  const links = await import("../src/links.js");
  const tasks = await import("../src/tasks.js");
  const t = tasks.createTask({ title: "Restore me" });
  const file = join(homeDir, "Docs", "plan.txt");
  writeFileSync(file, "the plan");
  const v = links.linkFile(t.id, file);
  rm(file);
  links.refreshLinks([t.id]);
  assert.deepEqual(links.unbacked().find((u) => u.id === t.id)?.missing, ["plan.txt"]);
  // The copy handed over (by a sync, from Hermes Notes), then put back where it was.
  entities.putFile(Buffer.from("the plan"), "plan.txt");
  assert.equal(links.restoreLinks(t.id).restored, 1);
  assert.equal(rd(file, "utf8"), "the plan");
  assert.equal(entities.getFile(v.sha256), null, "the file holds it again: the copy freed");
  assert.equal(links.unbacked().some((u) => u.id === t.id), false);
  // Gone again, and something else now at that path: put beside it, never over it.
  rm(file);
  links.refreshLinks([t.id]);
  writeFileSync(file, "a different file");
  entities.putFile(Buffer.from("the plan"), "plan.txt");
  links.restoreLinks(t.id);
  assert.equal(rd(file, "utf8"), "a different file");
  assert.ok(there(join(homeDir, "Docs", "plan (restored).txt")));
  // A copy that came from Hermes Notes, with no file behind it: listed as only in the apps.
  const u = tasks.createTask({ title: "From Hermes" });
  const key = links.filesField(entities.getEntity(u.id));
  const kept = entities.putFile(Buffer.from("a scan"), "scan.pdf");
  entities.updateEntity(u.id, { properties: { [key]: [{ ...kept, "hermes-sync:origin": "hermes" }] } });
  assert.deepEqual(links.unbacked().find((x) => x.id === u.id)?.onlyHere, ["scan.pdf"]);
});

test("undated notes through the live binding: their file is the truth, renamed and rewritten by a write, made by a create, gone when deleted", async () => {
  const live = await import("../src/interchange.js");
  const pagesM = await import("../src/pages.js");
  const projectsM = await import("../src/projects.js");
  const notes = await import("../src/notes.js");
  // The undated notes are Home's Pages.
  const H = projectsM.ensureHome().id;
  notes.ensurePagesFolder();
  pagesM.createPage(H, "Pages", "Shared plan");
  pagesM.writePage(H, "Pages/Shared plan", "first words");
  const read = live.readEnvelope();
  const note = (read.objects ?? []).find((o) => o[notes.MARK] === true && o.properties.title === "Shared plan");
  assert.ok(note, "an undated note is in the envelope, marked");
  assert.equal(note!.properties.body, "first words", "its words where the note profile puts them");
  // A write goes to the file: renamed where it is, its words replaced.
  live.patchObject(note!.id, { set: { title: "Shared plan, revised", body: "second words" }, version: note!.version });
  assert.equal(pagesM.readPage(H, "Pages/Shared plan, revised"), "second words");
  // Edited outside Talaris, seen on the next read.
  pagesM.writePage(H, "Pages/Shared plan, revised", "third words");
  assert.equal(entities.getEntity(note!.id).properties.body, "second words");
  live.readEnvelope();
  assert.equal(entities.getEntity(note!.id).properties.body, "third words");
  // Made through the binding: a page in the undated notes, at the id asked for.
  const made = live.createObject("e_made_note", { type: "t_note", properties: { title: "From elsewhere", body: "its words", "acme:kept": true } });
  assert.ok(made.created);
  assert.equal(pagesM.readPage(H, "Pages/From elsewhere"), "its words");
  assert.equal(entities.getEntity("e_made_note").properties["acme:kept"], true, "what it came with stays");
  // Moved into a project: still a note, and in that project (note.project); deleted, gone.
  const p = projectsM.createProject("Takes a note");
  pagesM.transferPage(H, "Pages/From elsewhere", p.id, null, false);
  live.readEnvelope();
  const filing = await import("../src/filing.js");
  const pe = filing.projectEntity(p.id)!.id;
  assert.equal(entities.getEntity("e_made_note")[notes.MARK], true, "a project's page is a note too");
  assert.deepEqual(entities.getEntity("e_made_note").properties.project, [pe], "and says its project");
  // A note's project changed through the binding: its page moved there; to none, back among Home's Pages.
  assert.equal(live.patchObject("e_made_note", { set: { project: null } }).ok, true);
  assert.equal(pagesM.readPage(H, "Pages/From elsewhere"), "its words", "moved back to Home's Pages");
  assert.equal(entities.getEntity("e_made_note").properties.project ?? null, null);
  // A page linking its project's files, moved: the files go with it (one file, never a copy), its links follow, and a
  // page left behind that links one is pointed across to it.
  const fileFrom = projectsM.createProject("Has the files");
  const kept = projectsM.putProjectFile(fileFrom.id, "plan (draft).pdf", Buffer.from("the plan"));
  projectsM.putProjectFile(fileFrom.id, "same.txt", Buffer.from("same bytes"));
  const fileTo = projectsM.createProject("Gets the files");
  projectsM.putProjectFile(fileTo.id, "same.txt", Buffer.from("same bytes"));
  projectsM.putProjectFile(fileTo.id, "plan (draft).pdf", Buffer.from("another plan"));
  const link = (rel: string) => `talaris-file:${encodeURI(rel).replace(/\(/g, "%28").replace(/\)/g, "%29")}`;
  const linking = pagesM.createPage(fileFrom.id, null, "Links files");
  pagesM.writePage(fileFrom.id, linking.path, `See [plan](${link(kept.path)}) and [same](${link("Files/same.txt")}) and [gone](${link("Files/none.pdf")}).`);
  const staying = pagesM.createPage(fileFrom.id, null, "Stays behind");
  pagesM.writePage(fileFrom.id, staying.path, `Also [plan](${link(kept.path)}).`);
  const landed = pagesM.transferPage(fileFrom.id, linking.path, fileTo.id, null, false);
  const words = pagesM.readPage(fileTo.id, landed.path);
  assert.ok(words.includes(link("Files/plan (draft) 2.pdf")), "moved beside the other project's own of that name");
  assert.equal(projectsM.readProjectFile(fileTo.id, "Files/plan (draft) 2.pdf").toString(), "the plan");
  assert.ok(!existsSync(join(projectsM.findProject(fileFrom.id).folder, "Files", "plan (draft).pdf")), "moved, not copied");
  assert.ok(words.includes(link("Files/same.txt")), "the same file there already: linked as it is");
  assert.ok(!existsSync(join(projectsM.findProject(fileTo.id).folder, "Files", "same 2.txt")), "and not kept twice");
  assert.ok(words.includes(link("Files/none.pdf")), "one not there to move: left as it was");
  const behind = pagesM.readPage(fileFrom.id, staying.path);
  assert.ok(behind.includes(link(`@${fileTo.id}/Files/plan (draft) 2.pdf`)), "the page left behind points across");
  assert.equal(projectsM.readProjectFile(fileFrom.id, `@${fileTo.id}/Files/plan (draft) 2.pdf`).toString(), "the plan", "and reaches it");
  // Made through the binding in a project: at the top of its writing.
  assert.equal(live.createObject("e_in_project", { type: "t_note", properties: { title: "Plan for it", body: "hello", project: [pe] } }).ok, true);
  assert.equal(pagesM.readPage(p.id, "Plan for it"), "hello");
  pagesM.deletePage(H, "Pages/Shared plan, revised");
  live.readEnvelope();
  assert.throws(() => entities.getEntity(note!.id));
});

test("the live binding: a cursor to follow, deletions in the feed, creates that never edit, and writes that do what a write does", async () => {
  const live = await import("../src/interchange.js");
  const feed = await import("../src/feed.js");
  const tasks = await import("../src/tasks.js");
  const start = live.readEnvelope();
  assert.match(start.cursor, /^[0-9a-f]+\.\d+$/);
  // A create at the client's id, twice: one object, and the second does not edit it.
  const made = live.createObject("e_client_1", { type: "t_note", properties: { title: "Chosen id", "acme:x": 1 } });
  assert.ok(made.ok && made.created && made.object?.properties?.["acme:x"] === 1);
  const again = live.createObject("e_client_1", { type: "t_note", properties: { title: "Changed?" } });
  assert.ok(again.ok && !again.created && again.object?.properties?.title === "Chosen id");
  assert.equal(live.createObject("e_client_2", { id: "e_other", type: "t_note" }).ok, false, "two ids is a refusal");
  assert.deepEqual(live.createObject("e_client_3", { type: "t_nope" }).reports, ["create.unknown-type"]);
  // A partial write: what it names, and nothing else; tags one by one; a stale version refused.
  const v = entities.getEntity("e_client_1").version;
  const patched = live.patchObject("e_client_1", { set: { title: "Renamed" }, addTags: ["urgent"], version: v });
  assert.ok(patched.ok && patched.object?.properties?.["acme:x"] === 1 && patched.object?.tags?.includes("urgent"));
  const stale = live.patchObject("e_client_1", { set: { title: "Late" }, version: v });
  assert.ok(!stale.ok && stale.conflict);
  // What changed since the start: these, and a deletion as a deletion.
  entities.deleteEntity("e_client_1");
  const delta = live.readEnvelope({ since: start.cursor });
  assert.ok(delta.changes?.some((c) => c.object === "e_client_1" && c.op === "delete"));
  assert.ok(!delta.objects?.some((o) => o.id === "e_client_1"), "a deleted object is not sent");
  assert.throws(() => live.readEnvelope({ since: "nope.1" }), feed.Gone, "a cursor this feed cannot answer is Gone");
  // A task finished through the binding is finished as anywhere else: the store stamps its time.
  const t = tasks.createTask({ title: "Through the binding" });
  const done = live.patchObject(t.id, { set: { status: "done" } });
  assert.ok(done.ok && done.object?.properties?.done_at, "completing stamped its time, the store's doing");
  // A project made through the binding is a project: a folder and a desktop, its entity at the id asked for.
  const projects = await import("../src/projects.js");
  const projType = entities.types().find((x) => x.profiles?.project)!;
  const pm = live.createObject("11111111-aaaa-4aaa-8aaa-111111111111", { type: projType.id, properties: { title: "From elsewhere" } });
  assert.ok(pm.ok && pm.created);
  const folder = projects.listProjects().find((x) => x.name === "From elsewhere");
  assert.ok(folder, "a project folder, as Tasks makes one");
  assert.equal(tasks.taskProjects().find((x) => x.workspace === folder!.id)?.id, "11111111-aaaa-4aaa-8aaa-111111111111", "its entity is the one made, not a second");
  // Renamed through the binding: the project is renamed, and stays so.
  const pv = entities.getEntity("11111111-aaaa-4aaa-8aaa-111111111111").version;
  assert.ok(live.patchObject("11111111-aaaa-4aaa-8aaa-111111111111", { set: { title: "Renamed elsewhere" }, version: pv }).ok);
  tasks.taskProjects();
  assert.equal(projects.findProject(folder!.id).name, "Renamed elsewhere");
  assert.equal(entities.getEntity("11111111-aaaa-4aaa-8aaa-111111111111").properties.title, "Renamed elsewhere", "not put back by the projects' own names");
  // Narrowed reads are whole envelopes: one profile, or what matches words, most relevant first.
  const onlyTasks = live.readEnvelope({ profile: "task" });
  assert.ok(onlyTasks.objects!.length > 0 && onlyTasks.objects!.every((o) => o.type === "t_task"));
  assert.equal(live.readEnvelope({ q: "Through the binding" }).objects?.[0]?.id, t.id);
});

test("plugin.toml: the TOML a manifest uses, and what it refuses", async () => {
  const { parseToml, TomlError } = await import("../src/toml.js");
  const t = parseToml(`# a comment
id = "x" # trailing
n = 1_000
f = 1.5
on = true
list = [ "a",
  'b', # inside
]
"quoted key".dotted = "v"
inline = { a = 1, b = "two" }
long = """
first\\
  second"""
[permissions]
read = ["task"]
[[settings]]
key = "one"
[[settings]]
key = "two"
`);
  assert.equal(t.id, "x");
  assert.equal(t.n, 1000);
  assert.equal(t.f, 1.5);
  assert.equal(t.on, true);
  assert.deepEqual(t.list, ["a", "b"]);
  assert.deepEqual(t["quoted key"], { dotted: "v" });
  assert.deepEqual(t.inline, { a: 1, b: "two" });
  assert.equal(t.long, "firstsecond", "a line-ending backslash takes the newline and the space after it");
  assert.deepEqual((t.permissions as Record<string, unknown>).read, ["task"]);
  assert.deepEqual((t.settings as { key: string }[]).map((x) => x.key), ["one", "two"]);
  assert.throws(() => parseToml("a = 1\na = 2"), TomlError, "a key given twice");
  assert.throws(() => parseToml("when = 2026-10-25"), TomlError, "no dates in a manifest");
});

test("a plugin: installed from a folder, enabled, supervised over MCP, its tools called, held to its manifest", async () => {
  process.env.TALARIS_PLUGINS = join(sandbox, "plugins");
  const plugins = await import("../src/plugins.js");
  const example = join(new URL("../../../../examples/plugins/hello", import.meta.url).pathname);
  const m = plugins.install(example);
  assert.equal(m.id, "hello");
  assert.deepEqual(m.permissions.read.sort(), ["note", "task"]);
  assert.throws(() => plugins.install(example), /already installed/);
  assert.equal(plugins.listPlugins()[0]?.state, "disabled", "installing is not enabling");
  plugins.setSettings("hello", { greeting: "Ahoy", token: "s3cret" });
  after(() => plugins.stopPlugins());
  assert.deepEqual(plugins.listPlugins()[0]?.settings, { greeting: "Ahoy", token: { set: true }, button: true }, "a secret is shown only as set");
  plugins.enable("hello", true);
  const until = async (ok: () => boolean) => { for (let n = 0; n < 100 && !ok(); n++) await new Promise((r) => setTimeout(r, 50)); };
  await until(() => plugins.listPlugins()[0]?.state === "running");
  assert.equal(plugins.listPlugins()[0]?.state, "running", plugins.pluginLog("hello").join("\n"));
  assert.deepEqual(plugins.pluginTools().map((t) => t.tool.name).sort(), ["count_open_tasks", "leave_a_note"]);
  const tasks = await import("../src/tasks.js");
  tasks.createTask({ title: "For the plugin to count" });
  const counted = (await plugins.callPluginTool("hello", "count_open_tasks", {})) as { content: { text: string }[] };
  assert.match(counted.content[0]!.text, /^\d+ open task/);
  assert.match(plugins.listPlugins()[0]!.status, /open task/, "it set a line about itself");
  // Its button: on a task's sheet, not a person's; pressed, its tool runs; its setting off, gone.
  assert.deepEqual(plugins.pluginActions("task").map((a) => a.id), ["count"]);
  assert.deepEqual(plugins.pluginActions("person"), []);
  const pressed = await plugins.runAction("hello", "count", "e_any", "task");
  assert.match(pressed.text, /^\d+ open task/);
  assert.equal(pressed.error, false);
  plugins.setSettings("hello", { button: false });
  assert.deepEqual(plugins.pluginActions("task"), [], "its setting off, the button is gone");
  try {
    const left = (await plugins.callPluginTool("hello", "leave_a_note", { words: "from a plugin" })) as { content: { text: string }[] };
    assert.match(left.content[0]!.text, /Left a note/);
    const note = entities.findEntities({ q: "from a plugin" })[0];
    assert.match(note?.title ?? "", /^Ahoy/, "the note is in the store, with the greeting it was given");
  } finally {
    plugins.enable("hello", false);
  }
  await until(() => plugins.listPlugins()[0]?.state === "disabled");
  plugins.uninstall("hello");
  assert.equal(plugins.listPlugins().length, 0);
});

test("a backup opens only with the recovery key, and revives the store as it was", async () => {
  const backup = await import("../src/backup.js");
  const { mkdirSync } = await import("node:fs");
  mkdirSync(process.env.TALARIS_CONFIG_DIR!, { recursive: true });
  writeFileSync(join(process.env.TALARIS_CONFIG_DIR!, "config.json"), JSON.stringify({ data: { backupFolder: join(sandbox, "backups"), keep: 2 } }));
  const recoveryKey = vault.replaceRecovery();
  vault.recoveryKept();
  const before = entities.findEntities({ limit: 1000 }).length;
  const made = backup.backupNow();
  if (existsSync(CHECKER)) assert.equal(made.check, "passed", made.detail);
  assert.ok(made.file.startsWith(join(sandbox, "backups")));
  assert.ok(!readFileSync(made.file).toString("latin1").includes("Lovelace"), "sealed");
  assert.throws(() => backup.previewBackup(made.file, seal.newRecovery().recoveryKey), /does not open/);
  assert.equal(backup.previewBackup(made.file, recoveryKey).objects, made.objects);
  entities.createEntity({ role: "note", properties: { title: "made after the backup" } });
  const r = backup.reviveBackup(made.file, recoveryKey);
  assert.ok(r.safety, "the store as it was is backed up first");
  assert.equal(entities.findEntities({ limit: 1000 }).length, before);
  assert.equal(entities.findEntities({ q: "made after the backup" }).length, 0);
  assert.ok(backup.listBackups().length <= 2, "only as many kept as asked");
});

test("readdir sanity: no stray temporary files left behind", () => {
  const dir = join(process.env.TALARIS_DATA_DIR!, "entities", "objects");
  assert.deepEqual(readdirSync(dir).filter((n) => n.endsWith(".tmp")), []);
});

test("search finds the start of a word before the middle of one, and the kind preferred first", () => {
  entities.createEntity({ role: "person", properties: { title: "dschumacher@example.org" } });
  entities.createEntity({ role: "person", properties: { title: "Chuck Berry" } });
  entities.createEntity({ role: "event", properties: { title: "Lunch with Chuck" } });
  const titles = entities.findEntities({ q: "chu", prefer: "contact" }).map((s) => s.title);
  assert.ok(titles.indexOf("Chuck Berry") < titles.indexOf("Lunch with Chuck"), titles.join(" | "));
  assert.ok(titles.indexOf("Lunch with Chuck") < titles.indexOf("dschumacher@example.org"), titles.join(" | "));
});

test("tags written in a page's words: put on the page, an existing tag in its own case, never a heading or code", async () => {
  const projects = await import("../src/projects.js");
  const pages = await import("../src/pages.js");
  const tags = await import("../src/tags.js");
  assert.deepEqual(tags.inlineTags("# Heading\n#packing list, (#Trip) and #to-do-\nSee https://x.example/#anchor and `#code` and #2 and issue#3"),
    ["packing", "Trip", "to-do"]);
  const p = projects.createProject("Tag trials");
  const other = pages.createPage(p.id, null, "Earlier");
  tags.setPageTags(p.id, other.path, ["packing"]);
  const page = pages.createPage(p.id, null, "Packing List");
  pages.writePage(p.id, page.path, "#Packing for #Phoenix\n- [ ] Shirts");
  assert.deepEqual(tags.pageTags(p.id, page.path), ["packing", "Phoenix"], "#Packing is the packing already there");
  pages.writePage(p.id, page.path, "#Packing for #Phoenix and #Denver");
  assert.deepEqual(tags.pageTags(p.id, page.path), ["packing", "Phoenix", "Denver"], "added, never twice");
});

test("a person and an event can be in a project: a mirror leaves it alone, and archiving the project leaves them in use", async () => {
  const { archiveProject } = await import("../src/archive.js");
  const filingModule = await import("../src/filing.js");
  const made = (await import("../src/projects.js")).createProject("Budget work");
  const project = filingModule.ensureProjectEntity(made)!;
  const person = entities.createEntity({ role: "person", properties: { title: "Sam Rivera", project: [project.id] } });
  const source = { kind: "eds-event", key: "cal/u-budget" };
  const event = entities.mirrorEvent({ source, title: "Budget review", start: "2026-11-10T09:00" });
  const task = entities.createEntity({ role: "task", properties: { title: "Draft the budget", project: [project.id] } });
  entities.updateEntity(event.id, { properties: { project: [project.id] } });
  assert.deepEqual(filingModule.filedUnder(entities.getEntity(person.id)), [project.id]);

  const moved = entities.mirrorEvent({ source, title: "Budget review (moved)", start: "2026-11-11T09:00" });
  assert.equal(moved.properties.title, "Budget review (moved)");
  assert.deepEqual(moved.properties.project, [project.id], "the calendar does not know of it, and does not take it away");

  archiveProject(made.id);
  assert.ok(entities.getEntity(task.id).archived, "a task filed only here goes quiet with it");
  assert.ok(!entities.getEntity(person.id).archived, "a person outlives their project");
  assert.ok(!entities.getEntity(event.id).archived, "a meeting stays on the calendar");
  assert.deepEqual(filingModule.filedUnder(entities.getEntity(event.id)), [project.id], "and it still says what it was for");
});

test("an organization is a thing: words become it, one name is one, and a person may be at several", () => {
  const a = entities.createEntity({ role: "person", properties: { title: "Ana Ruiz", organization: "Newsela" } });
  const b = entities.createEntity({ role: "person", properties: { title: "Ben Ito", organization: ["newsela ", "School Ahead"] } });
  const [newsela] = entities.organizationsOf(a);
  assert.equal(newsela!.title, "Newsela");
  assert.deepEqual(entities.organizationsOf(b).map((o) => o.title), ["Newsela", "School Ahead"], "one name is one, whatever its case");
  assert.deepEqual(entities.organizationsOf(b)[0]!.id, newsela!.id);
  const row = entities.listPeople().find((p) => p.id === b.id)!;
  assert.equal(row.organization, "Newsela");
  assert.equal(row.organizations!.length, 2);
  assert.equal(entities.kindOfEntity(entities.getEntity(newsela!.id)), "organization");
  const nobody = entities.createEntity({ role: "organization", properties: { title: "Nobody Yet" } });
  assert.ok(entities.listOrganizations().some((o) => o.id === nobody.id), "listed with no people");
  entities.setMyOrganizations(["NEWSELA"]);
  assert.deepEqual(entities.myOrganizations(), ["Newsela"]);
  entities.setMyOrganizations([]);
  assert.deepEqual(entities.myOrganizations(), []);
});

test("words a person held before organizations were things are settled into them, and a second run changes nothing", () => {
  const p = entities.createEntity({ role: "person", properties: { title: "Old Style" } });
  // As an older record holds it: in the store, past what turns words into a thing.
  entities.getEntity(p.id).properties.organization = "Old Firm";
  entities.settleOrganizations();
  assert.deepEqual(entities.organizationsOf(entities.getEntity(p.id)).map((o) => o.title), ["Old Firm"]);
  const v = entities.getEntity(p.id).version;
  entities.settleOrganizations();
  assert.equal(entities.getEntity(p.id).version, v);
});

test("a connection undone: a field's or an edge's goes; what the words make stays, and says so; an event's people are the calendar's", () => {
  const grace = entities.createEntity({ role: "person", properties: { title: "Grace Undone" } });
  const task = entities.createEntity({ role: "task", properties: { title: "Undo me" } });
  const note = entities.createEntity({ role: "note", properties: { title: "Words" } });
  entities.connect(task.id, grace.id, { type: "about" });
  entities.setInlineRelations(task.id, [{ to: grace.id, field: "notes" }]);
  const of = () => entities.connections(task.id).out.filter((c) => c.entity.id === grace.id);
  assert.deepEqual(of().map((c) => c.fixed).sort(), ["text", undefined].sort());
  entities.disconnect(task.id, grace.id);
  assert.deepEqual(of().map((c) => c.fixed), ["text"], "the mention stays, as the words still make it");
  entities.connect(note.id, grace.id);
  assert.ok(entities.connections(note.id).out.some((c) => c.entity.id === grace.id && c.by === "field" && !c.fixed));
  entities.disconnect(note.id, grace.id);
  assert.ok(!entities.connections(note.id).out.some((c) => c.entity.id === grace.id));
  const ev = entities.createEntity({ role: "event", properties: { title: "Met", attendees: [grace.id], organizer: grace.id } });
  assert.ok(entities.connections(ev.id).out.every((c) => !c.fixed), "one of Talaris's own is its own to change");
  const mirrored = entities.mirrorEvent({ source: { kind: "eds-event", key: "work/undone-1" }, title: "Calendar's", start: "2026-11-05T10:00", attendees: [{ email: "grace.undone@example.org" }] });
  const people = entities.connections(mirrored.id).out.filter((c) => c.name === "attendees");
  assert.ok(people.length && people.every((c) => c.fixed === "calendar"), "an event's people are the calendar's");
});

test("a time on another clock: read as that clock has it, here as it reads here, whichever side of a change of clocks", async () => {
  const { instantOn, hereFrom } = await import("../src/zoned.js");
  assert.equal(new Date(instantOn("2026-11-09T14:00:00", "America/New_York")).toISOString(), "2026-11-09T19:00:00.000Z", "winter, five behind");
  assert.equal(new Date(instantOn("2026-07-09T14:00", "America/New_York")).toISOString(), "2026-07-09T18:00:00.000Z", "summer, four behind");
  assert.equal(new Date(instantOn("2026-11-09T14:00:00", "Asia/Tokyo")).toISOString(), "2026-11-09T05:00:00.000Z", "ahead of UTC");
  assert.ok(Number.isNaN(instantOn("2026-11-09", "America/New_York")), "a day has no clock");
  assert.ok(Number.isNaN(instantOn("2026-11-09T14:00", "Not/AZone")), "nor does a zone that is none");
  assert.equal(hereFrom("2026-11-09T14:00:00", undefined), "2026-11-09T14:00:00", "saying nothing, as written");
  assert.equal(hereFrom("2026-11-09", "America/New_York"), "2026-11-09", "a day stays a day");
  const here = new Date(Date.UTC(2026, 10, 9, 19, 0));
  assert.equal(hereFrom("2026-11-09T14:00:00", "America/New_York"), `2026-11-09T${String(here.getHours()).padStart(2, "0")}:00`);
});

test("a keyring not open yet is waited for: looked at quietly, asked once more, and a wrong key is not waited for", async () => {
  const { untilStoreOpens, KeyringClosed, Locked } = vault;
  const tries: string[] = [];
  let open = false, looks = 0, ready = false;
  const said: string[] = [];
  const ways = {
    tryKey: () => { tries.push("try"); if (!ready) throw new KeyringClosed("the login keyring is locked"); },
    isOpen: () => { looks++; if (looks === 40) { open = true; ready = true; } return open; },
    pause: async () => {},
    say: (t: string) => said.push(t),
    everyMs: 3000,
    askAgainMs: 30000,
  };
  await untilStoreOpens(ways);
  assert.equal(looks, 40, "looked at until it was open");
  assert.equal(tries.length, 3, "tried at the start, asked once more, then when open: never over and over");
  assert.equal(said.length, 1, "said once");
  await assert.rejects(untilStoreOpens({ ...ways, tryKey: () => { throw new Locked("the keyring's key does not open this store"); } }), /does not open/);
});

test("a card already tied on another machine (another book id, the same card id) finds its person: no second one", () => {
  const first = entities.personFromCard({ key: "book-on-laptop/abc123", name: "No Email Person", emails: [], phones: ["555-0100"] } as never)!;
  const again = entities.personFromCard({ key: "book-on-mini/abc123", name: "No Email Person", emails: [], phones: ["555-0100"] } as never)!;
  assert.equal(again.id, first.id);
});

test("@ names people first name first, and lists the most often cited first", async () => {
  const m = await import("../src/mentionables.js");
  const { spokenName } = await import("../src/names.js");
  assert.deepEqual(["Cruz, Melissa", "Melissa Cruz", "John Smith, Jr.", "Smith, John, Dr"].map(spokenName), ["Melissa Cruz", "Melissa Cruz", "John Smith, Jr.", "Smith, John, Dr"]);
  const person = (title: string) => entities.createEntity({ role: "person", properties: { title } } as never);
  const [never, often, once] = [person("Qualls, Ann"), person("Qualls, Zed"), person("Bo Qualls")];
  const cite = (id: string) => entities.createEntity({ role: "note", properties: { body: `[@x](talaris:${id}) and [@x](talaris:${id})` } } as never);
  await import("../src/mentions.js");
  cite(often.id); cite(often.id); cite(once.id);
  const got = m.findMentionables("qualls", "").filter((x) => x.kind === "contact");
  assert.deepEqual(got.map((x) => [x.title, x.cited ?? 0]), [["Zed Qualls", 2], ["Bo Qualls", 1], ["Ann Qualls", 0]], "each thing citing them once, however often");
  assert.equal(m.findMentionables("ann qualls", "")[0]!.id, never.id, "found by the name as it is said");
  const within = person("Cy Squalls"); cite(within.id); cite(within.id); cite(within.id);
  assert.equal(m.findMentionables("qualls", "").findIndex((x) => x.id === within.id), 3, "in the middle of a name: after those it begins, though cited more");
  const just = entities.createEntity({ role: "note", properties: { title: "Qualls" } } as never);
  assert.equal(m.findMentionables("qualls", "")[0]!.id, just.id, "called just that: first, cited or not");
  // Far down the alphabet, among very many: still first.
  for (let i = 0; i < 100; i++) person(`Aaa ${i} Qualls`);
  assert.equal(m.findMentionables("qualls", "", 3)[1]!.id, often.id);
});

test("someone an invitation names is made first name first", () => {
  assert.equal(entities.titleOf(entities.personFor("ida.north@x.org", "North, Ida")), "Ida North");
  entities.personFor("jo.south@x.org");
  assert.equal(entities.titleOf(entities.personFor("jo.south@x.org", "South, Jo")), "Jo South", "and once a name is known for an address");
});
