// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * A plain code editor: the same CodeMirror as notes and pages, without the live
 * preview. For a canvas script (docs/CANVAS-SCRIPT.md), whose language the page
 * hands it — which words to color, what to offer as you type, and what is wrong
 * where — so this file knows nothing of any one language.
 */

import { EditorSelection, EditorState, StateEffect, StateField, type Extension, type Range } from "@codemirror/state";
import { autocompletion, snippet, startCompletion, type Completion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { Decoration, type DecorationSet, EditorView, drawSelection, highlightActiveLine, keymap, lineNumbers, placeholder } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentLess, indentMore } from "@codemirror/commands";
import { HighlightStyle, StreamLanguage, indentUnit, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";

export interface CodeProblem {
  /** 1-based. */
  line: number;
  col?: number;
  severity: "error" | "warning";
  message: string;
}

/** Something to offer: a word, or a block with places to fill (`${name}` in `snippet`). */
export interface CodeOffer {
  label: string;
  /** What kind: "hat", "block", "command", "value", "attribute", "item" … — for its mark in the list. */
  type?: string;
  detail?: string;
  info?: string;
  /** With `${…}` places to fill, Tab going from one to the next. */
  snippet?: string;
}

export interface CodeLanguage {
  /** Words that open and close blocks, colored strongest. */
  keywords: string[];
  /** The first words of commands. */
  commands: string[];
  /** Words that are values of their own (`me`, `today`). */
  values: string[];
  /** Words that join values (`and`, `is`, `of`). */
  operators: string[];
  /** What to offer, given the line up to the caret. */
  offer?(before: string, wholeText: string): CodeOffer[];
  /** What is wrong, worked out from the whole text. */
  problems?(text: string): CodeProblem[];
  /** A line that opens a block: the next is one step in. */
  opens?: RegExp;
  /** A line that closes one (`end`, `else`): it steps back out, as Enter is pressed on it. */
  closes?: RegExp;
}

export interface CodeEditorOptions {
  language: CodeLanguage;
  onChange?(text: string): void;
  /** Told what is wrong each time it is worked out, for the page to list. */
  onProblems?(problems: CodeProblem[]): void;
  placeholder?: string;
  readOnly?: boolean;
}

export interface CodeEditor {
  readonly text: string;
  set(text: string): void;
  focus(): void;
  /** Put the caret at the start of a line, and show it. */
  goTo(line: number): void;
  destroy(): void;
}

function streamLanguage(lang: CodeLanguage) {
  const kw = new Set(lang.keywords.map((w) => w.toLowerCase()));
  const cmd = new Set(lang.commands.map((w) => w.toLowerCase()));
  const val = new Set(lang.values.map((w) => w.toLowerCase()));
  const op = new Set(lang.operators.map((w) => w.toLowerCase()));
  return StreamLanguage.define<{ first: boolean }>({
    startState: () => ({ first: true }),
    token(stream, state) {
      if (stream.sol()) state.first = true;
      if (stream.eatSpace()) return null;
      if (stream.match("--") || stream.match("//")) { stream.skipToEnd(); return "comment"; }
      const ch = stream.peek();
      if (ch === '"' || ch === "“" || ch === "”") {
        stream.next();
        let escaped = false;
        for (let c = stream.next(); c !== undefined; c = stream.next()) {
          if (!escaped && (c === '"' || c === "”" || c === "“")) break;
          escaped = !escaped && c === "\\";
        }
        state.first = false;
        return "string";
      }
      if (stream.match(/^[0-9]+(\.[0-9]+)?/)) { state.first = false; return "number"; }
      if (stream.match(/^[A-Za-z_][A-Za-z0-9_]*(-[A-Za-z][A-Za-z0-9_]*)*/)) {
        const w = stream.current().toLowerCase();
        const first = state.first;
        state.first = false;
        if (kw.has(w)) return "keyword";
        if (first && cmd.has(w)) return "def";
        if (val.has(w)) return "atom";
        if (op.has(w)) return "operator";
        return "variableName";
      }
      stream.next();
      state.first = false;
      return "operator";
    },
  });
}

// The theme's own colors (tokens.css), which have their light-mode twins.
const highlight = HighlightStyle.define([
  { tag: tags.comment, color: "var(--muted)", fontStyle: "italic" },
  { tag: tags.string, color: "var(--tint-8)" },
  { tag: tags.number, color: "var(--tint-1)" },
  { tag: tags.keyword, color: "var(--accent)", fontWeight: "600" },
  { tag: tags.definition(tags.variableName), color: "var(--tint-3)", fontWeight: "500" },
  { tag: tags.atom, color: "var(--tint-2)" },
  { tag: tags.operator, color: "var(--muted)" },
]);

const problemsChanged = StateEffect.define<DecorationSet>();
const problemLines = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    for (const e of tr.effects) if (e.is(problemsChanged)) return e.value;
    return set.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});

function markProblems(view: EditorView, problems: CodeProblem[]) {
  const marks: Range<Decoration>[] = [];
  const doc = view.state.doc;
  for (const p of problems) {
    if (p.line < 1 || p.line > doc.lines) continue;
    const line = doc.line(p.line);
    marks.push(Decoration.line({ class: p.severity === "error" ? "cm-problem-error" : "cm-problem-warning", attributes: { title: p.message } }).range(line.from));
  }
  marks.sort((a, b) => a.from - b.from);
  view.dispatch({ effects: problemsChanged.of(Decoration.set(marks, true)) });
}

const look = EditorView.theme({
  "&": { fontSize: "13px", height: "100%", color: "var(--text)" },
  ".cm-scroller": { fontFamily: "ui-monospace, monospace", lineHeight: "1.55" },
  ".cm-content": { caretColor: "var(--accent)" },
  ".cm-cursor": { borderLeftColor: "var(--accent)" },
  ".cm-gutters": { background: "transparent", border: "none", color: "var(--muted)" },
  ".cm-activeLine": { background: "color-mix(in srgb, var(--accent) 7%, transparent)" },
  ".cm-activeLineGutter": { background: "transparent", color: "var(--text)" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground": { background: "var(--accent-wash)" },
  ".cm-placeholder": { color: "var(--muted)" },
  ".cm-problem-error": { background: "var(--danger-wash)" },
  ".cm-problem-warning": { background: "color-mix(in srgb, var(--warn) 14%, transparent)" },
  "&.cm-focused": { outline: "none" },
  // The suggestions, as a note's are drawn (index.ts): Talaris's menu, not CodeMirror's.
  ".cm-tooltip": { background: "var(--surface)", color: "var(--text)", border: "1px solid var(--frame)", borderRadius: "var(--radius-control)", boxShadow: "var(--menu-shadow)" },
  ".cm-tooltip.cm-tooltip-autocomplete": { padding: "4px" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": { fontFamily: "ui-monospace, monospace", maxHeight: "16em", minWidth: "16em" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li": { padding: "4px 10px", borderRadius: "var(--radius-row)", color: "var(--text)", fontSize: "12.5px", lineHeight: "1.4" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": { background: "var(--accent-wash)", color: "var(--accent)" },
  ".cm-completionMatchedText": { textDecoration: "none", color: "var(--accent)", fontWeight: "600" },
  ".cm-completionDetail": { marginLeft: "10px", color: "var(--muted)", fontStyle: "normal", fontSize: "var(--t-xs)", fontFamily: "var(--font)" },
  ".cm-completionIcon": { display: "none" },
  // What the selected one does: beside the list, in the page's words, not the code's.
  ".cm-tooltip.cm-completionInfo": { padding: "8px 10px", maxWidth: "22em", fontFamily: "var(--font)", fontSize: "12.5px", lineHeight: "1.45", color: "var(--text)" },
  // Places left to fill, once a block's words are in.
  ".cm-snippetField": { background: "var(--accent-wash)", borderRadius: "3px" },
  ".cm-snippetFieldPosition": { borderLeft: "1px dotted var(--accent)" },
});

/** Enter: the new line as far in as the block it is in. */
function newLine(lang: CodeLanguage) {
  return (view: EditorView): boolean => {
    const { state } = view;
    const sel = state.selection.main;
    const line = state.doc.lineAt(sel.head);
    let indent = /^\s*/.exec(line.text)![0];
    const changes: { from: number; to?: number; insert: string }[] = [];
    const words = line.text.trim();
    if (lang.closes?.test(words)) {
      // `end` and `else` stand where the line that opened their block does: counted back up, blocks inside skipped.
      let depth = 0;
      for (let n = line.number - 1; n >= 1; n--) {
        const t = state.doc.line(n).text;
        const w = t.trim();
        if (/^end\b/i.test(w)) { depth++; continue; }
        if (lang.opens?.test(w) && !/^else\b/i.test(w)) {
          if (depth === 0) {
            const back = /^\s*/.exec(t)![0];
            if (back !== indent) changes.push({ from: line.from, to: line.from + indent.length, insert: back });
            indent = back;
            break;
          }
          depth--;
        }
      }
    }
    if (lang.opens?.test(words) && sel.head === line.to) indent += "  ";
    const at = sel.from;
    changes.push({ from: at, to: sel.to, insert: "\n" + indent });
    const set = state.changes(changes);
    view.dispatch({ changes: set, selection: EditorSelection.cursor(set.mapPos(sel.to, 1)), scrollIntoView: true, userEvent: "input" });
    return true;
  };
}

export function createCodeEditor(host: HTMLElement, text: string, options: CodeEditorOptions): CodeEditor {
  const lang = options.language;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const check = (view: EditorView) => {
    if (!lang.problems) return;
    const found = lang.problems(view.state.doc.toString());
    markProblems(view, found);
    options.onProblems?.(found);
  };

  const complete = (ctx: CompletionContext): CompletionResult | null => {
    if (!lang.offer) return null;
    const line = ctx.state.doc.lineAt(ctx.pos);
    // The word being typed: one word, or — after an odd number of quotes on the line — a text begun with its quote.
    const upTo = line.text.slice(0, ctx.pos - line.from);
    const inText = ((upTo.match(/["“”]/g) ?? []).length % 2) === 1;
    const word = inText ? ctx.matchBefore(/["“][^"”]*$/) : ctx.matchBefore(/[A-Za-z_][A-Za-z0-9_-]*$/);
    if (!word && !ctx.explicit) return null;
    const at = word ? word.from : ctx.pos;
    const before = line.text.slice(0, at - line.from);
    const offers = lang.offer(before, ctx.state.doc.toString());
    const typed = ctx.state.doc.sliceString(at, ctx.pos).toLowerCase().replace(/^["“]/, "");
    const options: Completion[] = [];
    for (const o of offers) {
      const label = o.label.toLowerCase().replace(/^["“]/, "");
      // A name of several words (`the selection`, `text color`, `when clicked`): the words of it already typed are part of it.
      const words = label.split(" ");
      let back = 0, done = 0;
      for (let k = words.length - 1; k > 0; k--) {
        const lead = words.slice(0, k).join(" ") + " ";
        if (before.toLowerCase().endsWith(lead)) { back = lead.length; done = k; break; }
      }
      const rest = words.slice(done).join(" ");
      if (typed && !rest.startsWith(typed)) continue;
      const from = at - back;
      const fill = o.snippet ? snippet(o.snippet) : null;
      options.push({
        label: o.label,
        type: o.type,
        detail: o.detail ?? o.type,
        info: o.info,
        boost: o.type === "item" || o.type === "attribute" ? 1 : 0,
        apply: (view, completion, _from, to) => {
          if (fill) fill(view, completion, from, to);
          else view.dispatch({ changes: { from, to, insert: o.label }, selection: { anchor: from + o.label.length }, userEvent: "input.complete" });
        },
      });
    }
    if (!options.length) return null;
    return { from: at, options, filter: false };
  };

  const extensions: Extension[] = [
    history(),
    drawSelection(),
    lineNumbers(),
    highlightActiveLine(),
    EditorView.lineWrapping,
    indentUnit.of("  "),
    streamLanguage(lang),
    syntaxHighlighting(highlight),
    problemLines,
    look,
    autocompletion({ override: [complete], activateOnTyping: true, icons: true }),
    keymap.of([
      { key: "Enter", run: newLine(lang) },
      { key: "Tab", run: indentMore, shift: indentLess },
      { key: "Ctrl-Space", run: startCompletion },
      ...defaultKeymap,
      ...historyKeymap,
    ]),
    EditorView.updateListener.of((u) => {
      if (!u.docChanged) return;
      options.onChange?.(u.state.doc.toString());
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => check(u.view), 300);
    }),
  ];
  if (options.placeholder) extensions.push(placeholder(options.placeholder));
  if (options.readOnly) extensions.push(EditorState.readOnly.of(true), EditorView.editable.of(false));

  const view = new EditorView({ parent: host, state: EditorState.create({ doc: text, extensions }) });
  check(view);

  return {
    get text() { return view.state.doc.toString(); },
    set(next: string) {
      if (next === view.state.doc.toString()) return;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next } });
    },
    focus: () => view.focus(),
    goTo(line: number) {
      const l = view.state.doc.line(Math.max(1, Math.min(line, view.state.doc.lines)));
      view.dispatch({ selection: EditorSelection.cursor(l.from), scrollIntoView: true });
      view.focus();
    },
    destroy() {
      if (timer) clearTimeout(timer);
      view.destroy();
    },
  };
}
