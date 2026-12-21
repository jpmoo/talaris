// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// live.ts: a meeting kept as it is listened to — sealed, through a restart, its words never told — its voices named as
// it goes, its notes into the daily note.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

const sandbox = mkdtempSync(join(tmpdir(), "talaris-live-"));
process.env.TALARIS_DATA_DIR = join(sandbox, "data");
process.env.TALARIS_PROJECTS = join(sandbox, "Projects");
process.env.TALARIS_CONFIG_DIR = join(sandbox, "config");
process.env.TALARIS_STATE_DIR = join(sandbox, "state");
process.env.TALARIS_KEY = randomBytes(32).toString("base64");
process.env.TALARIS_NO_NOTIFY = "1";
const sock = join(sandbox, "morgan.sock");
process.env.HEYMORGAN_SOCKET = sock;

const entities = await import("../src/entities.js");
const listen = await import("../src/listen.js");
const live = await import("../src/live.js");
const pages = await import("../src/pages.js");
const threads = await import("../src/threads.js");
const view = await import("../src/calendar-view.js");

// What Morgan says of the agenda, read once the meeting is stopped: the items it did not hear.
let notReached: string[] = [];
const asked: { notes?: string; lines: { who: string; text: string }[]; about?: { invited: string[] } }[] = [];
// Morgan beside the meeting (`meeting`, 1.21): what it was asked, and what it says.
const during: { op: string; lines: { who: string; text: string }[]; question?: string; sections?: unknown[] }[] = [];
let duringReply = (q: { op: string; id?: string }): Record<string, unknown> => (q.op === "keep" ? { ok: true, id: q.id } : q.op === "ask" ? { ok: true, answer: "Tina has it." }
  : { ok: true, sections: [{ title: "Buses", points: ["Tina will look into the routes."] }], remarks: [{ kind: "hanging", text: "No one has the lunch order." }], covered: [] });
const morgan: Server = createServer((c) => {
  let got = "";
  c.on("data", (d) => {
    got += d;
    if (!got.includes("\n")) return;
    if (got.startsWith("meeting ")) { const q = JSON.parse(got.slice(8)); during.push(q); c.end(JSON.stringify(duringReply(q)) + "\n"); return; }
    asked.push(JSON.parse(got.slice(got.indexOf(" ") + 1)));
    c.end(JSON.stringify({ ok: true, summary: "Buses.", outcome: "", decisions: [], todos: [], topics: [], notReached }) + "\n");
  });
});
await new Promise<void>((ok) => morgan.listen(sock, ok));
after(() => { morgan.close(); rmSync(sandbox, { recursive: true, force: true }); });

let seed = 3;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 - 0.5; };
const person = () => Array.from({ length: 128 }, rand);
const from = new Date(2027, 2, 3, 8, 45).getTime(), s = from / 1000;
const say = (p: number[], at: number, seconds: number, text = `secret words at ${at}`) => ({ t: s + at, channel: "mic", seconds, text, vector: p.map((x) => x + rand() * 0.5) });
type Told = { on: true; id: string; expected: number; agenda: string[]; people: { id: string; name: string; here: boolean | null }[]; voices: { n: number; person: string; name: string; seconds: number; last: number; settled: boolean }[]; notes: string; paused: boolean };
const told = async () => (await live.getLive()) as unknown as Told;
const settled = async (id: string) => { for (let i = 0; i < 100; i++) { const d = listen.getListening(id); if (d.state !== "distilling") return d; await new Promise((r) => setTimeout(r, 20)); } throw new Error("never distilled"); };

const tina = entities.createEntity({ role: "person", properties: { title: "Ponce, Tina", emails: ["tina@school.org"] } } as never);
const matt = entities.createEntity({ role: "person", properties: { title: "Matt Sams", emails: ["matt@school.org"] } } as never);
view.publish({ from: from - 3_600_000, to: from + 7_200_000, calendars: [{ id: "acc", name: "School", account: "me@school.org", email: "me@school.org" }],
  items: [{ calendar: "acc", uid: "X", title: "Central Staff", start: from, end: from + 3_600_000, notes: "Agenda:\n1. PT Council\n2. Budget",
    attendees: [{ email: "me@school.org", name: "Me", answer: "accepted" }, { email: "tina@school.org", name: "T", answer: "waiting" }, { email: "matt@school.org", name: "M", answer: "waiting" }] }] } as never);

test("heard and kept sealed, through a restart; the voices told by number and time, never the words", async () => {
  const [a, b] = [person(), person()];
  const { id } = live.startLive({ from });
  live.heardLive({ id, turns: [say(a!, 0, 12), say(b!, 12, 8), say(a!, 20, 9)] });
  const again = say(a!, 40, 6);
  live.heardLive({ id, turns: [again] });
  assert.equal(live.heardLive({ id, turns: [again] }).turns, 4, "sent twice, kept once");
  const on = await told();
  assert.deepEqual(on.voices.map((v) => [v.n, v.seconds]), [[1, 27], [2, 8]]);
  assert.equal(on.voices[0]!.last, Math.round((s + 46) * 1000));
  assert.deepEqual(on.agenda, ["PT Council", "Budget"]);
  assert.equal(on.expected, 3);
  assert.equal(JSON.stringify(on).includes("secret words"), false, "never told");
  const file = join(sandbox, "data", "listenings", "live", "said");
  assert.equal(readFileSync(file).includes(Buffer.from("secret words")), false, "sealed");
  // As after a restart, the last line cut short: a fresh reading of the same files.
  writeFileSync(file, `${readFileSync(file, "utf8")}AAAA`);
  const fresh = await import(`../src/live.js?again=${Date.now()}`) as typeof live;
  assert.equal((fresh.liveBrief() as { turns: number }).turns, 4);
  live.discardLive({ id });
  assert.equal(existsSync(file), false);
  assert.deepEqual(await live.getLive(), { on: false });
});

test("named as it goes: the voice holds to who you said, one not there is not expected, and the notes reach the daily note as written", async () => {
  const [a, b, c] = [person(), person(), person()];
  const { id } = live.startLive({ from });
  live.heardLive({ id, turns: [say(a!, 0, 12), say(b!, 12, 8), say(a!, 20, 9)] });
  let on = await told();
  const two = on.voices.find((v) => v.seconds === 8)!;
  live.editLive({ id, voice: { n: two.n, person: tina.id }, here: { [matt.id]: false, "new:Soraya Vale": true } });
  on = await told();
  assert.equal(on.voices.find((v) => v.n === two.n)!.name, "Tina Ponce");
  assert.deepEqual(on.people.map((p) => [p.name, p.here]), [["Tina Ponce", true], ["Matt Sams", false], ["Soraya Vale", true]]);
  assert.equal(on.expected, 3, "one fewer and one more");
  // More is heard: the voice keeps its name and number, and a new one has its own.
  live.heardLive({ id, turns: [say(b!, 60, 20), say(c!, 80, 15), say(b!, 95, 11)] });
  for (let i = 0; i < 50 && (on = await told()).voices.length < 3; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(on.voices.find((v) => v.name === "Tina Ponce")!.n, two.n);
  assert.equal(on.voices.find((v) => v.name === "Tina Ponce")!.seconds, 39);
  assert.equal(on.voices.length, 3);
  // Taken back, and said to be no one known.
  const third = on.voices.find((v) => v.seconds === 15)!;
  live.editLive({ id, voice: { n: third.n, person: "" } });
  assert.equal((await told()).voices.find((v) => v.n === third.n)!.settled, true);
  live.editLive({ id, notes: "## Buses\n- Ask @Tina\n", times: [1, 2, 0] });
  live.pauseLive({ id, on: true, at: from + 90_000 });
  live.pauseLive({ id, on: false, at: from + 95_000 });
  live.pauseLive({ id, on: true, at: from + 120_000 });
  assert.equal((await told()).paused, true);
  live.pauseLive({ id, on: false, at: from + 180_000 });
  const made = live.stopLive({ id, to: from + 300_000 });
  assert.deepEqual(await live.getLive(), { on: false });
  // The last of the notes, saved as it stopped.
  live.editLive({ id, notes: "## Buses\n- Ask @Tina about March\n" });
  const d = await settled(made.id);
  assert.deepEqual(d.parts, [{ from, to: from + 120_000 }, { from: from + 180_000, to: from + 300_000 }]);
  assert.equal(d.speakers.find((x) => x.person === tina.id)!.seconds, 39);
  assert.equal(d.speakers.find((x) => x.seconds === 15)!.person, "");
  assert.match(asked.at(-1)!.notes!, /Ask @Tina/);
  assert.deepEqual(asked.at(-1)!.about!.invited.sort(), ["Soraya Vale", "Tina Ponce"]);
  assert.equal(asked.at(-1)!.lines.filter((l) => l.who === "Tina Ponce").length, 3);
  during.length = 0;
  const r = listen.approveListening(d.id);
  const note = pages.readPage(threads.homeId(), `Daily/${r.day}`);
  assert.match(note, /With .*\[@Soraya Vale\]/, "there, though not heard by name");
  // Morgan keeps it too (1.25): by the section's id, the event's title, who was there by name, what it came to, no links.
  for (let i = 0; i < 100 && !during.some((q) => q.op === "keep"); i++) await new Promise((res) => setTimeout(res, 20));
  const kept = during.find((q) => q.op === "keep") as unknown as { id: string; title: string; people: string[]; text: string; at: number };
  assert.equal(kept.id, r.meeting);
  assert.equal(kept.title, "Central Staff");
  assert.equal(kept.at, from);
  assert.deepEqual(kept.people.sort(), ["Soraya Vale", "Tina Ponce"]);
  assert.match(kept.text, /^Buses\./);
  assert.ok(!kept.text.includes("talaris:"), kept.text);
  // Morgan not taking it: held, and sent again later.
  const was = duringReply;
  duringReply = (q) => (q.op === "keep" ? { ok: false, error: "Morgan's memory is held" } : was(q));
  await listen.tellMorgan({ op: "keep", id: "met-held", at: from, title: "Held", people: [], text: "Kept later." });
  const heldDir = join(sandbox, "data", "listenings", "for-morgan");
  assert.equal(existsSync(join(heldDir, "met-held.sealed")), true);
  duringReply = was;
  during.length = 0;
  await listen.tellHeld(true);
  assert.equal(existsSync(join(heldDir, "met-held.sealed")), false);
  assert.equal((during[0] as unknown as { id: string }).id, "met-held");
  // The notes inside the meeting's section, their heading under its own.
  assert.ok(/\*\*My notes\*\*\n\n#### Buses\n- Ask @Tina about March\n\n<!-- \/talaris:listening -->/.test(note), note);
});

test("two people named in what was heard as one voice: shared out between them", async () => {
  const p = person(), q = person().map((x, i) => x + p[i]!), near = (v: number[], at: number) => ({ ...say(v, at, 10), vector: v.map((x) => x + rand() * 0.1) });
  const { id } = live.startLive({ from });
  live.heardLive({ id, turns: [near(p, 0), near(q, 10), near(p, 20), near(q, 30)] });
  const on = await told();
  assert.equal(on.voices.length, 1, "alike enough to be one");
  {
    const { gather, turnId } = await import("../src/voices.js");
    const turns = [near(p, 0), near(q, 10), near(p, 20), near(q, 30)];
    const got = gather(turns, 0, [{ person: "P", turns: [turnId(turns[0]!)] }, { person: "Q", turns: [turnId(turns[1]!)] }]);
    assert.deepEqual(got.speakers.map((v) => [v.person, v.seconds]).sort(), [["P", 20], ["Q", 20]]);
  }
  live.discardLive({ id });
});

test("on the page: how many are here, and one voice said to be another, held as more is heard and into the draft", async () => {
  const [a, b, c, d] = [person(), person(), person(), person()];
  const { id } = live.startLive({ from });
  live.heardLive({ id, turns: [say(a!, 0, 12), say(b!, 12, 10), say(c!, 22, 9), say(d!, 31, 8)] });
  assert.equal((await told()).voices.length, 4);
  live.editLive({ id, room: 3 });
  let on = (await told()) as Told & { room: number };
  assert.equal(on.room, 3);
  assert.equal(on.voices.length, 3);
  assert.equal(on.expected, 3);
  live.editLive({ id, room: null });
  on = (await told()) as Told & { room: number };
  assert.equal(on.voices.length, 4, "cleared: as heard");
  assert.equal(on.room, 0);
  // Voice 4 is Voice 1: joined, and what each says later stays joined.
  const n4 = on.voices.find((v) => v.seconds === 8)!.n, n1 = on.voices.find((v) => v.seconds === 12)!.n;
  live.editLive({ id, same: { n: n4, as: n1 } });
  live.heardLive({ id, turns: [say(d!, 40, 6), say(a!, 46, 6)] });
  on = (await told()) as Told & { room: number };
  assert.equal(on.voices.length, 3);
  assert.deepEqual(on.voices.map((v) => v.seconds).sort((x, y) => y - x), [32, 10, 9]);
  assert.throws(() => live.editLive({ id, same: { n: 99, as: n1 } }), /joined to another/);
  live.editLive({ id, room: 2 });
  const draft = live.stopLive({ id, to: from + 60_000 }) as { id: string };
  const dd = await settled(draft.id) as unknown as { room?: number; speakers: unknown[] };
  assert.equal(dd.room, 2, "the count goes to review");
  assert.equal(dd.speakers.length, 2);
});

test("someone arrives: the count raised, and what was set stays — names, numbers — the newcomer their own voice", async () => {
  const [a, b, c, d, e] = [person(), person(), person(), person(), person()];
  const { id } = live.startLive({ from });
  // Four, and one of them heard as two (d, like c): said to be 3, then someone else arrives and speaks.
  const dc = d!.map((x, i) => x * 0.5 + c![i]! * 0.8);
  live.heardLive({ id, turns: [say(a!, 0, 12), say(b!, 12, 10), say(c!, 22, 9), say(dc, 31, 8), say(a!, 39, 7), say(b!, 46, 6), say(c!, 52, 6), say(dc, 58, 6)] });
  live.editLive({ id, room: 3 });
  let on = await told();
  const nb = on.voices.find((v) => v.seconds === 16)!.n;
  live.editLive({ id, voice: { n: nb, person: matt.id } });
  on = await told();
  const before = new Map(on.voices.map((v) => [v.seconds, v.n]));
  assert.equal(on.voices.length, 3);
  live.heardLive({ id, turns: [say(e!, 70, 9), say(a!, 79, 5), say(e!, 84, 8)] });
  assert.equal((await told()).voices.length, 3, "held to three, the newcomer put with someone");
  live.editLive({ id, room: 4 });
  on = await told();
  assert.equal(on.voices.length, 4);
  const newcomer = on.voices.find((v) => v.seconds === 17);
  assert.ok(newcomer, JSON.stringify(on.voices));
  assert.ok(![...before.values()].includes(newcomer.n), "a number of its own");
  // The three as they were, each its own number still (the first has spoken 5 s more since).
  const now = new Map([[19, 24], [16, 16], [29, 29]]);
  for (const [secs, n] of before) assert.equal(on.voices.find((v) => v.n === n)?.seconds, now.get(secs), `voice ${n}`);
  assert.equal(on.voices.find((v) => v.n === nb)!.name, "Matt Sams");
  // Someone not invited said to be here: one more; one invited, or said again, no more.
  live.editLive({ id, here: { "new:Dana Fry": true } });
  assert.equal(((await told()) as Told & { room: number }).room, 5);
  // Someone new is a card at once, and here by it.
  const dana = entities.listPeople().find((p) => p.title === "Dana Fry");
  assert.ok(dana, "a card made");
  assert.equal((await told()).people.find((p) => p.id === dana.id)?.here, true);
  live.editLive({ id, here: { "new:Dana Fry": true, [tina.id]: true } });
  assert.equal(((await told()) as Told & { room: number }).room, 5);
  live.discardLive({ id });
  // Morgan's look at what was said, still on its way: let it land here, not in the next test.
  await new Promise((r) => setTimeout(r, 150));
});

test("agenda items marked done or skipped, or back to as Morgan heard it; skipped is not given Morgan to write under", async () => {
  const { id } = live.startLive({ from });
  live.editLive({ id, agenda: { item: "Budget", mark: "skipped" } });
  live.editLive({ id, agenda: { item: "PT Council", mark: "done" } });
  let on = (await live.getLive()) as unknown as { marks: Record<string, string> };
  assert.deepEqual(on.marks, { Budget: "skipped", "PT Council": "done" });
  live.editLive({ id, agenda: { item: "PT Council", mark: null } });
  live.editLive({ id, agenda: { item: "Budget", mark: "nonsense" as never } });
  on = (await live.getLive()) as unknown as { marks: Record<string, string> };
  assert.deepEqual(on.marks, {});
  live.editLive({ id, agenda: { item: "Budget", mark: "skipped" } });
  // What Morgan is told of the meeting: the agenda without what was skipped.
  during.length = 0;
  const [a, b] = [person(), person()];
  live.heardLive({ id, turns: [say(a!, 0, 30), say(a!, 30, 25), say(b!, 60, 5)] });
  for (let i = 0; i < 250 && !during.length; i++) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual((during[0] as unknown as { agenda: string[] }).agenda, ["PT Council"]);
  // Stopped: the marks go to the review, and what Morgan did not hear is less what was skipped.
  await new Promise((r) => setTimeout(r, 150));
  notReached = ["PT Council", "Budget"];
  const d = live.stopLive({ id, to: from + 120_000 }) as { id: string };
  const got = await settled(d.id) as unknown as { agenda: { item: string; mark: string }[]; summary: string };
  notReached = [];
  assert.deepEqual(got.agenda, [{ item: "PT Council", mark: "open" }, { item: "Budget", mark: "skipped" }]);
  assert.match(got.summary, /\*\*On the agenda, not heard:\*\* PT Council\n\n\*\*Skipped:\*\* Budget$/);
  // Marked again in review: the summary's agenda lines written again, what else you wrote in it kept.
  listen.editListening(d.id, { summary: got.summary.replace("Buses.", "Buses, as I put it.") });
  listen.editListening(d.id, { agenda: { item: "PT Council", mark: "done" } });
  let now = listen.getListening(d.id) as unknown as { summary: string; agenda: { item: string; mark: string }[] };
  assert.equal(now.summary, "Buses, as I put it.\n\n**Skipped:** Budget");
  listen.editListening(d.id, { agenda: { item: "Budget", mark: "open" } });
  now = listen.getListening(d.id) as unknown as typeof now;
  assert.equal(now.summary, "Buses, as I put it.\n\n**On the agenda, not heard:** Budget");
  assert.deepEqual(now.agenda.map((x) => x.mark), ["done", "open"]);
  listen.discardListening(d.id);
});

test("only notes: a draft of them alone; discarded, kept or not as you say; one left unfinished is not lost", async () => {
  const { id } = live.startLive({ from });
  live.editLive({ id, notes: "Only this." });
  const d = live.stopLive({ id, to: from + 60_000 });
  assert.equal(d.state, "ready");
  const { day } = listen.discardListening(d.id, true);
  assert.match(pages.readPage(threads.homeId(), `Daily/${day}`), /Only this\.\s*$/);
  // Started over: the notes stay, what was heard does not.
  live.startLive({ from });
  live.editLive({ notes: "Still here." });
  live.heardLive({ turns: [say(person(), 0, 10)] });
  live.discardLive({ again: true });
  assert.equal((await told()).notes, "Still here.");
  assert.equal((await told()).voices.length, 0);
  live.heardLive({ turns: [say(person(), 0, 10)] });
  // Begun again without stopping: the first is made its draft.
  live.startLive({ from: from + 1000 });
  assert.equal(listen.listListenings().filter((x) => x.notes === "Still here.").length, 1);
  live.discardLive({});
  assert.throws(() => live.stopLive({}), /no meeting/);
});

test("Morgan beside it: notes about once a minute, remarks unless quiet, never a quote; questions answered; gone when it stops", async () => {
  live.startLive({ from });
  const tina2 = person();
  const id = (await told()).id;
  during.length = 0;
  // A little said: not yet worth a look.
  live.heardLive({ id, turns: [say(tina2, 1, 20, "we should look at the bus routes before spring")] as never });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(during.length, 0);
  // A minute of talk: looked at, by voice number since no one is named.
  // Someone else speaks after: what tina2 said is finished, and goes to Morgan.
  live.heardLive({ id, turns: [say(tina2, 30, 40, "the lunch order still has nobody on it this time around either"), say(person(), 75, 12, "right, and that is how it stands")] as never });
  for (let i = 0; i < 100 && !(await told() as unknown as { panel: { sections: unknown[] } }).panel.sections.length; i++) await new Promise((r) => setTimeout(r, 20));
  const p = (await told() as unknown as { panel: { sections: { title: string }[]; remarks: { text: string }[]; quiet: boolean } }).panel;
  assert.equal(during[0]!.op, "follow");
  assert.match(during[0]!.lines[0]!.who, /^Voice \d+$/);
  assert.deepEqual(p.sections.map((x) => x.title), ["Buses"]);
  assert.deepEqual(p.remarks.map((x) => x.text), ["No one has the lunch order."]);
  // A quote is dropped, though Morgan was told never to.
  duringReply = (q) => (q.op === "ask" ? { ok: true, answer: "She said the lunch order still has nobody on it this time around." } : { ok: true, sections: [], remarks: [], covered: [] });
  assert.match((await live.askLive({ id, q: "Who has lunch?" })).answer, /quoting/);
  duringReply = (q) => (q.op === "ask" ? { ok: true, answer: "No one yet." } : { ok: true, sections: [], remarks: [], covered: [] });
  assert.equal((await live.askLive({ id, q: "Who has lunch?" })).answer, "No one yet.");
  assert.equal(during.at(-1)!.question, "Who has lunch?");
  live.editLive({ id, quiet: true });
  assert.equal((await told() as unknown as { panel: { quiet: boolean; asked: unknown[] } }).panel.quiet, true);
  // An older Morgan: said so, plainly.
  duringReply = () => ({ ok: false, error: "unknown command: meeting" });
  await assert.rejects(live.askLive({ id, q: "Anything?" }), /needs updating/);
  live.discardLive({ id });
  assert.equal((await live.getLive()).on, false);
});

test("sound held for Morgan: kept sealed, listed without the sound, read by key, gone when heard, and with the meeting when it goes", async () => {
  live.startLive({ from });
  const id = (await told()).id;
  const pcm = Buffer.from("secret sound").toString("base64");
  const { key } = live.holdLive({ id, channel: "mic", began: s + 5, seconds: 12, pcm });
  const listed = live.heldLive() as { key: string; live: string; seconds: number; pcm?: string }[];
  assert.deepEqual(listed.map((h) => [h.key, h.live, h.seconds, "pcm" in h]), [[key, id, 12, false]]);
  assert.equal((live.heldLive(key) as { pcm: string }).pcm, pcm);
  const onDisk = readFileSync(join(process.env.TALARIS_DATA_DIR!, "listenings", "live", "held", key));
  assert.ok(!onDisk.toString("utf8").includes(pcm) && !onDisk.toString("utf8").includes("secret"), "sealed, not plain");
  // Stopped while some is held: it waits, and no other meeting can be begun meanwhile.
  live.editLive({ id, waiting: Date.now() });
  assert.equal((live.liveBrief() as { held: number; waiting?: number }).held, 1);
  assert.throws(() => live.startLive({ from: Date.now() }), /still waiting/);
  live.unholdLive(key);
  assert.equal((live.heldLive() as unknown[]).length, 0);
  // Discarded with some held: that goes too.
  live.editLive({ id, waiting: 0 });
  live.holdLive({ id, channel: "call", began: s + 30, seconds: 4, pcm });
  live.discardLive({ id });
  assert.equal((live.heldLive() as unknown[]).length, 0);
});

test("Morgan writes of voices by number, named or not; the page names them (chips), so a correction changes every mention", async () => {
  live.startLive({ from });
  const ann = person(), id = (await told()).id;
  duringReply = (q) => (q.op === "ask" ? { ok: true, answer: "No one yet." } : { ok: true, sections: [{ title: "Buses", points: ["Voice 1 will look."] }], remarks: [], covered: [] });
  during.length = 0;
  live.heardLive({ id, turns: [say(ann, 1, 30, "first stretch of talk about the buses here"), say(ann, 40, 30, "second stretch about the lunch order today"),
    say(person(), 75, 12, "yes, that is right I think")] as never });
  for (let i = 0; i < 100 && !during.some((q) => q.op === "follow"); i++) await new Promise((r) => setTimeout(r, 20));
  const n = (await told()).voices[0]!.n;
  live.editLive({ id, voice: { n, person: tina.id } });
  during.length = 0;
  await live.askLive({ id, q: "Who has the buses?" });
  // Named, and still told to Morgan by number: who it is lives with the page.
  const whos = during.at(-1)!.lines.map((x) => x.who);
  assert.ok(whos.includes(`Voice ${n}`) && whos.every((w) => /^Voice \d+$/.test(w)), whos.join(", "));
  const shown = (await told() as unknown as { panel: { sections: { points: string[] }[] } }).panel.sections.flatMap((x) => x.points);
  assert.ok(shown.length > 0);
  live.discardLive({ id });
});

test("one mention of a voice put right alone: its name in that line only, and not if the line has changed meanwhile", async () => {
  live.startLive({ from });
  const id = (await told()).id;
  duringReply = (q) => (q.op === "ask" ? { ok: true, answer: "Voice 2 said so, and Voice 2 again." }
    : { ok: true, sections: [{ title: "Buses", points: ["Voice 2 will look into it, as Voice 2 said.", "Voice 2 has the lunch."] }], remarks: [], covered: [] });
  const bob = person();
  live.heardLive({ id, turns: [say(bob, 1, 30, "talk about the buses at some length here"), say(bob, 40, 30, "and more about the lunch order"),
    say(person(), 75, 12, "ok, I can take that one")] as never });
  for (let i = 0; i < 100 && !(await told() as unknown as { panel: { sections: unknown[] } }).panel.sections.length; i++) await new Promise((r) => setTimeout(r, 20));
  const text = "Voice 2 will look into it, as Voice 2 said.";
  // The second mention in the first point: Matt, there alone.
  live.editLive({ id, mention: { in: "point", section: 0, point: 0, text, nth: 1, person: matt.id } });
  let pts = (await told() as unknown as { panel: { sections: { points: string[] }[] } }).panel.sections[0]!.points;
  assert.deepEqual(pts, ["Voice 2 will look into it, as Matt Sams said.", "Voice 2 has the lunch."]);
  // A line that has changed since the page drew it: refused, not guessed at.
  assert.throws(() => live.editLive({ id, mention: { in: "point", section: 0, point: 0, text, nth: 0, person: matt.id } }), /changed/);
  // In an answer, by when it was given; you, as "You".
  const { answer } = await live.askLive({ id, q: "Who?" });
  const at = (await told() as unknown as { panel: { asked: { at: number }[] } }).panel.asked.at(-1)!.at;
  live.editLive({ id, mention: { in: "answer", at, text: answer, nth: 0, person: "me" } });
  assert.equal((await told() as unknown as { panel: { asked: { a: string }[] } }).panel.asked.at(-1)!.a, "You said so, and Voice 2 again.");
  pts = (await told() as unknown as { panel: { sections: { points: string[] }[] } }).panel.sections[0]!.points;
  live.discardLive({ id });
});

test("one mention put right moves the voice behind it too: the point's turns, and those that sound like them, not the rest", async () => {
  live.startLive({ from });
  const id = (await told()).id;
  const a = person(), b = person();
  // Morgan, as she does: each point by the label of the line it draws on, and which line that was.
  duringReply = (q) => (q.op === "ask" ? { ok: true, answer: "-" } : { ok: true,
    sections: [{ title: "Rooms", points: [`${(q as unknown as { lines: { who: string }[] }).lines[0]!.who} opened it.`, `${(q as unknown as { lines: { who: string }[] }).lines[1]!.who} will draft the room plan.`], from: [[0], [1]] }], remarks: [], covered: [] });
  live.heardLive({ id, turns: [say(a, 1, 25, "a opens the meeting with some words"), say(b, 30, 25, "b offers to draft the plan for rooms"),
    say(a, 60, 25, "a says more about the schedule here"), say(b, 90, 25, "b talks about rooms again at length"), say(b, 120, 25, "b finishes on the rooms")] as never });
  for (let i = 0; i < 100 && !(await told() as unknown as { panel: { sections: unknown[] } }).panel.sections.length; i++) await new Promise((r) => setTimeout(r, 20));
  const text = (await told() as unknown as { panel: { sections: { points: string[] }[] } }).panel.sections[0]!.points[1]!;
  assert.match(text, /^Voice \d+ will draft/);
  const r = live.editLive({ id, mention: { in: "point", section: 0, point: 1, text, nth: 0, person: matt.id } }) as { moved?: { turns: number; seconds: number } };
  // The turn behind the point is Matt's now. (b's voice is b alone: the rest of it sounds as much like itself, and stays —
  // putting a whole voice right is "everywhere", on the voice.)
  assert.ok(r.moved && r.moved.turns >= 1);
  assert.ok(((await told()).voices.find((v) => v.person === matt.id)?.seconds ?? 0) >= 25);
  // And the line itself says so.
  assert.equal((await told() as unknown as { panel: { sections: { points: string[] }[] } }).panel.sections[0]!.points[1], "Matt Sams will draft the room plan.");
  live.discardLive({ id });
});

test("similar turns: one voice holding two people, one of the second put right — the second's others go with it, none of the first's", async () => {
  const { similarTurns, turnId } = await import("../src/voices.js");
  let k = 7;
  const r = () => { k = (k * 1103515245 + 12345) % 2147483648; return k / 2147483648 - 0.5; };
  const who = () => Array.from({ length: 128 }, r);
  const ann = who(), cy = who();
  const turn = (p: number[], t: number) => ({ t, channel: "mic", seconds: 10, text: "x", vector: p.map((x) => x + r() * 0.15) });
  const turns = [turn(ann, 1), turn(ann, 20), turn(ann, 40), turn(ann, 60), turn(cy, 80), turn(cy, 100), turn(cy, 120)];
  // All one voice, as a room's one microphone can make two people.
  const voiceOf = new Map(turns.map((t) => [turnId(t), "1"]));
  const got = similarTurns([turnId(turns[4]!)], turns, voiceOf);
  assert.deepEqual([...got].sort(), turns.slice(4).map(turnId).sort());
  // Named to someone else by hand: never taken.
  const kept = similarTurns([turnId(turns[4]!)], turns, voiceOf, new Set([turnId(turns[6]!)]));
  assert.ok(!kept.has(turnId(turns[6]!)));
});

test("Morgan is handed only what someone has finished saying: the one speaking now is waited for", async () => {
  live.startLive({ from });
  const id = (await told()).id;
  duringReply = (q) => (q.op === "ask" ? { ok: true, answer: "-" } : { ok: true, sections: [], remarks: [], covered: [] });
  during.length = 0;
  const x = person(), y = person();
  // x speaks a long while, and is still speaking: nothing yet.
  live.heardLive({ id, turns: [say(x, 1, 30, "x begins a long point about the budget"), say(x, 32, 30, "x carries on about the budget")] as never });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(during.length, 0);
  // y answers: x's part is finished and goes; y's, begun, waits.
  live.heardLive({ id, turns: [say(y, 64, 20, "y answers about the budget")] as never });
  for (let i = 0; i < 100 && !during.length; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(during[0]!.lines.length, 2);
  assert.ok(during[0]!.lines.every((l) => l.text.startsWith("x ")));
  live.discardLive({ id });
});
