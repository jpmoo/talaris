// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Morgan Appliance Mode's page (ui/appliance.js): whose words it shows, when they go, and where she is asleep.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const source = ["appliance-pen.js", "appliance.js"].map((f) => readFileSync(new URL(`./ui/${f}`, import.meta.url), "utf8")).join("\n");
/** The page with no screen: its clock is `t`, and what it asks of the process is kept in `asked`. */
function page() {
  const box = { t: 1_000_000, asked: [], frames: [] };
  const ctx = vm.createContext({
    performance: { now: () => box.t }, requestAnimationFrame: (f) => box.frames.push(f), setTimeout: () => 0, clearTimeout: () => {},
    document: { getElementById: () => null, createElement: () => ({ getContext: () => ({}), style: {} }) }, Math, Date, JSON,
  });
  ctx.window = ctx;
  box.a = vm.runInContext(`${source};Appliance`, ctx);
  box.pen = vm.runInContext("Pen", ctx);
  box.a.use(new Proxy({}, { get: (_, k) => (...x) => box.asked.push([k, ...x]) }));
  box.a.take.state({ state: "idle", linked: true, muted: false, style: "pixels", color: "green" });
  return box;
}
const words = (p) => Array.from(p.a.seen().said, (l) => `${l.who}: ${l.text}`);

test("a conversation here is shown as it goes", () => {
  const p = page();
  p.a.take.state({ state: "listening" });
  p.a.take.event({ type: "user", text: "What is the time?" });
  p.a.take.state({ state: "speaking" });
  p.a.take.event({ type: "sentence", text: "It is four." });
  p.a.take.event({ type: "sentence", text: "Nearly five." });
  assert.deepEqual(words(p), ["you: What is the time?", "her: It is four. Nearly five."]);
  p.a.take.event({ type: "assistant", text: "It is four. Nearly five." });
  assert.equal(words(p).length, 2);
});
test("an answer is one piece, written, spoken and whole", () => {
  // As the daemon sends it (daemon.mjs, morgan() and speakDelta; docs/protocol.md): `partial` is hers, not the user's.
  const p = page();
  const her = [];
  const take = (type, text) => { p.a.take.event({ type, text }); her.push(words(p)); };
  p.a.take.state({ state: "thinking" });
  p.a.take.event({ type: "user", text: "What of it?" });
  take("sentence", "It was long ago.");
  take("partial", "It was **long** ago.\n\nMen went");
  p.a.take.state({ state: "speaking" });
  take("sentence", "Men went west.");
  take("partial", "It was **long** ago.\n\nMen went west. Then it");
  take("assistant", "It was **long** ago.\n\nMen went west. Then it was done.");
  take("sentence", "Then it was done.");
  for (const seen of her) assert.deepEqual(seen.map((l) => l.slice(0, 4)), ["you:", "her:"]);
  assert.equal(her.at(-1)[1].match(/long/g).length, 1);
  assert.equal(her.at(-1)[1].match(/done/g).length, 1);
});
test("an answer sent whole, then spoken, is shown once", () => {
  const p = page();
  p.a.take.state({ state: "thinking" });
  p.a.take.event({ type: "user", text: "And then?" });
  p.a.take.event({ type: "assistant", text: "It was **long** ago.\n\nThen it was done." });
  p.a.take.state({ state: "speaking" });
  p.a.take.event({ type: "sentence", text: "It was long ago." });
  p.a.take.event({ type: "sentence", text: "Then it was done." });
  assert.equal(words(p).length, 2);
  p.a.take.event({ type: "sentence", text: "Shall I go on?" });
  assert.equal(words(p).at(-1), "her: Shall I go on?");
});
test("a voice she does not know is told so", () => {
  const p = page();
  p.a.take.event({ type: "voice", name: null, score: 0.1 });
  assert.equal(words(p).length, 0);
  p.a.take.state({ state: "transcribing" });
  p.a.take.event({ type: "voice", name: "Someone", score: 0.6 });
  p.a.take.event({ type: "voice", name: null, score: 0.1 });
  assert.deepEqual(words(p), ["her: Not a voice I know."]);
});
test("another device's conversation is not, nor one typed here", () => {
  const p = page();
  p.t += 10_000;
  p.a.take.event({ type: "user", text: "Said in the kitchen" });
  p.a.take.event({ type: "assistant", text: "Heard in the kitchen" });
  p.a.take.state({ state: "thinking", typed: true });
  p.a.take.event({ type: "user", text: "Typed at the desk" });
  assert.deepEqual(words(p), []);
});
test("a new conversation starts with nothing", () => {
  const p = page();
  p.a.take.state({ state: "listening" });
  p.a.take.event({ type: "user", text: "Hello" });
  p.a.take.event({ type: "new" });
  assert.deepEqual(words(p), []);
});
test("her wake word brings her face from any page; asleep is a page of its own", () => {
  const p = page();
  p.a.go("weather");
  p.a.take.state({ state: "listening" });
  assert.equal(p.a.seen().page, "morgan");
  p.a.take.state({ state: "idle" });
  p.a.go("asleep");
  assert.deepEqual(p.asked.filter(([k]) => k === "sleep"), [["sleep", true]]);
  p.a.take.event({ type: "asleep", on: false });
  assert.equal(p.a.seen().page, "morgan");
  assert.equal(p.a.seen().asleep, false);
});
test("a touch of her face is her button; of her asleep, wakes her and listens", () => {
  const p = page();
  p.a.tap(600, 400);
  p.a.go("asleep");
  p.a.tap(600, 400);
  assert.deepEqual(p.asked.filter(([k]) => k === "press" || k === "sleep"), [["press"], ["sleep", true], ["sleep", false], ["press"]]);
});
test("countdowns, and words in the font's own letters", () => {
  const p = page();
  assert.equal(p.a.left(245_000), "4:05"); assert.equal(p.a.left(3_729_000), "1:02:09"); assert.equal(p.a.left(-5), "0:00");
  assert.equal(p.pen.plain("São Paulo’s “new” line — a year early…"), 'Sao Paulo\'s "new" line - a year early...');
  assert.deepEqual(Array.from(p.pen.wrap("one two three", 7)), ["one two", "three"]);
  assert.ok(Array.from(p.pen.wrap("x".repeat(40), 12)).every((l) => l.length <= 12));
});
test("the touch that lights it again does no more", () => {
  const p = page();
  p.a.take.state({ dark: true });
  p.a.tap(100, 100);
  assert.deepEqual(p.asked, [["wake"]]);
  p.a.take.state({ dark: false });
  p.a.tap(100, 100);
  assert.equal(p.asked.length, 1);
  p.t += 1000;
  p.a.tap(100, 100);
  assert.deepEqual(p.asked.at(-1), ["press"]);
});
test("what goes by on the clock: the breaking and the major, and nothing else", () => {
  const p = page(), n = (title, urgency, major) => ({ id: title, title, urgency, major, at: 0, outlets: [], summary: "" });
  p.a.take.news({ stories: [n("a", "breaking", false), n("b", "major", true), n("c", "new", false), n("d", "new", true)] });
  assert.deepEqual(Array.from(p.a.pressing(), (x) => x.id), ["a", "b", "d"]);
});
test("the clock comes when Talaris's idle screen would, and being touched is told", () => {
  const p = page(), run = () => p.frames.splice(0).forEach((f) => { try { f(); } catch { /* no canvas here */ } });
  p.a.take.state({ clockAfter: 180 });
  p.a.tap(600, 400);
  assert.ok(p.asked.some(([k]) => k === "wake"));
  p.t += 100_000; run();
  assert.equal(p.a.seen().resting, false);
  p.a.take.state({}); p.t += 90_000; run();
  assert.equal(p.a.seen().resting, true);
});

test("who she sees is named, and nobody when there is nobody", () => {
  const p = page(), sees = (names, unknown = 0) => { p.a.take.state({ sees: { on: true, names, unknown } }); return p.a.seen().sight; };
  assert.equal(p.a.seen().sight, "");
  assert.equal(sees([]), "");
  assert.equal(sees(["Ann Leddy"]), "Ann");
  assert.equal(sees([], 1), "Someone");
  assert.equal(sees(["Ann Leddy", "Ben"], 1), "Ann, Ben, 1 unknown");
});

test("someone she knows is met from the clock with her face and a hello", () => {
  const sees = (p, names, unknown = 0) => p.a.take.state({ sees: { on: true, names, unknown } });
  const resting = (k) => { const p = page(); sees(p, []); p.a.go(k); p.a.rest(); p.frames.splice(0).forEach((f) => { try { f(); } catch { /* no screen */ } }); return p; };
  const p = resting("weather");
  assert.equal(p.a.seen().resting, true);
  sees(p, [], 1);
  assert.equal(p.a.seen().resting, true, "someone unknown is not greeted");
  sees(p, ["Ann Leddy"]);
  assert.deepEqual([p.a.seen().page, p.a.seen().resting], ["morgan", false]);
  assert.deepEqual(words(p), ["her: Hi, Ann."]);
  // What she says aloud is what is shown.
  p.a.take.event({ type: "aloud", text: "Good morning, Ann." });
  assert.deepEqual(words(p), ["her: Good morning, Ann."]);
  // A page in use is left.
  const q = page();
  sees(q, []); q.a.go("news"); sees(q, ["Ann Leddy"]);
  assert.deepEqual([q.a.seen().page, words(q).length], ["news", 0]);
});

test("kept to her, the way out asks for a PIN", () => {
  const p = page(), tried = [];
  let answer = { ok: false };
  p.a.use(new Proxy({}, { get: (_, k) => (...x) => { if (k === "tryPin") { tried.push(x[0]); x[1](JSON.stringify(answer)); } else p.asked.push([k, ...x]); } }));
  p.a.leave();
  assert.deepEqual(p.asked.at(-1), ["exit"]);
  p.asked.length = 0;
  p.a.take.state({ pin: true });
  p.a.leave();
  for (const k of ["4", "8", "9", "Del", "2", "1", "OK"]) p.a.typed(k);
  assert.deepEqual(tried, ["4821"]);
  // By touch: the 5, in the middle of the pad; then outside it, and it goes.
  answer = { ok: false, wait: 30 };
  p.a.tap(640, 404);
  p.a.typed("OK");
  assert.deepEqual(tried, ["4821", "5"]);
  p.a.tap(20, 20);
  p.a.typed("7"); p.a.typed("OK");
  assert.equal(tried.length, 2);
  assert.ok(!p.asked.some(([k]) => k === "exit" || k === "press"));
});
