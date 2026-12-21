// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/*
 * `canvas.json`, and the shape Hermes' canvas expects to see.
 *
 * One document, held whole. The daemon's own note on the file says why there is
 * no merge and no read-set: "Every distributed-document problem this project has
 * met came from a canvas that was two documents; this one is one." The same
 * holds here — this module never patches fields into a document it has not got.
 */
import { ask, pictureAt, where, type Collection, type Member } from "./api.ts";

/** A file name to a content type, for the shape the component expects. */
function mimeOf(name: string): string {
  const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  return { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
           webp: "image/webp", heic: "image/heic", tiff: "image/tiff" }[ext] ?? "image/png";
}

/**
 * A stroke of ink (ink.ts): an item like any other, so it syncs between machines on its own, one record each.
 * Its box (`x`, `y`, `w`, `h`) bounds it; its points are relative to `x`, `y`, each [x, y, pressure 0–1].
 */
export interface InkItem {
  id: string;
  kind: "ink";
  x: number;
  y: number;
  w: number;
  h: number;
  points: [number, number, number][];
  color: string;
  /** The width at full pressure, in canvas units. */
  width: number;
  /** A highlighter's: wide, see-through, drawn beneath the pen's. */
  tool?: "pen" | "highlighter";
}

export interface CanvasItem {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  text?: string;
  shape?: string;
  fill?: string | null;
  stroke?: string | null;
  strokeWidth?: number;
  strokeStyle?: string;
  hAlign?: string;
  vAlign?: string;
  textColor?: string | null;
  image?: string | null;
  /**
   * Every picture on this node, when it has more than one.
   *
   * Talaria's own key, and an addition rather than a change: `image` stays the
   * one being shown, so anything that has never heard of this — Canvas Chat,
   * the Mac, an older build — keeps working and keeps showing the same picture.
   */
  images?: string[];
  /** Show the picture instead of the card. Absent means "if there is one". */
  showImage?: boolean;
  /**
   * The entity this note stands for, by id — DESIGN.md, "Entities". Absent on
   * a note that is only a note; never set on a placed block or a child canvas.
   */
  entity?: string;
  blockId?: string | null;
  /**
   * What the item is — the model's `ItemKind`. Absent is a note. `card` shows
   * the entity named by `entity` live, and is drawn from the core rather than
   * from `text`; `seen` is what it last looked like, for before the core has
   * answered and for after the entity is gone.
   */
  kind?: string;
  seen?: { title?: string; kind?: string; [key: string]: unknown };
}

export interface CanvasLink {
  id: string;
  from: string;
  to: string;
  bendX?: number;
  bendY?: number;
  color?: string | null;
  width?: number;
  style?: string;
}

export interface CanvasRegion {
  id: string;
  members: string[];
  title?: string;
  hAlign?: string;
  textColor?: string | null;
  fill?: string | null;
  stroke?: string | null;
  strokeWidth?: number;
  strokeStyle?: string;
}

export interface CanvasDocument {
  items: CanvasItem[];
  links: CanvasLink[];
  regions: CanvasRegion[];
  /** Anything this build has never heard of, carried through untouched. */
  [unknown: string]: unknown;
}

/** One placed block, as the mirror knows it. */
export interface Linked {
  id: string;
  missing: boolean;
  title?: string;
  typeId?: string | null;
  status?: string | null;
  url?: string | null;
  archived?: boolean;
}

const canvasPath = () => `/projects/${where.project}/canvases/${where.canvas}`;
export const getDocument = () => ask<CanvasDocument>("GET", canvasPath());
/** Saved, the core answers the document as kept — with its new `talaris:rev`, the count the next save must send. */
export const putDocument = (doc: CanvasDocument) => ask<CanvasDocument>("PUT", canvasPath(), doc);
/*
 * Library blocks placed on a canvas are a plugin's to describe. Until one is
 * installed every such item is honestly missing, and is drawn from what it
 * last looked like rather than dropped.
 */
export const getLinked = (_ids: string[]) => Promise.resolve([] as Linked[]);

/*
 * The two vocabularies.
 *
 * An item with no `blockId` is a note the canvas owns; an item with one stands
 * for a block that lives in the library. Hermes keeps the first kind in
 * `properties.canvas_notes` and the second as collection members with their
 * geometry in `member.context`, so that is the shape handed to the component —
 * and every field name below is Hermes' name for the same thing, which is what
 * makes the fork work without touching the component.
 */

const NOTE_ID = (id: string) => `n:${id}`;
export const isNoteId = (id: string) => id.startsWith("n:");
export const noteIdOf = (id: string) => (isNoteId(id) ? id.slice(2) : id);

/**
 * `properties.canvas_notes` — the notes, in Hermes' field names.
 *
 * Three of those names differ from Talaria's and all three matter: a note's id
 * carries an `n:` prefix in the component (it is how a note end is told from a
 * block end on a link), its paper color is `color` rather than `fill`, and its
 * members list is `memberIds`. Getting the first one wrong drew every region
 * around nothing; getting the second wrong drew every sticky white.
 */
function notesOf(doc: CanvasDocument) {
  // Ink is drawn by the canvas itself (ink.ts), not handed to the component as a note.
  return doc.items.filter((item) => !item.blockId && item.kind !== "ink").map(noteOf);
}

/** The looks a canvas script prototype passes on (docs/CANVAS-SCRIPT.md, "Prototypes"), by the item's own keys. */
export type Looks = { fill?: string | null; stroke?: string | null; textColor?: string | null; shape?: string | null };
export const LOOK_KEYS = [["fill", "color"], ["stroke", "stroke"], ["textColor", "textColor"], ["shape", "shape"]] as const;
let inherited: (item: CanvasItem) => Looks = () => ({});
/**
 * Where an item's inherited looks come from: its prototype, here or on another canvas — scripts.ts knows. Drawn
 * where the item sets none of its own, and never written back into it (`itemFromNote`), so a prototype changed later
 * still changes it.
 */
export function inheritLooksFrom(f: (item: CanvasItem) => Looks) { inherited = f; }
export const inheritedLooks = (item: CanvasItem): Looks => inherited(item);

/**
 * One item, as the note the component is handed.
 *
 * Exported so the way back can ask what an untouched item would have looked
 * like — an entity card keeps only the fields that actually changed, so a
 * round trip through the component writes nothing it did not mean to.
 */
export function noteOf(item: CanvasItem) {
  const from = inherited(item);
  return {
    id: NOTE_ID(item.id),
    x: item.x,
    y: item.y,
    w: item.w,
    h: item.h,
    // A child canvas or a link to one is drawn as a note carrying the
    // canvas's title; `main.tsx` opens it on a double-click. An entity card
    // carries its last-known title the same way, though it draws its own body.
    text: item.text ?? item.seen?.title ?? "",
    // An absent shape is the rounded default — a name nobody wrote, not
    // "plain". Reading it as plain saved every rounded box as bare text on
    // its first save, which is how new shapes seemed not to work.
    shape: item.shape ?? from.shape ?? (item.kind?.startsWith("canvas") ? "rectangle" : undefined),
    color: item.fill ?? from.fill ?? null,
    stroke: item.stroke ?? from.stroke ?? null,
    strokeWidth: item.strokeWidth,
    strokeStyle: item.strokeStyle,
    hAlign: item.hAlign,
    vAlign: item.vAlign,
    textColor: item.textColor ?? from.textColor ?? null,
    /*
     * The picture, in the shape the component reads.
     *
     * Hermes carries a note's image inline — `{name, mime, data}`, where
     * `data` is a data URI, because on that side the bytes ride on the
     * collection itself. Talaria keeps the file beside the document and the
     * item names it, which is the arrangement Hermes' own comment says it
     * envies: "the same argument Talaria's canvas made for keeping its
     * pictures beside the document rather than in it."
     *
     * So the shape is met without the bytes: `data` is the URL the daemon
     * serves it at. `<img src>` cannot tell the difference, and a canvas of
     * twenty photographs stays a canvas of twenty file names.
     */
    image: item.image
      ? { name: item.image, mime: mimeOf(item.image), data: pictureAt(item.image) }
      : null,
    /** Which pictures this node has to choose from, when it has several. */
    images: item.images ?? (item.image ? [item.image] : []),
    /** …and which of them it is wearing, by name rather than by URL. */
    imageName: item.image ?? null,
    showImage: item.showImage,
    // Only when there is one, so a note that is no entity hands back no key
    // and `itemFromNote` leaves the item exactly as it found it.
    ...(typeof item.entity === "string" ? { entity: item.entity } : {}),
  };
}

/** `properties.canvas_edges` — links, with Hermes' end names. */
function edgesOf(doc: CanvasDocument) {
  return doc.links.map((link) => ({
    id: link.id,
    // A link end is an item id; the component addresses notes as `n:<id>` and
    // blocks by their block id, so the ends are translated on the way out and
    // back again on the way in.
    from: endOut(doc, link.from),
    to: endOut(doc, link.to),
    bendX: link.bendX,
    bendY: link.bendY,
    color: link.color ?? undefined,
    width: link.width,
    dash: link.style,
  }));
}

function endOut(doc: CanvasDocument, itemId: string) {
  const item = doc.items.find((i) => i.id === itemId);
  if (item) return item.blockId ? item.blockId : NOTE_ID(itemId);
  // A region, which is a legitimate end: dropping a node on a region connects
  // to the region, and the component addresses one by its bare id — `rectOf`
  // looks regions up directly. Prefixing it would make the line point at a note
  // that does not exist, and the edge would silently not draw.
  if (doc.regions.some((rg) => rg.id === itemId)) return itemId;
  return NOTE_ID(itemId);
}

/** The other direction: what the component calls an end, as an item id. */
export function endIn(doc: CanvasDocument, end: string) {
  if (isNoteId(end)) return noteIdOf(end);
  if (doc.regions.some((rg) => rg.id === end)) return end;
  const item = doc.items.find((i) => i.blockId === end);
  return item?.id ?? end;
}

export function toCollection(doc: CanvasDocument): Collection {
  return {
    // A canvas rather than a collection: there is one, it is this file, and the
    // id is only ever used to build a URL this adapter answers itself.
    id: "canvas",
    collectionKind: "canvas",
    properties: {
      canvas_notes: notesOf(doc),
      canvas_edges: edgesOf(doc),
      // A region names its members the way the component addresses them, and
      // calls the list `memberIds`. Talaria stores item ids in `members`; the
      // two are the same set said differently.
      canvas_regions: doc.regions.map((region) => ({
        id: region.id,
        title: region.title ?? "",
        color: region.fill ?? undefined,
        memberIds: (region.members ?? []).map((id) => endOut(doc, id)),
      })),
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    version: 1,
  };
}

export function toMembers(doc: CanvasDocument, linked: Linked[]): Member[] {
  const known = new Map(linked.map((l) => [l.id, l]));
  return doc.items
    .filter((item) => item.blockId)
    .map((item, at) => {
      const block = known.get(item.blockId as string);
      return {
        membershipId: item.id,
        position: String(at),
        // Geometry lives in the membership on Hermes' side, which is exactly
        // where the component looks for it.
        context: {
          x: item.x,
          y: item.y,
          w: item.w,
          h: item.h,
          // `color` is the component's name for it — see `notesOf`.
          color: item.fill ?? null,
          // A placed block can be shown as its picture instead of as a card —
          // `showImage` is Hermes' own switch for exactly this, and it calls it
          // "a fact about this node rather than about the block: the same task
          // can be a card on one canvas and its photograph on another".
          image: item.image ? pictureAt(item.image) : null,
          images: item.images ?? (item.image ? [item.image] : []),
          imageName: item.image ?? null,
          showImage: item.showImage === true,
          hAlign: item.hAlign,
          vAlign: item.vAlign,
          textColor: item.textColor ?? null,
          stroke: item.stroke ?? null,
          strokeWidth: item.strokeWidth,
          strokeStyle: item.strokeStyle,
          shape: item.shape,
        },
        membershipVersion: 1,
        id: item.blockId as string,
        blockTypeId: block?.typeId ?? null,
        collectionKind: null,
        // The title, which is all a Talaria node shows. A block the mirror has
        // never heard of says so rather than rendering as an empty card — the
        // daemon draws that distinction deliberately and it would be a shame to
        // throw it away here.
        content: block?.missing === false ? (block.title ?? "") : null,
        properties: {
          talaria_status: block?.status ?? null,
          talaria_url: block?.url ?? null,
          talaria_archived: block?.archived ?? false,
          talaria_missing: block?.missing ?? true,
        },
        version: 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    });
}
