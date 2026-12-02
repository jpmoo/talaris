// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorState } from "@codemirror/state";
import { lineTimes, setTimes } from "../src/times.ts";

const start = (doc: string, times: number[]) => EditorState.create({ doc, extensions: [lineTimes] }).update({ effects: setTimes.of(times) }).state;
const now = (t: number) => Date.now() - t < 1000;

test("a line keeps its time as it is edited, and as others come and go round it", () => {
  let s = start("one\ntwo\n", [100, 200, 0]);
  s = s.update({ changes: { from: 3, insert: " more" } }).state;
  assert.deepEqual(s.field(lineTimes), [100, 200, 0]);
  s = s.update({ changes: { from: 0, insert: "zero\n" } }).state;
  assert.equal(s.field(lineTimes)[2], 200);
  assert.ok(s.field(lineTimes).slice(0, 2).some(now), "the new one now");
  s = s.update({ changes: { from: 0, to: 5 } }).state;
  assert.equal(s.field(lineTimes)[1], 200);
});

test("a blank line has none until there are words in it; Enter at the end begins another", () => {
  let s = start("one", [100]);
  s = s.update({ changes: { from: 3, insert: "\n" } }).state;
  assert.deepEqual(s.field(lineTimes), [100, 0]);
  s = s.update({ changes: { from: 4, insert: "t" } }).state;
  assert.equal(s.field(lineTimes)[0], 100);
  assert.ok(now(s.field(lineTimes)[1]!));
});
