// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/*
 * Scripts running on an open canvas (docs/CANVAS-SCRIPT.md, "Running, and safety").
 *
 * The runtime walks the tree the parser made; nothing is turned into JavaScript.
 * The page that shows the canvas holds one, tells it what happens (a click, a
 * drag, the system's heartbeat) and does what it asks (a bubble, a sound, a
 * question): that is the Host. The canvas is the World, changed in place.
 *
 * A message goes to the thing it is for, then — if no hat there answers it, or
 * the one that does says `pass` — to what that thing is made from, its region,
 * and the canvas. A script that is stopped by its limits says so, on its line,
 * and the rest of the canvas goes on.
 */
import type { Args, Block, Cmd, Diagnostic, Expr, Hat, Stmt } from "./ast.js";
import { check } from "./check.js";
import type { ScriptKind } from "./table.js";
import {
  ScriptError, UNIT_MS, add, asDate, compare, contains, dateAttr, formatDate, isDate, isDur, isEmpty, isRef,
  midnight, mustNum, num, parseDate, parseTime, same, text, truthy, type Ref, type Value,
} from "./values.js";
import { World, type Change } from "./world.js";

export interface Host {
  /** The clock, in milliseconds. */
  now(): number;
  sleep(ms: number): Promise<void>;
  say?(on: Ref, text: string, ms: number | null): void;
  flash?(r: Ref): void;
  notify?(text: string): void;
  play?(sound: string): void;
  log?(owner: Ref, line: number, text: string): void;
  /** Draw an item moving from where it was to where the world has it now. */
  glide?(r: Ref, from: { x: number; y: number }, ms: number): void;
  zoom?(r: Ref, ms: number): void;
  /** A message going down a connector: drawn as it travels, done when it arrives. `backward`: from its end to its start. */
  travel?(link: Ref, backward: boolean): Promise<void>;
  open?(r: Ref): void;
  goCanvas?(name: string): void;
  ask?(question: string, choices: string[] | null): Promise<string | null>;
  /** A script stopped with a mistake: mark the thing it is on. */
  error?(owner: Ref, line: number, message: string): void;
  /**
   * The canvas changed, and no script is mid-way through a step: save it. `"event"` is one undo step, for what you
   * did and what your click set going; `"beat"` is the heartbeat's, the canvas keeping itself current, and no step.
   */
  settled?(cause: "event" | "beat"): void;
}

export interface Limits {
  /** Blocks and values worked out in one run, waits aside. */
  steps: number;
  /** Times round any one loop. */
  rounds: number;
  /** Milliseconds of work between two waits. */
  ms: number;
  /** Scripts setting each other off (`when … changes` changing something …). */
  depth: number;
}

export const LIMITS: Limits = { steps: 100_000, rounds: 10_000, ms: 250, depth: 8 };

/** An event, as the hats name it. */
export type Event =
  | { hat: "clicked" | "double-clicked" | "hovered" | "unhovered" | "moved" | "resized" | "connected" | "disconnected" | "created" | "opens" | "closes" }
  | { hat: "changes"; attr: string }
  | { hat: "enters" | "leaves"; item: Ref }
  | { hat: "receive"; message: string; value: Value }
  | { hat: "passes"; message: string; value: Value }
  | { hat: "key"; key: string };

interface Loaded {
  owner: Ref;
  kind: ScriptKind;
  hats: Hat[];
  problems: Diagnostic[];
  /** Some error stops the whole script. */
  broken: boolean;
}

interface Frame {
  owner: Ref;
  me: Ref;
  target: Ref;
  hat: Hat;
  vars: Map<string, Value>;
  it?: Value;
  item?: Ref;
  message?: { name: string; value: Value; stopped: boolean };
  answer: Value;
  steps: number;
  since: number;
  depth: number;
  line: number;
  gen: number;
  /** Set going by the heartbeat. */
  beat?: boolean;
}

class Pass {}
class Stop {}

export class Runtime {
  private loaded = new Map<string, Loaded>();
  private lastBeat: number | null = null;
  /** Bumped by `stop all` and by closing: a run from before stops at its next step. */
  private gen = 0;
  private newItem: Ref | null = null;
  private tourAt: Ref | null = null;
  /** Runs working now; one waiting isn't. When none is, a change is saved. */
  private active = 0;
  private savedAt = 0;
  readonly limits: Limits;

  constructor(readonly world: World, readonly host: Host, limits: Partial<Limits> = {}, readonly canvasKind: { library?: boolean } = {}) {
    this.limits = { ...LIMITS, ...limits };
    this.reload();
  }

  // --- loading ---------------------------------------------------------------------

  /** Read every script on the canvas again: after one is edited, or the canvas changes under it. */
  reload() {
    this.loaded.clear();
    const owners: [Ref, ScriptKind][] = [
      [{ ref: "canvas", id: this.world.doc.id ?? "canvas" }, "canvas"],
      ...this.world.items().map((r) => [r, "item"] as [Ref, ScriptKind]),
      ...this.world.connectors().map((r) => [r, "connector"] as [Ref, ScriptKind]),
      ...this.world.regions().map((r) => [r, "region"] as [Ref, ScriptKind]),
    ];
    const attributes = new Set<string>();
    for (const r of this.world.items()) {
      const a = this.world.obj(r)?.["talaris:attrs"] as Record<string, unknown> | undefined;
      for (const k of Object.keys(a ?? {})) attributes.add(k);
    }
    for (const [ref, kind] of owners) this.loadOne(ref, kind, [...attributes]);
    // The canvas's declared defaults.
    this.world.defaults.clear();
    const canvas = this.loaded.get(key(this.canvasRef()));
    const text = this.world.script(this.canvasRef());
    if (canvas && text) {
      const { script } = check(text, { kind: "canvas" });
      for (const s of script.stmts) {
        if (s.k === "decl" && s.default) {
          try { this.world.defaults.set(s.name.toLowerCase(), this.constant(s.default)); } catch { /* the checker said */ }
        }
      }
    }
  }

  private loadOne(ref: Ref, kind: ScriptKind, attributes: string[]): Loaded | null {
    const text = this.world.script(ref);
    if (!text.trim()) return null;
    const { script, diagnostics } = check(text, {
      kind,
      attributes,
      library: this.canvasKind.library ?? !!this.world.library,
    });
    const hats = script.stmts.filter((s): s is Hat => s.k === "hat");
    const l: Loaded = { owner: ref, kind, hats, problems: diagnostics, broken: diagnostics.some((d) => d.severity === "error") };
    this.loaded.set(key(ref), l);
    return l;
  }

  /** What is wrong with each script, by its owner: for the red marks. */
  problems(): { owner: Ref; problems: Diagnostic[] }[] {
    return [...this.loaded.values()].filter((l) => l.problems.length).map((l) => ({ owner: l.owner, problems: l.problems }));
  }

  private scriptOf(ref: Ref): Loaded | null {
    const k = key(ref);
    if (this.loaded.has(k)) return this.loaded.get(k)!;
    // A prototype on another canvas has a script too.
    if (ref.ref === "item" && ref.id.includes("/")) return this.loadOne(ref, "item", []);
    return null;
  }

  private canvasRef(): Ref { return { ref: "canvas", id: this.world.doc.id ?? "canvas" }; }

  // --- what the page tells it ----------------------------------------------------------

  clicked(r: Ref) { return this.dispatch({ hat: "clicked" }, r); }
  doubleClicked(r: Ref) { return this.dispatch({ hat: "double-clicked" }, r); }
  hovered(r: Ref) { return this.dispatch({ hat: "hovered" }, r); }
  unhovered(r: Ref) { return this.dispatch({ hat: "unhovered" }, r); }
  /** You dragged it: not a script. Its region may have changed too — `changes` the page passes along. */
  moved(r: Ref) { return this.dispatch({ hat: "moved" }, r); }
  resized(r: Ref) { return this.dispatch({ hat: "resized" }, r); }
  key(k: string) { return this.dispatch({ hat: "key", key: k }, this.canvasRef()); }

  /** Something changed by hand — text typed, a color picked, a card dropped in a region. */
  async changedByHand(changes: Change[]) { await this.answer(changes, 0); }

  /** The canvas opened: its scripts hear `when canvas opens`, and the heartbeat starts from now. */
  async opened() {
    this.lastBeat = this.host.now();
    await this.dispatch({ hat: "opens" }, this.canvasRef());
  }

  /** The canvas is closing: `when canvas closes`, then every run stops. */
  async closing() {
    await this.dispatch({ hat: "closes" }, this.canvasRef());
    this.stopAll();
    this.lastBeat = null;
  }

  stopAll() { this.gen++; }

  /**
   * The system's heartbeat. Each `every` hat runs on the beats that are a whole
   * number of its intervals, so all of them land together; each `at` when the
   * clock passes its time. A canvas not open hears none, and catches none up.
   */
  async beat(now: number) {
    const last = this.lastBeat;
    this.lastBeat = now;
    if (last === null || now <= last) return;
    const runs: Promise<void>[] = [];
    for (const [owner, hat] of this.beatHats()) {
      const fire = hat.id === "every" ? this.everyDue(hat, owner, last, now) : this.atDue(hat, owner, last, now);
      if (fire) runs.push(this.runHat(hat, owner.script, owner.me, owner.me, { beat: true }, 0));
    }
    await Promise.all(runs);
  }

  /** Every owner's `every` and `at` hats, its prototypes' among them unless it has its own of that beat. */
  private *beatHats(): Generator<[{ script: Ref; me: Ref }, Hat]> {
    for (const l of this.loaded.values()) {
      if (l.owner.ref === "item") continue;
      for (const h of l.hats) if ((h.id === "every" || h.id === "at") && !l.broken) yield [{ script: l.owner, me: l.owner }, h];
    }
    for (const item of this.world.items()) {
      const seen = new Set<string>();
      for (const r of this.world.chain(item)) {
        const l = this.scriptOf(r);
        if (!l || l.broken) continue;
        for (const h of l.hats) {
          if (h.id !== "every" && h.id !== "at") continue;
          const sig = h.id + JSON.stringify(h.args);
          if (seen.has(sig)) continue;
          seen.add(sig);
          yield [{ script: r, me: item }, h];
        }
      }
    }
  }

  private everyDue(hat: Hat, owner: { script: Ref; me: Ref }, last: number, now: number): boolean {
    let ms: number;
    try {
      const v = this.constant(hat.args.interval as Expr);
      ms = isDur(v) ? v.dur : mustNum(v, "every") * 1000;
    } catch (e) {
      this.report(owner.script, hat.line, (e as Error).message);
      return false;
    }
    if (!(ms >= 1000)) return false;
    return Math.floor(now / ms) !== Math.floor(last / ms);
  }

  private atDue(hat: Hat, owner: { script: Ref; me: Ref }, last: number, now: number): boolean {
    try {
      const at = this.constant(hat.args.time as Expr);
      const t = typeof at === "string" ? parseTime(at, now) ?? parseDate(at, now) : asDate(at, now);
      if (t === null) throw new ScriptError(`“${text(at)}” isn't a time of day.`);
      if (!(last < t && t <= now)) return false;
      const days = hat.args.days ? text(this.constant(hat.args.days as Expr)).toLowerCase() : "";
      return !days || onDay(days, new Date(now).getDay());
    } catch (e) {
      this.report(owner.script, hat.line, (e as Error).message);
      return false;
    }
  }

  // --- messages --------------------------------------------------------------------------

  /** Who hears a message for `r`, in turn: what it is made from, its region, the canvas. `me` stays the item while in it and its prototypes. */
  private chainFor(r: Ref): { script: Ref; me: Ref }[] {
    const out: { script: Ref; me: Ref }[] = [];
    if (r.ref === "item") {
      for (const x of this.world.chain(r)) out.push({ script: x, me: r });
      const reg = this.world.regionOf(r.id);
      if (reg) out.push({ script: reg, me: reg });
    } else if (r.ref !== "canvas") out.push({ script: r, me: r });
    out.push({ script: this.canvasRef(), me: this.canvasRef() });
    return out;
  }

  /** A message to one thing, going up until a hat answers and doesn't pass. */
  async dispatch(ev: Event, target: Ref, extra: Partial<Frame> = {}, depth = 0): Promise<boolean> {
    for (const step of this.chainFor(target)) {
      const l = this.scriptOf(step.script);
      if (!l || l.broken) continue;
      for (const hat of l.hats) {
        if (!this.matches(hat, ev, step.script)) continue;
        const frame = this.frame(hat, step.script, step.me, target, extra, depth);
        if (hat.cond && !(await this.guard(hat, frame))) continue;
        const r = await this.exec(hat.body, frame, true);
        if (r !== "pass") return true;
        break; // `pass`: on up from this one
      }
    }
    return false;
  }

  /** Whether some script would hear this, conditions aside: so the page can leave a double click to it. */
  answers(ev: Event, target: Ref): boolean {
    return this.chainFor(target).some((step) => {
      const l = this.scriptOf(step.script);
      return !!l && !l.broken && l.hats.some((h) => this.matches(h, ev, step.script));
    });
  }

  private matches(hat: Hat, ev: Event, owner: Ref): boolean {
    if (hat.id !== ev.hat) return false;
    try {
      if (ev.hat === "changes") return (hat.args.attr as { v: string }).v.toLowerCase() === ev.attr;
      if (ev.hat === "receive") return same(this.constant(hat.args.message as Expr), ev.message);
      if (ev.hat === "key") return same(this.constant(hat.args.key as Expr), ev.key);
    } catch (e) {
      this.report(owner, hat.line, (e as Error).message);
      return false;
    }
    return true;
  }

  /** `broadcast`: every hat listening, wherever it is. */
  async broadcast(message: string, value: Value = null, wait = true, depth = 0) {
    const runs: Promise<void>[] = [];
    for (const l of this.loaded.values()) {
      if (l.broken) continue;
      const ev: Event = { hat: "receive", message, value };
      for (const hat of l.hats) {
        if (!this.matches(hat, ev, l.owner)) continue;
        // Items made from this one hear it too, unless something nearer them answers it.
        const mes: Ref[] = [l.owner];
        if (l.owner.ref === "item") {
          for (const i of this.world.items()) {
            if (i.id === l.owner.id || !this.world.madeFrom(i, l.owner)) continue;
            const nearer = this.world.chain(i);
            const upTo = nearer.findIndex((x) => x.id === l.owner.id);
            if (!nearer.slice(0, upTo).some((x) => this.scriptOf(x)?.hats.some((h) => this.matches(h, ev, x)))) mes.push(i);
          }
        }
        for (const me of mes) runs.push(this.runHat(hat, l.owner, me, me, { message: { name: message, value, stopped: false } }, depth));
      }
    }
    if (wait) await Promise.all(runs);
  }

  private async runHat(hat: Hat, owner: Ref, me: Ref, target: Ref, extra: Partial<Frame>, depth: number) {
    const frame = this.frame(hat, owner, me, target, extra, depth);
    if (hat.cond && !(await this.guard(hat, frame))) return;
    await this.exec(hat.body, frame, true);
  }

  private frame(hat: Hat, owner: Ref, me: Ref, target: Ref, extra: Partial<Frame>, depth: number): Frame {
    return { owner, me, target, hat, vars: new Map(), answer: null, steps: 0, since: Date.now(), depth, line: hat.line, gen: this.gen, ...extra };
  }

  private async guard(hat: Hat, f: Frame): Promise<boolean> {
    try { return truthy(this.eval(hat.cond!, f)); }
    catch (e) { this.report(f.owner, hat.line, (e as Error).message); return false; }
  }

  // --- running ---------------------------------------------------------------------------

  /** Run a hat's blocks. Says how it ended: done, passed on, or stopped. */
  private async exec(body: Stmt[], f: Frame, top: boolean): Promise<"done" | "pass" | "stop"> {
    if (top) this.active++;
    try {
      await this.block(body, f);
      return "done";
    } catch (e) {
      if (e instanceof Pass) return "pass";
      if (e instanceof Stop) return "stop";
      this.report(f.owner, f.line, e instanceof ScriptError ? e.message : `Something went wrong: ${(e as Error).message}`);
      return "stop";
    } finally {
      if (top) { this.active--; if (this.active === 0) this.settle(f); }
    }
  }

  private settle(f?: Frame) {
    if (this.world.edits !== this.savedAt) {
      this.savedAt = this.world.edits;
      this.host.settled?.(f?.beat ? "beat" : "event");
    }
  }

  private report(owner: Ref, line: number, message: string) {
    this.host.error?.(owner, line, message);
  }

  private tick(f: Frame) {
    if (f.gen !== this.gen) throw new Stop();
    if (++f.steps > this.limits.steps) throw new ScriptError(`This script took more than ${this.limits.steps.toLocaleString("en-US")} steps, so it was stopped.`);
    if (Date.now() - f.since > this.limits.ms) throw new ScriptError("This script worked too long without a pause, so it was stopped.");
  }

  /** A wait: the clock goes on, and the work it took so far is forgotten. */
  private async pause(f: Frame, ms: number) {
    await this.away(f, () => this.host.sleep(Math.max(0, ms)));
    if (f.gen !== this.gen) throw new Stop();
    f.since = Date.now();
  }

  /** Waiting on something outside — the clock, an answer: not working meanwhile. */
  private async away<T>(f: Frame, wait: () => Promise<T>): Promise<T> {
    this.active--;
    if (this.active === 0) this.settle(f);
    try { return await wait(); } finally { this.active++; }
  }

  private async block(list: Stmt[], f: Frame) {
    for (const s of list) {
      if (s.k === "blank" || s.k === "comment" || s.k === "decl") continue;
      if (s.k === "broken") throw new ScriptError(s.error);
      if (s.k === "hat") continue;
      f.line = s.line;
      this.tick(f);
      if (s.k === "block") await this.cblock(s, f);
      else await this.cmd(s, f);
      await this.answer(this.world.takeChanges(), f.depth + 1);
    }
  }

  /** The hats that answer what a block changed: `when … changes`, `when an item enters`, `when created`. */
  private async answer(changes: Change[], depth: number) {
    if (!changes.length) return;
    if (depth > this.limits.depth) throw new ScriptError(`Scripts set each other off more than ${this.limits.depth} deep, so they were stopped.`);
    for (const c of changes) {
      switch (c.k) {
        case "attr": if (this.world.exists(c.ref)) await this.dispatch({ hat: "changes", attr: c.attr }, c.ref, {}, depth); break;
        case "enters": case "leaves": await this.dispatch({ hat: c.k, item: c.item }, c.region, { item: c.item }, depth); break;
        case "created": if (this.world.exists(c.ref)) await this.dispatch({ hat: "created" }, c.ref, {}, depth); break;
        case "connected": case "disconnected":
          for (const end of [c.from, c.to]) if (this.world.exists(end)) await this.dispatch({ hat: c.k }, end, {}, depth);
          break;
      }
    }
  }

  private async cblock(s: Block, f: Frame) {
    const a = s.args;
    switch (s.id) {
      case "if": {
        if (truthy(this.eval(a.test as Expr, f))) await this.block(s.body, f);
        else if (s.else) await this.block(s.else, f);
        return;
      }
      case "repeat": {
        const n = Math.floor(mustNum(this.eval(a.count as Expr, f), "repeat"));
        if (n > this.limits.rounds) { f.line = s.line; throw new ScriptError(`“repeat” goes round ${this.limits.rounds.toLocaleString("en-US")} times at most.`); }
        for (let i = 0; i < n; i++) await this.block(s.body, f);
        return;
      }
      case "repeat-until": case "repeat-while": {
        const until = s.id === "repeat-until";
        for (let i = 0; ; i++) {
          const t = truthy(this.eval(a.test as Expr, f));
          if (until ? t : !t) return;
          if (i >= this.limits.rounds) { f.line = s.line; throw new ScriptError(`This loop went round ${this.limits.rounds.toLocaleString("en-US")} times, so it was stopped.`); }
          await this.block(s.body, f);
        }
      }
      case "for-each": {
        const name = (a.var as { v: string }).v.toLowerCase();
        const list = this.list(this.eval(a.list as Expr, f));
        if (list.length > this.limits.rounds) { f.line = s.line; throw new ScriptError(`“for each” goes round ${this.limits.rounds.toLocaleString("en-US")} times at most.`); }
        for (const v of list) {
          f.vars.set(name, v);
          await this.block(s.body, f);
        }
        return;
      }
    }
  }

  private async cmd(s: Cmd, f: Frame) {
    const a = s.args;
    const ev = (n: string) => this.eval(a[n] as Expr, f);
    const refs = (n: string) => this.refs(ev(n), n);
    const one = (n: string) => this.one(ev(n));
    const w = this.world;
    switch (s.id) {
      case "set-attr": {
        const v = ev("value");
        for (const r of refs("item")) w.set(r, name(a.attr), v);
        return;
      }
      case "set-var": f.vars.set(name(a.var).toLowerCase(), ev("value")); return;
      case "change-attr": {
        const by = ev("by");
        for (const r of refs("item")) w.set(r, name(a.attr), add(w.get(r, name(a.attr)), by, 1));
        return;
      }
      case "change-var": {
        const k = name(a.var).toLowerCase();
        f.vars.set(k, add(f.vars.get(k) ?? null, ev("by"), 1));
        return;
      }
      case "stamp-like": { const like = one("item"); for (const r of refs("items")) w.stamp(r, like); return; }
      case "stamp-with": {
        const pairs = (a.pairs as { items: { attr: string; value: Expr }[] }).items.map((p) => [p.attr, this.eval(p.value, f)] as const);
        for (const r of refs("items")) for (const [k, v] of pairs) w.set(r, k, v);
        return;
      }
      case "show": case "hide": for (const r of refs("item")) w.hide(r, s.id === "hide"); return;
      case "say": {
        const ms = a.duration ? this.ms(ev("duration")) : null;
        this.host.say?.(f.me, this.str(ev("text")), ms);
        if (ms) await this.pause(f, ms);
        return;
      }
      case "flash": for (const r of refs("item")) this.host.flash?.(r); return;
      case "front": case "back": for (const r of refs("item")) w.restack(r, s.id === "front"); return;
      case "move-to": {
        const x = mustNum(ev("x"), "move"), y = mustNum(ev("y"), "move");
        for (const r of refs("item")) { w.set(r, "x", x); w.set(r, "y", y); }
        return;
      }
      case "move-by": {
        const dx = mustNum(ev("dx"), "move"), dy = mustNum(ev("dy"), "move");
        for (const r of refs("item")) { w.set(r, "x", add(w.get(r, "x"), dx, 1)); w.set(r, "y", add(w.get(r, "y"), dy, 1)); }
        return;
      }
      case "glide-xy": case "glide": {
        const ms = this.ms(ev("duration"));
        const items = refs("item");
        let to: { x: number; y: number } | null = null;
        let region: Ref | null = null;
        if (s.id === "glide-xy") to = { x: mustNum(ev("x"), "glide"), y: mustNum(ev("y"), "glide") };
        else {
          const t = one("target");
          if (t.ref === "region") region = t;
          else if (t.ref === "item") to = { x: mustNum(w.get(t, "x"), "glide") + mustNum(w.get(t, "width"), "glide") + 24, y: mustNum(w.get(t, "y"), "glide") };
          else throw new ScriptError("“glide … to …” goes to a place, an item or a region.");
        }
        for (const r of items) {
          const from = { x: num(w.get(r, "x")) ?? 0, y: num(w.get(r, "y")) ?? 0 };
          const spot = region ? w.spotIn(region, r) : to!;
          w.set(r, "x", spot.x);
          w.set(r, "y", spot.y);
          if (region) w.putIn(r, region);
          this.host.glide?.(r, from, ms);
        }
        await this.pause(f, ms);
        return;
      }
      case "resize": {
        const wd = mustNum(ev("w"), "resize"), ht = mustNum(ev("h"), "resize");
        for (const r of refs("item")) { w.set(r, "width", wd); w.set(r, "height", ht); }
        return;
      }
      case "put-in": {
        const region = one("region");
        for (const r of refs("item")) {
          const spot = w.spotIn(region, r);
          w.set(r, "x", spot.x);
          w.set(r, "y", spot.y);
          w.putIn(r, region);
        }
        return;
      }
      case "arrange": case "arrange-grid": {
        const items = this.sortBy(refs("items"), name(a.attr));
        const ms = a.duration ? this.ms(ev("duration")) : 0;
        const spots = s.id === "arrange" ? this.alongLine(items, name(a.attr), (a.axis as { v: string }).v as "x" | "y", mustNum(ev("from"), "arrange"), mustNum(ev("to"), "arrange")) : this.grid(items);
        items.forEach((r, i) => {
          const from = { x: num(w.get(r, "x")) ?? 0, y: num(w.get(r, "y")) ?? 0 };
          w.set(r, "x", spots[i]!.x);
          w.set(r, "y", spots[i]!.y);
          if (ms) this.host.glide?.(r, from, ms);
        });
        if (ms) await this.pause(f, ms);
        return;
      }
      case "create": {
        const proto = a.prototype ? this.prototype(ev("prototype")) : null;
        let x: number, y: number;
        if (a.x) { x = mustNum(ev("x"), "create"); y = mustNum(ev("y"), "create"); }
        else {
          const me = f.me.ref === "item" ? f.me : null;
          x = me ? (num(w.get(me, "x")) ?? 0) + (num(w.get(me, "width")) ?? 0) + 40 : 0;
          y = me ? num(w.get(me, "y")) ?? 0 : 0;
        }
        this.newItem = w.create(this.str(ev("text")), x, y, proto);
        return;
      }
      case "connect": w.connect(one("from"), one("to"), a.label ? this.str(ev("label")) : null); return;
      case "duplicate": this.newItem = w.duplicate(one("item")); return;
      case "delete": for (const r of refs("item")) w.delete(r); return;
      case "wait": await this.pause(f, this.ms(ev("duration"))); return;
      case "wait-until": {
        while (!truthy(this.eval(a.test as Expr, f))) await this.pause(f, 250);
        return;
      }
      case "stop-script": throw new Stop();
      case "stop-all": this.stopAll(); throw new Stop();
      case "pass": throw new Pass();
      case "stop-message": {
        if (!f.message || f.hat.id !== "passes") throw new ScriptError("“stop the message” is for “when a message passes”.");
        f.message.stopped = true;
        return;
      }
      case "broadcast": {
        const value = a.value ? ev("value") : null;
        await this.broadcast(this.str(ev("message")), value, !!s.opts?.includes(1), f.depth + 1);
        return;
      }
      case "send": {
        const value = a.value ? ev("value") : null;
        const message = this.str(ev("message"));
        for (const r of refs("item")) {
          await this.dispatch({ hat: "receive", message, value }, r, { message: { name: message, value, stopped: false } }, f.depth + 1);
        }
        return;
      }
      case "send-along": {
        if (f.me.ref !== "item") throw new ScriptError("Only an item sends along its connectors.");
        const value = a.value ? ev("value") : null;
        const message = this.str(ev("message"));
        const out = (a.dir as { v: string }).v === "outgoing";
        for (const l of w.linksOf(f.me.id).filter((x) => (out ? x.from : x.to) === f.me.id)) {
          const link: Ref = { ref: "connector", id: l.id };
          const msg = { name: message, value, stopped: false };
          await this.dispatch({ hat: "passes", message, value }, link, { message: msg }, f.depth + 1);
          if (msg.stopped) continue;
          // Seen going: the page draws it along the line, and it arrives when it gets there.
          if (this.host.travel) {
            const host = this.host;
            await this.away(f, () => host.travel!(link, !out));
            if (f.gen !== this.gen) throw new Stop();
            // A wait, as any other: the work it took so far forgotten.
            f.since = Date.now();
          }
          const far: Ref = { ref: "item", id: String(out ? l.to : l.from) };
          if (w.exists(far)) await this.dispatch({ hat: "receive", message, value: msg.value }, far, { message: msg }, f.depth + 1);
        }
        return;
      }
      case "ask": case "ask-along": {
        if (!this.host.ask) throw new ScriptError("Nothing here can ask a question.");
        const q = a.question ? this.str(ev("question")) : "Which way?";
        if (s.id === "ask") {
          const choices = a.choices ? (a.choices as { items: Expr[] }).items.map((e) => this.str(this.eval(e, f))) : null;
          f.answer = await this.away(f, () => this.host.ask!(q, choices));
        } else {
          if (f.me.ref !== "item") throw new ScriptError("Only an item asks along its connectors.");
          const out = (a.dir as { v: string }).v === "outgoing";
          const links = w.linksOf(f.me.id).filter((x) => (out ? x.from : x.to) === f.me.id);
          if (!links.length) throw new ScriptError(`This item has no ${out ? "outgoing" : "incoming"} connectors to ask along.`);
          const labels = links.map((l) => String(l.label || w.name({ ref: "item", id: String(out ? l.to : l.from) }) || "…"));
          const picked = await this.away(f, () => this.host.ask!(q, labels));
          const i = labels.findIndex((x) => picked !== null && same(x, picked));
          f.answer = i >= 0 ? { ref: "connector", id: links[i]!.id } : null;
        }
        if (f.gen !== this.gen) throw new Stop();
        f.since = Date.now();
        return;
      }
      case "notify": this.host.notify?.(this.str(ev("text"))); return;
      case "play": this.host.play?.(this.str(ev("sound"))); return;
      case "log": this.host.log?.(f.owner, s.line, this.str(ev("value"))); return;
      case "open": for (const r of refs("item")) this.host.open?.(r); return;
      case "go-canvas": this.host.goCanvas?.(this.str(ev("canvas"))); return;
      case "zoom": {
        const r = one("item");
        this.tourAt = r;
        const ms = a.duration ? this.ms(ev("duration")) : 0;
        this.host.zoom?.(r, ms);
        if (ms) await this.pause(f, ms);
        return;
      }
    }
    throw new ScriptError(`“${s.id}” can't run yet.`);
  }

  // --- values ------------------------------------------------------------------------------

  /** A value with no script around it: an `every`'s interval, an `attribute`'s default. */
  private constant(e: Expr): Value {
    const hat = { k: "hat", id: "every", args: {}, body: [], line: 0 } as Hat;
    return this.eval(e, this.frame(hat, this.canvasRef(), this.canvasRef(), this.canvasRef(), {}, 0));
  }

  eval(e: Expr, f: Frame): Value {
    this.tick(f);
    const w = this.world;
    switch (e.t) {
      case "num": return Number(e.raw);
      case "str": return e.v;
      case "bool": return e.v;
      case "group": return this.eval(e.e, f);
      case "var": {
        const k = e.name.toLowerCase();
        return f.vars.has(k) ? f.vars.get(k)! : e.name;
      }
      case "word": return this.word(e.w, f);
      case "of": return this.attr(this.eval(e.of, f), e.attr);
      case "dur": return { dur: mustNum(this.eval(e.n, f), e.unit) * UNIT_MS[e.unit]! };
      case "neg": {
        const v = this.eval(e.a, f);
        return isDur(v) ? { dur: -v.dur } : -mustNum(v, "Minus");
      }
      case "not": return !truthy(this.eval(e.a, f));
      case "post": {
        const v = this.eval(e.a, f);
        const now = this.host.now();
        const neg = e.op.startsWith("is not");
        const op = neg ? "is " + e.op.slice("is not ".length) : e.op;
        let r: boolean;
        if (op === "is empty") r = isEmpty(v);
        else {
          const d = asDate(v, now);
          if (d === null) r = false;
          else if (op === "is today") r = midnight(d) === midnight(now);
          else if (op === "is past") r = d < now;
          else {
            const start = midnight(now) - new Date(now).getDay() * UNIT_MS.day!;
            r = d >= start && d < start + UNIT_MS.week!;
          }
        }
        return neg ? !r : r;
      }
      case "op": {
        if (e.op === "and") return truthy(this.eval(e.a, f)) && truthy(this.eval(e.b, f));
        if (e.op === "or") return truthy(this.eval(e.a, f)) || truthy(this.eval(e.b, f));
        const a = this.eval(e.a, f), b = this.eval(e.b, f);
        const now = this.host.now();
        switch (e.op) {
          case "is": return same(a, b);
          case "is not": return !same(a, b);
          case "<": return compare(a, b) < 0;
          case ">": return compare(a, b) > 0;
          case "<=": return compare(a, b) <= 0;
          case ">=": return compare(a, b) >= 0;
          case "contains": return contains(this.named(a), this.named(b));
          case "is before": case "is after": {
            const da = asDate(a, now), db = asDate(b, now);
            if (da === null || db === null) return false;
            return e.op === "is before" ? da < db : da > db;
          }
          case "is in": {
            if (isRef(b) && b.ref === "region") return isRef(a) && a.ref === "item" && w.regionOf(a.id)?.id === b.id;
            if (typeof b === "string" && isRef(a) && a.ref === "item") return w.regionOf(a.id)?.id === w.regionNamed(b)?.id && !!w.regionNamed(b);
            return contains(b, a);
          }
          case "is made from": {
            if (!isRef(a) || a.ref !== "item") return false;
            const p = isRef(b) ? b : w.prototypeNamed(text(b));
            return !!p && w.madeFrom(a, p);
          }
          case "as": {
            const d = asDate(a, now);
            if (d === null) throw new ScriptError(`“${this.str(a)}” isn't a date to show.`);
            return formatDate(d, this.str(b));
          }
          case "+": return add(a, b, 1);
          case "-": return add(a, b, -1);
          case "*": return mustNum(a, "Times") * mustNum(b, "Times");
          case "/": {
            const d = mustNum(b, "Dividing");
            if (d === 0) throw new ScriptError("Can't divide by 0.");
            return mustNum(a, "Dividing") / d;
          }
          case "mod": {
            const d = mustNum(b, "mod");
            if (d === 0) throw new ScriptError("Can't divide by 0.");
            const x = mustNum(a, "mod");
            return ((x % d) + d) % d;
          }
        }
        throw new ScriptError(`“${e.op}” isn't known.`);
      }
      case "call": return this.call(e.id, e.args, f);
    }
  }

  private word(wd: string, f: Frame): Value {
    const now = this.host.now();
    switch (wd) {
      case "me": return f.me;
      case "canvas": return this.canvasRef();
      case "it": return f.it ?? null;
      case "card": return this.attr(f.me, "card");
      case "the selection": return this.world.selection.filter((id) => this.world.exists({ ref: "item", id })).map((id) => ({ ref: "item" as const, id }));
      case "the clicked item": return f.target;
      case "the item": return f.item ?? null;
      case "the new item": return this.newItem;
      case "answer": return f.answer;
      case "message value": return f.message?.value ?? null;
      case "today": return { date: midnight(now) };
      case "tomorrow": return { date: midnight(now) + UNIT_MS.day! };
      case "yesterday": return { date: midnight(now) - UNIT_MS.day! };
      case "now": return { date: now };
    }
    throw new ScriptError(`“${wd}” isn't known.`);
  }

  /** `fill of me`, `cost of items` (each one's), `weekday of today`, `length of "abc"`. */
  private attr(v: Value, attr: string): Value {
    const a = attr.toLowerCase();
    if (Array.isArray(v)) return v.map((x) => this.attr(x, a));
    if (v === null) return null;
    if (isRef(v)) return this.world.get(v, a);
    if (isDate(v)) return dateAttr(v.date, a);
    if (typeof v === "string") {
      if (a === "length") return v.length;
      const item = this.world.itemNamed(v);
      if (item) return this.world.get(item, a);
      throw new ScriptError(`There's no item named “${v}”, so it has no ${attr}.`);
    }
    if (a === "length") return text(v).length;
    throw new ScriptError(`${this.str(v)} has no ${attr}.`);
  }

  private call(id: string, a: Args, f: Frame): Value {
    const w = this.world;
    const ev = (n: string) => this.eval(a[n] as Expr, f);
    const now = this.host.now();
    const nums = (n: string) => this.list(ev(n)).map((x) => num(x)).filter((x): x is number => x !== null);
    switch (id) {
      case "items": return w.items();
      case "items-where": {
        const saved = f.it;
        try {
          return w.items().filter((r) => { f.it = r; return truthy(this.eval(a.test as Expr, f)); });
        } finally { f.it = saved; }
      }
      case "items-in": {
        const r = this.region(ev("region"));
        return (this.world.get(r, "members") as Value[]).filter((x) => isRef(x) && w.exists(x));
      }
      case "items-connected": case "items-from": case "items-to": {
        const r = this.one(ev("item"));
        if (r.ref !== "item") return [];
        const out: Ref[] = [];
        for (const l of w.linksOf(r.id)) {
          if (id !== "items-to" && l.from === r.id) out.push({ ref: "item", id: String(l.to) });
          if (id !== "items-from" && l.to === r.id) out.push({ ref: "item", id: String(l.from) });
        }
        return out.filter((x) => w.exists(x));
      }
      case "items-made": {
        const p = this.prototype(ev("prototype"));
        return w.items().filter((r) => w.madeFrom(r, p));
      }
      case "item": {
        const v = ev("name");
        if (isRef(v)) return v;
        const r = w.itemNamed(this.str(v));
        if (!r) throw new ScriptError(`There's no item named “${this.str(v)}”.`);
        return r;
      }
      case "region": return this.region(ev("name"));
      case "count": return this.list(ev("list")).length;
      case "sum": return nums("list").reduce((x, y) => x + y, 0);
      case "average": { const n = nums("list"); return n.length ? n.reduce((x, y) => x + y, 0) / n.length : 0; }
      case "min": case "max": {
        const l = this.list(ev("list")).filter((x) => x !== null && x !== "");
        if (!l.length) return null;
        return l.reduce((x, y) => ((id === "min" ? compare(y, x) < 0 : compare(y, x) > 0) ? y : x));
      }
      case "first": return this.list(ev("list"))[0] ?? null;
      case "last": { const l = this.list(ev("list")); return l[l.length - 1] ?? null; }
      case "any": { const l = this.list(ev("list")); return l.length ? l[Math.floor(Math.random() * l.length)]! : null; }
      case "sorted": return this.sortBy(this.list(ev("list")), name(a.attr));
      case "join": return this.str(ev("a")) + this.str(ev("b"));
      case "round": return Math.round(mustNum(ev("n"), "round"));
      case "random": {
        const lo = Math.ceil(mustNum(ev("from"), "random")), hi = Math.floor(mustNum(ev("to"), "random"));
        return lo + Math.floor(Math.random() * (hi - lo + 1));
      }
      case "date": case "time": {
        const s = this.str(ev("text"));
        const d = id === "time" ? parseTime(s, now) : parseDate(s, now);
        if (d === null) throw new ScriptError(`“${s}” isn't a ${id === "time" ? "time of day" : "date"}.`);
        return { date: d };
      }
      case "since": case "until": {
        const v = ev("date");
        const d = asDate(v, now);
        if (d === null) return null;
        const unit = UNIT_MS[(a.unit as { v: string }).v]!;
        const diff = id === "since" ? now - d : d - now;
        // Whole days count calendar days, not 24-hour stretches.
        if (unit === UNIT_MS.day) return Math.round((midnight(id === "since" ? now : d) - midnight(id === "since" ? d : now)) / unit);
        return Math.floor(diff / unit);
      }
      case "next-tour": case "previous-tour": {
        const tour = this.sortBy(w.items().filter((r) => num(w.get(r, "tour")) !== null && w.get(r, "tour") !== null), "tour");
        if (!tour.length) return null;
        const at = this.tourAt ? tour.findIndex((r) => isRef(r) && r.id === this.tourAt!.id) : -1;
        if (at < 0) return tour[id === "next-tour" ? 0 : tour.length - 1]!;
        const i = id === "next-tour" ? at + 1 : at - 1;
        return tour[(i + tour.length) % tour.length]!;
      }
    }
    throw new ScriptError(`“${id}” can't be worked out yet.`);
  }

  // --- helpers ------------------------------------------------------------------------------

  private str(v: Value): string { return text(v, (r) => this.world.name(r)); }

  /** For `contains`: items as their names. */
  private named(v: Value): Value { return Array.isArray(v) ? v : isRef(v) ? this.world.name(v) : v; }

  private list(v: Value): Value[] { return Array.isArray(v) ? v : v === null ? [] : [v]; }

  private ms(v: Value): number {
    if (isDur(v)) return v.dur;
    return mustNum(v, "A length of time") * 1000;
  }

  /** What a slot names: an item, or a list of them; a name is looked up. */
  private refs(v: Value, what: string): Ref[] {
    const list = this.list(v);
    return list.map((x) => {
      if (isRef(x)) {
        if (!this.world.exists(x)) throw new ScriptError(`That ${x.ref} isn't on the canvas any more.`);
        return x;
      }
      if (typeof x === "string") {
        const r = this.world.itemNamed(x);
        if (r) return r;
        throw new ScriptError(`There's no item named “${x}”.`);
      }
      throw new ScriptError(`“${this.str(x)}” isn't an item (${what}).`);
    });
  }

  private one(v: Value): Ref {
    const rs = this.refs(v, "one");
    if (rs.length !== 1) throw new ScriptError(rs.length ? "That's several items, where one is wanted." : "There's no item there.");
    return rs[0]!;
  }

  private region(v: Value): Ref {
    if (isRef(v) && v.ref === "region") return v;
    const r = this.world.regionNamed(this.str(v));
    if (!r) throw new ScriptError(`There's no region named “${this.str(v)}”.`);
    return r;
  }

  private prototype(v: Value): Ref {
    if (isRef(v) && v.ref === "item") return v;
    const r = this.world.prototypeNamed(this.str(v));
    if (!r) throw new ScriptError(`There's no prototype named “${this.str(v)}”.`);
    return r;
  }

  private sortBy<T extends Value>(list: T[], attr: string): T[] {
    const keyed = list.map((v) => ({ v, k: this.attr(v, attr) }));
    keyed.sort((x, y) => {
      if (x.k === null && y.k === null) return 0;
      if (x.k === null) return 1;
      if (y.k === null) return -1;
      return compare(x.k, y.k);
    });
    return keyed.map((x) => x.v);
  }

  /** Along a line: by value where the values are numbers or dates (a timeline), else evenly in order. */
  private alongLine(items: Ref[], attr: string, axis: "x" | "y", from: number, to: number): { x: number; y: number }[] {
    const w = this.world;
    const now = this.host.now();
    const vals = items.map((r) => {
      const v = w.get(r, attr);
      return isDate(v) ? v.date : typeof v === "number" ? v : asDate(v, now);
    });
    const ok = vals.every((v) => v !== null);
    const lo = ok ? Math.min(...(vals as number[])) : 0;
    const hi = ok ? Math.max(...(vals as number[])) : 0;
    return items.map((r, i) => {
      const t = ok && hi > lo ? ((vals[i] as number) - lo) / (hi - lo) : items.length > 1 ? i / (items.length - 1) : 0;
      const at = from + t * (to - from);
      const x = num(w.get(r, "x")) ?? 0, y = num(w.get(r, "y")) ?? 0;
      return axis === "x" ? { x: at, y } : { x, y: at };
    });
  }

  private grid(items: Ref[]): { x: number; y: number }[] {
    const w = this.world;
    if (!items.length) return [];
    const cols = Math.ceil(Math.sqrt(items.length));
    const cw = Math.max(...items.map((r) => num(w.get(r, "width")) ?? 200)) + 24;
    const ch = Math.max(...items.map((r) => num(w.get(r, "height")) ?? 120)) + 24;
    const x0 = Math.min(...items.map((r) => num(w.get(r, "x")) ?? 0));
    const y0 = Math.min(...items.map((r) => num(w.get(r, "y")) ?? 0));
    return items.map((_, i) => ({ x: x0 + (i % cols) * cw, y: y0 + Math.floor(i / cols) * ch }));
  }

  /** Whether anything is running now. */
  get busy() { return this.active > 0; }
}

const key = (r: Ref) => `${r.ref}:${r.id}`;
const name = (a: unknown) => (a as { v: string }).v;

const DAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
/** `"weekdays"`, `"weekends"`, `"monday"`, `"mon, wed, fri"`. */
function onDay(days: string, day: number): boolean {
  return days.split(/[\s,]+/).filter(Boolean).some((d) => {
    if (d === "weekdays" || d === "weekday") return day >= 1 && day <= 5;
    if (d === "weekends" || d === "weekend") return day === 0 || day === 6;
    if (d === "every" || d === "day" || d === "daily" || d === "everyday") return true;
    const i = DAY_NAMES.findIndex((n) => n.startsWith(d.slice(0, 3)));
    return i === day;
  });
}
