// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/*
 * A canvas document as a script sees it: items, connectors and regions with
 * attributes, built-in and their own, and prototypes behind them.
 *
 * The document is the canvas's own `canvas.json`, changed in place. What a script
 * adds is kept under `talaris:` keys (docs/CANVAS-SCRIPT.md, "How it's stored"), so
 * a build that has never heard of scripts carries it through untouched. Everything
 * changed is noted, for the runtime to answer with `when … changes` and the rest.
 */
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
export const PROTOTYPE = "talaris:prototype";
export const IS_PROTOTYPE = "talaris:isPrototype";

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

/** The looks a prototype passes on, by attribute and the item's own key. */
const INHERITED_LOOKS: Record<string, string> = { fill: "fill", stroke: "stroke", "text color": "textColor", shape: "shape" };
const ITEM_KEYS: Record<string, string> = { x: "x", y: "y", width: "w", height: "h", ...INHERITED_LOOKS, picture: "image" };
const LINK_KEYS: Record<string, string> = { label: "label", color: "color", width: "width", style: "style" };
const REGION_KEYS: Record<string, string> = { title: "title", fill: "fill", stroke: "stroke", "text color": "textColor" };
const NUMERIC = new Set(["x", "y", "width", "height"]);
const READ_ONLY = new Set(["kind", "region", "connectors", "card", "members"]);
const MAX_CHAIN = 8;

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
  /** Where this canvas is, `project/canvas`: an item elsewhere is `project/canvas/item`, and one here just `item`. */
  here = "";
  /** Every prototype on other canvases, anywhere in the system, by its full id: for finding one by name. */
  elsewhere: () => { id: string; name: string }[] = () => [];

  private readonly source: () => Doc;

  /**
   * `doc`: the document, or how to get the one held now — a canvas page replaces it whole on undo and on reading it
   * anew, and a script waiting through that must change the new one. `other`: another canvas, by its place
   * (`project/canvas`), for a prototype that lives there — in any project.
   */
  constructor(doc: Doc | (() => Doc), readonly other: (place: string) => Doc | null = () => null) {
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
      case "item": return this.findItem(r.id);
      case "connector": return this.doc.links.find((l) => l.id === r.id) ?? null;
      case "region": return this.doc.regions.find((x) => x.id === r.id) ?? null;
      case "canvas": return this.doc as unknown as Obj;
      default: return null;
    }
  }

  /** An item, here or (`project/canvas/id`) on another canvas — a prototype may live there. */
  private findItem(id: string): Obj | null {
    const slash = id.lastIndexOf("/");
    if (slash > 0) {
      const place = id.slice(0, slash);
      if (place === this.here) return this.doc.items.find((i) => i.id === id.slice(slash + 1)) ?? null;
      const doc = this.other(place);
      return doc?.items.find((i) => i.id === id.slice(slash + 1)) ?? null;
    }
    return this.doc.items.find((i) => i.id === id) ?? null;
  }

  /** Whether an item's id names one on another canvas. */
  isElsewhere(r: Ref): boolean {
    if (r.ref !== "item") return false;
    const slash = r.id.lastIndexOf("/");
    return slash > 0 && r.id.slice(0, slash) !== this.here;
  }

  /** The canvas an item elsewhere is on, `project/canvas`; "" for one here. */
  placeOf(r: Ref): string {
    if (!this.isElsewhere(r)) return "";
    return r.id.slice(0, r.id.lastIndexOf("/"));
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

  /** A prototype by name: one marked so on this canvas, then on any other, then any item here of that name. */
  prototypeNamed(name: string): Ref | null {
    const n = name.trim().toLowerCase();
    const i = this.doc.items.find((x) => x[IS_PROTOTYPE] && this.nameOf(x).toLowerCase() === n);
    if (i) return { ref: "item", id: i.id };
    const far = this.elsewhere().find((p) => p.name.trim().toLowerCase() === n && !p.id.startsWith(this.here + "/"));
    if (far) return { ref: "item", id: far.id };
    return this.itemNamed(name);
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

  // --- scripts and prototypes ---------------------------------------------------

  script(r: Ref): string {
    const o = this.obj(r);
    const s = o?.[SCRIPT];
    return typeof s === "string" ? s : "";
  }

  /** The item this one is made from, by its own key: never more than eight deep, never round. */
  prototype(r: Ref): Ref | null {
    if (r.ref !== "item") return null;
    const own = this.obj(r)?.[PROTOTYPE];
    if (typeof own !== "string" || !own) return null;
    let p: string = own;
    // An item elsewhere names its own prototype as its canvas would: a bare id is on that canvas.
    const place = this.placeOf(r);
    if (place && !p.includes("/")) p = `${place}/${p}`;
    // …and one that names this canvas is an item here.
    if (this.here && p.startsWith(this.here + "/") && p.lastIndexOf("/") === this.here.length) p = p.slice(this.here.length + 1);
    const ref: Ref = { ref: "item", id: p };
    return this.obj(ref) ? ref : null;
  }

  /** The item, then what it is made from, and so on. */
  chain(r: Ref): Ref[] {
    const out = [r];
    let p = this.prototype(r);
    while (p && out.length <= MAX_CHAIN && !out.some((x) => x.id === p!.id)) {
      out.push(p);
      p = this.prototype(p);
    }
    return out;
  }

  madeFrom(r: Ref, proto: Ref): boolean {
    return this.chain(r).slice(1).some((x) => x.id === proto.id);
  }

  // --- attributes -----------------------------------------------------------------

  get(r: Ref, attr: string): Value {
    const a = attr.toLowerCase();
    if (r.ref === "card") return this.cardField(r.id, a);
    const o = this.obj(r);
    if (!o) throw new ScriptError(`That ${r.ref} isn't on the canvas any more.`);
    const own = this.builtIn(r, o, a);
    if (own !== undefined) return own;
    // Its own attributes, then its prototype's, then the canvas's declared default.
    for (const x of this.chain(r)) {
      const ox = this.obj(x);
      if (!ox) continue;
      if (x !== r && a in INHERITED_LOOKS) {
        const v = ox[INHERITED_LOOKS[a]!];
        if (v !== undefined && v !== null) return v as Value;
      }
      const attrs = ox[ATTRS] as Record<string, unknown> | undefined;
      if (attrs && a in attrs) return load(attrs[a]);
    }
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
      case "prototype": return this.prototype(r);
      case "card": return typeof o.entity === "string" ? { ref: "card", id: o.entity } : null;
    }
    if (a in ITEM_KEYS) {
      const v = o[ITEM_KEYS[a]!];
      // A look the item doesn't set comes from its prototype.
      if ((v === undefined || v === null) && a in INHERITED_LOOKS) return undefined;
      return load(v);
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
    if (this.isElsewhere(r)) throw new ScriptError("A prototype on another canvas is changed there.");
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
      case "prototype": {
        if (value === null) { delete o[PROTOTYPE]; return true; }
        const p = isRef(value) ? value : this.prototypeNamed(String(value));
        if (!p || p.ref !== "item") throw new ScriptError(`There's no prototype named “${String(value)}”.`);
        if (p.id === o.id || this.chain(p).some((x) => x.id === o.id)) throw new ScriptError("An item can't be made from itself, even through another.");
        if (this.chain(p).length >= MAX_CHAIN) throw new ScriptError("Prototypes go eight deep at most.");
        o[PROTOTYPE] = p.id;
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
    for (const a of Object.keys(INHERITED_LOOKS)) {
      const v = from[INHERITED_LOOKS[a]!];
      if (v !== undefined) this.set(target, a, v as Value);
    }
    const attrs = from[ATTRS] as Record<string, unknown> | undefined;
    for (const [k, v] of Object.entries(attrs ?? {})) this.set(target, k, load(v));
  }

  // --- making and moving ------------------------------------------------------------

  create(text: string, x: number, y: number, prototype: Ref | null): Ref {
    const item: Obj = { id: newId("it"), x, y, w: 200, h: 120, text };
    if (prototype) {
      const p = this.obj(prototype);
      if (p) {
        item.w = p.w ?? item.w;
        item.h = p.h ?? item.h;
        // Its starting text, when it has some beyond its name: a prototype that is only "Task" makes empty tasks.
        if (!text && typeof p.text === "string" && p.text.trim().replace(/^#+\s*/, "") !== this.nameOf(p)) item.text = p.text;
      }
      item[PROTOTYPE] = prototype.id;
    }
    this.doc.items.push(item);
    const ref: Ref = { ref: "item", id: item.id };
    this.note({ k: "created", ref });
    return ref;
  }

  duplicate(r: Ref): Ref {
    const o = this.obj(r);
    if (!o || r.ref !== "item") throw new ScriptError("Only an item can be duplicated.");
    const copy: Obj = { ...JSON.parse(JSON.stringify(o)), id: newId("it"), x: Number(o.x ?? 0) + 24, y: Number(o.y ?? 0) + 24 };
    delete copy.entity;
    this.doc.items.push(copy);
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
    const boxes = members.map((id) => this.findItem(id)).filter((o): o is Obj => !!o);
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
