// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// A finger or a pen held still is a right-click, on the canvas as in every other page (surfaces/ui/kit.js, where
// the reasons are written out): a card's menu, the canvas's own. Safari on an iPad or an iPhone only — Chromium does
// it itself. Not while drawing: a pen held still there is ink (ink.ts).

import { inkState } from "./ink.ts";

const LONG_PRESS_MS = 500;

export function longPressIsRightClick(): void {
  const ua = navigator.userAgent;
  if (!(/AppleWebKit/.test(ua) && !/Chrome|Chromium|Android/.test(ua) && navigator.maxTouchPoints > 0)) return;
  let press: { x: number; y: number; id: number; timer: number } | null = null;
  const forget = () => { if (press) clearTimeout(press.timer); press = null; };
  addEventListener("pointerdown", (e) => {
    forget();
    if (e.pointerType === "mouse" || !e.isPrimary || inkState().on) return;
    const t = e.target;
    if (!(t instanceof Element) || t.closest("input, textarea, select, [contenteditable=''], [contenteditable=true]")) return;
    const x = e.clientX, y = e.clientY, id = e.pointerId;
    press = { x, y, id, timer: window.setTimeout(() => {
      press = null;
      const menu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, screenX: e.screenX, screenY: e.screenY, button: 2, buttons: 2 });
      // What is under the finger now: a card pressed is drawn again (selected, opened), and what was pressed then may
      // be gone from the page, its menu with it (2026-12-09).
      const under = document.elementFromPoint(x, y);
      (under && under !== document.documentElement ? under : t).dispatchEvent(menu);
      if (!menu.defaultPrevented) return;
      // What the hold began (a card's drag, a pan): let go, as a lift would.
      t.dispatchEvent(new PointerEvent("pointerup", { pointerId: id, bubbles: true, clientX: x, clientY: y, pointerType: e.pointerType }));
      try { getSelection()?.removeAllRanges(); } catch { /* none */ }
      // The lift of this finger is no tap; the next press (on the menu, say) is one.
      const swallow = (c: Event) => { c.stopPropagation(); c.preventDefault(); };
      const done = () => { removeEventListener("click", swallow, true); removeEventListener("pointerdown", done, true); };
      addEventListener("click", swallow, true);
      addEventListener("pointerdown", done, true);
      setTimeout(done, 1500);
    }, LONG_PRESS_MS) };
  }, true);
  addEventListener("pointermove", (e) => {
    if (press && e.pointerId === press.id && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8) forget();
  }, true);
  addEventListener("pointerup", (e) => { if (e.isTrusted) forget(); }, true);
  addEventListener("scroll", forget, true);
}
