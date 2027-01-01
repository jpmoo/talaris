// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/*
 * A canvas document as a script sees it: items, connectors and regions with
 * attributes, built-in and their own.
 *
 * The document is the canvas's own `canvas.json`, changed in place. What a script
 * adds is kept under `talaris:` keys (docs/CANVAS-SCRIPT.md, "How it's stored"), so
 * a build that has never heard of scripts carries it through untouched. Everything
 * changed is noted, for the runtime to answer with `when … changes` and the rest.
 */
import { dropClip, takeClip, type Clip } from "./clip.js";
import { ScriptError, isDate, isRef, type Ref, type Value } from "./values.js";

/* The document, loosely: the canvas's types live in @talaris/model, and this must not lose a key it doesn't know. */
export type Obj = Record<string, unknown> & { id: string };
export interface Doc {
  id?: string;
  title?: string;
  items: Obj[];
  links: Obj[];
  regions: Obj[];
  [key: string]: unknown;
}

export const SCRIPT = "talaris:script";
export const ATTRS = "talaris:attrs";

/** Something saved from a canvas under a name, to bring in on any (docs/CANVAS-SCRIPT.md, "Scraps"). */
export interface Scrap { name: string; here?: boolean; clip: Clip }

export type Change =
  | { k: "attr"; ref: Ref; attr: string }
  | { k: "enters"; item: Ref; region: Ref }
  | { k: "leaves"; item: Ref; region: Ref }
  | { k: "created"; ref: Ref }
  | { k: "deleted"; ref: Ref }
  | { k: "connected"; link: Ref; from: Ref; to: Ref }
  | { k: "disconnected"; link: Ref; from: Ref; to: Ref };

/** A task's or a page's fields, from the Library, when the canvas allows it. */
export interface Library {
  get(entity: string, field: string): Value;
  set(entity: string, field: string, value: Value): void;
}

/** An item's looks, by attribute and its own key: what `stamp … like …` gives. */
const LOOKS: Record<string, string> = { fill: "fill", stroke: "stroke", "text color": "textColor", shape: "shape" };
const ITEM_KEYS: Record<string, string> = { x: "x", y: "y", width: "w", height: "h", ...LOOKS, picture: "image" };
const LINK_KEYS: Record<string, string> = { label: "label", color: "color", width: "width", style: "style" };
const REGION_KEYS: Record<string, string> = { title: "title", fill: "fill", stroke: "stroke", "text color": "textColor" };
const NUMERIC = new Set(["x", "y", "width", "height"]);
const READ_ONLY = new Set(["kind", "region", "connectors", "card", "members"]);

let counter = 0;
const newId = (prefix: string) => `${prefix}${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Values kept in JSON keep their kind: a date stays a date. */
const store = (v: Value): unknown => v;
const load = (v: unknown): Value => (v === undefined ? null : (v as Value));

export class World {
  changes: Change[] = [];
  /** Counts every change, the ones `changes` doesn't name too (hidden, in front): the runtime saves when it moves. */
  edits = 0;
  selection: string[] = [];
  /** Declared defaults, from the canvas script's `attribute` lines. */
  defaults = new Map<string, Value>();
  library: Library | null = null;
  /** The scraps that can be brought in, and which were saved from this canvas: for making one by name. */
  scraps: () => Scrap[] = () => [];
  /** A scrap just put down by a script: the page brings its pictures over from another project. */
  broughtIn: (scrap: Scrap, items: Obj[]) => void = () => {};

  private readonly source: () => Doc;

  /**
   * `doc`: the document, or how to get the one held now — a canvas page replaces it whole on undo and on reading it
   * anew, and a script waiting through that must change the new one.
   */
  constructor(doc: Doc | (() => Doc)) {
    this.source = typeof doc === "function" ? doc : () => doc;
  }

  get doc(): Doc {
    const d = this.source();
    d.items ??= [];
    d.links ??= [];
    d.regions ??= [];
    return d;
  }

  // --- finding -----------------------------------------------------------------

  items(): Ref[] {
    return this.doc.items.filter((i) => i.kind !== "ink").map((i) => ({ ref: "item", id: i.id }));
  }
  connectors(): Ref[] { return this.doc.links.map((l) => ({ ref: "connector", id: l.id })); }
  regions(): Ref[] { return this.doc.regions.map((r) => ({ ref: "region", id: r.id })); }

  obj(r: Ref): Obj | null {
    switch (r.ref) {
      case "item": return this.doc.items.find((i) => i.id === r.id) ?? null;
      case "connector": return this.doc.links.find((l) => l.id === r.id) ?? null;
      case "region": return this.doc.regions.find((x) => x.id === r.id) ?? null;
      case "canvas": return this.doc as unknown as Obj;
      default: return null;
    }
  }

  exists(r: Ref): boolean { return r.ref === "canvas" || r.ref === "card" || this.obj(r) !== null; }

  itemNamed(name: string): Ref | null {
    const n = name.trim().toLowerCase();
    const i = this.doc.items.find((x) => x.kind !== "ink" && this.nameOf(x).toLowerCase() === n);
    return i ? { ref: "item", id: i.id } : null;
  }

  regionNamed(name: string): Ref | null {
    const n = name.trim().toLowerCase();
    const r = this.doc.regions.find((x) => String(x.title ?? "").trim().toLowerCase() === n);
    return r ? { ref: "region", id: r.id } : null;
  }

  /** A scrap by name: one saved from this canvas, then any other. */
  scrapNamed(name: string): Scrap | null {
    const n = name.trim().toLowerCase();
    const all = this.scraps().filter((s) => s.name.trim().toLowerCase() === n);
    return all.find((s) => s.here) ?? all[0] ?? null;
  }

  nameOf(o: Obj): string {
    if (o.kind === "card" || o.kind === "canvas") {
      const seen = o.seen as { title?: string } | undefined;
      if (seen?.title) return seen.title;
    }
    const t = typeof o.text === "string" ? o.text : "";
    const line = t.split("\n").find((l) => l.trim()) ?? "";
    return line.replace(/^#+\s*/, "").replace(/<[^>]+>/g, "").trim();
  }

  name(r: Ref): string {
    if (r.ref === "canvas") return String(this.doc.title ?? "canvas");
    if (r.ref === "card") return this.library ? String(this.library.get(r.id, "title") ?? r.id) : r.id;
    const o = this.obj(r);
    if (!o) return "";
    if (r.ref === "region") return String(o.title ?? "");
    if (r.ref === "connector") return String(o.label ?? "");
    return this.nameOf(o);
  }

  regionOf(item: string): Ref | null {
    const r = this.doc.regions.find((x) => (x.members as string[] | undefined)?.includes(item));
    return r ? { ref: "region", id: r.id } : null;
  }

  linksOf(item: string): Obj[] { return this.doc.links.filter((l) => l.from === item || l.to === item); }

  // --- scripts -------------------------------------------------------------------

  script(r: Ref): string {
    const o = this.obj(r);
    const s = o?.[SCRIPT];
    return typeof s === "string" ? s : "";
  }

  // --- attributes -----------------------------------------------------------------

  get(r: Ref, attr: string): Value {
    const a = attr.toLowerCase();
    if (r.ref === "card") return this.cardField(r.id, a);
    const o = this.obj(r);
    if (!o) throw new ScriptError(`That ${r.ref} isn't on the canvas any more.`);
    const own = this.builtIn(r, o, a);
    if (own !== undefined) return own;
    // Its own attributes, then the canvas's declared default.
    const attrs = o[ATTRS] as Record<string, unknown> | undefined;
    if (attrs && a in attrs) return load(attrs[a]);
    return this.defaults.get(a) ?? null;
  }

  /** A built-in attribute, or undefined if `a` is no built-in one of this thing (or a look it lacks). */
  private builtIn(r: Ref, o: Obj, a: string): Value | undefined {
    if (r.ref === "canvas") return a === "title" || a === "name" ? String(this.doc.title ?? "") : undefined;
    if (r.ref === "connector") {
      if (a === "from" || a === "to") return o[a] ? { ref: "item", id: String(o[a]) } : null;
      if (a in LINK_KEYS) return load(o[LINK_KEYS[a]!]);
      return undefined;
    }
    if (r.ref === "region") {
      if (a === "members") return ((o.members as string[] | undefined) ?? []).map((id) => ({ ref: "item" as const, id }));
      if (a === "name") return String(o.title ?? "");
      if (a in REGION_KEYS) return load(o[REGION_KEYS[a]!]);
      return undefined;
    }
    switch (a) {
      case "name": return this.nameOf(o);
      case "text": return typeof o.text === "string" ? o.text : "";
      case "kind": return String(o.kind ?? "note");
      case "region": return this.regionOf(o.id);
      case "connectors": return this.linksOf(o.id).map((l) => ({ ref: "connector" as const, id: l.id }));
      case "card": return typeof o.entity === "string" ? { ref: "card", id: o.entity } : null;
    }
    if (a in ITEM_KEYS) {
      return load(o[ITEM_KEYS[a]!]);
    }
    return undefined;
  }

  private cardField(entity: string, field: string): Value {
    if (!this.library) throw new ScriptError("This canvas doesn't allow Library blocks. Turn them on in the canvas's settings.");
    return this.library.get(entity, field);
  }

  set(r: Ref, attr: string, value: Value) {
    const a = attr.toLowerCase();
    if (READ_ONLY.has(a)) throw new ScriptError(`“${attr}” can't be set: it is worked out from the canvas.`);
    if (r.ref === "card") {
      if (!this.library) throw new ScriptError("This canvas doesn't allow Library blocks. Turn them on in the canvas's settings.");
      this.library.set(r.id, a, value);
      // The Library's to keep, not the canvas's: heard as a change, but no edit of the document to save.
      this.changes.push({ k: "attr", ref: r, attr: a });
      return;
    }
    const o = this.obj(r);
    if (!o) throw new ScriptError(`That ${r.ref} isn't on the canvas any more.`);
    const before = this.get(r, a);
    if (!this.setBuiltIn(r, o, a, value)) {
      const attrs = ((o[ATTRS] as Record<string, unknown> | undefined) ??= {});
      attrs[a] = store(value);
      o[ATTRS] = attrs;
    }
    this.edits++;
    if (JSON.stringify(before) !== JSON.stringify(this.get(r, a))) this.note({ k: "attr", ref: r, attr: a });
  }

  private setBuiltIn(r: Ref, o: Obj, a: string, value: Value): boolean {
    const str = value === null ? null : typeof value === "string" ? value : String(isRef(value) || isDate(value) ? JSON.stringify(value) : value);
    if (r.ref === "canvas") {
      if (a === "title" || a === "name") throw new ScriptError("A canvas is renamed from its menu, not by a script.");
      return false;
    }
    if (r.ref === "connector") {
      if (a === "from" || a === "to") {
        if (!isRef(value) || value.ref !== "item") throw new ScriptError(`A connector's “${a}” is an item.`);
        o[a] = value.id;
        return true;
      }
      if (a in LINK_KEYS) { o[LINK_KEYS[a]!] = a === "width" ? Number(value) : str; return true; }
      return false;
    }
    if (r.ref === "region") {
      if (a === "title" || a === "name") { o.title = str ?? ""; return true; }
      if (a in REGION_KEYS) { o[REGION_KEYS[a]!] = str; return true; }
      return false;
    }
    switch (a) {
      case "text": o.text = str ?? ""; return true;
      case "name": {
        const t = typeof o.text === "string" ? o.text : "";
        const lines = t.split("\n");
        const i = lines.findIndex((l) => l.trim());
        if (i < 0) o.text = str ?? "";
        else { lines[i] = (/^#+\s*/.exec(lines[i]!)?.[0] ?? "") + (str ?? ""); o.text = lines.join("\n"); }
        return true;
      }
    }
    if (a in ITEM_KEYS) {
      if (NUMERIC.has(a)) {
        const n = Number(value);
        if (!Number.isFinite(n)) throw new ScriptError(`An item's ${a} is a number, not “${String(str)}”.`);
        o[ITEM_KEYS[a]!] = a === "width" || a === "height" ? Math.max(8, n) : n;
      } else o[ITEM_KEYS[a]!] = str;
      return true;
    }
    return false;
  }

  /** The looks and own attributes one item gives others: `stamp … like …`. */
  stamp(target: Ref, like: Ref) {
    const from = this.obj(like);
    if (!from) return;
    for (const a of Object.keys(LOOKS)) {
      const v = from[LOOKS[a]!];
      if (v !== undefined) this.set(target, a, v as Value);
    }
    const attrs = from[ATTRS] as Record<string, unknown> | undefined;
    for (const [k, v] of Object.entries(attrs ?? {})) this.set(target, k, load(v));
  }

  // --- making and moving ------------------------------------------------------------

  create(text: string, x: number, y: number): Ref {
    const item: Obj = { id: newId("it"), x, y, w: 200, h: 120, text };
    this.doc.items.push(item);
    const ref: Ref = { ref: "item", id: item.id };
    this.note({ k: "created", ref });
    return ref;
  }

  /** A scrap put down here: the first of its items. */
  createScrap(name: string, x: number, y: number): Ref {
    const scrap = this.scrapNamed(name);
    if (!scrap) throw new ScriptError(`There's no scrap named “${name}”.`);
    const made = dropClip(this.doc, scrap.clip, x, y, newId);
    for (const i of made.items) this.note({ k: "created", ref: { ref: "item", id: i.id } });
    for (const l of made.links) this.note({ k: "connected", link: { ref: "connector", id: l.id }, from: { ref: "item", id: String(l.from) }, to: { ref: "item", id: String(l.to) } });
    this.broughtIn(scrap, made.items);
    return { ref: "item", id: made.items[0]!.id };
  }

  duplicate(r: Ref): Ref {
    const o = this.obj(r);
    if (!o || r.ref !== "item") throw new ScriptError("Only an item can be duplicated.");
    const clip = takeClip(this.doc, [r.id], "");
    if (!clip) throw new ScriptError("That can't be duplicated.");
    const copy = dropClip(this.doc, clip, Number(o.x ?? 0) + 24, Number(o.y ?? 0) + 24, newId).items[0]!;
    const ref: Ref = { ref: "item", id: copy.id };
    this.note({ k: "created", ref });
    return ref;
  }

  delete(r: Ref) {
    if (r.ref === "item") {
      for (const l of this.linksOf(r.id)) this.delete({ ref: "connector", id: l.id });
      for (const reg of this.doc.regions) {
        const m = reg.members as string[] | undefined;
        if (m?.includes(r.id)) {
          reg.members = m.filter((x) => x !== r.id);
          this.note({ k: "leaves", item: r, region: { ref: "region", id: reg.id } });
        }
      }
      this.doc.items = this.doc.items.filter((i) => i.id !== r.id);
    } else if (r.ref === "connector") {
      const l = this.obj(r);
      this.doc.links = this.doc.links.filter((x) => x.id !== r.id);
      if (l) this.note({ k: "disconnected", link: r, from: { ref: "item", id: String(l.from) }, to: { ref: "item", id: String(l.to) } });
    } else if (r.ref === "region") {
      this.doc.regions = this.doc.regions.filter((x) => x.id !== r.id);
    } else throw new ScriptError(`A ${r.ref} can't be deleted by a script.`);
    this.note({ k: "deleted", ref: r });
  }

  connect(from: Ref, to: Ref, label: string | null): Ref {
    if (from.ref !== "item" || to.ref !== "item") throw new ScriptError("A connector joins two items.");
    const link: Obj = { id: newId("ln"), from: from.id, to: to.id };
    if (label) link.label = label;
    this.doc.links.push(link);
    const ref: Ref = { ref: "connector", id: link.id };
    this.note({ k: "created", ref }, { k: "connected", link: ref, from, to });
    return ref;
  }

  putIn(item: Ref, region: Ref) {
    if (item.ref !== "item" || region.ref !== "region") throw new ScriptError("“put … in …” puts an item in a region.");
    const target = this.obj(region);
    if (!target) throw new ScriptError("That region isn't on the canvas any more.");
    for (const reg of this.doc.regions) {
      const m = (reg.members as string[] | undefined) ?? [];
      if (reg.id !== region.id && m.includes(item.id)) {
        reg.members = m.filter((x) => x !== item.id);
        this.note({ k: "leaves", item, region: { ref: "region", id: reg.id } });
      }
    }
    const m = (target.members as string[] | undefined) ?? [];
    if (!m.includes(item.id)) {
      target.members = [...m, item.id];
      this.note({ k: "enters", item, region });
    }
  }

  /** Where an item would go to sit in a region: below what is in it already. */
  spotIn(region: Ref, item: Ref): { x: number; y: number } {
    const members = ((this.obj(region)?.members as string[] | undefined) ?? []).filter((id) => id !== item.id);
    const boxes = members.map((id) => this.obj({ ref: "item", id: id })).filter((o): o is Obj => !!o);
    if (!boxes.length) {
      const o = this.obj(item)!;
      return { x: Number(o.x ?? 0), y: Number(o.y ?? 0) };
    }
    const left = Math.min(...boxes.map((b) => Number(b.x ?? 0)));
    const bottom = Math.max(...boxes.map((b) => Number(b.y ?? 0) + Number(b.h ?? 0)));
    return { x: left, y: bottom + 16 };
  }

  private note(...cs: Change[]) {
    this.changes.push(...cs);
    this.edits++;
  }

  hide(r: Ref, hidden: boolean) {
    const o = this.obj(r);
    if (!o || r.ref === "canvas") return;
    if (!!o["talaris:hidden"] === hidden) return;
    if (hidden) o["talaris:hidden"] = true;
    else delete o["talaris:hidden"];
    this.edits++;
  }

  /** In front of everything, or behind: the document's order is the drawing order. */
  restack(r: Ref, front: boolean) {
    if (r.ref !== "item") return;
    const i = this.doc.items.findIndex((x) => x.id === r.id);
    if (i < 0) return;
    const [o] = this.doc.items.splice(i, 1);
    if (front) this.doc.items.push(o!);
    else this.doc.items.unshift(o!);
    this.edits++;
  }

  takeChanges(): Change[] {
    const c = this.changes;
    this.changes = [];
    return c;
  }
}
