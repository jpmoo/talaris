// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
// What is a scribble and what it covers (scribble.ts): `pnpm --filter @talaris/canvas test`.

import { boxOf, covers, isScribble, scribblesInk, type Pt } from "./scribble.ts";
import { ALONG, SCRIBBLE, WORDS, WRITTEN_OVER } from "./scribble-samples.ts";

let failed = 0;
function check(name: string, got: unknown, want: unknown) {
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok" : "NOT OK"} - ${name}${ok ? "" : `: ${String(got)}, not ${String(want)}`}`);
}

/** A line through corners, sampled every unit, with a little wobble. */
function through(corners: [number, number][]): Pt[] {
  const out: Pt[] = [];
  for (let i = 1; i < corners.length; i++) {
    const [ax, ay] = corners[i - 1]!, [bx, by] = corners[i]!;
    const n = Math.max(2, Math.ceil(Math.hypot(bx - ax, by - ay)));
    for (let k = 0; k < n; k++) out.push([ax + ((bx - ax) * k) / n + Math.sin(out.length) * 0.4, ay + ((by - ay) * k) / n, 0.5]);
  }
  return out;
}
const zig = (legs: number, len: number, step: number, across = false) =>
  through(Array.from({ length: legs + 1 }, (_, i) => (across ? [i * step, (i % 2) * len] : [(i % 2) * len, i * step]) as [number, number]));
/** Cursive "m"s: arches up and down, moving on about half a leg each time. */
const ms = (n: number, h: number) => through(Array.from({ length: 2 * n + 1 }, (_, i) => [i * h * 0.5, i % 2 ? 0 : h] as [number, number]));

check("a real scribble, round and round over a word, is one", isScribble(SCRIBBLE, 8), true);
WORDS.forEach((w, i) => check(`a handwritten word (${i + 1}) is not one`, isScribble(w, 8), false));
check("back and forth over a word, ten times, is one", isScribble(zig(10, 120, 3), 8), true);
check("a zigzag across a word, moving along it, is not: it is written like an m", isScribble(zig(8, 40, 8, true), 8), false);
check("a straight line is not one", isScribble(through([[0, 0], [200, 10]]), 8), false);
check("a circle is not one", isScribble(Array.from({ length: 80 }, (_, i) => [50 * Math.cos(i / 6), 50 * Math.sin(i / 6), 0.5] as Pt), 8), false);
check("round and round, four times, is one", isScribble(Array.from({ length: 400 }, (_, i) => [40 * Math.cos(i / 16) + Math.sin(i) * 2, 30 * Math.sin(i / 16), 0.5] as Pt), 8), true);
check("loops moving along, as cursive l's, are not one", isScribble(Array.from({ length: 300 }, (_, i) => [30 * Math.cos(i / 8) + i * 0.3, 20 * Math.sin(i / 8), 0.5] as Pt), 8), false);
check("written m's are not one", isScribble(ms(6, 30), 8), false);
check("a pen's jitter is not one", isScribble(zig(10, 3, 0.5), 8), false);

check("a real scribble along a word, over its ink, scribbles it out", scribblesInk(ALONG.stroke, ALONG.under), true);
check("though by its density alone it is not one", isScribble(ALONG.stroke, 8), false);
WRITTEN_OVER.forEach((w, i) => check(`handwriting crossing earlier ink (${i + 1}) does not`, scribblesInk(w.stroke, w.under), false));
check("a straight line struck through a word does not", scribblesInk(through([[ALONG.stroke[0]![0], 175], [ALONG.stroke[0]![0] + 230, 178]]), ALONG.under), false);

const word = { x: 100, y: 100, w: 120, h: 30 };
check("a scribble over a word covers it", covers(boxOf(zig(6, 130, 5).map(([x, y, p]) => [x + 95, y + 100, p] as Pt)), word), true);
check("one beside it does not", covers({ x: 300, y: 100, w: 120, h: 30 }, word), false);
check("one over a corner only does not", covers({ x: 200, y: 120, w: 60, h: 40 }, word), false);
const card = { x: 0, y: 0, w: 300, h: 200 };
check("across most of a big card covers it", covers({ x: 40, y: 60, w: 200, h: 60 }, card), true);
check("a small one on a big card does not", covers({ x: 40, y: 60, w: 60, h: 30 }, card), false);
check("a dot is hit with room", covers({ x: 90, y: 90, w: 30, h: 20 }, { x: 100, y: 100, w: 0, h: 0 }, 6), true);

(globalThis as unknown as { process: { exit(code: number): void } }).process.exit(failed ? 1 : 0);
