// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/*
 * A script checked as it is written: what didn't read, and what reads but can't be
 * meant. Errors stop a script from running; warnings are said and it runs anyway.
 * The same check stands between Morgan and a canvas (docs/CANVAS-SCRIPT.md, "Morgan").
 *
 * What the canvas holds — its items' names, its regions, the attributes its items
 * have — comes in `context` when there is one. Without it, only the script itself is
 * checked.
 */
import type { Arg, Args, Diagnostic, Expr, Script, Stmt } from "./ast.js";
import { parse } from "./parse.js";
import { hatById } from "./pattern.js";
import { ATTRIBUTES, type ScriptKind } from "./table.js";

export interface CheckContext {
  kind: ScriptKind;
  /** Attributes some item on the canvas has, or the canvas script declares. */
  attributes?: string[];
  /** Items' names, regions' titles, prototypes' names. */
  items?: string[];
  regions?: string[];
  prototypes?: string[];
  /** Whether this canvas allows the Library's blocks. */
  library?: boolean;
}

const BUILT_IN = new Map(ATTRIBUTES.map((a) => [a.name, a]));
/** What an item, connector or region has of itself: a declared attribute can't take one of these names. A card's, a date's and a text's are read through them. */
const OWN_BUILT_IN = new Map(ATTRIBUTES.filter((a) => a.of === "item" || a.of === "connector" || a.of === "region").map((a) => [a.name, a]));
const CARD_FIELDS = new Set(ATTRIBUTES.filter((a) => a.of === "card").map((a) => a.name));
const KIND_NAME: Record<ScriptKind, string> = { canvas: "the canvas's", item: "an item's", connector: "a connector's", region: "a region's" };
const SECONDS: Record<string, number> = { second: 1, seconds: 1, minute: 60, minutes: 60, hour: 3600, hours: 3600, day: 86400, days: 86400, week: 604800, weeks: 604800 };

export function check(text: string, context: CheckContext): { script: Script; diagnostics: Diagnostic[] } {
  const { script, diagnostics } = parse(text);
  const out = [...diagnostics];
  const say = (line: number, severity: Diagnostic["severity"], message: string) => out.push({ line, severity, message });
  const lower = (xs?: string[]) => (xs ? new Set(xs.map((x) => x.toLowerCase())) : undefined);
  const items = lower(context.items);
  const regions = lower(context.regions);
  const prototypes = lower(context.prototypes);
  const declared = new Set<string>();
  for (const s of script.stmts) if (s.k === "decl") {
    const n = s.name.toLowerCase();
    if (declared.has(n)) say(s.line, "error", `“${s.name}” is declared twice.`);
    declared.add(n);
    if (OWN_BUILT_IN.has(n)) say(s.line, "error", `“${s.name}” is a built-in attribute already.`);
  }
  const known = new Set([...declared, ...(lower(context.attributes) ?? [])]);

  for (const s of script.stmts) {
    switch (s.k) {
      case "decl":
        if (context.kind !== "canvas") say(s.line, "error", "Attributes are declared in the canvas's script.");
        break;
      case "cmd":
      case "block":
        say(s.line, "warning", "This block isn't under a hat, so it never runs.");
        break;
      case "hat": {
        const entry = hatById.get(s.id)!;
        if (!entry.in.includes(context.kind)) {
          say(s.line, "error", `“${entry.pattern.replace(/\{(\w+)[^}]*\}/g, "…").replace(/[[\]]/g, "")}” goes in ${entry.in.map((k) => KIND_NAME[k]).join(" or ")} script, not ${KIND_NAME[context.kind]}.`);
        }
        if (s.id === "every") interval(s.args.interval as Expr, s.line);
        if (s.id === "changes") attrRead((s.args.attr as { v: string }).v, s.line);
        const hat = { id: s.id, set: new Set<string>(), asked: false, line: s.line };
        collectSets(s.body, hat.set);
        if (s.cond) value(s.cond, s.line, hat, false);
        body(s.body, hat);
        break;
      }
    }
  }

  type HatScope = { id: string; set: Set<string>; asked: boolean; line: number };

  function interval(e: Expr | undefined, line: number) {
    if (!e) return;
    const secs = e.t === "num" ? Number(e.raw) : e.t === "dur" && e.n.t === "num" ? Number(e.n.raw) * (SECONDS[e.unit] ?? 1) : NaN;
    if (!Number.isNaN(secs) && secs < 1) say(line, "error", "The heartbeat beats once a second, so “every” can't be quicker than 1 second.");
  }

  function collectSets(list: Stmt[], set: Set<string>) {
    for (const s of list) {
      if (s.k === "cmd" && (s.id === "set-var" || s.id === "change-var")) set.add((s.args.var as { v: string }).v.toLowerCase());
      if (s.k === "block") {
        if (s.id === "for-each") set.add((s.args.var as { v: string }).v.toLowerCase());
        collectSets(s.body, set);
        if (s.else) collectSets(s.else, set);
      }
      if (s.k === "broken" && s.body) collectSets(s.body, set);
    }
  }

  function body(list: Stmt[], hat: HatScope) {
    for (const s of list) {
      if (s.k === "cmd") {
        args(s.args, s.line, hat);
        if (s.id === "set-attr" || s.id === "change-attr") {
          const name = (s.args.attr as { v: string }).v;
          const target = s.args.item as Expr;
          const onCard = target?.t === "word" && target.w === "card" || target?.t === "of" && target.attr === "card";
          const b = (onCard ? BUILT_IN : OWN_BUILT_IN).get(name.toLowerCase());
          if (b?.readOnly && (onCard ? b.of === "card" : true)) say(s.line, "error", `“${name}” can't be set: it is worked out from the canvas.`);
          libraryUse(name, s.args.item as Expr, s.line);
        }
        if (s.id === "ask" || s.id === "ask-along") hat.asked = true;
        if (s.id === "create" && s.args.prototype) named(s.args.prototype as Expr, prototypes, "prototype", s.line);
        if (s.id === "put-in") named(s.args.region as Expr, regions, "region", s.line);
      } else if (s.k === "block") {
        args(s.args, s.line, hat);
        body(s.body, hat);
        if (s.else) body(s.else, hat);
      } else if (s.k === "hat") {
        // The parser keeps hats at the top.
      } else if (s.k === "decl") {
        say(s.line, "error", "Attributes are declared at the top of the canvas's script, not inside a block.");
      } else if (s.k === "broken" && s.body) {
        body(s.body, hat);
      }
    }
  }

  function args(a: Args, line: number, hat: HatScope) {
    for (const v of Object.values(a)) arg(v, line, hat);
  }

  function arg(a: Arg, line: number, hat: HatScope) {
    switch (a.t) {
      case "name": case "choice": return;
      case "many": a.items.forEach((e) => value(e, line, hat, false)); return;
      case "pairs": a.items.forEach((p) => { value(p.value, line, hat, false); }); return;
      default: value(a, line, hat, false);
    }
  }

  function value(e: Expr, line: number, hat: HatScope, inWhere: boolean) {
    switch (e.t) {
      case "num": case "str": case "bool": return;
      case "word":
        if (e.w === "it" && !inWhere) say(line, "error", "“it” only means something inside “items where …”.");
        if (e.w === "the item" && hat.id !== "enters" && hat.id !== "leaves") say(line, "warning", "“the item” is set only under “when an item enters” or “leaves”.");
        if (e.w === "message value" && hat.id !== "receive" && hat.id !== "passes") say(line, "warning", "“message value” is set only under “when I receive …”.");
        if (e.w === "answer" && !hat.asked) say(line, "warning", "Nothing has asked yet, so “answer” is empty here.");
        return;
      case "var":
        if (!hat.set.has(e.name.toLowerCase())) say(line, "warning", `“${e.name}” isn't set anywhere in this script, so it reads as the text “${e.name}”.`);
        return;
      case "of":
        attrRead(e.attr, line);
        libraryUse(e.attr, e.of, line);
        value(e.of, line, hat, inWhere);
        return;
      case "dur": value(e.n, line, hat, inWhere); return;
      case "op":
        value(e.a, line, hat, inWhere);
        value(e.b, line, hat, inWhere);
        if (e.op === "is made from") named(e.b, prototypes, "prototype", line);
        if (e.op === "is in") named(e.b, regions, "region", line);
        return;
      case "post": case "not": case "neg": value(e.a, line, hat, inWhere); return;
      case "group": value(e.e, line, hat, inWhere); return;
      case "call": {
        if (e.id === "item") named(e.args.name as Expr, items, "item", line);
        if (e.id === "region" || e.id === "items-in") named((e.args.name ?? e.args.region) as Expr, regions, "region", line);
        if (e.id === "items-made") named(e.args.prototype as Expr, prototypes, "prototype", line);
        if (e.id === "sorted") attrRead((e.args.attr as { v: string }).v, line);
        for (const [k, v] of Object.entries(e.args)) {
          if (e.id === "items-where" && k === "test") value(v as Expr, line, hat, true);
          else arg(v, line, hat);
        }
        return;
      }
    }
  }

  /** `item "Budget"`, `region "Done"`: does the canvas have one? Only a written name is checked. */
  function named(e: Expr | undefined, names: Set<string> | undefined, what: string, line: number) {
    if (!e || !names) return;
    const inner = e.t === "call" && (e.id === "region" || e.id === "item") ? (e.args.name as Expr) : e;
    if (inner.t === "str" && !names.has(inner.v.toLowerCase())) say(line, "warning", `There's no ${what} named “${inner.v}” on this canvas.`);
  }

  function attrRead(name: string, line: number) {
    const n = name.toLowerCase();
    if (BUILT_IN.has(n) || !context.attributes) return;
    if (!known.has(n)) say(line, "warning", `No item has “${name}” yet. It will be made when a script sets it.`);
  }

  function libraryUse(name: string, of: Expr | undefined, line: number) {
    if (context.library !== false || !of || !CARD_FIELDS.has(name.toLowerCase())) return;
    const isCard = (x: Expr): boolean => (x.t === "word" && x.w === "card") || (x.t === "of" && x.attr === "card") || (x.t === "group" && isCard(x.e));
    if (isCard(of)) say(line, "warning", `“${name} of card” is a Library block, and this canvas doesn't allow those. Turn them on in the canvas's settings.`);
  }

  out.sort((a, b) => a.line - b.line || (a.severity === b.severity ? 0 : a.severity === "error" ? -1 : 1));
  // One warning a line and a kind is enough.
  const seen = new Set<string>();
  const diagnostics2 = out.filter((d) => { const k = `${d.line}:${d.message}`; if (seen.has(k)) return false; seen.add(k); return true; });
  return { script, diagnostics: diagnostics2 };
}
