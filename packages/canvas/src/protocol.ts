// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * What the canvas and the drawer it sits in (surfaces/ui/drawer.js) say to each other, said once: every message is
 * `{talaris: <name>, ...}`, typed here, sent with `tellDrawer` and heard with `hearDrawer`. The drawer's side is the
 * table `fromCanvas` / `tellCanvas` in drawer.js; a message added here goes there too.
 *
 * Before this the shapes lived only where each was sent and where it was heard, in three key styles (`talaris: "x"`,
 * `talarisX: true`, `talaria: "x"`), and one asked a question nothing answered (spaghetti audit, 2026-12-14).
 */

/** From the canvas, to the drawer. */
export type ToDrawer =
  | { talaris: "zen"; leave?: boolean }
  | { talaris: "open-entity"; id: string }
  | { talaris: "peek"; id: string }
  | { talaris: "open-canvas"; canvas: string; project?: string }
  | { talaris: "open-url"; url: string }
  | { talaris: "status"; text: string }
  /** A canvas script's `notify` and `play sound` (scripts.ts): the drawer has the bridge. */
  | { talaris: "notify"; text: string }
  | { talaris: "sound"; sound: string }
  | { talaris: "exported"; path: string; folder: string }
  | { talaris: "this-canvas"; act: string; x: number; y: number };

/** From the drawer, to the canvas. */
export type ToCanvas =
  | { talaris: "mode"; mode: "light" | "dark" }
  | { talaris: "zen-state"; on: boolean }
  | { talaris: "pen-end"; end: string }
  | { talaris: "find" }
  | { talaris: "pictures" };

/** Whether there is a drawer: a canvas opened on its own (the web, a tab) has none, and says nothing. */
export const inDrawer = () => window.parent !== window;

/** A message to the drawer. Only its frame hears it (same page, a frame of it). */
export function tellDrawer(m: ToDrawer): void {
  if (inDrawer()) window.parent.postMessage(m, "*");
}

type Named<N extends ToCanvas["talaris"]> = Extract<ToCanvas, { talaris: N }>;

/**
 * One message from the drawer, heard: `f` with it, for as long as the returned function is not called. Only the
 * drawer's — a message from any other window is not this protocol's.
 */
export function hearDrawer<N extends ToCanvas["talaris"]>(name: N, f: (m: Named<N>) => void): () => void {
  const heard = (e: MessageEvent) => {
    if (e.source !== window.parent || !e.data || e.data.talaris !== name) return;
    f(e.data as Named<N>);
  };
  addEventListener("message", heard);
  return () => removeEventListener("message", heard);
}
