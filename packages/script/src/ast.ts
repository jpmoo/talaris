// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/*
 * The tree a script is read into, the one both views edit (docs/CANVAS-SCRIPT.md).
 *
 * The text is what is saved; this is what the blocks are drawn from and what the
 * interpreter walks. Nothing here is lost between the two: comments, blank lines
 * and lines that didn't parse are nodes too, so text → tree → text gives back the
 * same script.
 */

/** A value: the round and hexagonal blocks. */
export type Expr =
  | { t: "num"; raw: string }
  | { t: "str"; v: string }
  | { t: "bool"; v: boolean }
  /** A word of the language that is a value of its own: `me`, `canvas`, `it`, `the selection`, `today`. */
  | { t: "word"; w: string }
  /** A variable, or — never set — the plain word itself, as HyperTalk read one. */
  | { t: "var"; name: string }
  /** `fill of me`: an attribute of an item, a card, a date, a list of items. */
  | { t: "of"; attr: string; of: Expr }
  /** `3 days`, `0.5 seconds`. */
  | { t: "dur"; n: Expr; unit: string }
  /** An infix operator: `+`, `is`, `and`, `is before` … */
  | { t: "op"; op: string; a: Expr; b: Expr }
  /** A test with nothing after it: `is today`, `is empty`. */
  | { t: "post"; op: string; a: Expr }
  | { t: "not"; a: Expr }
  | { t: "neg"; a: Expr }
  /** A reporter from the table: `count of …`, `items where …`, `join … …`. */
  | { t: "call"; id: string; args: Args; opts?: number[] }
  /** Brackets the writer put there. Kept, so the text comes back as written. */
  | { t: "group"; e: Expr };

/** What fills a slot. */
export type Arg =
  | Expr
  /** An attribute's name, or a new variable's, where a slot wants a name rather than a value. */
  | { t: "name"; v: string }
  /** One of a slot's fixed words: `along x`, `along outgoing`. */
  | { t: "choice"; v: string }
  /** Several values in a row: `with choices "A" "B" "C"`. */
  | { t: "many"; items: Expr[] }
  /** `status "decision", fill "green"`. */
  | { t: "pairs"; items: { attr: string; value: Expr }[] };

export type Args = Record<string, Arg>;

interface At {
  /** 1-based. */
  line: number;
  /** A comment at the end of the line, without its `--`. */
  note?: string;
}

/** A stack block. */
export interface Cmd extends At {
  k: "cmd";
  id: string;
  args: Args;
  /** Which optional parts were written (`[and wait]`), by their index in the pattern. */
  opts?: number[];
}

/** A C-block: `if`, `repeat`, `for each`. */
export interface Block extends At {
  k: "block";
  id: string;
  args: Args;
  opts?: number[];
  body: Stmt[];
  /** `if` only: what `else` holds. */
  else?: Stmt[];
  elseLine?: number;
  elseNote?: string;
  /** This `if` is an `else if` of the one it sits in: it shares that one's `end`. */
  elseIf?: boolean;
  /** `end if`, `end repeat` … as written; absent is a bare `end`. */
  endLabel?: string;
  endLine?: number;
  endNote?: string;
}

/** A hat: an event and the blocks under it. */
export interface Hat extends At {
  k: "hat";
  id: string;
  args: Args;
  opts?: number[];
  /** `when clicked if …` */
  cond?: Expr;
  body: Stmt[];
  endLabel?: string;
  endLine?: number;
  endNote?: string;
}

/** `attribute status, text, default "open", choices "open" "done"` — the canvas script's. */
export interface Decl extends At {
  k: "decl";
  name: string;
  type?: AttrType;
  default?: Expr;
  choices?: Expr[];
}

export type AttrType = "text" | "number" | "date" | "color" | "yes or no";

export interface Comment { k: "comment"; line: number; text: string }
export interface Blank { k: "blank"; line: number }

/**
 * A line that didn't read, kept as typed: the red block. `opens` says it began a
 * block (`if` with a test that didn't parse), so the lines under it stay in it.
 */
export interface Broken extends At {
  k: "broken";
  raw: string;
  error: string;
  /** The column the trouble starts at, 1-based. */
  col?: number;
  opens?: "hat" | "block";
  body?: Stmt[];
  endLabel?: string;
  endLine?: number;
}

export type Stmt = Cmd | Block | Hat | Decl | Comment | Blank | Broken;

export interface Script {
  stmts: Stmt[];
}

export interface Diagnostic {
  line: number;
  col?: number;
  severity: "error" | "warning";
  message: string;
}
