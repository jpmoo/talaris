// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// A scribble: the pen gone back and forth over something, to take it off (ink.ts, `end`). Pure — points in, a yes
// or no and what it covers out — so it is tested on its own (scribble.test.ts).
//
// **Back and forth, tightly.** The stroke's back-and-forth is read along the axis it reverses on most (its long
// one, or across it for a zigzag that moves along a word): at least five legs, each long beside how far it moves on.
// Writing is not that: "mmm" or "www" reverses as often, but each leg moves on about half its length; a scratch-out
// moves on a quarter or less. And each leg is near straight: going round and round (circling a thing, to mark it) is
// not scribbling it out.

export type Pt = [number, number, number];
export interface Box { x: number; y: number; w: number; h: number }

/** Legs a scribble has at least, and how long a leg is beside how far it moves on. */
const LEGS = 5;
const TIGHT = 3;

/** The turning points of a signal: where it went back by more than `hyst` from its furthest. */
function turns(s: number[], hyst: number): number[] {
  let dir = 0, hi = 0, lo = 0, ext = 0;
  const at: number[] = [];
  for (let i = 1; i < s.length; i++) {
    if (dir === 0) {
      if (s[i]! > s[hi]!) hi = i;
      if (s[i]! < s[lo]!) lo = i;
      if (s[hi]! - s[lo]! > hyst) { dir = hi > lo ? 1 : -1; ext = i; at.push(dir > 0 ? lo : hi); }
      continue;
    }
    if (dir > 0 ? s[i]! >= s[ext]! : s[i]! <= s[ext]!) { ext = i; continue; }
    if (Math.abs(s[i]! - s[ext]!) > hyst) { at.push(ext); dir = -dir; ext = i; }
  }
  if (dir !== 0) at.push(ext);
  return at;
}

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] ?? 0; };

/** The stroke's back-and-forth along one direction (unit u, across it v): its legs, and whether they are a scribble's. */
function along(points: Pt[], ux: number, uy: number, min: number): boolean {
  const s = points.map((p) => p[0] * ux + p[1] * uy);
  const q = points.map((p) => -p[0] * uy + p[1] * ux);
  const range = Math.max(...s) - Math.min(...s);
  if (range < min) return false;
  const at = turns(s, range * 0.3);
  if (at.length - 1 < LEGS) return false;
  const len: number[] = [], on: number[] = [], bow: number[] = [];
  for (let i = 1; i < at.length; i++) {
    const a = at[i - 1]!, b = at[i]!;
    len.push(Math.abs(s[b]! - s[a]!));
    on.push(Math.abs(q[b]! - q[a]!));
    // How far the leg bows out from straight, beside its length: a loop's or a circle's half bows by half.
    const [ax, ay] = points[a]!, [bx, by] = points[b]!, chord = Math.hypot(bx - ax, by - ay) || 1;
    let most = 0;
    for (let k = a + 1; k < b; k++) most = Math.max(most, Math.abs((bx - ax) * (ay - points[k]![1]) - (ax - points[k]![0]) * (by - ay)) / chord);
    bow.push(most / chord);
  }
  // The first and last legs are often short (the pen set down and lifted mid-way): the middle ones say it.
  const mid = len.length > 4 ? [1, len.length - 1] : [0, len.length];
  return median(len.slice(...mid)) >= TIGHT * Math.max(median(on.slice(...mid)), min / 10) && median(bow.slice(...mid)) <= 0.25;
}

/**
 * Whether a stroke is a scribble. `min` is the shortest leg that counts, in canvas units (a few millimeters on the
 * screen, so `zoom` divides it at the call): a pen's jitter is not a scribble.
 */
export function isScribble(points: Pt[], min: number): boolean {
  if (points.length < 12) return false;
  // Its long axis, by the spread of its points (principal axis of their covariance).
  const n = points.length;
  const mx = points.reduce((a, p) => a + p[0], 0) / n, my = points.reduce((a, p) => a + p[1], 0) / n;
  let sxx = 0, syy = 0, sxy = 0;
  for (const p of points) { const dx = p[0] - mx, dy = p[1] - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const ux = Math.cos(angle), uy = Math.sin(angle);
  return along(points, ux, uy, min) || along(points, -uy, ux, min);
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
