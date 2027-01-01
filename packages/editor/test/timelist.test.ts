// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorState, EditorSelection, type StateCommand } from "@codemirror/state";
import { history, undo } from "@codemirror/commands";
import { ensureSyntaxTree } from "@codemirror/language";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { liveSpecs } from "../src/live.ts";
import { toggleList } from "../src/lists.ts";
import { clock, nextTime, timed, timeList, toggleTimes } from "../src/timelist.ts";

/** The document, with the cursor where `|` is. */
function at(text: string): EditorState {
  const pos = text.indexOf("|"), doc = text.replace("|", "");
  const state = EditorState.create({ doc, selection: EditorSelection.cursor(Math.max(0, pos)), extensions: [history({ newGroupDelay: 0 }), markdown({ base: markdownLanguage }), timeList()] });
  ensureSyntaxTree(state, doc.length, 5000);
  return state;
}
const run = (state: EditorState, cmd: StateCommand) => { let next = state; cmd({ state, dispatch: (tr) => { next = tr.state; } }); return next; };
const type = (state: EditorState, text: string) => state.update({ changes: { from: state.selection.main.head, insert: text }, selection: EditorSelection.cursor(state.selection.main.head + text.length), userEvent: "input.type" }).state;
const shown = (state: EditorState) => { const t = state.doc.toString(), h = state.selection.main.head; return `${t.slice(0, h)}|${t.slice(h)}`.replace(/\d{1,2}:\d\d:\d\d [AP]M/g, "NOW"); };

test("the time, twelve hours to the second", () => {
  assert.equal(clock(new Date(2027, 0, 1, 0, 5, 9)), "12:05:09 AM");
  assert.equal(clock(new Date(2027, 0, 1, 12, 0, 0)), "12:00:00 PM");
  assert.equal(clock(new Date(2027, 0, 1, 15, 42, 7)), "3:42:07 PM");
});

test("started on an empty line it runs; the first thing typed stops it; undone, it runs again", () => {
  let s = run(at("Lesson\n|"), toggleTimes);
  assert.equal(shown(s), "Lesson\n- --:--:-- |");
  s = type(s, "T");
  assert.equal(shown(s), "Lesson\n- NOW T|");
  const stopped = s.doc.toString();
  s = type(s, "eacher asks");
  assert.ok(s.doc.toString().startsWith(stopped), "its time stays as it goes on");
  assert.equal(shown(run(run(s, undo), undo)), "Lesson\n- --:--:-- |");
});

test("`-:` and a space begins one, however it comes in", () => {
  assert.equal(shown(type(type(type(at("Lesson\n|"), "-"), ":"), " ")), "Lesson\n- --:--:-- |");
  assert.equal(shown(type(at("|"), "-: ")), "- --:--:-- |");
  // The writing block: the space and the next words together.
  assert.equal(shown(type(type(at("|"), "-:"), " Bell rings")), "- NOW Bell rings|");
  assert.equal(shown(type(at("|"), "\u2013: ")), "- --:--:-- |");
  assert.equal(shown(type(type(at("  - |"), ":"), " ")), "  - --:--:-- |");
  assert.equal(shown(type(at("a -:|"), " ")), "a -: |", "not in the middle of a line");
  assert.equal(shown(type(at("```\n-:|\n```"), " ")), "```\n-: |\n```", "nor in code");
  assert.equal(shown(type(at("- 10:32:07 AM Bell|"), "s")), "- NOW Bells|");
});

test("Enter: the next, running; on an empty one, the list is over", () => {
  let s = run(at("- 10:32:07 AM Bell rings|"), nextTime);
  assert.equal(s.doc.toString(), "- 10:32:07 AM Bell rings\n- --:--:-- ");
  s = run(s, nextTime);
  assert.equal(s.doc.toString(), "- 10:32:07 AM Bell rings\n");
  assert.equal(s.selection.main.head, s.doc.length);
  assert.equal(run(at("  - 10:32:07 AM a|"), nextTime).doc.toString(), "  - 10:32:07 AM a\n  - --:--:-- ", "nested as it was");
});

test("Enter in the words: what follows has its own time; before them, one above, and theirs stays", () => {
  assert.equal(shown(run(at("- 10:32:07 AM Bell| rings"), nextTime)), "- NOW Bell\n- NOW |rings");
  assert.equal(run(at("- 10:32:07 AM |Bell"), nextTime).doc.toString(), "- --:--:-- \n- 10:32:07 AM Bell");
});

test("made from what is there, and plain again with its times kept", () => {
  assert.equal(shown(run(at("Bell| rings"), toggleTimes)), "- NOW Bell| rings");
  assert.equal(shown(run(at("3. Bell|"), toggleTimes)), "- NOW Bell|");
  const off = run(at("- 10:32:07 AM Bell|"), toggleTimes);
  assert.equal(off.doc.toString(), "10:32:07 AM Bell");
  assert.equal(run(off, toggleTimes).doc.toString(), "- 10:32:07 AM Bell", "and back, the same time");
  assert.equal(run(at("- --:--:-- |"), toggleTimes).doc.toString(), "");
  assert.equal(run(at("- 10:32:07 AM Bell|"), toggleList("number")).doc.toString(), "1. 10:32:07 AM Bell");
  assert.equal(run(at("- --:--:-- |"), toggleList("number")).doc.toString(), "1. ");
});

test("drawn in place of the bullet, the cursor on its line or not; other bullets as they were", () => {
  const s = at("- 10:32:07 AM Be|ll\n- plain\n- 25:00:00 AM no");
  const specs = liveSpecs(s);
  assert.deepEqual(specs.filter((x) => x.kind === "time"), [{ kind: "time", from: 0, to: 14, time: "10:32:07 AM" }]);
  assert.equal(specs.filter((x) => x.kind === "bullet").length, 2);
  assert.equal(timed("10:32:07 AM Bell"), null);
  assert.equal(timed("- 10:32:07 AM")?.words, 13);
});

test("in code, nothing", () => {
  const s = at("```\n- --:--:-- |\n```");
  assert.equal(run(s, nextTime).doc.toString(), s.doc.toString());
});
