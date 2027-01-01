// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
// How the canvas's document is written (api.ts): `pnpm --filter @talaris/canvas test`. Against a core that refuses a
// write holding an old count, as the real one does ("stale"), so a write that skipped the queue shows as a reload.

import type {} from "./api.ts";
import type { CanvasDocument } from "./document.ts";
import type {} from "./merge.ts";
import type {} from "./protocol.ts";

let failed = 0;
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok" : "NOT OK"} - ${name}${ok ? "" : `: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`}`);
}

// The drawer round the frame, and its core: it keeps the document, and refuses a write holding an old count.
let rev = 1;
let stored: CanvasDocument = { items: [], links: [], regions: [], "talaris:rev": 1 };
const puts: CanvasDocument[] = [];
let reloads = 0;
/** What the core refuses for its own reasons (as it refuses taking a child canvas's card away), by item id. */
let refuseWithout: string | null = null;
const core = async (method: string, _path: string, body?: unknown) => {
  if (method === "GET") return structuredClone(stored);
  if (method !== "PUT") return {};
  const doc = body as CanvasDocument & { "talaris:rev"?: number };
  if (doc["talaris:rev"] !== rev) throw new Error("stale: changed since it was read");
  if (refuseWithout && !doc.items.some((i) => i.id === refuseWithout)) throw new Error("this would take the card off the canvas");
  rev++;
  puts.push(structuredClone(doc));
  stored = { ...structuredClone(doc), "talaris:rev": rev };
  return structuredClone(stored);
};
/** Another's change to the canvas (Morgan's, through the MCP): written straight to the core. */
const elsewhere = (change: (d: CanvasDocument) => void) => {
  change(stored);
  rev++;
  stored["talaris:rev"] = rev;
};
/** What the canvas said to the drawer round it. */
const said: { talaris: string; text?: string }[] = [];
const g = globalThis as Record<string, unknown>;
g.window = globalThis;
g.parent = { talarisCore: core, postMessage: (m: { talaris: string; text?: string }) => said.push(m) };
g.location = { search: "?project=p&canvas=c", reload: () => { reloads++; } };
g.addEventListener = () => {};

const where = "./api.mjs"; // compiled beside this (test.mjs), after the globals it reads on loading
const api = await import(where);
const ink = (id: string) => ({ id, kind: "ink", x: 0, y: 0, w: 1, h: 1, points: [] });
const ids = () => (api.document_() as CanvasDocument).items.map((i: { id: string }) => i.id);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// The document is a store (useSyncExternalStore): told of every change, a new object for each, the same between.
let told = 0;
const unsubscribe = api.subscribe(() => { told++; });
api.hold({ items: [], links: [], regions: [], "talaris:rev": 1 });
check("holding a document tells its readers", told, 1);
const seen = api.document_();
check("and reading it twice gives the same object", api.document_() === seen, true);
const readingAtStart = api.reading();

// An edit made in place and committed: written at once, through the queue, its count kept.
(api.document_() as CanvasDocument).items.push(ink("a") as never);
await api.commit();
check("a commit is written once", puts.length, 1);
check("and the count the core gave it is kept", (api.document_() as Record<string, unknown>)["talaris:rev"], 2);

// The next ordinary save is not refused as stale (it was, when a commit wrote straight past the queue).
api.changeInk([ink("b")], []);
await api.flush();
check("the save after a commit is taken", puts.length, 2);
check("nothing reloads", reloads, 0);

// A commit is a step to undo, like any save.
api.undo();
await wait(10);
await api.flush();
check("undo takes the last save away", ids(), ["a"]);
api.undo();
await wait(10);
await api.flush();
check("and then the commit", ids(), []);
api.redo();
await wait(10);
check("redo puts the commit back", ids(), ["a"]);

// A burst of edits is one write and one step.
const before = puts.length;
api.changeInk([ink("c")], []);
api.changeInk([ink("d")], []);
api.changeInk([ink("e")], []);
await api.flush();
check("a burst is one write", puts.length - before, 1);
api.undo();
await wait(10);
check("and one step to undo", ids(), ["a"]);
check("still nothing reloads", reloads, 0);

// Every edit tells the readers and gives a new object; a write's count coming back does neither.
told = 0;
const was = api.document_();
api.changeInk([ink("x")], []);
check("an edit tells the readers", told, 1);
check("with a new object", api.document_() !== was, true);
const after = api.document_();
await api.flush();
check("its write coming back tells no one", told, 1);
check("and leaves the object as it was", api.document_() === after, true);
check("though its count is kept", (api.document_() as Record<string, unknown>)["talaris:rev"], rev);
const readingBefore = api.reading();
api.undo();
await wait(10);
check("undo tells the readers", told, 2);
check("and is a new reading: what was drawn over the document is about the one before", api.reading(), readingBefore + 1);
check("which was not so before it", readingBefore > readingAtStart, true);
api.redo();
await wait(10);
api.undo();
await wait(10);
await api.flush();

// Edits with short pauses between them — typing — are one step; a second's quiet ends it.
api.changeInk([ink("f")], []);
await wait(400);
api.changeInk([ink("g")], []);
await wait(400);
api.changeInk([ink("h")], []);
await wait(1200);
api.changeInk([ink("i")], []);
await wait(1200);
api.undo();
await wait(10);
check("an edit after a second's quiet is a step of its own", ids(), ["a", "f", "g", "h"]);
api.undo();
await wait(10);
check("and the edits close together are one", ids(), ["a"]);

// A save that changes nothing is not a step: undo goes straight past it to the last real change.
api.changeInk([ink("j")], []);
await wait(1200);
api.changeInk([], []);
await wait(1200);
api.undo();
await wait(10);
check("undo after a save that changed nothing takes back the change", ids(), ["a"]);
check("and nothing reloads", reloads, 0);

// Changed elsewhere while an edit waited: the newer document taken, the edit laid over it and written — no reload.
api.changeInk([ink("mine")], []);
elsewhere((d) => d.items.push(ink("theirs") as never));
await api.flush();
await api.flush();
check("a stale save takes the newer document and keeps the edit", ids(), ["a", "theirs", "mine"]);
check("and writes them both", stored.items.map((i) => i.id), ["a", "theirs", "mine"]);
check("and the page is not reloaded", reloads, 0);
check("and the drawer is told", said[said.length - 1]?.text, "Changed elsewhere meanwhile: your changes are on the newer canvas");
api.undo();
await wait(10);
await api.flush();
check("undo then takes back what was done here, and leaves what was done elsewhere", ids(), ["a", "theirs"]);
check("which is written", stored.items.map((i) => i.id), ["a", "theirs"]);

// Changed elsewhere with nothing of this page's waiting: the newer document, and said so.
elsewhere((d) => d.items.push(ink("more") as never));
api.changeInk([], ["theirs"]);
elsewhere((d) => { d.items = d.items.filter((i) => i.id !== "more"); });
await api.flush();
await api.flush();
check("a change made here that meets one made there gives way", ids(), ["a"]);

// Refused for what it says: what the core kept is shown again, and the reason is said.
refuseWithout = "a";
api.changeInk([], ["a"]);
check("an edit the core will refuse is shown at first", ids(), []);
await api.flush();
await api.flush();
check("and taken back when it is refused", ids(), ["a"]);
check("the core's reason said", said[said.length - 1]?.text, "this would take the card off the canvas");
check("and still no reload", reloads, 0);
refuseWithout = null;

unsubscribe();
told = 0;
api.changeInk([ink("k")], []);
check("a reader that has stopped listening is not told", told, 0);
await api.flush();

// A shape taken off is Rounded, which the document says by saying nothing; a note that doesn't mention one keeps it.
api.hold({ items: [{ id: "sq", x: 0, y: 0, w: 9, h: 9, shape: "rectangle" }], links: [], regions: [], "talaris:rev": rev } as never);
const shapeNow = () => (api.document_() as CanvasDocument).items[0]!.shape;
const note = (shape: object) => api.api.patch("/collections/c", { canvas_notes: [{ id: "n:sq", x: 0, y: 0, w: 9, h: 9, ...shape }] });
await note({});
check("a note that doesn't say its shape keeps it", shapeNow(), "rectangle");
await note({ shape: null });
check("Rounded chosen for a square rounds it", shapeNow(), undefined);

(globalThis as unknown as { process: { exit(code: number): void } }).process.exit(failed ? 1 : 0);
