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

test("a marker opened: all it held in view, each place apart, and no closer than that needs", () => {
  const near = [at("Beirut", 33.9, 35.5), at("Damascus", 33.5, 36.3), at("Tehran", 35.7, 51.4), at("Beirut", 33.9, 35.5)];
  for (const some of [near, near.slice(0, 2), near.slice(1, 3)]) {
    const v = M.opened(some, world, W, H);
    for (const s of some) { const [x, y] = M.place(v, W, H, s.place.lat, s.place.lon); assert.ok(x > 0 && x < W && y > 0 && y < H); }
    assert.equal(M.markers(some, v, W, H).length, new Set(some.map((s) => s.title)).size);
  }
  // Too far apart to be parted and all seen: all seen.
  const wide = [at("Lima", -12, -77), at("Tokyo", 35.7, 139.7), at("Kyoto", 35, 135.8)], v = M.opened(wide, world, W, H);
  for (const s of wide) { const [x] = M.place(v, W, H, s.place.lat, s.place.lon); assert.ok(x > 0 && x < W); }
  // All in one place: nearer to it, and pressed again no farther.
  const one = [at("Kyiv", 50.4, 30.5), at("Kyiv", 50.4, 30.5)];
  assert.equal(M.opened(one, world, W, H).scale, 2600);
  assert.equal(M.opened(one, { ...world, scale: 9000 }, W, H).scale, 9000);
});

test("land is told from sea by the outlines alone", () => {
  const w = {};
  vm.runInNewContext(readFileSync(new URL("./ui/map-lines.js", import.meta.url), "utf8"), { window: w });
  const rings = M.land(w.MAP_LINES).map((r) => { const p = []; for (let i = 0; i < r.length; i += 2) p.push([r[i], r[i + 1]]); return p; });
  const isLand = (lon, lat) => rings.some((r) => [0, 360, -360].some((o) => M.holds(r, lon + o, lat)));
  for (const [name, lon, lat] of [["Kansas", -98, 38.5], ["Brazil", -55, -10], ["Niger", 9, 17], ["France", 2.5, 47], ["Siberia", 100, 62], ["Chukotka", -172, 66.5], ["Australia", 134, -25],
    ["Lesotho", 28.2, -29.5], ["Greenland", -42, 72], ["Britain", -1.5, 52.5], ["Japan", 138, 36.3], ["Iran", 54, 33], ["Madagascar", 47, -19], ["Alaska", -152, 65], ["New Zealand", 171, -43.5]]) assert.ok(isLand(lon, lat), `${name} is land`);
  for (const [name, lon, lat] of [["Atlantic", -40, 30], ["Pacific", -150, 10], ["Pacific west", 175, 30], ["Mediterranean", 18, 35], ["Caspian", 50.5, 42], ["Black Sea", 34, 43.3], ["Hudson Bay", -85, 60],
    ["Gulf of Mexico", -90, 25], ["Red Sea", 38, 20.5], ["Baltic", 19.5, 56.5], ["Indian Ocean", 75, -20], ["Persian Gulf", 51.5, 27]]) assert.ok(!isLand(lon, lat), `${name} is sea`);
});

test("the tiles in view, no more than are needed", () => {
  const t = M.tiles(world, W, H);
  assert.ok(t.length > 0 && t.length < 40);
  assert.ok(Math.min(...t.map((x) => x.left)) <= 0 && Math.max(...t.map((x) => x.left + x.size)) >= W);
  assert.equal(M.tiles({ x: .5, y: .4, scale: 48000 }, W, H, 2)[0].z, 8);
});
