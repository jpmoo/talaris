// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The canvas's ink, drawn (ink.ts): an SVG the size of the edges' (CanvasView,
// `.cv-svg`), inside the panned and zoomed layer, above the cards — ink is
// written over things. It takes no pointer itself; while an ink tool is chosen
// it hears the canvas's presses first (capture), takes the pen's and the
// mouse's, and leaves a finger's to the canvas, which pans and zooms with it —
// or, pen only, takes one touch's and leaves two (touchpen.ts).

import { useEffect, useReducer, useRef } from "react";
import { inkOf } from "../api.ts";
import { onCanvas } from "../signals.ts";
import { inField, useKey } from "../keys.ts";
import { begin, cancel, centerline, end, erasingByEnd, extend, inkState, onInk, outline, paint, setInk } from "../ink.ts";
import { TouchPen } from "../touchpen.ts";

export function InkLayer({ span }: { span: number }) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const svg = useRef<SVGSVGElement | null>(null);
  useEffect(() => onInk(redraw), []);

  // The pen's presses, while an ink tool is chosen: heard before the canvas's own handlers (capture), and kept from
  // them, so drawing neither pans nor sweeps a selection. A finger's go on to the canvas.
  useEffect(() => {
    const wrap = svg.current?.closest(".cv-wrap") as HTMLElement | null;
    if (!wrap) return;
    let drawing: number | null = null;
    // The pen near (hovering or drawing — as the pointer, since Talaris takes the pen as one; and a mouse alike):
    // while it is, and a moment after, a finger on the canvas is ignored outright — a hand resting on the screen
    // neither pans, taps nor pinches. With the pen away, fingers pan and zoom as ever.
    let penNear = 0;
    const PEN_NEAR_MS = 900;
    const near = () => inkState().on && performance.now() - penNear < PEN_NEAR_MS;
    const hovered = (e: PointerEvent) => { if (e.pointerType !== "touch") penNear = performance.now(); };
    // Pen only: the touches, and the samples of one not yet known for a line.
    const pen = new TouchPen();
    let waiting: PointerEvent[] = [];
    const byTouch = () => inkState().on && inkState().touch;
    const samplesOf = (e: PointerEvent) => {
      const all = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [];
      return all.length ? all : [e];
    };
    const touched = (e: PointerEvent) => {
      const kind = e.type === "pointerdown" ? "down" : e.type === "pointermove" ? "move" : "up";
      if (kind === "down" && theirs(e)) return;
      const fate = kind === "down" ? pen.down(e.pointerId, e.clientX, e.clientY, e.timeStamp, e.isPrimary)
        : kind === "move" ? pen.move(e.pointerId, e.clientX, e.clientY) : pen.up(e.pointerId, e.timeStamp);
      if (fate === "canvas") { waiting = []; return; }
      e.preventDefault();
      e.stopPropagation();
      const draw = (s: PointerEvent) => { const { p, z } = point(s); extend(p, z); };
      const start = () => {
        const { p, z } = point(waiting[0]!);
        begin(p, z);
        waiting.slice(1).forEach(draw);
        waiting = [];
      };
      if (fate === "hold") {
        if (kind === "down") {
          waiting = [];
          try { wrap.setPointerCapture(e.pointerId); } catch { /* gone already */ }
        }
        waiting.push(...(kind === "down" ? [e] : samplesOf(e)));
      } else if (fate === "begin") { waiting.push(...samplesOf(e)); start(); }
      else if (fate === "draw") samplesOf(e).forEach(draw);
      else if (fate === "end") end();
      // Taken away by the system (a swipe from the edge), not lifted: no dot.
      else if (fate === "dot" && e.type === "pointerup") { start(); end(); }
    };
    // Over the canvas's own controls (a card's menu, a field): theirs.
    const theirs = (e: Event) => !!(e.target as HTMLElement).closest("input, textarea, [contenteditable=true], .menu, .ctx-menu, button, .cv-minimap");
    const palm = (e: Event) => {
      if (byTouch()) {
        // A line's, or one that may be: kept from the canvas's pinch, and from the browser's click after it.
        if (!(e instanceof PointerEvent) && pen.mine) { e.preventDefault(); e.stopPropagation(); }
        return;
      }
      const touch = e instanceof PointerEvent ? e.pointerType === "touch" : true;
      if (touch && near()) { e.preventDefault(); e.stopPropagation(); }
    };
    // The last pressure the pen gave: a pen lifting says none for its last samples, and taken as the middle they ended
    // a light stroke in a blob. One that never says any is drawn at the middle throughout.
    let pressed = 0.5;
    const point = (e: PointerEvent) => {
      // Where it is on the canvas, and the zoom: from the view as the canvas keeps it (signals.ts).
      const c = onCanvas(e.clientX, e.clientY);
      // A mouse says no pressure (0, or 0.5 while pressed): drawn at the middle.
      const pr = e.pointerType === "pen" ? (pressed = e.pressure || pressed) : 0.5;
      return { p: [c.x, c.y, pr] as [number, number, number], z: c.z };
    };
    const down = (e: PointerEvent) => {
      if (e.pointerType === "touch") { if (byTouch()) touched(e); else palm(e); return; }
      penNear = performance.now();
      // With the pen's eraser end, ink is erased whether or not a pen tool is chosen.
      if ((!inkState().on && !erasingByEnd()) || e.button !== 0) return;
      if (theirs(e)) return;
      e.preventDefault();
      e.stopPropagation();
      drawing = e.pointerId;
      try { wrap.setPointerCapture(e.pointerId); } catch { /* gone already */ }
      pressed = 0.5;
      const { p, z } = point(e);
      begin(p, z);
    };
    const move = (e: PointerEvent) => {
      hovered(e);
      if (e.pointerType === "touch") { if (byTouch()) touched(e); else palm(e); return; }
      if (drawing !== e.pointerId) return;
      e.preventDefault();
      e.stopPropagation();
      // Every sample the pen gave since the last frame, not only the last: a quick stroke stays smooth.
      for (const s of samplesOf(e)) {
        const { p, z } = point(s);
        extend(p, z);
      }
    };
    const up = (e: PointerEvent) => {
      if (e.pointerType === "touch" && byTouch()) { touched(e); return; }
      if (drawing !== e.pointerId) return;
      e.preventDefault();
      e.stopPropagation();
      drawing = null;
      end();
    };
    const lost = (e: PointerEvent) => {
      if (e.pointerType === "touch" && byTouch()) { touched(e); return; }
      if (drawing !== e.pointerId) return;
      drawing = null;
      end();
    };
    wrap.addEventListener("pointerdown", down, true);
    // The canvas pinches and pans with touch events of its own (CanvasView): kept from them too while the pen is near.
    wrap.addEventListener("touchstart", palm, { capture: true, passive: false });
    wrap.addEventListener("touchmove", palm, { capture: true, passive: false });
    wrap.addEventListener("pointermove", move, true);
    wrap.addEventListener("pointerup", up, true);
    wrap.addEventListener("pointercancel", lost, true);
    // Switched off, or the pen put down, by a touch still down: forgotten.
    const off = onInk(() => { if (!byTouch() && pen.mine) { pen.clear(); waiting = []; } });
    return () => {
      off();
      wrap.removeEventListener("pointerdown", down, true);
      wrap.removeEventListener("touchstart", palm, true);
      wrap.removeEventListener("touchmove", palm, true);
      wrap.removeEventListener("pointermove", move, true);
      wrap.removeEventListener("pointerup", up, true);
      wrap.removeEventListener("pointercancel", lost, true);
    };
  }, []);

  // Escape puts the pen down — a tool in hand (keys.ts). Ctrl+Z is the canvas's own (CanvasView): ink's steps are
  // the canvas's.
  useKey("tool", (e) => {
    if (e.key !== "Escape" || !inkState().on || inField(e, "input, textarea, [contenteditable=true]")) return;
    cancel();
    setInk(false);
    return true;
  });

  const strokes = inkOf();
  const live = inkState().live;
  // Highlighters first, the pen's over them.
  const order = [...strokes].sort((a, b) => Number(b.tool === "highlighter") - Number(a.tool === "highlighter"));
  return (
    <svg
      ref={svg}
      className="cv-ink"
      width={span}
      height={span}
      viewBox={`${-span / 2} ${-span / 2} ${span} ${span}`}
      style={{ left: -span / 2, top: -span / 2 }}
    >
      {order.map((s) =>
        s.tool === "highlighter" ? (
          <path key={s.id} transform={`translate(${s.x} ${s.y})`} d={centerline(s.points)} style={{ fill: "none", stroke: paint(s.color) }}
            strokeWidth={s.width} strokeLinecap="round" strokeLinejoin="round" opacity={0.35} />
        ) : (
          <path key={s.id} transform={`translate(${s.x} ${s.y})`} d={outline(s.points, s.width)} style={{ fill: paint(s.color) }} />
        ),
      )}
      {live && (live.tool === "highlighter" ? (
        <path d={centerline(live.points)} style={{ fill: "none", stroke: paint(live.color) }} strokeWidth={live.width}
          strokeLinecap="round" strokeLinejoin="round" opacity={0.35} />
      ) : (
        <path d={outline(live.points, live.width)} style={{ fill: paint(live.color) }} />
      ))}
    </svg>
  );
}
