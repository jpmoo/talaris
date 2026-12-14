// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/*
 * The canvas's view: where it is panned to and how far zoomed, kept per canvas on this device, told to the other
 * parts (signals.ts), and the gestures that change it — a wheel or a touchpad's swipe, a pinch, the surface's height.
 * Moved out of CanvasView as it was.
 */

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { viewport } from "../../signals.ts";

export function useViewport(cid: string, wrapRef: RefObject<HTMLDivElement>, locked: boolean, drag: { current: unknown }) {
  // Fill the viewport: measure where the canvas actually starts and take the
  // rest (the CSS calc() is only a first-paint fallback).
  // Which element owns the swipe in progress, and when it was last fed.
  const wheelGesture = useRef<{ el: HTMLElement | null; at: number }>({ el: null, at: 0 });
  const [wrapH, setWrapH] = useState<number | null>(null);
  useEffect(() => {
    const measure = () => {
      const el = wrapRef.current;
      if (!el) return;
      /*
       * Down to the bottom of the window. Measured rather than guessed at,
       * because what sits above a canvas varies: a banner, a title, a toolbar,
       * none of them.
       *
       * The hair off the end is for a window whose own edge is the canvas's:
       * without it the rounded corners are cut off flush against the bottom of
       * the screen. On the desk that hair is one margin too many — the surface
       * already holds the canvas in 22 pixels of padding on all four sides, so
       * subtracting again gave the bottom 34 and the other three 22, which is
       * exactly the uneven gap it looks like.
       */
      const hair = document.documentElement.classList.contains("framed") ? 0 : 12;
      setWrapH(Math.max(460, window.innerHeight - el.getBoundingClientRect().top - hair));
    };
    measure();
    window.addEventListener("resize", measure);
    // Anything above the canvas changing height moves its top edge: a banner
    // finishing loading, a panel being pinned, a title wrapping to two lines.
    // Measuring only on mount left the canvas short by however much arrived late.
    const ro = new ResizeObserver(measure);
    if (wrapRef.current?.parentElement) ro.observe(wrapRef.current.parentElement);
    ro.observe(document.body);
    return () => {
      window.removeEventListener("resize", measure);
      ro.disconnect();
    };
  }, []);

  // ── viewport (persisted locally per canvas) ──
  const VIEW_KEY = `hn.canvas.view.${cid}`;
  const [view, setView] = useState<{ x: number; y: number; z: number }>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(VIEW_KEY) || "");
      if (typeof v?.z === "number") return v;
    } catch {
      /* fresh */
    }
    return { x: 0, y: 0, z: 1 };
  });
  useEffect(() => {
    try {
      localStorage.setItem(VIEW_KEY, JSON.stringify(view));
    } catch {
      /* ignore */
    }
  }, [view, VIEW_KEY]);

  // The view as the other parts read it (signals.ts): the tool strip's drops, the ink, export. Before paint, so
  // nothing reads the one before.
  useLayoutEffect(() => {
    viewport.set({ ...view, wrap: wrapRef.current, locked });
  }, [view, locked]);

  /** Screen → canvas coordinates. */
  const toCanvas = (sx: number, sy: number) => {
    const r = wrapRef.current!.getBoundingClientRect();
    return { x: (sx - r.left - view.x) / view.z, y: (sy - r.top - view.y) / view.z };
  };
  const viewCenter = () => {
    const r = wrapRef.current?.getBoundingClientRect();
    return toCanvas((r?.left ?? 0) + (r?.width ?? 800) / 2, (r?.top ?? 0) + (r?.height ?? 500) / 2);
  };

  // Fully functional updates so rapid wheel events never read a stale zoom
  // (the old closure-over-view version stuttered under fast pinches).
  const zoomBy = (factor: number, sx: number, sy: number) => {
    const rect = wrapRef.current!.getBoundingClientRect();
    const px = sx - rect.left;
    const py = sy - rect.top;
    setView((v) => {
      const z = Math.min(3, Math.max(0.1, v.z * factor));
      return { z, x: px - ((px - v.x) / v.z) * z, y: py - ((py - v.y) / v.z) * z };
    });
  };
  const zoomTo = (nz: number, sx: number, sy: number) => {
    const rect = wrapRef.current!.getBoundingClientRect();
    const px = sx - rect.left;
    const py = sy - rect.top;
    setView((v) => {
      const z = Math.min(3, Math.max(0.1, nz));
      return { z, x: px - ((px - v.x) / v.z) * z, y: py - ((py - v.y) / v.z) * z };
    });
  };

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    // Native listener: React's wheel is passive, and we must preventDefault
    // to stop page scroll / browser zoom. Two-finger swipe pans; pinch
    // (ctrlKey wheel) or ⌘/Ctrl+wheel zooms. Registered once — the handler
    // touches no render state directly.
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        zoomBy(Math.exp(-e.deltaY * 0.014), e.clientX, e.clientY);
        return;
      }
      // One gesture, one target. Whatever a swipe starts on keeps it until the
      // fingers lift: reading down a note and hitting its end used to hand the
      // rest of the same swipe to the canvas, which then slid out from under
      // what you were reading. A pause (no wheel events for a moment) ends the
      // gesture and the next one is free to choose again.
      const GESTURE_GAP_MS = 220;
      const fresh = e.timeStamp - wheelGesture.current.at > GESTURE_GAP_MS;
      wheelGesture.current.at = e.timeStamp;
      if (fresh) {
        // Whatever the pointer is over that can scroll this way owns the swipe.
        // Walk up rather than looking for one known element: an ephemeral note's
        // body IS a textarea, and an imported block's long-text editor scrolls
        // inside itself, so neither shows up as a scrollable .cv-body. Nothing
        // here asks about focus — a wheel doesn't need a caret to scroll.
        let owner: HTMLElement | null = null;
        if (Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
          for (let el = e.target as HTMLElement | null; el && el !== wrapRef.current; el = el.parentElement) {
            if (el.scrollHeight <= el.clientHeight + 1) continue;
            const oy = getComputedStyle(el).overflowY;
            if (oy !== "auto" && oy !== "scroll" && el.tagName !== "TEXTAREA") continue;
            const canDown = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
            const canUp = el.scrollTop > 0;
            if ((e.deltaY > 0 && canDown) || (e.deltaY < 0 && canUp)) {
              owner = el;
              break;
            }
          }
        }
        wheelGesture.current.el = owner;
      }
      // The note scrolls itself (and stops at its end — overscroll-behavior
      // keeps the page out of it too).
      if (wheelGesture.current.el?.isConnected) return;

      // Every direction pans. (Talaria handed a sideways swipe out to its
      // desk; in a Talaris drawer nothing takes it, so the canvas stalled as
      // a swipe turned sideways.)
      e.preventDefault();
      // A touchpad's swipe moved the canvas a little faster than the fingers;
      // three fifths of it reads as holding the paper.
      const PAN = 0.6;
      setView((v) => ({ ...v, x: v.x - e.deltaX * PAN, y: v.y - e.deltaY * PAN }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Two-finger pinch to zoom + pan on touch (the wrap sets touch-action:none,
  // so the browser won't do it for us). A pinch cancels any in-flight
  // single-finger pan (pinchRef).
  const pinchRef = useRef(false);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const dist = (a: Touch, b: Touch) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    const mid = (a: Touch, b: Touch) => ({ x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 });
    let prev: { d: number; m: { x: number; y: number } } | null = null;
    const onStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        pinchRef.current = true;
        drag.current = null; // abandon any pan the first finger began
        prev = { d: dist(e.touches[0]!, e.touches[1]!), m: mid(e.touches[0]!, e.touches[1]!) };
        e.preventDefault();
      }
    };
    const onMove = (e: TouchEvent) => {
      if (e.touches.length !== 2 || !prev) return;
      e.preventDefault();
      const d = dist(e.touches[0]!, e.touches[1]!);
      const m = mid(e.touches[0]!, e.touches[1]!);
      const rect = el.getBoundingClientRect();
      const px = m.x - rect.left;
      const py = m.y - rect.top;
      const ppx = prev.m.x - rect.left;
      const ppy = prev.m.y - rect.top;
      const ratio = prev.d > 0 ? d / prev.d : 1;
      setView((v) => {
        const z = Math.min(3, Math.max(0.1, v.z * ratio));
        // The world point under the previous midpoint stays under the new one
        // (zoom about the pinch) and follows the midpoint's travel (pan).
        const wx = (ppx - v.x) / v.z;
        const wy = (ppy - v.y) / v.z;
        return { z, x: px - wx * z, y: py - wy * z };
      });
      prev = { d, m };
    };
    const onEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        pinchRef.current = false;
        prev = null;
      }
    };
    el.addEventListener("touchstart", onStart, { passive: false });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onEnd);
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { view, setView, wrapH, toCanvas, viewCenter, zoomBy, zoomTo, pinchRef };
}
