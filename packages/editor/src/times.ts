// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/*
 * When each line was begun: kept beside the text, not in it (a meeting's notes, for Talaris to set against what was
 * heard then). A line keeps its time while it is edited and as others come and go round it; a blank one has none (0),
 * and has one as soon as there are words in it. Shown in the margin, each minute once.
 */

import { StateEffect, StateField, type Extension, type Text } from "@codemirror/state";
import { EditorView, GutterMarker, gutter } from "@codemirror/view";

/** The times of `next`'s lines: each from the line it was, where that had words; a line newly with words, now. */
export function carried(times: number[], prev: Text, next: Text, back: (pos: number) => number, now: number): number[] {
  const out: number[] = [];
  const used = new Set<number>();
  for (let n = 1; n <= next.lines; n++) {
    const line = next.line(n);
    if (!line.text.trim()) { out.push(0); continue; }
    const was = prev.lineAt(Math.min(prev.length, back(line.from))).number;
    const had = used.has(was) ? 0 : times[was - 1] ?? 0;
    if (had) used.add(was);
    out.push(had || now);
  }
  return out;
}

export const setTimes = StateEffect.define<number[]>();
export const lineTimes = StateField.define<number[]>({
  create: (state) => Array.from({ length: state.doc.lines }, () => 0),
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setTimes)) return Array.from({ length: tr.state.doc.lines }, (_, i) => e.value[i] ?? 0);
    if (!tr.docChanged) return value;
    const back = tr.changes.invertedDesc;
    return carried(value, tr.startState.doc, tr.state.doc, (pos) => back.mapPos(pos, 1), Date.now());
  },
});

class Time extends GutterMarker {
  constructor(readonly text: string) { super(); }
  override eq(other: Time): boolean { return other.text === this.text; }
  override toDOM(): Node { return document.createTextNode(this.text); }
}
const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/ [AP]M$/, "");

/** The times kept, and shown in the margin. */
export function timesMargin(): Extension {
  return [lineTimes, gutter({
    class: "cm-times",
    lineMarker(view, block) {
      const times = view.state.field(lineTimes), n = view.state.doc.lineAt(block.from).number;
      const at = times[n - 1];
      if (!at) return null;
      let before = 0;
      for (let i = n - 2; i >= 0 && !before; i--) before = times[i] ?? 0;
      return before && clock(before) === clock(at) ? null : new Time(clock(at));
    },
    lineMarkerChange: (u) => u.docChanged || u.startState.field(lineTimes) !== u.state.field(lineTimes),
    initialSpacer: () => new Time("12:00"),
  }), EditorView.theme({
    ".cm-gutters": { background: "transparent", border: "0", color: "var(--muted)" },
    ".cm-times": { fontSize: "11px", fontVariantNumeric: "tabular-nums", paddingRight: "12px" },
    ".cm-times .cm-gutterElement": { textAlign: "right", opacity: "0.8", display: "flex", alignItems: "baseline", justifyContent: "flex-end" },
  })];
}
