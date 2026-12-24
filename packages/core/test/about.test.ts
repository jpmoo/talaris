// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

const sandbox = mkdtempSync(join(tmpdir(), "talaris-about-"));
process.env.TALARIS_DATA_DIR = join(sandbox, "data");
process.env.TALARIS_PROJECTS = join(sandbox, "Projects");
process.env.TALARIS_CONFIG_DIR = join(sandbox, "config");
process.env.TALARIS_STATE_DIR = join(sandbox, "state");
process.env.TALARIS_KEY = randomBytes(32).toString("base64");

const entities = await import("../src/entities.js");
const tasks = await import("../src/tasks.js");
const pages = await import("../src/pages.js");
const { syncText } = await import("../src/mentions.js");
const { placeSource } = await import("../src/mentionables.js");
const { ensureHome } = await import("../src/projects.js");
const { aboutEntity, passagesNaming } = await import("../src/about.js");

after(() => rmSync(sandbox, { recursive: true, force: true }));

test("about: a person's tasks by date, events either side of now, and what a page says of them", () => {
  const ann = entities.createEntity({ role: "person", properties: { title: "Ann Vale" } });
  const late = tasks.createTask({ title: "Send the plan", due: "2026-12-30" });
  const soon = tasks.createTask({ title: "Call back", due: "2026-12-26" });
  for (const t of [late, soon]) entities.connect(t.id, ann.id, { type: "mentions" });
  for (const [title, start] of [["Kickoff", "2026-12-01T10:00"], ["Review", "2027-01-05T14:30"]]) {
    const e = entities.createEntity({ role: "event", slots: { title: title!, start: start! } } as never);
    entities.connect(e.id, ann.id, { type: "attendees" });
  }
  const home = ensureHome().id;
  const page = pages.createPage(home, null, "Budget notes");
  const words = `Nothing here.\n\n[@Ann Vale](talaris:${ann.id}) wants the total by Friday.\n\nUnrelated secret.`;
  pages.writePage(home, page.path, words);
  syncText(placeSource("page", home, page.path), "Budget notes", words);

  const said = aboutEntity(ann.id, 12_000, Date.parse("2026-12-24T12:00"));
  assert.match(said, /Open tasks \(2\):\n- Call back — due 2026-12-26\n- Send the plan — due 2026-12-30/);
  assert.match(said, /Coming events \(1\):\n- 2027-01-05 14:30 — Review/);
  assert.match(said, /Past events \(1\):\n- 2026-12-01 10:00 — Kickoff/);
  assert.match(said, /Budget notes.*: @Ann Vale wants the total by Friday\./);
  assert.doesNotMatch(said, /Unrelated secret/);
  assert.ok(aboutEntity(ann.id, 1000).length <= 1010);
});

test("about: nothing connected says so; a long paragraph gives only its lines that name it", () => {
  const lone = entities.createEntity({ role: "person", properties: { title: "Lone One" } });
  assert.match(aboutEntity(lone.id), /Nothing else/);
  const long = `${"x".repeat(700)}\nsee [@Lone One](talaris:${lone.id}) first\nother`;
  assert.equal(passagesNaming(long, lone.id), "see @Lone One first");
});
