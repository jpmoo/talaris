// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// What the writing block (kbstrip.js) makes of its strokes, apart from the page so it can be tested: whether one alone
// stands for a key, and the box the writing is in.
//
// A stroke is [[x, y], …], in the pad's pixels.

"use strict";

const Strokes = (() => {
  const box = (strokes) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const s of strokes) for (const [x, y] of s) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
  };
  const length = (s) => s.reduce((n, p, i) => (i ? n + Math.hypot(p[0] - s[i - 1][0], p[1] - s[i - 1][1]) : 0), 0);

  /**
   * "space", "backspace" or "enter", or null for writing. A long flat stroke, longer than a dash or a crossbar: to the
   * right a space, to the left one back. Down, then long to the left, as the key's own arrow is drawn: a new line.
   * `ink` is what is written already and not typed yet: after it or clear under it, a stroke is a key as well — you do
   * not wait for the box to clear before the space — and across it, part of the writing.
   */
  function key(stroke, w, h, ink = []) {
    if (stroke.length < 2) return null;
    const b = box([stroke]), [sx, sy] = stroke[0], [ex, ey] = stroke[stroke.length - 1], run = length(stroke);
    const far = Math.min(w * 0.25, 240);
    let what = null;
    if (b.w >= far && b.h <= b.w * 0.2 && run <= b.w * 1.2) what = ex > sx ? "space" : "backspace";
    else if (b.w >= far * 0.7 && b.h >= h * 0.2 && sx - ex >= b.w * 0.75 && ey - sy >= b.h * 0.65 && run <= (b.w + b.h) * 1.25) {
      // By way of the corner under where it began, not straight across as a slash is.
      const corner = stroke.reduce((n, [x, y]) => Math.min(n, Math.hypot(x - b.x1, y - b.y1)), Infinity);
      if (corner <= Math.min(b.w, b.h) * 0.4) what = "enter";
    }
    if (!what || !ink.length) return what;
    const i = box(ink);
    return sx >= i.x1 - Math.min(20, i.w * 0.1) || b.y0 >= i.y1 ? what : null;
  }

  /**
   * Whether the pen can have got from `last` to `p` in `ms`. A screen with a hand resting on it too says now and then
   * that the pen is where the hand is, and the line dived there (the Chuwi, 2027-01-01). A stroke as quick as a flicked
   * space is about 4 pixels a millisecond. Once it has leapt (`away`), only a place near where it was left is the pen.
   */
  function follows(last, p, ms, away) {
    return Math.hypot(p[0] - last[0], p[1] - last[1]) <= (away ? 80 : 36 + 5 * Math.max(4, Math.min(40, ms)));
  }
  return { box, key, follows };
})();
if (typeof module !== "undefined") module.exports = Strokes;
