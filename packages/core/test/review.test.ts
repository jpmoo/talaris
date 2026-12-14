// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The weekly review (review.ts): ticks stay as they were once the review is marked done, and are cleared when the next
// review opens.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

const sandbox = mkdtempSync(join(tmpdir(), "talaris-review-"));
process.env.TALARIS_DATA_DIR = join(sandbox, "data");
process.env.TALARIS_PROJECTS = join(sandbox, "Projects");
process.env.TALARIS_CONFIG_DIR = join(sandbox, "config");
process.env.TALARIS_STATE_DIR = join(sandbox, "state");
process.env.TALARIS_KEY = randomBytes(32).toString("base64");
process.env.TALARIS_NO_NOTIFY = "1";

const review = await import("../src/review.js");
const tasks = await import("../src/tasks.js");
after(() => rmSync(sandbox, { recursive: true, force: true }));

const at = (iso: string) => new Date(`${iso}T12:00:00`);

// The hooks that keep the store consistent, as the core starts them (start.ts).
(await import("../src/start.js")).startCore();

test("ticks stay once the review is done, and are gone when the next review opens", () => {
  // Due Fridays, open two days before.
  review.configure({ dueWeekday: 5, availableDaysPrior: 2 });
  const step = review.addStep({ description: "Empty the inbox", scope: "template" });
  const s0 = review.state(at("2026-12-03"));
  assert.equal(s0.configured, true);
  assert.ok(s0.task, "a review task made");
  const id = (s0.steps as { id: string }[]).find((s) => (s as { description?: string }).description === "Empty the inbox")!.id ?? step;
  review.tick(id, true);
  // Marked done: the next week's review task comes, not yet open; this week's tick stays.
  tasks.setDone(s0.task!.id, true);
  const s1 = review.state(at("2026-12-04"));
  assert.equal(s1.open, false, "the next one is not open yet");
  assert.equal((s1.steps as { id: string; done: boolean }[]).find((s) => s.id === id)!.done, true, "still ticked until it opens");
  // The next one opens: every tick gone.
  const s2 = review.state(at(String(s1.task!.available)));
  assert.equal(s2.open, true);
  assert.equal((s2.steps as { done: boolean }[]).every((s) => !s.done), true, "unticked when the next review opens");
});
