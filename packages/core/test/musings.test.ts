// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

const sandbox = mkdtempSync(join(tmpdir(), "talaris-musings-"));
process.env.TALARIS_DATA_DIR = join(sandbox, "data");
process.env.TALARIS_PROJECTS = join(sandbox, "Projects");
process.env.TALARIS_CONFIG_DIR = join(sandbox, "config");
process.env.TALARIS_STATE_DIR = join(sandbox, "state");
process.env.TALARIS_KEY = randomBytes(32).toString("base64");
process.env.TALARIS_NO_MORGAN = "1";

const muse = await import("../src/musings.js");
const projects = await import("../src/projects.js");
const tasks = await import("../src/tasks.js");
const web = await import("../src/weblinks.js");
const pages = await import("../src/pages.js");
const canvases = await import("../src/canvases.js");
after(() => rmSync(sandbox, { recursive: true, force: true }));
(await import("../src/start.js")).startCore();

const harbor = projects.createProject("Harbor grants"), boat = projects.createProject("Boat rebuild");
const draft = tasks.createTask({ title: "Draft the ferry safety narrative" });
const DOC = "https://docs.google.com/document/d/1234567890abcdefghijklmn/edit#heading=h.1";
const page = { title: "Untitled document", url: DOC, text: "The ferry safety narrative. Port Ellis carries forty thousand people a year, and its harbor grants have run out.", project: "" };
type Given = { kind: string; title: string; target: string }[];
let given = [] as Given, says = (_: Given) => 0;
muse.setJudge(async (_look, choices) => { given = choices; return { which: says(choices), why: "It says so" }; });
const pick = (title: string) => (c: Given) => c.findIndex((x) => x.title === title) + 1;

test("a page is itself at any of its addresses, and a Gmail message is its own", () => {
  assert.equal(muse.pageKey(DOC), muse.pageKey("https://docs.google.com/document/u/1/d/1234567890abcdefghijklmn/preview?x=1"));
  assert.notEqual(muse.pageKey("https://mail.google.com/mail/u/0/#inbox/AAA"), muse.pageKey("https://mail.google.com/mail/u/0/#inbox/BBB"));
  const g = "https://mail.google.com/mail/u/0/#inbox?compose=";
  assert.equal(muse.pageKey(`${g}new`, "Slip fees"), muse.pageKey(`${g}CllgCJ`, "Slip fees"));
  assert.notEqual(muse.pageKey(`${g}new`, "Slip fees"), muse.pageKey(`${g}new`, "Lunch"));
  assert.throws(() => muse.pageKey("file:///etc/passwd"));
});

test("said by its title and what it is in", () => {
  assert.equal(muse.appOf(DOC), "Google Docs");
  assert.equal(muse.appOf("https://www.example.org/a"), "example.org");
  assert.equal(muse.plainTitle("Slip fees - me@example.org - Gmail", "Gmail"), "Slip fees");
  assert.equal(muse.plainTitle("Draft - 2 - Google Docs", "Google Docs"), "Draft - 2");
});

test("only what is alike is asked about, and none is nothing", async () => {
  says = () => 0;
  assert.equal(await muse.lookAt(page), null);
  assert.deepEqual(given.map((c) => c.title).sort(), ["Draft the ferry safety narrative", "Harbor grants"]);
  given = [] as Given;
  assert.equal(await muse.lookAt({ ...page, title: "Soup", text: "Boil the onions slowly in butter until they are brown, and then add stock and a little wine." }), null);
  assert.equal(given.length, 0, "nothing alike: Morgan not asked");
  await muse.lookAt({ ...page, project: harbor.id });
  assert.ok(!given.some((c) => c.title === "Harbor grants"), "not the project you are in");
});

test("what sort of thing it is, and a name said short", async () => {
  assert.equal(muse.formOf("https://docs.google.com/presentation/d/x/edit"), "presentation");
  assert.equal(muse.formOf("https://docs.google.com/spreadsheets/u/0/d/x/edit"), "spreadsheet");
  assert.equal(muse.formOf("https://mail.google.com/mail/u/0/#inbox/A"), "email");
  assert.equal(muse.formOf("https://x.sharepoint.com/:p:/r/sites/y"), "presentation");
  assert.equal(muse.formOf("https://example.org/presentation"), "web page");
  assert.ok(muse.wrongForm("Do presentation for BOE", "spreadsheet") && !muse.wrongForm("Do presentation for BOE", "presentation") && !muse.wrongForm("Do slides for BOE", "presentation"));
  assert.ok(!muse.wrongForm("Do presentation for BOE", "document") && !muse.wrongForm("Review Dana's budget", "spreadsheet"));
  assert.ok(muse.initials("The Lakeside Board of Education met").includes("boe"));
  assert.deepEqual(muse.initials("the board met"), []);
  const boe = tasks.createTask({ title: "Do presentation for BOE" });
  says = () => 0;
  await muse.lookAt({ title: "Fall update - Google Slides", url: "https://docs.google.com/presentation/d/1234567890abcdefghijkl/edit", text: "Welcome. Lakeside Board of Education, regular meeting. Enrollment, staffing, facilities and what comes next.", project: "" });
  assert.ok(given.some((c) => c.target === boe.id));
  tasks.setDone(boe.id, true);
});

test("a task: said once, pinned, and its words not kept", async () => {
  says = pick("Draft the ferry safety narrative");
  assert.ok(await muse.lookAt(page));
  assert.equal(await muse.lookAt(page), null, "once a day of a page");
  const [m] = muse.musings();
  assert.deepEqual([m!.kind, m!.name, m!.target, m!.why], ["task", "Draft the ferry safety narrative", draft.id, "It says so"]);
  assert.ok(!readFileSync(join(sandbox, "data", "musings.sealed")).includes("ferry"), "sealed");
  assert.deepEqual(muse.answerMusing(m!.id, true), []);
  assert.equal(tasks.pinnedTasks()[0]?.id, draft.id);
});

test("not this: never again of that pair, though of another", async () => {
  tasks.pinTask(draft.id, false);
  const other = { ...page, url: "https://example.org/plan" };
  assert.ok(await muse.lookAt(other));
  assert.deepEqual(muse.answerMusing(muse.musings()[0]!.id, false), []);
  await muse.lookAt(other);
  assert.ok(!given.some((c) => c.target === draft.id));
  says = pick("Harbor grants");
  const m = await muse.lookAt(other);
  assert.equal(m?.target, harbor.id);
  muse.answerMusing(m!.id, true);
  assert.equal(web.projectLinks(harbor.id)[0]?.url, "https://example.org/plan");
  // Saved there already: not offered tomorrow.
  assert.equal(await muse.lookAt(other, Date.now() + 86_400_000), null);
});

test("pages judged one at a time, the latest of those waiting", async () => {
  says = () => 0;
  const n = (i: number) => muse.looked({ ...page, url: `https://example.org/wait/${i}` });
  const first = n(1);
  await Promise.resolve();
  given = [] as Given;
  const got = await Promise.all([first, n(2), n(3)]);
  assert.deepEqual(got, [{ made: false }, { made: false }, { made: false }]);
  says = pick("Boat rebuild");
  assert.deepEqual(await muse.looked({ url: "https://example.org/sloop", title: "Boat rebuild", text: "Everything there is to do for the boat rebuild before the spring, in order and with who does it.", project: "" }), { made: true });
  muse.answerMusing(muse.musings()[0]!.id, false);
});

test("a document in a program: a file as saved, or a draft; matched to tasks alone", async () => {
  given = [] as Given;
  says = () => 0;
  const file = join(sandbox, "ferry.md");
  writeFileSync(file, `${page.text} Harbor grants pay for it, and the ferry safety narrative says why.`);
  await muse.lookAt({ doc: file, app: "Editor" });
  assert.ok(given.length > 0 && given.every((c) => c.kind === "task"));
  says = (c) => (c.length ? 1 : 0);
  const made = await muse.lookAt({ doc: "draft:wordcraft/ab12", app: "WordCraft", text: page.text });
  assert.deepEqual([made?.kind, made?.title, made?.url, made?.page], ["task", "Untitled document", "", "draft:wordcraft/ab12"]);
  assert.equal(await muse.lookAt({ doc: "draft:wordcraft/ab12", app: "WordCraft", text: page.text }), null, "once a day");
  assert.equal(muse.musings().find((m) => m.id === made!.id)?.app, "WordCraft");
  muse.answerMusing(made!.id, false);
  assert.equal(muse.fileForm("/x/Budget.XLSX"), "spreadsheet");
  assert.throws(() => muse.looked({ doc: "/x/id_ed25519" }));
  await assert.rejects(muse.lookAt({ doc: "notes.md" }), "a whole path");
});

test("a page and a canvas of Talaris's: by its own words, not a day's page, and not its cards", async () => {
  says = (c) => (c.length ? 1 : 0);
  pages.writePage(harbor.id, "Notes/Crossing", page.text);
  const made = await muse.lookAt({ doc: `page:${harbor.id}/Notes/Crossing`, app: "Notes" });
  assert.deepEqual([made?.title, made?.app, made?.kind], ["Crossing", "Notes", "task"]);
  muse.answerMusing(made!.id, false);
  pages.writePage(harbor.id, "Daily/2026-12-30", page.text);
  const daily = { doc: `page:${harbor.id}/Daily/2026-12-30`, app: "Notes" };
  assert.equal(await muse.lookAt(daily), null, "never the whole day");
  const part = await muse.lookAt({ ...daily, text: "Finish the ferry safety narrative tonight" });
  assert.equal(part?.title, "Daily note");
  muse.answerMusing(part!.id, true);
  given = [] as Given;
  await muse.lookAt({ ...daily, text: "Work out what the weekly review needs" });
  assert.ok(!given.some((c) => c.title.startsWith("Draft the ferry")), "that one is said and done; the day goes on");
  tasks.pinTask(draft.id, false);
  const c = canvases.createChild(harbor.id, null, "Plan").canvas;
  const at = { x: 0, y: 0, w: 200, h: 80 };
  const put = (items: object[]) => canvases.writeCanvas(harbor.id, { ...canvases.readCanvas(harbor.id, c.id), items } as never);
  put([{ id: "a", kind: "entity", ref: draft.id, seen: { title: page.text }, ...at }]);
  assert.equal(await muse.lookAt({ doc: `canvas:${harbor.id}/${c.id}`, app: "Canvas" }), null, "cards alone");
  put([{ id: "n", kind: "note", text: page.text, ...at }]);
  assert.equal((await muse.lookAt({ doc: `canvas:${harbor.id}/${c.id}`, app: "Canvas" }))?.title, "Plan");
  says = () => 0;
  given = [] as Given;
  const words = { doc: "draft:libreoffice/1/Untitled 1.ods", app: "LibreOffice Calc", text: page.text };
  await muse.lookAt(words);
  assert.ok(given.length > 0);
  given = [] as Given;
  await muse.lookAt(words);
  assert.equal(given.length, 0, "the same words are not judged twice");
  assert.equal(muse.fileForm(words.doc), "spreadsheet");
});

test("a program whose words can't be had: by its title, where two of its words are a task's", async () => {
  const at = (title: string) => muse.lookAt({ doc: `title:PhotoCraft/${title}`, title, app: "PhotoCraft" });
  given = [] as Given;
  says = () => 0;
  await at("Ferry at dawn.jpg");
  assert.equal(given.length, 0, "one word is not enough");
  says = (c) => (c.length ? 1 : 0);
  const made = await at("ferry-safety-cover.png");
  assert.deepEqual([made?.kind, made?.title, made?.app], ["task", "ferry-safety-cover.png", "PhotoCraft"]);
  muse.answerMusing(made!.id, false);
});

test("a panel of Talaris's: what it is about, never a task it only lists", async () => {
  tasks.createTask({ title: "Do the weekly review" });
  given = [] as Given;
  says = () => 0;
  await muse.lookAt({ doc: "panel:review", title: "Weekly review", app: "Talaris", text: `Weekly review\n3 of 9 done\nDraft the ferry safety narrative\nDo the weekly review\n${page.text}` });
  assert.deepEqual(given.map((c) => c.title), ["Do the weekly review"]);
  says = pick("Draft the ferry safety narrative");
  const look = { doc: "panel:news", title: "News", app: "Talaris", text: page.text };
  assert.equal((await muse.lookAt(look))?.app, "Talaris");
  says = (c) => (c.length ? 1 : 0);
  given = [] as Given;
  await muse.lookAt({ ...look, text: `${page.text} More of it.` });
  assert.ok(!given.some((c) => c.title.startsWith("Draft the ferry")), "that task once a day");
  for (const m of muse.musings()) muse.answerMusing(m.id, false);
});

test("gone with the day, and from what is kept after a week", async () => {
  says = pick("Draft the ferry safety narrative");
  const now = Date.now();
  assert.ok(await muse.lookAt({ ...page, url: "https://example.org/second" }, now));
  assert.equal(muse.musings(now).length, 1);
  assert.equal(muse.musings(now + 86_400_000).length, 0);
  tasks.setDone(draft.id, true);
  assert.equal(muse.musings(now).length, 0, "done: nothing to pin");
  assert.throws(() => muse.answerMusing("mu_0000000000000000", true));
  assert.ok(boat.id);
});
