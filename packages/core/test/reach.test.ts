// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// reach.ts: linked folders and files looked at off the core's thread; one that does not answer in time is said so.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { filesReached, folderReached } = await import("../src/reach.js");
const dir = mkdtempSync(join(tmpdir(), "talaris-reach-"));
after(() => rmSync(dir, { recursive: true, force: true }));

test("a folder is answered, there or not; one too slow is not", async () => {
  mkdirSync(join(dir, "a"));
  for (let i = 0; i < 300; i++) writeFileSync(join(dir, "a", `f${i}`), "x");
  assert.equal(await folderReached(dir, () => false, 2000), true);
  assert.equal(await folderReached(join(dir, "gone"), () => false, 2000), true);
  assert.equal(await folderReached(dir, () => false, 2000, 0), false, "no time given");
});

test("files: there and gone both answered", async () => {
  const there = join(dir, "a", "f1"), gone = join(dir, "nothing");
  assert.deepEqual([...await filesReached([there, gone])].sort(), [there, gone].sort());
});
