// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * What predictive text (surfaces/ui/predict.js) asks of an editor, as it asks a plain field of its value and its
 * caret: on the editor's own element, `talarisField`. The guess is drawn by the page over the text, never in the
 * document, so nothing of it is saved, undone or synced; only what is accepted is typed.
 */

import { completionStatus } from "@codemirror/autocomplete";
import { EditorSelection, type Extension } from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";
import { inCode } from "./quote.ts";

export interface GuessField {
  /** Whether an accepted thing goes in as a mention of it. */
  mentions: boolean;
  /** The line up to the cursor; null where no guess belongs: in code, with something selected, a picker out, or words after the cursor. */
  before(): string | null;
  /** Where the cursor is on the page. */
  caret(): { left: number; top: number; bottom: number } | null;
  /** The last `typed` characters gone, and `text` in their place. */
  put(typed: number, text: string): void;
}

export function guessable(mentions: boolean): Extension {
  return ViewPlugin.define((view: EditorView) => {
    const field: GuessField = {
      mentions,
      before() {
        const { main } = view.state.selection, line = view.state.doc.lineAt(main.head);
        if (!main.empty || view.composing || completionStatus(view.state) === "active" || inCode(view.state, main.head)) return null;
        // Only space may follow on the line, or a mark that closes: a guess is drawn where nothing is written.
        if (/^[^\s.,;:!?)\]}"”'’]/.test(line.text.slice(main.head - line.from))) return null;
        return line.text.slice(0, main.head - line.from);
      },
      caret() {
        const at = view.coordsAtPos(view.state.selection.main.head, -1);
        return at ? { left: at.left, top: at.top, bottom: at.bottom } : null;
      },
      put(typed, text) {
        const to = view.state.selection.main.head, from = Math.max(view.state.doc.lineAt(to).from, to - typed);
        view.dispatch({ changes: { from, to, insert: text }, selection: EditorSelection.cursor(from + text.length), userEvent: "input.complete", scrollIntoView: true });
      },
    };
    (view.contentDOM as HTMLElement & { talarisField?: GuessField }).talarisField = field;
    return {};
  });
}
