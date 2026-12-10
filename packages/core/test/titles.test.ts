// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// A page you have not named is called by its first sentence (titles.ts); one you named keeps its name; a daily page
// keeps its date; and a link to it that showed its old name shows the new.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

const sandbox = mkdtempSync(join(tmpdir(), "talaris-titles-"));
process.env.TALARIS_DATA_DIR = join(sandbox, "data");
process.env.TALARIS_PROJECTS = join(sandbox, "Projects");
process.env.TALARIS_CONFIG_DIR = join(sandbox, "config");
process.env.TALARIS_STATE_DIR = join(sandbox, "state");
process.env.TALARIS_KEY = randomBytes(32).toString("base64");

const projects = await import("../src/projects.js");
const pages = await import("../src/pages.js");
const titles = await import("../src/titles.js");
const entities = await import("../src/entities.js");
after(() => rmSync(sandbox, { recursive: true, force: true }));

const home = projects.ensureHome();
const plan = projects.createProject("Plan");
const write = (pid: string, path: string, text: string) => { pages.writePage(pid, path, text); return titles.nameByWords(pid, path, text); };

test("the first sentence, as a name", () => {
  assert.equal(titles.firstSentence("# Budget for the spring term. More words here."), "Budget for the spring term");
  assert.equal(titles.firstSentence("\n\n- [ ] Call **Ann** about [the bus](https://x.org)? Then lunch."), "Call Ann about the bus?");
  assert.equal(titles.firstSentence("A/B testing notes"), "A-B testing notes");
  const long = titles.firstSentence("This is a rather long first sentence that keeps on going well past where a name ought to stop");
  assert.ok(long.endsWith("…") && long.length <= 61, long);
  assert.equal(titles.firstSentence("   \n  "), "");
});

test("a page made without a name is called by its first sentence, and follows it as it is written", () => {
  const made = pages.createPage(plan.id, null, "");
  const p1 = write(plan.id, made.path, "Board retreat agenda. Then the rest.")!;
  assert.equal(p1, "Board retreat agenda");
  assert.equal(pages.readPage(plan.id, p1), "Board retreat agenda. Then the rest.");
  const p2 = write(plan.id, p1, "Board retreat agenda, revised. Then the rest.");
  assert.equal(p2, "Board retreat agenda, revised");
  assert.equal(write(plan.id, p2!, "Board retreat agenda, revised. More."), null, "the same sentence: kept");
});

test("a page you named keeps its name; so does one named when it was made", () => {
  const made = pages.createPage(plan.id, null, "");
  const p = write(plan.id, made.path, "Draft words. More.")!;
  const moved = pages.movePage(plan.id, p, null, "My own name");
  pages.setPageNaming(plan.id, moved.path, "you");
  assert.equal(write(plan.id, moved.path, "Different words entirely."), null);
  pages.createPage(plan.id, null, "Budget");
  assert.equal(write(plan.id, "Budget", "Lines for the budget."), null, "named when made");
});

test("a daily page keeps its date", () => {
  const day = `${pages.DAILY}/2026-12-10`;
  pages.writePage(home.id, day, "Met with Ann. Notes.");
  assert.equal(titles.nameByWords(home.id, day), null);
});

test("a link to it that showed its old name shows the new; one with words of its own keeps them", () => {
  const made = pages.createPage(plan.id, null, "");
  const p = write(plan.id, made.path, "Hiring plan. Details.")!;
  // Its entity, as an @ makes one (mentions.ts).
  const e = entities.createEntity({ type: entities.typeFor("note").id, properties: { title: p }, sources: [{ kind: "page", key: `${plan.id}/${p}` }], "talaris:textElsewhere": true });
  pages.writePage(plan.id, "Meeting", `See [@${p}](talaris:${e.id}) and [the plan](talaris:${e.id}).`);
  const next = write(plan.id, p, "Hiring plan for spring. Details.")!;
  assert.equal(next, "Hiring plan for spring");
  assert.equal(pages.readPage(plan.id, "Meeting"), `See [@Hiring plan for spring](talaris:${e.id}) and [the plan](talaris:${e.id}).`);
  assert.equal(entities.bySource({ kind: "page", key: `${plan.id}/${next}` })?.id, e.id, "the link still reaches it");
});
