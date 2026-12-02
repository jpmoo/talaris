// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorSelection, EditorState } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { toggleList } from "../src/lists.ts";
import { outlineDepths } from "../src/outline.ts";

/** The whole text chosen, unless said; answers the text after. */
function list(kind: "bullet" | "number", doc: string, from = 0, to = doc.length): string {
  let state = EditorState.create({ doc, selection: EditorSelection.range(from, to), extensions: [markdown({ base: markdownLanguage })] });
  ensureSyntaxTree(state, doc.length, 5000);
  toggleList(kind)({ state, dispatch: (tr) => { state = tr.state; } });
  return state.doc.toString();
}

test("lines made a list, and back", () => {
  assert.equal(list("bullet", "one\ntwo"), "- one\n- two");
  assert.equal(list("number", "one\ntwo"), "1. one\n2. two");
  assert.equal(list("bullet", "- one\n- two"), "one\ntwo");
  assert.equal(list("number", "1. one\n2. two"), "one\ntwo");
  assert.equal(list("bullet", "- one\ntwo"), "- one\n- two", "some of them one: all of them");
  assert.equal(list("bullet", "one\n\ntwo"), "- one\n\n- two", "blank lines left");
  assert.equal(list("bullet", ""), "- ", "a list begun on an empty line");
  assert.equal(list("bullet", "one\ntwo\n", 0, 4), "- one\ntwo\n", "a line chosen whole is not the next one too");
  assert.equal(list("bullet", "# Head\none"), "# Head\n- one", "a heading stays one");
  assert.equal(list("bullet", "> one\n> two"), "> - one\n> - two", "in a quote");
  assert.equal(list("bullet", "```\ncode\n```"), "```\ncode\n```", "never code");
});

test("one kind of list made the other: nesting and tasks' boxes kept, numbers by level", () => {
  assert.equal(list("number", "- a\n  - b\n  - c\n- d"), "1. a\n   1. b\n   2. c\n2. d");
  assert.equal(list("bullet", "1. a\n   1. b\n2. c"), "- a\n  - b\n- c");
  assert.equal(list("bullet", "1. [x] a"), "- [x] a");
  assert.equal(list("number", "- a\n  - b\n- c", 0, 3), "1. a\n   - b\n- c", "what is nested under it goes with it");
  assert.equal(list("number", "1. a\nb", 5, 6), "1. a\n2. b", "counting on from the one above");
});

test("a page as the outline its headings make", () => {
  const at = (doc: string) => outlineDepths(doc.split("\n"));
  assert.deepEqual(at("before\n# A\ntext\n## B\ntext\n- item\n# C\ntext"), [0, 0, 1, 1, 2, 2, 0, 1]);
  assert.deepEqual(at("### A\ntext\n### B\ntext\n##### C\ntext"), [0, 1, 0, 1, 1, 2], "by how deep, not how small");
  assert.deepEqual(at("# A\n```\n# not one\n```\ntext"), [0, 1, 1, 1, 1], "not in code");
  assert.deepEqual(at("Title\n===\ntext\nPart\n---\ntext"), [0, 0, 1, 1, 1, 2], "underlined headings");
  assert.deepEqual(at("# A\ntext\n\n---\nmore\n#tag"), [0, 1, 1, 1, 1, 1], "a rule and a tag are not headings");
});
