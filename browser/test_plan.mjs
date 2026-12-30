// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// What the add-on decides (addon/plan.js), checked alone.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const P = vm.runInNewContext(`${readFileSync(new URL("./addon/plan.js", import.meta.url), "utf8")};Plan`, { URL });
const D = vm.runInNewContext(`${readFileSync(new URL("./addon/docs.js", import.meta.url), "utf8")};Docs`, { URL, AbortSignal });
const S = vm.runInNewContext(`${readFileSync(new URL("./addon/settle.js", import.meta.url), "utf8")};Settle`, { URL, setTimeout, clearTimeout });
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
test("where Google gives a document's words: its account kept, the sheet in front, and nothing else's address", () => {
  const id = "195j9eDD3ccgjQRttHhJPymLJUCOUjs-jmwTrekvdjFE", g = "https://docs.google.com";
  assert.equal(D.exportOf(`${g}/document/d/${id}/edit?tab=t.0#heading=h.1`), `${g}/document/d/${id}/export?format=txt`);
  assert.equal(D.exportOf(`${g}/document/u/1/d/${id}/edit`), `${g}/document/u/1/d/${id}/export?format=txt`);
  assert.equal(D.exportOf(`${g}/presentation/d/${id}/edit#slide=id.p`), `${g}/presentation/d/${id}/export/txt`);
  assert.equal(D.exportOf(`${g}/spreadsheets/d/${id}/edit?gid=7#gid=42`), `${g}/spreadsheets/d/${id}/export?format=csv&gid=42`);
  for (const u of [`${g}/document/u/0/`, `${g}/forms/d/${id}/edit`, `https://docs.google.com.evil.org/document/d/${id}/edit`, `http://docs.google.com/document/d/${id}`, "nonsense"]) assert.equal(D.exportOf(u), "", u);
});
test("a document's words tidied; a page to sign in, a refusal and no answer are none", async () => {
  const at = "https://docs.google.com/document/d/195j9eDD3ccgjQRttHhJPymLJUCOUjs-jmwTrekvdjFE/edit";
  const says = (type, body, ok = true) => async () => ({ ok, headers: new Map([["content-type", type]]), text: async () => body });
  assert.equal(await D.read(at, says("text/plain; charset=utf-8", "\uFEFFTitle\r\n\r\n\r\n\r\nWords")), "Title\n\nWords");
  assert.equal(await D.read(at, says("text/html", "<html>Sign in")), null);
  assert.equal(await D.read(at, says("text/plain", "", false)), null);
  assert.equal(await D.read(at, async () => { throw new Error("offline"); }), null);
});

/** Settling, on a clock of the test's own: `pass(seconds)`. */
function settling(tab) {
  let at = 0, due = [];
  const it = { tab, text: "words", sent: [], reads: 0, more: {} };
  const idle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  it.s = S.make({ front: async () => it.tab, may: (t) => !t.url.includes("bank"), read: async () => { it.reads++; return { text: it.text, ...it.more }; }, send: (p) => { it.sent.push(p); }, now: () => at,
    later: (f, ms) => { const d = { f, t: at + ms }; due.push(d); return d; }, never: (d) => { due = due.filter((x) => x !== d); } });
  it.pass = async (s) => { const end = at + s * 1000; for (;;) { const d = due.filter((x) => x.t <= end).sort((a, b) => a.t - b.t)[0]; if (!d) break; due = due.filter((x) => x !== d); at = d.t; d.f(); await idle(); } at = end; };
  it.go = async (t) => { it.tab = t; it.s.look(); await idle(); };
  it.told = async (n) => { it.s.told(n); await idle(); };
  return it;
}
const at = (url) => ({ url, title: url });
test("a page is read once settled on, and again only if its words changed; nothing while off", async () => {
  const it = settling(at("https://a.org/x"));
  await it.go(it.tab);
  await it.pass(600);
  assert.equal(it.reads, 0);
  await it.told(120);
  await it.pass(119);
  assert.equal(it.sent.length, 0);
  await it.pass(2);
  assert.deepEqual(plain(it.sent), [{ url: "https://a.org/x", title: "https://a.org/x", text: "words" }]);
  await it.pass(119);
  assert.deepEqual([it.reads, it.sent.length], [2, 1]);
  it.text = "more words";
  await it.pass(120);
  assert.equal(it.sent.length, 2);
  await it.told(0);
  await it.pass(5000);
  assert.equal(it.sent.length, 2);
});
test("a look away of under a minute goes on where it was; a longer one, or another page, starts over", async () => {
  const a = at("https://a.org/x"), it = settling(a);
  await it.told(120);
  await it.pass(100);
  await it.go(null);
  await it.pass(30);
  await it.go(at("https://a.org/x#lower"));
  await it.pass(21);
  assert.equal(it.sent.length, 1);
  await it.go(at("https://a.org/y"));
  await it.pass(100);
  await it.go(null);
  await it.pass(61);
  await it.go(at("https://a.org/y"));
  await it.pass(100);
  assert.equal(it.sent.length, 1);
  await it.pass(21);
  assert.equal(it.sent.length, 2);
  await it.go(at("https://bank.org/"));
  await it.pass(500);
  assert.equal(it.sent.length, 2);
});
test("of Gmail, a message open or being written, never the list", () => {
  const g = "https://mail.google.com/mail/u/0/";
  assert.ok(S.onlyMail(g) && S.onlyMail(`${g}#inbox`) && S.onlyMail(`${g}#label/Work`) && !S.onlyMail("https://a.org/#inbox"));
  assert.ok(!S.onlyMail(`${g}#inbox/FMfcgzQcqtXyLmNoPqRsTuVw`) && !S.onlyMail(`${g}#inbox?compose=new`));
  assert.equal(S.pageOf(`${g}#inbox?compose=new`), S.pageOf(`${g}#inbox?compose=CllgCJ`));
  assert.notEqual(S.pageOf(`${g}#inbox/A`), S.pageOf(`${g}#inbox/B`));
});
test("an email sent is told with its last words; one put away is not", async () => {
  const g = "https://mail.google.com/mail/u/0/", letter = (c) => ({ id: 7, url: `${g}#inbox?compose=${c}`, title: "Gmail" }), it = settling(letter("new"));
  it.more = { title: "Mooring", writing: true };
  await it.told(20);
  await it.pass(21);
  assert.deepEqual([it.sent.length, it.sent[0].writing], [1, true]);
  it.text = "words, and more";
  await it.go(letter("CllgCJ"));
  await it.pass(30);
  assert.equal(it.sent.length, 1, "read again as it is written, but not told each time");
  it.more = { title: "Inbox", mailed: true };
  it.text = "a list of mail";
  await it.go({ id: 7, url: `${g}#inbox`, title: "Inbox" });
  await it.pass(5);
  assert.deepEqual(plain(it.sent.slice(1)), [{ title: "Mooring", url: letter("CllgCJ").url, text: "words, and more", sent: true }]);
  await it.pass(300);
  assert.equal(it.sent.length, 2, "once, and the list never");

  const away = settling(letter("new"));
  away.more = { title: "Mooring", writing: true };
  await away.told(20);
  await away.pass(21);
  away.more = { title: "Inbox", mailed: false };
  await away.go({ id: 7, url: `${g}#inbox`, title: "Inbox" });
  await away.pass(60);
  assert.equal(away.sent.length, 1);
});
