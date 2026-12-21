// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request } from "node:http";
import type { Server } from "node:http";

// Every path is decided at import, so the sandbox has to exist first: these
// tests never see the real ~/Projects or ~/.config.
const sandbox = mkdtempSync(join(tmpdir(), "talaris-core-"));
process.env.TALARIS_PROJECTS = join(sandbox, "Projects");
process.env.TALARIS_CONFIG_DIR = join(sandbox, "config");
process.env.TALARIS_STATE_DIR = join(sandbox, "state");
// Pages and canvases keep what they mention in the entity store: a sealed one, here with a test key.
process.env.TALARIS_DATA_DIR = join(sandbox, "data");
process.env.TALARIS_KEY = (await import("node:crypto")).randomBytes(32).toString("base64");
const SOCKET = join(sandbox, "core.sock");

const projects = await import("../src/projects.js");
const canvases = await import("../src/canvases.js");
const pages = await import("../src/pages.js");
const versions = await import("../src/versions.js");
const { listen } = await import("../src/server.js");

let server: Server;
before(async () => { server = await listen(SOCKET); });
after(() => { server.close(); rmSync(sandbox, { recursive: true, force: true }); });

function call(method: string, path: string, body?: unknown): Promise<{ status: number; data: any }> {
  return new Promise((ok, fail) => {
    const req = request({ socketPath: SOCKET, method, path, headers: { "content-type": "application/json" } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let data: any = text;
        try { data = JSON.parse(text); } catch { /* markdown */ }
        ok({ status: res.statusCode ?? 0, data });
      });
    });
    req.on("error", fail);
    if (body !== undefined) req.write(typeof body === "string" ? body : JSON.stringify(body));
    req.end();
  });
}

test("Home is made once, as PRJ-00, with a canvas and a Writing folder", () => {
  const home = projects.ensureHome();
  assert.equal(home.code, "PRJ-00");
  assert.equal(home.name, "Home");
  assert.ok(existsSync(join(home.folder, "Writing")));
  assert.ok(existsSync(join(home.folder, ".talaris", "project.json")));
  assert.equal(projects.ensureHome().id, home.id, "a second start finds the same Home");
});

test("projects count up from PRJ-01 and a folder that is already full is refused", () => {
  const a = projects.createProject("Ogham");
  const b = projects.createProject("Brigid / notes");
  assert.equal(a.code, "PRJ-01");
  assert.equal(b.code, "PRJ-02");
  assert.ok(b.folder.endsWith("Brigid - notes"), "a slash in a name does not become a path");
  mkdirSync(join(process.env.TALARIS_PROJECTS!, "Busy"));
  writeFileSync(join(process.env.TALARIS_PROJECTS!, "Busy", "thing.txt"), "x");
  assert.throws(() => projects.createProject("Busy"), projects.Conflict);
});

test("adopting a git repository keeps .talaris out of it, locally", () => {
  const repo = join(sandbox, "elsewhere", "ogham-code");
  mkdirSync(join(repo, ".git", "info"), { recursive: true });
  const p = projects.adoptFolder(repo, "Ogham code");
  assert.match(readFileSync(join(repo, ".git", "info", "exclude"), "utf8"), /^\/\.talaris\/$/m);
  assert.ok(projects.listProjects().some((x) => x.id === p.id), "found though outside the projects root");
});

test("canvases nest: a child gets a card on its one parent, and the tree shows it", () => {
  const p = projects.createProject("Tree");
  const top = canvases.createChild(p.id, null, "Top").canvas.id;
  const { canvas: stage } = canvases.createChild(p.id, top, "Stage 3", { x: 40, y: 60 });
  const tree = canvases.canvasTree(p.id);
  assert.equal(tree.root, true, "the tree's top is the project, not a canvas");
  assert.equal(tree.children[0]?.title, "Top");
  assert.equal(tree.children[0]?.children[0]?.title, "Stage 3");
  const parent = canvases.readCanvas(p.id, top);
  assert.ok(parent.items.some((i) => i.kind === "canvas" && i.canvas === stage.id));
});

test("a save that drops a child's card is refused unless it says detach", () => {
  const p = projects.createProject("Detach");
  const top = canvases.createChild(p.id, null, "Top").canvas.id;
  canvases.createChild(p.id, top, "Child");
  const doc = canvases.readCanvas(p.id, top);
  assert.throws(() => canvases.writeCanvas(p.id, { ...doc, items: [] }), /take "Child" off/);
  canvases.writeCanvas(p.id, { ...doc, items: [] }, { detach: true });
  assert.equal(canvases.canvasTree(p.id).children.length, 1, "the child still exists, only off the canvas");
});

test("prototypes are listed from every project's canvases, by their full id", () => {
  const a = projects.createProject("Stencils");
  const b = projects.createProject("Elsewhere");
  const ca = canvases.createChild(a.id, null, "Shapes").canvas.id;
  const cb = canvases.createChild(b.id, null, "Board").canvas.id;
  const da = canvases.readCanvas(a.id, ca);
  canvases.writeCanvas(a.id, { ...da, items: [{ id: "it_t", x: 0, y: 0, w: 1, h: 1, text: "## Task\nmore", "talaris:isPrototype": true } as any, { id: "it_n", x: 0, y: 0, w: 1, h: 1, text: "Plain" } as any] });
  const db = canvases.readCanvas(b.id, cb);
  canvases.writeCanvas(b.id, { ...db, items: [{ id: "it_p", x: 0, y: 0, w: 1, h: 1, text: "Person", "talaris:isPrototype": true } as any] });
  const listed = canvases.listPrototypes().filter((x) => x.project === a.id || x.project === b.id);
  assert.deepEqual(listed.map((x) => [x.name, x.id, x.canvasTitle]), [["Person", `${b.id}/${cb}/it_p`, "Board"], ["Task", `${a.id}/${ca}/it_t`, "Shapes"]]);
});

test("keys a canvas does not know survive a save", () => {
  const p = projects.createProject("Unknown keys");
  const top = canvases.createChild(p.id, null, "Top").canvas.id;
  const doc = canvases.readCanvas(p.id, top);
  const withExtras = { ...doc, "plugin:hermes": { synced: 3 }, items: [{ id: "it_1", x: 1, y: 2, w: 3, h: 4, futureThing: true }] };
  canvases.writeCanvas(p.id, withExtras as any);
  const back = canvases.readCanvas(p.id, top) as any;
  assert.deepEqual(back["plugin:hermes"], { synced: 3 });
  assert.equal(back.items[0].futureThing, true);
});

test("a canvas can have many links, from any project, and lists them", () => {
  const x = projects.createProject("X Project");
  const home = projects.ensureHome();
  const xTop = canvases.createChild(x.id, null, "Top").canvas.id;
  const { canvas: stage } = canvases.createChild(x.id, xTop, "Stage 3");
  const homeTop = canvases.readCanvas(home.id, canvases.createChild(home.id, null, "Top").canvas.id);
  canvases.writeCanvas(home.id, {
    ...homeTop,
    items: [...homeTop.items, { id: "it_link", kind: "canvas-link", canvas: stage.id, project: x.id, x: 0, y: 0, w: 1, h: 1 }],
  });
  const links = canvases.backlinks(x.id, stage.id);
  assert.equal(links.length, 1);
  assert.equal(links[0]?.project, home.id);
});

test("renaming a canvas renames its cards, and a stale save cannot undo it", () => {
  const p = projects.createProject("Renames");
  const top = canvases.createChild(p.id, null, "Top").canvas.id;
  const { canvas: a } = canvases.createChild(p.id, top, "A");
  const stale = canvases.readCanvas(p.id, a.id);
  canvases.renameCanvas(p.id, a.id, "  Act one ");
  canvases.renameCanvas(p.id, top, "Story");
  assert.equal(canvases.canvasTree(p.id).children[0]?.title, "Story", "one at the top level too");
  const card = canvases.readCanvas(p.id, top).items.find((i) => i.canvas === a.id);
  assert.equal(card?.seen?.title, "Act one");
  // A page holding the copy from before is refused whole (its count is behind)…
  assert.throws(() => canvases.writeCanvas(p.id, stale), /stale/);
  assert.equal(canvases.readCanvas(p.id, a.id).title, "Act one");
  // …and one that sends no count is not checked, but still keeps the new name.
  const { ["talaris:rev"]: _rev, ...uncounted } = stale;
  canvases.writeCanvas(p.id, uncounted as typeof stale);
  assert.equal(canvases.readCanvas(p.id, a.id).title, "Act one");
  // A save with the current count goes through, and the count moves on.
  const fresh = canvases.readCanvas(p.id, a.id);
  const kept = canvases.writeCanvas(p.id, fresh);
  assert.equal(kept["talaris:rev"], (fresh["talaris:rev"] as number) + 1);
  assert.throws(() => canvases.renameCanvas(p.id, a.id, " "), /needs a name/);
});

test("any canvas can be deleted, at the top level too; one with others inside only when asked", () => {
  const p = projects.createProject("Deletes");
  assert.deepEqual(canvases.canvasTree(p.id).children, [], "a new project has no canvas");
  const top = canvases.createChild(p.id, null, "Top").canvas.id;
  const { canvas: a } = canvases.createChild(p.id, top, "A");
  canvases.createChild(p.id, a.id, "A1");
  assert.throws(() => canvases.deleteCanvas(p.id, top), /below it/);
  assert.throws(() => canvases.deleteCanvas(p.id, a.id), /below it/);
  const lone = canvases.createChild(p.id, null, "Lone").canvas.id;
  canvases.deleteCanvas(p.id, lone);
  canvases.deleteCanvas(p.id, top, { withChildren: true });
  assert.deepEqual(canvases.canvasTree(p.id).children, []);
});

test("a canvas goes with everything inside it when asked to, each kept in its versions", () => {
  const p = projects.createProject("Deletes all");
  const top = canvases.createChild(p.id, null, "Top").canvas.id;
  const { canvas: a } = canvases.createChild(p.id, top, "A");
  const { canvas: a1 } = canvases.createChild(p.id, a.id, "A1");
  canvases.createChild(p.id, a1.id, "A1x");
  assert.equal(canvases.canvasesBelow(p.id, a.id), 2);
  canvases.deleteCanvas(p.id, a.id, { withChildren: true });
  assert.deepEqual(canvases.canvasTree(p.id).children.map((c) => [c.id, c.children.length]), [[top, 0]]);
  assert.equal(canvases.readCanvas(p.id, top).items.filter((i) => i.kind === "canvas").length, 0);
  assert.ok(canvases.canvasVersions(p.id, a1.id).length >= 1);
});

test("a canvas moves inside another, in its project or another, with what is inside it and every link to it", () => {
  const p = projects.createProject("Mover");
  const q = projects.createProject("Mover elsewhere");
  const top = canvases.createChild(p.id, null, "Top").canvas.id;
  const qTop = canvases.createChild(q.id, null, "Top").canvas.id;
  const { canvas: a } = canvases.createChild(p.id, top, "A");
  const { canvas: b } = canvases.createChild(p.id, top, "B");
  const { canvas: a1 } = canvases.createChild(p.id, a.id, "A1");
  const cards = (pid: string, cid: string) => canvases.readCanvas(pid, cid).items.filter((i) => i.kind === "canvas").map((i) => i.canvas);
  assert.throws(() => canvases.moveCanvas(p.id, top, p.id, b.id), /inside itself/);
  assert.throws(() => canvases.moveCanvas(p.id, a.id, p.id, a1.id), /inside itself/);

  // Within the project: under B, its card off the top and on B.
  canvases.moveCanvas(p.id, a.id, p.id, b.id);
  assert.equal(canvases.readCanvas(p.id, a.id).parent, b.id);
  assert.deepEqual(cards(p.id, top), [b.id]);
  assert.deepEqual(cards(p.id, b.id), [a.id]);
  assert.equal(canvases.readCanvas(p.id, a1.id).parent, a.id);

  // A link to it from elsewhere, and a picture on it.
  const linkHolder = canvases.readCanvas(q.id, qTop);
  canvases.writeCanvas(q.id, { ...linkHolder, items: [...linkHolder.items, { id: "it_link", kind: "canvas-link", canvas: a1.id, project: p.id, x: 0, y: 0, w: 100, h: 60 }] });
  mkdirSync(join(p.folder, "Files"), { recursive: true });
  writeFileSync(join(p.folder, "Files", "pic.png"), "png");
  const aDoc = canvases.readCanvas(p.id, a.id);
  canvases.writeCanvas(p.id, { ...aDoc, items: [...aDoc.items, { id: "it_pic", x: 0, y: 300, w: 100, h: 100, image: "Files/pic.png" } as never] });

  // To the other project: A and A1 both, the picture copied, the link following.
  canvases.moveCanvas(p.id, a.id, q.id, qTop);
  assert.throws(() => canvases.readCanvas(p.id, a.id), /no canvas/);
  assert.throws(() => canvases.readCanvas(p.id, a1.id), /no canvas/);
  assert.equal(canvases.readCanvas(q.id, a.id).project, q.id);
  assert.equal(canvases.readCanvas(q.id, a1.id).parent, a.id);
  assert.deepEqual(cards(p.id, b.id), []);
  assert.ok(cards(q.id, qTop).includes(a.id));
  assert.ok(existsSync(join(q.folder, "Files", "pic.png")));
  assert.equal(canvases.readCanvas(q.id, qTop).items.find((i) => i.id === "it_link")?.project, q.id);
  assert.ok(canvases.canvasVersions(q.id, a.id).length >= 1, "its versions came with it");
  assert.ok(!existsSync(join(p.folder, ".talaris", "versions", "canvas", a.id)), "and left the project it was in");
  assert.equal(canvases.canvasTree(q.id).children.find((c) => c.id === qTop)?.children.find((c) => c.id === a.id)?.children[0]?.id, a1.id);

  // To the top level, and back inside one: no card at the top level, one on the canvas it goes inside.
  canvases.moveCanvas(q.id, a.id, p.id, null);
  assert.equal(canvases.readCanvas(p.id, a.id).parent, null);
  assert.ok(!cards(q.id, qTop).includes(a.id));
  assert.ok(canvases.canvasTree(p.id).children.some((c) => c.id === a.id));
  canvases.moveCanvas(p.id, a.id, p.id, b.id);
  assert.deepEqual(cards(p.id, b.id), [a.id]);
  // A top-level one, and all inside it, to another project's top level.
  canvases.moveCanvas(p.id, top, q.id, null);
  assert.equal(canvases.readCanvas(q.id, top).parent, null);
  assert.equal(canvases.readCanvas(q.id, a.id).parent, b.id);
  assert.deepEqual(canvases.canvasTree(p.id).children, []);
});

test("an old project's top canvas is made as any other, once: holding only canvases it goes, else it stays", () => {
  const p = projects.createProject("Old shape");
  const q = projects.createProject("Old shape with words");
  // As every project was made before: a top canvas named in its file, the others inside it.
  const old = (proj: typeof p, withNote: boolean) => {
    const top = canvases.createChild(proj.id, null, "Canvas").canvas.id;
    const { canvas: a } = canvases.createChild(proj.id, top, "A");
    canvases.createChild(proj.id, top, "B");
    if (withNote) { const d = canvases.readCanvas(proj.id, top); canvases.writeCanvas(proj.id, { ...d, items: [...d.items, { id: "it_note", x: 0, y: 0, w: 10, h: 10, text: "words" }] }); }
    projects.writeProjectFile(proj.folder, { ...projects.readProject(proj.folder), topCanvas: top });
    return { top, a: a.id };
  };
  const bare = old(p, false), held = old(q, true);
  // Bare: it goes, A and B come up to the top level; the project's file no longer names it.
  assert.deepEqual(canvases.canvasTree(p.id).children.map((c) => c.title).sort(), ["A", "B"]);
  assert.throws(() => canvases.readCanvas(p.id, bare.top), /no canvas/);
  assert.equal(canvases.readCanvas(p.id, bare.a).parent, null);
  assert.equal(projects.readProject(p.folder).topCanvas, undefined);
  // Holding words: it stays, at the top level, with A and B inside it.
  const tree = canvases.canvasTree(q.id);
  assert.deepEqual(tree.children.map((c) => c.id), [held.top]);
  assert.equal(tree.children[0]?.children.length, 2);
  assert.equal(projects.readProject(q.folder).topCanvas, undefined);
});

test("pages of no other project: Home's Pages, which stays; moved and copied to and from a project; daily notes Home's only", async () => {
  const p = projects.createProject("Notes test");
  assert.equal(projects.folderName("Notes"), "Notes project", "the old undated notes' folder name is not a project's to take");
  const home = projects.ensureHome();
  (await import("../src/notes.js")).ensurePagesFolder();
  assert.ok(pages.pageTree(home.id).some((n) => n.path === "Pages"), "a folder in Home's writing, as Daily is");
  const top = pages.createPage(home.id, "Pages", "Plan");
  pages.writePage(home.id, top.path, "the plan");
  pages.createPage(home.id, top.path, "Step");
  assert.ok(existsSync(join(home.folder, "Writing", "Pages", "Plan.md")), "in Home's Writing/Pages");
  // Pages itself stays: not renamed, moved or deleted.
  assert.throws(() => pages.movePage(home.id, "Pages", null, "Elsewhere"), /stays/);
  assert.throws(() => pages.deletePage(home.id, "Pages", { withChildren: true }), /stays/);
  assert.throws(() => pages.transferPage(home.id, "Pages", p.id, null, false), /stays/);
  // Copied into the project: both have it, the copy with its child.
  pages.transferPage(home.id, "Pages/Plan", p.id, null, true);
  assert.equal(pages.readPage(p.id, "Plan"), "the plan");
  assert.ok(pages.pagesBelow(p.id, "Plan").includes("Plan/Step"));
  assert.equal(pages.readPage(home.id, "Pages/Plan"), "the plan");
  // Moved back into Pages: a fresh name beside the original, and gone from the project.
  const back = pages.transferPage(p.id, "Plan", home.id, "Pages", false);
  assert.equal(back.title, "Plan 2");
  assert.ok(!existsSync(join(p.folder, "Writing", "Plan.md")));
  assert.ok(pages.pagesBelow(home.id, "Pages").includes("Pages/Plan 2"));
  // Daily notes: Home's alone, and going nowhere.
  assert.equal(pages.dailyEnabled(p.id), false);
  assert.equal(pages.dailyEnabled(home.id), true);
  pages.writePage(home.id, "Daily/2027-01-05", "a day");
  assert.throws(() => pages.transferPage(home.id, "Daily/2027-01-05", p.id, null, true), /daily note stays/);
});

test("a page goes with the pages beneath it when asked to, each kept in its versions", () => {
  const p = projects.createProject("Pages all");
  const top = pages.createPage(p.id, null, "Trip");
  const day = pages.createPage(p.id, top.path, "Day one");
  pages.createPage(p.id, day.path, "Morning");
  assert.deepEqual(pages.pagesBelow(p.id, top.path).sort(), ["Trip/Day one", "Trip/Day one/Morning"]);
  assert.throws(() => pages.deletePage(p.id, top.path), /beneath it/);
  pages.deletePage(p.id, top.path, { withChildren: true });
  assert.ok(!existsSync(join(p.folder, "Writing", "Trip.md")));
  assert.ok(!existsSync(join(p.folder, "Writing", "Trip")));
  assert.ok(pages.pageVersions(p.id, "Trip/Day one/Morning").length >= 1);
});

test("pages nest on disk as a file and a folder of its name, in Talaris's order", () => {
  const p = projects.createProject("Pages");
  pages.createPage(p.id, null, "Zebra");
  const camp = pages.createPage(p.id, null, "Camp rules");
  pages.createPage(p.id, camp.path, "Hourly rolls");
  assert.ok(existsSync(join(p.folder, "Writing", "Camp rules.md")));
  assert.ok(existsSync(join(p.folder, "Writing", "Camp rules", "Hourly rolls.md")));
  const tree = pages.pageTree(p.id);
  assert.deepEqual(tree.map((n) => n.title), ["Zebra", "Camp rules"], "made order, not alphabetical");
  assert.equal(tree[1]?.children[0]?.path, "Camp rules/Hourly rolls");
});

test("a page that arrives from outside is listed at the end, not ignored", () => {
  const p = projects.createProject("Outside");
  pages.createPage(p.id, null, "Mine");
  writeFileSync(join(p.folder, "Writing", "Synced in.md"), "hello");
  assert.deepEqual(pages.pageTree(p.id).map((n) => n.title), ["Mine", "Synced in"]);
});

test("moving a page takes its children, versions and order with it", () => {
  const p = projects.createProject("Moves");
  const a = pages.createPage(p.id, null, "A");
  pages.createPage(p.id, a.path, "A child");
  pages.writePage(p.id, "A", "text of A");
  const b = pages.createPage(p.id, null, "B");
  const moved = pages.movePage(p.id, "A", b.path, "Renamed");
  assert.equal(moved.path, "B/Renamed");
  assert.equal(pages.readPage(p.id, "B/Renamed"), "text of A");
  assert.ok(existsSync(join(p.folder, "Writing", "B", "Renamed", "A child.md")));
  assert.equal(pages.pageVersions(p.id, "B/Renamed").length, 1, "its versions came along");
  assert.throws(() => pages.movePage(p.id, "B", "B/Renamed"), /inside itself/);
});

test("daily notes are pages in Writing/Daily, on in Home, counted by month", () => {
  const home = projects.ensureHome();
  assert.equal(pages.dailyEnabled(home.id), true, "Home keeps daily notes by default");
  assert.equal(pages.dailyEnabled(projects.createProject("No dailies").id), false);
  pages.writePage(home.id, "Daily/2026-10-23", "Three words here");
  pages.writePage(home.id, "Daily/2026-10-24", "");
  pages.writePage(home.id, "Daily/2026-11-01", "Next month");
  assert.ok(existsSync(join(home.folder, "Writing", "Daily", "2026-10-23.md")));
  assert.deepEqual(pages.dailyMonth(home.id, "2026-10"), [{ date: "2026-10-23", words: 3 }], "an emptied day is not a note");
  assert.throws(() => pages.dailyMonth(home.id, "October"), projects.Conflict);
});

test("an export lands in the project's Exports folder, named and never overwriting", () => {
  const p = projects.createProject("Exporting");
  const one = projects.writeExport(p.id, "Camp / plan", "png", Buffer.from("x"));
  const two = projects.writeExport(p.id, "Camp / plan", "png", Buffer.from("y"));
  assert.equal(one, "Exports/Camp - plan.png");
  assert.equal(two, "Exports/Camp - plan 2.png");
  assert.equal(readFileSync(join(p.folder, "Exports", "Camp - plan.png"), "utf8"), "x");
  assert.throws(() => projects.writeExport(p.id, "x", "exe", Buffer.from("")), projects.Conflict);
});

test("page paths cannot leave Writing", () => {
  const p = projects.createProject("Escapes");
  assert.throws(() => pages.writePage(p.id, "../../etc/x", "no"), projects.Conflict);
  assert.throws(() => pages.writePage(p.id, ".hidden", "no"), projects.Conflict);
});

test("a burst of saves is one version; a pause starts the next; age thins them", () => {
  const dir = join(sandbox, "v");
  const t0 = new Date("2026-01-01T10:00:00Z");
  versions.saveVersion(dir, "one", "md", t0);
  versions.saveVersion(dir, "two", "md", new Date(t0.getTime() + 60_000));
  assert.equal(versions.listVersions(dir).length, 1, "within the burst, replaced");
  assert.equal(versions.readVersion(dir, versions.listVersions(dir)[0]!.name), "two");
  versions.saveVersion(dir, "three", "md", new Date(t0.getTime() + 10 * 60_000));
  assert.equal(versions.listVersions(dir).length, 2);
  versions.saveVersion(dir, "three", "md", new Date(t0.getTime() + 20 * 60_000));
  assert.equal(versions.listVersions(dir).length, 2, "unchanged content is not a version");
  // Two days later, both of those fell in the same hour: thinning keeps one.
  versions.thin(dir, new Date(t0.getTime() + 2 * 24 * 3_600_000));
  assert.equal(versions.listVersions(dir).length, 1);
});

test("restoring a canvas version is itself a save", () => {
  const p = projects.createProject("Restore");
  const top = canvases.createChild(p.id, null, "Top").canvas.id;
  canvases.renameCanvas(p.id, top, "First");
  const first = canvases.canvasVersions(p.id, top)[0]!.name;
  // Force a new version rather than a burst replacement by moving its stamp back.
  const dir = versions.versionDir(join(p.folder, ".talaris"), "canvas", top);
  const old = join(dir, first);
  const renamed = join(dir, "2020-01-01T00-00-00-000Z.json");
  writeFileSync(renamed, readFileSync(old)); rmSync(old);
  canvases.renameCanvas(p.id, top, "Second");
  canvases.restoreCanvas(p.id, top, "2020-01-01T00-00-00-000Z.json");
  assert.equal(canvases.readCanvas(p.id, top).title, "First");
});

test("the socket answers, with errors that say what was wrong", async () => {
  const health = await call("GET", "/health");
  assert.equal(health.status, 200);
  assert.equal(health.data.name, "talaris-core");
  const made = await call("POST", "/projects", { name: "Over the wire" });
  assert.equal(made.status, 200);
  const tree = await call("GET", `/projects/${made.data.id}/canvases`);
  assert.equal(tree.status, 200);
  const page = await call("POST", `/projects/${made.data.id}/pages`, { title: "Notes" });
  assert.equal(page.status, 200);
  const put = await call("PUT", `/projects/${made.data.id}/page?path=${encodeURIComponent("Notes")}`, "# Hi\n");
  assert.equal(put.status, 200);
  const got = await call("GET", `/projects/${made.data.id}/page?path=Notes`);
  assert.equal(got.data, "# Hi\n");
  assert.equal((await call("GET", "/projects/prj_nothing")).status, 404);
  assert.equal((await call("POST", "/projects", {})).status, 400);
  assert.deepEqual(tree.data.children, [], "a new project has no canvas");
  const madeCanvas = await call("POST", `/projects/${made.data.id}/canvases/root/children`, { title: "First" });
  assert.equal(madeCanvas.status, 200);
  assert.equal((await call("DELETE", `/projects/${made.data.id}/canvases/nothing`)).status, 404);
  assert.equal((await call("DELETE", `/projects/${made.data.id}/canvases/${madeCanvas.data.canvas.id}`)).status, 200);
  assert.ok(readdirSync(join(process.env.TALARIS_PROJECTS!, "Over the wire", "Writing")).includes("Notes.md"));
});

test("a second core refuses to take a live socket", async () => {
  await assert.rejects(listen(SOCKET), /another talaris-core/);
});

test("a path the core would read differently from how it is written is refused, not followed", async () => {
  for (const p of ["/files/../plugins/install", "/files/%2e%2e/vault", "/files/%2E%2E/vault", "/files/..%2fplugins", "/files/x%5c..%5cplugins"]) {
    const r = await call("POST", p, {});
    assert.equal(r.status, 400, p);
  }
  assert.equal((await call("GET", "/projects")).status, 200, "an ordinary path is answered");
});
