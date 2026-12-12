/**
 * Typewriter mode: the paragraph being written kept in the middle, top to
 * bottom, as a typewriter's line stays at its platen, and the rest of the
 * page dimmed. Every move of the cursor or the words brings its line back to
 * the middle; scrolling by hand to read is still free until the next one.
 *
 * Room above and below the words, half the screen each, lets the first line
 * and the last come to the middle too.
 */

import { EditorState, RangeSetBuilder, type Extension } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";

const now = Decoration.line({ class: "cm-tw-now" });

function current(view: EditorView): DecorationSet {
  const b = new RangeSetBuilder<Decoration>();
  b.add(view.state.doc.lineAt(view.state.selection.main.head).from, view.state.doc.lineAt(view.state.selection.main.head).from, now);
  return b.finish();
}

const marked = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) { this.decorations = current(view); }
  update(u: ViewUpdate) { if (u.docChanged || u.selectionSet) this.decorations = current(u.view); }
}, { decorations: (p) => p.decorations });

/** Each change of the cursor or the words: its line to the middle. */
const centered = EditorState.transactionExtender.of((tr) =>
  tr.docChanged || tr.selection ? { effects: EditorView.scrollIntoView(tr.newSelection.main.head, { y: "center" }) } : null);

const look = EditorView.theme({
  ".cm-content": { paddingTop: "45vh", paddingBottom: "45vh" },
  ".cm-line": { opacity: "0.3", transition: "opacity 160ms ease" },
  ".cm-line.cm-tw-now": { opacity: "1" },
});

export function typewriter(): Extension {
  return [marked, centered, look];
}
