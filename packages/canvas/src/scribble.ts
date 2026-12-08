// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// A scribble: the pen gone over something again and again, to take it off (ink.ts, `end`). Pure — points in, a yes
// or no and what it covers out — so it is tested on its own (scribble.test.ts, with real strokes in
// scribble-samples.ts).
//
// **A lot of line in a little room.** A stroke's length beside the longer side of its box: writing moves on as it
// goes, so a word of any length has six or seven times its width in line, and the densest of a page of handwriting
// had 7.6; a scribble goes over the same place again and again, round and round or back and forth, and a real one
// had 16. Asked first (2026-12-08) as back-and-forth legs, it missed a round scribble and took twenty written words
// — "mind", "do" — for scribbles: written over other ink, one would have taken that off.

export type Pt = [number, number, number];
export interface Box { x: number; y: number; w: number; h: number }

/** How many times its longer side a stroke's line must be: a page of handwriting's densest word was 7.6. */
const DENSE = 9;

/**
 * Whether a stroke is a scribble. `min` is a length in canvas units (a few millimeters on the screen, so `zoom`
 * divides it at the call): a scribble is at least twice it across, so a dot gone over is not one.
 */
export function isScribble(points: Pt[] | [number, number][], min: number): boolean {
  if (points.length < 12) return false;
  const b = boxOf(points as Pt[]);
  const size = Math.max(b.w, b.h);
  if (size < 2 * min) return false;
  let length = 0;
  for (let i = 1; i < points.length; i++) length += Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]);
  return length / size >= DENSE;
}

/**
 * **Over ink, crossing it again and again.** A scribble moving along a word (loops, a wave) has no more line for its
 * size than cursive does — 3 to 4.4 times, where words had up to 7.6 — so density alone missed it (2026-12-08). What
 * tells it is what is under it: it crosses the word's ink over and over (15 to 69 times, in three real ones), where
 * handwriting crosses earlier ink at most three times (a t crossed, an i dotted). And it is not a straight line:
 * striking a word through crosses it too, and is kept as a line.
 */
export const CROSSES = 8;
const LOOSE = 2.5;
type XY = readonly [number, number] | readonly [number, number, number];
/** A stroke's length beside the longer side of its box. */
export function density(points: readonly XY[]): number {
  if (points.length < 2) return 0;
  const b = boxOf(points as Pt[]);
  let length = 0;
  for (let i = 1; i < points.length; i++) length += Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]);
  return length / Math.max(b.w, b.h, 1);
}
/** How many times two lines cross. */
export function crossings(a: readonly XY[], b: readonly XY[]): number {
  const side = (p: XY, q: XY, r: XY) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]) > 0;
  let n = 0;
  for (let i = 1; i < a.length; i++) {
    const p = a[i - 1]!, q = a[i]!;
    for (let j = 1; j < b.length; j++) {
      const r = b[j - 1]!, t = b[j]!;
      if (side(p, q, r) !== side(p, q, t) && side(r, t, p) !== side(r, t, q)) n++;
    }
  }
  return n;
}
/** Whether a stroke scribbles out the ink under it: crossing it `CROSSES` times or more, and no straight line. */
export function scribblesInk(points: readonly XY[], under: readonly (readonly XY[])[]): boolean {
  if (density(points) < LOOSE) return false;
  let n = 0;
  for (const u of under) { n += crossings(points, u); if (n >= CROSSES) return true; }
  return false;
}

/** The box around some points. */
export function boxOf(points: Pt[]): Box {
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

const overlap = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/**
 * Whether a scribble's box scribbles a thing out: over half of it, or — a scribble on a card larger than itself —
 * mostly on it and across half its width or height. `pad` gives a line or a dot the room to be hit at all.
 */
export function covers(scribble: Box, thing: Box, pad = 0): boolean {
  const t = { x: thing.x - pad, y: thing.y - pad, w: thing.w + 2 * pad, h: thing.h + 2 * pad };
  const o = overlap(scribble, t);
  if (!o) return false;
  if (o >= 0.5 * t.w * t.h) return true;
  return o >= 0.7 * Math.max(1, scribble.w * scribble.h) && (scribble.w >= 0.5 * t.w || scribble.h >= 0.5 * t.h);
}
