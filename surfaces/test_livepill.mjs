// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Which one thing the bar's live pill shows, and when it looks again (ui/livepill.js).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const P = vm.runInNewContext(`${readFileSync(new URL("./ui/livepill.js", import.meta.url), "utf8")};LivePill`);
const now = 1_800_000_000_000, MIN = 60000;
const event = (mins, more = {}) => ({ title: "Budget review", start: now + mins * MIN, end: now + (mins + 60) * MIN, ...more });
const pick = (x) => P.pick({ now, ...x });

test("nothing on: the date, and no waking", () => {
  const p = pick({});
  assert.equal(p.kind, ""); assert.equal(p.next, 0);
});
test("an event is said from fifteen minutes before, and woken for till then", () => {
  const far = pick({ live: { events: [event(40)] } });
  assert.equal(far.kind, ""); assert.equal(far.next, 25 * MIN);
  const near = pick({ live: { events: [event(12)] } });
  assert.equal(near.text, "12 min\u2002Budget review"); assert.ok(near.next > 0 && near.next <= MIN);
  assert.equal(pick({ live: { events: [event(-1)] } }).text, "Now\u2002Budget review");
  assert.equal(pick({ live: { events: [event(-6)] } }).kind, "");
});
test("not an all-day event, nor one declined", () => {
  assert.equal(pick({ live: { events: [event(5, { allDay: true }), event(5, { declined: true })] } }).kind, "");
});
test("a shared screen is not told what", () => {
  assert.equal(pick({ live: { private: true, events: [event(3)] } }).text, "3 min\u2002Meeting");
  assert.ok(!pick({ live: { private: true }, timers: [{ at: now + 5 * MIN, text: "Call the doctor" }] }).text.includes("doctor"));
});
test("listening goes ahead of an event still off, and gives way to one about to start, its dot kept", () => {
  const listening = { up: true, since: now - 842000 };
  const a = pick({ listening, live: { events: [event(12)] } });
  assert.equal(a.kind, "listening"); assert.equal(a.text, "14:02"); assert.equal(a.next, 1000);
  const b = pick({ listening, live: { events: [event(4)] } });
  assert.equal(b.kind, "event"); assert.equal(b.hearing, true);
  assert.equal(pick({ listening: { up: true, paused: true } }).hearing, false);
});
test("a level, then a code, ahead of everything", () => {
  const live = { level: { kind: "volume", level: 60 }, code: { code: "482913" }, events: [event(1)] };
  assert.equal(pick({ live }).kind, "level");
  assert.equal(pick({ live: { ...live, level: null } }).text, "482913");
});
test("a timer within the hour, a reminder within ten minutes", () => {
  assert.equal(pick({ timers: [{ at: now + 200000 }] }).text, "3:20");
  assert.equal(pick({ timers: [{ at: now + 30 * MIN, text: "Leave" }] }).kind, "");
  assert.equal(pick({ timers: [{ at: now + 30 * MIN, text: "Leave" }] }).next, 20 * MIN);
  assert.equal(pick({ timers: [{ at: now - 5 }] }).kind, "");
});
test("where a meeting is joined", () => {
  assert.equal(P.joinUrl("Room 4\nhttps://us02web.zoom.us/j/123?pwd=x more"), "https://us02web.zoom.us/j/123?pwd=x");
  assert.equal(P.joinUrl("https://meet.google.com/abc-defg-hij"), "https://meet.google.com/abc-defg-hij");
  assert.equal(P.joinUrl("https://example.com/zoom.us/j/1 https://zoom.us.evil.test/j/1"), "");
});
test("a musing is said last of all, by its title and what it is in, and not by name on a shared screen", () => {
  const muse = { id: "m1", kind: "task", name: "Draft the narrative", title: "Document1", app: "WordCraft" };
  assert.equal(pick({ live: { muse } }).text, "“Document1” in WordCraft looks like Draft the narrative");
  assert.equal(pick({ live: { muse: { ...muse, kind: "project" } } }).text, "“Document1” in WordCraft looks like part of Draft the narrative");
  const said = (more) => pick({ live: { muse: { ...muse, ...more } } }).text;
  assert.equal(said({ title: "Artisan", app: "Artisan", name: "Roast coffee" }), "Artisan looks like Roast coffee");
  assert.equal(said({ kind: "finished" }), "Looks finished: Draft the narrative");
  assert.equal(said({ kind: "promise", name: "Send Dana the lease", due: "2027-01-08" }), "You said you would: Send Dana the lease (by Fri, Jan 8)");
  assert.equal(said({ kind: "earlier" }), "“Document1” in WordCraft is like something you wrote before: Draft the narrative");
  assert.equal(said({ kind: "belongs" }), "“Document1” in WordCraft looks like part of Draft the narrative");
  assert.equal(said({ kind: "meeting", name: "Harbor" }), "This meeting seems to be about Harbor");
  assert.equal(said({ kind: "coming", name: "Staff", why: "Last time's notes, Dec 23" }), "Before Staff: Last time's notes, Dec 23");
  assert.ok(!JSON.stringify(pick({ live: { muse, private: true } })).includes("narrative"));
  assert.equal(pick({ live: { muse, pin: { id: "t1", title: "x" } } }).kind, "pin");
});
test("a task just pinned is said last of all, and not by name on a shared screen", () => {
  const pin = { id: "t1", title: "Draft the narrative" };
  assert.equal(pick({ live: { pin } }).text, "Draft the narrative");
  assert.equal(pick({ live: { pin } }).kind, "pin");
  assert.equal(pick({ live: { pin, private: true } }).text, "Task pinned");
  assert.equal(pick({ live: { pin, events: [event(5)] } }).kind, "event");
  assert.equal(pick({ live: { pin }, listening: { up: true, since: now } }).kind, "listening");
});

test("the date's badge: pinned and unanswered musings of today, or the musings alone", () => {
  const page = readFileSync(new URL("./ui/bar.js", import.meta.url), "utf8"), a = page.indexOf("function drawPinned("), src = page.slice(a, page.indexOf("\n}\n", a) + 2);
  const now = new Date(2026, 11, 30, 12), at = (d) => +new Date(2026, 11, d, 9);
  const counted = (look) => {
    const dot = {}, c = { classList: { toggle() {} }, dataset: {}, querySelector: () => dot };
    vm.runInNewContext(`${src};drawPinned(now)`, { now, Date, $: () => c, Kit: { sameDay: (x, y) => x.toDateString() === y.toDateString() },
      state: { look: { todayBadge: "count", ...look }, live: { on: true, pins: [{ at: at(30) }, { at: at(30) }], musings: [at(30), at(29)] } } });
    return dot.textContent;
  };
  assert.deepEqual([counted({}), counted({ todayCounts: "new" }), counted({ todayBadge: "dot" })], ["3", "1", ""]);
});
