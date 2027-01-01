// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/*
 * Items copied, cut, pasted and duplicated, and put down from a scrap: whole, with their looks, scripts and the
 * connectors between them (@talaris/script's clip.ts).
 *
 * What was copied is held in memory, by the page round the canvases and told to the other windows' — not in storage,
 * where a sealed project's words would lie in the open. The system's clipboard gets the items' words, which is what
 * pasting them anywhere else should give; and it is how a paste here knows that the items are still the last thing
 * copied, and not a picture since.
 */
import { clipSize, dropClip, takeClip, type Clip, type Doc, type Obj } from "@talaris/script";
import { ask, commit, document_, keep, typeOf, where } from "./api.ts";
import { descendantIds } from "./mindmap.ts";
import { onCanvas, signal, viewport } from "./signals.ts";

interface Held { clip: Clip; text: string }
const holder = window.parent as unknown as { talarisClip?: Held };
/** What was copied last, if this page or one open beside it has heard. */
export const heldClip = (): Held | undefined => holder.talarisClip;

const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("talaris-clip") : null;
if (channel) {
  channel.onmessage = (e: MessageEvent<{ held?: Held; ask?: true }>) => {
    if (e.data?.held) holder.talarisClip = e.data.held;
    else if (e.data?.ask && holder.talarisClip) channel.postMessage({ held: holder.talarisClip });
  };
  if (!holder.talarisClip) channel.postMessage({ ask: true });
}

/** The selection's ids as the document has them, a mind map's node with everything below it. */
function asItems(selected: string[]): string[] {
  const out = new Set<string>();
  for (const id of selected) {
    const raw = id.startsWith("n:") ? id.slice(2) : id;
    out.add(raw);
    if (id.startsWith("n:")) for (const d of descendantIds(raw)) out.add(d);
  }
  return [...out];
}

/** What is selected, as a piece of its own; null when none of it can be copied. */
export const clipOf = (selected: string[]): Clip | null => takeClip(document_() as unknown as Doc, asItems(selected), where.project);

const wordsOf = (c: Clip) => c.items.map((i) => (typeof i.text === "string" && i.text.trim()) || (i.seen as { title?: string } | undefined)?.title || "").filter(Boolean).join("\n\n") || "Canvas item";
const same = (a: string, b: string) => a.replace(/\r\n/g, "\n").trim() === b.trim();

/** Held to be pasted. Its words, for the system's clipboard. */
function hold(clip: Clip): string {
  const held = { clip, text: wordsOf(clip) };
  holder.talarisClip = held;
  channel?.postMessage({ held });
  return held.text;
}

/** *Copy*, from a menu: there is no key press to answer, so the clipboard is asked for. */
export function copyItems(selected: string[]): boolean {
  const clip = clipOf(selected);
  if (!clip) return false;
  const text = hold(clip);
  let told = false;
  const answer = (e: ClipboardEvent) => { e.clipboardData?.setData("text/plain", text); e.preventDefault(); e.stopImmediatePropagation(); told = true; };
  document.addEventListener("copy", answer, true);
  document.execCommand("copy");
  document.removeEventListener("copy", answer, true);
  if (!told) void navigator.clipboard?.writeText(text).catch(() => { /* held here all the same */ });
  return true;
}

/** Ctrl+C or Ctrl+X on the canvas itself: the same, answered to the key. */
export function answerCopy(e: ClipboardEvent, selected: string[]): boolean {
  const clip = clipOf(selected);
  if (!clip) return false;
  e.clipboardData?.setData("text/plain", hold(clip));
  e.preventDefault();
  return true;
}

/** Ctrl+V: whether what is on the system's clipboard is still the items copied here. */
export function isOurs(e: ClipboardEvent): boolean {
  const held = heldClip();
  if (!held || e.clipboardData?.files.length) return false;
  return same(e.clipboardData?.getData("text/plain") ?? "", held.text);
}

/** Pictures in another project's files brought into this one's, and the items told their new names. One that can't be had keeps its old name, drawn as not here. */
export async function bringPictures(items: Obj[], project: string): Promise<void> {
  if (!project || project === where.project) return;
  const names = new Set<string>();
  for (const i of items) for (const n of [i.image, ...((i.images as unknown[] | undefined) ?? [])]) if (typeof n === "string" && n) names.add(n);
  const now = new Map<string, string>();
  await Promise.all([...names].map(async (name) => {
    try {
      const { data } = await ask<{ data: string }>("GET", `/projects/${project}/file/data?path=${encodeURIComponent(name)}`);
      const bytes = new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: typeOf(name) });
      now.set(name, await keep(bytes, name.slice(name.lastIndexOf("/") + 1)));
    } catch { /* gone, or not on this machine yet */ }
  }));
  const moved = (n: unknown) => (typeof n === "string" ? now.get(n) ?? n : n);
  for (const i of items) {
    if (i.image) i.image = moved(i.image);
    if (Array.isArray(i.images)) i.images = i.images.map(moved);
  }
}

const newId = (prefix: string) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/**
 * What was brought in from a scrap, or saved as one, says which, and which bringing-in it was part of: so that it can be
 * changed here and saved over that scrap, all of it, whichever piece was clicked. It ties nothing else to it.
 */
/** `saved`: which save of the scrap it was (ms), to tell a copy of an older one. */
export interface Saved { id: string; saved: number }
interface From extends Saved { put: string }
const fromOf = (o: unknown) => (o as Record<string, unknown>)["talaris:scrap"] as From | undefined;
export function markFrom(things: object[], scrap: Saved): void {
  const from: From = { id: scrap.id, saved: scrap.saved, put: newId("") };
  for (const o of things) (o as Record<string, unknown>)["talaris:scrap"] = from;
}

/** The selection's own items and regions, a region's items with it. */
export function thingsOf(selected: string[]): object[] {
  const ids = new Set(asItems(selected)), doc = document_();
  const regions = (doc.regions ?? []).filter((r) => ids.has(r.id));
  for (const r of regions) for (const m of r.members ?? []) ids.add(m);
  return [...doc.items.filter((i) => ids.has(i.id)), ...regions];
}

/** The scrap the selection was brought in from, with everything that is now a part of it; null for none, or for more than one. */
export function broughtFrom(selected: string[]): (Saved & { whole: string[] }) | null {
  const froms = new Map(thingsOf(selected).map(fromOf).filter((f): f is From => !!f?.id).map((f) => [f.put, f]));
  if (froms.size !== 1) return null;
  const { id, put, saved } = [...froms.values()][0]!;
  const doc = document_();
  const rest = [...doc.items.filter((i) => fromOf(i)?.put === put).map((i) => `n:${i.id}`), ...(doc.regions ?? []).filter((r) => fromOf(r)?.put === put).map((r) => r.id)];
  return { id, saved, whole: [...new Set([...selected, ...rest])] };
}

/** Put down with its middle here (canvas units), and selected: one step to undo. */
async function putDown(from: Clip, midX: number, midY: number, scrap?: Saved): Promise<void> {
  const clip = structuredClone(from);
  await bringPictures(clip.items, clip.project);
  // Read after the pictures came: the canvas may have changed meanwhile.
  const doc = document_() as unknown as Doc;
  const { w, h } = clipSize(clip);
  let x = Math.round(midX - w / 2), y = Math.round(midY - h / 2);
  // Pasted again in the same place: a little further on, not hidden exactly behind the last.
  const first = clip.items[0]!;
  while (doc.items.some((i) => Math.abs(Number(i.x) - x - Number(first.x)) < 8 && Math.abs(Number(i.y) - y - Number(first.y)) < 8)) { x += 24; y += 24; }
  const made = dropClip(doc, clip, x, y, newId);
  if (scrap) markFrom([...made.items, ...made.regions], scrap);
  void commit();
  signal("select", { ids: made.items.map((i) => i.id) });
}

let pointer: { x: number; y: number } | null = null;
addEventListener("pointermove", (e) => { pointer = { x: e.clientX, y: e.clientY }; }, { passive: true });
document.documentElement.addEventListener("pointerleave", () => { pointer = null; });

/** The middle of what shows, on the screen. */
export function middle(): { x: number; y: number } {
  const box = viewport.get().wrap?.getBoundingClientRect();
  return { x: (box?.left ?? 0) + (box?.width ?? 800) / 2, y: (box?.top ?? 0) + (box?.height ?? 600) / 2 };
}

/** A piece of a canvas put at a point of the screen: where it was asked for; else under the pointer; else in the middle. */
export function placeClip(clip: Clip, at?: { x: number; y: number }, scrap?: Saved): Promise<void> {
  const p = at ?? pointer ?? middle();
  const to = onCanvas(p.x, p.y);
  return putDown(clip, to.x, to.y, scrap);
}
export async function pasteItems(at?: { x: number; y: number }): Promise<void> {
  const held = heldClip();
  if (held) await placeClip(held.clip, at);
}

/** *Duplicate* (Ctrl+D): beside where they are, the clipboard left as it was. */
export function duplicateItems(selected: string[]): boolean {
  const clip = clipOf(selected);
  if (!clip) return false;
  const ids = new Set(asItems(selected));
  const regions = (document_().regions ?? []).filter((r) => ids.has(r.id));
  for (const r of regions) for (const m of r.members ?? []) ids.add(m);
  const from = document_().items.filter((i) => ids.has(i.id) && !i.blockId && (i as { kind?: string }).kind !== "ink");
  const { w, h } = clipSize(clip);
  void putDown(clip, Math.min(...from.map((i) => i.x)) + 24 + w / 2, Math.min(...from.map((i) => i.y)) + 24 + h / 2);
  return true;
}
