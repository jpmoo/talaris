// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/*
 * Canvas scripts, running on this canvas while it is open (docs/CANVAS-SCRIPT.md).
 *
 * The language and its runtime are @talaris/script; this is the page's side of it,
 * the Host: what a click is, where a bubble goes, how a question is asked, and how
 * what a script changed is saved — through `commit`, as one step to undo, the same
 * way the canvas's own edits are.
 *
 * Clicks, hovers and keys are heard from the page, by delegation, so the canvas's
 * view needn't know about scripts beyond drawing their marks. What you change by
 * hand (a note typed, a card dragged into a region) is found by comparing the
 * canvas with how it was, a moment after it settles.
 */
import { Runtime, World, type Change, type Doc, type Host, type Library, type Ref, type Value } from "@talaris/script";
import { refreshCards } from "./cards.ts";
import { ask, commit, document_, edited, flush, onWritten, reading, redraw, saveQuietly, subscribe, where } from "./api.ts";
import { inheritLooksFrom, type Looks } from "./document.ts";
import { tellDrawer } from "./protocol.ts";
import { inField, onKey } from "./keys.ts";

// --- what the view draws: which items have scripts, and which went wrong ---------------------

interface Marks { errors: Map<string, string>; version: number }
let marks: Marks = { errors: new Map(), version: 0 };
const markReaders = new Set<() => void>();
export const subscribeMarks = (f: () => void) => { markReaders.add(f); return () => { markReaders.delete(f); }; };
export const scriptMarks = () => marks;
function marksChanged(errors: Map<string, string>) {
  marks = { errors, version: marks.version + 1 };
  for (const f of markReaders) f();
}

/** Whether an item has a script of its own, or one from what it is made from. */
export function hasScript(itemId: string): boolean {
  world.here = here();
  return world.chain({ ref: "item", id: itemId }).some((r) => world.script(r).trim() !== "");
}

/** Whether a click on this is a script's: a connector's menu then stays shut. */
export function scriptTakesClick(r: Ref): boolean {
  return !!runtime && runtime.answers({ hat: "clicked" }, r) && hasOwnClick(r);
}
/** Its own script, not only the canvas's: every click goes up to a canvas that listens, and connectors still want their menus. */
function hasOwnClick(r: Ref): boolean {
  const o = world.obj(r);
  return !!o && typeof o["talaris:script"] === "string" && /^\s*when clicked/m.test(o["talaris:script"] as string);
}

// --- the pane: whose script is being written ---------------------------------------------------

let paneOwner: Ref | null = null;
const paneReaders = new Set<() => void>();
export const subscribeScriptPane = (f: () => void) => { paneReaders.add(f); return () => { paneReaders.delete(f); }; };
export const scriptPane = () => paneOwner;
const paneChanged = () => { for (const f of paneReaders) f(); };
export function openScript(r: Ref) { paneOwner = r; paneChanged(); }
export function closeScript() { paneOwner = null; paneChanged(); }
export const canvasRef = (): Ref => ({ ref: "canvas", id: String((document_() as unknown as Doc).id ?? "canvas") });

export function scriptText(r: Ref): string {
  const s = world.obj(r)?.["talaris:script"];
  return typeof s === "string" ? s : "";
}

/** The canvas's switch for the Library's blocks: on, its scripts may read and change its cards' fields. */
export function setLibraryAllowed(on: boolean) {
  const d = document_() as unknown as Record<string, unknown>;
  if (on) d["talaris:library"] = true;
  else delete d["talaris:library"];
  void commit();
  readScripts();
}

/** Typed in the pane: kept on its owner, saved as the canvas's edits are. An empty script is none. */
export function setScriptText(r: Ref, text: string) {
  const o = world.obj(r);
  if (!o) return;
  if (text.trim()) o["talaris:script"] = text;
  else delete o["talaris:script"];
  edited();
}

export function scriptName(r: Ref): string {
  if (r.ref === "canvas") return "this canvas";
  if (r.ref === "connector") {
    const o = world.obj(r);
    const label = o?.label ? String(o.label) : "";
    if (label) return label;
    const end = (id: unknown) => world.name({ ref: "item", id: String(id) }) || "…";
    return o ? `${end(o.from)} → ${end(o.to)}` : "connector";
  }
  return world.name(r) || (r.ref === "region" ? "region" : "note");
}

/** What it is made from, nearest first. */
export function prototypesOf(itemId: string): Ref[] {
  return world.chain({ ref: "item", id: itemId }).slice(1);
}

/** What the checker and the offers know of the canvas: its names and its attributes. */
export function scriptContext() {
  const d = document_() as unknown as Doc;
  const items = (d.items ?? []).filter((i) => i.kind !== "ink");
  const attributes = new Set<string>();
  for (const o of [...items, ...(d.links ?? []), ...(d.regions ?? [])]) for (const k of Object.keys((o["talaris:attrs"] as object | undefined) ?? {})) attributes.add(k);
  return {
    items: items.map((i) => world.nameOf(i)).filter(Boolean),
    regions: (d.regions ?? []).map((r) => String(r.title ?? "")).filter(Boolean),
    prototypes: [...new Set([...items.filter((i) => i["talaris:isPrototype"]).map((i) => world.nameOf(i)), ...world.elsewhere().map((p) => p.name)])],
    attributes: [...attributes],
    sounds: Object.keys(SOUNDS),
    library: libraryAllowed(),
  };
}

// --- the host ------------------------------------------------------------------------------

const nodeOf = (r: Ref): HTMLElement | null => {
  const id = r.ref === "item" ? `n:${r.id}` : r.id;
  return document.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(id)}"]`);
};

const bubbles = new Map<string, { el: HTMLElement; timer: number | null }>();

function say(on: Ref, text: string, ms: number | null) {
  const old = bubbles.get(on.id);
  if (old) { old.el.remove(); if (old.timer !== null) clearTimeout(old.timer); bubbles.delete(on.id); }
  const node = nodeOf(on);
  if (!node || !text) return;
  const el = document.createElement("div");
  el.className = "cv-say";
  el.textContent = text;
  node.appendChild(el);
  // Without a time it stays, until the item says something else.
  const timer = ms ? window.setTimeout(() => { el.remove(); bubbles.delete(on.id); }, ms) : null;
  bubbles.set(on.id, { el, timer });
}

function flash(r: Ref) {
  const node = nodeOf(r);
  if (!node) return;
  node.classList.remove("cv-flash");
  void node.offsetWidth; // to start it again
  node.classList.add("cv-flash");
  setTimeout(() => node.classList.remove("cv-flash"), 900);
}

/** The item is drawn where the world now has it; until it is, it moves there over `ms`. */
function glide(r: Ref, _from: { x: number; y: number }, ms: number) {
  const node = nodeOf(r);
  if (!node) return;
  node.style.transition = `left ${ms}ms ease-in-out, top ${ms}ms ease-in-out`;
  setTimeout(() => { node.style.transition = ""; }, ms + 50);
}

function zoom(r: Ref, ms: number) {
  // Where the view draws it, which is what centering is in: not always the document's numbers.
  const node = nodeOf(r);
  if (!node) return;
  const layer = document.querySelector<HTMLElement>(".cv-layer");
  if (layer && ms) {
    layer.style.transition = `transform ${ms}ms ease-in-out`;
    setTimeout(() => { layer.style.transition = ""; }, ms + 50);
  }
  dispatchEvent(new CustomEvent("talaris:zoom-to", { detail: { x: node.offsetLeft, y: node.offsetTop, w: node.offsetWidth, h: node.offsetHeight } }));
}

/** A message going down a connector: a dot along its line, from one end to the other. */
function travel(link: Ref, backward: boolean): Promise<void> {
  const g = document.querySelector(`[data-link-id="${CSS.escape(link.id)}"]`);
  const path = g?.querySelector<SVGPathElement>("path:not(.cv-edge-hit)") ?? g?.querySelector<SVGPathElement>("path");
  if (!path || !path.ownerSVGElement) return Promise.resolve();
  const length = path.getTotalLength();
  const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
  dot.setAttribute("r", "5");
  dot.setAttribute("class", "cv-travel");
  path.parentNode!.appendChild(dot);
  const ms = Math.min(1200, Math.max(350, length * 1.6));
  const place = (t: number) => {
    const eased = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
    const at = path.getPointAtLength((backward ? 1 - eased : eased) * length);
    dot.setAttribute("cx", String(at.x));
    dot.setAttribute("cy", String(at.y));
  };
  place(0);
  return new Promise((done) => {
    const start = performance.now();
    let over = false;
    const finish = () => { if (over) return; over = true; dot.remove(); done(); };
    const step = (now: number) => {
      if (over) return;
      const t = Math.min(1, (now - start) / ms);
      place(t);
      if (t < 1) requestAnimationFrame(step);
      else finish();
    };
    requestAnimationFrame(step);
    // A page not drawing (hidden, or busy) gets no frames: the message still arrives when it would have.
    setTimeout(finish, ms + 150);
  });
}

function open(r: Ref) {
  const node = nodeOf(r);
  if (!node) return;
  // As a double click would: the page's own handler opens a card's thing, or a canvas.
  const e = new MouseEvent("dblclick", { bubbles: true, cancelable: true });
  (e as MouseEvent & { fromScript?: boolean }).fromScript = true;
  node.dispatchEvent(e);
}

async function goCanvas(name: string) {
  try {
    const list = await ask<{ id: string; title: string }[]>("GET", `/projects/${where.project}/canvases`);
    const c = list.find((x) => x.title.trim().toLowerCase() === name.trim().toLowerCase());
    if (c) tellDrawer({ talaris: "open-canvas", canvas: c.id, project: where.project });
    else tellDrawer({ talaris: "status", text: `No canvas called “${name}”` });
  } catch (e) {
    console.error("canvas script: go to canvas —", e);
  }
}

/** A name asked for in the canvas's own dialog: a block's "New attribute…". */
export const askText = (q: string) => question(q, null);

/** A question in the canvas's own dialog: buttons for choices, else a field. */
function question(q: string, choices: string[] | null): Promise<string | null> {
  return new Promise((done) => {
    const back = document.createElement("div");
    back.className = "modal-backdrop cv-script-ask";
    const card = document.createElement("div");
    card.className = "modal-card";
    const title = document.createElement("h2");
    title.className = "modal-title";
    title.textContent = q;
    card.appendChild(title);
    const actions = document.createElement("div");
    actions.className = "modal-actions";
    const finish = (v: string | null) => { back.remove(); stopKeys(); done(v); };
    let field: HTMLInputElement | null = null;
    if (choices && choices.length) {
      choices.forEach((c, i) => {
        const b = document.createElement("button");
        b.className = i === 0 ? "primary" : "ghost";
        b.textContent = c;
        b.onclick = () => finish(c);
        actions.appendChild(b);
      });
    } else {
      const label = document.createElement("label");
      label.className = "field";
      field = document.createElement("input");
      field.type = "text";
      label.appendChild(field);
      card.appendChild(label);
      const cancel = document.createElement("button");
      cancel.className = "ghost";
      cancel.textContent = "Cancel";
      cancel.onclick = () => finish(null);
      const ok = document.createElement("button");
      ok.className = "primary";
      ok.textContent = "OK";
      ok.onclick = () => finish(field!.value);
      actions.append(cancel, ok);
    }
    card.appendChild(actions);
    back.appendChild(card);
    back.addEventListener("pointerdown", (e) => { if (e.target === back) finish(null); });
    const stopKeys = onKey("dialog", (e) => {
      if (e.key === "Escape") { finish(null); return true; }
      if (e.key === "Enter" && field) { finish(field.value); return true; }
      return false;
    });
    document.body.appendChild(back);
    (field ?? actions.querySelector("button"))?.focus();
  });
}

const errors = new Map<string, string>();
function error(owner: Ref, line: number, message: string) {
  console.warn(`canvas script (${owner.ref} ${owner.id}, line ${line}): ${message}`);
  errors.set(owner.id, `Line ${line}: ${message}`);
  marksChanged(new Map(errors));
}

/** The canvas's own sounds: what Talaris has, by a name a script can say. */
const SOUNDS: Record<string, string> = { chime: "unlock", bowl: "open", open: "open", close: "close", click: "plug", plug: "plug", unplug: "unplug", unlock: "unlock" };

const host: Host = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  say,
  flash,
  glide,
  zoom,
  travel,
  open,
  goCanvas: (n) => { void goCanvas(n); },
  ask: question,
  notify: (text) => tellDrawer({ talaris: "notify", text }),
  play: (sound) => {
    const s = SOUNDS[sound.toLowerCase()];
    if (s) tellDrawer({ talaris: "sound", sound: s });
    else console.warn(`canvas script: no sound called “${sound}” (there are ${Object.keys(SOUNDS).join(", ")})`);
  },
  log: (owner, line, text) => console.log(`canvas script (${owner.id}, line ${line}):`, text),
  error,
  // What a script changed is saved now, as one step to undo; and it isn't taken for a change by hand.
  settled: (cause) => {
    if (cause === "beat") saveQuietly();
    else void commit();
    snapshot();
  },
};

// --- the Library: a card's own fields, when the canvas allows it ---------------------------------

/** Whether this canvas lets its scripts read and change cards' Library fields (the canvas script's pane says). */
export const libraryAllowed = () => (document_() as unknown as Record<string, unknown>)["talaris:library"] === true;

/**
 * A card's fields, kept at hand: a script reads them as it runs, which can't wait for the core, so each card on the
 * canvas is asked ahead (and again after it is changed). A field not here yet reads as nothing, and is asked for.
 */
const fields = new Map<string, Record<string, unknown>>();
const asking = new Set<string>();
function fetchFields(entity: string) {
  if (asking.has(entity)) return;
  asking.add(entity);
  ask<Record<string, unknown>>("GET", `/entities/${encodeURIComponent(entity)}/fields`)
    .then((f) => { fields.set(entity, f); }, (e) => console.warn("canvas script: a card's fields —", e))
    .finally(() => asking.delete(entity));
}
function askAhead() {
  if (!libraryAllowed()) return;
  for (const i of (document_() as unknown as Doc).items ?? []) {
    if (i.kind === "card" && typeof i.entity === "string" && !fields.has(i.entity)) fetchFields(i.entity);
  }
}

const library: Library = {
  get(entity, field) {
    const f = fields.get(entity);
    if (!f) { fetchFields(entity); return null; }
    const v = f[field];
    return v === undefined ? null : (v as Value);
  },
  set(entity, field, value) {
    const id = encodeURIComponent(entity);
    const f = fields.get(entity) ?? {};
    const text = value === null ? "" : typeof value === "object" && value && "date" in value ? new Date((value as { date: number }).date).toISOString().slice(0, 10) : String(value);
    const done = (on: boolean) => ask("POST", `/tasks/${id}/done`, { done: on });
    let write: Promise<unknown>;
    if (field === "done") write = done(value === true || /^(true|yes|done)$/i.test(text));
    // "done" as a status means done, whatever its type calls its finished status.
    else if (field === "status" && /^(done|complete|completed)$/i.test(text)) write = done(true);
    else if (field === "status" || field === "due" || field === "start" || field === "title") write = ask("PATCH", `/tasks/${id}`, { [field]: text });
    else { console.warn(`canvas script: a card's “${field}” can't be set`); return; }
    // Kept at once, so the script reads back what it set; the core's answer, after.
    fields.set(entity, { ...f, [field]: value, ...(field === "status" && /^(done|complete|completed)$/i.test(text) ? { done: true } : {}) });
    write.then(() => { fields.delete(entity); fetchFields(entity); refreshCards(); }, (e) => {
      tellDrawer({ talaris: "status", text: `A script couldn't change a card: ${String((e as Error)?.message ?? e)}` });
      fields.delete(entity);
    });
  },
};

// --- the runtime, over whatever document the canvas holds now ---------------------------------

// --- prototypes, here and on every other canvas, in any project (docs/CANVAS-SCRIPT.md, "Prototypes") -----------

/** This canvas's place: an item elsewhere is `project/canvas/item`. */
const here = () => `${where.project}/${where.canvas}`;
/** The other canvases a prototype here is made from lives on, read once and kept: a script can't wait for the core. */
const others = new Map<string, Doc | null>();
const reading_ = new Set<string>();
function otherCanvas(place: string): Doc | null {
  if (others.has(place)) return others.get(place)!;
  void readOther(place);
  return null;
}
async function readOther(place: string) {
  if (reading_.has(place)) return;
  reading_.add(place);
  const [project, canvas] = place.split("/");
  try {
    others.set(place, await ask<Doc>("GET", `/projects/${encodeURIComponent(project ?? "")}/canvases/${encodeURIComponent(canvas ?? "")}`));
  } catch {
    // Gone, or a project archived: what is made from it keeps only its own.
    others.set(place, null);
  } finally {
    reading_.delete(place);
  }
  elsewhereChanged();
}

export interface Listed { id: string; name: string; project: string; projectName: string; canvas: string; canvasTitle: string }
/** Every prototype in the system, from the core: for finding one by name, and for "New from prototype". */
let catalog: Listed[] = [];
const catalogReaders = new Set<() => void>();
export const subscribeCatalog = (f: () => void) => { catalogReaders.add(f); return () => { catalogReaders.delete(f); }; };
async function readCatalog() {
  try { catalog = await ask<Listed[]>("GET", "/prototypes"); } catch { return; }
  for (const f of catalogReaders) f();
}

/** Something elsewhere came or changed: scripts read again, looks drawn again. */
function elsewhereChanged() {
  scriptsSeen = "";
  readScripts();
  redraw();
}

const world = new World(() => document_() as unknown as Doc, otherCanvas);
world.elsewhere = () => catalog.filter((p) => !p.id.startsWith(here() + "/"));
const PASSED_LOOKS = ["fill", "stroke", "textColor", "shape"] as const;
inheritLooksFrom((item) => {
  const out: Looks = {};
  if (!(item as unknown as Record<string, unknown>)["talaris:prototype"]) return out;
  world.here = here();
  for (const r of world.chain({ ref: "item", id: item.id }).slice(1)) {
    const o = world.obj(r);
    if (!o) continue;
    for (const k of PASSED_LOOKS) if (out[k] == null && o[k] != null) out[k] = o[k] as string;
  }
  return out;
});

/**
 * Other open canvases hear when a prototype here changes, and read this one again: a *Task* recolored on its own
 * canvas recolors every task wherever it is open. Across the drawer's canvases, which share an origin.
 */
const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("talaris-prototypes") : null;
let hadPrototypes = false;
onWritten(() => {
  const has = ((document_() as unknown as Doc).items ?? []).some((i) => i["talaris:isPrototype"]);
  if (has || hadPrototypes) channel?.postMessage({ place: here() });
  if (has !== hadPrototypes) void readCatalog();
  hadPrototypes = has;
});
if (channel) channel.onmessage = (e: MessageEvent<{ place?: string }>) => {
  const place = e.data?.place;
  if (!place || place === here()) return;
  void readCatalog();
  if (others.has(place)) { others.delete(place); void readOther(place); }
};
/** Shown again after a while away: what is elsewhere may have changed meanwhile, on another machine too. */
function freshenElsewhere() {
  void readCatalog();
  for (const place of [...others.keys()]) { others.delete(place); void readOther(place); }
}

/** The prototypes to make from: this canvas's, then everyone else's, each with where it lives. */
export function prototypes(): { mine: Listed[]; elsewhere: Listed[] } {
  const d = document_() as unknown as Doc;
  const mine = (d.items ?? []).filter((i) => i["talaris:isPrototype"]).map((i) => ({
    id: i.id, name: world.nameOf(i) || "Untitled", project: where.project, projectName: "", canvas: where.canvas, canvasTitle: String(d.title ?? ""),
  }));
  return { mine, elsewhere: world.elsewhere().map((p) => p as Listed) };
}

export const isPrototype = (itemId: string) => !!world.obj({ ref: "item", id: itemId })?.["talaris:isPrototype"];

/** *Use as prototype*, and taking it back: one undo step. */
export function setPrototypeMark(itemId: string, on: boolean) {
  const o = world.obj({ ref: "item", id: itemId });
  if (!o) return;
  if (on) o["talaris:isPrototype"] = true;
  else delete o["talaris:isPrototype"];
  void commit();
}

/** *New from prototype*: a note made from it, where the canvas was right-clicked. The new note's id. */
export function newFromPrototype(id: string, x: number, y: number): string {
  world.here = here();
  const r = world.create("", Math.round(x), Math.round(y), { ref: "item", id });
  void commit();
  return r.id;
}

/** What it is made from, nearest: its name and, when it's elsewhere, which canvas of which project. */
export function madeFrom(itemId: string): { ref: Ref; name: string; where: string } | null {
  world.here = here();
  const p = world.prototype({ ref: "item", id: itemId });
  if (!p) return null;
  const place = world.placeOf(p);
  const listed = place ? catalog.find((c) => c.id === p.id) : null;
  return { ref: p, name: world.name(p) || "Untitled", where: listed ? `${listed.canvasTitle} · ${listed.projectName}` : place ? "another canvas" : "" };
}

/** No longer made from anything: it keeps only what it sets itself. */
export function detach(itemId: string) {
  const o = world.obj({ ref: "item", id: itemId });
  if (!o || !o["talaris:prototype"]) return;
  delete o["talaris:prototype"];
  void commit();
}

/** Go to a prototype: on this canvas, to it; elsewhere, its canvas opened. */
export function goToPrototype(r: Ref) {
  const place = world.placeOf(r);
  if (!place) { zoom(r, 300); return; }
  const [project, canvas] = place.split("/");
  tellDrawer({ talaris: "open-canvas", canvas: canvas ?? "", project });
}

/** How many on this canvas are made from it, at any depth: asked before a prototype is deleted. */
export function madeFromHere(itemId: string): number {
  return world.items().filter((r) => r.id !== itemId && world.madeFrom(r, { ref: "item", id: itemId })).length;
}

/**
 * A prototype about to go: each item here made from it keeps what it inherits — looks, attributes, its script if it
 * has none — as its own, and is made from what the prototype was made from. In the same undo step as the delete.
 */
export function bakeInherited(itemId: string) {
  const proto: Ref = { ref: "item", id: itemId };
  const p = world.obj(proto);
  if (!p) return;
  for (const r of world.items()) {
    const o = world.obj(r);
    if (!o || r.id === itemId || o["talaris:prototype"] !== itemId) continue;
    for (const k of PASSED_LOOKS) if (o[k] == null && p[k] != null) o[k] = p[k];
    const attrs = { ...((p["talaris:attrs"] as Record<string, unknown> | undefined) ?? {}), ...((o["talaris:attrs"] as Record<string, unknown> | undefined) ?? {}) };
    if (Object.keys(attrs).length) o["talaris:attrs"] = attrs;
    if (!o["talaris:script"] && p["talaris:script"]) o["talaris:script"] = p["talaris:script"];
    if (p["talaris:prototype"]) o["talaris:prototype"] = p["talaris:prototype"];
    else delete o["talaris:prototype"];
  }
}

/** An item's attributes for its pane: its own, and what it inherits, with whose. */
export function attributesOf(r: Ref): { name: string; value: Value; from: string | null }[] {
  world.here = here();
  const out = new Map<string, { name: string; value: Value; from: string | null }>();
  world.chain(r).forEach((x, i) => {
    const attrs = (world.obj(x)?.["talaris:attrs"] as Record<string, unknown> | undefined) ?? {};
    for (const [k, v] of Object.entries(attrs)) if (!out.has(k)) out.set(k, { name: k, value: v as Value, from: i === 0 ? null : world.name(x) || "Untitled" });
  });
  for (const [k, v] of world.defaults) if (!out.has(k)) out.set(k, { name: k, value: v, from: "the canvas" });
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** An attribute set by hand in the pane: a number as a number, yes and no as true and false, the rest as words. */
export function setAttribute(r: Ref, name: string, text: string) {
  const t = text.trim();
  const v: Value = t === "" ? "" : /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : /^(true|yes)$/i.test(t) ? true : /^(false|no)$/i.test(t) ? false : text;
  world.set(r, name, v);
  void commit();
}

/** Whether something it is made from, or the canvas's declared default, has this attribute: *Reset* then means something. */
export function canReset(r: Ref, name: string): boolean {
  world.here = here();
  if (world.defaults.has(name)) return true;
  return world.chain(r).slice(1).some((x) => name in ((world.obj(x)?.["talaris:attrs"] as Record<string, unknown> | undefined) ?? {}));
}

/** *Reset*: its own value taken off, so it inherits again. */
export function resetAttribute(r: Ref, name: string) {
  const o = world.obj(r);
  const attrs = o?.["talaris:attrs"] as Record<string, unknown> | undefined;
  if (!o || !attrs || !(name in attrs)) return;
  delete attrs[name];
  if (!Object.keys(attrs).length) delete o["talaris:attrs"];
  void commit();
}

let runtime: Runtime | null = null;
let scriptsSeen = "";

/** Every script and prototype on the canvas, as one string: when it changes, the scripts are read again. */
function scriptSignature(): string {
  const d = document_() as unknown as Doc;
  const parts: string[] = [String(d["talaris:script"] ?? ""), libraryAllowed() ? "library" : ""];
  for (const list of [d.items, d.links, d.regions]) {
    for (const o of list ?? []) {
      const s = o["talaris:script"], p = o["talaris:prototype"];
      if (s || p) parts.push(`${o.id}|${String(s ?? "")}|${String(p ?? "")}`);
    }
  }
  return parts.join("\n");
}

function readScripts() {
  if (!runtime) return;
  const sig = scriptSignature();
  if (sig === scriptsSeen) return;
  scriptsSeen = sig;
  world.library = libraryAllowed() ? library : null;
  askAhead();
  runtime.reload();
  errors.clear();
  for (const p of runtime.problems()) {
    const first = p.problems.find((d) => d.severity === "error");
    if (first) errors.set(p.owner.id, `Line ${first.line}: ${first.message}`);
  }
  marksChanged(new Map(errors));
}

// --- what changed by hand ------------------------------------------------------------------

type Seen = Map<string, Record<string, unknown>>;
let seen: Seen = new Map();
let seenReading = -1;

function snapshot() {
  const d = document_() as unknown as Doc;
  const m: Seen = new Map();
  for (const o of d.items ?? []) if (o.kind !== "ink") m.set(`item:${o.id}`, JSON.parse(JSON.stringify(o)));
  for (const o of d.links ?? []) m.set(`connector:${o.id}`, JSON.parse(JSON.stringify(o)));
  for (const o of d.regions ?? []) m.set(`region:${o.id}`, JSON.parse(JSON.stringify(o)));
  seen = m;
  seenReading = reading();
}

const LOOKS: Record<string, string> = { text: "text", fill: "fill", stroke: "stroke", textColor: "text color", shape: "shape", image: "picture", label: "label", color: "color", title: "title" };

let handTimer: number | null = null;
function heardChange() {
  if (handTimer !== null) clearTimeout(handTimer);
  handTimer = window.setTimeout(() => { handTimer = null; void handChanges(); }, 400);
}

/** What you changed since it was last looked at: answered with `when … changes`, `when moved`, `when an item enters`. */
async function handChanges() {
  if (!runtime) return;
  readScripts();
  askAhead();
  // Read anew, or put back by undo: not a change anybody made now.
  if (reading() !== seenReading) { snapshot(); return; }
  const before = seen;
  snapshot();
  const now = seen;
  const changes: Change[] = [];
  const moved: Ref[] = [], resized: Ref[] = [];
  for (const [k, o] of now) {
    const [kind, id] = k.split(":", 2) as [Ref["ref"], string];
    const ref: Ref = { ref: kind, id };
    const was = before.get(k);
    if (!was) {
      changes.push({ k: "created", ref });
      if (kind === "connector") changes.push({ k: "connected", link: ref, from: { ref: "item", id: String(o.from) }, to: { ref: "item", id: String(o.to) } });
      continue;
    }
    if (kind === "item") {
      if (was.x !== o.x || was.y !== o.y) moved.push(ref);
      if (was.w !== o.w || was.h !== o.h) resized.push(ref);
    }
    for (const [key, attr] of Object.entries(LOOKS)) {
      if (JSON.stringify(was[key]) !== JSON.stringify(o[key])) changes.push({ k: "attr", ref, attr: key === "text" ? "text" : attr });
    }
    if (kind === "item" && JSON.stringify(was.text) !== JSON.stringify(o.text)) changes.push({ k: "attr", ref, attr: "name" });
    const wa = (was["talaris:attrs"] ?? {}) as Record<string, unknown>, oa = (o["talaris:attrs"] ?? {}) as Record<string, unknown>;
    for (const a of new Set([...Object.keys(wa), ...Object.keys(oa)])) {
      if (JSON.stringify(wa[a]) !== JSON.stringify(oa[a])) changes.push({ k: "attr", ref, attr: a });
    }
    if (kind === "region") {
      const wm = new Set((was.members as string[] | undefined) ?? []), om = new Set((o.members as string[] | undefined) ?? []);
      for (const m of om) if (!wm.has(m)) changes.push({ k: "enters", item: { ref: "item", id: m }, region: ref });
      for (const m of wm) if (!om.has(m)) changes.push({ k: "leaves", item: { ref: "item", id: m }, region: ref });
    }
  }
  for (const [k, was] of before) {
    if (now.has(k) || !k.startsWith("connector:")) continue;
    changes.push({ k: "disconnected", link: { ref: "connector", id: k.slice(10) }, from: { ref: "item", id: String(was.from) }, to: { ref: "item", id: String(was.to) } });
  }
  for (const r of moved) await runtime.moved(r);
  for (const r of resized) await runtime.resized(r);
  await runtime.changedByHand(changes);
}

// --- clicks, hovers, keys ----------------------------------------------------------------------

/** What a pointer is on: an item, a region, a connector, or nothing scripts hear. */
function refAt(target: EventTarget | null): Ref | null {
  const el = target as Element | null;
  const edge = el?.closest?.("[data-link-id]");
  if (edge) return { ref: "connector", id: edge.getAttribute("data-link-id")! };
  const node = el?.closest?.("[data-block-id]");
  if (!node) return null;
  const id = node.getAttribute("data-block-id")!;
  if (id.startsWith("n:")) return { ref: "item", id: id.slice(2) };
  if (node.classList.contains("cv-region")) return { ref: "region", id };
  return null;
}

let press: { ref: Ref; x: number; y: number } | null = null;
let hovered: string | null = null;

function listen() {
  addEventListener("pointerdown", (e) => {
    const r = refAt(e.target);
    press = r && e.button === 0 ? { ref: r, x: e.clientX, y: e.clientY } : null;
  }, true);
  addEventListener("pointerup", (e) => {
    const p = press;
    press = null;
    if (!p || !runtime || inField(e as unknown as KeyboardEvent)) return;
    // A press that moved is a drag, not a click.
    if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 5) return;
    const r = refAt(e.target);
    if (!r || r.id !== p.ref.id) return;
    // Clicked in a note being written: that is writing.
    if ((e.target as Element).closest?.("[data-editing]")) return;
    void runtime.clicked(r);
  }, true);
  addEventListener("dblclick", (e) => {
    if ((e as MouseEvent & { fromScript?: boolean }).fromScript || !runtime) return;
    const r = refAt(e.target);
    if (!r || !runtime.answers({ hat: "double-clicked" }, r)) return;
    // A script answers it: the canvas doesn't also open the note to write in.
    e.preventDefault();
    e.stopPropagation();
    void runtime.doubleClicked(r);
  }, true);
  addEventListener("pointerover", (e) => {
    if (!runtime) return;
    const r = refAt(e.target);
    const key = r ? `${r.ref}:${r.id}` : null;
    if (key === hovered) return;
    const was = hovered;
    hovered = key;
    if (was) {
      const [ref, id] = was.split(":", 2) as [Ref["ref"], string];
      void runtime.unhovered({ ref, id });
    }
    if (r) void runtime.hovered(r);
  }, true);
  onKey("canvas", (e) => {
    if (!runtime || inField(e) || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (!runtime.answers({ hat: "key", key: e.key }, { ref: "canvas", id: String((document_() as unknown as Doc).id ?? "canvas") })) return false;
    void runtime.key(e.key);
    return true;
  });
}

// --- open and closed ------------------------------------------------------------------------

let beatTimer: number | null = null;
let open_ = false;

/**
 * The heartbeat, on the whole second, so every canvas open beats with every other.
 * A canvas hidden (its drawer away) is closed: it hears nothing, and catches nothing up.
 */
function beat() {
  beatTimer = window.setTimeout(() => {
    if (runtime && open_) void runtime.beat(Date.now());
    beat();
  }, 1000 - (Date.now() % 1000) + 5);
}

async function shown(on: boolean) {
  if (!runtime || on === open_) return;
  open_ = on;
  if (on) await runtime.opened();
  else {
    await runtime.closing();
    // What the heartbeat changed is written before the canvas goes.
    void flush();
  }
}

/** Start once the canvas has been read. */
export function startScripts() {
  if (runtime || new URLSearchParams(location.search).has("export")) return;
  world.here = here();
  hadPrototypes = ((document_() as unknown as Doc).items ?? []).some((i) => i["talaris:isPrototype"]);
  void readCatalog();
  runtime = new Runtime(world, host);
  scriptsSeen = "";
  readScripts();
  snapshot();
  subscribe(heardChange);
  listen();
  beat();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") freshenElsewhere();
    void shown(document.visibilityState === "visible");
  });
  addEventListener("pagehide", () => { void shown(false); });
  void shown(document.visibilityState === "visible");
}

export function stopScripts() {
  if (beatTimer !== null) clearTimeout(beatTimer);
  void shown(false);
}
