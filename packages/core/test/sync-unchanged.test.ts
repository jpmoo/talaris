// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Another machine's log is read only when it has changed (sync-folder.ts, `incoming`), and nothing in it is missed
// for that: a line added, one still arriving and then whole, a new file, and this machine's place in it put back.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

const sandbox = mkdtempSync(join(tmpdir(), "talaris-unchanged-"));
process.env.TALARIS_DATA_DIR = join(sandbox, "data");
process.env.TALARIS_PROJECTS = join(sandbox, "Projects");
process.env.TALARIS_CONFIG_DIR = join(sandbox, "config");
process.env.TALARIS_STATE_DIR = join(sandbox, "state");
process.env.TALARIS_KEY = randomBytes(32).toString("base64");
const shared = join(sandbox, "Shared");
process.env.TALARIS_SYNC_FOLDER = shared;
after(() => rmSync(sandbox, { recursive: true, force: true }));

const projects = await import("../src/projects.js");
const entities = await import("../src/entities.js");
const records = await import("../src/records.js");
const folder = await import("../src/sync-folder.js");
const { seal } = await import("../src/seal.js");
const { storeKey } = await import("../src/vault.js");

projects.ensureHome();
records.setSyncing(true);
const task = entities.createEntity({ type: entities.typeFor("task").id, properties: { title: "Call Ann" } });
const log = join(shared, "m_other", "log");
mkdirSync(log, { recursive: true });
let n = 0;
const line = (title: string) => seal(storeKey(), JSON.stringify({ of: `e:${task.id}`, set: { "properties.title": title, title }, at: { t: Date.now() + 1000 * ++n, c: 0, m: "m_other" }, batch: `b${n}` })).toString("base64");
const round = () => folder.tick();
const seen = async () => JSON.parse((await import("node:fs")).readFileSync(join(sandbox, "data", "sync", "seen.json"), "utf8")).m_other;

test("read once; a line added is read; nothing new, nothing done", async () => {
  writeFileSync(join(log, "000001"), line("one") + "\n");
  round();
  assert.deepEqual(await seen(), { file: "000001", line: 1 });
  assert.equal(round(), 0);
  appendFileSync(join(log, "000001"), line("two") + "\n" + line("three") + "\n");
  round();
  assert.deepEqual(await seen(), { file: "000001", line: 3 });
  assert.equal(round(), 0);
});

test("a line still arriving is waited for, and read once whole", async () => {
  const whole = line("four");
  appendFileSync(join(log, "000001"), whole.slice(0, 40));
  round();
  round();
  assert.deepEqual(await seen(), { file: "000001", line: 3 });
  appendFileSync(join(log, "000001"), whole.slice(40) + "\n");
  round();
  assert.deepEqual(await seen(), { file: "000001", line: 4 });
});

test("a new file after it is read; and with this machine's place put back, it is read again from there", async () => {
  writeFileSync(join(log, "000002"), line("five") + "\n");
  round();
  assert.deepEqual(await seen(), { file: "000002", line: 1 });
  writeFileSync(join(sandbox, "data", "sync", "seen.json"), JSON.stringify({ m_other: { file: "000001", line: 2 } }));
  round();
  assert.deepEqual(await seen(), { file: "000002", line: 1 });
});
