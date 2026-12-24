/**
 * What was written in last, in any project: the pages and canvases most
 * recently changed, newest first — the drawer's Recent menu and list.
 *
 * Read from the files themselves (their last-written times), so a page or a
 * canvas changed on another machine and synced here is recent too, as it is
 * new to this one.
 */

import { statSync } from "node:fs";
import { join } from "node:path";
import type { PageNode } from "@talaris/model";
import { MACHINERY } from "./paths.js";
import { listProjects, withProjectsKept } from "./projects.js";
import { pageModified, pageTree } from "./pages.js";
import { projectCanvases } from "./canvases.js";

export interface RecentItem {
  kind: "page" | "canvas";
  project: { id: string; name: string; code: string; home: boolean };
  /** A page's path; a canvas's id. */
  path?: string;
  id?: string;
  title: string;
  /** Where it is inside its project: the titles above it, outermost first. */
  within: string[];
  modified: string;
}

export function recentlyEdited(kind: "page" | "canvas", limit = 5): RecentItem[] {
  // Every page asks where its project is: looked for once, not once a page.
  return withProjectsKept(() => recentNow(kind, limit));
}
function recentNow(kind: "page" | "canvas", limit: number): RecentItem[] {
  const found: RecentItem[] = [];
  for (const p of listProjects()) {
    const project = { id: p.id, name: p.name, code: p.code, home: Boolean(p.home) };
    try {
      if (kind === "page") {
        const walk = (nodes: PageNode[], above: string[]) => {
          for (const n of nodes) {
            // Its own file's time: a folder holding pages with none of its own (Home's Daily, its Pages) is not one written in.
            const modified = pageModified(p.id, n.path);
            if (modified) found.push({ kind, project, path: n.path, title: n.title, within: above, modified });
            walk(n.children, [...above, n.title]);
          }
        };
        walk(pageTree(p.id), []);
      } else {
        const docs = projectCanvases(p.id);
        const byId = new Map(docs.map((d) => [d.id, d]));
        for (const d of docs) {
          let modified = "";
          try { modified = statSync(join(p.folder, MACHINERY, "canvases", `${d.id}.json`)).mtime.toISOString(); } catch { continue; }
          const within: string[] = [];
          for (let up = d.parent ? byId.get(d.parent) : undefined, n = 0; up && n < 50; up = up.parent ? byId.get(up.parent) : undefined, n++) within.unshift(up.title);
          found.push({ kind, project, id: d.id, title: d.title, within, modified });
        }
      }
    } catch {
      // A project that cannot be read now: left out of what is recent, not the end of the list.
    }
  }
  found.sort((a, b) => b.modified.localeCompare(a.modified));
  return found.slice(0, Math.max(1, Math.min(200, limit)));
}
