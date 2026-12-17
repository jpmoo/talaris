// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * Gut check (DESIGN, *Health*): how each day went, said by you — a loss, a draw or a win; energy, low to high, in
 * four; mood, bad to good, in four. Set on the day's daily page (its gauges, which never make the page itself), or
 * by Morgan when you tell her; seen day by day in the Health popup's calendar, and by Morgan beside the tracker's
 * days (fitness.ts) for what goes with what.
 *
 * **Kept sealed, and carried** to your other machines by Talaris's own sync (`gut:<day>`), each field on its own,
 * the latest winning — so Morgan's brain on home-server has it, and a day set on the deck is the laptop's too.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BadRequest } from "./errors.js";
import { write as writeRecord, type Rec } from "./records.js";
import { seal, unseal } from "./seal.js";
import { writeAtomic } from "./store.js";
import { DATA_DIR, storeKey } from "./vault.js";

/**
 * outcome: -1 a loss, 0 a draw, 1 a win; energy and mood: 1 (low, bad) to 4 (high, good); effort: the day's demand, 1
 * (light) to 5 (heavy), as the person confirmed or said it over the calendar's guess (scores.ts). Unset: not said.
 */
export interface Gut { outcome?: -1 | 0 | 1; energy?: 1 | 2 | 3 | 4; mood?: 1 | 2 | 3 | 4; effort?: 1 | 2 | 3 | 4 | 5 }
type Kept = Record<string, Gut & { at: number }>;

const FILE = () => join(DATA_DIR, "gut.sealed");
let kept: Kept | null = null;
function load(): Kept {
  if (kept) return kept;
  try { kept = existsSync(FILE()) ? JSON.parse(unseal(storeKey(), readFileSync(FILE())).toString("utf8")) as Kept : {}; } catch { kept = {}; }
  return kept;
}
const save = () => writeAtomic(FILE(), seal(storeKey(), JSON.stringify(load())));

const DAY = /^\d{4}-\d\d-\d\d$/;
const FIELDS = { outcome: [-1, 0, 1], energy: [1, 2, 3, 4], mood: [1, 2, 3, 4], effort: [1, 2, 3, 4, 5] } as const;

/** The days between two (inclusive), each with what was said of it. */
export function gutDays(from: string, to: string): Record<string, Gut> {
  if (!DAY.test(from) || !DAY.test(to)) throw new BadRequest("from and to are days, YYYY-MM-DD");
  const out: Record<string, Gut> = {};
  for (const [day, g] of Object.entries(load())) if (day >= from && day <= to) { const { at: _a, ...rest } = g; if (Object.keys(rest).length) out[day] = rest; }
  return out;
}

/** One day said, a field at a time; null takes one back. Carried to the other machines. */
export function setGut(day: string, patch: { [K in keyof Gut]?: Gut[K] | null }): Gut {
  if (!DAY.test(day)) throw new BadRequest("a day is YYYY-MM-DD");
  const set: Record<string, unknown> = {}, unset: string[] = [];
  for (const [k, allowed] of Object.entries(FIELDS) as [keyof Gut, readonly number[]][]) {
    if (!(k in patch)) continue;
    const v = patch[k];
    if (v === null || v === undefined) { unset.push(k); continue; }
    if (!allowed.includes(Number(v))) throw new BadRequest(`${k} is one of ${allowed.join(", ")}`);
    set[k] = Number(v);
  }
  const all = load(), now = { ...(all[day] ?? {}), ...set, at: Date.now() } as Gut & { at: number };
  for (const k of unset) delete (now as unknown as Record<string, unknown>)[k];
  all[day] = now;
  save();
  writeRecord({ of: `gut:${day}`, ...(Object.keys(set).length ? { set } : {}), ...(unset.length ? { unset } : {}) });
  const { at: _a, ...rest } = now;
  return rest;
}

/** Another machine's say of a day (sync-apply.ts). */
export function applyGut(r: Rec): boolean {
  const day = r.of.slice("gut:".length);
  if (!DAY.test(day)) return false;
  const all = load(), now = { ...(all[day] ?? {}), at: Date.now() } as Record<string, unknown>;
  for (const [k, allowed] of Object.entries(FIELDS)) {
    const v = r.set?.[k];
    if (v !== undefined && (allowed as readonly number[]).includes(Number(v))) now[k] = Number(v);
  }
  for (const k of r.unset ?? []) delete now[k];
  if (r.gone) delete all[day]; else all[day] = now as unknown as Gut & { at: number };
  save();
  return true;
}
