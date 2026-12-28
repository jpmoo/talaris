// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";

const sandbox = mkdtempSync(join(tmpdir(), "talaris-meaning-"));
process.env.TALARIS_DATA_DIR = join(sandbox, "data");
process.env.TALARIS_PROJECTS = join(sandbox, "Projects");
process.env.TALARIS_CONFIG_DIR = join(sandbox, "config");
process.env.TALARIS_STATE_DIR = join(sandbox, "state");
process.env.TALARIS_KEY = randomBytes(32).toString("base64");
// Never the Morgan running on this machine: a socket nothing listens on.
process.env.HEYMORGAN_SOCKET = join(sandbox, "no-morgan.sock");

const projects = await import("../src/projects.js");
const pages = await import("../src/pages.js");
const tasks = await import("../src/tasks.js");
const meaning = await import("../src/meaning.js");

after(() => rmSync(sandbox, { recursive: true, force: true }));
const settings = (m: object) => { mkdirSync(process.env.TALARIS_CONFIG_DIR!, { recursive: true }); writeFileSync(join(process.env.TALARIS_CONFIG_DIR!, "config.json"), JSON.stringify({ meaning: m })); };

// A stand-in for a model server: each word to a few of 64 dimensions, so texts sharing words (and their stems) are near.
let calls = 0;
const SAME: Record<string, string> = { money: "budget", spending: "budget", funds: "budget", children: "kids", students: "kids", pupils: "kids" };
meaning.setEmbedder(async (_s, texts) => {
  calls += texts.length;
  return texts.map((t) => {
    const v = new Float32Array(64);
    for (const raw of t.toLowerCase().replace(/^search_(document|query): /, "").match(/[a-z]+/g) ?? []) {
      const w = SAME[raw] ?? raw;
      if (w.length < 4) continue;
      const h = createHash("sha256").update(w).digest();
      v[h[0]! % 64]! += 1; v[h[1]! % 64]! += 0.5;
    }
    let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1;
    return v.map((x) => x / n);
  });
});

const home = projects.ensureHome();
const school = projects.createProject("School");

test("nothing is embedded, and nothing found, until it is on with a model server", async () => {
  pages.writePage(school.id, "Budget", "The budget for next year: money for the science lab and new books.");
  assert.equal(await meaning.reindex(), 0);
  assert.deepEqual(await meaning.searchMeaning("budget"), []);
  assert.equal(calls, 0, "nothing went to the model server");
});

test("on: pages, Home's pages of no other project and tasks are embedded, and found by what they are about", async () => {
  settings({ on: true, url: "http://model.test", model: "nomic-embed-text" });
  pages.writePage(school.id, "Recess", "Kids need more time outside; students focus better after recess.");
  pages.writePage(home.id, "Pages/Reading list", "Books to read this winter.");
  tasks.createTask({ title: "Ask the board about spending on the lab" });
  const n = await meaning.reindex();
  assert.ok(n >= 4, `embedded ${n}`);
  const hits = await meaning.searchMeaning("funds for the laboratory", { floor: 0.2 });
  assert.equal(hits[0]!.title, "Budget", "money and spending mean budget here");
  assert.ok(hits.some((h) => h.kind === "task"));
  const kids = await meaning.searchMeaning("how pupils learn", { floor: 0.2 });
  assert.equal(kids[0]!.title, "Recess");
  assert.match(kids[0]!.passage, /time outside/);
  assert.equal((await meaning.searchMeaning("budget", { kind: "task", floor: 0.2 }))[0]!.kind, "task");
});

test("only what changed is embedded again; what is gone is forgotten", async () => {
  const before = calls;
  assert.equal(await meaning.reindex(), 0, "nothing changed");
  assert.equal(calls, before);
  await new Promise((ok) => setTimeout(ok, 20));
  pages.writePage(school.id, "Recess", "Recess is cancelled when it rains.");
  assert.equal(await meaning.reindex(), 1);
  pages.deletePage(school.id, "Budget");
  await meaning.reindex();
  assert.ok(!(await meaning.searchMeaning("budget money", { floor: 0.2 })).some((h) => h.title === "Budget"));
});

test("kept sealed: the words are not in the file as they are", () => {
  const raw = readFileSync(join(process.env.TALARIS_DATA_DIR!, "meaning.sealed"));
  assert.ok(!raw.toString("latin1").includes("cancelled when it rains"));
  assert.ok(meaning.meaningStatus().items >= 3);
});

test("a long page is found by the passage that matches", () => {
  const long = Array.from({ length: 6 }, (_, i) => `Paragraph ${i}. ${"filler words here ".repeat(60)}`).join("\n\n");
  const parts = meaning.passages("Long page", long);
  assert.ok(parts.length > 1);
  assert.ok(parts.every((p) => p.startsWith("Long page")));
});

test("files: each not read until a pass reads it, then read — or read and holding no words", async () => {
  settings({ on: true, url: "http://model", model: "fake" });
  const files = await import("../src/files.js");
  const p = projects.createProject("Reading");
  mkdirSync(join(p.folder, "Files"), { recursive: true });
  writeFileSync(join(p.folder, "Files", "minutes.txt"), "The board agreed the budget for the garden.");
  writeFileSync(join(p.folder, "Files", "blank.txt"), "   ");
  writeFileSync(join(p.folder, "Files", "song.mp3"), "not words");
  const rows = () => files.listFiles({ project: p.id }).rows;
  const before = meaning.fileReadStates(rows());
  const of = (r: typeof before, name: string) => r.read[rows().find((x) => x.name === name)!.key];
  assert.equal(of(before, "minutes.txt"), "waiting");
  assert.equal(of(before, "song.mp3"), "unreadable", "of a kind with no words to read: said so");
  assert.ok(before.reading.pending >= 2);
  await meaning.reindex();
  const after_ = meaning.fileReadStates(rows());
  assert.equal(of(after_, "minutes.txt"), "read");
  assert.equal(of(after_, "blank.txt"), "nowords");
  assert.equal(after_.reading.pending, 0);
  // No Morgan to describe it: its tip is its own first words, not word that a description is coming.
  process.env.TALARIS_NO_MORGAN = "1";
  try {
    assert.equal(meaning.fileReadStates(rows()).about[rows().find((x) => x.name === "minutes.txt")!.key], "The board agreed the budget for the garden.");
  } finally { delete process.env.TALARIS_NO_MORGAN; }
  assert.ok((await meaning.searchMeaning("garden budget", { kind: "file", floor: 0.1 })).some((f) => f.title === "minutes.txt"), "found by what it says");
});

test("a file that gave no words: listed, and read again when asked", async () => {
  const rows = (await import("../src/files.js")).listFiles().rows;
  const blank = rows.find((r) => r.name === "blank.txt")!;
  assert.ok(meaning.filesWithNoWords().some((f) => f.key === blank.key));
  writeFileSync(blank.abs!, "Now it says something about compost.");
  // Changed, it would be read again by itself; asked, it is read again even unchanged in size and time.
  assert.equal(meaning.readAgain([blank.key]), 1);
  assert.equal(meaning.fileReadStates((await import("../src/files.js")).listFiles().rows).read[blank.key], "waiting");
  await meaning.reindex();
  assert.ok(!meaning.filesWithNoWords().some((f) => f.key === blank.key));
});

test("how much has been read moves on when something is, and not at a pass that finds nothing to do", async () => {
  await meaning.reindex();
  const was = meaning.readingsSoFar();
  await meaning.reindex();
  assert.equal(meaning.readingsSoFar(), was, "nothing read: the Library has no reason to read its list again");
  const blank = (await import("../src/files.js")).listFiles().rows.find((r) => r.name === "blank.txt")!;
  meaning.readAgain([blank.key]);
  await meaning.reindex();
  assert.ok(meaning.readingsSoFar() > was);
});

/** A gray square as an uncompressed TIFF. */
function tiff(side = 32): Buffer {
  const tags = [[256, 3, 1, side], [257, 3, 1, side], [258, 3, 1, 8], [259, 3, 1, 1], [262, 3, 1, 1], [273, 4, 1, 8], [277, 3, 1, 1], [278, 3, 1, side], [279, 4, 1, side * side]] as const;
  const head = Buffer.from([0x49, 0x49, 42, 0, 0, 0, 0, 0]), ifd = Buffer.alloc(2 + tags.length * 12 + 4);
  head.writeUInt32LE(8 + side * side, 4);
  ifd.writeUInt16LE(tags.length, 0);
  tags.forEach(([tag, type, count, value], i) => { const at = 2 + i * 12; ifd.writeUInt16LE(tag, at); ifd.writeUInt16LE(type, at + 2); ifd.writeUInt32LE(count, at + 4); ifd.writeUInt32LE(value, at + 8); });
  return Buffer.concat([head, Buffer.alloc(side * side, 0x80), ifd]);
}

test("a picture of a kind no model opens is described as a PNG", async (t) => {
  const { spawnSync } = await import("node:child_process");
  const has = (c: string) => spawnSync("which", [c]).status === 0;
  if (!has("ffmpeg") && !has("soffice")) { t.skip("nothing here to turn a TIFF into a PNG"); return; }
  const filetext = await import("../src/filetext.js");
  const sent: string[] = [];
  filetext.setDescriber(async (bytes) => { sent.push(bytes.subarray(1, 4).toString("latin1")); return "A gray square."; });
  try {
    assert.equal(await filetext.textOfBytes(tiff(), "square.tiff"), "Picture: A gray square.");
    assert.deepEqual(sent, ["PNG"]);
  } finally { filetext.setDescriber(null); }
});

test("the words themselves are found, as typed together, case and accents aside, with no model server", () => {
  settings({});
  const other = projects.createProject("Words elsewhere");
  pages.writePage(other.id, "Far", "Nothing here but the Café Müller minutes.");
  pages.writePage(school.id, "Near", "We met at the cafe muller again, about [@Lab](talaris:abc123) funding.");
  const near = meaning.findWords("CAFE MULLER", { first: school.id });
  assert.deepEqual(near.found.map((f) => f.title), ["Near", "Far"]);
  assert.equal(near.found[0]!.hit, "cafe muller");
  assert.equal(near.found[1]!.hit, "Café Müller");
  assert.equal(near.found[0]!.open, `page:${school.id}/Near`);
  assert.ok(near.found[0]!.after.includes("Lab funding"), "a link's words, not where it goes");
  assert.deepEqual(meaning.findWords("muller cafe").found, [], "the words as typed together");
  assert.deepEqual(meaning.findWords("c").found, [], "too little to go on");
  assert.ok(meaning.findWords("CAFE MULLER", { first: school.id }).found[0]!.here, "which are the project's, said");
  pages.writePage(other.id, "Muller, Cafe Muller", "On its own.");
  const called = meaning.findWords("cafe muller", { first: other.id }).found;
  assert.deepEqual(called.slice(0, 2).map((f) => f.title), ["Muller, Cafe Muller", "Far"], "those called it first, in the project first");
  const t = tasks.createTask({ title: "Ring cafe muller", due: "2026-12-01" });
  assert.deepEqual(meaning.findWords("ring cafe muller").found[0]!.when, { at: "2026-12-01", word: "due" }, "a task says when it is due");
  assert.equal(meaning.findWords("Far").found[0]!.when, undefined, "a page has no when");
  const all = meaning.findWords("cafe muller");
  assert.ok(all.kinds.page! >= 3 && all.kinds.task === 1, "how many of each");
  const only = meaning.findWords("cafe muller", { off: ["page"] });
  assert.deepEqual(only.found.map((f) => f.open), [`e:${t.id}`], "a kind left out");
  assert.equal(only.total, 1);
  assert.deepEqual(only.kinds, all.kinds, "how many of each stays as it was, to choose another");
  assert.deepEqual(meaning.findWords("abc123").found, [], "where a link goes is not what is written");
});

test("a project comes to be known by what is in it, and says what might belong and where a thing might", async () => {
  settings({ on: true, url: "http://model", model: "fake" });
  const profile = await import("../src/project-profile.js");
  const garden = projects.createProject("Garden club");
  const words = "tomato seedlings compost raised beds mulch tomato seedlings compost";
  pages.writePage(garden.id, "Beds", `Notes on ${words}.`);
  pages.writePage(garden.id, "Spring", `Spring plan: ${words} and more.`);
  pages.writePage(garden.id, "Tools", `Tools for ${words} on Saturdays.`);
  pages.writePage(home.id, "Allotment", `My allotment: ${words}, for later.`);
  pages.writePage(home.id, "Taxes", "Forms for the accountant about quarterly filings.");
  await meaning.reindex();
  const known = profile.profileOf(garden.id)!;
  assert.ok(known.keywords.includes("seedlings"), "its telling words");
  assert.ok(known.centre, "and the middle of what it says");
  const near = profile.nearProject(garden.id).map((n) => n.key);
  assert.ok(near.includes(`page:${home.id}/Allotment`), "what might belong");
  assert.ok(!near.includes(`page:${home.id}/Taxes`), "and not what does not");
  assert.ok(!near.includes(`page:${garden.id}/Beds`), "and not what is in it");
  assert.deepEqual(profile.projectsNear(`page:${home.id}/Allotment`).map((p) => p.project), [garden.id], "where a thing might go");
  assert.equal(profile.profileOf(home.id), null, "Home has none");
});

test("how alike some texts are, each to each, each embedded once; null when it is off", async () => {
  settings({ on: true, url: "http://model.test", model: "nomic-embed-text" });
  const before = calls, texts = ["harbor strike missiles", "missiles strike harbor", "cigar prices"];
  const rows = await meaning.likeness(texts, texts);
  assert.equal(calls - before, 3);
  assert.ok(rows![0]![1]! > .95 && rows![0]![2]! < rows![0]![1]!);
  settings({ on: false });
  assert.equal(await meaning.likeness(texts, texts), null);
});
