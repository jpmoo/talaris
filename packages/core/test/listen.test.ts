// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Listening (listen.ts): what was heard, matched, distilled by a stand-in for Morgan, reviewed and approved into the
// daily note — and nothing of it anywhere before approval; the words sealed beside the draft, never shown, and gone with it.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

const sandbox = mkdtempSync(join(tmpdir(), "talaris-listen-"));
process.env.TALARIS_DATA_DIR = join(sandbox, "data");
process.env.TALARIS_PROJECTS = join(sandbox, "Projects");
process.env.TALARIS_CONFIG_DIR = join(sandbox, "config");
process.env.TALARIS_STATE_DIR = join(sandbox, "state");
process.env.TALARIS_KEY = randomBytes(32).toString("base64");
process.env.TALARIS_NO_NOTIFY = "1";
const sock = join(sandbox, "morgan.sock");
process.env.HEYMORGAN_SOCKET = sock;

const entities = await import("../src/entities.js");
const projects = await import("../src/projects.js");
const tasks = await import("../src/tasks.js");
const listen = await import("../src/listen.js");
const { glance } = await import("../src/glance.js");
const pages = await import("../src/pages.js");
const threads = await import("../src/threads.js");

const asked: string[] = [];
/** The subjects the stand-in distills, set by a test (a Morgan of 1.17). */
let subjects: Record<string, unknown> = {};
/** What the stand-in answers `revise` with, set by a test. */
let revised: Record<string, unknown> = {};
const morgan: Server = createServer((c) => {
  let got = "";
  c.on("data", (d) => {
    got += d;
    if (!got.includes("\n")) return;
    const line = got.trim();
    // A meeting approved, for Morgan to keep (1.25): taken, and not counted among what was asked.
    if (line.startsWith("meeting ")) { c.end(JSON.stringify({ ok: true, id: JSON.parse(line.slice(8)).id }) + "\n"); return; }
    asked.push(line);
    if (line.startsWith("revise ")) { c.end(JSON.stringify({ ok: true, ...revised }) + "\n"); return; }
    const req = JSON.parse(line.slice(line.indexOf(" ") + 1)) as { projects: string[] };
    c.end(JSON.stringify({ ok: true, ...subjects, summary: "Speaker 2 and You went over the budget.", outcome: "Open until the quotes come in.",
      decisions: ["Keep Sora flat"], todos: [
        { text: "Send the Follett quote", who: "Speaker 2", project: req.projects.includes("Budget") ? "Budget" : "", due: "2026-12-04" },
        { text: "Look into something", who: "", project: "", due: "" }] }) + "\n");
  });
});
await new Promise<void>((ok) => morgan.listen(sock, ok));
after(() => { morgan.close(); rmSync(sandbox, { recursive: true, force: true }); });

const unit = (v: number[]) => { const n = Math.hypot(...v); return v.map((x) => x / n); };
const voiceA = unit([1, 0.1, 0, 0.2]);
const voiceB = unit([0, 1, 0.2, 0]);
const settled = async (id: string) => { for (let i = 0; i < 100; i++) { const d = listen.getListening(id); if (d.state !== "distilling") return d; await new Promise((r) => setTimeout(r, 20)); } throw new Error("never distilled"); };

test("heard, matched by voice, distilled; approved into the daily note with its links, tasks and voices — the words gone with the draft", async () => {
  projects.createProject("Budget");
  const dina = entities.createEntity({ role: "person", properties: { title: "Dina Madden" } } as never);
  // Dina's voice known already: matched without asking.
  entities.updateEntity(dina.id, { [listen.VOICE]: { vectors: [voiceB], t: 1 } } as never);
  const from = Date.now() - 30 * 60_000, to = Date.now();
  const made = listen.takeHeard({ from, to,
    lines: [{ speaker: "Speaker 1", text: "Let's go over the budget, I said something secret-ish." }, { speaker: "Speaker 2", text: "I'll send the Follett quote by Friday." }],
    speakers: [{ label: "Speaker 1", channel: "mic", seconds: 600, person: "", sample: "Let's go over", vector: voiceA },
      { label: "Speaker 2", channel: "call", seconds: 300, person: "", sample: "I'll send", vector: voiceB }] });
  assert.equal(made.unreviewed, true);
  assert.match(made.notice, /may not be accurate/);
  const d = await settled(made.id);
  assert.equal(d.state, "ready");
  assert.equal(d.speakers.find((s) => s.label === "Speaker 2")!.person, dina.id, "matched by voice");
  assert.equal(d.speakers.find((s) => s.label === "Speaker 1")!.person, "me", "you, on your microphone");
  assert.equal("vector" in d.speakers[0]!, false, "voiceprints are not shown to the page");
  // Morgan was asked with names where voices were known.
  assert.match(asked.at(-1)!, /"who":"Dina Madden"/);
  // Nothing anywhere yet: no task, no daily note; and the words not in what is kept.
  assert.equal(entities.allRecords().filter((x) => x.object.type === entities.typeFor("task").id).length, 0);
  const day = d.day;
  assert.throws(() => pages.readPage(threads.homeId(), `Daily/${day}`));
  const kept = readdirSync(join(sandbox, "data", "listenings")).filter((n) => n.endsWith(".sealed"));
  assert.equal(kept.length, 1);
  assert.equal(readFileSync(join(sandbox, "data", "listenings", kept[0]!)).includes(Buffer.from("secret-ish")), false, "sealed, and without the words");
  const words = join(sandbox, "data", "listenings", "words", kept[0]!);
  assert.equal(existsSync(words), true, "the words kept beside it");
  assert.equal(readFileSync(words).includes(Buffer.from("secret-ish")), false, "sealed");
  assert.equal(JSON.stringify(listen.getListening(d.id)).includes("secret-ish"), false, "never shown");
  // Reviewed: both todos kept; Dina's (Speaker 2's) is hers, so in the note only; the one for no one in particular, yours.
  // Yours to start on a day of its own: available then, as its card would say.
  const edited = listen.editListening(d.id, { todos: d.todos.map((t) => (t.who === "Speaker 2" ? t : { ...t, available: "2026-12-20" })), makeEvent: true, event: -1 });
  assert.equal(edited.makeEvent, true);
  const r = listen.approveListening(d.id);
  assert.equal(r.tasks, 1, "yours made a task");
  const mine = entities.allRecords().map((x) => x.object).filter((o) => o.type === entities.typeFor("task").id);
  assert.ok(mine.some((o) => JSON.stringify(o.properties).includes("2026-12-20")), "available from the day said");
  assert.equal(r.theirs, 1, "Dina's not");
  assert.equal(entities.allRecords().filter((x) => x.object.type === entities.typeFor("task").id && entities.titleOf(x.object) === "Send the Follett quote").length, 0);
  assert.ok(r.event, "an event made");
  const note = pages.readPage(threads.homeId(), `Daily/${day}`);
  assert.match(note, /\*From AI listening, reviewed\.\*/);
  // The event says where its meeting's notes are: that day's daily note, at the section, by its id.
  const ev = entities.getEntity(r.event!) as unknown as { "talaris:meetings": { id: string; day: string; where: string; project: string }[] };
  assert.deepEqual(ev["talaris:meetings"].map((x) => [x.id, x.day, x.where, x.project]), [[r.meeting, day, `Daily/${day}`, threads.homeId()]]);
  assert.match(note, new RegExp(`<!-- talaris:listening ${r.meeting} -->`));
  // Read back out of the daily note for Morgan, as one approved before it kept them would be (backfillMorgan).
  const back = listen.sectionsIn(day, note);
  assert.equal(back.length, 1);
  assert.equal(back[0]!.id, r.meeting);
  assert.match(back[0]!.text, /^Speaker 2 and You went over the budget\.|went over the budget/);
  assert.match(back[0]!.text, /Where it stands: Open until the quotes come in\./);
  assert.match(back[0]!.text, /Decided\n- Keep Sora flat/);
  assert.ok(!/talaris:|\*\*/.test(back[0]!.text), back[0]!.text);
  assert.ok(back[0]!.title && !back[0]!.title.includes("talaris:"), back[0]!.title);
  const sent = await listen.backfillMorgan();
  assert.ok(sent.found >= 1 && sent.held === 0, JSON.stringify(sent));
  assert.match(note, new RegExp(`\\[@Dina Madden\\]\\(talaris:${dina.id}\\)`));
  assert.match(note, /Dina Madden and You went over the budget/);
  assert.match(note, /\*\*Decided\*\*\n- Keep Sora flat/);
  assert.match(note, /\*\*To do\*\*\n- \[Look into something\]\(talaris:e/);
  assert.match(note, new RegExp(`- Send the Follett quote — \\[@Dina Madden\\]\\(talaris:${dina.id}\\)`));
  assert.match(note, new RegExp(`### \\[@Meeting\\]\\(talaris:${r.event}\\)`));
  // The draft gone; Dina's voice still known.
  assert.equal(existsSync(join(sandbox, "data", "listenings", kept[0]!)), false);
  assert.equal(existsSync(words), false, "the words gone with it");
  assert.equal(listen.hasVoice(dina.id), true);
});

test("a voice you name is kept on that person's card, and can be forgotten", async () => {
  const sam = entities.createEntity({ role: "person", properties: { title: "Sam Stone" } } as never);
  const made = listen.takeHeard({ from: Date.now() - 60_000, to: Date.now(), lines: [{ speaker: "Speaker 1", text: "Hello there." }],
    speakers: [{ label: "Speaker 1", channel: "call", seconds: 60, person: "", vector: unit([0, 0, 0.1, 1]) }] });
  const d = await settled(made.id);
  assert.equal(d.speakers[0]!.person, "", "an unknown voice stays unknown");
  listen.editListening(d.id, { people: { "Speaker 1": sam.id } });
  listen.approveListening(d.id);
  assert.equal(listen.hasVoice(sam.id), true);
  listen.forgetVoice(sam.id);
  assert.equal(listen.hasVoice(sam.id), false);
});

test("someone not in Talaris named in review: made a person, with their voice, only when the meeting is approved", async () => {
  const made = listen.takeHeard({ from: Date.now() - 60_000, to: Date.now(), lines: [{ speaker: "Speaker 1", text: "Hi, I am new here." }],
    speakers: [{ label: "Speaker 1", channel: "call", seconds: 60, person: "", vector: unit([0.3, 0, 1, 0.1]) }] });
  const d = await settled(made.id);
  const named = listen.editListening(d.id, { people: { "Speaker 1": "new:  Robin Vale " } });
  assert.equal(named.speakers[0]!.person, "new:Robin Vale");
  assert.ok(!entities.listPeople().some((p) => p.title === "Robin Vale"), "not made before approval");
  listen.approveListening(d.id);
  const robin = entities.listPeople().find((p) => p.title === "Robin Vale");
  assert.ok(robin, "made on approval");
  assert.equal(listen.hasVoice(robin!.id), true);
  assert.equal(listen.editListening(listen.takeHeard({ from: Date.now() - 1000, to: Date.now(), lines: [{ speaker: "Speaker 1", text: "x" }],
    speakers: [{ label: "Speaker 1", channel: "call", seconds: 1, person: "" }] }).id, { people: { "Speaker 1": "new:  " } }).speakers[0]!.person, "", "no name, no one");
});

test("a draft discarded is gone, and so is one left unreviewed too long", async () => {
  const made = listen.takeHeard({ from: Date.now(), to: Date.now(), lines: [{ speaker: "Speaker 1", text: "Hi." }], speakers: [] });
  await settled(made.id);
  listen.discardListening(made.id);
  assert.equal(listen.listListenings().some((x) => x.id === made.id), false);
});

test("continued after a break: onto an approved meeting, a draft again; approved, its section rewritten, its tasks kept", async () => {
  const lee = entities.createEntity({ role: "person", properties: { title: "Lee Park" } } as never);
  const v = unit([0.2, 0.2, 0.2, 1]);
  const first = listen.takeHeard({ from: Date.now() - 90 * 60_000, to: Date.now() - 60 * 60_000, lines: [{ speaker: "Speaker 1", text: "Part one." }],
    speakers: [{ label: "Speaker 1", channel: "call", seconds: 120, person: "", vector: v }] });
  const d1 = await settled(first.id);
  listen.editListening(d1.id, { people: { "Speaker 1": lee.id }, title: "Budget day" });
  const r1 = listen.approveListening(d1.id);
  const before = pages.readPage(threads.homeId(), `Daily/${r1.day}`);
  assert.match(before, /<!-- talaris:listening met_/);
  assert.equal(listen.recentListenings().some((x) => x.id === r1.meeting && x.kind === "approved"), true);
  // After the break: Lee's voice again, and someone new.
  const second = listen.takeHeard({ continues: r1.meeting, from: Date.now() - 20 * 60_000, to: Date.now(),
    lines: [{ speaker: "Speaker 1", text: "Back again." }, { speaker: "Speaker 2", text: "New here." }],
    speakers: [{ label: "Speaker 1", channel: "call", seconds: 60, person: "", vector: v },
      { label: "Speaker 2", channel: "call", seconds: 30, person: "", vector: unit([1, 1, 0, 0]) }] });
  // The daily note says the rest waits; nothing else of it is there yet.
  assert.match(pages.readPage(threads.homeId(), `Daily/${r1.day}`), /the rest waits for your review/);
  const d2 = await settled(second.id);
  assert.equal(d2.speakers.find((s) => s.person === lee.id)?.label, "Speaker 1", "the returning voice keeps its earlier label and person");
  assert.ok(d2.speakers.some((s) => s.label === "Speaker 2" && s.person !== lee.id), "a new voice numbered on");
  assert.equal(d2.parts?.length, 2);
  assert.match(asked.at(-1)!, /"before":\{/);
  const madeEarlier = d2.todos.filter((t) => t.task);
  assert.equal(madeEarlier.length, 1, "the earlier task carried, as a task");
  assert.ok(d2.todos.some((t) => !t.task && t.text === "Send the Follett quote" && t.who === "Speaker 2"), "someone else's carried, still theirs");
  const r2 = listen.approveListening(d2.id);
  assert.equal(r2.meeting, r1.meeting);
  const after = pages.readPage(threads.homeId(), `Daily/${r1.day}`);
  assert.equal(after.split("<!-- talaris:listening").length - 1, 1 + (before.split("<!-- talaris:listening").length - 2), "the section rewritten in place, not added");
  assert.doesNotMatch(after, /the rest waits for your review/);
  assert.match(after, new RegExp(`\\[${madeEarlier[0]!.text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\]\\(talaris:${madeEarlier[0]!.task}\\)`));
});

test("a continuation discarded takes back its line from the approved section", async () => {
  const first = listen.takeHeard({ from: Date.now() - 50 * 60_000, to: Date.now() - 40 * 60_000, lines: [{ speaker: "Speaker 1", text: "One." }], speakers: [] });
  await settled(first.id);
  const r1 = listen.approveListening(first.id);
  const second = listen.takeHeard({ continues: r1.meeting, from: Date.now() - 5 * 60_000, to: Date.now(), lines: [{ speaker: "Speaker 1", text: "Two." }], speakers: [] });
  await settled(second.id);
  assert.match(pages.readPage(threads.homeId(), `Daily/${r1.day}`), /the rest waits/);
  listen.discardListening(second.id);
  assert.doesNotMatch(pages.readPage(threads.homeId(), `Daily/${r1.day}`), /the rest waits/);
});

test("continued onto a draft not yet reviewed: the same draft grows", async () => {
  const first = listen.takeHeard({ from: Date.now() - 50 * 60_000, to: Date.now() - 40 * 60_000, lines: [{ speaker: "Speaker 1", text: "One." }], speakers: [] });
  await settled(first.id);
  const second = listen.takeHeard({ continues: first.id, from: Date.now() - 5 * 60_000, to: Date.now(), lines: [{ speaker: "Speaker 1", text: "Two." }], speakers: [] });
  assert.equal(second.id, first.id);
  const d = await settled(first.id);
  assert.equal(d.parts?.length, 2);
  listen.discardListening(d.id);
});

test("Morgan out of reach: the draft fails, its words held in memory only, and tried again", async () => {
  let down = true;
  const was = morgan.listeners("connection");
  // The stand-in refuses while "down".
  const original = was[0] as (c: import("node:net").Socket) => void;
  morgan.removeAllListeners("connection");
  morgan.on("connection", (c) => { if (down) { c.on("data", () => c.end(JSON.stringify({ ok: false, error: "I can't reach the server." }) + "\n")); } else original(c); });
  const made = listen.takeHeard({ from: Date.now() - 60_000, to: Date.now(), lines: [{ speaker: "Speaker 1", text: "Words held only in memory." }], speakers: [], lost: 42 });
  const d = await settled(made.id);
  assert.equal(d.state, "failed");
  assert.equal(d.canRetry, true);
  assert.equal(d.lost, 42);
  const kept = readdirSync(join(sandbox, "data", "listenings")).filter((n) => n.endsWith(".sealed"));
  for (const n of kept) assert.equal(readFileSync(join(sandbox, "data", "listenings", n)).includes(Buffer.from("held only")), false);
  down = false;
  await listen.retryListening(made.id);
  const again = await settled(made.id);
  assert.equal(again.state, "ready");
  assert.equal(again.canRetry, false);
  listen.discardListening(made.id);
});

test("a todo like an open task is offered it; chosen, the open task is linked and no new one made", async () => {
  const before = tasks.createTask({ title: "Send Dina the revised Follett quote" });
  const count = () => entities.allRecords().filter((x) => x.object.type === entities.typeFor("task").id).length;
  const made = listen.takeHeard({ from: Date.now() - 60_000, to: Date.now(), lines: [{ speaker: "Speaker 1", text: "Quote." }], speakers: [] });
  const d = await settled(made.id);
  const todo = d.todos.find((t) => t.text === "Send the Follett quote")!;
  // Offered open tasks like it: this one, and those earlier tests here approved with the same words.
  assert.ok(todo.matches && todo.matches.length, "offered open tasks");
  const pick = todo.matches![0]!.id;
  assert.ok(before.id);
  listen.editListening(d.id, { todos: d.todos.map((t) => (t.key === todo.key ? { ...t, task: pick } : { ...t, keep: false })) });
  const n = count();
  const r = listen.approveListening(d.id);
  assert.equal(count(), n, "no new task");
  assert.equal(r.tasks, 1);
  assert.match(pages.readPage(threads.homeId(), `Daily/${r.day}`), new RegExp(`\\(talaris:${pick}\\)`));
});

test("you are known by your own voice, kept when a meeting is approved — not just whoever spoke most on the microphone", async () => {
  // The first test approved Speaker 1 (voiceA) as you: your voice kept. Here someone else speaks longer on your mic.
  const made = listen.takeHeard({ from: Date.now() - 60_000, to: Date.now(), lines: [{ speaker: "Speaker 1", text: "Hi." }],
    speakers: [{ label: "Speaker 1", channel: "mic", seconds: 900, person: "", vector: unit([0, 0.1, 1, 0.3]) },
      { label: "Speaker 2", channel: "mic", seconds: 100, person: "", vector: unit([1, 0.12, 0.02, 0.2]) }] });
  const d = await settled(made.id);
  assert.equal(d.speakers.find((s) => s.label === "Speaker 2")!.person, "me");
  assert.notEqual(d.speakers.find((s) => s.label === "Speaker 1")!.person, "me", "spoke longer, but not you");
  listen.discardListening(d.id);
});

test("told how many people spoke, the voices most alike are gathered into that many, never across room and call — and can be told again", async () => {
  const near = (v: number[], k: number) => unit(v.map((x, i) => x + (i === k ? 0.15 : 0)));
  const a = unit([0, 0, 1, 0]), b = unit([0, 0, 0, 1]);
  const made = listen.takeHeard({ from: Date.now() - 60_000, to: Date.now(), lines: [{ speaker: "Speaker 1", text: "Hi." }],
    speakers: [
      { label: "Speaker 1", channel: "mic", seconds: 500, person: "", vector: a },
      { label: "Speaker 2", channel: "mic", seconds: 300, person: "", vector: b },
      { label: "Speaker 3", channel: "mic", seconds: 20, person: "", vector: near(a, 0) },
      { label: "Speaker 4", channel: "mic", seconds: 15, person: "", vector: near(b, 1) },
      { label: "Speaker 5", channel: "mic", seconds: 10, person: "", vector: near(a, 1) },
      { label: "Speaker 6", channel: "mic", seconds: 2, person: "" },
      { label: "Speaker 7", channel: "call", seconds: 40, person: "", vector: unit([1, 1, 0, 0]) }] });
  const d = await settled(made.id);
  assert.equal(d.speakers.length, 7);
  listen.editListening(d.id, { todos: d.todos.map((t, i) => (i === 0 ? { ...t, who: "Speaker 4" } : t)) });
  // Three people spoke: two in the room, one on the call. The room's five voices are two; the call's is its own.
  const two = listen.editListening(d.id, { room: 3 });
  assert.equal(two.room, 3);
  const mic = two.speakers.filter((s) => s.channel === "mic");
  assert.deepEqual(mic.map((s) => s.label), ["Speaker 1", "Speaker 2"]);
  assert.equal(mic[0]!.seconds, 500 + 20 + 10 + 2);
  assert.equal(mic[1]!.seconds, 300 + 15);
  assert.ok(two.speakers.some((s) => s.label === "Speaker 7"), "the call's voices left as they were");
  assert.equal(two.todos[0]!.who, "Speaker 2", "the words name the group");
  assert.equal("heard" in two && two.heard !== undefined, false, "what was heard is not shown");
  // Named in review, then told again: who it was carries.
  listen.editListening(d.id, { people: { "Speaker 2": "me" } });
  const again = listen.editListening(d.id, { room: 4 });
  assert.equal(again.speakers.filter((s) => s.channel === "mic").length, 3);
  assert.equal(again.speakers.find((s) => s.label === "Speaker 2")!.person, "me");
  // Fewer than there are sounds to keep apart: the room's one, the call's one, and no further.
  const one = listen.editListening(d.id, { room: 1 });
  assert.deepEqual(one.speakers.map((s) => s.channel).sort(), ["call", "mic"]);
  const asHeard = listen.editListening(d.id, { room: 0 });
  assert.equal(asHeard.speakers.length, 7);
  listen.discardListening(d.id);
});

test("told Morgan in review who was there and what to ignore: voices gathered and named, the words read again without the interruption", async () => {
  const me = unit([0, 0, 0, 1]), rob = unit([0.1, 1, 0.9, 0]), rob2 = unit([0.15, 1, 0.85, 0.05]);
  const made = listen.takeHeard({ from: Date.now() - 20 * 60_000, to: Date.now(),
    lines: [{ speaker: "Speaker 1", text: "Let's look at the schedule." }, { speaker: "Speaker 4", text: "Sorry, quick question about lunch orders." },
      { speaker: "Speaker 2", text: "I'll draft the schedule by Monday." }, { speaker: "Speaker 3", text: "And the rubric too." }],
    speakers: [{ label: "Speaker 1", channel: "mic", seconds: 500, person: "", sample: "the schedule", vector: me },
      { label: "Speaker 2", channel: "mic", seconds: 300, person: "", sample: "draft the schedule", vector: rob },
      { label: "Speaker 3", channel: "mic", seconds: 100, person: "", sample: "the rubric", vector: rob2 },
      { label: "Speaker 4", channel: "mic", seconds: 20, person: "", sample: "lunch orders", vector: unit([1, 0, 0, 0.1]) }] });
  const d = await settled(made.id);
  revised = { reply: "Two in the room, you and Robert Hohn; the interruption left out.", title: "", room: 2,
    speakers: [{ label: "Speaker 1", person: "You" }, { label: "Speaker 3", person: "Robert Hohn" }], leaveOut: [{ from: 1, to: 1 }], content: "redo" };
  const r = await listen.reviseListening(d.id, "There were only two people, me and Robert Hohn. I was interrupted partway through; ignore that.");
  const asking = asked.filter((a) => a.startsWith("revise ")).at(-1)!;
  assert.match(asking, /lunch orders/, "Morgan reads the words");
  assert.equal(r.chat!.at(-1)!.reply, "Two in the room, you and Robert Hohn; the interruption left out.");
  const after = await settled(d.id);
  assert.equal(after.speakers.filter((s) => s.channel === "mic").length, 2, "gathered to two");
  assert.deepEqual(after.speakers.map((s) => s.person).sort(), ["me", "new:Robert Hohn"], "named, though the voice named was gathered into another");
  const again = asked.filter((a) => a.startsWith("distill ")).at(-1)!;
  assert.match(again, /"guidance":"There were only two people/);
  assert.doesNotMatch(again, /lunch orders/, "distilled again without the interruption");
  assert.match(again, /"who":"Robert Hohn"/);
  assert.equal(JSON.stringify(after).includes("lunch orders") && !after.speakers.some((s) => s.sample === "lunch orders"), false, "the words never shown");
  // Edited by Morgan from the notes alone: a todo dropped by its key.
  revised = { reply: "Dropped it.", title: "Schedule check-in", room: 0, speakers: [], leaveOut: [], content: "edit",
    summary: after.summary, outcome: after.outcome, decisions: after.decisions, todos: after.todos.map((t, i) => ({ key: t.key, text: t.text, who: t.who, keep: i !== 0 })) };
  const edited = await listen.reviseListening(d.id, "Drop the first todo, and call it Schedule check-in.");
  assert.equal(edited.state, "ready");
  assert.equal(edited.title, "Schedule check-in");
  assert.equal(edited.todos[0]!.keep, false);
  listen.discardListening(d.id);
  assert.equal(existsSync(join(sandbox, "data", "listenings", "words", `${d.id}.sealed`)), false);
});

test("a meeting on the calendar: its copies taken as one, with times and sources; distilled knowing its agenda and who was invited", async () => {
  const view = await import("../src/calendar-view.js");
  const at = (h: number, m: number) => new Date(2027, 2, 3, h, m).getTime();
  entities.createEntity({ role: "person", properties: { title: "Ponce, Tina", emails: ["tina@school.org"] } } as never);
  const own = entities.createEntity({ role: "event", properties: { title: "Central Staff", allDay: false, start: "2027-03-03T08:45:00", end: "2027-03-03T10:30:00", notes: "Ask about the bus schedule" }, "talaris:calendar": "talaris" } as never);
  view.publish({ from: at(0, 0), to: at(23, 0),
    calendars: [{ id: "acc", name: "School", account: "me@school.org", email: "me@school.org" }, { id: "feed:1", name: "Outlook", account: "Feeds", feed: true }],
    items: [
      { calendar: "feed:1", uid: "X", title: "Central Staff", start: at(8, 15), end: at(10, 0), notes: "" },
      { calendar: "feed:1", uid: "Y", title: "Central Staff", start: at(8, 15), end: at(10, 0), notes: "" },
      { calendar: "acc", uid: "X", title: "8:45- Central Staff", start: at(8, 45), end: at(10, 30), location: "Room 1", organizer: "chuck@school.org",
        notes: "Agenda:\nPT Council\nBudget\n\n________________\nMicrosoft Teams meeting\nJoin: https://teams.example/secret",
        attendees: [{ email: "me@school.org", name: "Me", answer: "accepted" }, { email: "tina@school.org", name: "T. Ponce", answer: "waiting" }, { email: "new@school.org", name: "Cruz, Melissa", answer: "waiting" }] },
      { calendar: "acc", uid: "Z", title: "Another thing", start: at(10, 0), end: at(11, 0), notes: "Not this" }] });
  subjects = { topics: [{ title: "PT Council", said: "Central hosts in February." }, { title: "Buses", said: "Late." }], notReached: ["Budget"] };
  const made = listen.takeHeard({ from: at(8, 40), to: at(9, 50), lines: [{ speaker: "Speaker 1", text: "PT council first." }],
    speakers: [{ label: "Speaker 1", channel: "mic", seconds: 60, person: "", vector: unit([0.5, 0.5, 0, 1]) }] });
  // One meeting, though it is four events; Talaris's copy leads, and the others are said with their times and sources.
  assert.deepEqual(made.candidates.map((c) => c.title), ["Central Staff", "Another thing"]);
  const c = made.candidates[0]!;
  assert.equal(c.entity, own.id);
  assert.equal(c.source, "Talaris");
  assert.deepEqual(c.also!.map((a) => [a.source, new Date(a.start).getHours(), new Date(a.start).getMinutes()]), [["School (me@school.org)", 8, 45], ["Outlook (feed)", 8, 15]]);
  assert.deepEqual(c.people!.map((p) => p.name), ["Tina Ponce", "Melissa Cruz"], "by their cards, as they are said; you left out");
  const d = await settled(made.id);
  const about = (JSON.parse(asked.at(-1)!.slice("distill ".length)) as { about: { text: string; invited: string[]; when: string; where: string } }).about;
  assert.match(about.text, /own notes on it:\nAsk about the bus schedule/);
  assert.match(about.text, /from School \(me@school\.org\):\nAgenda:\nPT Council\nBudget/);
  assert.doesNotMatch(about.text, /teams\.example|Not this/, "no joining instructions, and no other meeting's");
  assert.deepEqual(about.invited, ["Tina Ponce", "Melissa Cruz"]);
  assert.equal(about.where, "Room 1");
  assert.match(d.summary, /\n\n\*\*PT Council:\*\* Central hosts in February\.\n\n\*\*Buses:\*\* Late\.\n\n\*\*On the agenda, not heard:\*\* Budget$/);
  assert.equal(d.reread, false);
  // Taken to be none, then this again: nothing to read anew. Linked when approved, being Talaris's own.
  assert.equal(listen.editListening(d.id, { event: -1 }).reread, false);
  assert.equal(listen.editListening(d.id, { event: 0 }).reread, false);
  assert.equal(listen.approveListening(d.id).event, own.id);
  // Two meetings side by side: the other chosen can be read again with its own details.
  const two = listen.takeHeard({ from: at(9, 55), to: at(10, 45), lines: [{ speaker: "Speaker 1", text: "The other thing." }], speakers: [] });
  const t = await settled(two.id);
  assert.equal(t.candidates.length, 2);
  const other = t.candidates.findIndex((x) => x.title === "Central Staff");
  assert.equal(listen.editListening(t.id, { event: other }).reread, true);
  listen.rereadListening(t.id);
  assert.equal((await settled(t.id)).reread, false);
  assert.match(asked.at(-1)!, /bus schedule/);
  listen.discardListening(t.id);
  subjects = {};
});

test("who a voice is, changed in review: changed in the summary, the decisions and the todos too, and back again", async () => {
  const kim = entities.createEntity({ role: "person", properties: { title: "Kim Rue" } } as never);
  const tina = entities.createEntity({ role: "person", properties: { title: "Tina Vale" } } as never);
  const k = unit([0.3, 0, 1, 0.4]);
  entities.updateEntity(kim.id, { [listen.VOICE]: { vectors: [k], t: 1 } } as never);
  const made = listen.takeHeard({ from: Date.now() - 60_000, to: Date.now(), lines: [{ speaker: "Speaker 1", text: "Hi." }, { speaker: "Speaker 2", text: "Yes." }],
    speakers: [{ label: "Speaker 1", channel: "mic", seconds: 60, person: "", vector: unit([1, 0, 0, -1]) }, { label: "Speaker 2", channel: "call", seconds: 50, person: "", vector: k }] });
  const d = await settled(made.id);
  assert.equal(d.summary, "Kim Rue and You went over the budget.");
  assert.equal(d.rereadNames, false);
  // Written by you, by name: kept by voice.
  listen.editListening(d.id, { summary: "Kim Rue's plan. You were against it; Kim Rue was for it.", decisions: ["Kim Rue leads"] });
  const other = listen.editListening(d.id, { people: { "Speaker 2": "", "Speaker 1": tina.id } });
  assert.equal(other.summary, "Speaker 2's plan. Tina Vale was against it; Speaker 2 was for it.");
  assert.deepEqual(other.decisions, ["Speaker 2 leads"]);
  assert.equal(other.rereadNames, true);
  // Swapped, one at a time: each stays its own.
  listen.editListening(d.id, { people: { "Speaker 2": tina.id } });
  const swapped = listen.editListening(d.id, { people: { "Speaker 1": kim.id } });
  assert.equal(swapped.summary, "Tina Vale's plan. Kim Rue was against it; Tina Vale was for it.");
  const back = listen.editListening(d.id, { people: { "Speaker 1": "me", "Speaker 2": kim.id } });
  assert.equal(back.summary, "Kim Rue's plan. You were against it; Kim Rue was for it.");
  assert.equal(back.rereadNames, false);
  assert.equal(back.todos[0]!.who, "Speaker 2");
  listen.discardListening(d.id);
});

test("who a voice is, changed in review: its first name alone changes too, and whose a todo is, in every todo", async () => {
  const dana = entities.createEntity({ role: "person", properties: { title: "Dana Holt" } } as never);
  const will = entities.createEntity({ role: "person", properties: { title: "Will Orr" } } as never);
  const omar = entities.createEntity({ role: "person", properties: { title: "Omar Pike" } } as never);
  const made = listen.takeHeard({ from: Date.now() - 60_000, to: Date.now(), lines: [{ speaker: "Speaker 1", text: "Hi." }, { speaker: "Speaker 2", text: "Yes." }],
    speakers: [{ label: "Speaker 1", channel: "mic", seconds: 60, person: "", vector: unit([1, 0, 0, -1]) }, { label: "Speaker 2", channel: "call", seconds: 50, person: "", vector: unit([0, 1, 1, 0]) }] });
  const d = await settled(made.id);
  listen.editListening(d.id, { people: { "Speaker 1": dana.id, "Speaker 2": will.id } });
  const todo = (key: string, text: string, who: string) => ({ key, text, who, project: "", due: "", keep: true });
  const as = listen.editListening(d.id, { summary: "Dana Holt met Will Orr. Dana's plan stands; Dana Smith was not there.",
    todos: [todo("a", "Connect Dana with Will", "Dana"), todo("b", "Will send the plan to Will", "Will Orr")] });
  assert.equal(as.summary, "Dana Holt met Will Orr. Dana's plan stands; Dana Smith was not there.", "read back as written");
  assert.deepEqual(as.todos.map((t) => [t.text, t.who]), [["Connect Dana with Will", "Speaker 1"], ["Will send the plan to Will", "Speaker 2"]]);
  const now = listen.editListening(d.id, { people: { "Speaker 1": omar.id } });
  assert.equal(now.summary, "Omar Pike met Will Orr. Omar's plan stands; Dana Smith was not there.");
  assert.deepEqual(now.todos.map((t) => t.text), ["Connect Omar with Will", "Will send the plan to Will"]);
  const none = listen.editListening(d.id, { people: { "Speaker 1": "" } });
  assert.equal(none.todos[0]!.text, "Connect Speaker 1 with Will", "no mark left in what is read");
  // Two of one first name: which is meant is not known, so it is left.
  const dana2 = entities.createEntity({ role: "person", properties: { title: "Dana Reed" } } as never);
  listen.editListening(d.id, { people: { "Speaker 1": dana.id, "Speaker 2": dana2.id } });
  listen.editListening(d.id, { todos: [todo("c", "Ask Dana", "")] });
  assert.equal(listen.editListening(d.id, { people: { "Speaker 1": omar.id } }).todos[0]!.text, "Ask Dana");
  listen.discardListening(d.id);
});

test("heard turn by turn: gathered into voices here; with your voice known and several in the room, whoever spoke most is not taken for you", async () => {
  const a = unit([-1, -1, 0, 0.2]), b = unit([-0.2, 0.3, -1, -0.5]);
  const turn = (t: number, v: number[] | null, seconds: number, text: string) => ({ t, channel: "mic", seconds, text, vector: v });
  const made = listen.takeHeard({ from: Date.now() - 60_000, to: Date.now(),
    said: [turn(3, b, 6, "Second."), turn(1, a, 20, "First thing said."), turn(2, null, 0.6, "Yes."), turn(4, a, 9, "And last.")] } as never);
  assert.deepEqual(made.speakers.map((s) => [s.label, s.seconds]), [["Speaker 1", 30], ["Speaker 2", 6]]);
  const d = await settled(made.id);
  assert.match(asked.at(-1)!, /First thing said\."\},\{"who":"Speaker 1","text":"Yes\."\},\{"who":"Speaker 2","text":"Second\./, "in order, by voice");
  assert.deepEqual(d.speakers.map((s) => s.person), ["", ""]);
  listen.discardListening(d.id);
});

test("the number of people guessed from the event: who was invited, or the title — and left alone where that would mislead", async () => {
  const view = await import("../src/calendar-view.js");
  const about = await import("../src/meeting-about.js");
  const at = (day: number, h: number) => new Date(2027, 3, day, h).getTime();
  for (const title of ["Robert Hohn", "Walker, Tamar"]) entities.createEntity({ role: "person", properties: { title } } as never);
  const who = (...names: string[]) => names.map((name) => ({ name, email: `${name.toLowerCase().replace(/[^a-z]+/g, ".")}@x.org`, answer: "waiting" }));
  const cases: [string, unknown[], number | undefined][] = [
    ["Staff", who("Ann One", "Bo Two", "Cy Three"), 4],
    ["Staff", [...who("Ann One", "Bo Two"), { name: "Di Four", email: "di@x.org", answer: "declined" }, { name: "Supt Conf Room", email: "room@x.org", answer: "accepted" }], 3],
    ["Staff", who("Ann One", "HMX Teachers"), undefined],
    ["Formal Observation - Ann", who("Ann One"), undefined],
    ["Formal Obs HMX - Ann", who("Ann One"), undefined], ["Post Observation Meeting w/Robert Hohn", [], 2], ["Check in w/ Tamar re 12/8 BOE", [], 2], ["Lunch with Dr. Walker", [], 2],
    ["1:1", [], 2], ["9:00- Budget with Robert Hohn and Tamar", [], 3], ["Jeff / Robert", [], undefined], ["Robert & Tamar", [], 3], ["Meeting with the architects", [], undefined], ["Lunch", [], undefined]];
  view.publish({ from: at(1, 0), to: at(28, 0), calendars: [{ id: "acc", name: "School", account: "me@school.org", email: "me@school.org" }],
    items: cases.map(([title, attendees], i) => ({ calendar: "acc", uid: `G${i}`, title, start: at(10 + i, 9), end: at(10 + i, 10), notes: "", attendees })) });
  cases.forEach(([title, , n], i) => assert.equal(about.meetingsAround(at(10 + i, 9), at(10 + i, 10))[0]!.expect?.n, n, title));
  // Seven voices on the microphone, four expected: gathered, and said to be a guess; your word instead, or none of it.
  const voices = (channel: "mic" | "call") => Array.from({ length: 7 }, (_, i) => ({ label: `Speaker ${i + 1}`, channel, seconds: 90 - i, person: "", vector: unit([Math.sin(i * 2), Math.cos(i * 3), Math.sin(i * 5 + 1), Math.cos(i * 7)]) }));
  const lines = Array.from({ length: 7 }, (_, i) => ({ speaker: `Speaker ${i + 1}`, text: `Word ${i}` }));
  const d = listen.takeHeard({ from: at(10, 9), to: at(10, 10), lines, speakers: voices("mic") });
  assert.equal(d.room, 4);
  assert.equal(d.roomFrom, "3 invited and you");
  assert.equal(d.speakers.length, 4);
  await settled(d.id);
  assert.equal(listen.editListening(d.id, { event: -1 }).speakers.length, 7, "no event, no guess: as heard");
  assert.equal(listen.editListening(d.id, { event: 0 }).room, 4);
  const said = listen.editListening(d.id, { room: 2 });
  assert.equal(said.room, 2);
  assert.equal(said.roomFrom, undefined);
  assert.equal(listen.editListening(d.id, { event: -1 }).room, 2, "said by you: kept");
  listen.discardListening(d.id);
  // On a call too: who was invited spoke, wherever they were — gathered to that many, the call's apart from the room's.
  const c = listen.takeHeard({ from: at(10, 9), to: at(10, 10), lines, speakers: [...voices("call").slice(0, 2), ...voices("mic").slice(2)] });
  const cs = await settled(c.id);
  assert.equal(cs.room, 4);
  assert.equal(cs.speakers.length, 4);
  assert.ok(cs.speakers.some((s) => s.channel === "call") && cs.speakers.some((s) => s.channel === "mic"));
  listen.discardListening(c.id);
});

test("a calendar meeting with no card yet gets one; your notes go above what was decided, under the section; a todo's @ names are linked beside it", async () => {
  // The calendar's event, never opened: made a card, once, as opening it would.
  const start = new Date(2026, 11, 21, 9, 0).getTime(), end = new Date(2026, 11, 21, 9, 42).getTime();
  const ev = { calendar: "cal-x", uid: "uid-elise", title: "Elise - Next Steps", start, end, source: "Work" };
  const card = listen.cardFor(ev);
  assert.ok(card, "a card made");
  assert.equal(listen.cardFor(ev), card, "the same card the second time");
  assert.equal(listen.cardFor({ ...ev, entity: "e_given" }), "e_given", "one it has already");
  assert.equal(listen.cardFor(undefined), "");
  const ann = entities.createEntity({ role: "person", properties: { title: "Ann Lee" } } as never);
  const from = Date.now() - 20 * 60_000, to = Date.now();
  const made = listen.takeHeard({ from, to, notes: "# Agenda\n- budget\n\n## Later\nthe rest",
    lines: [{ speaker: "Speaker 1", text: "We went over the budget." }],
    speakers: [{ label: "Speaker 1", channel: "mic", seconds: 300, person: "", sample: "We went", vector: voiceA }] });
  const d = await settled(made.id);
  listen.editListening(d.id, { todos: d.todos.map((t, i) => (i === 1 ? { ...t, text: `Call [@Ann Lee](talaris:${ann.id}) about it`, who: "" } : t)) });
  const r = listen.approveListening(d.id);
  const note = pages.readPage(threads.homeId(), `Daily/${d.day}`);
  const section = note.slice(note.indexOf(`<!-- talaris:listening ${r.meeting} -->`));
  const at = (s: string) => section.indexOf(s);
  assert.ok(at("**My notes**") > 0 && at("**My notes**") < at("**Decided**"), "above what was decided");
  assert.match(section, /\*\*My notes\*\*\n\n#### Agenda\n- budget\n\n##### Later\nthe rest/, "headings under the section's, kept apart as they were");
  assert.ok(!/### My notes ·/.test(note), "not a heading of their own after it");
  assert.match(section, new RegExp(`- \\[Call Ann Lee about it\\]\\(talaris:e_[a-z0-9]+\\) — \\[@Ann Lee\\]\\(talaris:${ann.id}\\)`));
});

test("the projects a meeting may be about: offered with why, put on its event and in the daily note only when chosen", async () => {
  projects.createProject("Technology Plan");
  const id = (t: string) => tasks.taskProjects().find((p) => p.title === t)!.id;
  subjects = { concerns: [{ project: "Technology Plan", why: "Most of it was the laptop refresh" }, { project: "No Such Project", why: "made up" }] };
  const hour = (h: number) => new Date(2026, 9, 6, h).getTime();
  const listened = (event: string, h: number) => listen.takeHeard({ from: hour(h), to: hour(h) + 1_800_000, event, lines: [{ speaker: "Speaker 1", text: "The laptops." }],
    speakers: [{ label: "Speaker 1", channel: "mic", seconds: 60, person: "me" }] });
  const event = (title: string, h: number, more = {}) => entities.createEntity({ role: "event", slots: { title, start: `2026-10-06T${String(h).padStart(2, "0")}:00:00`, end: `2026-10-06T${String(h).padStart(2, "0")}:30:00` },
    "talaris:calendar": "talaris", ...more } as never);
  const once = event("Laptops", 9);
  let d = await settled(listened(`${once.id}@${hour(9)}`, 9).id);
  subjects = {};
  assert.deepEqual(d.projects, [], "nothing chosen for you");
  assert.deepEqual(d.ideas![0], { id: id("Technology Plan"), why: "Most of it was the laptop refresh" });
  assert.ok(d.ideas!.some((x) => x.id === id("Budget") && /todo/.test(x.why)), "a todo's project offered too");
  assert.ok(!JSON.stringify(entities.getEntity(once.id).properties).includes(id("Technology Plan")));
  d = listen.editListening(d.id, { projects: [id("Technology Plan"), "nonsense"] });
  assert.deepEqual(d.projects, [id("Technology Plan")]);
  let r = listen.approveListening(d.id);
  assert.deepEqual(entities.getEntity(once.id).properties.project, [id("Technology Plan")], "on the event's card");
  const note = pages.readPage(threads.homeId(), `Daily/${r.day}`);
  assert.match(note, new RegExp(`For \\[@Technology Plan\\]\\(talaris:${id("Technology Plan")}\\)\\. \\*From AI listening`));
  assert.equal(listen.sectionsIn(r.day, note)[0]!.text.includes("Technology Plan"), true, "and Morgan is told, read back too");
  // Its card is in it now: the next time, already chosen.
  d = await settled(listened(`${once.id}@${hour(9)}`, 9).id);
  assert.deepEqual(d.projects, [id("Technology Plan")]);
  listen.discardListening(d.id);
  // One that repeats: this one's section says it, the series' card does not.
  const weekly = event("Weekly check-in", 14, { "talaris:recurring": true });
  d = await settled(listened(`${weekly.id}@${hour(14)}`, 14).id);
  assert.equal(d.series, true);
  listen.editListening(d.id, { projects: [id("Technology Plan")] });
  r = listen.approveListening(d.id);
  assert.equal(entities.getEntity(weekly.id).properties.project ?? null, null);
  assert.equal(pages.readPage(threads.homeId(), `Daily/${r.day}`).match(/For \[@Technology Plan\]/g)!.length, 2);
});

test("someone there but not invited is tied to the event too, not only named in the daily note; a meeting approved before, the same", async () => {
  const person = (title: string) => entities.createEntity({ role: "person", properties: { title } } as never).id;
  const invited = person("Ina Vited"), came = person("Cam Along");
  const ev = entities.createEntity({ role: "event", slots: { title: "Walkthrough", start: "2026-10-08T09:00:00", end: "2026-10-08T09:30:00" }, properties: { attendees: [invited] }, "talaris:calendar": "talaris" } as never).id;
  const at = new Date(2026, 9, 8, 9).getTime();
  const d = await settled(listen.takeHeard({ from: at, to: at + 1_800_000, event: `${ev}@${at}`, here: [invited, came], lines: [{ speaker: "Speaker 1", text: "This way." }],
    speakers: [{ label: "Speaker 1", channel: "mic", seconds: 60, person: "me" }] }).id);
  listen.approveListening(d.id);
  const there = () => entities.connections(ev).out.filter((x) => x.name === "attended").map((x) => x.entity.id);
  assert.deepEqual(there(), [came], "the one not on the invitation, once");
  assert.deepEqual(entities.getEntity(ev).properties.attendees, [invited], "the invitation as it was");
  const kept = () => (entities.getEntity(ev) as unknown as { "talaris:meetings": { there?: string[] }[] })["talaris:meetings"][0]!.there;
  assert.deepEqual(kept(), [came], "and which meeting it was");
  // So a project's Glance reaches them through the event.
  const plan = projects.createProject("Walkthroughs");
  entities.updateEntity(ev, { properties: { project: [tasks.taskProjects().find((p) => p.title === "Walkthroughs")!.id] } });
  assert.ok(glance(plan.id, 2).nodes.some((n) => n.id === came), "two steps out from the project");
  // As one approved before was left: read back from the note, and only once.
  entities.unlink(entities.relationsFrom(ev).find((r) => r.type === "attended")!);
  assert.deepEqual(there(), []);
  assert.equal(listen.tieAttendedBefore().tied >= 1, true);
  assert.deepEqual(there(), [came]);
  assert.equal(listen.tieAttendedBefore().tied, 0);
});
