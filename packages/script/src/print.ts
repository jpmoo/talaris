// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/*
 * The tree back into text, the one way it is written: the words lowercase, the
 * short forms long (`me.fill` is `fill of me`, `=` is `is`, `self` is `me`), two
 * spaces a level, `--` for a comment. A script written so reads back to the same
 * text; one the blocks made gets brackets where a value would otherwise run on.
 */
import type { Arg, Args, Block, Expr, Hat, Script, Stmt } from "./ast.js";
import { blockById, commandById, els, hatById, reporterById, type El } from "./pattern.js";
import { INFIX, POSTFIX, PREC } from "./table.js";

const INFIX_PREC = new Map(INFIX.map((o) => [o.op, o.prec]));
const IND = "  ";
/** Words an operator can begin with: a value followed by any other word stops before it. */
const OP_START = new Set([...INFIX, ...POSTFIX].map((o) => o.op.split(" ")[0]!));

export function print(script: Script): string {
  prepare(script);
  const out: string[] = [];
  for (const s of script.stmts) stmt(s, 0, out);
  return out.join("\n") + (out.length ? "\n" : "");
}

function withNote(text: string, note: string | undefined): string {
  if (note === undefined) return text;
  return text ? `${text}  -- ${note}` : `-- ${note}`;
}

function end(label: string | undefined, note: string | undefined, depth: number, out: string[]) {
  out.push(IND.repeat(depth) + withNote(label ? `end ${label}` : "end", note));
}

function stmt(s: Stmt, depth: number, out: string[]) {
  const ind = IND.repeat(depth);
  switch (s.k) {
    case "blank": out.push(""); return;
    case "comment": out.push(ind + (s.text ? `-- ${s.text}` : "--")); return;
    case "cmd": out.push(ind + withNote(pattern(els(commandById.get(s.id)!.pattern), s.args, s.opts, true), s.note)); return;
    case "decl": {
      let t = `attribute ${s.name}`;
      if (s.type) t += `, ${s.type}`;
      if (s.default) t += `, default ${expr(s.default, PREC.atom, false)}`;
      if (s.choices) t += `, choices ${s.choices.map((c, i) => expr(c, PREC.atom, i === s.choices!.length - 1)).join(" ")}`;
      out.push(ind + withNote(t, s.note));
      return;
    }
    case "broken": {
      out.push(ind + s.raw);
      if (s.opens) {
        for (const b of s.body ?? []) stmt(b, depth + 1, out);
        if (s.endLine !== undefined) end(s.endLabel, undefined, depth, out);
      }
      return;
    }
    case "hat": {
      let head = pattern(els(hatById.get(s.id)!.pattern), s.args, s.opts, !s.cond);
      if (s.cond) head += ` if ${expr(s.cond, PREC.test, true)}`;
      out.push(ind + withNote(head, s.note));
      for (const b of s.body) stmt(b, depth + 1, out);
      end(s.endLabel, s.endNote, depth, out);
      return;
    }
    case "block": {
      block(s, depth, out, "");
      return;
    }
  }
}

function block(s: Block, depth: number, out: string[], lead: string) {
  const ind = IND.repeat(depth);
  out.push(ind + withNote(lead + pattern(els(blockById.get(s.id)!.pattern), s.args, s.opts, true), s.note));
  for (const b of s.body) stmt(b, depth + 1, out);
  if (s.else) {
    const only = s.else.length === 1 ? s.else[0] : undefined;
    if (only && only.k === "block" && only.elseIf) {
      block(only, depth, out, "else ");
      return; // its end is ours
    } else if (only && only.k === "broken" && only.opens === "block" && only.raw.toLowerCase().startsWith("else")) {
      out.push(ind + only.raw);
      for (const b of only.body ?? []) stmt(b, depth + 1, out);
    } else {
      out.push(ind + withNote("else", s.elseNote));
      for (const b of s.else) stmt(b, depth + 1, out);
    }
  }
  end(endLabelOf(s), endNoteOf(s), depth, out);
}

/** The chain's end is kept on its outermost `if`; an `else if` asks it. */
const chainEnd = new WeakMap<Block, { label?: string; note?: string }>();
function endLabelOf(s: Block) { return s.elseIf ? chainEnd.get(s)?.label : s.endLabel; }
function endNoteOf(s: Block) { return s.elseIf ? chainEnd.get(s)?.note : s.endNote; }

/** Before printing, hand each `else if` its chain's end. */
function prepare(script: Script) {
  const walk = (list: Stmt[]) => {
    for (const s of list) {
      if (s.k === "hat") walk(s.body);
      if (s.k === "broken") walk(s.body ?? []);
      if (s.k === "block") {
        walk(s.body);
        if (s.else) {
          walk(s.else);
          let inner = s.else.length === 1 ? s.else[0] : undefined;
          while (inner && inner.k === "block" && inner.elseIf) {
            chainEnd.set(inner, { label: s.endLabel, note: s.endNote });
            inner = inner.else && inner.else.length === 1 ? inner.else[0] : undefined;
          }
        }
      }
    }
  };
  walk(script.stmts);
}

/** A pattern with its slots filled. `tail`: nothing follows it on the line. */
function pattern(el: El[], args: Args, opts: number[] | undefined, tail: boolean): string {
  const shown = flatten(el, opts ?? []);
  return shown.map((e, i) => {
    if (e.k === "lit") return e.show;
    const next = shown[i + 1];
    const last = next ? next.k === "lit" && !OP_START.has(next.w) : tail;
    return arg(e, args[e.name], last);
  }).join(" ");
}

function flatten(el: El[], opts: number[]): Exclude<El, { k: "opt" }>[] {
  const out: Exclude<El, { k: "opt" }>[] = [];
  for (const e of el) {
    if (e.k === "opt") { if (opts.includes(e.idx)) out.push(...flatten(e.els, opts)); }
    else out.push(e);
  }
  return out;
}

function arg(slot: Extract<El, { k: "slot" }>, a: Arg | undefined, tail: boolean): string {
  if (!a) return "?";
  switch (a.t) {
    case "name": return a.v;
    case "choice": return a.v;
    case "many": return a.items.map((e, i) => expr(e, PREC.atom, tail && i === a.items.length - 1)).join(" ");
    case "pairs": return a.items.map((p, i) => `${p.attr} ${expr(p.value, PREC.atom, tail && i === a.items.length - 1)}`).join(", ");
    default: return expr(a, slot.kind === "atom" ? PREC.atom : PREC.test, tail);
  }
}

/**
 * A value. `min` is how tightly the place it goes binds; `tail` that nothing
 * follows it, so a value that runs on to the end (`items where …`) needs no
 * brackets there.
 */
export function expr(e: Expr, min: number, tail: boolean): string {
  switch (e.t) {
    case "num": return e.raw;
    case "str": return `"${e.v.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`;
    case "bool": return e.v ? "true" : "false";
    case "word": return e.w;
    case "var": return e.name;
    case "group": return `(${expr(e.e, PREC.test, true)})`;
    case "of": return `${e.attr} of ${expr(e.of, PREC.atom, tail)}`;
    case "dur": {
      const n = e.n.t === "num" || e.n.t === "var" || e.n.t === "group" ? expr(e.n, PREC.atom, false) : `(${expr(e.n, PREC.test, true)})`;
      return `${n} ${e.unit}`;
    }
    case "neg": return wrap(PREC.atom, min, (t) => `-${expr(e.a, PREC.neg, t)}`, tail);
    case "not": return wrap(PREC.not, min, (t) => `not ${expr(e.a, PREC.compare, t)}`, tail);
    case "post": return wrap(PREC.compare, min, () => `${expr(e.a, PREC.compare + 1, false)} ${e.op}`, tail);
    case "op": {
      const p = INFIX_PREC.get(e.op)!;
      return wrap(p, min, (t) => `${expr(e.a, p, false)} ${e.op} ${expr(e.b, p + 1, t)}`, tail);
    }
    case "call": {
      const el = els(reporterById.get(e.id)!.pattern);
      const shown = flatten(el, e.opts ?? []);
      const lastEl = shown[shown.length - 1];
      const loose = lastEl?.k === "slot" && (lastEl.kind === "expr" || lastEl.kind === "many" || lastEl.kind === "pairs");
      if (loose && !tail) return `(${pattern(el, e.args, e.opts, true)})`;
      return pattern(el, e.args, e.opts, tail);
    }
  }
}

function wrap(prec: number, min: number, body: (tail: boolean) => string, tail: boolean): string {
  return prec < min ? `(${body(true)})` : body(tail);
}

