// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Musings of meetings (musings.ts): the one listened to, by Morgan's notes of it; and the next, with what to look at
// first. And something written before about what is being written now, by meaning.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

const sandbox = mkdtempSync(join(tmpdir(), "talaris-musings-meetings-"));
process.env.TALARIS_DATA_DIR = join(sandbox, "data");
process.env.TALARIS_PROJECTS = join(sandbox, "Projects");
process.env.TALARIS_CONFIG_DIR = join(sandbox, "config");
process.env.TALARIS_STATE_DIR = join(sandbox, "state");
process.env.TALARIS_KEY = randomBytes(32).toString("base64");
process.env.TALARIS_NO_NOTIFY = "1";
const sock = join(sandbox, "morgan.sock");
process.env.HEYMORGAN_SOCKET = sock;

const entities = await import("../src/entities.js");
const live = await import("../src/live.js");
const listen = await import("../src/listen.js");
const meaning = await import("../src/meaning.js");
const muse = await import("../src/musings.js");
const pages = await import("../src/pages.js");
const projects = await import("../src/projects.js");
const tasks = await import("../src/tasks.js");
const view = await import("../src/calendar-view.js");
(await import("../src/start.js")).startCore();

let points: string[] = [];
const morgan: Server = createServer((c) => {
  let got = "";
  c.on("data", (d) => {
    got += d;
    if (!got.includes("\n")) return;
    c.end(JSON.stringify(got.startsWith("meeting ") ? { ok: true, sections: [{ title: "Harbor", points }], remarks: [], covered: [] }
      : { ok: true, summary: "Slips.", outcome: "", decisions: [], todos: [], topics: [], notReached: [] }) + "\n");
  });
});
await new Promise<void>((ok) => morgan.listen(sock, ok));
after(() => { morgan.close(); rmSync(sandbox, { recursive: true, force: true }); });

const harbor = projects.createProject("Harbor grants");
projects.createProject("Boat rebuild");
type Choices = { kind: string; title: string; target: string }[];
let given: Choices = [], look = "", says = (_: Choices) => 0;
muse.setJudge(async (l, choices) => { given = choices; look = l.text; return { which: says(choices), why: "The grants came up" }; });

test("the meeting listened to: the project offered from its notes, never its words; filed there, and its draft with it", async () => {
  assert.deepEqual(await muse.meetingNow(), { made: false }, "none on");
  tasks.createTask({ title: "Harbor grants report" });
  const from = Date.now() - 120_000, { id } = live.startLive({ from });
  points = ["Harbor grants are out until May.", "Dana will ask the harbor office.", "The grants cover the ramp."];
  live.heardLive({ id, turns: [0, 30, 60].map((at) => ({ t: from / 1000 + at, channel: "mic", seconds: 28, text: `secret words at ${at}`, vector: null })) });
  for (let i = 0; i < 100 && !live.liveSoFar()?.points.length; i++) await new Promise((r) => setTimeout(r, 20));
  says = (c) => c.findIndex((x) => x.title === "Harbor grants") + 1;
  assert.deepEqual(await muse.meetingNow(), { made: true });
  assert.ok(look.includes("The grants cover the ramp") && !look.includes("secret"));
  assert.ok(given.every((c) => c.kind === "project"), "projects alone");
  assert.deepEqual(await muse.meetingNow(), { made: false }, "said once");
  const [m] = muse.musings();
  assert.deepEqual([m!.kind, m!.name, m!.title], ["meeting", "Harbor grants", "This meeting"]);
  await muse.answerMusing(m!.id, true);
  const card = tasks.taskProjects().find((p) => p.workspace === harbor.id)!.id;
  assert.deepEqual(live.liveSoFar()!.projects, [card]);
  const d = live.stopLive({ id }) as { id: string };
  let shown = listen.getListening(d.id);
  assert.deepEqual(shown.projects, [card]);
  for (let i = 0; i < 100 && shown.state === "distilling"; i++) { await new Promise((r) => setTimeout(r, 20)); shown = listen.getListening(d.id); }
  assert.deepEqual([shown.state, shown.projects], ["ready", [card]], "and still, once distilled");
});

test("the next meeting: last time's notes and open tasks with who is coming, once, and gone when it is under way", () => {
  const now = Date.now(), start = now + 9 * 60_000, DAY = 86_400_000;
  const dana = entities.createEntity({ role: "person", properties: { title: "Dana Reyes", emails: ["dana@school.org"] } } as never);
  const event = (uid: string, title: string, at: number, who = "dana@school.org") => ({ calendar: "acc", uid, title, start: at, end: at + 1_800_000, attendees: [{ email: "me@school.org", name: "Me" }, { email: who, name: "D" }] });
  view.publish({ from: now - 90 * DAY, to: now + DAY, calendars: [{ id: "acc", name: "School", account: "me@school.org", email: "me@school.org" }],
    items: [event("A", "Harbor check-in", start), event("B", "Harbor check-in", now - 7 * DAY), event("C", "Lunch", now + 2 * 60_000, "x@school.org"), event("D", "Later", now + 40 * 60_000)] } as never);
  assert.deepEqual(muse.comingUp(now), { made: false }, "nothing to look at");
  const had = entities.createEntity({ role: "event", properties: { title: "Harbor check-in" }, "talaris:sources": [{ kind: "eds-event", key: "acc/B" }],
    "talaris:meetings": [{ id: "met_1", day: "2026-01-02", at: now - 7 * DAY, project: "home", where: "Daily/2026-01-02" }] } as never);
  assert.ok(had.id);
  tasks.createTask({ title: `Ask [@Dana Reyes](talaris:${dana.id}) for the key` });
  assert.deepEqual(muse.comingUp(now), { made: true });
  assert.deepEqual(muse.comingUp(now), { made: false }, "once");
  const [m] = muse.musings(now);
  assert.deepEqual([m!.kind, m!.name], ["coming", "Harbor check-in"]);
  assert.match(m!.why, /^Last time's notes, \w+ \d+; 1 open task with Dana Reyes$/);
  assert.equal(muse.musings(start + 6 * 60_000).filter((x) => x.kind === "coming").length, 0);
});

test("written about before: by meaning, then by Morgan; not itself, and once a day", async () => {
  const home = projects.ensureHome().id;
  meaning.setEmbedder(async (_s, texts) => texts.map((t) => Float32Array.from(/slip/i.test(t) ? [1, 0] : [0, 1])));
  const { writeFileSync, mkdirSync } = await import("node:fs");
  mkdirSync(process.env.TALARIS_CONFIG_DIR!, { recursive: true });
  writeFileSync(join(process.env.TALARIS_CONFIG_DIR!, "config.json"), JSON.stringify({ meaning: { on: true, url: "http://model.test", model: "nomic-embed-text" } }));
  const old = pages.createPage(harbor.id, null, "Slip fees last year"), now = pages.createPage(home, null, "What to charge");
  pages.writePage(harbor.id, old.path, "We settled the slip fees at four hundred, after looking at two other harbors.");
  const words = "The slip fees for next season want settling before the owners meet, and I would like them to stay close to what they were, with something off for the small boats if we can.";
  pages.writePage(home, now.path, words);
  await meaning.reindex();
  const asked: Record<string, unknown>[] = [];
  muse.setNotice(async (a) => { asked.push(a); return { which: 1, why: "What was settled then" }; });
  says = () => 0;
  const m = await muse.lookAt({ doc: `page:${home}/${now.path}`, app: "Notes", also: ["earlier"] });
  assert.deepEqual((asked[0]!.earlier as { title: string }[]).map((x) => x.title), ["Slip fees last year"]);
  assert.deepEqual([m?.kind, m?.name, m?.open], ["earlier", "Slip fees last year", { do: "open", kind: "page", project: harbor.id, where: old.path }]);
  pages.writePage(home, now.path, `${words} Soon.`);
  assert.equal(await muse.lookAt({ doc: `page:${home}/${now.path}`, app: "Notes", also: ["earlier"] }), null);
});
