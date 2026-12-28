// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
// What a phone's shell is told opens a thing's detail (server.mjs, PAGES) is what the page draws.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("the Library's cards open their detail on a phone, as its rows do", () => {
  const rows = /library: \{[\s\S]*?rows: "([^"]+)"/.exec(read("../src/server.mjs"))[1].split(/,\s*/);
  const card = /class: "([\w-]+)"[^\n]*\n\s*role: "button"[^\n]*onclick: \(\) => open\(n\)/.exec(read("../../../surfaces/ui/glanceview.js"));
  assert.ok(card, "the card glanceview.js draws");
  assert.ok(rows.includes(`.${card[1]}`), `${card[1]} is not among ${rows}`);
});
