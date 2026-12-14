// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/*
 * The canvas's shapes of things, its palettes and sizes, and the geometry that needs nothing but its arguments: moved
 * out of CanvasView as they were, for its hooks and menus to share.
 */

import type { Member } from "../../api.ts";

export type Side = "n" | "s" | "e" | "w";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface NodeCtx extends Rect, TalariaInk {
  color?: string | null;
  /** See `SHAPES`. Absent means the rounded rectangle everything has always been. */
  shape?: string | null;
  /**
   * Show the block's picture instead of its fields.
   *
   * Furniture, beside the shape and the colour, because it is a fact about this
   * node rather than about the block: the same task can be a card on one canvas
   * and its photograph on another, and neither is the truth about the task.
   */
  showImage?: boolean;
  /**
   * The node's own outline: colour, thickness, style.
   *
   * The same three keys Talaria stores, under the same names, for the same
   * reason `shape` and `color` share theirs — furniture, in the member's
   * context, which the format says a consumer may discard. A canvas read by
   * something that draws no borders still gets every node in the right place.
   *
   * On the sheet, never the frame. The frame carries the handles and the
   * ephemeral mark; a border is part of how the node *looks*, which is the
   * sheet's job.
   */
  stroke?: string | null;
  strokeWidth?: number | null;
  strokeStyle?: string | null;
}

/**
 * The outline of a shape, in the node's own pixels.
 *
 * Drawn rather than bordered, for the shapes that are clipped. A CSS border on
 * a clipped element is cut off with everything else — the same reason clipping
 * the node ate the resize corners — so on an ellipse or a triangle a border
 * simply did not appear, and every width and style looked identical because all
 * of them were invisible.
 *
 * In real units rather than percentages so the sticky's fold stays the fixed
 * 14px it has always been: a fold that scaled with the node would be a
 * different sticky at every size.
 */
export const OUTLINE_FOLD = 14;
export const outlinePath = (shape: string | null | undefined, w: number, h: number): string | null => {
  const f = Math.min(OUTLINE_FOLD, w / 2, h / 2);
  switch (shape) {
    case "ellipse":
      return `M ${w / 2} 0 A ${w / 2} ${h / 2} 0 1 0 ${w / 2} ${h} A ${w / 2} ${h / 2} 0 1 0 ${w / 2} 0 Z`;
    case "triangle":
      return `M ${w / 2} 0 L ${w} ${h} L 0 ${h} Z`;
    case "postIt":
      return `M 0 0 L ${w} 0 L ${w} ${h - f} L ${w - f} ${h} L 0 ${h} Z`;
    default:
      // Rounded and square are not clipped, so their border is a real border
      // and draws itself.
      return null;
  }
};

/** What a border can be. Talaria's three, so the two canvases agree. */
export const BORDER_STYLES = ["solid", "dashed", "double"] as const;
/** Off, hairline, and two weights you can see. More is a slider nobody wants. */
export const BORDER_WIDTHS = [0, 1, 2, 4] as const;
/** The drawn equivalents of the three border styles. `double` is two strokes
 *  rather than a dash pattern, so it is handled where the outline is drawn. */
export const OUTLINE_DASH: Record<string, string | undefined> = {
  solid: undefined,
  dashed: "7 5",
  double: undefined,
};

/**
 * The outlines a node can wear, as clip paths.
 *
 * Clipped rather than drawn behind. A node here is a live div — typed fields,
 * a title input, a checkbox — and putting an SVG behind it would mean laying
 * out the shape and the content in two coordinate systems that have to agree
 * about padding forever. Clipping keeps one box and one layout.
 *
 * The cost is honest and worth stating: a clip crops. A long title in a
 * triangle loses its corners, exactly as it does in Talaria, because that is
 * what a triangle does to a rectangle of text.
 *
 * `rounded` is absent from the list on purpose — it is the default and is done
 * with `border-radius`, which unlike a clip lets the border draw.
 */
/** What the menu offers, in the order it offers it. Null is the default. */
export const SHAPE_CHOICES: { name: string; key: string | null }[] = [
  { name: "Rounded", key: null },
  { name: "Square", key: "rectangle" },
  { name: "Circle", key: "ellipse" },
  { name: "Triangle", key: "triangle" },
  { name: "Post-it", key: "postIt" },
];

export const SHAPES: Record<string, string> = {
  rectangle: "inset(0)",
  ellipse: "ellipse(50% 50% at 50% 50%)",
  triangle: "polygon(50% 0%, 100% 100%, 0% 100%)",
  // The cut corner of a sticky. The turned-up flap is drawn over it below.
  postIt: "polygon(0 0, 100% 0, 100% 78%, 78% 100%, 0 100%)",
};
/** The sizes a note's words come in, as multiples of the usual (`sizeOf`). */
export const TEXT_SIZES = [0.75, 0.9, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];

export interface CanvasEdge {
  id: string;
  from: string; // block id or ephemeral "n:<id>"
  to: string;
  fromSide: Side;
  toSide: Side;
  label?: string;
  dash?: "solid" | "dashed" | "dotted";
  width?: number;
  color?: string;
  arrow?: "none" | "forward" | "back" | "both";
  /**
   * How far the middle of the line has been pulled off its natural path.
   *
   * An offset, not a place — the same shape Talaria stores, and for the same
   * reason: move either end and a stored *point* stays behind, hanging off
   * nothing, while a stored *pull* travels with what it connects.
   */
  bendX?: number;
  bendY?: number;
  /** Live edges are real connections (surface in the info block); ephemeral
   * ones are canvas-only decoration. Absent = live (pre-flag edges). */
  live?: boolean;
}
export interface CanvasNote extends Rect, TalariaInk {
  id: string; // "n:<uuid>"
  text: string;
  color?: string | null;
  /** A sticky can wear an outline too — see `SHAPES`. */
  shape?: string | null;
  /**
   * A picture, before it belongs to anything.
   *
   * Held as a data URI on the collection, which is the one place there is: an
   * attachment needs a block to hang off, and the point of an ephemeral note is
   * that no block exists yet. Converting uploads it properly and this goes
   * away.
   *
   * That is a real cost and the reason for the size cap where these are made. A
   * canvas file is something a person can open and read, and a megabyte of
   * base64 on one line is technically readable and never read again — the same
   * argument Talaria's canvas made for keeping its pictures beside the document
   * rather than in it. Here the bytes are passing through rather than living,
   * so the trade is worth making once and undoing at conversion.
   */
  image?: { name: string; mime: string; data: string } | null;
  /**
   * The entity this note stands for, by id. `null` is "Unlink", said once on
   * the way out so the seam knows to take the key off the item.
   */
  entity?: string | null;
}
/*
 * ---------------------------------------------------------------------------
 * Talaria's additions, and they are additions rather than changes.
 *
 * The Mac's canvas lets a node say where its words sit across the box and down
 * it, and what color the ink is — `CanvasStyle.swift` is largely the inspector
 * for exactly those three. Hermes' canvas has no such concept: text is left
 * aligned, top set, and the theme's color. Everything else about a node the two
 * already agree on, because the Mac was built against this component's own CSS
 * variables — its comments name `--cv-fill` and `--shadow-soft`.
 *
 * Declared here, applied in `nodeBox`, and kept to those three so the fork
 * stays mergeable.
 * ---------------------------------------------------------------------------
 */
export interface TalariaInk {
  /**
   * The picture this node is wearing, ready to draw.
   *
   * A URL for a placed block — `document.ts` builds it with `pictureAt` on the
   * way through the seam — and Hermes' own `{name, mime, data}` for a note,
   * which is what the component makes when one is pasted. `nodeBox` handles
   * both and says so.
   *
   * It was never declared, and `vite build` does not typecheck, so nothing
   * noticed that `ctxOf` was not carrying it: a placed block set to show its
   * photograph showed it until the page was reloaded and then showed a card.
   */
  image?: string | { name: string; mime: string; data: string } | null;
  /** Every picture this node has, by name. Talaria's; Hermes has one or none. */
  images?: string[];
  /** Which of them is its face — the name, where `image` is the URL to draw. */
  imageName?: string | null;
  /** Across the box: `leading` | `center` | `trailing`. The Mac's `TextAlign`. */
  hAlign?: string | null;
  /** And down it: `top` | `middle` | `bottom`. The Mac's `TextVAlign`. */
  vAlign?: string | null;
  /** The ink, when somebody has chosen one. */
  textColor?: string | null;
}

export interface CanvasRegion {
  id: string;
  title: string;
  color?: string;
  memberIds: string[];
  /*
   * **No collection behind it.** Hermes' canvas can turn a region into a
   * collection and keep the two in step; this one cannot, and the difference is
   * the point. Talaria's canvas is `canvas.json` — a document somebody
   * arranged, with Canvas Chat as its only other writer — and it reaches the
   * library through the interchange and nowhere else. Creating collections and
   * mirroring membership into them is a second write path into Hermes, hidden
   * inside a drag.
   *
   * It also never worked: `POST /collections` is not a route Talaria's router
   * answers, so the button threw every time it was pressed.
   */
}

export const DEFAULT_W = 280;
export const DEFAULT_H = 190;
export const NOTE_W = 200;
export const NOTE_H = 120;
// Ephemeral notes are opaque sticky notes — post-it yellow by default so one
// never renders see-through (a note created without a color still gets this).
export const NOTE_COLOR = "#fdf3d8";
/** How much canvas the edge layer covers, centered on the origin. Generous
 *  enough that nothing is ever drawn outside it, small enough to stay cheap. */
export const EDGE_SPAN = 20000;
export const MIN_W = 140;
export const MIN_H = 80;
// Two rows: the pale papers a card is normally written on, and a muted set for
// when a canvas has enough cards that color has to carry meaning. Both stay
// light enough for dark text, which is what the node styling assumes.
/** Words' colors: the writing surface's own, so a color means the same in both. */
export const TEXT_COLORS = ["#d50000", "#e67c73", "#f4511e", "#f6bf26", "#33b679", "#0b8043", "#039be5", "#3f51b5", "#7986cb", "#8e24aa", "#616161",
  "#c98a5b", "#8aa878", "#7f9fbf", "#c7a55a", "#b97f8e"];
/** A canvas's own background: light papers, two darks. */
export const CANVAS_BACKGROUNDS = ["#fdfaf3", "#fdf3d8", "#e7f1e4", "#e3edf5", "#f5e3e7", "#ece5f6", "#2b2a28", "#1f2a33"];
export const NODE_COLORS = ["#ffffff", "#fdf3d8", "#e7f1e4", "#e3edf5", "#f5e3e7", "#ece5f6", "#eef4f6"];
export const NODE_COLORS_MUTED = ["#e4d9b8", "#c9d8c4", "#bfd0dd", "#ddc3c9", "#cfc6e0", "#c8d6da", "#d6d3ce"];
export const REGION_COLORS = [
  // Talaris: the default tint is the accent's own wash, not Hermes' teal.
  "var(--accent-wash)",
  "rgba(222, 184, 72, 0.14)",
  "rgba(47, 109, 79, 0.10)",
  "rgba(181, 82, 95, 0.10)",
  "rgba(106, 90, 205, 0.10)",
];
// The same five at roughly twice the strength, for a region that needs to read
// as a place rather than a tint.
export const REGION_COLORS_MUTED = [
  "rgba(95, 164, 181, 0.26)",
  "rgba(222, 184, 72, 0.30)",
  "rgba(47, 109, 79, 0.22)",
  "rgba(181, 82, 95, 0.22)",
  "rgba(106, 90, 205, 0.22)",
];

export const REGION_PAD = 22;
export const REGION_TOP = 44;
export const EDGE_COLORS = ["#5f6b74", "#5fa4b5", "#b5525f", "#2f6d4f", "#8a6d1f", "#6a5acd"];

export const uid = () => crypto.randomUUID();

/** Side anchor point of a rect. */
export function anchor(r: Rect, side: Side): { x: number; y: number } {
  switch (side) {
    case "n":
      return { x: r.x + r.w / 2, y: r.y };
    case "s":
      return { x: r.x + r.w / 2, y: r.y + r.h };
    case "w":
      return { x: r.x, y: r.y + r.h / 2 };
    case "e":
      return { x: r.x + r.w, y: r.y + r.h / 2 };
  }
}
export const OUT: Record<Side, { x: number; y: number }> = {
  n: { x: 0, y: -1 },
  s: { x: 0, y: 1 },
  w: { x: -1, y: 0 },
  e: { x: 1, y: 0 },
};

/** The side of `a` that faces `b`'s center. Used as a fallback for edges that
 * arrive without explicit sides (e.g. canvas_create over MCP, which only knows
 * from/to), so a bare {from,to} edge still routes sensibly instead of crashing. */
export function facingSide(a: Rect, b: Rect): Side {
  return sideToward(a, { x: b.x + b.w / 2, y: b.y + b.h / 2 });
}

/**
 * Which side of a box faces a point.
 *
 * Scaled by the box's own width and height rather than compared raw, which is
 * what keeps a wide, short card from leaving by its north edge for anything
 * even slightly above it: the question is which side the point is *nearest in
 * proportion*, not which axis the difference is bigger on.
 */
export function sideToward(a: Rect, p: { x: number; y: number }): Side {
  const dx = p.x - (a.x + a.w / 2);
  const dy = p.y - (a.y + a.h / 2);
  return Math.abs(dx) / a.w > Math.abs(dy) / a.h ? (dx > 0 ? "e" : "w") : dy > 0 ? "s" : "n";
}

export const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.w + 24 && a.x + a.w + 24 > b.x && a.y < b.y + b.h + 24 && a.y + a.h + 24 > b.y;

/** First non-overlapping spot near `cx,cy`, scanning an expanding grid. */
export function findSpot(cx: number, cy: number, w: number, h: number, taken: Rect[]): { x: number; y: number } {
  for (let ring = 0; ring < 24; ring++) {
    const step = 70;
    for (let dy = -ring; dy <= ring; dy++) {
      for (let dx = -ring; dx <= ring; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const cand = { x: cx + dx * step - w / 2, y: cy + dy * step - h / 2, w, h };
        if (!taken.some((t) => overlaps(cand, t))) return { x: cand.x, y: cand.y };
      }
    }
  }
  return { x: cx - w / 2, y: cy - h / 2 };
}

/** <input type="color"> only speaks #rrggbb; a region's tints are rgba(). */
export const hexOf = (c: string | null | undefined): string | null =>
  c && /^#[0-9a-f]{6}$/i.test(c.trim()) ? c.trim() : null;

/** A placed block's box and look, from its member's context; null for one not yet placed. */
export const ctxOf = (m: Member): NodeCtx | null => {
  const c = m.context as Partial<NodeCtx> | undefined;
  return typeof c?.x === "number" && typeof c?.y === "number"
    ? {
        x: c.x,
        y: c.y,
        w: c.w ?? DEFAULT_W,
        h: c.h ?? DEFAULT_H,
        color: c.color ?? null,
        shape: c.shape ?? null,
        /*
         * The picture and the ink, which this used to drop on the floor.
         *
         * `document.ts` puts all of these in a member's context on the way in
         * — the URL, the names, which one is worn, the alignment, the text
         * colour — and this rebuilt the context from that one without them.
         * They survived being *set*, because setting spreads over the old
         * object; they did not survive a reload, which is where the member
         * list is read again. A node shown as a photograph came back as a
         * card, and centred text came back left.
         */
        image: c.image ?? null,
        images: c.images,
        imageName: c.imageName ?? null,
        showImage: c.showImage === true,
        hAlign: c.hAlign ?? null,
        vAlign: c.vAlign ?? null,
        textColor: c.textColor ?? null,
        stroke: c.stroke ?? null,
        strokeWidth: typeof c.strokeWidth === "number" ? c.strokeWidth : null,
        strokeStyle: c.strokeStyle ?? null,
      }
    : null;
};
