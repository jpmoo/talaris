// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// voices.ts: a meeting's turns gathered into voices.

import { test } from "node:test";
import assert from "node:assert/strict";
import { gather, type Turn } from "../src/voices.js";

// People as directions, each turn a little off: a made-up voiceprint of `n` numbers.
let seed = 7;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 - 0.5; };
const person = (n = 64) => Array.from({ length: n }, rand);
const say = (p: number[], t: number, seconds: number, off = 0.5, text = `words at ${t}`, channel = "mic"): Turn =>
  ({ t, channel, seconds, text, vector: p.map((x) => x + rand() * off) });

test("each person one voice, the one heard longest first, the lines in order", () => {
  const [a, b, c] = [person(), person(), person()];
  const turns = [say(a!, 0, 10), say(b!, 10, 4), say(a!, 14, 12), say(c!, 26, 6), say(b!, 32, 3), say(a!, 35, 5)];
  const { lines, speakers } = gather([...turns].reverse());
  assert.deepEqual(lines.map((l) => l.speaker), ["Speaker 1", "Speaker 2", "Speaker 1", "Speaker 3", "Speaker 2", "Speaker 1"].map((x, i) => (i === 1 || i === 4 ? (speakers[1]!.seconds === 7 ? "Speaker 2" : x) : x)));
  assert.deepEqual(speakers.map((s) => s.seconds), [27, 7, 6]);
  assert.equal(lines[0]!.text, "words at 0");
});

test("a word or two with no print is whoever spoke just before; nothing printed at all is one voice", () => {
  const [a, b] = [person(), person()];
  const yes: Turn = { t: 15, channel: "mic", seconds: 0.7, text: "Yes." };
  const got = gather([say(a!, 0, 10), say(b!, 10, 5), yes, say(a!, 16, 6)]);
  assert.equal(got.lines[2]!.speaker, got.lines[1]!.speaker);
  assert.equal(gather([yes, { ...yes, t: 16 }]).speakers.length, 1);
});

test("the call and the room are never one voice", () => {
  const a = person();
  assert.equal(gather([say(a, 0, 10), say(a, 10, 10, 0.5, "x", "call")]).speakers.length, 2);
});

test("a voice heard for a moment is no one's: folded into the likeliest", () => {
  const [a, b, c] = [person(), person(), person()];
  assert.equal(gather([say(a!, 0, 10), say(b!, 10, 9), say(c!, 19, 2.5), say(a!, 22, 10)]).speakers.length, 2);
});

test("a long meeting is gathered quickly, and the count expected keeps voices less alike apart or joins them", () => {
  const people = Array.from({ length: 11 }, () => person(256));
  const turns = Array.from({ length: 1500 }, (_, i) => say(people[(i * i + 3 * i) % 11]!, i * 8, 2 + (i % 9), 0.6));
  const began = Date.now();
  const { speakers } = gather(turns, 11);
  assert.ok(Date.now() - began < 5000, `${Date.now() - began} ms`);
  assert.equal(speakers.length, new Set(turns.map((_, i) => (i * i + 3 * i) % 11)).size);
  // One person drifting between two ways of sounding (cosine about 0.5): with one expected, one voice; with two, two.
  const p = person(256), q = person(256);
  const mix = q.map((x, i) => x * Math.sqrt(3) / 2 + p[i]! / 2);
  const drift = [...Array.from({ length: 6 }, (_, i) => say(p, i * 20, 8, 0.1)), ...Array.from({ length: 6 }, (_, i) => say(mix, i * 20 + 10, 8, 0.1))];
  assert.equal(gather(drift, 1).speakers.length, 1);
  assert.equal(gather(drift, 2).speakers.length, 2);
});

test("voices said to be one are joined, but never the room with the call, nor two said to be different people", async () => {
  const { turnId } = await import("../src/voices.js");
  const [a, b] = [person(), person()];
  const turns = [say(a!, 0, 10), say(b!, 10, 9), say(a!, 19, 8), say(b!, 27, 7)];
  assert.equal(gather(turns).speakers.length, 2);
  const same = [[turnId(turns[0]!), turnId(turns[1]!)]];
  assert.equal(gather(turns, 0, [], { same }).speakers.length, 1, "joined, later turns too");
  // Each said to be someone else: kept apart.
  const named = [{ person: "A", turns: [turnId(turns[0]!)] }, { person: "B", turns: [turnId(turns[1]!)] }];
  assert.equal(gather(turns, 0, named, { same }).speakers.length, 2);
  // One said to be someone: the joined voice is theirs.
  const one = gather(turns, 0, [named[0]!], { same }).speakers;
  assert.deepEqual(one.map((v) => [v.person, v.seconds]), [["A", 34]]);
  const call = [say(a!, 0, 10), say(b!, 10, 9, 0.5, "x", "call")];
  assert.equal(gather(call, 0, [], { same: [call.map(turnId)] }).speakers.length, 2);
});

test("how many are there: the most alike joined until no more, never two each said to be someone", async () => {
  const { turnId } = await import("../src/voices.js");
  const [a, b, c, d] = [person(), person(), person(), person()];
  // c is mostly a: the first two joined are those.
  const ca = c!.map((x, i) => x * 0.85 + a![i]! * 0.4);
  const turns = [say(a!, 0, 10), say(b!, 10, 9), say(ca, 19, 8), say(d!, 27, 7), say(a!, 34, 6), say(b!, 40, 6), say(ca, 46, 6), say(d!, 52, 6)];
  assert.equal(gather(turns).speakers.length, 4);
  const three = gather(turns, 0, [], { room: 3 });
  assert.equal(three.speakers.length, 3);
  assert.equal(three.lines[0]!.speaker, three.lines[2]!.speaker, "the two most alike");
  assert.equal(gather(turns, 0, [], { room: 2 }).speakers.length, 2);
  assert.equal(gather(turns, 0, [], { room: 6 }).speakers.length, 4, "never more than heard");
  // Every voice said to be someone: none joined, whatever the count.
  const named = [0, 1, 2, 3].map((i) => ({ person: `P${i}`, turns: [turnId(turns[i]!)] }));
  assert.equal(gather(turns, 0, named, { room: 2 }).speakers.length, 4);
});
