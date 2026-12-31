// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Ink on the canvas: a pen, a highlighter and an eraser, in a color and a
// thickness, with undo.
//
// **A stroke is an item** (document.ts, `InkItem`) — kind "ink", its box, its
// points with their pressure, its color and width — so it is saved with the
// canvas and synced between machines on its own, one record each, as a card
// is: two machines drawing at once keep both. The component never sees it as a
// note (document.ts, `notesOf`); this draws it (components/InkLayer.tsx).
//
// **The pen draws; a finger pans.** With an ink tool chosen, a press of the pen
// or the mouse draws, and one of a finger is the canvas's as ever — panning,
// and two to zoom — so a hand resting on the screen draws nothing (the mini,
// with its pen). The pen's pressure makes the line thicker as it is pressed. **Pen only**, one touch draws too, for a pen
// the screen takes for a finger (touchpen.ts): switched on in the pen's tools, and kept on this computer.
//
// **Undo** is ink's own: each stroke drawn, each sweep of the eraser, Clear —
// undone and done again in order (Ctrl+Z, Ctrl+Shift+Z). Not the canvas's other
// changes, which have none yet — but for what a scribble took off.
//
// **A scribble takes off what it is over** (scribble.ts): the pen gone back and forth, tightly, over ink takes off the
// strokes it covers; over no ink, the cards and notes it covers (CanvasView, `onScribble`). It is not kept as a stroke,
// and is one step to undo. Over nothing, it is ink like any other.

import { changeInk, inkOf } from "./api.ts";
import { hearDrawer } from "./protocol.ts";
import { boxOf, covers, isScribble, scribblesInk, type Box } from "./scribble.ts";
import type { InkItem } from "./document.ts";

export type InkTool = "pen" | "highlighter" | "eraser";
type Pt = [number, number, number];

/** The colors offered, the first the theme's own text (worked out as it is chosen). */
export const INK_COLORS = ["text", "#e03131", "#f08c00", "#fab005", "#2f9e44", "#1971c2", "#9c36b5"];
/** Each tool's three widths, in canvas units: fine, medium, broad. */
export const INK_SIZES: Record<"pen" | "highlighter", number[]> = { pen: [2, 4, 8], highlighter: [14, 22, 34] };

interface State {
  /** An ink tool is chosen: the pen draws on the canvas. */
  on: boolean;
  tool: InkTool;
  color: string;
  size: number;
  /** Pen only: a touch draws (touchpen.ts). */
  touch: boolean;
  /** The stroke being drawn, in canvas units, and its look. */
  live: { points: Pt[]; color: string; width: number; tool: "pen" | "highlighter" } | null;
  /** Bumped at every change, for the layer to draw again. */
  version: number;
}

const KEPT = "talaris-ink";
function kept(): Partial<State> {
  try { return JSON.parse(localStorage.getItem(KEPT) || "{}"); } catch { return {}; }
}
const first = kept();
const state: State = {
  on: false,
  tool: first.tool === "highlighter" || first.tool === "eraser" ? first.tool : "pen",
  color: typeof first.color === "string" ? first.color : "text",
  size: typeof first.size === "number" ? Math.max(0, Math.min(2, first.size)) : 1,
  touch: first.touch === true,
  live: null,
  version: 0,
};
const listeners = new Set<() => void>();
function changed() {
  state.version++;
  try { localStorage.setItem(KEPT, JSON.stringify({ tool: state.tool, color: state.color, size: state.size, touch: state.touch })); } catch { /* private */ }
  for (const f of listeners) f();
}
export const inkState = () => state;

/**
 * The pen turned over, its eraser end near (the pen helper says, through the drawer): ink is erased with it, pen
 * chosen or not, and the tool it had comes back as the pen end returns.
 */
let byEraserEnd = false;
export const erasingByEnd = () => byEraserEnd;
export function penEnd(end: string) {
  const now = end === "eraser";
  if (now === byEraserEnd) return;
  byEraserEnd = now;
  document.documentElement.dataset.inkEnd = now ? "eraser" : "";
  changed();
}
hearDrawer("pen-end", (m) => penEnd(String(m.end || "")));
export function onInk(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

/** An ink tool chosen, or none (Escape, the toolbar's pen again). */
export function setInk(on: boolean) {
  if (state.on === on) return;
  state.on = on;
  state.live = null;
  document.documentElement.dataset.ink = on ? state.tool : "";
  changed();
}
export function chooseTool(tool: InkTool) {
  state.tool = tool;
  state.on = true;
  document.documentElement.dataset.ink = tool;
  changed();
}
export function chooseColor(color: string) {
  state.color = color;
  if (state.tool === "eraser") chooseTool("pen");
  else changed();
}
export function chooseSize(size: number) {
  state.size = size;
  if (state.tool === "eraser") chooseTool("pen");
  else changed();
}
/** Whether there is a touchscreen, for Pen only to be offered: as the browser says, or once touched. */
let touchscreen = typeof navigator !== "undefined" && navigator.maxTouchPoints > 0;
export const hasTouch = () => touchscreen;
if (typeof window !== "undefined") window.addEventListener("pointerdown", (e) => {
  if (e.pointerType === "touch" && !touchscreen) { touchscreen = true; changed(); }
}, true);
/** Pen only, or a finger the canvas's again. */
export function setTouch(on: boolean) {
  state.touch = on;
  changed();
}

/** The two themes' text colors (Talaris's ui/tokens.css): a stroke kept in one before "text" was kept as itself. */
const TEXT_GRAYS = new Set(["#d5d9dc", "#25292d"]);

/** A stroke's color as an SVG paint: "text" (or an old stroke's text gray) is the theme's text color, as it changes. */
export function paint(color: string): string {
  return color === "text" || TEXT_GRAYS.has(color.toLowerCase()) ? "var(--text)" : color;
}

/** A color as drawn: "text" is the theme's text color now. */
export function resolveColor(color: string): string {
  if (color !== "text") return color;
  const v = getComputedStyle(document.documentElement).getPropertyValue("--text").trim()
    || getComputedStyle(document.body).color;
  return v || "#222";
}

/** Drawn again, as the colors under it changed (the canvas made light or dark): "text" ink follows. */
export function repaint() { changed(); }

// ------------------------------------------------------------ undo

/*
 * Ink's undo is the canvas's (api.ts, `undo`): a stroke, an erasing, a scribble — of ink or of cards — is a change
 * to the canvas like any other, and one Undo takes back whatever was done last.
 */
export { canRedo, canUndo, redo, undo } from "./api.ts";
type Step = { add: InkItem[]; remove: InkItem[] };
function record(step: Step) {
  changeInk(step.add, step.remove.map((s) => s.id));
  changed();
}

/** What takes off the cards and notes a scribble covers (CanvasView): whether it covered any. */
type Scribbled = (box: Box) => boolean;
let scribbled: Scribbled | null = null;
export function onScribble(f: Scribbled): () => void {
  scribbled = f;
  return () => { if (scribbled === f) scribbled = null; };
}

/** A pen's stroke as a scribble: what it covered taken off, as one step, or false if it is no scribble or covers nothing. */
function scribble(points: Pt[], zoom: number): boolean {
  const box = boxOf(points);
  const reach = 6 / zoom;
  const strokes = inkOf().filter((s) => covers(box, s, s.width + reach) && points.some((p) => touches(s, p[0], p[1], reach)));
  // Dense enough to be one wherever it is (round and round, back and forth); or, over ink, crossing it again and again.
  const dense = isScribble(points, 12 / zoom);
  if (!dense && !(strokes.length && scribblesInk(points, strokes.map((s) => s.points.map((p) => [p[0] + s.x, p[1] + s.y] as const))))) return false;
  if (strokes.length) {
    record({ add: [], remove: strokes });
    return true;
  }
  if (!scribbled?.(box)) return false;
  changed();
  return true;
}

/** Every stroke taken off, as one step to undo. */
export function clearInk() {
  const all = inkOf();
  if (all.length) record({ add: [], remove: all });
}

// ------------------------------------------------------------ drawing

const newId = () => `ink-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** A press begun with an ink tool, at a point on the canvas: a stroke started, or the eraser's sweep. */
let erased: InkItem[] = [];
/** The tool the press in hand began with: kept to its end, whatever end of the pen turns up meanwhile. */
let pressTool: InkTool = "pen";
/** The zoom the press in hand is at, for how long a scribble's leg must be. */
let pressZoom = 1;
/** The tool a press uses: the eraser while the pen's eraser end is near, else the one chosen. */
const using = (): InkTool => (byEraserEnd ? "eraser" : state.tool);

export function begin(p: Pt, zoom: number) {
  pressTool = using();
  pressZoom = zoom;
  if (pressTool === "eraser") {
    erased = [];
    erase(p, zoom);
    return;
  }
  const tool: "pen" | "highlighter" = pressTool === "highlighter" ? "highlighter" : "pen";
  // "text" kept as itself, not as this machine's text color now: drawn in each machine's own, light or dark, theme
  // (the laptop's light gray was all but invisible on a light canvas elsewhere, 2026-11-15).
  lately = [p];
  state.live = { points: [p], color: state.color, width: INK_SIZES[tool][state.size]!, tool };
  changed();
}
/**
 * The pen's last samples as they came, kept or not. Safari on an iPad gives each batch of an Apple Pencil's samples
 * twice, in two moves one after the other (A B, A B, C D, C D): drawn as they came, the line went back over itself at
 * every batch and looked braided (2026-12-03). One just given, the same in place and pressure, is not taken again.
 */
let lately: Pt[] = [];
const LATELY = 24;
function again(p: Pt): boolean {
  if (lately.some((q) => q[0] === p[0] && q[1] === p[1] && q[2] === p[2])) return true;
  lately.push(p);
  if (lately.length > LATELY) lately.shift();
  return false;
}

/** The pen moved: the stroke goes on (points closer than a screen pixel left out), or the eraser sweeps on. */
export function extend(p: Pt, zoom: number) {
  if (pressTool === "eraser") { erase(p, zoom); return; }
  const live = state.live;
  if (!live || again(p)) return;
  const last = live.points[live.points.length - 1]!;
  if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 1 / zoom) return;
  live.points.push(p);
  changed();
}
/** The pen lifted: the stroke kept as an item (one dot, too), or the eraser's sweep kept as one step. */
export function end() {
  if (pressTool === "eraser") {
    // Each stroke touched went as it was touched (`sweep`); the canvas's undo has them as the one burst they were.
    erased = [];
    return;
  }
  const live = state.live;
  state.live = null;
  if (!live) { changed(); return; }
  if (live.tool === "pen" && scribble(live.points, pressZoom)) { changed(); return; }
  const pad = live.width;
  const xs = live.points.map((p) => p[0]), ys = live.points.map((p) => p[1]);
  const x = Math.min(...xs) - pad, y = Math.min(...ys) - pad;
  const item: InkItem = {
    id: newId(), kind: "ink", x, y,
    w: Math.max(...xs) - x + pad, h: Math.max(...ys) - y + pad,
    points: live.points.map(([px, py, pr]) => [round(px - x), round(py - y), round(pr, 2)]),
    color: live.color, width: live.width, ...(live.tool === "highlighter" ? { tool: "highlighter" as const } : {}),
  };
  record({ add: [item], remove: [] });
}
export function cancel() {
  state.live = null;
  erased = [];
  changed();
}
const round = (n: number, places = 1) => Math.round(n * 10 ** places) / 10 ** places;

/** The eraser at a point: every stroke it touches, taken off whole. */
function erase(p: Pt, zoom: number) {
  const reach = 10 / zoom;
  const hit = inkOf().filter((s) => touches(s, p[0], p[1], reach));
  if (!hit.length) return;
  erased.push(...hit);
  changeInk([], hit.map((s) => s.id));
  changed();
}

/** Whether a point is within `reach` of a stroke's line (its width counted). */
export function touches(s: InkItem, x: number, y: number, reach: number): boolean {
  const r = reach + s.width / 2;
  if (x < s.x - r || y < s.y - r || x > s.x + s.w + r || y > s.y + s.h + r) return false;
  const pts = s.points;
  if (pts.length === 1) return Math.hypot(pts[0]![0] + s.x - x, pts[0]![1] + s.y - y) <= r;
  for (let i = 1; i < pts.length; i++) {
    const ax = pts[i - 1]![0] + s.x, ay = pts[i - 1]![1] + s.y, bx = pts[i]![0] + s.x, by = pts[i]![1] + s.y;
    const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len)) : 0;
    if (Math.hypot(ax + t * dx - x, ay + t * dy - y) <= r) return true;
  }
  return false;
}

// ------------------------------------------------------------ the line's shape

/**
 * A pen's stroke as a filled outline, wider where it was pressed harder: each point offset to either side by half
 * its width, along the line's normal, the two sides joined round at the ends. Smoothed through the midpoints.
 */
export function outline(points: Pt[], width: number): string {
  if (!points.length) return "";
  const rad = (p: Pt) => (width / 2) * (0.35 + 0.65 * Math.max(0.05, Math.min(1, p[2] || 0.5)));
  if (points.length === 1) {
    const [x, y] = points[0]!, r = rad(points[0]!);
    return `M${x - r},${y}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0Z`;
  }
  const left: [number, number][] = [], right: [number, number][] = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[Math.max(0, i - 1)]!, b = points[Math.min(points.length - 1, i + 1)]!;
    let nx = -(b[1] - a[1]), ny = b[0] - a[0];
    const len = Math.hypot(nx, ny) || 1;
    nx /= len; ny /= len;
    const r = rad(points[i]!), [x, y] = points[i]!;
    left.push([x + nx * r, y + ny * r]);
    right.push([x - nx * r, y - ny * r]);
  }
  const smooth = (pts: [number, number][]) => {
    let d = "";
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i]![0] + pts[i + 1]![0]) / 2, my = (pts[i]![1] + pts[i + 1]![1]) / 2;
      d += `Q${pts[i]![0].toFixed(1)},${pts[i]![1].toFixed(1)} ${mx.toFixed(1)},${my.toFixed(1)}`;
    }
    const last = pts[pts.length - 1]!;
    return d + `L${last[0].toFixed(1)},${last[1].toFixed(1)}`;
  };
  const end = points[points.length - 1]!, start = points[0]!;
  const rEnd = rad(end), rStart = rad(start);
  const back = [...right].reverse();
  return `M${left[0]![0].toFixed(1)},${left[0]![1].toFixed(1)}` + smooth(left)
    + `A${rEnd.toFixed(2)},${rEnd.toFixed(2)} 0 0,0 ${back[0]![0].toFixed(1)},${back[0]![1].toFixed(1)}`
    + smooth(back)
    + `A${rStart.toFixed(2)},${rStart.toFixed(2)} 0 0,0 ${left[0]![0].toFixed(1)},${left[0]![1].toFixed(1)}Z`;
}

/** A highlighter's stroke: one even line through the points, smoothed. */
export function centerline(points: Pt[]): string {
  if (!points.length) return "";
  if (points.length === 1) return `M${points[0]![0]},${points[0]![1]}l0.01,0`;
  let d = `M${points[0]![0].toFixed(1)},${points[0]![1].toFixed(1)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const mx = (points[i]![0] + points[i + 1]![0]) / 2, my = (points[i]![1] + points[i + 1]![1]) / 2;
    d += `Q${points[i]![0].toFixed(1)},${points[i]![1].toFixed(1)} ${mx.toFixed(1)},${my.toFixed(1)}`;
  }
  const last = points[points.length - 1]!;
  return d + `L${last[0].toFixed(1)},${last[1].toFixed(1)}`;
}
