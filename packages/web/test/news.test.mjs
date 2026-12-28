// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
// The news on the web (news.mjs): what a page does goes to the core, and what the core then has goes to every page open.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newsFor } from "../src/news.mjs";

test("read, marked, muted and tracked: by way of the core, and told", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "news-web-"));
  mkdirSync(join(root, "surfaces"));
  // A helper that says back what it is told, and what it would keep of a story.
  writeFileSync(join(root, "surfaces", "news_web.py"), `import sys, json
for line in sys.stdin:
    a = json.loads(line)
    print(json.dumps({"track": {"id": "track:" + a["track"]}} if "track" in a else {"stories": a}), flush=True)
`);
  const asked = [], told = [], state = { links: { a: 1 }, muted: [], tracked: [] };
  const core = async (method, path, body) => { asked.push([method, path, body]); if (body?.mute) state.muted = body.mute; if (body?.track) state.tracked = body.track; return { status: 200, text: JSON.stringify(state) }; };
  const news = newsFor({ root, sockets: { core: "", morgan: "" }, core, tell: (s) => told.push(...s), open: () => true });
  const until = async (what) => { for (let i = 0; i < 200 && !told.some(what); i++) await new Promise((r) => setTimeout(r, 25)); assert.ok(told.some(what), JSON.stringify(told)); };
  t.after(() => { news.stop(); rmSync(root, { recursive: true, force: true }); });

  await news.read(false);
  await until(([s, v]) => s === "stories" && JSON.parse(v).read === "");
  assert.deepEqual(told[0], ["marks", JSON.stringify({ a: 1 })]);
  await news.mark(JSON.stringify(["x", 5]), true);
  assert.deepEqual(Object.keys(asked.at(-1)[2].read), ["x"]);
  await news.mark(JSON.stringify(["x"]), false);
  assert.deepEqual(asked.at(-1)[2], { unread: ["x"] });
  await news.mute("BBC", true);
  await until(([s, v]) => s === "stories" && JSON.parse(v).muted?.[0] === "BBC");
  await news.track("https://a.test/1");
  await until(([s, v]) => s === "stories" && JSON.parse(v).tracked?.[0]?.id === "track:https://a.test/1");
  // A page connected since is given what stands.
  const met = [];
  news.met((s) => met.push(...s));
  assert.deepEqual(met.map(([s]) => s).sort(), ["marks", "stories"]);
});
