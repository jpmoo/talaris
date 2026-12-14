// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/**
 * The Library's catalog of pages and canvases, as you arranged it: which are starred, and the order you dragged each
 * list into. Kept in the synced settings (sync-apply.ts's prefs). Lived in server.ts (spaghetti audit, 2026-12-14).
 */

import { prefs, setPrefs } from "./sync-apply.js";

export function setCatalog(b: { starred?: unknown; order?: unknown }): void {
  const set: Record<string, unknown> = {};
  if (Array.isArray(b.starred)) set["catalog.starred"] = [...new Set(b.starred.filter((k): k is string => typeof k === "string"))];
  if (b.order && typeof b.order === "object") {
    const was = prefs()["catalog.order"];
    const order: Record<string, string[]> = { ...((was && typeof was === "object") ? was as Record<string, string[]> : {}) };
    for (const [k, v] of Object.entries(b.order)) if (Array.isArray(v)) order[k] = v.filter((x): x is string => typeof x === "string"); else delete order[k];
    set["catalog.order"] = order;
  }
  if (Object.keys(set).length) setPrefs(set, []);
}
