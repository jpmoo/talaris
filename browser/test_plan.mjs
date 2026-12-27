// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// What the add-on decides (addon/plan.js), checked alone.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const P = vm.runInNewContext(`${readFileSync(new URL("./addon/plan.js", import.meta.url), "utf8")};Plan`, { URL });
const plain = (x) => JSON.parse(JSON.stringify(x));
const tab = (id, project, more = {}) => ({ id, project, active: false, hidden: false, pinned: false, used: id, ...more });

test("a window turned: its project's tabs shown, the last used of them gone to, others put away; no project's stay", () => {
  const t = [tab(1, "a", { active: true }), tab(2, "a"), tab(3, "b", { hidden: true }), tab(4, "b", { hidden: true }), tab(5, null), tab(6, "a", { pinned: true })];
  assert.deepEqual(plain(P.turn(t, "b")), { show: [3, 4], hide: [1, 2], activate: 4, blank: false });
  assert.deepEqual(plain(P.turn(t, "a")), { show: [], hide: [], activate: null, blank: false });
});
test("a project with no tab here gets one, unless the tab in front is no project's", () => {
  assert.equal(P.turn([tab(1, "a", { active: true })], "c").blank, true);
  assert.deepEqual(plain(P.turn([tab(1, "a"), tab(5, null, { active: true })], "c")), { show: [], hide: [1], activate: null, blank: false });
});
test("which windows turn: none where projects have desktops of their own; else those holding its tabs, or the last used", () => {
  const w = [{ id: 1, used: 5, tabs: [{ project: "a" }] }, { id: 2, used: 9, tabs: [{ project: "a" }, { project: "b" }] }];
  assert.deepEqual(plain(P.turning(w, "a", { oneDesktop: false })), []);
  assert.deepEqual(plain(P.turning(w, "a", { oneDesktop: true })), [1, 2]);
  assert.deepEqual(plain(P.turning(w, "z", { oneDesktop: true })), [2]);
  assert.deepEqual(plain(P.turning(w, "b", { follow: "always" })), [2]);
  assert.deepEqual(plain(P.turning(w, "b", { follow: "never", oneDesktop: true })), []);
});
test("closed tabs kept by project, web pages only, three sets, the same set once", () => {
  const by = plain(P.byProject([{ project: "a", url: "https://x.org/", title: "X" }, { project: "a", url: "about:newtab", title: "" }, { project: null, url: "https://y.org/" }]));
  assert.deepEqual(by, { a: [{ url: "https://x.org/", title: "X" }] });
  let s = [];
  for (const n of [1, 2, 3, 4, 3]) s = P.keepSet(s, [{ url: `https://${n}/` }], n);
  assert.deepEqual(plain(s.map((x) => x.tabs[0].url)), ["https://3/", "https://4/", "https://2/"]);
  assert.equal(P.keepSet(s, [], 9), s);
});
test("banks, health records, password managers, your own list and what is no web page are kept from Morgan", () => {
  for (const u of ["https://www.chase.com/x", "https://online.citibank.com", "https://www.bankofamerica.com", "https://my.firstbank.com/", "https://mychart.example.org", "about:config", "file:///etc/passwd", "nonsense"]) assert.equal(P.kept(u), true, u);
  for (const u of ["https://purchase.example.com", "https://en.wikipedia.org/wiki/Bank", "https://example.com", "https://riverbanks.org"]) assert.equal(P.kept(u), false, u);
  assert.equal(P.kept("https://hr.example.com/me", ["https://example.com/"]), true);
  assert.equal(P.kept("https://notexample.com/", ["example.com"]), false);
});
