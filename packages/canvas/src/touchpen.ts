// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Pen only (ink.ts, `touch`): a pen the screen takes for a finger, drawing as one that says what it is does.
//
// Such a pen (a powered tip on a screen with no digitizer: the Chuwi's) comes as a touch, and nothing tells it from a
// fingertip: the Chuwi's screen gives every touch the same size (measured 2026-12-31). So one touch draws, whatever it
// is; two are the canvas's, to pan and zoom. **It stays with the first**: once a line is being drawn, whatever else
// lands is ignored until it lifts. A resting hand is another matter: that screen, told a palm is on it, reports
// nothing at all, the pen's writing with it, which nothing here can undo.

/** Moved this far (screen px), a touch is a line; until then a second finger makes the two a pinch, and nothing is drawn. */
export const DRAWS_PX = 6;
/** Down for less than this and not moved: the edge of a hand, brushing. A pen's dot was never so short (50 ms and up). */
export const BRUSH_MS = 45;

/** What becomes of a touch: held till it is known, begun, drawn on, ended, a dot; the canvas's; or nobody's. */
export type Fate = "hold" | "begin" | "draw" | "end" | "dot" | "canvas" | "ignore";

export class TouchPen {
  private down_ = new Set<number>();
  private held: { id: number; x: number; y: number; at: number } | null = null;
  private drawing: number | null = null;
  /** Two are down, or were: the canvas's until all have lifted. */
  private pinching = false;

  /** Whether the touches now down are kept from the canvas. */
  get mine(): boolean { return this.held !== null || this.drawing !== null; }

  /** `first`: no other touch is down (a lift not heard of is forgotten then). */
  down(id: number, x: number, y: number, at: number, first: boolean): Fate {
    if (first) this.clear();
    this.down_.add(id);
    if (this.drawing !== null) return "ignore";
    if (this.held || this.down_.size > 1) {
      this.held = null;
      this.pinching = true;
    }
    if (this.pinching) return "canvas";
    this.held = { id, x, y, at };
    return "hold";
  }
  move(id: number, x: number, y: number): Fate {
    if (this.drawing !== null) return id === this.drawing ? "draw" : "ignore";
    if (this.held?.id !== id) return "canvas";
    if (Math.hypot(x - this.held.x, y - this.held.y) < DRAWS_PX) return "hold";
    this.held = null;
    this.drawing = id;
    return "begin";
  }
  up(id: number, at: number): Fate {
    this.down_.delete(id);
    if (!this.down_.size) this.pinching = false;
    if (this.drawing !== null) {
      if (id !== this.drawing) return "ignore";
      this.drawing = null;
      return "end";
    }
    if (this.held?.id !== id) return "canvas";
    const brush = at - this.held.at < BRUSH_MS;
    this.held = null;
    return brush ? "ignore" : "dot";
  }
  clear() {
    this.down_.clear();
    this.held = null;
    this.drawing = null;
    this.pinching = false;
  }
}
