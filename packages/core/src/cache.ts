// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/**
 * Something read again only after a while, or when it is known to have changed: one way of saying so, where each
 * module had its own timestamp and its own idea of when to forget (spaghetti audit, 2026-12-14). A leaf.
 */

export interface Cache<T> {
  get(): T;
  /** Changed: read again next time. */
  clear(): void;
}

/** `read`, answered again for `ms` after it was last read. */
export function cache<T>(ms: number, read: () => T): Cache<T> {
  let held: { at: number; value: T } | null = null;
  return {
    get() {
      if (held && Date.now() - held.at < ms) return held.value;
      held = { at: Date.now(), value: read() };
      return held.value;
    },
    clear() { held = null; },
  };
}

export interface CacheBy<T> {
  get(key: string): T;
  clear(key?: string): void;
}

/** The same, one per key; the oldest let go past `most`. */
export function cacheBy<T>(ms: number, read: (key: string) => T, most = 100): CacheBy<T> {
  const held = new Map<string, { at: number; value: T }>();
  return {
    get(key) {
      const had = held.get(key);
      if (had && Date.now() - had.at < ms) return had.value;
      const value = read(key);
      held.delete(key);
      held.set(key, { at: Date.now(), value });
      if (held.size > most) held.delete(held.keys().next().value!);
      return value;
    },
    clear(key) { if (key === undefined) held.clear(); else held.delete(key); },
  };
}
