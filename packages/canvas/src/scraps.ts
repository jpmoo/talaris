// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/*
 * Scraps: pieces of a canvas saved under a name, and brought in on any (docs/CANVAS-SCRIPT.md, "Scraps"). The core
 * keeps them (its scraps.ts); this is the page's copy of the list, read ahead since a script that makes one by name
 * can't wait, and read again whenever another open canvas saves one.
 */
import type { Clip } from "@talaris/script";
import { ask, where } from "./api.ts";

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

/** Saved from this canvas; one of that name already is replaced. */
export async function saveScrap(name: string, clip: Clip): Promise<void> {
  await ask("POST", "/scraps", { name, project: where.project, canvas: where.canvas, clip });
  await changed();
}
export async function renameScrap(id: string, name: string): Promise<void> {
  await ask("PATCH", `/scraps/${id}`, { name });
  await changed();
}
export async function deleteScrap(id: string): Promise<void> {
  await ask("DELETE", `/scraps/${id}`);
  await changed();
}
