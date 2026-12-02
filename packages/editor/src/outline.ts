// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/*
 * A page drawn as the outline its headings make: what is under a heading set a
 * step in from it, a smaller heading under that a step in too. By how deep a
 * heading is among those over it, not by its own size, so a page that begins
 * at ### is not set far in. Only how it is drawn; the text is untouched.
 */

/** The most steps in; deeper is drawn there. */
export const DEEPEST = 5;

/** How many steps in each line is drawn, for the lines of a page in order. */
export function outlineDepths(lines: Iterable<string>): number[] {
  const over: number[] = [];
  const out: number[] = [];
  let fence = "", before = "";
  const heading = (level: number): number => {
    while (over.length && over[over.length - 1]! >= level) over.pop();
    const at = over.length;
    over.push(level);
    return at;
  };
  for (const text of lines) {
    const ticks = /^\s{0,3}(`{3,}|~{3,})/.exec(text)?.[1];
    if (fence) {
      if (ticks && ticks[0] === fence[0] && ticks.length >= fence.length && text.trim() === ticks) fence = "";
      out.push(over.length);
      before = "";
      continue;
    }
    if (ticks) { fence = ticks; out.push(over.length); before = ""; continue; }
    const atx = /^\s{0,3}(#{1,6})(?:\s|$)/.exec(text);
    if (atx) { out.push(heading(atx[1]!.length)); before = ""; continue; }
    // A heading by its underline, three or more as the page draws it (live.ts): the line over it was one.
    const under = /^\s{0,3}(={3,}|-{3,})\s*$/.exec(text);
    if (under && before) {
      const at = heading(under[1]![0] === "=" ? 1 : 2);
      out[out.length - 1] = at;
      out.push(at);
      before = "";
      continue;
    }
    out.push(over.length);
    before = /^\s{0,3}([-*+]\s|\d+[.)]\s|>|\||<!--)/.test(text) || /^\s{4}/.test(text) ? "" : text.trim();
  }
  return out.map((n) => Math.min(DEEPEST, n));
}
