// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/*
 * Lining things up while they are dragged or resized: to a neighbor's edges and centers, to the gaps a row already
 * uses, and last to the grid — and the guides and measures drawn as proof. Moved out of CanvasView as it was; the
 * zoom and whether the grid is showing are handed in.
 */

import { useState } from "react";
import { MIN_H, MIN_W, type Rect } from "./model.ts";

export interface Guide {
  axis: "v" | "h";
  at: number;
  from: number;
  to: number;
}

export interface Spacing {
  axis: "v" | "h";
  /** The cross-axis line the measure is drawn along. */
  at: number;
  from: number;
  to: number;
  gap: number;
}

export function useSnap(z: number, grid: boolean) {
  /**
   * Alignment while dragging or resizing: a node's edges and centers look for
   * the same lines on its neighbors, and snap to them when they're within a
   * few pixels ON SCREEN — the tolerance is divided by the zoom, so it feels the
   * same close up as far out. Every line that actually matched is drawn, so what
   * you see is what the node lined up with, not a guess at it.
   *
   * Hold Alt to place something freely.
   */
  const SNAP_PX = 6;
  const [guides, setGuides] = useState<Guide[]>([]);
  const xLines = (r: Rect) => [r.x, r.x + r.w / 2, r.x + r.w];
  const yLines = (r: Rect) => [r.y, r.y + r.h / 2, r.y + r.h];

  /** The lines `r` now shares with its neighbors, for drawing. */
  const guidesFor = (r: Rect, others: Rect[]): Guide[] => {
    const out: Guide[] = [];
    const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
    for (const o of others) {
      for (const a of xLines(r)) {
        for (const b of xLines(o)) {
          if (near(a, b)) {
            out.push({
              axis: "v",
              at: b,
              from: Math.min(r.y, o.y) - 12,
              to: Math.max(r.y + r.h, o.y + o.h) + 12,
            });
          }
        }
      }
      for (const a of yLines(r)) {
        for (const b of yLines(o)) {
          if (near(a, b)) {
            out.push({
              axis: "h",
              at: b,
              from: Math.min(r.x, o.x) - 12,
              to: Math.max(r.x + r.w, o.x + o.w) + 12,
            });
          }
        }
      }
    }
    return out;
  };

  /**
   * Even spacing. Lining edges up is only half of what the eye is doing in a
   * row of cards — the other half is "is the gap the same as the others?", which
   * is the part that's genuinely hard to judge and tedious to correct.
   *
   * Two cases, both along one axis at a time, and only among nodes that overlap
   * the moving one across that axis (things in the same row, or the same
   * column — a card two rows down isn't part of this spacing):
   *   between — sitting between two others, the gaps either side made equal;
   *   extending — placed after a neighbor at the same gap the run already uses.
   */
  const [spacings, setSpacings] = useState<Spacing[]>([]);

  const overlaps = (a1: number, a2: number, b1: number, b2: number) => a1 < b2 && b1 < a2;

  /**
   * Along one axis: where to put the moving rect so its gaps match the run, and
   * every gap in that run to draw as proof.
   *
   * The run is all the cards that overlap it across the axis, in order. Two ways
   * to fit into one: sit between two of them with equal gaps either side, or
   * extend it at the same gap the run already uses — and "the gap the run uses"
   * comes from every pair in it, not just the pair nearest the pointer, so a row
   * of six keeps its rhythm rather than only agreeing with its neighbor. The
   * measures are then drawn across EVERY gap of that size in the row: the claim
   * is about the series, so the series is what's shown.
   */
  const evenSpacing = (
    r: Rect,
    others: Rect[],
    axis: "x" | "y",
  ): { at: number; spacings: Spacing[] } | null => {
    const tol = SNAP_PX / z;
    const [pos, size, cross, crossSize]: ["x" | "y", "w" | "h", "x" | "y", "w" | "h"] =
      axis === "x" ? ["x", "w", "y", "h"] : ["y", "h", "x", "w"];
    const inLine = others
      .filter((o) => overlaps(o[cross], o[cross] + o[crossSize], r[cross], r[cross] + r[crossSize]))
      .sort((a, b) => a[pos] - b[pos]);
    if (inLine.length < 2) return null;

    const at = Math.round(r[cross] + r[crossSize] / 2);
    const marker = (from: number, to: number): Spacing => ({
      axis: axis === "x" ? "h" : "v",
      at,
      from,
      to,
      gap: Math.round(to - from),
    });
    /** Every gap in the row, once the moving card is placed at `place`. */
    const measuresFor = (place: number, gap: number): Spacing[] => {
      const row = [...inLine, { ...r, [pos]: place } as Rect].sort((a, b) => a[pos] - b[pos]);
      const out: Spacing[] = [];
      for (let i = 0; i < row.length - 1; i++) {
        const a = row[i]!;
        const b = row[i + 1]!;
        const g = b[pos] - (a[pos] + a[size]);
        // Only the gaps that agree with the one being matched — a wider gap
        // elsewhere in the row isn't part of the claim.
        if (g > 0 && Math.abs(g - gap) < 0.5) out.push(marker(a[pos] + a[size], b[pos]));
      }
      return out;
    };

    const before = [...inLine].reverse().find((o) => o[pos] + o[size] <= r[pos] + tol);
    const after = inLine.find((o) => o[pos] >= r[pos] + r[size] - tol);

    // Between two cards: split the space evenly.
    if (before && after) {
      const room = after[pos] - (before[pos] + before[size]);
      const want = before[pos] + before[size] + (room - r[size]) / 2;
      if (room > r[size] && Math.abs(want - r[pos]) < tol) {
        return { at: want, spacings: measuresFor(want, (room - r[size]) / 2) };
      }
    }

    // Otherwise: the gaps this row already uses, commonest first, so one odd
    // spacing somewhere doesn't stop the rest of the row setting the rhythm.
    const tally = new Map<number, number>();
    for (let i = 0; i < inLine.length - 1; i++) {
      const g = Math.round(inLine[i + 1]![pos] - (inLine[i]![pos] + inLine[i]![size]));
      if (g > 0) tally.set(g, (tally.get(g) ?? 0) + 1);
    }
    const candidates = [...tally.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([g]) => g);

    for (const gap of candidates) {
      if (before) {
        const want = before[pos] + before[size] + gap;
        if (Math.abs(want - r[pos]) < tol) return { at: want, spacings: measuresFor(want, gap) };
      }
      if (after) {
        const want = after[pos] - gap - r[size];
        if (Math.abs(want - r[pos]) < tol) return { at: want, spacings: measuresFor(want, gap) };
      }
    }
    return null;
  };

  /** Nudge a moving rect onto the nearest neighboring line, per axis. */
  const snapMove = (r: Rect, others: Rect[]): Rect => {
    const tol = SNAP_PX / z;
    let dx = 0;
    let dy = 0;
    let bx = tol;
    let by = tol;
    for (const o of others) {
      for (const a of xLines(r)) {
        for (const b of xLines(o)) {
          const d = b - a;
          if (Math.abs(d) < bx) {
            bx = Math.abs(d);
            dx = d;
          }
        }
      }
      for (const a of yLines(r)) {
        for (const b of yLines(o)) {
          const d = b - a;
          if (Math.abs(d) < by) {
            by = Math.abs(d);
            dy = d;
          }
        }
      }
    }
    /*
     * The even-gap rule the Mac calls `spacingOffer` is **not here**, and that
     * is deliberate: `evenSpacing` above already does it, and does more. The
     * Mac continues a run's gap at either end; that one also centers a box
     * between two neighbors, prefers the gap the row uses most so a single odd
     * spacing cannot set the rhythm, and draws the measurements. It is applied
     * where the axis is still free, after this — which is the same order the
     * Mac uses, alignment first and the grid last.
     *
     * A port was written here before that was read, and it fired first and
     * suppressed the better rule.
     */
    // The grid only where nothing else claimed the axis, which is what "loses
    // every tie" means in practice: `bx` is still the tolerance when nothing
    // matched.
    if (bx === tol) {
      const g = gridSnap(r.x, tol);
      if (g !== null) dx = g - r.x;
    }
    if (by === tol) {
      const g = gridSnap(r.y, tol);
      if (g !== null) dy = g - r.y;
    }
    return { ...r, x: r.x + dx, y: r.y + dy };
  };

  /**
   * The dot grid, drawn at 24px — the Mac's step — and snapped to at the same
   * spacing, so a node lands on a dot rather than near one.
   *
   * Offered last everywhere it is offered, and losing every tie, so a box
   * already touching a neighbour's edge is not pulled off it by a grid line the
   * same distance away. Alignment to another card is a thing somebody meant;
   * the grid is a thing they get.
   *
   * Only when the grid is showing. Snapping to lines nobody can see is a canvas
   * that moves in steps for no visible reason.
   */
  /*
   * Twenty-four, which is the Mac's — `chrome.grid ? 24 : nil`, and its own
   * grid is drawn at `24 * zoom`. Hermes draws and snaps to twenty-six. Two
   * pixels sounds like nothing and is not: the same canvas opened on the two
   * machines puts every snapped node on a different coordinate, and they drift
   * further apart the further right you go.
   */
  const GRID = 24;
  const gridSnap = (v: number, tol: number): number | null => {
    if (!grid) return null;
    const near = Math.round(v / GRID) * GRID;
    return Math.abs(near - v) < tol ? near : null;
  };

  /**
   * The same for a resize, plus matching a neighbor's size outright: a note
   * pulled to nearly the width of the one beside it takes that width exactly,
   * which is the thing you were doing by eye.
   */
  const snapResize = (r: Rect, others: Rect[], corner: string): Rect => {
    const tol = SNAP_PX / z;
    const out = { ...r };
    const movingE = corner.includes("e");
    const movingS = corner.includes("s");
    const movingW = corner.includes("w");
    const movingN = corner.includes("n");
    let bw = tol;
    let bh = tol;
    for (const o of others) {
      // Same width / height as a neighbor.
      if (Math.abs(o.w - out.w) < bw) {
        bw = Math.abs(o.w - out.w);
        if (movingW) out.x = out.x + out.w - o.w;
        out.w = o.w;
      }
      if (Math.abs(o.h - out.h) < bh) {
        bh = Math.abs(o.h - out.h);
        if (movingN) out.y = out.y + out.h - o.h;
        out.h = o.h;
      }
      // The edge being dragged, onto a neighbor's line.
      for (const b of xLines(o)) {
        if (movingE && Math.abs(b - (out.x + out.w)) < tol) out.w = Math.max(MIN_W, b - out.x);
        if (movingW && Math.abs(b - out.x) < tol) {
          const right = out.x + out.w;
          out.x = Math.min(b, right - MIN_W);
          out.w = right - out.x;
        }
      }
      for (const b of yLines(o)) {
        if (movingS && Math.abs(b - (out.y + out.h)) < tol) out.h = Math.max(MIN_H, b - out.y);
        if (movingN && Math.abs(b - out.y) < tol) {
          out.h = Math.max(MIN_H, out.y + out.h - b);
          out.y = b;
        }
      }
    }
    // And the grid, for the edge being dragged, when nothing else claimed it.
    // Same rule as a move: offered last, so a card already flush with its
    // neighbour is not pulled off by a dot the same distance away.
    if (bw === tol) {
      if (movingE) {
        const g = gridSnap(out.x + out.w, tol);
        if (g !== null) out.w = Math.max(MIN_W, g - out.x);
      } else if (movingW) {
        const g = gridSnap(out.x, tol);
        if (g !== null) {
          const right = out.x + out.w;
          out.x = g;
          out.w = Math.max(MIN_W, right - g);
        }
      }
    }
    if (bh === tol) {
      if (movingS) {
        const g = gridSnap(out.y + out.h, tol);
        if (g !== null) out.h = Math.max(MIN_H, g - out.y);
      } else if (movingN) {
        const g = gridSnap(out.y, tol);
        if (g !== null) {
          const bottom = out.y + out.h;
          out.y = g;
          out.h = Math.max(MIN_H, bottom - g);
        }
      }
    }
    return out;
  };

  return { guides, setGuides, spacings, setSpacings, guidesFor, evenSpacing, snapMove, snapResize };
}
