// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The part of a day's page being written in (ui/passage.js).

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const Passage = new Function(`${readFileSync(new URL("ui/passage.js", import.meta.url), "utf8")}; return Passage;`)();
const LONG = "Lunch with Sam was good, and we talked for a long while about the boat and its new sails.";
const day = `Up early.\n\n${LONG}\n\n# Work\nAsk Dana about slip fees`;
const write = (was, now) => Passage.around(now, Passage.where(was, now));

test("the paragraph written in, and no other", () => {
  assert.equal(write(day.replace(" and its new sails", ""), day), LONG);
  assert.equal(write(day.replace(" about slip fees", ""), day), "# Work\nAsk Dana about slip fees");
});
test("one that is short brings the one before it, but nothing over a heading", () => {
  assert.equal(write(LONG, `${LONG}\n\nCall her.`), `${LONG}\n\nCall her.`);
  assert.equal(write("Before\n\n# Work\n", "Before\n\n# Work\nCall"), "# Work\nCall");
});
test("on a line only begun, what was written before it; and nothing of nothing", () => {
  assert.equal(write("One two", "One two\n\n"), "One two");
  assert.equal(write("x", ""), "");
  assert.equal(Passage.around("\n\n", 1), "");
});
test("no more than asked for, its end kept", () => assert.equal(Passage.around("a".repeat(50) + "b", 51, 10), "aaaaaaaaab"));
