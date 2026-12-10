/**
 * Misspelled words underlined, by the editor itself rather than the engine:
 * the page's checker (`Spelling.check`) says which words it does not know,
 * so a word added to the dictionary or ignored loses its line at once —
 * the engine's own checker reads its word list only as it starts.
 *
 * Only what is showing is checked, and each word once (`known`); code,
 * addresses and links' targets are not words to check, and nor is the word
 * the cursor is still in.
 */

import { RangeSetBuilder, StateEffect } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";

export interface Spelling {
  /** Of these words, the ones misspelled. */
  check(words: string[]): Promise<string[]>;
}

const WORD = /[\p{L}][\p{L}']*/gu;
/** Markdown's nodes whose text is not prose. */
const NOT_PROSE = new Set(["InlineCode", "FencedCode", "CodeBlock", "CodeText", "URL", "LinkLabel", "Autolink", "HTMLTag", "HTMLBlock", "CodeInfo", "LinkMark", "Comment"]);
const misspelt = Decoration.mark({ class: "cm-misspelt" });

/** Look again: something was added or ignored (the words given), or everything (none given). */
export const respell = StateEffect.define<string[] | null>();

export function spellingMarks(checker: Spelling) {
  /** word → right (true) or not; asked once. */
  const known = new Map<string, boolean>();
  return [
    ViewPlugin.fromClass(class {
      decorations: DecorationSet = Decoration.none;
      timer: ReturnType<typeof setTimeout> | null = null;
      constructor(readonly view: EditorView) { this.soon(0); }
      update(u: ViewUpdate) {
        for (const tr of u.transactions) for (const e of tr.effects) if (e.is(respell)) {
          if (e.value) for (const w of e.value) known.set(w, true); else known.clear();
        }
        if (u.docChanged) this.decorations = this.decorations.map(u.changes);
        if (u.docChanged || u.viewportChanged || u.selectionSet || u.transactions.some((t) => t.effects.some((e) => e.is(respell)))) this.soon(u.docChanged ? 400 : 50);
      }
      soon(ms: number) {
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(() => { this.timer = null; void this.run(); }, ms);
      }
      words() {
        const { state } = this.view, tree = syntaxTree(state), head = state.selection.main.head, found: Array<{ from: number; to: number; word: string }> = [];
        for (const { from, to } of this.view.visibleRanges) {
          const text = state.sliceDoc(from, to);
          for (const m of text.matchAll(WORD)) {
            let word = m[0];
            while (word.endsWith("'")) word = word.slice(0, -1);
            if (word.length < 2) continue;
            const a = from + m.index!, b = a + word.length;
            if (head >= a && head <= b) continue;
            const before = state.sliceDoc(Math.max(0, a - 1), a), after = state.sliceDoc(b, b + 1);
            if (/[\d_\/@#\\]/.test(before) || /[\d_]/.test(after)) continue;
            let prose = true;
            for (let n: any = tree.resolveInner(a, 1); n; n = n.parent) {
              // Not prose: code, an address — and a mention's name ([@Name](talaris:id)), a name not a word.
              if (NOT_PROSE.has(n.name) || n.name === "Link" && /\]\(talaris:/.test(state.sliceDoc(n.from, n.to))) { prose = false; break; }
            }
            if (prose) found.push({ from: a, to: b, word });
          }
        }
        return found;
      }
      async run() {
        const found = this.words();
        const ask = [...new Set(found.map((f) => f.word).filter((w) => !known.has(w)))];
        if (ask.length) {
          let wrong: string[] = [];
          try { wrong = await checker.check(ask); } catch { return; }
          const bad = new Set(wrong);
          for (const w of ask) known.set(w, !bad.has(w));
        }
        if (this.view.state.doc.length === 0 && !found.length) { this.decorations = Decoration.none; return; }
        const now = this.words(), b = new RangeSetBuilder<Decoration>();
        for (const f of now) if (known.get(f.word) === false) b.add(f.from, f.to, misspelt);
        this.decorations = b.finish();
        this.view.dispatch({});
      }
      destroy() { if (this.timer) clearTimeout(this.timer); }
    }, { decorations: (p) => p.decorations }),
    EditorView.baseTheme({
      ".cm-misspelt": { textDecoration: "underline wavy #e5484d", textDecorationSkipInk: "none", textUnderlineOffset: "3px" },
    }),
  ];
}
