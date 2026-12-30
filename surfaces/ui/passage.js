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
  /** Too short to know a thing by, in words: what is before it is read with it, as far as this. A message written out is
      a greeting, a line or two, thanks and a PS, each a paragraph: the last of them alone says nothing (2026-12-30). */
  const SHORT = 40;
  const count = (t) => t.split(/\s+/).filter(Boolean).length;
  /** The paragraph there, and those before it until there is enough to go by; never past a heading. `most` letters of it, its end kept. */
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
    while (from > 0 && !heading(from) && count(said()) < SHORT) {
      let k = from - 1;
      while (k > 0 && blank(k)) k--;
      if (blank(k)) break;
      from = k;
      up();
    }
    return said().slice(-most);
  }
  return { where, around };
})();
