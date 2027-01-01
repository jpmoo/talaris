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
test("as a hand draws them", () => {
  const arc = line(100, 110, 320, 110).map(([x, y], i) => [x, y - 18 * Math.sin(i / 12 * Math.PI)]);
  assert.equal(key(arc), "space", "a third of the way, bowed");
  assert.equal(key([...line(600, 60, 590, 130), ...line(585, 140, 560, 146), ...line(550, 146, 420, 136)]), "enter", "round its corner, and rising");
});
test("straight after a word, before it is typed", () => {
  const ink = [line(60, 40, 60, 150), line(60, 60, 260, 60)], k = (s) => Strokes.key(s, W, H, ink);
  assert.equal(k(line(290, 100, 520, 104)), "space", "after it");
  assert.equal(k(line(80, 190, 320, 192)), "space", "under it");
  assert.equal(k([...line(400, 50, 400, 180), ...line(400, 180, 200, 180)]), "enter");
  assert.equal(k(line(520, 100, 300, 104)), "backspace");
  assert.equal(k(line(50, 90, 290, 92)), null, "across it: a crossbar");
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
test("a leap is not the pen", () => {
  const f = Strokes.follows;
  assert.ok(f([100, 80], [140, 84], 10, false), "quick writing");
  assert.ok(f([100, 110], [160, 111], 10, false), "a flicked space");
  assert.ok(!f([300, 90], [310, 230], 10, false), "down to where the hand is");
  assert.ok(!f([300, 90], [310, 230], 400, true), "and no more so for staying there");
  assert.ok(f([300, 90], [325, 100], 400, true), "back where it was left");
});
