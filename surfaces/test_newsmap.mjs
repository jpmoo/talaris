// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The news map's arithmetic (ui/newsmap.js), checked alone.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const M = vm.runInNewContext(`${readFileSync(new URL("./ui/newsmap.js", import.meta.url), "utf8")};NewsMap`);
const G = M.globe;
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

test("the globe: all of it in sight at its smallest, and round and round", () => {
  const v = G.kept({ x: 1.3, y: .4, scale: 1 }, W, H);
  assert.ok(Math.abs(v.x - .3) < 1e-9 && v.scale / 2 / Math.PI < H / 2);
  const mid = G.kept({ x: M.across(10), y: M.down(50), scale: 4000 }, W, H);
  G.place(mid, W, H, 50, 10).forEach((n, i) => assert.ok(Math.abs(n - [W, H][i] / 2) < .01));
  assert.equal(G.place(mid, W, H, -50, -170), null); // round the back
  const p = G.place(mid, W, H, 40, -5), [lat, lon] = G.under(mid, W, H, ...p);
  assert.ok(Math.abs(lat - 40) < 1e-6 && Math.abs(lon + 5) < 1e-6);
  assert.ok(Math.abs(G.apart(.95, .05) - .1) < 1e-9 && Math.abs(G.apart(.05, .95) + .1) < 1e-9);
});

test("the globe: zooming keeps what is under the pointer there, and a drag takes it along", () => {
  let v = G.kept({ x: .5, y: .4, scale: 3000 }, W, H);
  const before = G.place(v, W, H, 48.9, 2.4);
  G.place(G.zoomed(v, W, H, 1.6, ...before), W, H, 48.9, 2.4).forEach((n, i) => assert.ok(Math.abs(n - before[i]) < 1));
  const [x, y] = G.place(v, W, H, 45, 0), [x2, y2] = G.place(G.moved(v, W, H, 20, 12), W, H, 45, 0);
  assert.ok(Math.abs(x2 - x - 20) < 5 && Math.abs(y2 - y - 12) < 5);
});

test("the globe: a marker opened has all it held in view, each place apart", () => {
  const some = [at("Beirut", 33.9, 35.5), at("Damascus", 33.5, 36.3), at("Tehran", 35.7, 51.4), at("Beirut", 33.9, 35.5)];
  const v = G.opened(some, G.kept({ x: 0, y: .5, scale: 1 }, W, H), W, H);
  for (const s of some) { const [x, y] = G.place(v, W, H, s.place.lat, s.place.lon); assert.ok(x > 0 && x < W && y > 0 && y < H); }
  assert.equal(G.markers(some, v, W, H).length, 3);
  // Over the date line: the short way.
  const [fiji] = G.place(G.holding([at("Fiji", -18, 178), at("Samoa", -13.8, -172)], W, H), W, H, -18, 178);
  assert.ok(fiji > 0 && fiji < W / 2);
});

test("the globe's tiles: the side in view, few enough, whatever is before it", () => {
  for (const x of [0, .3, .54, .99]) for (const y of [.1, .4, .85]) for (const scale of [1, 5000, 48000]) {
    const v = G.kept({ x, y, scale }, W, H), t = G.tiles(v, W, H, 1.25);
    assert.ok(t.length > 0 && t.length < 110, `${t.length} tiles`);
    const [lat, lon] = G.under(v, W, H, W / 2, H / 2), under = (q) => { const n = 2 ** q.z; return q.x === Math.floor(M.across(lon) * n) % n && q.y === Math.floor(M.down(lat) * n); };
    assert.ok(t.some(under));
  }
});

test("Antarctica is land on the globe alone", () => {
  const w = {};
  vm.runInNewContext(readFileSync(new URL("./ui/map-lines.js", import.meta.url), "utf8"), { window: w });
  const south = (rings) => rings.some((r) => { const p = []; for (let i = 0; i < r.length; i += 2) p.push([r[i], r[i + 1]]); return [0, 360, -360].some((o) => M.holds(p, 60 + o, -85)); });
  assert.equal(south(M.land(w.MAP_LINES)), false);
  assert.equal(south(M.land(w.MAP_LINES, true)), true);
});

test("what is out of view stands at the edge, the way it is, and each story is shown once", () => {
  const w = 1000, h = 700, room = [24, 62, 62, 24], at = (lat, lon, i) => ({ id: i, place: { lat, lon } });
  const all = [at(51.5, -.1, 1), at(35.7, 139.7, 2), at(-12, -77, 3), at(-33.9, 151.2, 4), at(6.5, 3.4, 5), at(40.7, -74, 6), at(1, 179, 7)];
  for (const W of [M.flat, G]) for (const scale of [1, 6000, 30000]) for (const lon of [0, 100, -170]) {
    const v = W.kept({ x: M.across(lon), y: M.down(20), scale }, w, h), shown = W.markers(all, v, w, h), edge = W.beyond(all, shown, v, w, h, { room });
    assert.deepEqual([...shown, ...edge].flatMap((m) => m.stories.map((s) => s.id)).sort(), all.map((s) => s.id));
    for (const m of edge) assert.ok(m.x >= 23.9 && m.x <= w - 61.9 && m.y >= 23.9 && m.y <= h - 61.9, `${m.x}, ${m.y}`);
  }
});

test("out of view: the map points east to what is east; the globe goes the short way round", () => {
  const w = 1000, h = 700, one = (lat, lon) => [{ id: 1, place: { lat, lon } }];
  const flat = M.flat.kept({ x: M.across(0), y: M.down(0), scale: 9000 }, w, h);
  const [east] = M.flat.beyond(one(0, 90), [], flat, w, h);
  assert.ok(Math.abs(east.turn) < 1 && east.x > w - 30);
  const ball = G.kept({ x: M.across(170), y: .5, scale: 1 }, w, h);
  const [over] = G.beyond(one(0, -70), [], ball, w, h);
  assert.ok(Math.abs(over.turn) < 1, "120 degrees east of 170 is over the right edge");
  assert.ok(over.x < w / 2 + ball.scale / (2 * Math.PI) + 21, "at the globe's own rim while all of it is in sight");
});
