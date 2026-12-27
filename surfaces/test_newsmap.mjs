// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The news map's arithmetic (ui/newsmap.js), checked alone.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const M = vm.runInNewContext(`${readFileSync(new URL("./ui/newsmap.js", import.meta.url), "utf8")};NewsMap`);
const W = 900, H = 600, world = M.kept({ x: .5, y: .4, scale: 1 }, W, H);
const at = (name, lat, lon) => ({ title: name, place: { name, lat, lon } });

test("the world fills the map, and no more is shown than there is", () => {
  assert.ok(world.scale >= W);
  const v = M.kept({ x: 5, y: -5, scale: 1e9 }, W, H);
  assert.ok(v.scale <= 48000 && v.x < 1 && v.y > 0);
});

test("zooming keeps what is under the pointer there", () => {
  let v = M.kept({ x: .5, y: .4, scale: 4000 }, W, H);
  const before = M.place(v, W, H, 48.9, 2.4);
  v = M.zoomed(v, W, H, 2, ...before);
  M.place(v, W, H, 48.9, 2.4).forEach((n, i) => assert.ok(Math.abs(n - before[i]) < .01));
});

test("stories close together share a marker, and part as it zooms", () => {
  const stories = [at("Beirut", 33.9, 35.5), at("Damascus", 33.5, 36.3), at("Lima", -12, -77), { title: "nowhere", place: null }];
  const far = M.markers(stories, world, W, H);
  assert.deepEqual(Array.from(far, (m) => m.stories.length), [2, 1]);
  const near = M.holding(stories.slice(0, 2), W, H, 48000);
  assert.deepEqual(Array.from(M.markers(stories, near, W, H), (m) => m.stories.length), [1, 1]);
});
