// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The clipboard shared between two machines, each a process, one folder between them (clipboard-share.ts).

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, "fixtures", "clip-machine.mjs");
mkdirSync(join(here, "fixtures"), { recursive: true });
try { copyFileSync(join(here, "..", "..", "test", "fixtures", "clip-machine.mjs"), script); } catch { /* run from source */ }
const sandbox = mkdtempSync(join(tmpdir(), "talaris-clips-"));
after(() => rmSync(sandbox, { recursive: true, force: true }));
const key = randomBytes(32).toString("base64");
const shared = join(sandbox, "shared");
mkdirSync(shared);
const run = (m: string, step: string, arg: object = {}) =>
  JSON.parse(execFileSync(process.execPath, [script, step, JSON.stringify(arg)], { encoding: "utf8", env: { ...process.env, XDG_RUNTIME_DIR: sandbox,
    TALARIS_DATA_DIR: join(sandbox, m, "data"), TALARIS_PROJECTS: join(sandbox, m, "Projects"), TALARIS_CONFIG_DIR: join(sandbox, m, "config"),
    TALARIS_STATE_DIR: join(sandbox, m, "state"), TALARIS_KEY: key, TALARIS_SYNC_FOLDER: shared } }).trim().split("\n").pop()!);
const now = Date.now(), MIN = 60_000;

test("words copied on one are taken on the other, once, and are sealed in the folder", () => {
  const { machine, sent } = run("a", "copy", { clip: { kind: "text", text: "hunter2" } });
  assert.equal(sent, true);
  assert.ok(!readFileSync(join(shared, machine, "clipboard")).includes("hunter2"));
  assert.equal(run("b", "take").clip.text, "hunter2");
  assert.equal(run("b", "take").clip, null);
  run("b", "forget");
  assert.equal(run("b", "take").clip, null, "nor again once removed there");
  assert.equal(run("a", "take").clip, null, "its own is not taken back");
});

test("a picture goes; a file does not", () => {
  run("a", "copy", { clip: { kind: "image", image: Buffer.from("a picture").toString("base64"), mime: "image/png" } });
  assert.equal(run("b", "take").clip.bytes, "a picture");
  assert.equal(run("a", "copy", { clip: { kind: "file", paths: ["/x"] } }).sent, false);
});

test("older than the last copy here, or an hour old, it is left", () => {
  const at = now + MIN;
  run("a", "copy", { clip: { kind: "text", text: "later" }, at });
  assert.equal(run("b", "take", { since: at + 1 }).clip, null);
  assert.equal(run("b", "take", { now: at + 61 * MIN }).clip, null);
  assert.equal(run("b", "take", { since: at - 1 }).clip.at, at);
});

test("a round sees one come, once; removed where it was copied, or an hour old, it leaves the folder", () => {
  const one = run("a", "copy", { clip: { kind: "text", text: "secret after all" } });
  const file = join(shared, one.machine, "clipboard");
  assert.deepEqual(run("b", "look").looks, [true, false]);
  run("a", "remove", { id: "another" });
  assert.ok(existsSync(file));
  run("a", "remove", { id: one.id });
  assert.ok(!existsSync(file));
  run("a", "copy", { clip: { kind: "text", text: "old" } });
  run("a", "look", { now: now + 30 * MIN });
  assert.ok(existsSync(file));
  run("a", "look", { now: now + 65 * MIN });
  assert.ok(!existsSync(file));
});
