// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

// Canvases and Morgan's threads as things Files lists, reads and connects; and lists.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";

const sandbox = mkdtempSync(join(tmpdir(), "talaris-things-"));
process.env.TALARIS_DATA_DIR = join(sandbox, "data");
process.env.TALARIS_PROJECTS = join(sandbox, "Projects");
process.env.TALARIS_CONFIG_DIR = join(sandbox, "config");
process.env.TALARIS_STATE_DIR = join(sandbox, "state");
process.env.TALARIS_KEY = randomBytes(32).toString("base64");
process.env.HEYMORGAN_SOCKET = join(sandbox, "no-morgan.sock");

const projects = await import("../src/projects.js");
const canvases = await import("../src/canvases.js");
const pages = await import("../src/pages.js");
const files = await import("../src/files.js");
const threads = await import("../src/threads.js");
const meaning = await import("../src/meaning.js");
const suggest = await import("../src/suggest.js");
const entities = await import("../src/entities.js");
const filelists = await import("../src/filelists.js");
const context = await import("../src/context.js");
const tasks = await import("../src/tasks.js");

after(() => { files.stopAll(); rmSync(sandbox, { recursive: true, force: true }); });

mkdirSync(process.env.TALARIS_CONFIG_DIR!, { recursive: true });
writeFileSync(join(process.env.TALARIS_CONFIG_DIR!, "config.json"), JSON.stringify({ meaning: { on: true, url: "http://model.test", model: "test-embed", describe: false } }));
meaning.setEmbedder(async (_s, texts) => texts.map((t) => {
  const v = new Float32Array(64);
  for (const w of t.toLowerCase().match(/[a-z]+/g) ?? []) {
    if (w.length < 4) continue;
    const h = createHash("sha256").update(w).digest();
    v[h[0]! % 64]! += 1;
  }
  let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1;
  return v.map((x) => x / n);
}));

const home = projects.ensureHome();
const garden = projects.createProject("Garden");
const bare = projects.createProject("Bare");
const T = 1792900000000;
const thread = (n: number, title: string, summary: string, ts: number[]) => ({ id: `${ts[0]}-${n}`, t0: ts[0]!, t1: ts.at(-1)!, title, summary, exchanges: ts.length, ts });

let gardenCanvas = "";
test("a canvas's words, read top to bottom and left to right", () => {
  const top = canvases.readCanvas(garden.id, canvases.createChild(garden.id, null, "Canvas").canvas.id);
  gardenCanvas = top.id;
  top.items.push({ id: "b", x: 300, y: 10, w: 100, h: 60, text: "Raised beds" }, { id: "a", x: 10, y: 0, w: 100, h: 60, text: "Tomato seedlings" },
    { id: "c", x: 10, y: 200, w: 100, h: 60, kind: "card", entity: "x", seen: { title: "Order compost" } });
  canvases.writeCanvas(garden.id, top);
  const words = canvases.canvasWords(canvases.readCanvas(garden.id, top.id));
  assert.ok(words.indexOf("Tomato seedlings") < words.indexOf("Raised beds") && words.indexOf("Raised beds") < words.indexOf("Order compost"), words);
});

test("canvases and threads are rows in Files: canvases in their project, threads in Home", () => {
  threads.setThreads([thread(0, "Garden canvas talk", "Tomato seedlings wilted in the raised beds; order compost.", [T, T + 1000]),
    thread(1, "Dinner plans", "Pasta on Friday.", [T + 5000])]);
  const rows = files.listFiles().rows;
  const canvas = rows.find((r) => r.type === "canvas" && r.project === garden.id)!;
  assert.ok(canvas, "the garden's canvas");
  assert.equal(canvas.thing, `canvas:${garden.id}/${canvas.key.split("/")[1]}`);
  const t = rows.find((r) => r.key === `t:${T}-0`)!;
  assert.equal(t.project, home.id);
  assert.equal(t.type, "conversation");
  assert.equal(files.listFiles({ project: garden.id, types: ["conversation"] }).rows.length, 0, "threads live in Home");
  assert.equal(files.fileCounts().type.conversation, 2);
});

test("canvases and threads are read and embedded; a thread's description is Morgan's summary until written over", async () => {
  await meaning.reindex();
  const rows = files.listFiles().rows;
  const states = meaning.fileReadStates(rows);
  const canvas = rows.find((r) => r.type === "canvas" && r.project === garden.id)!;
  assert.equal(states.read[canvas.key], "read");
  assert.equal(states.read[`t:${T}-0`], "read");
  // A canvas with nothing on it: not listed, not read, and suggested for nothing; still named by its project.
  assert.ok(!rows.some((r) => r.type === "canvas" && r.project === bare.id));
  const bareKey = `canvas:${bare.id}/${canvases.createChild(bare.id, null, "Canvas").canvas.id}`;
  assert.equal(meaning.indexed(bareKey), null);
  assert.equal(suggest.suggestionsFor(bareKey).suggestions.length, 0);
  assert.equal(suggest.thing(bareKey).title, "Bare canvas");
  assert.match(states.about[`t:${T}-0`]!, /wilted/);
  const key = `thread:${home.id}/${T}-0`;
  assert.ok(meaning.editPageDescription(key, "Blight, and what to do about it"));
  assert.deepEqual(meaning.thingDescription(key), { about: "Blight, and what to do about it", aboutByYou: true, read: true });
  assert.ok(meaning.editPageDescription(key, ""));
  assert.match(meaning.thingDescription(key).about, /wilted/);
  // The passes the edits set off, finished, and one more: what is read now is the summary alone.
  while (meaning.meaningStatus().indexing) await new Promise((r) => setTimeout(r, 10));
  await meaning.reindex();
});

test("a thread is suggested for a canvas it shares its matter with, and connects", async () => {
  const cv = gardenCanvas;
  const s = suggest.suggestionsFor(`canvas:${garden.id}/${cv}`).suggestions.find((x) => x.key === `thread:${home.id}/${T}-0`);
  assert.ok(s, "the blight thread");
  assert.equal(s!.kind, "conversation");
  const way = s!.ways.find((w) => w.how === "connect")!;
  assert.match(suggest.accept(`canvas:${garden.id}/${cv}`, s!.key, way).said, /connected/);
  const e = threads.threadEntity(`${T}-0`);
  assert.equal(suggest.keyOfEntity(e), `thread:${home.id}/${T}-0`);
  assert.ok(entities.connections(e.id).in.length + entities.connections(e.id).out.length > 0);
});

test("a thread merged by Morgan: its id leads to the kept one, and what was tied to it follows", () => {
  const was = threads.threadEntity(`${T}-0`);
  const ties = entities.connections(was.id).in.length + entities.connections(was.id).out.length;
  // Morgan merged the blight thread into a newer one holding its exchanges.
  const moved = threads.setThreads([thread(0, "Garden troubles", "Blight, and slugs on the raised beds.", [T + 9000, T, T + 1000]),
    thread(1, "Dinner plans", "Pasta on Friday.", [T + 5000])]);
  assert.equal(moved.moved, 1);
  assert.equal(threads.currentId(`${T}-0`), `${T + 9000}-0`);
  const now = threads.threadEntity(`${T + 9000}-0`);
  assert.equal(entities.connections(now.id).in.length + entities.connections(now.id).out.length, ties);
  assert.equal(threads.threadById(`${T}-0`)?.title, "Garden troubles");
});

test("a thread brought into a project by a shortcut; lists hold only the project's", () => {
  const sc = files.makeThingShortcut(garden.id, `thread:${home.id}/${T + 9000}-0`);
  assert.equal(sc.project, garden.id);
  assert.equal(sc.type, "conversation");
  assert.throws(() => files.makeThingShortcut(garden.id, `thread:${home.id}/${T + 9000}-0`), /already/);
  const reading = filelists.createList(garden.id, "Reading");
  const sub = filelists.createList(garden.id, "Pests", reading.id);
  const mine = new Set(files.listFiles({ project: garden.id }).rows.map((r) => r.key));
  const canvas = files.listFiles({ project: garden.id, types: ["canvas"] }).rows[0]!;
  assert.deepEqual(filelists.addToList(garden.id, sub.id, [sc.key, `t:${T + 5000}-1`], (k) => mine.has(k)), { added: 1, refused: [`t:${T + 5000}-1`] });
  filelists.addToList(garden.id, reading.id, [canvas.key], (k) => mine.has(k));
  assert.deepEqual(files.listFiles({ project: garden.id, list: reading.id }).rows.map((r) => r.key), [canvas.key, sc.key], "its own, then its lists'");
  const tree = filelists.listTree(garden.id);
  assert.equal(tree[0]!.count, 2);
  assert.equal(tree[0]!.children[0]!.name, "Pests");
  assert.throws(() => filelists.moveList(garden.id, reading.id, sub.id), /inside itself/);
});

test("what is in no other project is Home's; a thing with a shortcut elsewhere is in each", () => {
  const homes = files.listFiles({ project: home.id }).rows;
  assert.ok(homes.some((r) => r.key === `t:${T + 5000}-1`), "dinner, only in Home");
  const blight = files.listFiles({ project: home.id }).rows.find((r) => r.key === `t:${T + 9000}-0`)!;
  assert.deepEqual(blight.alsoIn, [garden.id]);
  const sc = files.listFiles({ project: garden.id, types: ["conversation"] }).rows[0]!;
  assert.deepEqual(sc.alsoIn, [home.id]);
});

test("a page renamed keeps its place in lists", () => {
  pages.writePage(garden.id, "Seeds", "What to sow.");
  const key = `p:${garden.id}/Writing/Seeds.md`;
  const l = filelists.createList(garden.id, "Plans");
  filelists.addToList(garden.id, l.id, [key], () => true);
  pages.movePage(garden.id, "Seeds", null, "Seeds to sow");
  assert.deepEqual(filelists.members(garden.id, l.id), [`p:${garden.id}/Writing/Seeds to sow.md`]);
  assert.equal(filelists.deleteList(garden.id, l.id), 1);
});

test("the launcher's context finds threads by their titles", () => {
  const c = context.contextFor("dinner");
  const hit = c.hits.find((h) => h.kind === "conversation");
  assert.equal(hit?.thread, `${T + 5000}-1`);
});

test("a summary names the person throughout: their own name ties a thread to no one", () => {
  const jeffs = [entities.createEntity({ role: "person", properties: { title: "Jeff Moore" } }), entities.createEntity({ role: "person", properties: { title: "Jeff Bender" } })];
  const ana = entities.createEntity({ role: "person", properties: { title: "Ana Silva" } });
  const list = [...threads.threads().map((t) => ({ ...t })), thread(2, "Seed swap", "Jeff asked Morgan when Ana Silva's seed swap is; Jeff will bring beans.", [T + 20000])];
  threads.setThreads(list, "Jeff");
  const s = suggest.suggestionsFor(`thread:${home.id}/${T + 20000}-2`).suggestions;
  assert.ok(s.some((x) => x.id === ana.id), "Ana, named");
  assert.ok(!s.some((x) => jeffs.some((j) => j.id === x.id)), "neither Jeff");
});

test("an @ finds a conversation by what it was about", async () => {
  const { findMentionables } = await import("../src/mentionables.js");
  const m = findMentionables("dinner", garden.id).find((x) => x.kind === "thread")!;
  assert.equal(m.where, `${T + 5000}-1`);
  assert.equal(m.projectName, "Morgan");
  assert.equal(findMentionables("", garden.id).filter((x) => x.kind === "thread").length, 0, "not before something is typed");
});

test("Morgan away: the copy is kept, and why it was not asked is said", async () => {
  const r = await threads.syncThreads();
  assert.equal(r.ok, false);
  assert.equal(threads.threads().length, 3);
  assert.match(threads.threadsStatus().error, /could not be asked/);
});

test("a name filed as an address book files it is the same name: Groninger, Margaret is Margaret Groninger", async () => {
  const filed = entities.createEntity({ role: "person", properties: { title: "Groninger, Margaret", emails: ["mg@school.example"] } });
  const said = entities.createEntity({ role: "person", properties: { title: "Margaret Groninger" } });
  const same = suggest.suggestionsFor(`e:${said.id}`).suggestions.find((x) => x.id === filed.id);
  assert.ok(same, "offered");
  assert.ok(same!.why.includes("The same name"));
  assert.ok(same!.ways.some((w) => w.how === "merge"), "as one to merge");
  // And found in words as it is said, by her first name too — not as "Groninger,".
  const t = tasks.createTask({ title: "Debrief with Margaret about the framework" });
  const s = suggest.suggestionsFor(`e:${t.id}`).suggestions;
  assert.ok(!s.some((x) => x.why.some((w) => w.includes("Groninger,"))));
  assert.ok(s.some((x) => x.id === filed.id && x.why.some((w) => w.includes("Margaret"))));
});

test("two people tied to one address-book card are one person, offered to be made one", () => {
  const a = entities.createEntity({ role: "person", properties: { title: "Nelson, John" }, sources: [{ kind: "eds-contact", key: "book/card-1" }] });
  const b = entities.createEntity({ role: "person", properties: { title: "J. Nelson" } });
  entities.tieContact(b.id, "book/card-1", true);
  assert.deepEqual(entities.sharingCards(b.id).map((x) => x.id), [a.id]);
  const s = suggest.suggestionsFor(`e:${b.id}`).suggestions.find((x) => x.id === a.id)!;
  assert.ok(s.why.includes("The same contact card"));
  assert.ok(s.ways.some((w) => w.how === "merge"));
});

test("a person is edited in Talaris once given anything that does not come in by itself, and not before", () => {
  const card = entities.personFromCard({ key: "book/card-only", name: "Card Only", emails: ["card.only@example.org"], phones: ["555-0100"] })!;
  const mailed = entities.createEntity({ role: "person", properties: { title: "someone@example.org", emails: ["someone@example.org"] } });
  const row = (id: string) => entities.listPeople().find((p) => p.id === id)!;
  assert.equal(row(card.id).edited, undefined, "a card's name, address and phone come in by themselves");
  assert.equal(row(mailed.id).edited, undefined, "so does someone from mail");
  assert.ok(row(card.id).created, "when they came is said, to sort by");
  entities.updateEntity(card.id, { tags: ["board"] } as never);
  assert.equal(row(card.id).edited, true, "given a tag");
  entities.updateEntity(mailed.id, { "talaris:edited": "2026-12-01T00:00:00Z" } as never);
  assert.equal(row(mailed.id).edited, true, "changed by hand");
});

test("a conversation with no thread yet is listed in Home, kept from search, and what is tied to it follows it into its thread", () => {
  const talk = { ...thread(0, "So what should I plant", "", [T + 100_000, T + 101_000]), id: `u${T + 100_000}` };
  threads.setThreads([], undefined, [], [talk]);
  assert.ok(files.listFiles({ project: home.id }).rows.some((r) => r.key === `t:${talk.id}` && r.type === "conversation"));
  assert.ok(!threads.threads().some((t) => t.id === talk.id));
  assert.equal(threads.threadById(talk.id)?.title, "So what should I plant");
  const was = threads.threadEntity(talk.id);
  const planter = entities.createEntity({ role: "person", properties: { title: "A Planter" } });
  entities.link({ from: planter.id, to: was.id, type: "related" });
  const filed = { ...thread(0, "Planting", "What to plant, and when.", [T + 100_000, T + 101_000]), id: `${T + 100_000}-0` };
  threads.setThreads([filed]);
  assert.equal(threads.currentId(talk.id), filed.id);
  assert.ok(!files.listFiles({ project: home.id }).rows.some((r) => r.key === `t:${talk.id}`));
  assert.ok(entities.connections(threads.threadEntity(filed.id).id).in.some((c) => c.entity.id === planter.id));
});

test("the Library deletes a conversation through Morgan: asked first, then done, and let go of at once", async () => {
  const doomed = thread(1, "Deleted from the Library", "Gone soon.", [T + 120_000]);
  threads.setThreads([doomed]);
  const was = threads.threadEntity(doomed.id);
  const heard: string[] = [];
  const dir = mkdtempSync(join(tmpdir(), "talaris-morgan-"));
  const socket = join(dir, "s");
  const server = createServer((c) => c.on("data", (b) => {
    const line = b.toString().trim();
    heard.push(line);
    const answer = line.endsWith("--preview") ? { ok: true, exchanges: 1, notes: [{ topic: "Work", note: "A note." }] }
      : line.startsWith("delete") ? { ok: true, exchanges: 1, threads: 1, notes: 0 }
        : line === "threads" ? { ok: true, threads: [], unfiled: [], deleted: [doomed.id] } : { ok: true };
    c.end(JSON.stringify(answer) + "\n");
  }));
  await new Promise<void>((ok) => server.listen(socket, ok));
  const before = process.env.HEYMORGAN_SOCKET;
  process.env.HEYMORGAN_SOCKET = socket;
  try {
    assert.deepEqual(await threads.deletingThread(doomed.id), { exchanges: 1, notes: [{ topic: "Work", note: "A note." }] });
    assert.ok(threads.threadById(doomed.id), "asking deletes nothing");
    await threads.deleteThread(doomed.id, true);
    assert.ok(heard.includes(`delete conversation ${doomed.id} --notes`), heard.join(" | "));
    assert.equal(threads.threadById(doomed.id), null);
    assert.throws(() => entities.getEntity(was.id));
    await assert.rejects(threads.deleteThread("1; all", false));
    assert.ok(!heard.some((line) => line.includes("all")), "nothing but an id goes on the line");
  } finally {
    if (before === undefined) delete process.env.HEYMORGAN_SOCKET; else process.env.HEYMORGAN_SOCKET = before;
    await new Promise((ok) => server.close(ok));
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the list says the same version as /files/version, threads changing it too, or the Library loads again forever", () => {
  threads.setThreads([thread(0, "Versioned", "Changes the count.", [T + 150_000])]);
  assert.equal(files.listFiles().version, files.filesVersion());
});

test("a thread Morgan deleted is let go of: its entity, its shortcuts and its place in lists; a list merely shorter proves nothing", () => {
  const keep = thread(0, "Staying", "Stays.", [T + 70_000]);
  const doomed = thread(1, "Doomed talk", "Should not outlive being deleted.", [T + 80_000]);
  const unsaid = thread(2, "Not mentioned", "Left out of the list, and not said to be deleted.", [T + 90_000]);
  threads.setThreads([keep, doomed, unsaid]);
  const was = threads.threadEntity(doomed.id);
  const kept = threads.threadEntity(unsaid.id);
  const sc = files.makeThingShortcut(garden.id, `thread:${home.id}/${doomed.id}`);
  threads.setThreads([keep], undefined, [doomed.id]);
  assert.throws(() => entities.getEntity(was.id));
  assert.throws(() => entities.getEntity(sc.entity!));
  assert.ok(!files.listFiles().rows.some((r) => r.name === "Doomed talk"));
  assert.equal(threads.threadById(doomed.id), null);
  // Only gone from the list: what is tied to it is not thrown away on a guess.
  assert.ok(entities.getEntity(kept.id));
});
