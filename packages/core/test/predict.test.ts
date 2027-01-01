// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// predict.ts: a word finished from the library and from words, what is accepted coming first; and what a model says of
// handwriting, as the words written (handwriting.ts).

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

const sandbox = mkdtempSync(join(tmpdir(), "talaris-predict-"));
process.env.TALARIS_DATA_DIR = join(sandbox, "data");
process.env.TALARIS_CONFIG_DIR = join(sandbox, "config");
process.env.TALARIS_STATE_DIR = join(sandbox, "state");
process.env.TALARIS_PROJECTS = join(sandbox, "projects");
process.env.TALARIS_KEY = randomBytes(32).toString("base64");
after(() => rmSync(sandbox, { recursive: true, force: true }));

const entities = await import("../src/entities.js");
const predict = await import("../src/predict.js");
const { written } = await import("../src/handwriting.js");
(await import("../src/start.js")).startCore();

const person = (title: string) => entities.createEntity({ role: "person", properties: { title } }).id;
const charles = person("Sampson, Charles");
for (const n of ["Adam Angelozzi", "Adam Becker", "Adam Zimmer", "Mark Reyes"]) person(n);
entities.createEntity({ role: "note", properties: { title: "Boiler notes", body: "The boiler inspection is overdue. The boiler inspection was booked. A boiler inspection costs money." } });
predict.forget();
const text = (before: string, strip = false) => predict.predict(before, { strip }).map((p) => p.text);

test("a name begun is the thing in the library, as it is said, and its entity", () => {
  assert.deepEqual(predict.predict("Talk to Cha"), [{ text: "Charles Sampson", typed: 3, kind: "contact", id: charles }]);
  assert.equal(predict.predict("Talk to Charles Sa")[0]?.typed, 10, "on into the second name");
  assert.deepEqual(predict.predict("with Samp")[0], { text: "Charles Sampson", typed: 4, kind: "contact", id: charles }, "by the last name, written whole");
});

test("in a field, no guess where one would be in the way", () => {
  assert.deepEqual(text("a cha"), [], "three small letters are any word");
  assert.deepEqual(text("Mark"), [], "a word already");
  assert.deepEqual(text("Charles Sampson"), [], "nothing left to add");
  assert.deepEqual(text("@Cha"), [], "the @ picker's");
  assert.deepEqual(text("xCha"), [], "the middle of a word");
  assert.deepEqual(text("Cha\n"), [], "the line above");
});

test("what is accepted comes first, and the more the further", () => {
  assert.equal(text("Ad")[0], "Adam Becker", "before any is known");
  predict.accept({ text: "Adam Zimmer" });
  assert.equal(text("Ad")[0], "Adam Zimmer");
  predict.accept({ text: "Adam Angelozzi" }); predict.accept({ text: "Adam Angelozzi" });
  assert.deepEqual(text("Ad", true).slice(0, 3), ["Adam Angelozzi", "Adam Zimmer", "Adam Becker"]);
  assert.ok(!readFileSync(join(sandbox, "data", "predict.sealed")).toString("latin1").includes("zimmer"), "kept sealed");
  predict.forget();
  assert.equal(text("Ad")[0], "Adam Angelozzi", "kept");
});

test("another machine's are added to this one's", () => {
  const rec = (n: number, t: number) => ({ of: "pick:m_other", set: { "adam becker": [n, t] }, at: { t, c: 0, m: "m_other" }, batch: "b" }) as never;
  const now = Date.now();
  assert.equal(predict.applyPicks(rec(9, now)), true);
  assert.equal(text("Ad")[0], "Adam Becker");
  assert.equal(predict.applyPicks(rec(1, now - 5000)), false, "an older count is not taken");
  assert.equal(predict.applyPicks({ of: "pick:m_other", set: { x: "many" }, at: { t: now, c: 1, m: "m_other" }, batch: "b" } as never), false);
});

test("the strip: words too, yours and common ones, and the next word", async () => {
  await predict.readWords();
  assert.ok(text("tom", true).includes("tomorrow"));
  assert.ok(text("Tom", true).includes("Tomorrow"), "as it was begun");
  assert.ok(text("insp", true).includes("inspection"), "a word of yours");
  assert.ok(text("the boiler ", true).slice(0, 2).includes("inspection"), "what you write after it");
  assert.ok(text("", true).length > 0, "something before anything is written");
  predict.accept({ text: "tonight" });
  assert.equal(text("to", true)[0], "tonight", "a word accepted comes first too");
  assert.ok(text("Ad", true).length <= 6);
});

test("a model's answer, as what was written", () => {
  assert.equal(written('"buy milk"'), "buy milk");
  assert.equal(written("```\nCha\n```"), "Cha");
  assert.equal(written("can't"), "can't");
  assert.equal(written("The image shows a blank page with no handwriting."), "");
});
