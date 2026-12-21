// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/*
 * Text into the tree (ast.ts), by the table (table.ts).
 *
 * Two passes over each line. The first word says what the line is: a hat (`when`,
 * `every`, `at`), a block that holds others (`if`, `repeat`, `for`), `else`, `end`,
 * an `attribute`, or a stack block. Then the line is read against the patterns that
 * can begin so, and the first that reads the whole line is it.
 *
 * A slot can end in more than one place — in `broadcast "tally" and wait` the value
 * could run on through `and` — so a slot is tried as far as it will go, then cut
 * short where the pattern's next word appears, until the rest of the line reads.
 *
 * A line that reads as nothing is kept as typed, with why: the red block. It never
 * takes the lines after it with it. One that began a block (`if` with a test that
 * didn't read) still holds the lines under it, down to their `end`.
 */
import type { Arg, Args, Block, Broken, Decl, Diagnostic, Expr, Hat, Script, Stmt } from "./ast.js";
import { lex, type Tok } from "./lex.js";
import { els, firstWords, type El } from "./pattern.js";
import {
  ATTRIBUTES, ATTR_TYPES, BLOCKS, COMMANDS, HATS, INFIX, OP_SPELLINGS, POSTFIX, PREC,
  REPORTERS, RESERVED, SYNONYMS, UNITS, WORDS, type Entry,
} from "./table.js";

// ---------------------------------------------------------------------------
// Reading one line

/** The multi-word names, longest first, as lists of lowercase words. */
const ATTR_NAMES = [...new Set(ATTRIBUTES.map((a) => a.name))]
  .map((n) => n.split(" "))
  .sort((a, b) => b.length - a.length);
const ATTR_SET = new Set(ATTRIBUTES.map((a) => a.name));
const WORD_LIST = WORDS.map((w) => w.w.split(" ")).sort((a, b) => b.length - a.length);
const UNIT_SET = new Set(UNITS);

/** Infix operators of more than one word, longest first; and the postfix tests. */
const MULTI_OPS = [...INFIX.map((o) => o.op), ...POSTFIX.map((o) => o.op)]
  .filter((o) => /^[a-z ]+$/.test(o))
  .map((o) => o.split(" "))
  .sort((a, b) => b.length - a.length);
const INFIX_PREC = new Map(INFIX.map((o) => [o.op, o.prec]));
const POSTFIX_SET = new Set(POSTFIX.map((o) => o.op));

interface Far { pos: number; expected: Set<string> }

class Line {
  far: Far = { pos: -1, expected: new Set() };
  constructor(readonly toks: Tok[]) {}

  expect(pos: number, what: string) {
    if (pos > this.far.pos) this.far = { pos, expected: new Set([what]) };
    else if (pos === this.far.pos) this.far.expected.add(what);
  }

  word(pos: number, limit: number): string | null {
    const t = pos < limit ? this.toks[pos] : undefined;
    return t && t.k === "w" ? t.l : null;
  }

  /** Words `ws` at `pos`, all of them. */
  words(pos: number, limit: number, ws: string[]): boolean {
    for (let i = 0; i < ws.length; i++) if (this.word(pos + i, limit) !== ws[i]) return false;
    return true;
  }

  // --- patterns -------------------------------------------------------------

  *seq(el: El[], ei: number, pos: number, limit: number, args: Args, opts: number[]): Generator<{ pos: number; args: Args; opts: number[] }> {
    if (ei === el.length) { yield { pos, args, opts }; return; }
    const e = el[ei]!;
    if (e.k === "lit") {
      const t = pos < limit ? this.toks[pos] : undefined;
      if (this.word(pos, limit) === e.w || (t?.k === "o" && t.v === e.w)) yield* this.seq(el, ei + 1, pos + 1, limit, args, opts);
      else this.expect(pos, `“${e.w}”`);
      return;
    }
    if (e.k === "opt") {
      for (const r of this.seq(e.els, 0, pos, limit, args, [...opts, e.idx])) {
        yield* this.seq(el, ei + 1, r.pos, limit, r.args, r.opts);
      }
      yield* this.seq(el, ei + 1, pos, limit, args, opts);
      return;
    }
    for (const [end, value] of this.slot(e, pos, limit, follow(el, ei + 1))) {
      yield* this.seq(el, ei + 1, end, limit, { ...args, [e.name]: value }, opts);
    }
  }

  /** Where a slot could end, and what it holds then: the longest first. */
  *slot(e: Extract<El, { k: "slot" }>, pos: number, limit: number, next: Set<string>): Generator<[number, Arg]> {
    switch (e.kind) {
      case "choice": {
        const w = this.word(pos, limit);
        if (w && e.choices!.includes(w)) yield [pos + 1, { t: "choice", v: w }];
        else this.expect(pos, e.choices!.map((c) => `“${c}”`).join(" or "));
        return;
      }
      case "attr": {
        let any = false;
        for (const [end, name] of this.attrNames(pos, limit)) { any = true; yield [end, { t: "name", v: name }]; }
        if (!any) this.expect(pos, "an attribute's name");
        return;
      }
      case "ident": {
        const t = pos < limit ? this.toks[pos] : undefined;
        if (t && t.k === "w" && !RESERVED.has(t.l)) yield [pos + 1, { t: "name", v: t.v }];
        else this.expect(pos, "a name");
        return;
      }
      case "many": {
        const items: { e: Expr; end: number }[] = [];
        let p = pos;
        for (;;) {
          const r = this.expr(PREC.atom, p, limit);
          if (!r) break;
          items.push({ e: r.e, end: r.end });
          p = r.end;
        }
        if (!items.length) this.expect(pos, "a value");
        for (let n = items.length; n > 0; n--) yield [items[n - 1]!.end, { t: "many", items: items.slice(0, n).map((i) => i.e) }];
        return;
      }
      case "pairs": {
        const items: { attr: string; value: Expr }[] = [];
        let p = pos;
        for (;;) {
          const names = [...this.attrNames(p, limit)];
          let got = false;
          for (const [end, name] of names) {
            const r = this.expr(PREC.atom, end, limit);
            if (r) { items.push({ attr: name, value: r.e }); p = r.end; got = true; break; }
          }
          if (!got) { if (!items.length) this.expect(p, "an attribute and its value"); break; }
          if (pos < limit && this.toks[p]?.k === "o" && this.toks[p]!.v === "," && p < limit) { p++; continue; }
          break;
        }
        if (items.length) yield [p, { t: "pairs", items }];
        return;
      }
      default: {
        const prec = e.kind === "atom" ? PREC.atom : PREC.test;
        const r = this.expr(prec, pos, limit);
        if (!r) { this.expect(pos, "a value"); return; }
        yield [r.end, r.e];
        // Cut it short where the pattern goes on, nearest the end first.
        for (let p = r.end - 1; p > pos; p--) {
          const w = this.word(p, limit);
          if (w && next.has(w)) {
            const s = this.expr(prec, pos, p);
            if (s && s.end === p) yield [p, s.e];
          }
        }
      }
    }
  }

  /** An attribute's name at `pos`: the built-in multi-word ones, or any one word that isn't the language's. */
  *attrNames(pos: number, limit: number): Generator<[number, string]> {
    for (const ws of ATTR_NAMES) {
      if (ws.length > 1 && this.words(pos, limit, ws)) yield [pos + ws.length, ws.join(" ")];
    }
    const t = pos < limit ? this.toks[pos] : undefined;
    if (t && t.k === "w" && (!RESERVED.has(t.l) || ATTR_SET.has(t.l))) {
      yield [pos + 1, ATTR_SET.has(t.l) ? t.l : t.v];
    }
  }

  /** The first way a table entry reads from `pos`, if any. */
  entry(list: Entry[], pos: number, limit: number, whole: boolean): { entry: Entry; pos: number; args: Args; opts: number[] } | null {
    const w = this.word(pos, limit);
    for (const entry of list) {
      const el = els(entry.pattern);
      const fw = firstWords(el);
      if (fw && (!w || !fw.includes(w))) continue;
      for (const r of this.seq(el, 0, pos, limit, {}, [])) {
        if (!whole || r.pos === limit) return { entry, ...r };
        this.expect(r.pos, "the end of the line");
      }
    }
    return null;
  }

  // --- values ---------------------------------------------------------------

  expr(min: number, pos: number, limit: number): { e: Expr; end: number } | null {
    const left = this.prefix(pos, limit);
    if (!left) return null;
    let { e, end } = left;
    for (;;) {
      const op = this.infix(end, limit);
      if (!op) break;
      if (POSTFIX_SET.has(op.op)) {
        if (PREC.compare < min) break;
        e = { t: "post", op: op.op, a: e };
        end = op.end;
        continue;
      }
      const prec = INFIX_PREC.get(op.op)!;
      if (prec < min) break;
      const right = this.expr(prec + 1, op.end, limit);
      if (!right) { this.expect(op.end, "a value"); break; }
      e = { t: "op", op: op.op, a: e, b: right.e };
      end = right.end;
    }
    return { e, end };
  }

  infix(pos: number, limit: number): { op: string; end: number } | null {
    const t = pos < limit ? this.toks[pos] : undefined;
    if (!t) return null;
    if (t.k === "o") {
      const op = OP_SPELLINGS[t.v] ?? t.v;
      return INFIX_PREC.has(op) ? { op, end: pos + 1 } : null;
    }
    if (t.k !== "w") return null;
    for (const ws of MULTI_OPS) if (this.words(pos, limit, ws)) return { op: ws.join(" "), end: pos + ws.length };
    return null;
  }

  prefix(pos: number, limit: number): { e: Expr; end: number } | null {
    const t = pos < limit ? this.toks[pos] : undefined;
    if (!t) return null;
    let r: { e: Expr; end: number } | null = null;
    if (t.k === "n") r = { e: { t: "num", raw: t.v }, end: pos + 1 };
    else if (t.k === "s") r = { e: { t: "str", v: t.v }, end: pos + 1 };
    else if (t.k === "o") {
      if (t.v === "(") {
        const inner = this.expr(PREC.test, pos + 1, limit);
        if (!inner) { this.expect(pos + 1, "a value"); return null; }
        const close = this.toks[inner.end];
        if (inner.end >= limit || !close || close.k !== "o" || close.v !== ")") { this.expect(inner.end, "“)”"); return null; }
        r = { e: { t: "group", e: inner.e }, end: inner.end + 1 };
      } else if (t.v === "-") {
        const inner = this.expr(PREC.neg, pos + 1, limit);
        if (!inner) { this.expect(pos + 1, "a value"); return null; }
        return { e: { t: "neg", a: inner.e }, end: inner.end };
      } else return null;
    } else {
      const w = SYNONYMS[t.l] ?? t.l;
      if (w === "not") {
        const inner = this.expr(PREC.compare, pos + 1, limit);
        if (!inner) { this.expect(pos + 1, "a test"); return null; }
        return { e: { t: "not", a: inner.e }, end: inner.end };
      }
      if (w === "true" || w === "false") r = { e: { t: "bool", v: w === "true" }, end: pos + 1 };
      if (!r) {
        const call = this.entry(REPORTERS, pos, limit, false);
        if (call) {
          const e: Expr = { t: "call", id: call.entry.id, args: call.args };
          if (call.opts.length) e.opts = call.opts;
          r = { e, end: call.pos };
        }
      }
      if (!r) {
        for (const [end, name] of this.attrNames(pos, limit)) {
          if (this.word(end, limit) !== "of") continue;
          const of = this.expr(PREC.atom, end + 1, limit);
          if (of) { r = { e: { t: "of", attr: name, of: of.e }, end: of.end }; break; }
        }
      }
      if (!r) {
        for (const ws of WORD_LIST) {
          if (ws.length === 1 ? w === ws[0] : this.words(pos, limit, ws)) { r = { e: { t: "word", w: ws.join(" ") }, end: pos + ws.length }; break; }
        }
      }
      if (!r && !RESERVED.has(t.l)) r = { e: { t: "var", name: t.v }, end: pos + 1 };
    }
    if (!r) return null;
    // After it: `.fill`, the short way to write `fill of …`; and a unit, `3 days`.
    for (;;) {
      const n: Tok | undefined = r.end < limit ? this.toks[r.end] : undefined;
      if (n && n.k === "o" && n.v === ".") {
        const names: [number, string][] = [...this.attrNames(r.end + 1, limit)];
        const one: [number, string] | undefined = names[names.length - 1];
        if (!one) break;
        r = { e: { t: "of", attr: one[1], of: r.e }, end: one[0] };
        continue;
      }
      if (n && n.k === "w" && UNIT_SET.has(n.l) && (r.e.t === "num" || r.e.t === "var" || r.e.t === "group")
          && this.word(r.end + 1, limit) !== "since" && this.word(r.end + 1, limit) !== "until") {
        r = { e: { t: "dur", n: r.e, unit: n.l }, end: r.end + 1 };
        continue;
      }
      break;
    }
    return r;
  }

  // --- what went wrong ------------------------------------------------------

  why(starters: string[]): { error: string; col?: number } {
    const toks = this.toks;
    const first = toks[0];
    if (first && first.k === "w" && !starters.includes(first.l) && this.far.pos <= 0) {
      const near = suggest(first.l, starters);
      return { error: `“${first.v}” isn't a block.${near ? ` Did you mean “${near}”?` : ""}`, col: first.col };
    }
    const expected = [...this.far.expected];
    const what = expected.length > 3 ? expected.slice(0, 3).join(", ") + " or more" : expected.join(" or ");
    const at = toks[this.far.pos];
    if (!at) return { error: `This line stops short: expected ${what}.` };
    const said = at.k === "s" ? `"${at.v}"` : at.v;
    return { error: `Couldn't read “${said}” here: expected ${what}.`, col: at.col };
  }
}

/** The words that may come straight after part `ei` of a pattern. */
function follow(el: El[], ei: number): Set<string> {
  const out = new Set<string>();
  for (let i = ei; i < el.length; i++) {
    const e = el[i]!;
    if (e.k === "lit") { out.add(e.w); return out; }
    if (e.k === "slot") { if (e.kind === "choice") e.choices!.forEach((c) => out.add(c)); return out; }
    for (const w of follow(e.els, 0)) out.add(w);
  }
  return out;
}

function suggest(word: string, from: string[]): string | null {
  let best: string | null = null;
  let bestD = 3;
  for (const s of new Set(from)) {
    const d = distance(word, s);
    if (d < bestD) { bestD = d; best = s; }
  }
  return best;
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return row[b.length]!;
}

const starters = (list: Entry[]) => list.flatMap((e) => firstWords(els(e.pattern)) ?? []);
const COMMAND_STARTERS = starters(COMMANDS);
const ALL_STARTERS = [...new Set([...COMMAND_STARTERS, ...starters(HATS), ...starters(BLOCKS), "else", "end", "attribute"])];
const HAT_WORDS = new Set(["when", "every", "at"]);
const BLOCK_WORDS = new Set(["if", "repeat", "for"]);

/**
 * The short ways to write a block, read as the block itself: `set me.fill = "red"`
 * is `set fill of me to "red"`. They are never printed.
 */
const ALIASES: { entry: Entry; to: string; map: (a: Args) => Args | null }[] = [
  ...["to", "="].flatMap((w) => [
    { entry: { id: "set-path", category: "attributes", pattern: `set {path:atom} ${w} {value}`, help: "" } as Entry, to: "set-attr", map: viaPath },
    { entry: { id: "set-var-eq", category: "attributes", pattern: `set {var:ident} ${w} {value}`, help: "" } as Entry, to: "set-var", map: (a: Args) => a },
  ]),
  { entry: { id: "change-path", category: "attributes", pattern: "change {path:atom} by {by}", help: "" }, to: "change-attr", map: viaPath },
];

function viaPath(a: Args): Args | null {
  const p = a.path as Expr;
  if (p?.t !== "of") return null;
  const { path: _, ...rest } = a;
  return { attr: { t: "name", v: p.attr }, item: p.of, ...rest };
}

// ---------------------------------------------------------------------------
// Reading a script

type Open = { node: Hat | Block | Broken; into: Stmt[]; word: string; chained?: boolean };

export interface Parsed {
  script: Script;
  diagnostics: Diagnostic[];
}

export function parse(text: string): Parsed {
  const stmts: Stmt[] = [];
  const diagnostics: Diagnostic[] = [];
  const stack: Open[] = [];
  const here = () => (stack.length ? stack[stack.length - 1]!.into : stmts);
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  // A last newline is no line of its own.
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();

  const broken = (line: number, raw: string, error: string, col?: number, note?: string): Broken => {
    diagnostics.push({ line, col, severity: "error", message: error });
    const b: Broken = { k: "broken", line, raw, error };
    if (col !== undefined) b.col = col;
    if (note !== undefined) b.note = note;
    return b;
  };

  lines.forEach((rawLine, i) => {
    const line = i + 1;
    const raw = rawLine.trim();
    if (!raw) { here().push({ k: "blank", line }); return; }
    const lx = lex(raw);
    if (lx.open !== undefined) { here().push(broken(line, raw, "This text has no closing quote.", lx.open)); return; }
    if (lx.bad) { here().push(broken(line, raw, `“${lx.bad.ch}” is no part of the language.`, lx.bad.col)); return; }
    const { toks, note } = lx;
    if (!toks.length) { here().push({ k: "comment", line, text: note ?? "" }); return; }
    const first = toks[0]!.k === "w" ? (toks[0] as { l: string }).l : "";
    const withNote = <T extends Stmt>(s: T): T => { if (note !== undefined) (s as { note?: string }).note = note; return s; };

    if (first === "end") {
      const top = stack.pop();
      if (!top) { here().push(broken(line, raw, "This “end” has nothing to close.", toks[0]!.col, note)); return; }
      let outer = top;
      // An `else if` shares its `if`'s end.
      while (outer.chained && stack.length) outer = stack.pop()!;
      const label = toks.slice(1).map((t) => t.v).join(" ");
      const node = outer.node;
      if (label) node.endLabel = label.toLowerCase();
      node.endLine = line;
      if (note !== undefined) (node as Hat).endNote = note;
      if (label && !(label.toLowerCase() === outer.word || (outer.word === "every" || outer.word === "at") && label.toLowerCase() === "when")) {
        diagnostics.push({ line, col: toks[1]!.col, severity: "warning", message: `This “end ${label}” closes “${outer.word}”.` });
      }
      return;
    }

    if (first === "else") {
      const top = stack[stack.length - 1];
      const node = top?.node;
      if (!top || !node || node.k !== "block" || node.id !== "if" || node.else) {
        here().push(broken(line, raw, "This “else” has no “if” to go with.", toks[0]!.col, note));
        return;
      }
      node.else = [];
      node.elseLine = line;
      if (toks.length === 1) {
        if (note !== undefined) node.elseNote = note;
        top.into = node.else;
        return;
      }
      if (toks[1]!.k === "w" && (toks[1] as { l: string }).l === "if") {
        const L = new Line(toks.slice(1));
        const r = L.entry(BLOCKS.filter((b) => b.id === "if"), 0, toks.length - 1, true);
        let inner: Block | Broken;
        if (r) inner = withNote({ k: "block", id: "if", args: r.args, body: [], line, elseIf: true } as Block);
        else {
          const w = L.why(["if"]);
          inner = broken(line, raw, w.error, w.col, note);
          inner.opens = "block";
          inner.body = [];
        }
        node.else.push(inner);
        top.into = node.else;
        stack.push({ node: inner, into: inner.body!, word: "if", chained: true });
        return;
      }
      here().push(broken(line, raw, "After “else”, only “if …”.", toks[1]!.col, note));
      return;
    }

    if (HAT_WORDS.has(first)) {
      if (stack.length) { here().push(broken(line, raw, "A hat can't go inside another block. Close the one above with “end” first.", toks[0]!.col, note)); return; }
      const L = new Line(toks);
      let hat: Hat | Broken | null = null;
      for (const entry of HATS) {
        const el = [...els(entry.pattern), ...COND];
        const fw = firstWords(el);
        if (fw && !fw.includes(first)) continue;
        for (const r of L.seq(el, 0, 0, toks.length, {}, [])) {
          if (r.pos !== toks.length) { L.expect(r.pos, "the end of the line"); continue; }
          const args = { ...r.args };
          const cond = args.cond as Expr | undefined;
          delete args.cond;
          const opts = r.opts.filter((o) => o !== COND_IDX);
          hat = withNote({ k: "hat", id: entry.id, args, body: [], line } as Hat);
          if (opts.length) hat.opts = opts;
          if (cond) hat.cond = cond;
          break;
        }
        if (hat) break;
      }
      if (!hat) {
        const w = L.why(starters(HATS));
        hat = broken(line, raw, w.error, w.col, note);
        hat.opens = "hat";
        hat.body = [];
      }
      stmts.push(hat);
      stack.push({ node: hat, into: hat.body!, word: first === "when" ? "when" : first });
      return;
    }

    if (BLOCK_WORDS.has(first)) {
      const L = new Line(toks);
      const r = L.entry(BLOCKS, 0, toks.length, true);
      let node: Block | Broken;
      if (r) {
        node = withNote({ k: "block", id: r.entry.id, args: r.args, body: [], line } as Block);
        if (r.opts.length) node.opts = r.opts;
      } else {
        const w = L.why(starters(BLOCKS));
        node = broken(line, raw, w.error, w.col, note);
        node.opens = "block";
        node.body = [];
      }
      here().push(node);
      stack.push({ node, into: node.body!, word: first });
      return;
    }

    if (first === "attribute") {
      const d = decl(toks);
      if (typeof d === "string") here().push(broken(line, raw, d, undefined, note));
      else here().push(withNote({ ...d, line }));
      return;
    }

    const L = new Line(toks);
    const r = L.entry(COMMANDS, 0, toks.length, true);
    if (r) {
      const c = withNote({ k: "cmd", id: r.entry.id, args: r.args, line } as Stmt & { k: "cmd" });
      if (r.opts.length) c.opts = r.opts;
      here().push(c);
      return;
    }
    for (const alias of ALIASES) {
      const a = new Line(toks).entry([alias.entry], 0, toks.length, true);
      const args = a && alias.map(a.args);
      if (args) { here().push(withNote({ k: "cmd", id: alias.to, args, line } as Stmt & { k: "cmd" })); return; }
    }
    const w = L.why(ALL_STARTERS);
    here().push(broken(line, raw, w.error, w.col, note));
  });

  for (const open of stack) {
    if (open.chained) continue;
    diagnostics.push({ line: open.node.line, severity: "error", message: `This “${open.word}” has no “end”.` });
  }
  return { script: { stmts }, diagnostics };
}

const COND_IDX = 1000;
const COND: El[] = [{ k: "opt", idx: COND_IDX, els: [{ k: "lit", w: "if", show: "if" }, { k: "slot", name: "cond", kind: "expr" }] }];

/** `attribute status, text, default "open", choices "open" "late" "done"` */
function decl(toks: Tok[]): Omit<Decl, "line"> | string {
  const L = new Line(toks);
  const names = [...L.attrNames(1, toks.length)];
  const name = names.find(([end]) => end === toks.length || (toks[end]?.k === "o" && toks[end]!.v === ","));
  if (!name) return "An attribute needs a name: “attribute status”.";
  const d: Omit<Decl, "line"> = { k: "decl", name: name[1] };
  let p = name[0];
  while (p < toks.length) {
    p++; // the comma
    const w = L.word(p, toks.length);
    const type = ATTR_TYPES.find((t) => L.words(p, toks.length, t.split(" ")));
    let end: number;
    if (type && d.type === undefined && d.default === undefined && d.choices === undefined) {
      d.type = type;
      end = p + type.split(" ").length;
    } else if (w === "default" && d.default === undefined) {
      const r = L.expr(PREC.atom, p + 1, toks.length);
      if (!r) return "“default” needs a value after it.";
      d.default = r.e;
      end = r.end;
    } else if (w === "choices" && d.choices === undefined) {
      const items: Expr[] = [];
      let q = p + 1;
      for (;;) {
        const r = L.expr(PREC.atom, q, toks.length);
        if (!r) break;
        items.push(r.e);
        q = r.end;
      }
      if (!items.length) return "“choices” needs at least one value after it.";
      d.choices = items;
      end = q;
    } else {
      const t = toks[p];
      return t ? `Couldn't read “${t.v}” here: expected a type (${ATTR_TYPES.join(", ")}), “default” or “choices”.` : "This line stops short after the comma.";
    }
    p = end;
    if (p < toks.length && !(toks[p]!.k === "o" && toks[p]!.v === ",")) return `Couldn't read “${toks[p]!.v}” here: expected a comma.`;
  }
  return d;
}

/** One value, alone: for a slot typed into, or a test. */
export function parseExpr(text: string): Expr | null {
  const lx = lex(text.trim());
  if (lx.open !== undefined || lx.bad || !lx.toks.length) return null;
  const L = new Line(lx.toks);
  const r = L.expr(PREC.test, 0, lx.toks.length);
  return r && r.end === lx.toks.length ? r.e : null;
}
