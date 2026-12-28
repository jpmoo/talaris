// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

const sandbox = mkdtempSync(join(tmpdir(), "talaris-weblinks-"));
process.env.TALARIS_DATA_DIR = join(sandbox, "data");
process.env.TALARIS_PROJECTS = join(sandbox, "Projects");
process.env.TALARIS_CONFIG_DIR = join(sandbox, "config");
process.env.TALARIS_STATE_DIR = join(sandbox, "state");
process.env.TALARIS_KEY = randomBytes(32).toString("base64");

// The trash is the desktop's (`gio trash`): here, one that only takes the file away.
mkdirSync(join(sandbox, "bin"));
writeFileSync(join(sandbox, "bin", "gio"), '#!/bin/sh\n[ "$1" = trash ] && rm -- "$2"\n');
chmodSync(join(sandbox, "bin", "gio"), 0o755);
process.env.PATH = `${join(sandbox, "bin")}:${process.env.PATH}`;

const web = await import("../src/weblinks.js");
const files = await import("../src/files.js");
const sealed = await import("../src/sealed-projects.js");
const pages = await import("../src/pages.js");
const canvases = await import("../src/canvases.js");
const projects = await import("../src/projects.js");
const tasks = await import("../src/tasks.js");
const filing = await import("../src/filing.js");
const { getEntity } = await import("../src/entities.js");
const view = await import("../src/calendar-view.js");

after(() => rmSync(sandbox, { recursive: true, force: true }));
(await import("../src/start.js")).startCore();

const urls = (text: string) => web.linksIn(text).map((l) => l.url);

test("links are read from Markdown, HTML and bare addresses, once each, with the name one was given", () => {
  assert.deepEqual(web.linksIn("See [the docs](https://a.org/x) and <https://b.org/y>."), [
    { url: "https://a.org/x", title: "the docs" }, { url: "https://b.org/y", title: "b.org · y" }]);
  assert.deepEqual(web.linksIn("https://a.org/x then [Named](https://www.a.org/x/?utm_source=q)"), [{ url: "https://a.org/x", title: "Named" }]);
  assert.deepEqual(web.linksIn('<a class="k" href="https://a.org/?a=1&amp;b=2">Go</a>'), [{ url: "https://a.org/?a=1&b=2", title: "Go" }]);
});

test("a sentence's punctuation is not the address's, and an address's brackets are", () => {
  assert.deepEqual(urls("(at https://a.org/x), or https://en.wikipedia.org/wiki/Ada_(town)."), ["https://a.org/x", "https://en.wikipedia.org/wiki/Ada_(town)"]);
  assert.deepEqual(urls("[w](https://en.wikipedia.org/wiki/Ada_(town))"), ["https://en.wikipedia.org/wiki/Ada_(town)"]);
});

test("mentions, files, pictures and other schemes are not web links", () => {
  assert.deepEqual(urls("[@Ann](talaris:e_1) [f](talaris-file:Files/a.pdf) ![p](https://a.org/p.png) [j](javascript:alert(1)) mailto:x@y.z"), []);
});

test("a wrapped address is the one inside it", () => {
  assert.deepEqual(urls("https://nam02.safelinks.protection.outlook.com/?url=https%3A%2F%2Fa.org%2Fx&data=1"), ["https://a.org/x"]);
  assert.deepEqual(urls("https://www.google.com/url?q=https://b.org/y&sa=D"), ["https://b.org/y"]);
});

test("a project's links come from its pages, its tasks' notes and its canvases, each saying where", () => {
  const p = projects.createProject("Boat");
  const other = projects.createProject("Shed");
  tasks.syncProjectEntities();
  pages.createPage(p.id, null, "Plan");
  pages.writePage(p.id, "Plan", "Read [Hull](https://a.org/hull) first");
  const e = filing.projectEntity(p.id)!;
  const t = tasks.createTask({ title: "Order wood", description: "From https://wood.example/oak, and [Hull](https://a.org/hull)", projects: [e.id] });
  tasks.createTask({ title: "Elsewhere", description: "https://no.example/", projects: [filing.projectEntity(other.id)!.id] });
  const c = canvases.createChild(p.id, null, "Board");
  const doc = canvases.readCanvas(p.id, c.canvas.id);
  canvases.writeCanvas(p.id, { ...doc, items: [{ id: "n1", x: 0, y: 0, w: 100, h: 50, text: "[Paint](https://paint.example/)" }] });

  const found = web.projectLinks(p.id);
  const by = new Map(found.map((l) => [l.title, l]));
  assert.deepEqual([...by.keys()].sort(), ["Hull", "Paint", "wood.example · oak"]);
  assert.deepEqual(by.get("Hull")!.from.map((f) => f.kind).sort(), ["page", "task"]);
  assert.equal(by.get("wood.example · oak")!.from[0]!.where, t.id);
  assert.match(by.get("Paint")!.from[0]!.updated, /^\d{4}-/);
  assert.deepEqual({ ...by.get("Paint")!.from[0]!, updated: "" }, { kind: "canvas", project: p.id, where: c.canvas.id, title: "Board", updated: "" });
  assert.equal(found.some((l) => l.saved), false);

  // Saved: to a canvas, below what is there; to a task, under its notes; and once only.
  assert.equal(web.saveLink(p.id, { url: "https://new.example/a", title: "New [a]", to: { kind: "canvas", where: c.canvas.id } }).already, false);
  assert.equal(web.saveLink(p.id, { url: "https://new.example/a/", title: "Again", to: { kind: "canvas", where: c.canvas.id } }).already, true);
  const items = canvases.readCanvas(p.id, c.canvas.id).items;
  assert.equal(items.length, 2);
  assert.equal(items[1]!.text, "[New a](https://new.example/a)");
  assert.ok(items[1]!.y >= 50);
  web.saveLink(p.id, { url: "https://t.example/(b)", title: "T", to: { kind: "task", where: t.id } });
  assert.match(tasks.notesOf(getEntity(t.id)), /hull\)\n\n- \[T\]\(https:\/\/t\.example\/%28b%29\)$/);
});

test("saved with nowhere said, a page is a file in the project's Bookmarks; taken off, its file goes", () => {
  const p = projects.createProject("Garden");
  const dir = join(p.folder, "Bookmarks");
  assert.deepEqual(web.saveLink(p.id, { url: "https://a.org/1", title: "One / two: a \"name\"" }),
    { kind: "bookmark", project: p.id, where: 'Bookmarks/One two: a "name".url', title: "Bookmarks", already: false });
  web.saveLink(p.id, { url: "https://a.org/2", title: "" });
  web.saveLink(p.id, { url: "https://a.org/3", title: "a.org · 2" });
  assert.deepEqual(readdirSync(dir).sort(), ['One two: a "name".url', "a.org · 2 2.url", "a.org · 2.url"]);
  assert.equal(readFileSync(join(dir, "a.org · 2.url"), "utf8"), "[InternetShortcut]\r\nURL=https://a.org/2\r\n");
  assert.equal(web.saveLink(p.id, { url: "https://a.org/1?utm_source=x", title: "Again" }).already, true);
  assert.deepEqual(pages.pageTree(p.id), []);
  // Also in a note: once, by the bookmark's name, saying both.
  pages.createPage(p.id, null, "Plan");
  pages.writePage(p.id, "Plan", "[else](https://a.org/2)");
  const two = web.projectLinks(p.id).find((l) => l.url === "https://a.org/2")!;
  assert.equal(two.title, "a.org · 2");
  assert.deepEqual(two.from.map((f) => f.kind).sort(), ["bookmark", "page"]);
  assert.ok(two.saved);
  assert.deepEqual(web.unsaveLink(p.id, "https://a.org/1"), { removed: true });
  assert.deepEqual(web.unsaveLink(p.id, "https://a.org/1"), { removed: false });
  assert.equal(readdirSync(dir).length, 2);
});

test("the Library lists a bookmark with its address, and keeps its ending when it is renamed", () => {
  const p = projects.createProject("Listed");
  web.saveLink(p.id, { url: "https://a.org/1", title: "One" });
  const row = files.listFiles({ project: p.id }).rows.find((r) => r.type === "bookmark")!;
  assert.equal(row.url, "https://a.org/1");
  assert.equal(row.path, "Bookmarks/One.url");
  files.renameFile(p.id, row.path!, "Version 1.2");
  assert.ok(existsSync(join(p.folder, "Bookmarks", "Version 1.2.url")));
  assert.equal(web.projectLinks(p.id)[0]!.title, "Version 1.2");
});

test("an encrypted project's bookmarks are sealed, and still read", () => {
  const p = projects.createProject("Private");
  web.saveLink(p.id, { url: "https://before.example/", title: "Before" });
  sealed.startSealing();
  sealed.setProjectEncrypted(p.id, true);
  web.saveLink(p.id, { url: "https://after.example/", title: "After" });
  for (const f of ["Before", "After"]) assert.doesNotMatch(readFileSync(join(p.folder, "Bookmarks", `${f}.url`), "utf8"), /example/);
  assert.deepEqual(web.projectLinks(p.id).map((l) => l.url).sort(), ["https://after.example/", "https://before.example/"]);
});

test("what is not a web address, or not there, is refused", () => {
  const p = projects.createProject("Refused");
  assert.throws(() => web.saveLink(p.id, { url: "javascript:alert(1)" }), /web address/);
  assert.throws(() => web.saveLink(p.id, { url: "https://a.org", to: { kind: "page", where: "No such page" } }), /no page/);
  assert.deepEqual(pages.pageTree(p.id), []);
});

test("an event's links: the one that joins it first and once, without the invitation's dial-in and help", () => {
  const notes = "Agenda: https://docs.example/agenda\nJoin https://acme.zoom.us/j/123?pwd=x\nhttps://acme.zoom.us/u/abc (numbers)\nhttps://acme.zoom.us/j/123";
  assert.deepEqual(web.eventLinks("https://acme.zoom.us/j/123?pwd=x", notes), [
    { url: "https://acme.zoom.us/j/123?pwd=x", title: "Join Zoom", meeting: true },
    { url: "https://docs.example/agenda", title: "docs.example · agenda", meeting: false }]);
  assert.deepEqual(web.eventLinks("", "https://teams.microsoft.com/l/meetup-join/19%3a/0 https://aka.ms/JoinTeamsMeeting https://teams.microsoft.com/meetingOptions/?x=1").map((l) => l.title), ["Join Teams"]);
});

test("today's events with links, by when they start, all-day ones last; other days' and linkless ones not", () => {
  const at = new Date(2026, 11, 27, 9), h = (n: number, d = 27) => new Date(2026, 11, d, n).getTime();
  const ev = (title: string, start: number, end: number, more = {}) => ({ calendar: "c1", uid: title, title, start, end, location: "https://meet.google.com/abc-defg-hij", ...more });
  view.publish({ from: h(0, 1), to: h(0, 31), calendars: [{ id: "c1", name: "Work" }], items: [
    ev("Late", h(15), h(16)), ev("Early", h(8), h(9)), ev("Day", h(0), h(0, 28), { allDay: true }),
    ev("Yesterday", h(9, 26), h(10, 26)), ev("Yesterday all day", h(0, 26), h(0), { allDay: true }), ev("Bare", h(11), h(12), { location: "Room 4" })] });
  assert.deepEqual(web.todayLinks(at).map((e) => e.title), ["Early", "Late", "Day"]);
});
