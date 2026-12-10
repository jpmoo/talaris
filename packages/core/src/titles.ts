// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// A page named by its words: one you have not named is called by its first sentence, cut short with "…" where long,
// and kept so as it is written — on every save (server.ts, the page's PUT). Not a daily page, whose name is its date,
// and not one you have named (Rename…, `setPageNaming(…, "you")`): your name stays. A page made without a name has
// the stamp it was made with, which is no name, so it is one of these; so is one already named by its words.
//
// The page's entity goes with it (pages.ts, movePage), so every @link to it still reaches it; and a link that showed
// its old name shows the new one — only one showing exactly the old name, as a canvas card's text is (canvases.ts,
// renameCanvas): a link given words of its own keeps them.

import { allRecords, bySource, updateEntity } from "./entities.js";
import { isDaily, movePage, pageNaming, readPage, setPageNaming, writePage } from "./pages.js";
import { readCanvas, writeCanvas } from "./canvases.js";

/** How long a name made of words is, at most, before it is cut short. */
const MOST = 60;
/** A page's name that is no name: the stamp of when it was made (paths.ts, `stamp`), or Untitled. */
const STAMPED = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}|Untitled)( \d+)?$/;

/** The first sentence of a page's words, as a name: no Markdown, no slashes, cut at a word with "…" past `MOST`. */
export function firstSentence(text: string, most = MOST): string {
  for (const raw of text.split("\n")) {
    let line = raw.replace(/^\s*(#{1,6}\s+|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+|>\s*)/, "");
    line = line.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/[*_`~]+/g, "").replace(/(^|\s)#(?=[\w-])/g, "$1").replace(/\s+/g, " ").trim();
    if (!line) continue;
    const said = (line.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? line).replace(/\.$/, "").trim();
    let name = said.replace(/[/\\\0]/g, "-").replace(/^\.+/, "").trim();
    if (!name) continue;
    if (name.length > most) name = `${name.slice(0, most).replace(/\s+\S*$/, "").trim() || name.slice(0, most)}…`;
    return name;
  }
  return "";
}

/**
 * After a page is written: renamed to its first sentence, if its name is its words' to give. Answers the page's new
 * path, or null where it keeps its name.
 */
export function nameByWords(projectId: string, path: string, text?: string): string | null {
  if (isDaily(projectId, path)) return null;
  const at = path.lastIndexOf("/");
  const parent = at >= 0 ? path.slice(0, at) : null, title = path.slice(at + 1);
  const naming = pageNaming(projectId, path);
  if (naming.named || !(naming.auto || STAMPED.test(title))) return null;
  const name = firstSentence(text ?? readPage(projectId, path));
  if (!name || name === title) return null;
  const moved = movePage(projectId, path, parent, name);
  setPageNaming(projectId, moved.path, "words");
  if (moved.path !== path) relabel(projectId, moved.path, title, moved.title);
  return moved.path;
}

/** Links to a page that showed its old name, showing the new: in pages, in canvases' notes, and in things' words. */
function relabel(projectId: string, path: string, was: string, now: string): void {
  const e = bySource({ kind: "page", key: `${projectId}/${path}` });
  if (!e) return;
  const id = e.id;
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const link = new RegExp(`\\[(@?)${esc(was)}\\]\\(talaris:${esc(id)}\\)`, "g");
  const swap = (t: string) => t.replace(link, (_m, at: string) => `[${at}${now}](talaris:${id})`);
  for (const r of allRecords()) {
    if (!r.relations.some((x) => x.to === id && x.type === "mentions")) continue;
    const o = r.object;
    // Words that live elsewhere: a page's file, a canvas's note (mentions.ts, syncText).
    for (const s of (o["talaris:sources"] as { kind: string; key: string }[] | undefined) ?? []) {
      try {
        if (s.kind === "page") {
          const cut = s.key.indexOf("/"), pid = s.key.slice(0, cut), p = s.key.slice(cut + 1);
          const text = readPage(pid, p), next = swap(text);
          if (next !== text) writePage(pid, p, next);
        } else if (s.kind === "canvas-note") {
          const [pid, cv, item] = s.key.split("/");
          const doc = readCanvas(pid!, cv!);
          let changed = false;
          const items = doc.items.map((i) => {
            const t = (i as { text?: unknown }).text;
            if (i.id !== item || typeof t !== "string" || swap(t) === t) return i;
            changed = true;
            return { ...i, text: swap(t) };
          });
          if (changed) writeCanvas(pid!, { ...doc, items });
        }
      } catch { /* gone since, or not readable here */ }
    }
    // Words kept on the thing itself: a task's notes, an event's.
    const props: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o.properties ?? {})) if (typeof v === "string" && swap(v) !== v) props[k] = swap(v);
    if (Object.keys(props).length) { try { updateEntity(o.id, { properties: props }); } catch { /* changed since */ } }
  }
}
