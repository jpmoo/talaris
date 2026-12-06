// SPDX-License-Identifier: GPL-3.0-only
// The Siri ask (morgan.mjs, askAndWait) against a stand-in for Morgan's socket: `asks: true` is there when a change is put
// forward for a yes or the answer is a question, left out for a plain answer.  node --test packages/web/test/*.test.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "ask-"));
process.env.HEYMORGAN_SOCKET = join(dir, "morgan.sock");
let script = [];
const watchers = new Set();
const server = createServer((s) => {
  let buf = "";
  s.on("data", (c) => {
    buf += c;
    if (!buf.includes("\n")) return;
    const line = buf.trim();
    buf = "";
    if (line === "watch") { watchers.add(s); s.on("close", () => watchers.delete(s)); return; }
    if (line === "status") { s.end(JSON.stringify({ ok: true, name: "Morgan", role: "server" }) + "\n"); return; }
    if (line.startsWith("type ")) {
      s.end(JSON.stringify({ ok: true, state: "thinking" }) + "\n");
      const events = [{ type: "user", text: line.slice(5) }, ...script];
      for (const w of watchers) for (const e of events) w.write(JSON.stringify(e) + "\n");
    }
  });
});
await new Promise((r) => server.listen(process.env.HEYMORGAN_SOCKET, r));
const { askAndWait } = await import("../src/morgan.mjs");
after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });

const reply = (text) => [{ type: "sentence", text }, { type: "assistant", text }, { type: "state", state: "idle" }];

test("a plain answer does not ask", async () => {
  script = reply("It is 72 and sunny.");
  const r = await askAndWait("weather", 3000);
  assert.equal(r.ok, true);
  assert.equal("asks" in r, false);
});

test("a task put forward for a yes asks", async () => {
  script = [{ type: "confirm", name: "talaris__talaris_task_create", args: { title: "Call the plumber" } },
    ...reply("I'll add the task Call the plumber to your inbox. Okay?")];
  const r = await askAndWait("add a task to call the plumber", 3000);
  assert.equal(r.asks, true);
  assert.match(r.answer, /plumber/);
});

test("the yes that settles it does not ask again", async () => {
  script = [{ type: "confirm", name: "talaris__talaris_task_create", done: true }, ...reply("Done, it's in your inbox.")];
  const r = await askAndWait("yes", 3000);
  assert.equal("asks" in r, false);
});

test("an answer ending in a question asks", async () => {
  script = reply("Which project should it go in?");
  const r = await askAndWait("add a task", 3000);
  assert.equal(r.asks, true);
});
