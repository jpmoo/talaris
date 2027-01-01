// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// scraps.ts: pieces of a canvas kept under a name — sealed, one to a name, and the same on every machine.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

const sandbox = mkdtempSync(join(tmpdir(), "talaris-scraps-"));
process.env.TALARIS_DATA_DIR = join(sandbox, "data");
process.env.TALARIS_CONFIG_DIR = join(sandbox, "config");
process.env.TALARIS_STATE_DIR = join(sandbox, "state");
process.env.TALARIS_PROJECTS = join(sandbox, "Projects");
process.env.TALARIS_KEY = randomBytes(32).toString("base64");
after(() => rmSync(sandbox, { recursive: true, force: true }));

import type { Rec } from "../src/records.js";
const records = await import("../src/records.js");
const scraps = await import("../src/scraps.js");
const sync = await import("../src/sync-apply.js");
records.setSyncing(true);

const clip = (text: string) => ({ project: "prj_x", items: [{ id: "a", x: 0, y: 0, w: 9, h: 9, text, "talaris:script": "when clicked\nend\n" }], links: [], regions: [] });
const scrap = (name: string, text: string) => ({ name, project: "prj_x", canvas: "cv_x", clip: clip(text) });

test("saved, kept sealed, replaced by its name, renamed, deleted", () => {
  const made = scraps.saveScrap(scrap(" Counter ", "zebra"));
  assert.equal(made.name, "Counter");
  assert.equal(readFileSync(join(sandbox, "data", "scraps.sealed")).includes("zebra"), false, "sealed");
  const again = scraps.saveScrap(scrap("counter", "two"));
  assert.equal(again.id, made.id);
  assert.deepEqual(scraps.listScraps().map((s) => [s.name, (s.clip.items[0] as any).text, (s.clip.items[0] as any)["talaris:script"]]), [["counter", "two", "when clicked\nend\n"]]);
  const other = scraps.saveScrap(scrap("Clock", "t"));
  assert.throws(() => scraps.renameScrap(other.id, "COUNTER"), /already/);
  scraps.renameScrap(other.id, "Watch");
  assert.deepEqual(scraps.listScraps().map((s) => s.name), ["counter", "Watch"]);
  scraps.deleteScrap(other.id);
  assert.throws(() => scraps.deleteScrap(other.id), /no such scrap/);
  assert.equal(scraps.listScraps().length, 1);
  for (const bad of [{}, scrap(" ", "x"), { ...scrap("x", "x"), clip: { ...clip("x"), items: [] } }]) assert.throws(() => scraps.saveScrap(bad as any));
});

test("another machine's: the later stands, a deletion isn't undone by an older save", () => {
  const mine = scraps.listScraps()[0]!;
  let c = 0;
  const theirs = (id: string, is: unknown, t: number): Rec => ({ of: `scrap:${id}`, set: { scrap: is, t }, at: { t, c: c++, m: "m_other" }, batch: "b" });
  sync.apply(theirs(mine.id, scrap("Older", "x"), mine.saved - 5));
  assert.equal(scraps.listScraps()[0]!.name, "counter");
  sync.apply(theirs("sc_far", scrap("Far", "x"), mine.saved + 5));
  assert.deepEqual(scraps.listScraps().map((s) => s.name), ["counter", "Far"]);
  sync.apply(theirs(mine.id, null, mine.saved + 9));
  sync.apply(theirs(mine.id, scrap("Late", "x"), mine.saved + 7));
  assert.deepEqual(scraps.listScraps().map((s) => s.name), ["Far"]);
});

test("what is written out here, applied elsewhere, is the same", () => {
  const n = records.ownLog().length;
  const s = scraps.saveScrap(scrap("Sent", "x"));
  const rec = records.ownLog().slice(n)[0]!;
  assert.deepEqual([rec.of, (rec.set as any).scrap.name, (rec.set as any).t], [`scrap:${s.id}`, "Sent", s.saved]);
});
