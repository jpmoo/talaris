// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

const sandbox = mkdtempSync(join(tmpdir(), "talaris-feeds-"));
process.env.TALARIS_DATA_DIR = join(sandbox, "data");
process.env.TALARIS_PROJECTS = join(sandbox, "Projects");
process.env.TALARIS_CONFIG_DIR = join(sandbox, "config");
process.env.TALARIS_STATE_DIR = join(sandbox, "state");
process.env.TALARIS_KEY = randomBytes(32).toString("base64");

const feeds = await import("../src/calendar-feeds.js");
const view = await import("../src/calendar-view.js");
after(() => rmSync(sandbox, { recursive: true, force: true }));

test("a feed told, recolored and put away keeps its address", () => {
  assert.deepEqual(feeds.tell("bad id!", { url: "https://x/a.ics" }), { error: "No feed id" });
  assert.deepEqual(feeds.tell("f1", { url: "ftp://x" }), { error: "Not a feed's address" });
  const f = feeds.tell("f1", { url: "https://x/a.ics", name: "School", color: "#AABBCC" }) as { url: string; name: string; color?: string };
  assert.equal(f.color, "#aabbcc");
  feeds.tell("f1", { color: "#112233" });
  const gone = feeds.tell("f1", { gone: true }) as { url: string; name: string; color?: string };
  assert.equal(gone.url, "https://x/a.ics");
  assert.equal(gone.color, "#112233");
  assert.equal(gone.name, "School");
  assert.equal(feeds.feeds().f1!.gone, true);
});

test("another machine's word is kept only when newer", () => {
  feeds.applyFeed({ of: "feed:f2", set: { url: "https://y/b.ics", name: "B", at: "2026-01-02T00:00:00Z" } } as never);
  feeds.applyFeed({ of: "feed:f2", set: { url: "https://y/b.ics", name: "Older", at: "2026-01-01T00:00:00Z" } } as never);
  assert.equal(feeds.feeds().f2!.name, "B");
});

test("a calendar switched off is left out before a feed's copy gives way to it", () => {
  view.publish({ from: 0, to: 10_000, calendars: [{ id: "acct", name: "Work" }, { id: "feed:f1", name: "Work feed", feed: true }],
    items: [{ calendar: "acct", uid: "U1", title: "Staff", start: 100, end: 200 }, { calendar: "feed:f1", uid: "U1", title: "Staff", start: 100, end: 200 }] });
  const at = (off: string[]) => { const v = view.viewRange(0, 10_000, false, new Set(off)); return [v.calendars.map((c) => c.id), v.items.map((e) => e.calendar)]; };
  assert.deepEqual(at([]), [["acct", "feed:f1"], ["acct"]]);
  assert.deepEqual(at(["acct"]), [["feed:f1"], ["feed:f1"]]);
  assert.deepEqual(at(["acct", "feed:f1"]), [[], []]);
});

test("the shared view shows a meeting a feed and an account both have once, the account's", () => {
  view.publish({ from: 0, to: 10_000, calendars: [{ id: "acct", name: "Work" }, { id: "feed:f1", name: "Work feed", feed: true }],
    items: [
      { calendar: "acct", uid: "U1", title: "Observation", start: 100, end: 200, attendees: [{ email: "a@b.c" }] },
      { calendar: "feed:f1", uid: "U1", title: "Observation", start: 100, end: 200 },
      { calendar: "feed:f1", uid: "U2", title: "Only the feed", start: 300, end: 400 },
      { calendar: "acct", uid: "A9", title: "Principal Central Staff", start: 500, end: 600 },
      { calendar: "feed:f1", uid: "F9", title: "  principal  central staff ", start: 500, end: 600 },
    ] });
  const items = view.viewRange(0, 10_000).items;
  assert.deepEqual(items.map((e) => `${e.calendar}/${e.uid}`), ["acct/U1", "feed:f1/U2", "acct/A9"], "by UID and start, or by title and start");
});

test("sent twice with titles that differ only by “meeting”, at the same start and end, it is shown once", () => {
  view.publish({ from: 0, to: 10_000, calendars: [{ id: "acct", name: "Work" }, { id: "feed:f1", name: "Work feed", feed: true }],
    items: [
      { calendar: "acct", uid: "A1", title: "Elementary Admin", start: 100, end: 200 },
      { calendar: "feed:f1", uid: "F1", title: "Elementary Admin mtg ", start: 100, end: 200 },
      { calendar: "acct", uid: "A2", title: "HS Admin Mtg.", start: 300, end: 400 },
      { calendar: "feed:f1", uid: "F2", title: "HS Admin Meeting", start: 300, end: 400 },
      { calendar: "feed:f1", uid: "F3", title: "HS Admin", start: 300, end: 350 },
      { calendar: "acct", uid: "A4", title: "Meeting", start: 500, end: 600 },
      { calendar: "feed:f1", uid: "F4", title: "Mtg", start: 500, end: 600 },
      { calendar: "feed:f1", uid: "F5", title: "Curriculum Council Meeting", start: 500, end: 600 },
    ] });
  assert.deepEqual(view.viewRange(0, 10_000).items.map((e) => e.uid), ["A1", "A2", "F3", "A4", "F4", "F5"], "not one that ends at another time, nor one called only that");
});

test("an event hidden by hand: out of the view (Morgan, the review, effort), there when asked with the hidden; shown again", async () => {
  const hidden = await import("../src/hidden-events.js");
  view.publish({ from: 0, to: 10_000, calendars: [{ id: "acct", name: "Work" }, { id: "feed:f1", name: "Work feed", feed: true }],
    items: [
      { calendar: "acct", uid: "CS", title: "Central Staff Meeting", start: 4500, end: 9900 },
      { calendar: "feed:f1", uid: "CSF", title: "Central Staff Mtg", start: 3600, end: 10_800 },
      { calendar: "feed:f1", uid: "CSF", title: "Central Staff Mtg", start: 90_000, end: 97_200 },
    ] });
  assert.deepEqual(view.viewRange(0, 100_000).items.map((e) => e.uid), ["CS", "CSF", "CSF"], "a rule does not guess at the other times");
  assert.deepEqual(hidden.hideEvent({ key: "feed:f1/CSF@3600" }), { key: "feed:f1/CSF@3600", hidden: true });
  assert.deepEqual(view.viewRange(0, 100_000).items.map((e) => `${e.uid}@${e.start}`), ["CS@4500", "CSF@90000"], "that occurrence only");
  assert.equal(view.viewRange(0, 100_000, true).items.length, 3, "the calendar page asks with the hidden");
  assert.throws(() => hidden.hideEvent({ key: "nonsense" }), /key/);
  hidden.hideEvent({ key: "feed:f1/CSF@3600", hidden: false });
  assert.equal(view.viewRange(0, 100_000).items.length, 3, "shown again");
  assert.equal(hidden.applyHiddenEvent({ of: "hidev:acct/CS@4500", set: { hidden: true } } as never), true);
  assert.deepEqual(hidden.hiddenEvents(), ["acct/CS@4500"], "another machine's hiding kept");
});
