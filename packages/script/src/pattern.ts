// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/* A table entry's pattern, read once into parts the parser and the printer share. */
import { BLOCKS, COMMANDS, HATS, REPORTERS, type Entry } from "./table.js";

export type SlotKind = "expr" | "atom" | "attr" | "ident" | "many" | "pairs" | "choice";

export type El =
  | { k: "lit"; w: string; show: string }
  | { k: "slot"; name: string; kind: SlotKind; choices?: string[] }
  | { k: "opt"; idx: number; els: El[] };

export function compile(pattern: string): El[] {
  let idx = 0;
  const toks = pattern.match(/\{[^}]+\}|\[|\]|[^\s[\]{}]+/g) ?? [];
  let p = 0;
  function seq(inOpt: boolean): El[] {
    const out: El[] = [];
    while (p < toks.length) {
      const t = toks[p]!;
      if (t === "]") {
        if (!inOpt) throw new Error(`pattern "${pattern}": stray ]`);
        p++;
        return out;
      }
      p++;
      if (t === "[") {
        const i = idx++;
        out.push({ k: "opt", idx: i, els: seq(true) });
      } else if (t.startsWith("{")) {
        const [name, kind = "expr"] = t.slice(1, -1).split(":") as [string, string?];
        if (kind.includes("|")) out.push({ k: "slot", name, kind: "choice", choices: kind.split("|") });
        else out.push({ k: "slot", name, kind: kind as SlotKind });
      } else {
        out.push({ k: "lit", w: t.toLowerCase(), show: t });
      }
    }
    if (inOpt) throw new Error(`pattern "${pattern}": no ]`);
    return out;
  }
  return seq(false);
}

export interface Compiled<E extends Entry = Entry> { entry: E; els: El[] }

const cache = new Map<string, El[]>();
export function els(pattern: string): El[] {
  let e = cache.get(pattern);
  if (!e) cache.set(pattern, (e = compile(pattern)));
  return e;
}

const byId = new Map<string, Entry>();
for (const e of [...HATS, ...BLOCKS, ...COMMANDS, ...REPORTERS]) {
  if (byId.has(e.id) && !REPORTERS.includes(e)) throw new Error(`two entries are "${e.id}"`);
  byId.set(e.id, e);
}
export const hatById = new Map(HATS.map((e) => [e.id, e]));
export const blockById = new Map(BLOCKS.map((e) => [e.id, e]));
export const commandById = new Map(COMMANDS.map((e) => [e.id, e]));
export const reporterById = new Map(REPORTERS.map((e) => [e.id, e]));

/** The words a pattern may begin with, or null if it begins with a slot. */
export function firstWords(el: El[]): string[] | null {
  const out: string[] = [];
  for (const e of el) {
    if (e.k === "lit") { out.push(e.w); return out; }
    if (e.k === "slot") {
      if (e.kind === "choice") { out.push(...e.choices!); return out; }
      return null;
    }
    const inner = firstWords(e.els);
    if (inner === null) return null;
    out.push(...inner);
  }
  return out;
}
