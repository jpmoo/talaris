// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/*
 * The seam. Hermes' canvas, talking to Talaria's document.
 *
 * `CanvasView.tsx` is forked from Hermes unchanged in shape, and it reads a
 * `Collection` with `properties`, a list of `Member`s with geometry in each
 * one's `context`, and writes through `api.patch("/collections/…")`. Talaria
 * has none of that: it has one file, `canvas.json`, holding `items`, `links`
 * and `regions`, and one endpoint that replaces the whole thing.
 *
 * This module is the translation, and it is deliberately the *only* place that
 * knows both vocabularies — which is what lets the component stay a fork rather
 * than a rewrite. The brief's table, made real:
 *
 *   collection.properties.canvas_notes  ↔  items without a blockId
 *   members, geometry in member.context ↔  items with a blockId
 *   collection.properties.canvas_edges  ↔  links
 *   regions in properties               ↔  regions
 *
 * **What the renderer does not understand, it must not destroy.** The document
 * is held exactly as it arrived and only the three keys above are touched, so a
 * canvas carrying anything this build has never heard of survives a round trip
 * through it. `PUT /canvas/document` is `passthrough` on the daemon's side for
 * the same reason.
 *
 * **`canvas.json` is a contract with a second reader.** Canvas Chat builds and
 * edits canvases through the same file. Whatever is written here has to be
 * exactly what `canvasagent.ts` expects to read, or the chat stops being able
 * to build a canvas — which is a feature that was asked for specifically.
 */

/* ---------------------------------------------------------------- the types
 * Copied from `apps/web/src/api.ts` rather than imported: Hermes runs on a
 * server and Talaria runs on this machine, they are deployed separately, and a
 * build-time dependency between them is the coupling the owner asked not to
 * have. The fork owns its copy.
 */

export interface Block {
  id: string;
  blockTypeId: string;
  collectionKind: string | null;
  content: string | null;
  properties: Record<string, unknown>;
  embeddedAt: string | null;
  embedPending: boolean;
  version: number;
  archivedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * A row from a block search, in the two fields this canvas reads off one.
 *
 * Imported by `CanvasView` and never exported, which the type checker would
 * have said on the first run — see the note in `linux/CLAUDE.md` about `vite
 * build` not typechecking.
 */
export interface BlockSearchResult {
  id: string;
  label: string;
}

/**
 * A type's declared fields.
 *
 * Only the shape the canvas actually reads: it walks the fields looking for a
 * reference pointing at another type, to decide whether one placed block can
 * file under another. Everything else a schema carries is the server's business.
 */
export interface PropertySchema {
  fields: Array<{
    key: string;
    label?: string | null;
    type: string;
    refTypeId?: string | null;
  }>;
}

export interface BlockType {
  id: string;
  name: string;
  iconKey: string | null;
  iconColor: string | null;
  iconSource: string;
  showIcon: boolean;
  propertySchema: PropertySchema | null;
  schemaVersion: number;
  isText: boolean;
  builtin: boolean;
  blockCount?: number;
}

export interface Collection {
  id: string;
  collectionKind: string;
  properties: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface Member {
  membershipId: string;
  position: string;
  context: Record<string, unknown>;
  membershipVersion: number;
  id: string;
  blockTypeId: string | null;
  collectionKind: string | null;
  content: string | null;
  properties: Record<string, unknown>;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface Attachment {
  id: string;
  blockId: string;
  filename: string;
  mime: string;
  size: number;
  createdAt: string;
}

/* ------------------------------------------------------------ the transport
 * XHR, not `fetch`.
 *
 * The Fetch API is not available over `talaria-app://` — Qt gates it on a
 * scheme flag that does not stick in this PySide build, and every call fails as
 * "Failed to fetch", which looks exactly like a dead daemon. The body rides in
 * a header for a second reason recorded in `scheme.py`: reading a real request
 * body segfaults the process.
 */

/*
 * **The canvas lives in a frame inside its drawer, and asks through it.**
 *
 * Only a drawer's main frame can reach the QWebChannel bridge to the process,
 * so the drawer hands its frame one function, `talarisCore`, and every request
 * the canvas makes goes through that. No URL carries a body, so nothing has
 * to be squeezed into a header — the problem Talaria's canvas worked around.
 */
type CoreCall = (method: string, path: string, body?: unknown) => Promise<unknown>;
function talarisCore(): CoreCall {
  const host = window.parent as unknown as { talarisCore?: CoreCall };
  if (window.parent === window || !host.talarisCore) {
    throw new Error("the canvas is open outside its drawer, so it has no core to ask");
  }
  return host.talarisCore;
}

/** Which canvas this frame shows: `?project=…&canvas=…`, set by the drawer. */
const here = new URLSearchParams(location.search);
export const where = { project: here.get("project") ?? "", canvas: here.get("canvas") ?? "" };

export const apiBase = "";

export function ask<T>(method: string, path: string, body?: unknown): Promise<T> {
  return talarisCore()(method, path, body) as Promise<T>;
}

/*
 * Pictures: each a file of the project's, in its `Files/` — so it travels between machines with the rest, is sealed
 * with the project, and is there in the Library — and the item names it by its path.
 *
 * Shown from memory: asked of the core once (`loadPictures`), and drawn from a URL made here, since the frame has no
 * address of its own to fetch a project's file from.
 */
const pictureUrls = new Map<string, string>();
/** A picture not here yet (its file still coming from another machine), or gone: said in its place. */
const NO_PICTURE = "data:image/svg+xml," + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 120"><rect x="1" y="1" width="238" height="118" rx="6" fill="none" stroke="#888" stroke-dasharray="5 5"/>'
  + '<text x="120" y="65" text-anchor="middle" font-family="sans-serif" font-size="13" fill="#888">Picture not here yet</text></svg>');
const CLEAR = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";
const missing = new Set<string>();
export const pictureAt = (name: string) => pictureUrls.get(name) ?? (missing.has(name) ? NO_PICTURE : CLEAR);

const typeOf = (name: string) => ({ jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml" } as Record<string, string>)[
  name.slice(name.lastIndexOf(".") + 1).toLowerCase()] ?? "image/png";

/** The pictures a canvas names and this page has not got, asked for. Whether any came, or is now known to be missing. */
export async function loadPictures(names: string[]): Promise<boolean> {
  let changed = false;
  await Promise.all([...new Set(names)].filter((n) => n && !pictureUrls.has(n)).map(async (name) => {
    try {
      const { data } = await ask<{ data: string }>("GET", `/projects/${where.project}/file/data?path=${encodeURIComponent(name)}`);
      pictureUrls.set(name, URL.createObjectURL(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: typeOf(name) })));
      missing.delete(name);
      changed = true;
    } catch {
      if (!missing.has(name)) { missing.add(name); changed = true; }
    }
  }));
  return changed;
}

const base64 = (bytes: Blob) => new Promise<string>((ok, fail) => {
  const reader = new FileReader();
  reader.onerror = () => fail(new Error("The picture could not be read"));
  reader.onload = () => ok(String(reader.result).split(",", 2)[1] ?? "");
  reader.readAsDataURL(bytes);
});

/** A picture kept in the project's `Files/`: its path there, which is what an item names. */
export async function keep(bytes: Blob, called = ""): Promise<string> {
  const d = new Date(), two = (n: number) => String(n).padStart(2, "0");
  const ext = ({ "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" } as Record<string, string>)[bytes.type] ?? "png";
  // A pasted picture is always called image.png: named for when it came instead. A chosen file keeps its own name.
  const stem = called.replace(/\.[^.]+$/, "");
  const name = stem && !/^(image|blob|unknown)$/i.test(stem) ? stem : `Picture ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}${two(d.getMinutes())}`;
  const { path } = await ask<{ path: string }>("POST", `/projects/${where.project}/files`, { name: `${name}.${ext}`, data: await base64(bytes) });
  pictureUrls.set(path, URL.createObjectURL(bytes));
  return path;
}

/** A picture already in the project's files: its size as it is drawn on the canvas. */
export async function pictureKept(path: string): Promise<{ name: string; w: number; h: number }> {
  await loadPictures([path]);
  const img = new Image();
  img.src = pictureUrls.get(path) ?? "";
  await img.decode().catch(() => { throw new Error("That file is not a picture that can be shown here"); });
  return { name: path, ...drawnAt(img.naturalWidth || 480, img.naturalHeight || 360) };
}
const drawnAt = (W: number, H: number) => {
  const k = Math.min(1, DRAWN.w / W, DRAWN.h / H);
  return { w: Math.max(24, Math.round(W * k)), h: Math.max(24, Math.round(H * k)) };
};

/** No larger than this on its longer side: sharp at any zoom worth having, and a phone's photograph a tenth its size. */
const LARGEST = 2560;
const MOST_BYTES = 6 * 1024 * 1024;
/** How large a new picture is drawn, at most, in canvas units. */
const DRAWN = { w: 480, h: 360 };

/** A picture as given, or made smaller if it is very large (or of a kind not every browser draws), kept; and its size on the canvas. */
export async function keepResized(file: Blob & { name?: string }): Promise<{ name: string; w: number; h: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => { throw new Error("That picture could not be read here"); });
    const W = img.naturalWidth || 480, H = img.naturalHeight || 360;
    const fit = Math.min(1, LARGEST / Math.max(W, H));
    let bytes: Blob = file;
    if (fit < 1 || file.size > MOST_BYTES || !["image/png", "image/jpeg", "image/gif", "image/webp"].includes(file.type)) {
      const sheet = document.createElement("canvas");
      sheet.width = Math.round(W * fit);
      sheet.height = Math.round(H * fit);
      sheet.getContext("2d")!.drawImage(img, 0, 0, sheet.width, sheet.height);
      const as = (type: string) => new Promise<Blob | null>((ok) => sheet.toBlob(ok, type, 0.9));
      // A png keeps its clear parts and its sharp words, unless that makes it a very large file.
      const png = file.type === "image/jpeg" ? null : await as("image/png");
      const made = png && png.size <= MOST_BYTES ? png : await as("image/jpeg");
      if (!made) throw new Error("That picture could not be read here");
      bytes = made;
    }
    return { name: await keep(bytes, file.name), ...drawnAt(W, H) };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/* ------------------------------------------------------------- the routing */

import { rebase } from "./merge.ts";
import { tellDrawer } from "./protocol.ts";

import {
  endIn,
  isNoteId,
  noteIdOf,
  noteOf,
  inheritedLooks,
  LOOK_KEYS,
  getDocument,
  putDocument,
  type CanvasDocument,
  type CanvasItem,
  type InkItem,
  type CanvasLink,
  type CanvasRegion,
} from "./document.ts";

/**
 * The document everything below edits, and the one the canvas draws.
 *
 * Held in one place: `main.tsx` loads it, this edits it, `flush` writes it back, and the component reads it with
 * `useSyncExternalStore` (`subscribe`, `document_`). The component kept a copy of its own in React state, with its own
 * debounce, and took this one back by comparing JSON strings — two copies of every edit, and undo knowing only one of
 * them (spaghetti audit, 2026-12-14).
 */
let held: CanvasDocument = { items: [], links: [], regions: [] };
const readers = new Set<() => void>();
/** Told whenever the document changes: a store for `useSyncExternalStore`. */
export function subscribe(f: () => void): () => void { readers.add(f); return () => { readers.delete(f); }; }
/**
 * The document changed: a new object, so a reader comparing by identity sees it, though some edits are made in place
 * (a card moved, `patchMember`) — and every reader told.
 */
function changed() {
  held = { ...held };
  for (const f of readers) f();
}
/** Drawn again with nothing changed in it: what it inherits from elsewhere (a prototype on another canvas) came or changed. */
export function redraw() { changed(); }

const written = new Set<() => void>();
/** Told after each write the core took: scripts.ts tells other open canvases when a prototype here changed. */
export function onWritten(f: () => void): () => void { written.add(f); return () => { written.delete(f); }; }

/** Bumped as the document is read anew or put back by undo: what was drawn over it is about the one before. */
let readings = 0;
export const reading = () => readings;

export function hold(doc: CanvasDocument) {
  held = doc;
  kept = structuredClone(doc);
  readings++;
  // Read anew: what the next change is undone back to. The steps before it stay.
  if (pending === null) settled = structuredClone(doc);
  changed();
}

/*
 * **Undo, for the whole canvas.** The canvas is one document, and every change to it — a stroke, a card moved, a
 * note written or deleted, a scribble taking things off — comes through `save`. So a step is the document as it
 * was before a change, and a burst of changes (a drag's hundred moves; a scribble's notes, links and cards) is one
 * step: it closes after a second's quiet. Undo writes the document back as it was, and the canvas draws it (`changed`).
 * Kept while the canvas is open, and over another's change to it (Morgan's; a sync's) as far as it can be
 * (`adopt`); leaving it starts it over.
 */
const MOST_STEPS = 200;
const past: CanvasDocument[] = [];
const future: CanvasDocument[] = [];
// A copy, not the document itself: some changes are made to it in place (a card moved, `patchMember`).
let settled: CanvasDocument = structuredClone(held);
let inBurst = false;
/**
 * A step closes after this long with no change — not when it is written (every 250 ms of quiet): written that often,
 * typing at an ordinary pace made a step of every few letters, and undo took many presses for one edit (2026-12-14).
 */
const STEP_QUIET_MS = 1000;
let stepTimer: number | null = null;
/** The document as it would be written, its count aside: what tells a change from a save that changed nothing. */
const sameDoc = (a: CanvasDocument, b: CanvasDocument) => {
  const plain = (d: CanvasDocument) => JSON.stringify({ ...d, "talaris:rev": undefined });
  return plain(a) === plain(b);
};
/**
 * The open step closed: what it is undone back to is the document now. A step that changed nothing — a note touched
 * and left as it was, a save of what was already there — is not kept, or undo would take a press that does nothing.
 */
function closeStep() {
  if (stepTimer !== null) { clearTimeout(stepTimer); stepTimer = null; }
  if (!inBurst) return;
  inBurst = false;
  settled = structuredClone(held);
  const before = past[past.length - 1];
  if (before && sameDoc(before, settled)) past.pop();
  historyChanged();
}
const historyListeners = new Set<() => void>();
/** Told when there is more or less to undo or redo (the toolbars' buttons). */
export function onHistory(f: () => void): () => void { historyListeners.add(f); return () => historyListeners.delete(f); }
const historyChanged = () => { for (const f of historyListeners) f(); };
export const canUndo = () => past.length > 0;
export const canRedo = () => future.length > 0;
function restore(to: CanvasDocument, from: CanvasDocument[], onto: CanvasDocument[]) {
  if (pending !== null) { clearTimeout(pending); pending = null; }
  if (stepTimer !== null) { clearTimeout(stepTimer); stepTimer = null; }
  inBurst = false;
  onto.push(held);
  from.pop();
  // The count the core gave the last save is the one to write over, not the one the old document had.
  held = { ...structuredClone(to), "talaris:rev": (held as Record<string, unknown>)["talaris:rev"] } as CanvasDocument;
  settled = structuredClone(held);
  readings++;
  void write();
  historyChanged();
  changed();
}
// The step still open closed first: so undo takes back what was just done, and never lands on a step that did nothing.
export function undo() { closeStep(); const to = past[past.length - 1]; if (to) restore(to, past, future); }
export function redo() { closeStep(); const to = future[future.length - 1]; if (to) restore(to, future, past); }
export const document_ = () => held;

/** The canvas's ink (ink.ts): its strokes, in the order they were drawn. */
export function inkOf(): InkItem[] {
  return held.items.filter((i) => i.kind === "ink") as unknown as InkItem[];
}

/** Strokes added and taken away, and kept. */
export function changeInk(add: InkItem[], remove: string[]) {
  const gone = new Set(remove);
  held = { ...held, items: [...held.items.filter((i) => !gone.has(i.id)), ...(add as unknown as CanvasItem[])] };
  save();
}

/**
 * The canvas's own background color, kept on its document as `background`
 * (#rrggbb), or none for the theme's. A key the core keeps as it keeps any.
 */
export function setBackground(color: string | null) {
  const next = { ...held } as CanvasDocument & { background?: string };
  if (color) next.background = color;
  else delete next.background;
  held = next;
  save();
}

/*
 * Written on a pause.
 *
 * A drag is a hundred `patch` calls and the document is a whole file; writing
 * each one would mean a hundred rewrites of the same canvas, and the last one
 * is the only one anybody wants. The trailing edge is what matters, so this is
 * a debounce rather than a throttle — and it is flushed on `pagehide` so a
 * panel closed a tenth of a second after a move still saves it.
 */
let pending: number | null = null;
let writing: Promise<unknown> = Promise.resolve();
/** The document as the core last kept it from here (read, or answered to a save): what this page's changes are from. */
let kept: CanvasDocument = structuredClone(held);

function save() {
  changed();
  if (!inBurst) {
    inBurst = true;
    past.push(settled);
    if (past.length > MOST_STEPS) past.shift();
    future.length = 0;
    historyChanged();
  }
  if (stepTimer !== null) clearTimeout(stepTimer);
  stepTimer = window.setTimeout(closeStep, STEP_QUIET_MS);
  if (pending !== null) clearTimeout(pending);
  pending = window.setTimeout(() => {
    pending = null;
    void write();
  }, 250);
}

/**
 * The document written, after any write before it — chained rather than parallel: two whole-document writes racing is
 * exactly the problem the single-document design exists to avoid. A write refused is recovered from here, before the
 * next goes.
 */
function write(): Promise<unknown> {
  writing = writing.then(() => putDocument(held).then((answer) => {
    kept = structuredClone(answer);
    adoptRev(answer);
    for (const f of written) f();
  }, refused));
  return writing;
}

/**
 * A save the core would not take, recovered from without reloading the page — which lost the undo history and any
 * edit made since (spaghetti audit, 2026-12-14). Changed elsewhere since it was read (Morgan, through the MCP; another
 * machine): the newer document is taken and this page's changes laid over it where they do not meet another's.
 * Refused for what it says (the core will not take a child canvas's card off its parent — that is a delete, asked for
 * in the drawer): what the core kept is shown again, which puts the card back, and the drawer says why.
 */
async function refused(err: unknown) {
  const why = String((err as Error)?.message || err);
  console.error("canvas: could not save —", err);
  const stale = why.includes("stale");
  let theirs: CanvasDocument;
  try {
    theirs = await getDocument();
  } catch (again) {
    // Nothing to show instead: what is on screen stays, unsaved, and the next change tries again.
    tellDrawer({ talaris: "status", text: `Not saved: ${String((again as Error)?.message || again)}` });
    return;
  }
  const mine = adopt(theirs, stale);
  tellDrawer({
    talaris: "status",
    text: !stale ? why : mine ? "Changed elsewhere meanwhile: your changes are on the newer canvas" : "Changed elsewhere meanwhile: this is the newer canvas",
  });
}

/**
 * The core's document now (`theirs`) taken as the one held: with this page's unwritten changes laid over it
 * (`keepMine`), or without them. The steps to undo and redo are laid over it the same way, so undo takes back what
 * was done here and leaves what was done elsewhere. Whether any of this page's changes were kept, to be written.
 */
function adopt(theirs: CanvasDocument, keepMine: boolean): boolean {
  const base = kept;
  const over = (d: CanvasDocument) => rebase(base, d, theirs);
  if (pending !== null) { clearTimeout(pending); pending = null; }
  if (stepTimer !== null) { clearTimeout(stepTimer); stepTimer = null; }
  inBurst = false;
  held = keepMine ? over(held) : structuredClone(theirs);
  kept = structuredClone(theirs);
  settled = structuredClone(held);
  // Each stack's last step is the one next to what is held: a step that would now change nothing is dropped.
  for (const steps of [past, future]) {
    const laid: CanvasDocument[] = [];
    let next = held;
    for (const d of steps.map(over).reverse()) if (!sameDoc(d, next)) laid.unshift(next = d);
    steps.splice(0, steps.length, ...laid);
  }
  readings++;
  changed();
  historyChanged();
  const mine = !sameDoc(held, theirs);
  if (mine) void write();
  return mine;
}

export function flush() {
  if (pending !== null) {
    clearTimeout(pending);
    pending = null;
    void write();
  }
  return writing;
}

/**
 * A change made to the document (`document_()`, edited in place), or a whole new one (`next`: a canvas loaded from a
 * file), written now — through the queue every save takes, so it is a step to undo, it waits for any write before
 * it, and the count the core gives it is kept. Writing the document straight (`putDocument`) did none of the three:
 * the change could not be undone, could race a save, and the next save, holding the old count, was refused as stale
 * and the page reloaded (spaghetti audit, 2026-12-14).
 */
export function commit(next?: CanvasDocument): Promise<unknown> {
  if (next) held = { ...next, "talaris:rev": (held as Record<string, unknown>)["talaris:rev"] } as CanvasDocument;
  save();
  closeStep(); // a step of its own, now, rather than a second after
  return flush();
}

/** A change made to the document in place (a script typed in its pane), saved as the canvas's own edits are: a burst of them one step to undo. */
export function edited() { save(); }

/**
 * A change saved that is not a step to undo: a canvas script's heartbeat keeping the canvas current (scripts.ts).
 * What the next step is undone back to takes it in, so undoing what you do next doesn't take the canvas back a beat.
 */
export function saveQuietly() {
  changed();
  if (!inBurst) settled = structuredClone(held);
  // Written now and then, not every beat: a canvas that ticks each second would be a file written, and synced to
  // every machine, each second. A save of anything else writes it at once.
  if (pending !== null) return;
  pending = window.setTimeout(() => {
    pending = null;
    void write();
  }, QUIET_WRITE_MS);
}
const QUIET_WRITE_MS = 10_000;

/** The count the core gave the save, kept for the next one. In place: nothing drawn changes, so no reader is told. */
function adoptRev(kept: CanvasDocument | undefined) {
  const rev = (kept as Record<string, unknown> | undefined)?.["talaris:rev"];
  if (typeof rev === "number") (held as Record<string, unknown>)["talaris:rev"] = rev;
}
addEventListener("pagehide", () => void flush());

/**
 * Hermes' note shape, back into an item — **merged, never rebuilt.**
 *
 * Talaria's items carry more than Hermes' canvas can say: where the words sit
 * across the box and down it, what color the ink is, and (for a note) an
 * outline. The Mac draws all of it. Rebuilding an item from the note handed
 * back would drop every one of them, so moving a sticky an inch would quietly
 * flatten a canvas somebody arranged on the Mac.
 *
 * The item that is already there is the base and only the fields Hermes manages
 * are laid over it. That is the repo's rule about unknown fields, applied to a
 * renderer instead of an importer: what it does not understand, it must not
 * destroy.
 */
function itemFromNote(note: Record<string, unknown>, was: CanvasItem | undefined): CanvasItem {
  const id = noteIdOf(String(note.id));
  if (was?.kind === "card") return cardFromNote(note, was);
  const base: CanvasItem = was ?? { id, x: 0, y: 0, w: 200, h: 120 };
  const item = itemOverlaid(note, base, id);
  if (was) keepInherited(item, note, was);
  /*
   * The entity a note stands for. Said only when the note says it: a string
   * links, `null` is "Unlink" and takes the key off, and a note that does not
   * mention it keeps whatever the item had — the spread above already carried
   * it, so this is the one field that has to be able to go away.
   */
  if (typeof note.entity === "string") item.entity = note.entity;
  else if (note.entity === null) delete item.entity;
  return item;
}

/**
 * An entity card, back from the component — **only what changed.**
 *
 * A card has no words of its own and most of a note's keys mean nothing to it,
 * yet the overlay below writes every one of them: `text` from its last-known
 * title, `fill: null` for a paper nobody chose. So the item is compared with
 * what an untouched round trip would have given, and a key is written only
 * where the component handed back something different — a move, a resize, a
 * color somebody picked. The rest stays byte-identical, absent keys included.
 *
 * The entity is never let go here: a card *is* its entity, so an "Unlink" that
 * reached one would leave a card showing nothing.
 */
function cardFromNote(note: Record<string, unknown>, was: CanvasItem): CanvasItem {
  const id = was.id;
  const untouched = itemOverlaid(noteOf(was) as unknown as Record<string, unknown>, was, id) as unknown as Record<string, unknown>;
  const next = itemOverlaid(note, was, id) as unknown as Record<string, unknown>;
  const item = { ...was } as unknown as Record<string, unknown>;
  for (const key of Object.keys(next)) {
    // Its words are its entity's, and the note's copy of them is the title as
    // it was when the component was last handed the document — stale as soon
    // as `keepSeen` has learned a new one.
    if (key === "text") continue;
    if (JSON.stringify(next[key]) !== JSON.stringify(untouched[key])) item[key] = next[key];
  }
  return item as unknown as CanvasItem;
}

/**
 * What a card last looked like, kept current.
 *
 * Written only when the core's answer differs from what the item already says,
 * so a canvas of cards that have not changed is never rewritten by being drawn.
 * Every card on this canvas showing the entity is brought up to date together.
 */
export function keepSeen(entity: string, seen: { title: string; kind: string }) {
  let changed = false;
  for (const item of held.items) {
    if (item.kind !== "card" || item.entity !== entity) continue;
    if (item.seen?.title === seen.title && item.seen?.kind === seen.kind) continue;
    // Spread, so anything else a newer build keeps in `seen` survives.
    item.seen = { ...(item.seen ?? {}), ...seen };
    changed = true;
  }
  if (changed) save();
}

/**
 * A look the item had none of, handed back as its prototype's (`noteOf` draws it so): still none of its own, or the
 * prototype's next change would not reach it.
 */
function keepInherited(item: CanvasItem, note: Record<string, unknown>, was: CanvasItem) {
  const from = inheritedLooks(was) as Record<string, unknown>;
  const own = was as unknown as Record<string, unknown>;
  const out = item as unknown as Record<string, unknown>;
  for (const [key, noteKey] of LOOK_KEYS) {
    if (own[key] !== undefined && own[key] !== null) continue;
    if (from[key] === undefined || from[key] === null || note[noteKey] !== from[key]) continue;
    if (key in own) out[key] = own[key];
    else delete out[key];
  }
}

function itemOverlaid(note: Record<string, unknown>, base: CanvasItem, id: string): CanvasItem {
  return {
    ...base,
    id,
    x: Number(note.x) || 0,
    y: Number(note.y) || 0,
    w: Number(note.w) || base.w,
    h: Number(note.h) || base.h,
    text: typeof note.text === "string" ? note.text : base.text,
    shape: typeof note.shape === "string" ? note.shape : base.shape,
    // `color` on the way in, `fill` in the file — one of the three names that
    // differ between the vocabularies.
    fill: "color" in note ? ((note.color as string) ?? null) : base.fill,
    stroke: "stroke" in note ? ((note.stroke as string) ?? null) : base.stroke,
    strokeWidth: "strokeWidth" in note ? (note.strokeWidth as number) : base.strokeWidth,
    strokeStyle: "strokeStyle" in note ? (note.strokeStyle as string) : base.strokeStyle,
    hAlign: "hAlign" in note ? (note.hAlign as string) : base.hAlign,
    vAlign: "vAlign" in note ? (note.vAlign as string) : base.vAlign,
    textColor: "textColor" in note ? ((note.textColor as string) ?? null) : base.textColor,
    /*
     * The picture, which the two sides hold differently and which is therefore
     * left alone.
     *
     * Talaria stores a file name in `canvas-images/`; Hermes' note carries the
     * bytes as a data URI, "passing through rather than living" as its own
     * comment puts it. Until that is wired up, a note's image is whatever the
     * file already said — never overwritten with a shape this build has not
     * taught the component to produce.
     */
    /*
     * The picture, by name.
     *
     * What comes back is the component's shape — `{name, mime, data}` where
     * `data` is a URL — or `imageName` when somebody has just chosen between
     * several. The file stores the name and nothing else, so either one is read
     * for it and the untouched case keeps whatever the item already had.
     */
    image:
      typeof note.imageName === "string"
        ? note.imageName
        : ((note.image as { name?: string } | null)?.name ?? base.image),
    images: Array.isArray(note.images) ? (note.images as string[]) : base.images,
    showImage: typeof note.showImage === "boolean" ? note.showImage : base.showImage,
  };
}

function linkFromEdge(edge: Record<string, unknown>): CanvasLink {
  return {
    id: String(edge.id),
    from: endIn(held, String(edge.from)),
    to: endIn(held, String(edge.to)),
    bendX: edge.bendX as number | undefined,
    bendY: edge.bendY as number | undefined,
    color: (edge.color as string) ?? null,
    width: edge.width as number | undefined,
    style: edge.dash as string | undefined,
  };
}

/**
 * Properties, written back into the document.
 *
 * Only the three keys this build understands are read out of the patch. A
 * property it has never heard of is left where it was rather than being
 * dropped, which is the same promise the interchange importer makes about
 * unknown fields.
 */
function patchProperties(props: Record<string, unknown>) {
  if (Array.isArray(props.canvas_notes)) {
    const blocks = held.items.filter((i) => i.blockId);
    const was = new Map(held.items.filter((i) => !i.blockId).map((i) => [i.id, i]));
    const notes = (props.canvas_notes as Record<string, unknown>[]).map((note) =>
      itemFromNote(note, was.get(noteIdOf(String(note.id)))),
    );
    /*
     * A child canvas's card stays, whatever the component left out: a child
     * leaves its parent only by being deleted in the drawer, and the core
     * refuses a save that drops one. Clear sent them all away, the save was
     * refused, and the canvas looked cleared until it was opened again.
     */
    const listed = new Set(notes.map((i) => i.id));
    // Drawn from the document, so the card is back on screen as soon as this is held.
    const children = held.items.filter((i) => !i.blockId && i.kind === "canvas" && !listed.has(i.id));
    // Ink is never among the notes (document.ts, `notesOf`): kept as it is, or every note's save dropped it.
    const ink = held.items.filter((i) => i.kind === "ink");
    held.items = [...blocks, ...notes.filter((i) => i.kind !== "ink"), ...children, ...ink];
  }
  if (Array.isArray(props.canvas_edges)) {
    held.links = (props.canvas_edges as Record<string, unknown>[]).map(linkFromEdge);
  }
  if (Array.isArray(props.canvas_regions)) {
    // Merged onto what was there, not rebuilt from what came back.
    //
    // The component knows four things about a region — id, title, colour and
    // members — and a region in the file has five more: its alignment, its text
    // colour, and the three that describe its outline. Replacing the object
    // with the four dropped the other five on every write, so a canvas made in
    // the macOS app lost its region styling the first time anything moved here.
    //
    // The same care `itemFromNote` takes, for the same reason.
    const was = new Map(held.regions.map((r) => [r.id, r]));
    held.regions = (props.canvas_regions as Record<string, unknown>[]).map((region) => {
      const id = String(region.id);
      return {
        ...(was.get(id) ?? { id, members: [] }),
        id,
        title: typeof region.title === "string" ? region.title : "",
        fill: (region.color as string) ?? null,
        members: ((region.memberIds as string[]) ?? []).map((end) => endIn(held, end)),
      };
    });
  }
  save();
}

function patchMember(blockId: string, context: Record<string, unknown>) {
  const item = held.items.find((i) => i.blockId === blockId);
  if (!item) return;
  const c = context.context as Record<string, unknown> | undefined;
  const from = c ?? context;
  if (typeof from.x === "number") item.x = from.x;
  if (typeof from.y === "number") item.y = from.y;
  if (typeof from.w === "number") item.w = from.w;
  if (typeof from.h === "number") item.h = from.h;
  if ("fill" in from) item.fill = (from.fill as string) ?? null;
  if ("stroke" in from) item.stroke = (from.stroke as string) ?? null;
  if (typeof from.strokeWidth === "number") item.strokeWidth = from.strokeWidth;
  if (typeof from.strokeStyle === "string") item.strokeStyle = from.strokeStyle;
  if (typeof from.shape === "string") item.shape = from.shape;
  // Only when said. A context that does not mention alignment is not a context
  // that cleared it — see `itemFromNote`.
  // A member's picture arrives as a name when it was chosen, and as a URL when
  // the context was simply handed back; only the name means anything in a file.
  if (typeof from.imageName === "string") item.image = from.imageName;
  if (Array.isArray(from.images)) item.images = from.images as string[];
  if (typeof from.showImage === "boolean") item.showImage = from.showImage;
  if (typeof from.hAlign === "string") item.hAlign = from.hAlign;
  if (typeof from.vAlign === "string") item.vAlign = from.vAlign;
  if ("textColor" in from) item.textColor = (from.textColor as string) ?? null;
  save();
}

function addMember(body: Record<string, unknown>) {
  const blockId = String(body.blockId);
  if (held.items.some((i) => i.blockId === blockId)) return;
  const c = (body.context as Record<string, unknown>) ?? {};
  const picture = typeof c.image === "string" ? c.image : null;
  held.items.push({
    id: `i${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    x: Number(c.x) || 0,
    y: Number(c.y) || 0,
    w: Number(c.w) || 200,
    h: Number(c.h) || 90,
    blockId,
    // A note converted into a block keeps the picture it had — see the note at
    // the call site.
    ...(picture ? { image: picture, images: [picture], showImage: true } : {}),
  });
  save();
}

function dropMember(id: string) {
  // A note and a block are removed the same way from the component's side, so
  // both ends of the vocabulary are accepted here.
  const itemId = isNoteId(id) ? noteIdOf(id) : null;
  held.items = held.items.filter((i) => (itemId ? i.id !== itemId : i.blockId !== id));
  held.links = held.links.filter(
    (l) => held.items.some((i) => i.id === l.from) && held.items.some((i) => i.id === l.to),
  );
  save();
}

class Unsupported extends Error {}

/**
 * The component's `api`, answered locally.
 *
 * Every path the canvas asks for is either a document edit — answered here,
 * with no round trip — or a question only the daemon can answer, which is
 * forwarded. Anything else throws by name rather than silently doing nothing:
 * a canvas that quietly ignores a call is a canvas that loses somebody's work
 * without saying so.
 */
async function route<T>(method: string, path: string, body?: unknown): Promise<T> {
  const at = path.split("?")[0];
  const member = /^\/collections\/[^/]+\/members\/(.+)$/.exec(at);
  const members = /^\/collections\/[^/]+\/members$/.test(at);
  const collection = /^\/collections\/[^/]+$/.test(at);

  if (method === "PATCH" && collection) {
    patchProperties((body ?? {}) as Record<string, unknown>);
    return undefined as T;
  }
  if (method === "PATCH" && member) {
    patchMember(decodeURIComponent(member[1]), (body ?? {}) as Record<string, unknown>);
    return undefined as T;
  }
  if (method === "POST" && members) {
    addMember((body ?? {}) as Record<string, unknown>);
    return undefined as T;
  }
  if (method === "DELETE" && member) {
    dropMember(decodeURIComponent(member[1]));
    return undefined as T;
  }
  /*
   * Making a real block out of a note — "Convert to…".
   *
   * The component builds Hermes' own create payload: a title, and prose in
   * whichever property that type declares for it. **Talaria must not send
   * that.** Reaching Hermes outside the interchange is the standing
   * instruction, and guessing which property holds a body is precisely the kind
   * of guess the format exists to answer.
   *
   * So the text is reassembled and handed to the daemon's `/capture`, which
   * reads the type's *note profile* to decide where prose goes — `properties`
   * when the profile names a slot, and the title when it names none, "which is
   * ugly and is still better than a capture that silently ate most of what was
   * selected". From there it goes out through `/write` and the binding, which
   * is also what makes it survive being done offline: the write queues and
   * leaves on reconnect.
   *
   * Whether the whole note is the body or only its first line is a title is the
   * component's own distinction, and it has already made it: a text type gets
   * `content`, anything else gets `properties`.
   */
  if (method === "POST" && at === "/blocks") {
    // Turning a note into a library block is the Hermes plugin's to offer.
    throw new Unsupported("Making a block from a note comes with the Hermes plugin.");
  }

  /*
   * The types, which the daemon answers from the mirror.
   *
   * Forwarded rather than translated: the daemon's `/types` already returns the
   * shape this needs. Its absence was invisible in the worst way — the fork asks
   * for types once, on load, and swallows a failure, so "Convert to…" simply had
   * nothing under it and looked like a menu that ended there.
   */
  // No block types and no tags without a plugin that brings them.
  if (method === "GET" && (at === "/types" || at === "/tags")) return [] as T;
  throw new Unsupported(`the canvas asked for ${method} ${at}, which Talaris has no answer for`);
}

export const api = {
  get: <T>(p: string) => route<T>("GET", p),
  post: <T>(p: string, b?: unknown) => route<T>("POST", p, b ?? {}),
  patch: <T>(p: string, b?: unknown) => route<T>("PATCH", p, b ?? {}),
  del: <T>(p: string) => route<T>("DELETE", p),
  /**
   * Not this way.
   *
   * Hermes uploads bytes to `/blocks/:id/attachments` after a block exists.
   * That is Hermes' own route and reaching it is the one thing this fork must
   * not do — and it is unnecessary now besides: a picture travels *with* the
   * create, as an interchange attachment value, named on the body and resolved
   * by the daemon which already holds the file. See `POST /blocks` above.
   */
  upload: <T>(_p: string, _form: FormData): Promise<T> => {
    throw new Unsupported("a picture travels with the create — see POST /blocks in api.ts");
  },
};
