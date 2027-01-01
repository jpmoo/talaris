// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * Reordering a list, as a change to the text.
 *
 * An item moves with everything nested under it — it is the item's lines from
 * its marker to the end of its last child. The spacing between items stays in
 * place, so a loose list stays loose. A numbered list is renumbered
 * from the number it started at; a bulleted or task list keeps its markers
 * exactly. Nothing outside the list is touched.
 */

import { syntaxTree } from "@codemirror/language";
import type { EditorState, StateCommand } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";
import { chosenLines, inCode } from "./quote.ts";
import { timed } from "./timelist.ts";

export interface ListRef {
  /** The sibling items, as line-aligned ranges, in document order. */
  items: Array<{ from: number; to: number }>;
  /** Which of them was asked about. */
  index: number;
  ordered: boolean;
}

/** The list item whose marker is on the line starting at `lineFrom`, with its siblings. */
export function listItemAt(state: EditorState, lineFrom: number): ListRef | null {
  const line = state.doc.lineAt(lineFrom);
  const indent = /^\s*/.exec(line.text)?.[0].length ?? 0;
  let node: SyntaxNode | null = syntaxTree(state).resolveInner(line.from + indent, 1);
  while (node && !(node.name === "ListItem" && state.doc.lineAt(node.from).from === line.from)) node = node.parent;
  if (!node?.parent) return null;
  const list = node.parent;
  const items: Array<{ from: number; to: number }> = [];
  let index = -1;
  for (let c = list.firstChild; c; c = c.nextSibling) {
    if (c.name !== "ListItem") continue;
    if (c.from === node.from) index = items.length;
    items.push({ from: state.doc.lineAt(c.from).from, to: state.doc.lineAt(c.to).to });
  }
  return index < 0 ? null : { items, index, ordered: list.name === "OrderedList" };
}

/**
 * The change that moves item `ref.index` so it ends up at position `to` among
 * its siblings. Returns null when it would not move.
 */
export function moveListItem(state: EditorState, ref: ListRef, to: number): { from: number; to: number; insert: string } | null {
  const n = ref.items.length;
  const target = Math.max(0, Math.min(n - 1, to));
  if (target === ref.index || n < 2) return null;
  const doc = state.doc;
  const from = ref.items[0]!.from;
  const end = ref.items[n - 1]!.to;
  // Items move; the gaps between them stay where they are. So a loose list
  // stays loose wherever an item lands, and nothing is added at the end.
  const texts = ref.items.map((item) => doc.sliceString(item.from, item.to));
  const gaps = ref.items.slice(0, -1).map((item, i) => doc.sliceString(item.to, ref.items[i + 1]!.from));
  const [moved] = texts.splice(ref.index, 1);
  texts.splice(target, 0, moved!);
  let next = texts;
  if (ref.ordered) {
    const first = /^\s*(\d+)/.exec(doc.sliceString(from, ref.items[0]!.to));
    let count = first ? Number(first[1]) : 1;
    next = texts.map((t) => t.replace(/^(\s*)\d+([.)])/, (_m, sp: string, d: string) => `${sp}${count++}${d}`));
  }
  const insert = next.map((t, i) => t + (gaps[i] ?? "")).join("");
  return { from, to: end, insert };
}

/** A line by its parts: a quote's marks, its indent, a list's marker, a task's box, its words. */
const PARTS = /^((?:\s{0,3}>\s?)*)(\s*)(?:([-*+]|\d+[.)])(?:\s+|$))?(\[[ xX]\]\s+)?/;
const HEADING = /^\s*(?:>\s?)*#{1,6}(\s|$)/;
const numbered = (mark: string | undefined): boolean => mark !== undefined && /^\d/.test(mark);
/** (A time list's running time, timelist.ts, is part of its marker: made another list, there is no time to keep.) */
const listed = (text: string) => { const m = PARTS.exec(text)!, t = timed(text); if (t?.running) m[0] = text.slice(0, t.words); return { quote: m[1]!, indent: m[2]!, mark: m[3], box: m[3] ? m[4] ?? "" : "", lead: m[3] ? m[0].length : m[1]!.length + m[2]!.length }; };

/** Whether any line chosen is a list's: what nests. */
export const inList = (state: EditorState): boolean => chosenLines(state).some((l) => listed(l.text).mark !== undefined);

/**
 * The lines chosen made a bulleted or a numbered list — or, all of them one already, its markers taken away.
 *
 * A list of the other kind is changed, its nesting and its tasks' boxes kept: what is nested is set in by its parent's
 * marker, which Markdown asks for (two spaces under `-`, three under `1.`), so the spaces are made to fit, and so are
 * those of what is nested under the last line chosen. Numbers count up at each level, going on from a numbered item
 * just above. Headings and blank lines are left, and code is never touched.
 */
export function toggleList(kind: "bullet" | "number"): StateCommand {
  return ({ state, dispatch }) => {
    const chosen = chosenLines(state);
    if (chosen.some((l) => inCode(state, l.from))) return false;
    const lines = chosen.filter((l) => !HEADING.test(l.text) && (chosen.length === 1 || l.text.trim()));
    if (!lines.length) return false;
    const is = (text: string) => { const p = listed(text); return p.mark !== undefined && numbered(p.mark) === (kind === "number"); };
    const changes: Array<{ from: number; to: number; insert: string }> = [];
    if (lines.every((l) => is(l.text))) {
      // Its words only: a box goes with its bullet, and an indent that was nesting would be code by itself.
      for (const l of lines) { const p = listed(l.text); changes.push({ from: l.from + p.quote.length, to: l.from + p.lead, insert: "" }); }
    } else {
      /** The items the line is under, by the indent each had: where its nested items go now, and how far it has counted. */
      const over: Array<{ was: number; now: number; inner: number; count: number }> = [];
      const widthOf = (s: string) => s.replace(/\t/g, "    ").length;
      const first = lines[0]!, above = first.number > 1 ? listed(state.doc.line(first.number - 1).text) : null;
      const from = above && numbered(above.mark) && widthOf(above.indent) === widthOf(listed(first.text).indent) ? Number.parseInt(above.mark!, 10) : 0;
      for (const l of lines) {
        const p = listed(l.text), was = widthOf(p.indent);
        while (over.length && over[over.length - 1]!.was > was) over.pop();
        let level = over[over.length - 1];
        if (!level || level.was < was) {
          level = { was, now: level ? (p.mark === undefined ? was : level.inner) : was, inner: 0, count: over.length ? 0 : from };
          over.push(level);
        }
        const mark = kind === "number" ? `${++level.count}.` : "-";
        level.inner = level.now + mark.length + 1;
        changes.push({ from: l.from + p.quote.length, to: l.from + p.lead, insert: `${" ".repeat(level.now)}${mark} ${p.box}` });
      }
      // What is nested under the last one, and not chosen: moved with it.
      const last = lines[lines.length - 1]!, p = listed(last.text), end = over[over.length - 1]!;
      const by = p.mark === undefined ? 0 : end.inner - (widthOf(p.indent) + p.mark.length + 1);
      for (let n = last.number + 1; by !== 0 && n <= state.doc.lines; n++) {
        const l = state.doc.line(n);
        if (!l.text.trim()) continue;
        const q = listed(l.text), deep = widthOf(q.indent);
        if (q.quote !== p.quote || deep <= end.was) break;
        changes.push({ from: l.from + q.quote.length, to: l.from + q.quote.length + q.indent.length, insert: " ".repeat(Math.max(0, deep + by)) });
      }
    }
    const set = state.changes(changes);
    dispatch(state.update({ changes: set, selection: state.selection.map(set, 1), scrollIntoView: true, userEvent: "input.list" }));
    return true;
  };
}
