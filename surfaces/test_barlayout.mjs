// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The bar's pills (ui/barlayout.js) and what its library says (ui/baritems.js), checked alone.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const read = (f) => readFileSync(new URL(`./ui/${f}`, import.meta.url), "utf8");
const { L, B, LIST } = vm.runInNewContext(`${read("barlist.js")};${read("barlayout.js")};${read("baritems.js")};({ L: BarLayout, B: BarItems, LIST: BAR_LIST })`, { Intl });
const plain = (x) => JSON.parse(JSON.stringify(x));
const all = (p) => Object.values(p).flat(2).sort();
const home = L.pills({});

test("before anything is moved, a region is one pill in the order kept", () => {
  assert.deepEqual(plain(L.pills({ order: { middle: ["weather", "clock"] } }).middle), [plain(L.ordered("middle", { middle: ["weather", "clock"] }))]);
  assert.equal(home.start.length, 1);
  assert.deepEqual(all(home), Object.values(LIST.regions).flat().sort());
});

test("an item goes beside another, in any region, and none is lost", () => {
  const p = L.move(home, ["weather"], { by: "bell", side: "before" });
  assert.equal(p.end[0][p.end[0].indexOf("bell") - 1], "weather");
  assert.deepEqual(all(p), all(home));
  assert.deepEqual(plain(home), plain(L.pills({})));
});

test("split into its own pill, and joined again", () => {
  const p = L.move(home, ["weather"], { pillBy: "weather", side: "after" });
  assert.deepEqual(plain(p.middle), [["clock", "fitness"], ["weather"]]);
  assert.deepEqual(plain(L.move(p, ["weather"], { by: "clock", side: "after" }).middle), [["clock", "weather", "fitness"]]);
  // Alone already: nothing to split it from.
  assert.equal(L.move(p, ["weather"], { pillBy: "weather", side: "before" }), p);
});

test("a whole pill goes beside another, or to a region's end", () => {
  assert.deepEqual(plain(L.move(home, plain(home.middle[0]), { pillBy: "where", side: "before" }).start[0]), ["clock", "weather", "fitness"]);
  assert.equal(L.move(home, ["clock"], { region: "end" }).end.at(-1)[0], "clock");
});

test("what the settings do not name is put by the one it follows, what they should not is dropped", () => {
  const p = L.pills({ pills: { start: [["clock", "nonsense", "clock"]], end: [["bell"]] } });
  assert.equal(p.start[0][p.start[0].indexOf("clock") + 1], "weather");
  assert.deepEqual(all(p), all(home));
});

test("one of the library's has its own pill once shown, and none before", () => {
  assert.equal(L.holding(home, "cpu"), null);
  assert.deepEqual(plain(L.pills({ shown: ["cpu"] }).end.at(-1)), ["cpu"]);
  assert.ok(Object.keys(LIST.library).every((id) => LIST.items.includes(id) && LIST.optIn.includes(id) && LIST.regions[LIST.library[id].region]));
});

test("spaces, and all of it at once", () => {
  const one = L.preset(home, "one");
  assert.deepEqual(all(one).filter(L.isSpace), ["gap1", "gap2"]);
  assert.equal(L.newSpace(one), "gap3");
  assert.deepEqual(plain(L.pills({ pills: one })), plain(one));
  assert.deepEqual(plain(L.preset(home, "three")), plain(home));
  assert.ok(Object.values(L.preset(one, "each")).flat().every((p) => p.length === 1 && !L.isSpace(p[0])));
  assert.equal(L.holding(L.drop(one, "gap1"), "gap1"), null);
});

const now = new Date(2026, 11, 27, 9, 0).getTime();
test("the library's words", () => {
  const say = (id, x = {}) => B.say(id, { now, clock: { hours: "12" }, ...x });
  const events = [{ title: "Budget", start: now + 5400000, end: now + 9000000 }];
  assert.equal(say("next", { live: { events } }).text, "10:30 AM Budget");
  assert.equal(say("next", { live: { events, private: true } }).text, "10:30 AM Meeting");
  assert.equal(say("next", { live: { events: [] } }), null);
  assert.equal(say("due", { info: { due: { today: 2, late: 24 } } }).text, "26");
  assert.equal(say("timer", { timers: [{ at: now + 200000 }] }).text, "3:20");
  assert.equal(say("timer", { timers: [{ at: now + 200000 }] }).every, 1000);
  assert.equal(say("temp", { info: { temp: 50, unit: "f" } }).text, "122°");
  assert.equal(say("zone", { look: { zone: "Asia/Tokyo" } }).text.startsWith("Tokyo "), true);
  assert.equal(say("zone", { look: { zone: "Not/Real" } }).title, "Set in Settings, Bar");
  assert.equal(say("count", { look: { count: { name: "Trip", day: "2027-01-08" } } }).text, "Trip 12 days");
  assert.equal(say("count", { look: { count: { name: "", day: "2026-12-26" } } }).text, "1 day ago");
  assert.equal(say("music", { info: { music: null } }), null);
  assert.equal(say("sleep"), null);
});

test("the moon", () => {
  assert.equal(B.phase(Date.UTC(2026, 11, 24, 1, 28)), "Full moon");
  assert.equal(B.phase(Date.UTC(2026, 11, 9, 0, 52)), "New moon");
});

test("the Talaris menu is offered, off until asked for", () => {
  assert.equal(L.LIBRARY.talaris.name, "Talaris menu");
  assert.equal(L.isShown("talaris", {}, false), false);
  assert.equal(L.isShown("talaris", { shown: ["talaris"] }, false), true);
  assert.equal(B.say("talaris", {}).icon, "talaris");
});

test("a pill that fills: its mark goes with it, one to a pill, and is nothing by itself", () => {
  const from = L.pills({ pills: { start: [["where"], ["ask", "new"]], middle: [["clock"]], end: [["bell"], ["power"]] } });
  const on = L.filling(from, "ask", "center"), pill = L.holding(on, "ask").pill;
  assert.equal(L.fills(pill), "center");
  assert.equal(L.fills(L.holding(on, "where").pill), null);
  assert.equal(JSON.stringify(L.pills({ pills: on })), JSON.stringify(on), "kept and read back as it was");
  const right = L.filling(on, "new", "right");
  assert.equal(L.fills(L.holding(right, "ask").pill), "right");
  assert.equal(right.start[1].filter(L.isFill).length, 1);
  assert.equal(JSON.stringify(L.filling(right, "ask", null)), JSON.stringify(from));
  // Two at once have marks of their own.
  const both = L.filling(on, "bell", "left");
  assert.equal(new Set(L.pills({ pills: both }).start.concat(L.pills({ pills: both }).end).flat().filter(L.isFill)).size, 2);
  // Moved whole, it fills there; joined to another, that one is as it was.
  assert.equal(L.fills(L.holding(L.move(on, pill, { region: "end" }), "ask").pill), "center");
  const joined = L.holding(L.move(on, pill, { by: "where", side: "after" }), "ask").pill;
  assert.ok(joined.includes("where") && L.fills(joined) === null);
  // Its last item gone, so is it; and alone in it already is alone.
  const solo = L.filling(from, "where", "left");
  assert.ok(!L.move(solo, ["where"], { by: "clock", side: "before" }).start.some((p) => p.every(L.isFill)));
  assert.equal(L.move(solo, ["where"], { pillBy: "where", side: "after" }), solo);
  for (const how of ["one", "three", "each"]) assert.ok(!Object.values(L.preset(on, how)).flat(2).some(L.isFill));
});

test("the keyboard's button, in a bar saved before it had a place, is beside the one that turns the screen", () => {
  const p = L.pills({ pills: { start: [["where"]], middle: [["vol", "bright", "rotate"], ["apps", "fill1-left"]], end: [["bell"]] } });
  assert.equal(L.holding(p, "osk").pill, L.holding(p, "rotate").pill);
});

test("the Talaris menu wears the badge of what is in it, as that has its own", () => {
  const badge = (look, news) => B.say("talaris", { look, news }).badge;
  assert.deepEqual([badge({}, 3).how, badge({}, 3).n], ["dot", 3]);
  assert.deepEqual([badge({ newsBadge: "count" }, 3).how, badge({ newsBadge: "count" }, 3).n], ["count", 3]);
  assert.equal(badge({ newsBadge: "none" }, 3).n, 0);
  assert.equal(badge({ newsBadge: "count" }, 0).n, 0);
  assert.equal(B.say("talaris", { look: { newsCounts: "breaking" }, news: 2 }).title, "Talaris: 2 breaking unread in News");
  assert.equal(B.say("talaris", {}).title, "Talaris: its panels, and what is open");
});
