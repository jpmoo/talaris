// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/*
 * The blocks: Blockly's block definitions and palette, made from the table, and the
 * tree turned into Blockly's saved form and back (docs/CANVAS-SCRIPT.md, "The block
 * editor"). Pure data — no Blockly here — so it is tested without a screen, and the
 * canvas page only puts it on one.
 *
 * Each table entry is a block; an entry with parts that may be left out is a block
 * for each way of leaving them out (`say …` and `say … for …`, as Scratch has
 * them). A value is a round block, a test a hexagon. A line that didn't read is a
 * red block holding its text. What a block can't show — a comment at the end of a
 * line, `end if` written so — rides on the block's `data`, so it comes back.
 */
import type { Arg, Args, Block as CBlock, Cmd, Decl, Expr, Hat, Script, Stmt } from "./ast.js";
import { els, type El } from "./pattern.js";
import { parseExpr } from "./parse.js";
import { expr as printExpr } from "./print.js";
import { ATTR_TYPES, BLOCKS, COMMANDS, HATS, INFIX, POSTFIX, REPORTERS, UNITS, WORDS, type Category, type Entry } from "./table.js";

// ---------------------------------------------------------------------------
// Blockly's shapes, as far as this file uses them

export interface BlockDef {
  type: string;
  [key: string]: unknown;
}
export interface BlockJSON {
  type: string;
  id?: string;
  x?: number;
  y?: number;
  fields?: Record<string, string>;
  inputs?: Record<string, { block?: BlockJSON; shadow?: BlockJSON }>;
  next?: { block: BlockJSON };
  data?: string;
  icons?: { comment?: { text: string; pinned?: boolean } };
}
export interface WorkspaceJSON { blocks: { languageVersion: 0; blocks: BlockJSON[] } }

/** The block styles, by category: the canvas's theme gives each its color. */
export const CATEGORY_COLORS: Record<Category | "values" | "comments" | "broken", string> = {
  events: "#d9a62e", looks: "#8a63c9", motion: "#4a7fd6", make: "#3f9a5b", control: "#d98a2e", tests: "#5aa66a",
  attributes: "#d4683a", messages: "#c9952e", ask: "#3aa6b0", go: "#3d8fc4", library: "#2f9c94",
  values: "#6d7c8a", comments: "#6b6f75", broken: "#c0392b",
};
const CATEGORY_NAMES: [Category, string][] = [
  ["events", "Events"], ["control", "Control"], ["looks", "Looks"], ["motion", "Motion"], ["make", "Make"],
  ["attributes", "Attributes"], ["messages", "Messages"], ["tests", "Tests and math"], ["ask", "Ask and tell"], ["go", "Go"], ["library", "Library"],
];

/** Slot names that are numbers, for the palette's empty slot; the rest are texts or values. */
const NUMERIC = new Set(["x", "y", "dx", "dy", "w", "h", "count", "n", "by", "from", "to", "value"]);
const BOOL_OPS = new Set(INFIX.filter((o) => o.prec <= 4).map((o) => o.op));

// ---------------------------------------------------------------------------
// The variants: an entry once for each set of its optional parts

/** Every way of choosing an entry's optional parts, as a bit mask over their indices. */
function masks(el: El[]): number[] {
  const n = countOpts(el);
  return Array.from({ length: 1 << n }, (_, m) => m);
}
function countOpts(el: El[]): number {
  let n = 0;
  for (const e of el) if (e.k === "opt") n = Math.max(n, e.idx + 1, countOpts(e.els));
  return n;
}
/** The pattern with the optional parts of a mask in, and the rest out. */
function flat(el: El[], mask: number): Exclude<El, { k: "opt" }>[] {
  const out: Exclude<El, { k: "opt" }>[] = [];
  for (const e of el) {
    if (e.k === "opt") { if (mask & (1 << e.idx)) out.push(...flat(e.els, mask)); }
    else out.push(e);
  }
  return out;
}
const maskOf = (opts?: number[]) => (opts ?? []).reduce((m, i) => m | (1 << i), 0);
const optsOf = (mask: number) => { const o: number[] = []; for (let i = 0; i < 16; i++) if (mask & (1 << i)) o.push(i); return o; };

const typeOf = (kind: string, id: string, mask: number) => `${kind}:${id}${mask ? `:${mask}` : ""}`;
/** A block type back into its kind, entry and mask. */
function untype(type: string): { kind: string; id: string; mask: number } {
  const [kind, id = "", mask = "0"] = type.split(":");
  return { kind: kind!, id, mask: Number(mask) || 0 };
}

// ---------------------------------------------------------------------------
// Definitions

/** A pattern as a block's message and arguments. Fields for names and fixed words; inputs for values. */
function messageOf(parts: Exclude<El, { k: "opt" }>[]): { message: string; args: unknown[] } {
  const words: string[] = [];
  const args: unknown[] = [];
  for (const e of parts) {
    if (e.k === "lit") { words.push(e.show.replace(/%/g, "%%")); continue; }
    args.push(slotArg(e));
    words.push(`%${args.length}`);
  }
  return { message: words.join(" "), args };
}

function slotArg(e: Extract<El, { k: "slot" }>): unknown {
  switch (e.kind) {
    case "choice": return { type: "field_dropdown", name: e.name, options: e.choices!.map((c) => [c, c]) };
    // An attribute's name: the canvas's own dropdown (scripts.ts registers it), offering the names there are.
    case "attr": return { type: "field_talaris_attr", name: e.name, text: "fill" };
    case "ident": return { type: "field_input", name: e.name, text: "it" };
    // Several values, or attribute-value pairs: written as they are typed, read when the block is.
    case "many": return { type: "field_input", name: e.name, text: '"Yes" "No"' };
    case "pairs": return { type: "field_input", name: e.name, text: 'fill "green"' };
    default: return { type: "input_value", name: e.name, ...(e.name === "test" || e.name === "cond" ? { check: "Boolean" } : {}) };
  }
}

function defs(list: Entry[], kind: string, shape: "hat" | "stack" | "c" | "reporter"): BlockDef[] {
  const out: BlockDef[] = [];
  for (const entry of list) {
    const el = els(entry.pattern);
    for (const mask of masks(el)) {
      const { message, args } = messageOf(flat(el, mask));
      const style = `cat_${entry.category}`;
      const d: BlockDef = { type: typeOf(kind, entry.id, mask), message0: message, args0: args, inputsInline: true, style, tooltip: entry.help };
      if (shape === "hat") {
        Object.assign(d, { nextStatement: null, style: "cat_events_hat" });
        out.push(d, { ...d, type: `${d.type}+if`, message0: `${message} if %${args.length + 1}`, args0: [...args, { type: "input_value", name: "cond", check: "Boolean" }] });
        continue;
      }
      if (shape === "stack") Object.assign(d, { previousStatement: null, nextStatement: null });
      if (shape === "c") Object.assign(d, { previousStatement: null, nextStatement: null, message1: "%1", args1: [{ type: "input_statement", name: "BODY" }] });
      if (shape === "reporter") Object.assign(d, { output: null });
      out.push(d);
      if (shape === "c" && entry.id === "if") {
        out.push({ ...d, type: typeOf("b", "if-else", mask), message2: "else", message3: "%1", args3: [{ type: "input_statement", name: "ELSE" }] });
      }
    }
  }
  return out;
}

/** Every block there is, for Blockly's `defineBlocksWithJsonArray`. */
export function blockDefinitions(): BlockDef[] {
  const v = (type: string, message0: string, args0: unknown[], output: string | null = null, style = "cat_values"): BlockDef =>
    ({ type, message0, args0, output, style, inputsInline: true });
  return [
    ...defs(HATS, "h", "hat"),
    ...defs(BLOCKS, "b", "c"),
    ...defs(COMMANDS, "c", "stack"),
    ...defs(REPORTERS, "r", "reporter"),
    v("v:num", "%1", [{ type: "field_input", name: "NUM", text: "0" }], "Number"),
    v("v:str", "“%1”", [{ type: "field_input", name: "TEXT", text: "" }], "String"),
    v("v:bool", "%1", [{ type: "field_dropdown", name: "BOOL", options: [["true", "true"], ["false", "false"]] }], "Boolean", "cat_tests"),
    v("v:word", "%1", [{ type: "field_dropdown", name: "WORD", options: WORDS.map((w) => [w.w, w.w]) }]),
    v("v:var", "%1", [{ type: "field_input", name: "NAME", text: "total" }], null, "cat_attributes"),
    v("x:of", "%1 of %2", [{ type: "field_talaris_attr", name: "ATTR", text: "fill" }, { type: "input_value", name: "OF" }], null, "cat_attributes"),
    v("x:dur", "%1 %2", [{ type: "input_value", name: "N" }, { type: "field_dropdown", name: "UNIT", options: UNITS.map((u) => [u, u]) }]),
    ...INFIX.map((o) => v(`o:${o.op}`, `%1 ${o.op} %2`, [{ type: "input_value", name: "A" }, { type: "input_value", name: "B" }], BOOL_OPS.has(o.op) ? "Boolean" : null, "cat_tests")),
    ...POSTFIX.map((o) => v(`p:${o.op}`, `%1 ${o.op}`, [{ type: "input_value", name: "A" }], "Boolean", "cat_tests")),
    v("x:not", "not %1", [{ type: "input_value", name: "A", check: "Boolean" }], "Boolean", "cat_tests"),
    v("x:neg", "- %1", [{ type: "input_value", name: "A" }], null, "cat_tests"),
    // Lines of their own: a comment, a line that didn't read, one that began a block and didn't read, an attribute.
    { type: "s:comment", message0: "-- %1", args0: [{ type: "field_input", name: "TEXT", text: "" }], previousStatement: null, nextStatement: null, style: "cat_comments" },
    { type: "s:broken", message0: "%1", args0: [{ type: "field_input", name: "RAW", text: "" }], previousStatement: null, nextStatement: null, style: "cat_broken",
      tooltip: "This line doesn't read as a block yet. Change it here, or in the text." },
    { type: "s:broken-c", message0: "%1", args0: [{ type: "field_input", name: "RAW", text: "" }], message1: "%1", args1: [{ type: "input_statement", name: "BODY" }],
      previousStatement: null, nextStatement: null, style: "cat_broken", tooltip: "This line doesn't read as a block yet." },
    { type: "s:attribute", message0: "attribute %1 %2 default %3 choices %4",
      args0: [{ type: "field_input", name: "NAME", text: "status" }, { type: "field_dropdown", name: "TYPE", options: [["(any)", ""], ...ATTR_TYPES.map((t) => [t, t])] },
        { type: "input_value", name: "DEFAULT" }, { type: "field_input", name: "CHOICES", text: "" }], inputsInline: true, style: "cat_attributes",
      tooltip: "An attribute every item can have: its type, its default, the choices offered." },
  ];
}

// ---------------------------------------------------------------------------
// The palette

/** An empty slot's stand-in in the palette, so a block dragged out reads before it is filled. */
function shadowFor(name: string, kind: string): BlockJSON | undefined {
  if (kind !== "expr" && kind !== "atom") return undefined;
  if (name === "test" || name === "cond") return undefined;
  if (name === "item" || name === "target") return { type: "v:word", fields: { WORD: "me" } };
  if (name === "items" || name === "list") return { type: "r:items" };
  if (name === "duration" || name === "interval") return { type: "x:dur", fields: { UNIT: "seconds" }, inputs: { N: { shadow: { type: "v:num", fields: { NUM: "1" } } } } };
  if (NUMERIC.has(name)) return { type: "v:num", fields: { NUM: name === "count" ? "10" : "0" } };
  return { type: "v:str", fields: { TEXT: "" } };
}

function paletteBlock(type: string, parts: Exclude<El, { k: "opt" }>[]): BlockJSON & { kind: "block" } {
  const inputs: Record<string, { shadow: BlockJSON }> = {};
  for (const e of parts) {
    if (e.k !== "slot") continue;
    const s = shadowFor(e.name, e.kind);
    if (s) inputs[e.name] = { shadow: s };
  }
  return { kind: "block", type, ...(Object.keys(inputs).length ? { inputs } : {}) };
}

/** Blockly's toolbox: a category for each of the table's, its blocks in the table's order. */
export function toolbox(): { kind: "categoryToolbox"; contents: unknown[] } {
  const byCat = new Map<string, unknown[]>();
  const add = (cat: string, b: unknown) => { if (!byCat.has(cat)) byCat.set(cat, []); byCat.get(cat)!.push(b); };
  const from = (list: Entry[], kind: string, hat = false) => {
    for (const entry of list) {
      const el = els(entry.pattern);
      for (const mask of masks(el)) {
        // `repeat 10` and `repeat 10 times` are one block to use: the palette shows the first.
        if (entry.id === "repeat" && mask) continue;
        add(hat ? "events" : entry.category, paletteBlock(typeOf(kind, entry.id, mask), flat(el, mask)));
        if (kind === "b" && entry.id === "if" && mask === 0) add("control", { kind: "block", type: "b:if-else" });
      }
    }
  };
  from(HATS, "h", true);
  from(BLOCKS, "b");
  from(COMMANDS, "c");
  from(REPORTERS, "r");
  const val = (cat: string, b: BlockJSON) => add(cat, { kind: "block", ...b });
  val("tests", { type: "v:num", fields: { NUM: "0" } });
  val("tests", { type: "v:str", fields: { TEXT: "" } });
  val("tests", { type: "v:bool", fields: { BOOL: "true" } });
  for (const o of INFIX) val("tests", { type: `o:${o.op}` });
  for (const o of POSTFIX) val("tests", { type: `p:${o.op}` });
  val("tests", { type: "x:not" });
  val("tests", { type: "x:neg" });
  val("tests", { type: "x:dur", fields: { UNIT: "seconds" }, inputs: { N: { shadow: { type: "v:num", fields: { NUM: "1" } } } } } as BlockJSON);
  val("attributes", { type: "x:of", fields: { ATTR: "fill" }, inputs: { OF: { shadow: { type: "v:word", fields: { WORD: "me" } } } } } as BlockJSON);
  val("attributes", { type: "v:word", fields: { WORD: "me" } });
  val("attributes", { type: "v:var", fields: { NAME: "total" } });
  val("attributes", { type: "s:attribute", fields: { NAME: "status", TYPE: "text", CHOICES: "" } });
  val("control", { type: "s:comment", fields: { TEXT: "" } });
  // The Library: a card's own fields, read and set through the Library (when the canvas allows it).
  const card = { OF: { shadow: { type: "v:word", fields: { WORD: "card" } } } };
  for (const f of ["status", "due", "done", "title", "words", "modified"]) val("library", { type: "x:of", fields: { ATTR: f }, inputs: card } as BlockJSON);
  add("library", { kind: "block", type: "c:set-attr", fields: { attr: "status" }, inputs: { item: { shadow: { type: "v:word", fields: { WORD: "card" } } }, value: { shadow: { type: "v:str", fields: { TEXT: "done" } } } } });
  add("library", { kind: "block", type: "c:set-attr", fields: { attr: "due" }, inputs: { item: { shadow: { type: "v:word", fields: { WORD: "card" } } }, value: { shadow: { type: "v:str", fields: { TEXT: "2027-01-15" } } } } });
  return {
    kind: "categoryToolbox",
    contents: CATEGORY_NAMES.map(([cat, name]) => ({ kind: "category", name, categorystyle: `cat_${cat}`, contents: byCat.get(cat) ?? [] }))
      .filter((c) => (c.contents as unknown[]).length),
  };
}

// ---------------------------------------------------------------------------
// The tree, as blocks

interface Kept { note?: string; endLabel?: string; endNote?: string; elseNote?: string }
const keep = (k: Kept): string | undefined => (Object.values(k).some((v) => v !== undefined) ? JSON.stringify(k) : undefined);
const kept = (b: BlockJSON): Kept => { try { return b.data ? (JSON.parse(b.data) as Kept) : {}; } catch { return {}; } };

function exprBlock(e: Expr): BlockJSON {
  switch (e.t) {
    case "num": return { type: "v:num", fields: { NUM: e.raw } };
    case "str": return { type: "v:str", fields: { TEXT: e.v } };
    case "bool": return { type: "v:bool", fields: { BOOL: e.v ? "true" : "false" } };
    case "word": return { type: "v:word", fields: { WORD: e.w } };
    case "var": return { type: "v:var", fields: { NAME: e.name } };
    // Brackets written are kept on what they hold: blocks don't show them, the text does.
    case "group": { const b = exprBlock(e.e); b.data = JSON.stringify({ group: true }); return b; }
    case "of": return { type: "x:of", fields: { ATTR: e.attr }, inputs: { OF: { block: exprBlock(e.of) } } };
    case "dur": return { type: "x:dur", fields: { UNIT: e.unit }, inputs: { N: { block: exprBlock(e.n) } } };
    case "op": return { type: `o:${e.op}`, inputs: { A: { block: exprBlock(e.a) }, B: { block: exprBlock(e.b) } } };
    case "post": return { type: `p:${e.op}`, inputs: { A: { block: exprBlock(e.a) } } };
    case "not": return { type: "x:not", inputs: { A: { block: exprBlock(e.a) } } };
    case "neg": return { type: "x:neg", inputs: { A: { block: exprBlock(e.a) } } };
    case "call": return { type: typeOf("r", e.id, maskOf(e.opts)), ...argsBlock(e.args) };
  }
}

/** A block's slots: fields for names and words, inputs for values. */
function argsBlock(args: Args): Pick<BlockJSON, "fields" | "inputs"> {
  const fields: Record<string, string> = {};
  const inputs: Record<string, { block: BlockJSON }> = {};
  for (const [name, a] of Object.entries(args)) {
    switch (a.t) {
      case "name": case "choice": fields[name] = a.v; break;
      case "many": fields[name] = a.items.map((e) => printExpr(e, 9, false)).join(" "); break;
      case "pairs": fields[name] = a.items.map((p) => `${p.attr} ${printExpr(p.value, 9, false)}`).join(", "); break;
      default: inputs[name] = { block: exprBlock(a) };
    }
  }
  return { ...(Object.keys(fields).length ? { fields } : {}), ...(Object.keys(inputs).length ? { inputs } : {}) };
}

function withComment(b: BlockJSON, note: string | undefined): BlockJSON {
  if (note !== undefined && note !== "") b.icons = { comment: { text: note, pinned: false } };
  return b;
}

function stmtBlock(s: Stmt): BlockJSON | null {
  switch (s.k) {
    case "blank": return null;
    case "comment": return { type: "s:comment", fields: { TEXT: s.text } };
    case "broken": {
      if (s.opens) {
        const b: BlockJSON = { type: "s:broken-c", fields: { RAW: s.raw } };
        const body = chain(s.body ?? []);
        if (body) b.inputs = { BODY: { block: body } };
        const d = keep({ endLabel: s.endLabel });
        if (d) b.data = d;
        return withComment(b, s.note);
      }
      return withComment({ type: "s:broken", fields: { RAW: s.raw } }, s.note);
    }
    case "cmd": return withComment({ type: typeOf("c", s.id, maskOf(s.opts)), ...argsBlock(s.args) }, s.note);
    case "decl": {
      const b: BlockJSON = { type: "s:attribute", fields: { NAME: s.name, TYPE: s.type ?? "", CHOICES: (s.choices ?? []).map((c) => printExpr(c, 9, false)).join(" ") } };
      if (s.default) b.inputs = { DEFAULT: { block: exprBlock(s.default) } };
      return withComment(b, s.note);
    }
    case "block": {
      const hasElse = s.id === "if" && s.else !== undefined;
      const b: BlockJSON = { type: hasElse ? typeOf("b", "if-else", maskOf(s.opts)) : typeOf("b", s.id, maskOf(s.opts)), ...argsBlock(s.args) };
      const body = chain(s.body);
      const elseBody = hasElse ? chain(s.else!) : null;
      b.inputs = { ...(b.inputs ?? {}), ...(body ? { BODY: { block: body } } : {}), ...(elseBody ? { ELSE: { block: elseBody } } : {}) };
      if (!Object.keys(b.inputs).length) delete b.inputs;
      const d = keep({ endLabel: s.elseIf ? undefined : s.endLabel, endNote: s.endNote, elseNote: s.elseNote });
      if (d) b.data = d;
      return withComment(b, s.note);
    }
    case "hat": {
      const b: BlockJSON = { type: `${typeOf("h", s.id, maskOf(s.opts))}${s.cond ? "+if" : ""}`, ...argsBlock(s.args) };
      if (s.cond) b.inputs = { ...(b.inputs ?? {}), cond: { block: exprBlock(s.cond) } };
      const body = chain(s.body);
      if (body) b.next = { block: body };
      const d = keep({ endLabel: s.endLabel, endNote: s.endNote });
      if (d) b.data = d;
      return withComment(b, s.note);
    }
  }
}

/** Statements as one stack: each the next of the one before. */
function chain(list: Stmt[]): BlockJSON | null {
  const blocks = list.map(stmtBlock).filter((b): b is BlockJSON => b !== null);
  for (let i = blocks.length - 2; i >= 0; i--) blocks[i]!.next = { block: blocks[i + 1]! };
  return blocks[0] ?? null;
}

/**
 * A script as Blockly's saved workspace. Each hat is a stack of its own, down the page in the script's order; lines
 * between them that are no hat's (an attribute, a comment, a loose block) each a stack too.
 */
export function toBlocks(script: Script): WorkspaceJSON {
  const top: BlockJSON[] = [];
  let y = 20;
  let run: Stmt[] = [];
  const flush = () => {
    const b = chain(run);
    run = [];
    if (!b) return;
    top.push({ ...b, x: 20, y });
    y += 60 + 40 * depth(b);
  };
  for (const s of script.stmts) {
    if (s.k === "hat" || s.k === "decl" || (s.k === "broken" && s.opens === "hat")) {
      flush();
      run = [s];
      flush();
    } else if (s.k !== "blank") run.push(s);
  }
  flush();
  return { blocks: { languageVersion: 0, blocks: top } };
}

/** About how many lines a stack takes, to space the next one below it. */
function depth(b: BlockJSON | undefined): number {
  if (!b) return 0;
  let n = 1;
  for (const i of Object.values(b.inputs ?? {})) if (i.block && (i.block.next || i.block.inputs)) n += depth(i.block);
  return n + depth(b.next?.block);
}

// ---------------------------------------------------------------------------
// Blocks, back into the tree

function blockExpr(b: BlockJSON | undefined): Expr {
  if (!b) return { t: "var", name: "?" };
  if (b.data?.includes('"group"')) {
    const { data: _, ...rest } = b;
    return { t: "group", e: blockExpr(rest) };
  }
  const f = b.fields ?? {};
  const inp = (n: string) => blockExpr(b.inputs?.[n]?.block ?? b.inputs?.[n]?.shadow);
  const { kind, id, mask } = untype(b.type);
  switch (b.type) {
    case "v:num": return { t: "num", raw: (f.NUM ?? "0").trim() || "0" };
    case "v:str": return { t: "str", v: f.TEXT ?? "" };
    case "v:bool": return { t: "bool", v: f.BOOL === "true" };
    case "v:word": return { t: "word", w: f.WORD ?? "me" };
    case "v:var": return { t: "var", name: (f.NAME ?? "").trim() || "?" };
    case "x:of": return { t: "of", attr: f.ATTR ?? "fill", of: inp("OF") };
    case "x:dur": return { t: "dur", n: inp("N"), unit: f.UNIT ?? "seconds" };
    case "x:not": return { t: "not", a: inp("A") };
    case "x:neg": return { t: "neg", a: inp("A") };
  }
  if (kind === "o") return { t: "op", op: b.type.slice(2), a: inp("A"), b: inp("B") };
  if (kind === "p") return { t: "post", op: b.type.slice(2), a: inp("A") };
  if (kind === "r") {
    const e: Expr = { t: "call", id, args: blockArgs(b, REPORTERS.find((r) => r.id === id)!, mask) };
    if (mask) e.opts = optsOf(mask);
    return e;
  }
  return { t: "var", name: "?" };
}

function blockArgs(b: BlockJSON, entry: Entry, mask: number): Args {
  const args: Args = {};
  for (const e of flat(els(entry.pattern), mask)) {
    if (e.k !== "slot") continue;
    const field = b.fields?.[e.name];
    switch (e.kind) {
      case "attr": case "ident": args[e.name] = { t: "name", v: (field ?? "").trim() || "?" }; break;
      case "choice": args[e.name] = { t: "choice", v: field ?? e.choices![0]! }; break;
      case "many": args[e.name] = { t: "many", items: splitValues(field ?? "") }; break;
      case "pairs": args[e.name] = { t: "pairs", items: splitPairs(field ?? "") }; break;
      default: {
        const i = b.inputs?.[e.name];
        args[e.name] = blockExpr(i?.block ?? i?.shadow);
      }
    }
  }
  return args;
}

/** `"Yes" "Not yet"` typed in a field, as the values it is. */
function splitValues(text: string): Expr[] {
  const out: Expr[] = [];
  for (const m of text.matchAll(/"(?:[^"\\]|\\.)*"|“[^”]*”|[^\s"“]+/g)) {
    const e = parseExpr(m[0]);
    if (e) out.push(e);
  }
  return out.length ? out : [{ t: "str", v: "" }];
}
function splitPairs(text: string): { attr: string; value: Expr }[] {
  return text.split(",").map((p) => p.trim()).filter(Boolean).map((p) => {
    const sp = p.indexOf(" ");
    const attr = sp < 0 ? p : p.slice(0, sp);
    return { attr, value: parseExpr(sp < 0 ? '""' : p.slice(sp + 1)) ?? { t: "str", v: p.slice(sp + 1) } };
  });
}

const noteOf = (b: BlockJSON) => b.icons?.comment?.text;

function blockStmt(b: BlockJSON): Stmt {
  const line = 0;
  const note = noteOf(b);
  const with_ = <T extends Stmt>(s: T): T => { if (note) (s as { note?: string }).note = note; return s; };
  const k = kept(b);
  const f = b.fields ?? {};
  switch (b.type) {
    case "s:comment": return { k: "comment", line, text: f.TEXT ?? "" };
    case "s:broken": return with_({ k: "broken", line, raw: f.RAW ?? "", error: "" });
    case "s:broken-c": return with_({ k: "broken", line, raw: f.RAW ?? "", error: "", opens: "block", body: stmtsOf(b.inputs?.BODY?.block), ...(k.endLabel ? { endLabel: k.endLabel } : {}), endLine: 0 });
    case "s:attribute": {
      const d: Decl = { k: "decl", line, name: (f.NAME ?? "").trim() || "?" };
      if (f.TYPE) d.type = f.TYPE as Decl["type"];
      const def = b.inputs?.DEFAULT?.block;
      if (def) d.default = blockExpr(def);
      if (f.CHOICES?.trim()) d.choices = splitValues(f.CHOICES);
      return with_(d);
    }
  }
  const hatIf = b.type.endsWith("+if");
  const { kind, id, mask } = untype(hatIf ? b.type.slice(0, -3) : b.type);
  if (kind === "h") {
    const h: Hat = { k: "hat", id, args: blockArgs(b, HATS.find((x) => x.id === id)!, mask), body: stmtsOf(b.next?.block), line };
    if (mask) h.opts = optsOf(mask);
    if (hatIf) h.cond = blockExpr(b.inputs?.cond?.block);
    if (k.endLabel) h.endLabel = k.endLabel;
    if (k.endNote) h.endNote = k.endNote;
    return with_(h);
  }
  if (kind === "b") {
    const isElse = id === "if-else";
    const entry = BLOCKS.find((x) => x.id === (isElse ? "if" : id))!;
    const c: CBlock = { k: "block", id: entry.id, args: blockArgs(b, entry, mask), body: stmtsOf(b.inputs?.BODY?.block), line };
    if (mask) c.opts = optsOf(mask);
    if (isElse) {
      c.else = stmtsOf(b.inputs?.ELSE?.block);
      // An `else` holding one `if` alone is `else if`, as the text writes it.
      const only = c.else.length === 1 ? c.else[0] : undefined;
      if (only && only.k === "block" && only.id === "if") only.elseIf = true;
    }
    if (k.endLabel) c.endLabel = k.endLabel;
    if (k.endNote) c.endNote = k.endNote;
    if (k.elseNote) c.elseNote = k.elseNote;
    return with_(c);
  }
  if (kind === "c") {
    const entry = COMMANDS.find((x) => x.id === id)!;
    const c: Cmd = { k: "cmd", id, args: blockArgs(b, entry, mask), line };
    if (mask) c.opts = optsOf(mask);
    return with_(c);
  }
  // A value left lying loose: kept, as a line that won't read, so nothing is lost.
  return { k: "broken", line, raw: printExpr(blockExpr(b), 0, true), error: "" };
}

function stmtsOf(first: BlockJSON | undefined): Stmt[] {
  const out: Stmt[] = [];
  for (let b = first; b; b = b.next?.block) {
    // A hat's stack runs on below it, so a hat's `next` is its body, not a sibling.
    out.push(blockStmt(b));
  }
  return out;
}

/** Blockly's saved workspace as a script: its stacks top to bottom, a blank line between each. */
export function fromBlocks(ws: WorkspaceJSON): Script {
  const tops = [...(ws.blocks?.blocks ?? [])].sort((a, b) => (a.y ?? 0) - (b.y ?? 0) || (a.x ?? 0) - (b.x ?? 0));
  const stmts: Stmt[] = [];
  tops.forEach((top, i) => {
    if (i > 0) stmts.push({ k: "blank", line: 0 });
    if (top.type.startsWith("h:")) stmts.push(blockStmt(top));
    else stmts.push(...stmtsOf(top));
  });
  return { stmts };
}

export type { Arg };
