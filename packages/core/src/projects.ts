// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { FORMAT_VERSION, type CanvasDocument, type Project, type ProjectSummary } from "@talaris/model";
import { CONFIG_DIR, FILES, MACHINERY, WRITING, projectsRoot } from "./paths.js";
import { isSealedFile, newId, readBytes, readJson, writeAtomic, writeJson } from "./store.js";

/**
 * A project is a folder: whatever the user and their applications put there,
 * plus `.talaris/` with Talaris's own files. The folder is the project — moving
 * it moves everything — so Talaris finds projects by looking, not by keeping a
 * list that could disagree with the disk. The one list it keeps is of folders
 * adopted from *outside* the projects root, which looking cannot find.
 */

import { Conflict, NotFound, BadRequest } from "./errors.js";
export { Conflict, NotFound } from "./errors.js";

const ADOPTED = () => join(CONFIG_DIR, "adopted.json");

function adoptedFolders(): string[] {
  try {
    return readJson<string[]>(ADOPTED());
  } catch {
    return [];
  }
}

export function projectFile(folder: string): string {
  return join(folder, MACHINERY, "project.json");
}

function summary(folder: string): ProjectSummary | null {
  try {
    const p = readJson<Project>(projectFile(folder));
    return { id: p.id, code: p.code, name: p.name, folder, home: p.home === true, ...(typeof p.archived === "string" ? { archived: p.archived } : {}) };
  } catch {
    return null;
  }
}

/**
 * The archive: `<projects>/Archived/<year>/<folder>`, where a project goes
 * when it is archived (archive.ts) — out of every list a project is chosen
 * from or searched in, and still a folder a file manager can browse.
 */
export const ARCHIVED = "Archived";
export const archiveRoot = () => join(projectsRoot(), ARCHIVED);

/*
 * Undated notes — the pages of no other project, the ones Hermes Notes keeps
 * in step — are Home's: its writing's `Pages` folder, beside its `Daily`
 * (notes.ts). Until 2026-10-27 they were a place of their own, `<projects>/Notes`,
 * asked for as the project `notes`; they were moved into Home once
 * (pages-home.ts), and `notes` is still taken — from Morgan, from a page's
 * old address — to mean Home's Pages.
 */
export const NOTES = "Notes";
export const UNDATED = "notes";
/** Where they were, before Home: read only to move them from. */
export const notesFolder = () => join(projectsRoot(), NOTES);
/** Home's folder of them, in its writing: `Pages/<title>`. */
export const PAGES = "Pages";

/** Where a project's pages are. */
export function pagesPlace(projectId: string, write = false): { folder: string; id: string } {
  const p = write ? writableProject(projectId) : findProject(projectId);
  return { folder: p.folder, id: p.id };
}

const dirsIn = (dir: string) => {
  try {
    return readdirSync(dir).filter((n) => !n.startsWith(".")).map((n) => join(dir, n)).filter((f) => statSync(f).isDirectory());
  } catch {
    return [];
  }
};

/*
 * Kept while one call reads many things' projects (Files' list of every file
 * asks once a thing): the folders looked at once, not once a thing. Only for
 * that call — it runs in one go, and nothing else runs meanwhile — and dropped
 * when a project is made or renamed in it, so it is never one out of date.
 */
let kept: ProjectSummary[] | null = null;
let keeping = 0;
export function withProjectsKept<T>(read: () => T): T {
  keeping++;
  try { return read(); } finally { if (--keeping === 0) kept = null; }
}

/** Every project, in use and archived. */
export function allProjects(): ProjectSummary[] {
  if (keeping && kept) return kept;
  const found = lookForProjects();
  if (keeping) kept = found;
  return found;
}
function lookForProjects(): ProjectSummary[] {
  const root = projectsRoot();
  const folders = new Set<string>();
  for (const folder of dirsIn(root)) if (folder !== archiveRoot()) folders.add(folder);
  for (const year of dirsIn(archiveRoot())) for (const folder of dirsIn(year)) folders.add(folder);
  for (const folder of adoptedFolders()) folders.add(folder);
  const found = [...folders].map(summary).filter((p): p is ProjectSummary => p !== null);
  // Home first, then by code — the order projects were made in.
  return found.sort((a, b) => Number(b.home) - Number(a.home) || a.code.localeCompare(b.code));
}

/**
 * The projects in use. An archived one is in none of the lists this feeds —
 * the switcher, the bar, the launcher, `@`, Glance, Tasks' pickers — and is
 * still found by its id (`findProject`), for the archive's browser and for
 * bringing it back.
 */
export function listProjects(): ProjectSummary[] {
  return allProjects().filter((p) => !p.archived);
}

export function archivedProjects(): ProjectSummary[] {
  return allProjects().filter((p) => p.archived);
}

export function findProject(id: string): ProjectSummary {
  const p = allProjects().find((x) => x.id === id);
  if (!p) throw new NotFound(`no project ${id}`);
  return p;
}

/** A project to change: one in use. An archived one is read, not written, until it is brought back. */
export function writableProject(id: string): ProjectSummary {
  const p = findProject(id);
  if (p.archived) throw new Conflict(`${p.name} is archived: bring it back to change it`);
  return p;
}

export function readProject(folder: string): Project {
  return readJson<Project>(projectFile(folder));
}

/** `PRJ-00` is Home; the rest count up and are never reused. */
function nextCode(): string {
  const used = listProjects().map((p) => Number(p.code.replace(/\D/g, "")) || 0);
  const next = used.length ? Math.max(...used) + 1 : 1;
  return `PRJ-${String(next).padStart(2, "0")}`;
}

/** A folder name from a project name: anything a file system would refuse, or read as a path, goes. */
export function folderName(name: string): string {
  const cleaned = name.replace(/[/\\\0]/g, "-").replace(/^\.+/, "").trim();
  if (!cleaned) throw new BadRequest("a project needs a name");
  // The archive's own folder, and the undated notes', are not a project's to take.
  return [ARCHIVED, NOTES].some((x) => cleaned.toLowerCase() === x.toLowerCase()) ? `${cleaned} project` : cleaned;
}

/** A project's file written as given (canvases.ts, `settleTopCanvas`, taking an old top canvas off it). */
export function writeProjectFile(folder: string, project: Project): void {
  writeJson(projectFile(folder), project);
  kept = null;
}

/**
 * Make a project in `folder`, which may already exist with the user's files in
 * it — that is adopting. A folder that already has `.talaris/` is already a
 * project and is refused rather than overwritten.
 */
function initialize(folder: string, name: string, options: { home?: boolean } = {}): ProjectSummary {
  if (existsSync(projectFile(folder))) throw new Conflict(`${folder} is already a project`);
  mkdirSync(join(folder, MACHINERY, "canvases"), { recursive: true });
  mkdirSync(join(folder, WRITING), { recursive: true });
  const id = newId("prj");
  // No canvas yet: a project has any number at the top level, as it has pages, and starts with none.
  const project: Project = {
    format: FORMAT_VERSION,
    id,
    code: options.home ? "PRJ-00" : nextCode(),
    name,
    created: new Date().toISOString(),
    ...(options.home ? { home: true } : {}),
  };
  // project.json last: until it exists the folder is not a project, so a crash
  // partway leaves a folder that can simply be made a project again.
  writeJson(projectFile(folder), project);
  // A project now: any kept list is looked for again.
  kept = null;
  excludeFromGit(folder);
  return { id, code: project.code, name, folder, home: options.home === true };
}

/**
 * In a git repository, keep `.talaris/` out of it — through the repository's
 * own `info/exclude`, which is local and never committed, so nobody else's
 * checkout ever hears of Talaris.
 */
function excludeFromGit(folder: string): void {
  const exclude = join(folder, ".git", "info", "exclude");
  if (!existsSync(join(folder, ".git"))) return;
  try {
    const current = existsSync(exclude) ? readFileSync(exclude, "utf8") : "";
    if (current.split("\n").some((line) => line.trim() === `/${MACHINERY}/`)) return;
    mkdirSync(join(folder, ".git", "info"), { recursive: true });
    appendFileSync(exclude, `${current && !current.endsWith("\n") ? "\n" : ""}/${MACHINERY}/\n`);
  } catch {
    // A worktree's .git is a file, not a folder; leaving it alone is right.
  }
}

export function createProject(name: string): ProjectSummary {
  const folder = join(projectsRoot(), folderName(name));
  if (existsSync(folder) && readdirSync(folder).length) {
    throw new Conflict(`${folder} already exists — adopt it instead`);
  }
  return initialize(folder, name.trim());
}

export function adoptFolder(path: string, name?: string): ProjectSummary {
  const folder = resolve(path);
  if (!existsSync(folder) || !statSync(folder).isDirectory()) throw new NotFound(`${folder} is not a folder`);
  const made = initialize(folder, (name ?? folder.split("/").pop() ?? "Project").trim());
  const inRoot = resolve(folder, "..") === resolve(projectsRoot());
  if (!inRoot) writeJson(ADOPTED(), [...new Set([...adoptedFolders(), folder])]);
  return made;
}

/**
 * Home is the project that is always there; made on first start. This is the
 * one way Home is found: missing when asked for (a fresh store, a test), it
 * is made then, as it would have been at start — so nothing reads Home as
 * absent, falls back to another project, or crashes on it.
 */
export function ensureHome(): ProjectSummary {
  const home = listProjects().find((p) => p.home);
  if (home) return home;
  return initialize(join(projectsRoot(), "Home"), "Home", { home: true });
}

/**
 * A project as another machine's records bring it (sync-apply.ts): made here at its own id, with what its
 * `project.json` says, in a folder of its name — or, being Home, in this machine's Home folder, which takes
 * the other's id: a machine joining has a Home made at its first start, and the one it joins is the Home.
 * Archived, it is put where the archive keeps it.
 */
export function makeProjectSynced(fields: Record<string, unknown>): ProjectSummary {
  const id = String(fields.id);
  const name = String(fields.name ?? "Project");
  if (fields.home) {
    const home = listProjects().find((p) => p.home);
    if (home) {
      writeJson(projectFile(home.folder), { ...fields });
      kept = null;
      return findProject(id);
    }
  }
  const under = fields.archived ? join(projectsRoot(), ARCHIVED, String(fields.archived).slice(0, 4)) : projectsRoot();
  let folder = join(under, fields.home ? "Home" : folderName(name));
  for (let n = 2; existsSync(projectFile(folder)); n++) folder = join(under, `${folderName(name)} ${n}`);
  mkdirSync(join(folder, MACHINERY, "canvases"), { recursive: true });
  mkdirSync(join(folder, WRITING), { recursive: true });
  writeJson(projectFile(folder), { ...fields });
  kept = null;
  return findProject(id);
}

/**
 * Files Talaris makes for you — a canvas exported as a picture — go in the
 * project's visible `Exports/` folder, beside `Writing/`: the project is a
 * folder, and what comes out of it belongs in it. No save dialog: the name is
 * the canvas's and the date, made unique if the day already has one.
 */
export const EXPORTS = "Exports";

export function writeExport(projectId: string, base: string, ext: string, data: Buffer): string {
  if (!/^(png|pdf)$/.test(ext)) throw new Conflict("an export is a png or a pdf");
  const { folder } = writableProject(projectId);
  const dir = join(folder, EXPORTS);
  mkdirSync(dir, { recursive: true });
  const stem = (base.replace(/[/\\\0]/g, "-").replace(/^\.+/, "").trim() || "Canvas").slice(0, 120);
  let name = `${stem}.${ext}`;
  for (let n = 2; existsSync(join(dir, name)); n++) name = `${stem} ${n}.${ext}`;
  writeAtomic(join(dir, name), data);
  return join(EXPORTS, name);
}

/**
 * A file attached to a page or a canvas note: kept in the project's visible
 * `Files/` folder — a project's files live in it, by what they are for, not
 * in a store of their own — under its own name, made unique beside another
 * of the same name. Sealed there when the project is encrypted
 * (sealed-projects.ts). Answers its path within the project, which is what
 * a page or a note links it by. A bookmark goes the same way, `into` Bookmarks.
 */
export function putProjectFile(projectId: string, filename: string, data: Buffer, into = FILES): { path: string; name: string } {
  const { folder } = writableProject(projectId);
  const dir = join(folder, into);
  mkdirSync(dir, { recursive: true });
  const clean = (filename.replace(/[/\\\0]/g, "-").replace(/^\.+/, "").trim() || "file").slice(0, 160);
  const dot = clean.lastIndexOf(".");
  const [stem, ext] = dot > 0 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, ""];
  let name = clean;
  for (let n = 2; existsSync(join(dir, name)); n++) name = `${stem} ${n}${ext}`;
  writeAtomic(join(dir, name), data);
  return { path: `${into}/${name}`, name };
}

/**
 * Where a file in a project's folder is on disk: an attachment in `Files/`,
 * an export, anything saved there — what Glance lists and opens. Never above
 * the folder, and never Talaris's own machinery (`.talaris/`).
 */
export function attachedFile(projectId: string, rel: string): { abs: string; sealed: boolean } {
  // Another project's file, as a page links one that moved there with another page (pages.ts, filesMoved): `@<id>/…`.
  if (rel.startsWith("@")) {
    const cut = rel.indexOf("/");
    if (cut < 2) throw new Conflict("not a file of a project's");
    return attachedFile(rel.slice(1, cut), rel.slice(cut + 1));
  }
  const { folder } = findProject(projectId);
  const parts = rel.split("/");
  if (parts[0] === MACHINERY || parts.some((p) => !p || p === "." || p === ".." || p.includes("\\") || p.includes("\0"))) {
    throw new Conflict("not a file of this project's");
  }
  const abs = join(folder, ...parts);
  if (!existsSync(abs)) throw new NotFound(`no file ${rel}`);
  return { abs, sealed: isSealedFile(abs) };
}

export function readProjectFile(projectId: string, rel: string): Buffer {
  return readBytes(attachedFile(projectId, rel).abs);
}

/**
 * A project's name changed: what the bar, the dock and Tasks call it. Its
 * folder keeps the name it was made with — other applications, and Nextcloud,
 * know it by that.
 */
export function renameProject(projectId: string, name: string): ProjectSummary {
  const clean = name.trim().slice(0, 120);
  if (!clean) throw new BadRequest("a project needs a name");
  const { folder } = writableProject(projectId);
  writeJson(projectFile(folder), { ...readProject(folder), name: clean });
  kept = null;
  return findProject(projectId);
}

