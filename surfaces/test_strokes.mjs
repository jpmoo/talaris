// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// strokes.js: which strokes in the writing block stand for a key, and which are writing.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const Strokes = createRequire(import.meta.url)("./ui/strokes.js");

const line = (x0, y0, x1, y1, n = 12) => Array.from({ length: n + 1 }, (_, i) => [x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n]);
const W = 740, H = 220, key = (s) => Strokes.key(s, W, H);

test("long strokes are keys", () => {
  assert.equal(key(line(100, 110, 500, 118)), "space");
  assert.equal(key(line(500, 110, 100, 104)), "backspace");
  assert.equal(key([...line(600, 50, 600, 180), ...line(600, 180, 250, 180)]), "enter");
});
test("writing is not", () => {
  assert.equal(key(line(100, 110, 160, 110)), null, "a dash");
  assert.equal(key(line(100, 110, 250, 112)), null, "a long crossbar");
  assert.equal(key(line(300, 20, 200, 200)), null, "a slash");
  assert.equal(key(line(600, 40, 250, 200)), null, "a long slash, no corner");
  assert.equal(key([...line(140, 40, 140, 180), ...line(140, 180, 80, 170)]), null, "a J");
  assert.equal(key(Array.from({ length: 60 }, (_, i) => [100 + i * 7, 110 + 12 * Math.sin(i)])), null, "a scribble along the line");
  assert.equal(key([[10, 10]]), null, "a dot");
});
