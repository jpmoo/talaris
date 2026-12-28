// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * A bookmark as a file: `Bookmarks/<title>.url` in its project's folder, the format browsers and file managers already
 * know (`[InternetShortcut]`, then `URL=`). Its name is its title, so the Library's rename, move, tags, trash and sync
 * are a bookmark's as they are any file's.
 */

import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { BOOKMARKS } from "./paths.js";
import { readText } from "./store.js";

export const EXT = ".url";
export const isBookmark = (name: string): boolean => extname(name).toLowerCase() === EXT;
/** A bookmark's title: its file's name, without the ending. */
export const bookmarkTitle = (name: string): string => (isBookmark(name) ? basename(name).slice(0, -EXT.length) : basename(name));

/** A title as a file's name: no slash, no dot in front, and short enough for any disk, whatever its letters weigh. */
export function bookmarkName(title: string): string {
  let clean = title.replace(/[/\\\0-\x1f]+/g, " ").replace(/\s+/g, " ").replace(/^[.\s]+/, "").trim() || "Bookmark";
  while (Buffer.byteLength(clean) > 200) clean = [...clean].slice(0, -1).join("");
  return `${clean.trim()}${EXT}`;
}
export const bookmarkText = (url: string): string => `[InternetShortcut]\r\nURL=${url}\r\n`;

/** The web address in a `.url` file; none where it holds another kind, or cannot be read. */
const seen = new Map<string, { mtime: number; size: number; url: string }>();
export function bookmarkUrl(abs: string): string {
  try {
    const st = statSync(abs);
    const had = seen.get(abs);
    if (had && had.mtime === st.mtimeMs && had.size === st.size) return had.url;
    // A small file of a line or two; one that is not is something else with the ending.
    const url = st.size > 64 * 1024 ? "" : /^\s*URL\s*=\s*(https?:\/\/\S+)\s*$/im.exec(readText(abs))?.[1] ?? "";
    seen.set(abs, { mtime: st.mtimeMs, size: st.size, url });
    return url;
  } catch {
    return "";
  }
}

export interface Bookmark { path: string; title: string; url: string; updated: string }
/** A project's bookmarks: those in its Bookmarks folder, and in the folders inside it. */
export function bookmarksIn(folder: string): Bookmark[] {
  const out: Bookmark[] = [];
  const walk = (rel: string) => {
    if (!existsSync(join(folder, rel))) return;
    for (const d of readdirSync(join(folder, rel), { withFileTypes: true })) {
      if (d.name.startsWith(".") || d.name.endsWith(".tmp")) continue;
      const path = `${rel}/${d.name}`;
      if (d.isDirectory()) { walk(path); continue; }
      const url = d.isFile() && isBookmark(d.name) ? bookmarkUrl(join(folder, path)) : "";
      if (url) out.push({ path, title: bookmarkTitle(d.name), url, updated: statSync(join(folder, path)).mtime.toISOString() });
    }
  };
  walk(BOOKMARKS);
  return out;
}
