// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/*
 * One line of a script into its words, numbers, texts and marks.
 *
 * Words keep their case for the printer, and carry a lowercase copy to be matched
 * by. A hyphen written close joins words into one (`double-clicked`, as Ogham reads
 * them); with a digit after it, or spaces round it, it is a minus. A text is in
 * straight or curly quotes, since phones and touch keyboards type the curly ones.
 */

export type Tok =
  | { k: "w"; v: string; l: string; col: number }
  | { k: "n"; v: string; col: number }
  | { k: "s"; v: string; col: number }
  | { k: "o"; v: string; col: number };

export interface Lexed {
  toks: Tok[];
  /** A comment at the end, without its `--` or `//`. */
  note?: string;
  /** A text that was never closed, by the column its quote is at. */
  open?: number;
  /** A character that is no part of the language. */
  bad?: { ch: string; col: number };
}

const OPS = ["<=", ">=", "!=", "==", "≠", "≤", "≥", "(", ")", ",", "+", "-", "*", "/", "=", "<", ">", ".", "×", "÷"];

export function lex(line: string): Lexed {
  const toks: Tok[] = [];
  let i = 0;
  const n = line.length;
  while (i < n) {
    const c = line[i]!;
    if (c === " " || c === "\t") { i++; continue; }
    const col = i + 1;
    if ((c === "-" && line[i + 1] === "-") || (c === "/" && line[i + 1] === "/")) {
      return { toks, note: line.slice(i + 2).trim() };
    }
    if (c === '"' || c === "“" || c === "”") {
      let j = i + 1;
      let v = "";
      let closed = false;
      while (j < n) {
        const d = line[j]!;
        if (d === "\\" && j + 1 < n) {
          const e = line[j + 1]!;
          v += e === "n" ? "\n" : e;
          j += 2;
          continue;
        }
        if (d === '"' || d === "”" || d === "“") { closed = true; j++; break; }
        v += d;
        j++;
      }
      if (!closed) return { toks, open: col };
      toks.push({ k: "s", v, col });
      i = j;
      continue;
    }
    if (/[0-9]/.test(c)) {
      const m = /^[0-9]+(\.[0-9]+)?/.exec(line.slice(i))!;
      toks.push({ k: "n", v: m[0], col });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*(-[A-Za-z][A-Za-z0-9_]*)*/.exec(line.slice(i))!;
      toks.push({ k: "w", v: m[0], l: m[0].toLowerCase(), col });
      i += m[0].length;
      continue;
    }
    const op = OPS.find((o) => line.startsWith(o, i));
    if (op) {
      toks.push({ k: "o", v: op, col });
      i += op.length;
      continue;
    }
    return { toks, bad: { ch: c, col } };
  }
  return { toks };
}
