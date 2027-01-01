// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * Scraps: pieces of a canvas kept under a name, to bring in on any canvas (docs/CANVAS-SCRIPT.md, "Scraps"). Each is a
 * copy, taken with its looks, attributes and scripts (`clip`, as packages/script's clip.ts makes it); what is made from
 * one is a copy too, so changing either changes nothing else. Each remembers the canvas it was saved from, so they can
 * be looked through "from this canvas".
 *
 * Kept sealed, since they hold a canvas's words, and carried to the other machines by sync (`scrap:<id>`): a scrap whole,
 * the latest said winning. One deleted is kept as its deletion, so an older save arriving late doesn't bring it back.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readCanvas } from "./canvases.js";
import { BadRequest, NotFound } from "./errors.js";
import { findProject } from "./projects.js";
import { write as writeRecord, type Rec } from "./records.js";
import { seal, unseal } from "./seal.js";
import { newId, writeAtomic } from "./store.js";
import { DATA_DIR, storeKey } from "./vault.js";

interface Clip { project: string; items: { id: string }[]; links: unknown[]; regions: unknown[] }
interface Scrap { name: string; project: string; canvas: string; clip: Clip }
export interface ScrapListed extends Scrap { id: string; /** When last saved (ms). */ saved: number; projectName: string; canvasTitle: string }

const MOST_ITEMS = 500, MOST_BYTES = 2_000_000, LONGEST_NAME = 120;
const ID = /^[A-Za-z0-9_-]{3,60}$/;
const FILE = () => join(DATA_DIR, "scraps.sealed");
let kept: Record<string, { is: Scrap | null; t: number }> | null = null;
function load(): NonNullable<typeof kept> {
  // A file that is there and can't be read is said, not taken for none: the next save would write over every scrap.
  kept ??= existsSync(FILE()) ? JSON.parse(unseal(storeKey(), readFileSync(FILE())).toString("utf8")) as NonNullable<typeof kept> : {};
  return kept;
}
const save = () => writeAtomic(FILE(), seal(storeKey(), JSON.stringify(load())));

const isName = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0 && v.trim().length <= LONGEST_NAME;
function isScrap(v: unknown): v is Scrap {
  const s = v as Scrap, c = s?.clip;
  return !!s && typeof s === "object" && isName(s.name) && typeof s.project === "string" && typeof s.canvas === "string"
    && !!c && typeof c.project === "string" && Array.isArray(c.items) && c.items.length > 0 && c.items.length <= MOST_ITEMS
    && c.items.every((i) => !!i && typeof i === "object" && typeof i.id === "string")
    && Array.isArray(c.links) && Array.isArray(c.regions) && JSON.stringify(c).length <= MOST_BYTES;
}

/** Where it was saved from, by name now; "" for a canvas or project no longer there. */
function placed(id: string, s: Scrap, t: number): ScrapListed {
  let projectName = "", canvasTitle = "";
  try { projectName = findProject(s.project).name; canvasTitle = readCanvas(s.project, s.canvas).title; } catch { /* gone since */ }
  return { ...s, id, saved: t, projectName, canvasTitle };
}

/** Every scrap, by name. */
export function listScraps(): ScrapListed[] {
  return Object.entries(load()).filter(([, k]) => k.is).map(([id, k]) => placed(id, k.is!, k.t)).sort((a, b) => a.name.localeCompare(b.name));
}

function put(id: string, is: Scrap | null): void {
  const k = load();
  // Never before what it replaces, whatever the clock here says.
  const t = Math.max(Date.now(), (k[id]?.t ?? 0) + 1);
  k[id] = { is, t };
  save();
  writeRecord({ of: `scrap:${id}`, set: { scrap: is, t } });
}
function have(id: string): Scrap {
  const s = Object.hasOwn(load(), id) ? load()[id]!.is : null;
  if (!s) throw new NotFound(`no such scrap: ${id}`);
  return s;
}

/** Saved under a name. One of that name already is replaced, which the page has asked about. */
export function saveScrap(b: Partial<Scrap>): ScrapListed {
  const s = { name: typeof b.name === "string" ? b.name.trim() : "", project: b.project, canvas: b.canvas, clip: b.clip } as Scrap;
  if (!isName(s.name)) throw new BadRequest(`a scrap has a name, up to ${LONGEST_NAME} letters`);
  if (!isScrap(s)) throw new BadRequest(`a scrap is { name, project, canvas, clip: { project, items, links, regions } }, up to ${MOST_ITEMS} items`);
  const same = listScraps().find((x) => x.name.toLowerCase() === s.name.toLowerCase());
  const id = same?.id ?? newId("sc");
  put(id, s);
  return placed(id, s, load()[id]!.t);
}

export function renameScrap(id: string, name: unknown): ScrapListed {
  const s = have(id);
  if (!isName(name)) throw new BadRequest(`a scrap has a name, up to ${LONGEST_NAME} letters`);
  if (listScraps().some((x) => x.id !== id && x.name.toLowerCase() === name.trim().toLowerCase())) throw new BadRequest(`there is a scrap called "${name.trim()}" already`);
  put(id, { ...s, name: name.trim() });
  return placed(id, load()[id]!.is!, load()[id]!.t);
}

export function deleteScrap(id: string): { ok: true } {
  have(id);
  put(id, null);
  return { ok: true };
}

/** Another machine's (sync-apply.ts). */
export function applyScrap(r: Rec): boolean {
  const id = r.of.slice("scrap:".length), is = r.set?.scrap, t = r.set?.t;
  if (!ID.test(id) || typeof t !== "number" || !Number.isFinite(t) || !(is === null || isScrap(is))) return false;
  const k = load();
  if (Object.hasOwn(k, id) && k[id]!.t >= t) return false;
  k[id] = { is, t };
  save();
  return true;
}
