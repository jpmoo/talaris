// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/*
 * The canvas's keys, heard once.
 *
 * One keydown listener for the frame, in the capture phase (so F11 is heard inside a note being written, as it was),
 * handing each key to what asked for it, by rank: a dialog first, then an open menu, then a tool in hand (the pen, the
 * Select tool, a region being filled), then the canvas's own shortcuts, then the page's (zen). Every handler of a rank
 * hears the key; one that takes it says so, and the ranks below do not hear it. So Escape leaves zen only when nothing
 * above took it — which was guessed before, from which CSS classes were on the page, by the seventh of seven listeners
 * that each heard every key (spaghetti audit, 2026-12-14).
 */

import { useEffect, useRef } from "react";

export type Rank = "dialog" | "menu" | "tool" | "canvas" | "page";
const RANKS: Rank[] = ["dialog", "menu", "tool", "canvas", "page"];

/** Whether it took the key: true keeps it from the ranks below. */
type Handler = (e: KeyboardEvent) => boolean | void;
const handlers = new Map<Rank, Set<Handler>>(RANKS.map((r) => [r, new Set()]));

/** Keys heard at a rank, for as long as the returned function is not called. */
export function onKey(rank: Rank, f: Handler): () => void {
  handlers.get(rank)!.add(f);
  return () => { handlers.get(rank)!.delete(f); };
}

/** The same, from a component: the handler is always its latest, so it reads what was last drawn. */
export function useKey(rank: Rank, f: Handler, on = true): void {
  const latest = useRef(f);
  latest.current = f;
  useEffect(() => (on ? onKey(rank, (e) => latest.current(e)) : undefined), [rank, on]);
}

/** The key was pressed in somewhere words are written: a field, or a note's editor. */
export const inField = (e: KeyboardEvent, fields = "input, textarea, select, [contenteditable=true], .cm-editor") =>
  Boolean((e.target as HTMLElement | null)?.closest?.(fields));

addEventListener("keydown", (e) => {
  for (const rank of RANKS) {
    let took = false;
    for (const f of [...handlers.get(rank)!]) if (f(e)) took = true;
    if (took) return;
  }
}, true);
