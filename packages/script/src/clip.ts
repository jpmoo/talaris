// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/*
 * Some of a canvas, taken out of it whole: items with their looks, attributes and
 * scripts, the connectors between them, and any regions around them. It is what
 * copy and paste carry, what *Duplicate* makes, and what a scrap keeps
 * (docs/CANVAS-SCRIPT.md, "Scraps").
 *
 * Put down, it is new: every item has an id of its own, and nothing ties it to where
 * it came from.
 */
import type { Doc, Obj } from "./world.js";

export interface Clip {
  /** The project it was taken from: its pictures are files there. */
  project: string;
  /** Places from the top left of them all. */
  items: Obj[];
  links: Obj[];
  regions: Obj[];
}

const num = (v: unknown, or = 0) => (typeof v === "number" && Number.isFinite(v) ? v : or);
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** The items and regions of these ids, and what joins them; null when there is nothing that can be copied. */
export function takeClip(doc: Doc, ids: Iterable<string>, project: string): Clip | null {
  const wanted = new Set(ids);
  const regions = (doc.regions ?? []).filter((r) => wanted.has(r.id));
  for (const r of regions) for (const m of (r.members as string[] | undefined) ?? []) wanted.add(m);
  const items: Obj[] = [];
  for (const i of doc.items ?? []) {
    // Ink is drawn on the canvas, not placed on it; a plugin's block is one thing, and is where it is.
    if (!wanted.has(i.id) || i.kind === "ink" || i.blockId) continue;
    const c = copy(i);
    // Which scrap this one was brought in from is this one's, not its copy's.
    delete c["talaris:scrap"];
    // A canvas inside this one is there once: a copy of its card is a link to it.
    if (c.kind === "canvas") c.kind = "canvas-link";
    if (c.kind === "canvas-link") c.project ??= project;
    // A note that stands for a person or an event is that one; its copy is a note. A card only shows what it is of.
    else if (c.kind !== "card") delete c.entity;
    items.push(c);
  }
  if (!items.length) return null;
  const left = Math.min(...items.map((i) => num(i.x))), top = Math.min(...items.map((i) => num(i.y)));
  for (const i of items) { i.x = num(i.x) - left; i.y = num(i.y) - top; }
  const has = new Set([...items.map((i) => i.id), ...regions.map((r) => r.id)]);
  return {
    project,
    items,
    links: (doc.links ?? []).filter((l) => has.has(String(l.from)) && has.has(String(l.to))).map(copy),
    regions: regions.map(({ "talaris:scrap": _from, ...r }) => ({ ...copy(r as Obj), members: ((r.members as string[] | undefined) ?? []).filter((m) => has.has(m)) })),
  };
}

/** How much room it takes. */
export function clipSize(c: Clip): { w: number; h: number } {
  return {
    w: Math.max(0, ...c.items.map((i) => num(i.x) + num(i.w, 200))),
    h: Math.max(0, ...c.items.map((i) => num(i.y) + num(i.h, 120))),
  };
}

/** Put into a document with its top left here, as new things. `newId` is given what each is for: `it`, `ln`, `rg`. */
export function dropClip(doc: Doc, clip: Clip, x: number, y: number, newId: (prefix: string) => string): { items: Obj[]; links: Obj[]; regions: Obj[] } {
  const c = copy(clip);
  const ids = new Map<string, string>();
  for (const i of c.items) ids.set(i.id, newId("it"));
  for (const r of c.regions ?? []) ids.set(r.id, newId("rg"));
  const to = (id: unknown) => ids.get(String(id));
  const items = c.items.map((i) => {
    const out: Obj = { ...i, id: to(i.id)!, x: Math.round(x + num(i.x)), y: Math.round(y + num(i.y)) };
    // A mind map's node says whose it is: the copy of that one, or nobody's when that wasn't copied.
    const mind = i.mind as { parent?: string } | undefined;
    if (mind) {
      const parent = mind.parent ? to(mind.parent) : undefined;
      const { parent: _was, ...rest } = mind;
      out.mind = parent ? { ...rest, parent } : rest;
    }
    return out;
  });
  const links = (c.links ?? []).filter((l) => to(l.from) && to(l.to)).map((l) => ({ ...l, id: newId("ln"), from: to(l.from)!, to: to(l.to)! }));
  const regions = (c.regions ?? []).map((r) => ({ ...r, id: to(r.id)!, members: ((r.members as string[] | undefined) ?? []).map(to).filter((m): m is string => !!m) }));
  doc.items = [...(doc.items ?? []), ...items];
  doc.links = [...(doc.links ?? []), ...links];
  doc.regions = [...(doc.regions ?? []), ...regions];
  return { items, links, regions };
}
