// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// newsstate.ts: the news read, muted and tracked — kept sealed, and the same on every machine whichever said it last.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

const sandbox = mkdtempSync(join(tmpdir(), "talaris-news-"));
process.env.TALARIS_DATA_DIR = join(sandbox, "data");
process.env.TALARIS_CONFIG_DIR = join(sandbox, "config");
process.env.TALARIS_STATE_DIR = join(sandbox, "state");
process.env.TALARIS_KEY = randomBytes(32).toString("base64");
after(() => rmSync(sandbox, { recursive: true, force: true }));

import type { Rec } from "../src/records.js";
const records = await import("../src/records.js");
const news = await import("../src/newsstate.js");
const sync = await import("../src/sync-apply.js");
records.setSyncing(true);

const now = Date.now(), secs = Math.floor(now / 1000);
const story = (id: string) => ({ id, title: "US strikes Cuba", summary: "", place: { name: "Cuba" }, links: [id] });
let c = 0;
const theirs = (of: string, set: Record<string, unknown>, ms = 0): Rec => ({ of, set, at: { t: Date.now() + ms, c: c++, m: "m_other" }, batch: "b" });
const today = `news:${new Date(now).toISOString().slice(0, 10)}`;

test("read, muted and tracked here; kept sealed; written out for the others", () => {
  news.sayNews({ read: { "https://a.test/1": secs - 60, "https://a.test/2": secs }, mute: ["BBC"], track: [story("https://a.test/1")] });
  const s = news.newsState();
  assert.deepEqual(Object.keys(s.links).sort(), ["https://a.test/1", "https://a.test/2"]);
  assert.equal(s.links["https://a.test/1"], secs - 60);
  assert.deepEqual([s.muted, s.tracked.map((t) => t.id)], [["BBC"], ["https://a.test/1"]]);
  assert.equal(readFileSync(join(sandbox, "data", "news.sealed")).includes("a.test"), false, "sealed");
  const n = records.ownLog().length;
  assert.ok(n >= 2);
  news.sayNews({ read: { "https://a.test/1": secs - 60 }, mute: ["BBC"] });
  assert.equal(records.ownLog().length, n, "said again, nothing new to write out");
});

test("what this machine writes, another applying it comes to the same", async () => {
  news.sayNews({ unread: ["https://a.test/2"], untrack: ["https://a.test/1"], unmute: ["BBC"] });
  const mine = news.newsState(), log = records.ownLog();
  // The other machine: a store of its own, given the log in any order.
  const { execFileSync } = await import("node:child_process");
  const run = (recs: Rec[]) => JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e",
    `const n = await import(${JSON.stringify(new URL("../src/newsstate.js", import.meta.url).href)}); for (const r of ${JSON.stringify(recs)}) n.applyNews(r); console.log(JSON.stringify(n.newsState()));`],
  { encoding: "utf8", env: { ...process.env, TALARIS_DATA_DIR: mkdtempSync(join(sandbox, "other-")) } }));
  for (const recs of [log, [...log].reverse(), records.compact(log)]) assert.deepEqual(run(recs), mine);
  assert.deepEqual(mine, { links: { "https://a.test/1": secs - 60 }, muted: [], tracked: [] });
});

test("another machine's: applied, the later winning, nothing written out again", () => {
  const n = records.ownLog().length;
  assert.equal(sync.known(theirs(today, {})), true);
  assert.equal(sync.apply(theirs(today, { "https://b.test/9": now }, 1000)), true);
  assert.equal(sync.apply(theirs("news:kept", { "mute/NPR": true, [`track/https://b.test/9`]: story("https://b.test/9") }, 1000)), true);
  assert.equal(sync.apply(theirs("news:kept", { "mute/NPR": false }, -60_000)), false, "said before that: it does not stand");
  const s = news.newsState();
  assert.ok(s.links["https://b.test/9"]);
  assert.deepEqual([s.muted, s.tracked.length], [["NPR"], 1]);
  assert.equal(records.ownLog().length, n);
});

test("old links are let go of, and go from the log; nonsense is refused", () => {
  const old = new Date(now - 9 * 86_400_000).toISOString().slice(0, 10);
  assert.equal(news.applyNews(theirs(`news:${old}`, { "https://old.test/": now })), false);
  assert.deepEqual(records.compact([theirs(`news:${old}`, { "https://old.test/": 1 })]), []);
  news.sayNews({ read: { "https://old.test/": secs - 9 * 86400 } });
  assert.equal(news.newsState().links["https://old.test/"], undefined);
  assert.throws(() => news.sayNews({ mute: "BBC" as never }), /mute is a list/);
  assert.throws(() => news.sayNews({ track: [{ id: "x" }] as never }), /track is stories/);
});
