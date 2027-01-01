// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/*
 * What the canvas's parts say to each other inside the page, typed and said once.
 *
 * The canvas (CanvasView) and its tool strip (CanvasTools) are siblings, and neither owns the other. They spoke through
 * the DOM: untyped document events (`talaris-edit-node`, `talaria-drop-text`, …), a flag on the root for the Select
 * tool, the view's pan and zoom regexed back off the layer's `style.transform`, and export clearing the selection by
 * taking classes off nodes (spaghetti audit, 2026-12-14). Now each is a message or a value here.
 */

/** Asked of one part by another, by name. */
export interface Asks {
  /** A note just made: open it for writing, caret in it (CanvasView). By its item's id. */
  "edit-node": { id: string };
  /** A double-click on bare canvas: a note in the strip's shape there (CanvasTools). A screen point. */
  "drop-text": { x: number; y: number };
  /** The canvas's own menu: "Bring in…" at a screen point (CanvasTools). */
  "bring-in": { x: number; y: number };
  /** The canvas's own menu: "Paste picture" at a screen point (CanvasTools). */
  "paste-picture": { x: number; y: number };
  /** Items just put down: selected (CanvasView). By their items' ids. */
  "select": { ids: string[] };
  /** "Scraps…" at a screen point, and "Save as scrap…" with what it was asked of (CanvasTools). */
  "scraps": { x: number; y: number };
  "save-scrap": { x: number; y: number; selected: string[] };
  /** "Update existing scrap": the scrap these were brought in from, by its name (CanvasTools). */
  "save-over": { x: number; y: number; name: string; selected: string[] };
}

const hearers = new Map<keyof Asks, Set<(m: never) => void>>();

/** Something asked of whichever part hears it. */
export function signal<K extends keyof Asks>(name: K, m: Asks[K]): void {
  for (const f of hearers.get(name) ?? []) (f as (m: Asks[K]) => void)(m);
}

/** One kind of ask heard: `f` with each, for as long as the returned function is not called. */
export function onSignal<K extends keyof Asks>(name: K, f: (m: Asks[K]) => void): () => void {
  let set = hearers.get(name);
  if (!set) hearers.set(name, (set = new Set()));
  set.add(f as (m: never) => void);
  return () => { set.delete(f as (m: never) => void); };
}

/** A value one part keeps and others read, told as it changes: for `useSyncExternalStore`, or read at a moment. */
function value<T>(first: T) {
  let now = first;
  const readers = new Set<() => void>();
  return {
    get: () => now,
    set(next: T) {
      if (Object.is(next, now)) return;
      now = next;
      for (const f of readers) f();
    },
    subscribe(f: () => void) { readers.add(f); return () => { readers.delete(f); }; },
  };
}

/** The view's pan and zoom, the surface it is drawn in, and whether the canvas is locked: kept by CanvasView. */
export const viewport = value<{ x: number; y: number; z: number; wrap: HTMLElement | null; locked: boolean }>(
  { x: 0, y: 0, z: 1, wrap: null, locked: false },
);

/** A point on the screen, on the canvas — and the zoom it is at. */
export function onCanvas(clientX: number, clientY: number): { x: number; y: number; z: number } {
  const v = viewport.get();
  const box = v.wrap?.getBoundingClientRect();
  return { x: (clientX - (box?.left ?? 0) - v.x) / v.z, y: (clientY - (box?.top ?? 0) - v.y) / v.z, z: v.z };
}

/** The Select tool armed (CanvasTools): a press on bare canvas sweeps a selection rather than panning. */
export const selectArmed = value(false);

/** A picture of the canvas being taken (export.ts): the selection is not drawn, being a moment and not the drawing. */
export const photographing = value(false);
