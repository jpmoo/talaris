// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// What was written in last, in any project (recent.ts): newest first, each with where it is; a folder of pages with
// no page of its own is not one.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

const sandbox = mkdtempSync(join(tmpdir(), "talaris-recent-"));
process.env.TALARIS_DATA_DIR = join(sandbox, "data");
process.env.TALARIS_PROJECTS = join(sandbox, "Projects");
process.env.TALARIS_CONFIG_DIR = join(sandbox, "config");
process.env.TALARIS_STATE_DIR = join(sandbox, "state");
process.env.TALARIS_KEY = randomBytes(32).toString("base64");

const projects = await import("../src/projects.js");
const pages = await import("../src/pages.js");
const canvases = await import("../src/canvases.js");
const recent = await import("../src/recent.js");
after(() => rmSync(sandbox, { recursive: true, force: true }));

projects.ensureHome();
const plan = projects.createProject("Plan");
const trip = projects.createProject("Trip");
const at = (pid: string, path: string, secondsAgo: number) => {
  const t = new Date(Date.now() - secondsAgo * 1000);
  utimesSync(join(projects.findProject(pid).folder, pages.pageLocation(pid, path)), t, t);
};

test("pages, newest first, across projects, with the pages they are inside", () => {
  pages.writePage(plan.id, "Budget", "Money.");
  pages.createPage(plan.id, "Budget", "Spring");
  pages.writePage(plan.id, "Budget/Spring", "Spring money.");
  pages.writePage(trip.id, "Packing", "Socks.");
  at(plan.id, "Budget", 300);
  at(plan.id, "Budget/Spring", 100);
  at(trip.id, "Packing", 200);
  const got = recent.recentlyEdited("page", 5);
  assert.deepEqual(got.map((r) => [r.project.name, ...r.within, r.title]), [["Plan", "Budget", "Spring"], ["Trip", "Packing"], ["Plan", "Budget"]]);
  assert.equal(recent.recentlyEdited("page", 1).length, 1);
});

test("a folder of pages with no page of its own is not listed", () => {
  pages.writePage(trip.id, "Days/Monday", "Museum.");
  const titles = recent.recentlyEdited("page", 20).map((r) => r.title);
  assert.ok(titles.includes("Monday"));
  assert.ok(!titles.includes("Days"), titles.join(", "));
});

test("canvases, with the canvases they are inside", () => {
  const top = canvases.createChild(plan.id, null, "Board");
  canvases.createChild(plan.id, top.canvas.id, "Ideas");
  const got = recent.recentlyEdited("canvas", 5);
  const ideas = got.find((r) => r.title === "Ideas");
  assert.ok(ideas);
  assert.deepEqual([ideas.project.name, ...ideas.within], ["Plan", "Board"]);
});
