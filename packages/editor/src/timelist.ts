// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/*
 * A time list: each item led by when it was written, to the second, in place of a bullet — what happened in a
 * lesson being observed, or a meeting, as it happens.
 *
 * An item with no words yet shows the time now, running; the first thing typed stops it there. Enter starts the next.
 * A stopped time is set to now again by a press on it and a yes, for the line the cursor is on only: a press on any
 * other goes to that line.
 *
 * In the file it is a plain bullet, `- 10:32:07 AM words`, read as one anywhere. An item still running is
 * `- --:--:-- `: nothing ticks in the file, so nothing is saved by it.
 */

import { EditorSelection, EditorState, Prec, StateEffect, StateField, type Extension, type StateCommand, type TransactionSpec } from "@codemirror/state";
import { EditorView, ViewPlugin, WidgetType, keymap, showTooltip, type Tooltip, type ViewUpdate } from "@codemirror/view";
import { chosenLines, inCode } from "./quote.ts";

export const RUNNING = "--:--:--";
/** A time list's line: [whole start, quote and indent, marker and its space, the time, the space after it]. */
const TIMED = /^((?:\s{0,3}>\s?)*\s*)([-*+] )(--:--:--|(?:1[0-2]|0?[1-9]):[0-5]\d:[0-5]\d [AP]M)( |$)/;
const TIME = /^(?:1[0-2]|0?[1-9]):[0-5]\d:[0-5]\d [AP]M(?= |$)/;

export const clock = (at: Date = new Date()): string => {
  const h = at.getHours(), two = (n: number) => String(n).padStart(2, "0");
  return `${h % 12 || 12}:${two(at.getMinutes())}:${two(at.getSeconds())} ${h < 12 ? "AM" : "PM"}`;
};

export interface Timed { lead: string; mark: number; time: string; from: number; to: number; words: number; running: boolean }
/** A time list's line by its parts, in columns; null for any other line. */
export function timed(text: string): Timed | null {
  const m = TIMED.exec(text);
  if (!m) return null;
  const mark = m[1]!.length, from = mark + m[2]!.length, to = from + m[3]!.length;
  return { lead: m[1]!, mark, time: m[3]!, from, to, words: m[0].length, running: m[3] === RUNNING };
}

/**
 * `-:` and a space at a line's start begins one, as `-` and a space does a bulleted list. Seen in what the line has
 * become, not in the key: the writing block puts a space and the next word in at once, and a hand's dash and colon are
 * read as `–:` or `- :` as readily.
 */
const START = /^((?:\s{0,3}>\s?)*\s*)([-\u2013\u2014] ?:) (.*)$/;
const starting = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !tr.isUserEvent("input") || tr.isUserEvent("input.paste") || tr.isUserEvent("input.drop")) return tr;
  let change: { from: number; to: number; insert: string } | null = null;
  tr.changes.iterChangedRanges((fromA, _toA, _from, to) => {
    const line = tr.newDoc.lineAt(to), m = START.exec(line.text), was = tr.startState.doc.lineAt(fromA);
    if (!m || START.test(was.text) || inCode(tr.startState, was.from)) return;
    const at = line.from + m[1]!.length;
    // The space after is left where it is, and the cursor, past it, with it.
    change = { from: at, to: at + m[2]!.length, insert: `- ${m[3]!.trim() ? clock() : RUNNING}` };
  });
  return change ? [tr, { changes: change, sequential: true } as TransactionSpec] : tr;
});

/** A running item given words: stopped at now, in the same change, so undoing them starts it again. */
const stopping = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || tr.isUserEvent("undo") || tr.isUserEvent("redo")) return tr;
  const changes: Array<{ from: number; to: number; insert: string }> = [];
  const doc = tr.newDoc, seen = new Set<number>();
  tr.changes.iterChangedRanges((_a, _b, from, to) => {
    for (let n = doc.lineAt(from).number; n <= doc.lineAt(to).number; n++) {
      if (seen.has(n)) continue;
      seen.add(n);
      const line = doc.line(n), t = timed(line.text);
      if (t?.running && line.text.slice(t.words).trim()) changes.push({ from: line.from + t.from, to: line.from + t.to, insert: clock() });
    }
  });
  return changes.length ? [tr, { changes, sequential: true } as TransactionSpec] : tr;
});

/** The lines chosen made a time list; or, all of them one already, plain again — their times kept, as words. */
export const toggleTimes: StateCommand = ({ state, dispatch }) => {
  const chosen = chosenLines(state);
  if (chosen.some((l) => inCode(state, l.from))) return false;
  const lines = chosen.filter((l) => chosen.length === 1 || l.text.trim());
  if (!lines.length) return false;
  const off = lines.every((l) => timed(l.text));
  const changes = lines.map((l) => {
    const t = timed(l.text);
    if (off) return { from: l.from + t!.mark, to: l.from + (t!.running ? t!.words : t!.from), insert: "" };
    if (t) return { from: l.from, to: l.from, insert: "" };
    const m = /^((?:\s{0,3}>\s?)*\s*)(?:(?:[-*+]|\d+[.)])(?:\s+|$)(?:\[[ xX]\](?:\s+|$))?|#{1,6}(?:\s+|$))?/.exec(l.text)!;
    const words = l.text.slice(m[0].length);
    // One that starts with a time already (a time list made plain) keeps it.
    const time = TIME.test(words) ? "" : words.trim() ? `${clock()} ` : `${RUNNING} `;
    return { from: l.from + m[1]!.length, to: l.from + m[0].length, insert: `- ${time}` };
  });
  const set = state.changes(changes);
  dispatch(state.update({ changes: set, selection: state.selection.map(set, 1), scrollIntoView: true, userEvent: "input.list" }));
  return true;
};

/** Enter: the next item, running. On one with no words, the list is over, as for any list. */
export const nextTime: StateCommand = ({ state, dispatch }) => {
  const r = state.selection.main;
  if (state.selection.ranges.length > 1) return false;
  const line = state.doc.lineAt(r.from), t = timed(line.text);
  if (!t || inCode(state, line.from)) return false;
  const item = `${t.lead}- ${RUNNING} `, words = line.from + t.words;
  if (!line.text.slice(t.words).trim() && r.empty) {
    dispatch(state.update({ changes: { from: line.from + t.mark, to: line.to }, selection: EditorSelection.cursor(line.from + t.mark), scrollIntoView: true, userEvent: "delete.list" }));
  } else if (r.empty && r.from <= words) {
    // Before its words: one put in above it, which leaves them their own time.
    dispatch(state.update({ changes: { from: line.from, insert: `${item}\n` }, selection: EditorSelection.cursor(line.from + item.length), scrollIntoView: true, userEvent: "input" }));
  } else {
    // What the cursor was before goes with it; the space it left is not wanted at its start.
    const from = Math.max(r.from, words), to = Math.max(from, r.to), space = /^ */.exec(state.doc.sliceString(to, state.doc.lineAt(to).to))![0].length;
    dispatch(state.update({ changes: { from, to: to + space, insert: `\n${item}` }, selection: EditorSelection.cursor(from + 1 + item.length), scrollIntoView: true, userEvent: "input" }));
  }
  return true;
};

/** Backspace just after the time takes the time and its bullet, leaving the words. */
const takeTime: StateCommand = ({ state, dispatch }) => {
  const r = state.selection.main, line = state.doc.lineAt(r.head), t = timed(line.text);
  if (!r.empty || !t || r.head !== line.from + t.words || state.selection.ranges.length > 1) return false;
  dispatch(state.update({ changes: { from: line.from + t.mark, to: line.from + t.words }, userEvent: "delete.backward" }));
  return true;
};

/** Home goes to the words, the time not being something to write before. */
const toWords = (extend: boolean) => (view: EditorView): boolean => {
  const r = view.state.selection.main, line = view.state.doc.lineAt(r.head), t = timed(line.text);
  // A long item drawn on several rows: Home is its own row's start, as anywhere.
  if (!t || view.moveToLineBoundary(r, false).head > line.from + t.words) return false;
  const at = line.from + t.words;
  view.dispatch({ selection: extend ? EditorSelection.range(r.anchor, at) : EditorSelection.cursor(at), scrollIntoView: true, userEvent: "select" });
  return true;
};

// ---------------------------------------------------------------- set to now again

const asking = StateEffect.define<number | null>();
/** The line whose time is being asked about, by its start; gone with any other move or change. */
const asked = StateField.define<number | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(asking)) return e.value;
    return tr.docChanged || tr.selection ? null : value;
  },
  provide: (f) => showTooltip.from(f, (from): Tooltip | null => (from === null ? null : {
    pos: from, above: false, arrow: false,
    create(view) {
      const dom = document.createElement("div");
      dom.className = "cm-time-ask";
      const button = (label: string, act: () => void, cls = "") => {
        const b = document.createElement("button");
        b.type = "button"; b.className = cls; b.textContent = label;
        b.addEventListener("mousedown", (e) => e.preventDefault()); // the keys stay with the words
        b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); act(); view.focus(); });
        return b;
      };
      dom.append("Reset to now?",
        button("Reset", () => {
          const line = view.state.doc.lineAt(from), t = timed(line.text);
          const shut = asking.of(null);
          view.dispatch(t ? { changes: { from: line.from + t.from, to: line.from + t.to, insert: clock() }, effects: shut, userEvent: "input.time" } : { effects: shut });
        }, "yes"),
        button("Cancel", () => view.dispatch({ effects: asking.of(null) })));
      return { dom };
    },
  })),
});

/** The time, where its bullet would be. */
export class TimeMark extends WidgetType {
  constructor(readonly time: string) { super(); }
  override eq(o: TimeMark): boolean { return o.time === this.time; }
  toDOM(view: EditorView): HTMLElement {
    const s = document.createElement("span"), running = this.time === RUNNING;
    s.className = `cm-time${running ? " is-running" : ""}`;
    s.textContent = running ? clock() : this.time;
    s.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const line = view.state.doc.lineAt(view.posAtDOM(s)), t = timed(line.text);
      if (!t) return;
      const here = view.hasFocus && view.state.doc.lineAt(view.state.selection.main.head).from === line.from;
      if (here && !t.running) view.dispatch({ effects: asking.of(view.state.field(asked) === line.from ? null : line.from) });
      else if (!here) { view.dispatch({ selection: EditorSelection.cursor(line.to) }); view.focus(); }
    });
    return s;
  }
  override ignoreEvent(): boolean { return true; }
}

/** The running times kept running, while there is one in sight: on the second, drawn on the widget and never in the text. */
const ticking = ViewPlugin.fromClass(class {
  timer = 0;
  constructor(readonly view: EditorView) { this.look(); }
  update(u: ViewUpdate) { if (u.docChanged || u.viewportChanged) this.look(); }
  look() {
    const any = this.view.visibleRanges.some(({ from, to }) => this.view.state.doc.sliceString(from, to).includes(RUNNING));
    if (any && !this.timer) this.next();
    else if (!any && this.timer) { clearTimeout(this.timer); this.timer = 0; }
  }
  next() {
    this.timer = setTimeout(() => {
      const now = clock();
      this.view.contentDOM.querySelectorAll(".cm-time.is-running").forEach((s) => { s.textContent = now; });
      this.next();
    }, 1000 - (Date.now() % 1000) + 5) as unknown as number;
  }
  destroy() { clearTimeout(this.timer); }
});

export function timeList(): Extension {
  return [
    starting, stopping, asked, ticking,
    // Before the Markdown's own Enter and Backspace, which would go on with a plain bullet.
    Prec.highest(keymap.of([
      { key: "Enter", run: nextTime },
      { key: "Backspace", run: takeTime },
      { key: "Home", run: toWords(false), shift: toWords(true) },
      { key: "Escape", run: (v) => v.state.field(asked) !== null && (v.dispatch({ effects: asking.of(null) }), true) },
    ])),
    keymap.of([{ key: "Mod-(", run: toggleTimes }, { key: "Mod-Shift-9", run: toggleTimes }]),
    EditorView.domEventHandlers({ blur: (_e, v) => { if (v.state.field(asked) !== null) setTimeout(() => { try { if (!v.hasFocus) v.dispatch({ effects: asking.of(null) }); } catch { /* gone */ } }, 150); return false; } }),
    EditorView.theme({
      // As wide whatever the hour, so the words start in one line down the list. Its gap is padding, not margin: the cursor
      // on an item with no words, and what the indent is measured by (hangingIndent), are at the widget's own edge.
      ".cm-time": { display: "inline-block", minWidth: "5.4em", paddingRight: "10px", textAlign: "right", textIndent: "0", fontVariantNumeric: "tabular-nums", fontSize: "0.9em", color: "var(--muted)", cursor: "pointer" },
      ".cm-time.is-running": { color: "var(--accent)", cursor: "default" },
      ".cm-activeLine .cm-time:hover, .cm-time:hover": { color: "var(--accent)" },
      ".cm-tooltip.cm-time-ask": { display: "flex", alignItems: "center", gap: "8px", padding: "6px 8px 6px 12px", marginTop: "4px", background: "var(--surface)", color: "var(--text)", border: "1px solid var(--frame)", borderRadius: "var(--radius-control)", fontSize: "var(--t-md)" },
      ".cm-time-ask button": { font: "inherit", padding: "2px 10px", background: "transparent", color: "var(--text)", border: "1px solid var(--line)", borderRadius: "var(--radius-control)", cursor: "pointer" },
      ".cm-time-ask button.yes": { color: "var(--accent)", borderColor: "var(--accent)" },
    }),
  ];
}
