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
   * "space", "backspace" or "enter", or null for writing. A long flat stroke, far longer than a dash or a crossbar:
   * to the right a space, to the left one back. Down, then long to the left, as the key's own arrow is drawn: a new line.
   */
  function key(stroke, w, h) {
    if (stroke.length < 2) return null;
    const b = box([stroke]), [sx, sy] = stroke[0], [ex, ey] = stroke[stroke.length - 1], run = length(stroke);
    const far = Math.min(w * 0.35, 420);
    if (b.w >= far && b.h <= b.w * 0.15 && run <= b.w * 1.2) return ex > sx ? "space" : "backspace";
    if (b.w >= far * 0.7 && b.h >= h * 0.25 && sx - ex >= b.w * 0.85 && ey - sy >= b.h * 0.75 && run <= (b.w + b.h) * 1.15) {
      // By way of the corner under where it began, not straight across as a slash is.
      const corner = stroke.reduce((n, [x, y]) => Math.min(n, Math.hypot(x - b.x1, y - b.y1)), Infinity);
      if (corner <= Math.min(b.w, b.h) * 0.3) return "enter";
    }
    return null;
  }
  return { box, key };
})();
if (typeof module !== "undefined") module.exports = Strokes;
