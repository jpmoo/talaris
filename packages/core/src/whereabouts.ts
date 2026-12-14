// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/**
 * Where the machine is, as the desktop last said (location.py): rounded to about a kilometer, held in memory only,
 * for whatever asks the core (Morgan's `where`, the weather). Lived in server.ts (spaghetti audit, 2026-12-14).
 */

interface Whereabouts { lat: number; lon: number; accuracy?: number; name?: string; zone?: string; weather?: Record<string, unknown> }
let whereabouts: (Whereabouts & { at: string }) | null = null;

/** Said by the desktop; anything without a place, none. */
export function setWhereabouts(b: Partial<Whereabouts> | null): void {
  whereabouts = b && typeof b.lat === "number" && typeof b.lon === "number"
    ? { lat: Math.round(b.lat * 100) / 100, lon: Math.round(b.lon * 100) / 100, accuracy: Number(b.accuracy) || 0,
      ...(typeof b.name === "string" && b.name ? { name: b.name.slice(0, 120) } : {}),
      ...(typeof b.zone === "string" ? { zone: b.zone } : {}), ...(b.weather && typeof b.weather === "object" ? { weather: b.weather } : {}), at: new Date().toISOString() }
    : null;
}

export const getWhereabouts = () => whereabouts;
