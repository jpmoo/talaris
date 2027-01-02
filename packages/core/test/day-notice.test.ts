// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

const sandbox = mkdtempSync(join(tmpdir(), "talaris-day-"));
process.env.TALARIS_DATA_DIR = join(sandbox, "data");
process.env.TALARIS_PROJECTS = join(sandbox, "Projects");
process.env.TALARIS_CONFIG_DIR = join(sandbox, "config");
process.env.TALARIS_STATE_DIR = join(sandbox, "state");
process.env.TALARIS_KEY = randomBytes(32).toString("base64");
process.env.TALARIS_NO_NOTIFY = "1";
const sock = join(sandbox, "morgan.sock");
process.env.HEYMORGAN_SOCKET = sock;

const fitness = await import("../src/fitness.js");
const gut = await import("../src/gut.js");
const muse = await import("../src/musings.js");
const day = await import("../src/day-notice.js");
const tasks = await import("../src/tasks.js");
const view = await import("../src/calendar-view.js");
(await import("../src/start.js")).startCore();

const asked: { op: string; facts: string[]; said: string[] }[] = [];
let answer: Record<string, unknown> = { ok: true, say: "", name: "" };
const morgan = createServer((c) => {
  let got = "";
  c.on("data", (d) => { got += d; if (!got.includes("\n")) return; if (got.startsWith("notice ")) asked.push(JSON.parse(got.slice(7))); c.end(JSON.stringify(answer) + "\n"); });
});
await new Promise<void>((ok) => morgan.listen(sock, ok));
after(() => { morgan.close(); rmSync(sandbox, { recursive: true, force: true }); });

const at = (d: number, h: number, m = 0) => new Date(2027, 0, d, h, m).getTime(), iso = (d: number) => `2027-01-${String(d).padStart(2, "0")}`;

test("your day, laid side by side for Morgan to judge: once something has changed and been let be, and never a name", async () => {
  assert.deepEqual(day.dayFacts(at(20, 8)), [], "nothing known: nothing to say of a calendar alone");
  for (let d = 1; d < 20; d++) fitness.keepDay(iso(d), { asleep: 420 + (d % 3) * 10, steps: 6000, restingHeartRate: 60 });
  fitness.keepDay(iso(20), { asleep: 300, restingHeartRate: 60 });
  const meeting = (h: number) => ({ calendar: "a", uid: `m${h}`, title: `Secret ${h}`, start: at(20, h), end: at(20, h + 1) });
  view.publish({ from: at(1, 0), to: at(25, 0), calendars: [{ id: "a", name: "Work" }], items: [9, 10, 11, 13, 14, 15].map(meeting) } as never);
  tasks.createTask({ title: "Hidden thing", due: iso(20) });
  gut.setGut(iso(20), { effort: 1 });
  assert.deepEqual(await day.dayNotice(at(20, 8)), { made: false }, "first let be");
  assert.equal(asked.length, 0);
  answer = { ok: true, say: "You called today light, but there are six things on it.", name: "Light day, full calendar" };
  assert.deepEqual(await day.dayNotice(at(20, 8, 1)), { made: true });
  const facts = asked[0]!.facts.join("\n");
  assert.match(facts, /Asleep last night: 5 h; usually 7\.2 h \(2\.2 h below usual, the lowest in 20 days\)/);
  assert.match(facts, /Resting heart rate: 60 bpm; usually 60 bpm \(about usual\)/);
  assert.match(facts, /gut check, the user said: effort: light \(1 of 5\)/);
  assert.match(facts, /6 events, 6 h busy in the working day, which would make it heavy/);
  assert.match(facts, /Tasks: \d+ due today/);
  assert.ok(!/Secret|Hidden/.test(facts));
  assert.deepEqual(await day.dayNotice(at(20, 8, 2)), { made: false });
  assert.equal(asked.length, 1, "nothing has changed");
  const [m] = muse.musings(at(20, 9));
  assert.deepEqual([m!.kind, m!.name, m!.why], ["day", "Light day, full calendar", "You called today light, but there are six things on it."]);
  // Looked at again when more is said, and told what was said before; nothing said, nothing made.
  gut.setGut(iso(20), { mood: 1 });
  answer = { ok: true, say: "", name: "" };
  await day.dayNotice(at(20, 9));
  assert.deepEqual(await day.dayNotice(at(20, 9, 1)), { made: false });
  assert.match(asked[1]!.said[0]!, /^today: You called today light/);
  assert.equal(muse.musings(at(20, 9, 2)).length, 1);
});

test("the gut check still to do: only for one who keeps it, once, and gone when it is said", () => {
  assert.deepEqual(day.gutReminder(at(20, 18)), { made: false }, "not kept");
  for (const d of [15, 16, 17]) gut.setGut(iso(d), { outcome: 1, energy: 3 });
  assert.deepEqual([day.gutReminder(at(18, 9)), day.gutReminder(at(18, 11)), day.gutReminder(at(18, 12))], [{ made: false }, { made: true }, { made: false }]);
  assert.deepEqual([day.gutReminder(at(18, 18)), day.gutReminder(at(18, 19))], [{ made: true }, { made: false }]);
  const shown = () => muse.musings(at(18, 19)).filter((m) => m.kind === "gut").map((m) => m.target);
  assert.deepEqual(shown(), ["outcome"]);
  gut.setGut(iso(18), { outcome: 0 });
  assert.deepEqual(shown(), []);
});
