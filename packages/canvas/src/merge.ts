// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/*
 * Two changes to one canvas, made apart: what this page changed since the core last kept its document, laid over what
 * the core has now (Morgan's edit, another machine's). Used when a save is refused as stale (api.ts): the newer document
 * is taken, and this page's changes kept where they do not meet another's.
 *
 * By id, for the items, links and regions — a thing changed here and left alone there is changed; one changed both
 * places is as the core has it; one made here is added, one taken off here is taken off unless it was changed there.
 * Any other key, likewise. Pure, so it is tested (merge.test.ts).
 */

import type { CanvasDocument } from "./document.ts";

type Doc = CanvasDocument;
type Keyed = { id: string };
const LISTS = ["items", "links", "regions"] as const;
const REV = "talaris:rev";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function list<T extends Keyed>(base: T[], mine: T[], theirs: T[]): T[] {
  const was = new Map(base.map((x) => [x.id, x]));
  const now = new Map(mine.map((x) => [x.id, x]));
  const out = theirs.map((t) => {
    const b = was.get(t.id), m = now.get(t.id);
    // Changed here, and as it was there: this page's.
    return b && m && !same(m, b) && same(t, b) ? m : t;
  }).filter((t) => {
    const b = was.get(t.id);
    // Taken off here, and as it was there: off.
    return !(b && !now.has(t.id) && same(t, b));
  });
  const there = new Set(theirs.map((t) => t.id));
  // Made here (in neither the kept document nor the newer one): added, in the order it was made.
  for (const m of mine) if (!was.has(m.id) && !there.has(m.id)) out.push(m);
  return out;
}

/** `mine` (this page's document) over `theirs` (the core's now), both from `base` (the one the core last kept from here). */
export function rebase(base: Doc, mine: Doc, theirs: Doc): Doc {
  const out: Record<string, unknown> = { ...theirs };
  for (const key of new Set([...Object.keys(base), ...Object.keys(mine)])) {
    if ((LISTS as readonly string[]).includes(key) || key === REV) continue;
    if (same(mine[key], base[key]) || !same(theirs[key], base[key])) continue;
    if (key in mine) out[key] = mine[key];
    else delete out[key];
  }
  for (const key of LISTS) {
    out[key] = list((base[key] ?? []) as Keyed[], (mine[key] ?? []) as Keyed[], (theirs[key] ?? []) as Keyed[]);
  }
  return out as Doc;
}
