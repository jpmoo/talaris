// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/*
 * Light or dark inside the canvas, decided here and nowhere else.
 *
 * The desktop's mode is told by the drawer round the frame (protocol.ts, `mode`); the canvas may have one of its own,
 * chosen on its toolbar and kept on this device (each browser, each machine) for every canvas. Its own wins while
 * there is one; chosen back to the desktop's, it follows the desktop again. Before this the drawer wrote the frame's
 * `data-mode` itself, the canvas read the drawer's back out of its document, and a MutationObserver undid the drawer's
 * write whenever the canvas had a mode of its own — five places deciding one thing (spaghetti audit, 2026-12-14).
 */

import { repaint } from "./ink.ts";
import { hearDrawer } from "./protocol.ts";

export type Mode = "light" | "dark";
const OWN = "talaris-canvas-mode";
const isMode = (v: unknown): v is Mode => v === "light" || v === "dark";

let desk: Mode = "dark";
let own: Mode | null = (() => {
  try { const v = localStorage.getItem(OWN); return isMode(v) ? v : null; } catch { return null; }
})();
const listeners = new Set<() => void>();

/** The mode the canvas is in now. */
export const modeNow = (): Mode => own ?? desk;
/** Told as it changes (the toolbar's button). */
export function onMode(f: () => void): () => void { listeners.add(f); return () => { listeners.delete(f); }; }

function apply() {
  const now = modeNow();
  if (document.documentElement.dataset.mode === now) return;
  document.documentElement.dataset.mode = now;
  // "text" ink follows the colors under it.
  repaint();
  for (const f of listeners) f();
}

/** The other mode, for this canvas: its own, or the desktop's again if that is what it comes to. */
export function flipMode() {
  const next: Mode = modeNow() === "light" ? "dark" : "light";
  own = next === desk ? null : next;
  try { if (own) localStorage.setItem(OWN, own); else localStorage.removeItem(OWN); } catch { /* private */ }
  apply();
}

hearDrawer("mode", (m) => {
  if (!isMode(m.mode)) return;
  desk = m.mode;
  apply();
});
apply();
