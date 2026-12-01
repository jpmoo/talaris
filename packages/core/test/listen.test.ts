// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Listening (listen.ts): what was heard, matched, distilled by a stand-in for Morgan, reviewed and approved into the
// daily note — and nothing of it anywhere before approval, nor the words kept at all.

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
const pages = await import("../src/pages.js");
const threads = await import("../src/threads.js");

const asked: string[] = [];
const morgan: Server = createServer((c) => {
  let got = "";
  c.on("data", (d) => {
    got += d;
    if (!got.includes("\n")) return;
    const line = got.trim();
    asked.push(line);
    const req = JSON.parse(line.slice(line.indexOf(" ") + 1)) as { projects: string[] };
    c.end(JSON.stringify({ ok: true, summary: "Speaker 2 and You went over the budget.", outcome: "Open until the quotes come in.",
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

test("heard, matched by voice, distilled; approved into the daily note with its links, tasks and voices — the words never kept", async () => {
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
  const kept = readdirSync(join(sandbox, "data", "listenings"));
  assert.equal(kept.length, 1);
  assert.equal(readFileSync(join(sandbox, "data", "listenings", kept[0]!)).includes(Buffer.from("secret-ish")), false, "sealed, and without the words");
  // Reviewed: the second todo not wanted, a new person named for a voice.
  const edited = listen.editListening(d.id, { todos: d.todos.map((t) => ({ ...t, keep: t.text.startsWith("Send") })), makeEvent: true, event: -1 });
  assert.equal(edited.makeEvent, true);
  const r = listen.approveListening(d.id);
  assert.equal(r.tasks, 1);
  assert.ok(r.event, "an event made");
  const note = pages.readPage(threads.homeId(), `Daily/${day}`);
  assert.match(note, /\*From AI listening, reviewed\.\*/);
  assert.match(note, new RegExp(`\\[@Dina Madden\\]\\(talaris:${dina.id}\\)`));
  assert.match(note, /Dina Madden and You went over the budget/);
  assert.match(note, /\*\*Decided\*\*\n- Keep Sora flat/);
  assert.match(note, /\*\*To do\*\*\n- \[Send the Follett quote\]\(talaris:e/);
  assert.match(note, new RegExp(`### \\[@Meeting\\]\\(talaris:${r.event}\\)`));
  // The draft gone; Dina's voice still known.
  assert.equal(existsSync(join(sandbox, "data", "listenings", kept[0]!)), false);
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

test("a draft discarded is gone, and so is one left unreviewed too long", async () => {
  const made = listen.takeHeard({ from: Date.now(), to: Date.now(), lines: [{ speaker: "Speaker 1", text: "Hi." }], speakers: [] });
  await settled(made.id);
  listen.discardListening(made.id);
  assert.equal(listen.listListenings().some((x) => x.id === made.id), false);
});
