// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * Pictures in what is written: **a kept picture linked on a line of its own is drawn as the picture.** The file says
 * what it always said, `[roof.jpg](talaris-file:Files/roof.jpg)` — an ordinary link, which everything that follows,
 * renames or takes away a page's files already knows — and only how it looks changes. Among other words it stays the
 * chip it was. The cursor on its line shows the link as well, as any Markdown does; a press on the picture opens it,
 * and the × in its corner takes it out of the page (the file stays in the project).
 */

import { EditorState, Facet, RangeSetBuilder, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { inCode } from "./quote.ts";

const LINK = /!?\[([^\]\n]*)\]\(talaris-file:([^)\s]+)\)/g;
const ONLY_LINKS = /^\s*(?:!?\[[^\]\n]*\]\(talaris-file:[^)\s]+\)\s*)+$/;
const PICTURE = /\.(png|jpe?g|gif|webp)$/i;

export interface PictureLink { name: string; path: string; from: number; to: number }

/** A kept file's path, from its link's address. */
export const pathOf = (href: string): string => {
  try { return decodeURI(href).replace(/%28/g, "(").replace(/%29/g, ")"); } catch { return href; }
};
export const isPicture = (name: string): boolean => PICTURE.test(name);

/** The pictures a line is made of, or none: a line with any word, or any other file, is not one of pictures. */
export function picturesOn(line: string): PictureLink[] {
  if (!line.includes("talaris-file:") || !ONLY_LINKS.test(line)) return [];
  const found = [...line.matchAll(LINK)].map((m) => ({ name: m[1] ?? "", path: pathOf(m[2] ?? ""), from: m.index, to: m.index + m[0].length }));
  return found.every((p) => isPicture(p.path)) ? found : [];
}

/**
 * Where links to files go in: among the words, or — pictures — on a line of their own, what follows on the next.
 * Answers the words to put in at `at`, for the line as it is there.
 */
export function asPlaced(before: string, links: string[], pictures: boolean): string {
  if (!pictures) return `${links.join(" ")} `;
  return `${before.trim() ? "\n" : ""}${links.join("\n")}\n`;
}

/** Whether this editor draws pictures: the live view (live.ts) then leaves their links to this. */
export const drawsPictures = Facet.define<boolean, boolean>({ combine: (v) => v.some(Boolean) });

export interface PictureFiles { picture?(path: string): Promise<string>; open(path: string): void }

/** How tall each was drawn, so the page does not jump as it is scrolled to again. */
const heights = new Map<string, number>();

class Picture extends WidgetType {
  constructor(readonly link: PictureLink, readonly files: PictureFiles) { super(); }
  eq(o: Picture): boolean { return o.link.path === this.link.path && o.link.name === this.link.name; }
  get estimatedHeight(): number { return heights.get(this.link.path) ?? -1; }
  toDOM(view: EditorView): HTMLElement {
    const box = document.createElement("span");
    box.className = "cm-picture";
    const img = document.createElement("img");
    img.alt = this.link.name;
    img.title = `${this.link.name} — press to open it`;
    img.draggable = false;
    img.addEventListener("load", () => { heights.set(this.link.path, box.offsetHeight); view.requestMeasure(); });
    this.files.picture!(this.link.path).then((url) => { img.src = url; }, () => {
      box.classList.add("missing");
      img.remove();
      box.prepend(`${this.link.name || "Picture"} is not here yet`);
      view.requestMeasure();
    });
    img.addEventListener("mousedown", (e) => { if (e.button === 0) { e.preventDefault(); e.stopPropagation(); } });
    img.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); this.files.open(this.link.path); });
    const away = document.createElement("button");
    away.type = "button";
    away.className = "cm-picture-x";
    away.title = "Take it out of the page (the file stays in the project)";
    away.setAttribute("aria-label", "Take the picture out of the page");
    away.innerHTML = '<svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6"/></svg>';
    away.addEventListener("mousedown", (e) => { e.preventDefault(); e.stopPropagation(); });
    away.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      // Where it is now: the page may have changed above it since it was drawn.
      const line = view.state.doc.lineAt(view.posAtDOM(box));
      const all = picturesOn(line.text);
      const mine = all.find((p) => p.path === this.link.path);
      if (!mine) return;
      const whole = all.length === 1;
      view.dispatch({
        changes: whole
          ? (line.to < view.state.doc.length ? { from: line.from, to: line.to + 1 } : { from: Math.max(0, line.from - 1), to: line.to })
          : { from: line.from + mine.from, to: line.from + mine.to },
        userEvent: "delete",
      });
    });
    box.append(img, away);
    return box;
  }
  ignoreEvent(): boolean { return true; }
}

const onOwnLine = Decoration.line({ class: "cm-picture-line" });

export function pictures(files: PictureFiles): Extension {
  if (!files.picture) return [];
  const build = (view: EditorView): DecorationSet => {
    const set = new RangeSetBuilder<Decoration>();
    const { state } = view;
    for (const { from, to } of view.visibleRanges) {
      for (let pos = from; pos <= to;) {
        const line = state.doc.lineAt(pos);
        pos = line.to + 1;
        const found = picturesOn(line.text);
        if (!found.length || inCode(state, line.from)) continue;
        set.add(line.from, line.from, onOwnLine);
        const here = !state.readOnly && state.selection.ranges.some((r) => r.from <= line.to && r.to >= line.from);
        for (const p of found) {
          const widget = new Picture(p, files);
          if (here) set.add(line.to, line.to, Decoration.widget({ widget, side: 1 }));
          else set.add(line.from + p.from, line.from + p.to, Decoration.replace({ widget }));
        }
      }
    }
    return set.finish();
  };
  return [
    drawsPictures.of(true),
    ViewPlugin.fromClass(class {
      decorations: DecorationSet;
      constructor(view: EditorView) { this.decorations = build(view); }
      update(u: ViewUpdate) { if (u.docChanged || u.viewportChanged || u.selectionSet) this.decorations = build(u.view); }
    }, { decorations: (p) => p.decorations }),
    pictureLook,
  ];
}

const pictureLook = EditorView.theme({
  ".cm-picture-line": { textIndent: "0 !important" },
  ".cm-picture": { display: "inline-block", position: "relative", maxWidth: "100%", margin: "4px 8px 4px 0", verticalAlign: "top", lineHeight: "0" },
  ".cm-picture img": { display: "block", maxWidth: "100%", maxHeight: "min(60vh, 520px)", borderRadius: "var(--radius-control)", cursor: "pointer" },
  ".cm-picture.missing": { lineHeight: "1.4", padding: "8px 34px 8px 12px", border: "1px dashed var(--line)", borderRadius: "var(--radius-control)", color: "var(--muted)", fontSize: "0.9em" },
  ".cm-picture-x": { position: "absolute", top: "6px", right: "6px", width: "24px", height: "24px", display: "grid", placeItems: "center", padding: "0",
    border: "1px solid var(--line)", borderRadius: "50%", background: "var(--surface)", color: "var(--muted)", cursor: "pointer", opacity: "0", transition: "opacity var(--dur)" },
  ".cm-picture-x svg": { width: "12px", height: "12px", fill: "none", stroke: "currentColor", strokeWidth: "1.6", strokeLinecap: "round" },
  ".cm-picture:hover .cm-picture-x, .cm-picture-x:focus-visible": { opacity: "1" },
  ".cm-picture-x:hover": { color: "var(--accent)" },
  // A finger has no hover: simply there.
  "@media (hover: none)": { ".cm-picture-x": { opacity: "0.85", width: "32px", height: "32px" } },
});
