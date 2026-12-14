// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Made by slot, not by field name (profile.ts, writeSlots): what makes a thing says "title" and "body", and each type
// keeps them where it says — a task's notes in its description, a person's in their notes, a note's in its body.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

const sandbox = mkdtempSync(join(tmpdir(), "talaris-slots-"));
process.env.TALARIS_DATA_DIR = join(sandbox, "data");
process.env.TALARIS_PROJECTS = join(sandbox, "Projects");
process.env.TALARIS_CONFIG_DIR = join(sandbox, "config");
process.env.TALARIS_STATE_DIR = join(sandbox, "state");
process.env.TALARIS_KEY = randomBytes(32).toString("base64");

const entities = await import("../src/entities.js");
const { writeSlots, readSlot } = await import("../src/profile.js");
after(() => rmSync(sandbox, { recursive: true, force: true }));

test("a task's, a person's and a note's notes go where each type keeps them", () => {
  const task = entities.createEntity({ role: "task", slots: { title: "Call the bank", body: "About the loan" } });
  const person = entities.createEntity({ role: "person", slots: { title: "Ann Lee", body: "Met at the fair" } });
  const note = entities.createEntity({ role: "note", slots: { title: "Ideas", body: "Plant more" } });
  for (const [o, profile] of [[task, "task"], [person, "contact"], [note, "note"]] as const) {
    const type = entities.types().find((t) => t.id === o.type)!;
    assert.equal(readSlot(type, o, "title", profile), o === task ? "Call the bank" : o === person ? "Ann Lee" : "Ideas");
    assert.equal(readSlot(type, o, "body", profile), o === task ? "About the loan" : o === person ? "Met at the fair" : "Plant more");
    assert.equal((o.properties as Record<string, unknown>).body !== undefined, profile === "note", `${profile} has no field called body`);
  }
});

test("a part slot is written into its field's part, and a slot the type lacks is left out", () => {
  const type = { profiles: { task: { title: "name", due: { field: "schedule", part: "end" }, start: { field: "schedule", part: "start" } } } };
  assert.deepEqual(writeSlots(type, { title: "X", start: "2026-12-01", due: "2026-12-04", colour: "red" }, "task"),
    { properties: { name: "X", schedule: { start: "2026-12-01", end: "2026-12-04" } } });
});
