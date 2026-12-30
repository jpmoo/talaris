// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The part of a page being written in, for the musings (docs/MUSINGS.md): a day's page is about the whole day, and what
// you are at is where you last wrote. Pure, so it can be tried without a page (test_passage.mjs).

const Passage = (() => {
  /** Where a text was last changed, by what it was and what it is: the end of what differs, in the new one. */
  function where(was, now) {
    let end = 0;
    const most = Math.min(was.length, now.length);
    while (end < most && was[was.length - 1 - end] === now[now.length - 1 - end]) end++;
    let start = 0;
    while (start < most && was[start] === now[start]) start++;
    return Math.max(Math.min(start, now.length), now.length - end);
  }
  /** Too short to know a thing by, in words: the paragraph before is read with it. */
  const SHORT = 12;
  const count = (t) => t.split(/\s+/).filter(Boolean).length;
  /** The paragraph there; the one before it too, where it is short; never past a heading. `most` letters of it, its end kept. */
  function around(text, at, most = 1500) {
    const lines = text.split("\n");
    let n = 0;
    for (let left = at; n < lines.length - 1 && left > lines[n].length; n++) left -= lines[n].length + 1;
    const blank = (i) => !lines[i].trim(), heading = (i) => /^#{1,6}\s/.test(lines[i]);
    // On a line just begun: what was written before it.
    while (n > 0 && blank(n)) n--;
    if (blank(n)) return "";
    let from = n, to = n;
    while (to < lines.length - 1 && !blank(to + 1) && !heading(to + 1)) to++;
    const up = () => { while (from > 0 && !blank(from - 1) && !heading(from)) from--; };
    up();
    const said = () => lines.slice(from, to + 1).join("\n").trim();
    if (count(said()) < SHORT && !heading(from)) {
      let k = from - 1;
      while (k > 0 && blank(k)) k--;
      if (k >= 0 && !blank(k)) { from = k; up(); }
    }
    return said().slice(-most);
  }
  return { where, around };
})();
