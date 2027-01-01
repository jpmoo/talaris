// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/*
 * Scraps: pieces of a canvas saved under a name, and brought in on any (docs/CANVAS-SCRIPT.md, "Scraps"). The core
 * keeps them (its scraps.ts); this is the page's copy of the list, read ahead since a script that makes one by name
 * can't wait, and read again whenever another open canvas saves one.
 */
import type { Clip } from "@talaris/script";
import { ask, saveQuietly, where } from "./api.ts";
import { broughtFrom, clipOf, markFrom, thingsOf } from "./clipboard.ts";

export interface Scrap { id: string; name: string; project: string; canvas: string; clip: Clip; saved: number; projectName: string; canvasTitle: string }

let all: Scrap[] = [];
const readers = new Set<() => void>();
export const subscribeScraps = (f: () => void) => { readers.add(f); return () => { readers.delete(f); }; };
/** Every scrap, by name. */
export const scraps = () => all;
export const fromHere = (s: Scrap) => s.project === where.project && s.canvas === where.canvas;

export async function readScraps(): Promise<void> {
  all = await ask<Scrap[]>("GET", "/scraps").catch(() => all);
  for (const f of readers) f();
}

const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("talaris-scraps") : null;
if (channel) channel.onmessage = () => void readScraps();
async function changed(): Promise<void> {
  channel?.postMessage(1);
  await readScraps();
}

export const scrapNamed = (name: string) => all.find((s) => s.name.toLowerCase() === name.trim().toLowerCase());

/** The selection saved; one of that name already is replaced, and stays the canvas's it was first saved from. */
export async function saveScrap(name: string, selected: string[]): Promise<void> {
  const clip = clipOf(selected);
  if (!clip) throw new Error("Nothing here can be a scrap");
  const was = scrapNamed(name);
  const made = await ask<Scrap>("POST", "/scraps", { name, project: was?.project ?? where.project, canvas: was?.canvas ?? where.canvas, clip });
  // What it was saved from is now one of it, to be changed and saved over in its turn. Nothing to undo.
  markFrom(thingsOf(selected), made);
  saveQuietly();
  await changed();
}

/** What the selection can be saved over: the scrap it was brought in from, if that is still kept. */
export function savesOver(selected: string[]): { name: string; whole: string[]; /** When it was saved again since these were brought in (ms): theirs is the older version. */ newer: number | null } | null {
  const from = broughtFrom(selected);
  const scrap = from && all.find((s) => s.id === from.id);
  return scrap ? { name: scrap.name, whole: from.whole, newer: scrap.saved > from.saved ? scrap.saved : null } : null;
}
export async function renameScrap(id: string, name: string): Promise<void> {
  await ask("PATCH", `/scraps/${id}`, { name });
  await changed();
}
export async function deleteScrap(id: string): Promise<void> {
  await ask("DELETE", `/scraps/${id}`);
  await changed();
}
