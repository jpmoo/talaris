// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
import assert from "node:assert/strict";
import { test } from "node:test";
import { Runtime, World, dropClip, takeClip, type Doc, type Host, type Library, type Obj, type Ref, type Value } from "../src/index.js";

/** A host that keeps a clock of its own and writes down what it was asked to do. */
function host(start = new Date(2026, 11, 21, 9, 0, 0).getTime()) {
  const said: string[] = [];
  const errors: string[] = [];
  const answers: (string | null)[] = [];
  let clock = start;
  let settled = 0;
  const h: Host & { said: string[]; errors: string[]; answers: (string | null)[]; settledCount: () => number; at: (ms: number) => void } = {
    now: () => clock,
    sleep: async (ms) => { clock += ms; },
    say: (_on, t) => said.push(`say ${t}`),
    notify: (t) => said.push(`notify ${t}`),
    log: (_o, _l, t) => said.push(t),
    zoom: (r) => said.push(`zoom ${r.id}`),
    ask: async (q, choices) => { said.push(`ask ${q}${choices ? " [" + choices.join("|") + "]" : ""}`); return answers.shift() ?? null; },
    error: (o, line, m) => errors.push(`${o.id}:${line} ${m}`),
    settled: () => { settled++; },
    said, errors, answers,
    settledCount: () => settled,
    at: (ms) => { clock = ms; },
  };
  return h;
}

const note = (id: string, text: string, extra: Partial<Obj> = {}): Obj => ({ id, x: 0, y: 0, w: 200, h: 100, text, ...extra });
const ref = (id: string): Ref => ({ ref: "item", id });

function canvas(doc: Partial<Doc>, h = host(), library?: Library) {
  const world = new World({ id: "cv1", title: "Test", items: [], links: [], regions: [], ...doc } as Doc);
  if (library) world.library = library;
  return { world, h, rt: new Runtime(world, h) };
}

const item = (w: World, id: string) => w.doc.items.find((i) => i.id === id)!;

test("a kanban card: done, into the region, and the total keeps itself", async () => {
  const { world, rt, h } = canvas({
    "talaris:script": `attribute status, text, default "open"

when I receive "tally"
  set text of item "Total" to join "Open: " (count of items where status of it is "open" and kind of it is "note" and name of it is not "Total")
end
`,
    items: [
      note("a", "Write report", { "talaris:script": 'when clicked\n  set status of me to "done"\n  glide me to region "Done" in 0.5 seconds\n  broadcast "tally"\nend\n' }),
      note("b", "Call Ann"),
      note("t", "Total"),
    ],
    regions: [{ id: "r1", title: "Done", members: [] }],
  });
  await rt.clicked(ref("a"));
  assert.deepEqual(h.errors, []);
  assert.equal((item(world, "a")["talaris:attrs"] as Record<string, unknown>).status, "done");
  assert.deepEqual(world.doc.regions[0]!.members, ["a"]);
  assert.equal(item(world, "t").text, "Open: 1");
  assert.equal(h.settledCount(), 2, "once at the glide's wait, once at the end");
});

test("a message goes up: the item, its region, the canvas", async () => {
  const { rt, h } = canvas({
    "talaris:script": 'when clicked\n  log join "canvas heard " name of the clicked item\nend\n',
    items: [
      note("b", "Own one", { "talaris:script": 'when clicked\n  log "my own"\nend\n' }),
      note("c", "Passes", { "talaris:script": 'when clicked\n  log "mine, then"\n  pass\nend\n' }),
      note("d", "In a region"),
      note("e", "Plain"),
    ],
    regions: [{ id: "r1", title: "Box", members: ["d"], "talaris:script": 'when clicked\n  log join "region heard " name of the clicked item\n  pass\nend\n' }],
  });
  for (const id of ["b", "c", "d", "e"]) await rt.clicked(ref(id));
  assert.deepEqual(h.errors, []);
  assert.deepEqual(h.said, [
    "my own",
    "mine, then", "canvas heard Passes",
    "region heard In a region", "canvas heard In a region",
    "canvas heard Plain",
  ]);
});

test("a hat's condition: not holding, the message goes on up", async () => {
  const { rt, h } = canvas({
    "talaris:script": 'when clicked\n  log "canvas"\nend\n',
    items: [note("a", "A", { "talaris:script": 'when clicked if fill of me is "red"\n  log "red one"\nend\n' })],
  });
  await rt.clicked(ref("a"));
  assert.deepEqual(h.said, ["canvas"]);
});

test("attributes: its own, then the declared default", async () => {
  const { rt, h } = canvas({
    "talaris:script": 'attribute priority, number, default 3\n',
    items: [
      note("u", "Urgent", { fill: "#ff0", "talaris:attrs": { priority: 1 } }),
      note("x", "Runner", { "talaris:script": [
        "when clicked",
        '  log fill of item "Urgent"',
        '  log priority of item "Urgent"',
        "  log priority of me",
        "end", ""].join("\n") }),
    ],
  });
  await rt.clicked(ref("x"));
  assert.deepEqual(h.errors, []);
  assert.deepEqual(h.said, ["#ff0", "1", "3"]);
});

test("lists: items where, sums, sorted, for each, attributes of a list", async () => {
  const { rt, h } = canvas({
    items: [
      note("a", "A", { "talaris:attrs": { cost: 5, kind2: "x" } }),
      note("b", "B", { "talaris:attrs": { cost: 7 } }),
      note("c", "C", { "talaris:attrs": { cost: 1 } }),
      note("r", "Runner", { "talaris:script": [
        "when clicked",
        "  log sum of cost of items",
        "  log count of items where cost of it > 2",
        "  log name of first of sorted (items where cost of it > 0) by cost",
        "  log max of cost of items",
        "  set n to 0",
        "  for each i in items where cost of it is not empty",
        "    change n by cost of i",
        "  end",
        "  log n",
        '  set fill of items where cost of it > 4 to "red"',
        '  log count of items where fill of it is "red"',
        "end", ""].join("\n") }),
    ],
  });
  await rt.clicked(ref("r"));
  assert.deepEqual(h.errors, []);
  assert.deepEqual(h.said, ["13", "2", "C", "7", "13", "2"]);
});

test("when … changes answers a script's change, and a loop of them is stopped", async () => {
  const { world, rt, h } = canvas({
    items: [
      note("a", "A", { "talaris:script": 'when status changes\n  if status of me is "done"\n    set fill of me to "green"\n  end\nend\nwhen clicked\n  set status of me to "done"\nend\n' }),
      note("b", "B", { "talaris:script": "when x changes\n  change x of me by 1\nend\nwhen clicked\n  change x of me by 1\nend\n" }),
    ],
  });
  await rt.clicked(ref("a"));
  assert.equal(item(world, "a").fill, "green");
  await rt.clicked(ref("b"));
  assert.match(h.errors.join("\n"), /set each other off more than 8 deep/);
});

test("regions hear items enter and leave", async () => {
  const { rt, h } = canvas({
    items: [note("a", "Card", { "talaris:script": 'when clicked\n  put me in region "Doing"\n  put me in region "Done"\nend\n' })],
    regions: [
      { id: "r1", title: "Doing", members: [], "talaris:script": 'when an item enters\n  set entered of the item to today\n  log join "in Doing: " name of the item\nend\nwhen an item leaves\n  log join "out of Doing: " name of the item\nend\n' },
      { id: "r2", title: "Done", members: [], "talaris:script": 'when an item enters\n  log join "days in Doing: " days since entered of the item\nend\n' },
    ],
  });
  await rt.clicked(ref("a"));
  assert.deepEqual(h.errors, []);
  assert.deepEqual(h.said, ["in Doing: Card", "out of Doing: Card", "days in Doing: 0"]);
});

test("the heartbeat: whole intervals, all together, and nothing caught up", async () => {
  const h = host(new Date(2026, 11, 21, 9, 0, 0).getTime());
  const { rt } = canvas({
    "talaris:script": 'every 2 seconds\n  log "canvas beat"\nend\nat "9:01" on "weekdays"\n  log "nine oh one"\nend\n',
    items: [
      note("p", "Task", { "talaris:script": 'every 2 seconds\n  log join "beat " name of me\nend\n' }),
    ],
  }, h);
  const start = h.now();
  await rt.beat(start); // before opening: nothing
  assert.deepEqual(h.said, []);
  await rt.opened();
  await rt.beat(start + 1000);
  assert.deepEqual(h.said, []);
  await rt.beat(start + 2000);
  assert.deepEqual(h.said.sort(), ["beat Task", "canvas beat"]);
  h.said.length = 0;
  await rt.closing();
  await rt.beat(start + 60_000);
  assert.deepEqual(h.said, [], "closed: no beats");
  h.at(start + 60_000);
  await rt.opened();
  await rt.beat(start + 61_000);
  assert.deepEqual(h.said, [], "opening doesn't catch up what it missed: 9:01 went by while closed");
  await rt.beat(start + 62_000);
  assert.ok((h.said as string[]).includes("canvas beat"));
});

test("an at hat fires when the clock passes its time", async () => {
  const h = host(new Date(2026, 11, 21, 8, 59, 59).getTime()); // a Monday
  const { rt } = canvas({ "talaris:script": 'at "9:00" on "weekdays"\n  log "nine"\nend\nat "9:00" on "weekends"\n  log "no"\nend\n' }, h);
  await rt.opened();
  await rt.beat(h.now() + 1000);
  assert.deepEqual(h.said, ["nine"]);
});

test("limits: a loop that never ends, and a script with a mistake doesn't run", async () => {
  const { rt, h } = canvas({
    items: [
      note("a", "A", { "talaris:script": "when clicked\n  set n to 0\n  repeat until n < 0\n    change n by 1\n  end\nend\n" }),
      note("b", "B", { "talaris:script": "when clicked\n  log \"hi\"\n  frob\nend\n" }),
      note("c", "C", { "talaris:script": "when clicked\n  log 1 / 0\nend\n" }),
    ],
  });
  await rt.clicked(ref("a"));
  assert.match(h.errors[0]!, /^a:3 This loop went round 10,000 times/);
  await rt.clicked(ref("b"));
  assert.deepEqual(h.said, [], "a script with an error doesn't run");
  assert.match(rt.problems().map((p) => p.problems[0]!.message).join(), /“frob” isn't a block/);
  await rt.clicked(ref("c"));
  assert.match(h.errors[1]!, /^c:2 Can't divide by 0/);
});

test("dates: due, days until, shown as", async () => {
  const h = host(new Date(2026, 11, 21, 9, 30).getTime());
  const { rt } = canvas({
    items: [note("a", "A", { "talaris:attrs": { due: { date: new Date(2026, 11, 18).getTime() } }, "talaris:script": [
      "when clicked",
      "  if due of me is before today",
      '    log "late"',
      "  end",
      "  log days since due of me",
      '  log days until date "2026-12-25"',
      '  log today + 3 days as "Monday, Jan 15"',
      '  log now as "9:30 PM"',
      "  log weekday of today",
      '  if date "2026-12-23" is this week',
      '    log "this week"',
      "  end",
      "end", ""].join("\n") })],
  }, h);
  await rt.clicked(ref("a"));
  assert.deepEqual(h.errors, []);
  assert.deepEqual(h.said, ["late", "3", "4", "Thursday, Dec 24", "9:30 AM", "Monday", "this week"]);
});

test("messages along connectors, stopped on the way, and asking which way", async () => {
  const { rt, h } = canvas({
    items: [
      note("s", "Start", { "talaris:script": 'when clicked\n  send "pulse" along outgoing with 1\n  ask "Which way?" along outgoing\n  log join "picked " name of to of answer\nend\n' }),
      note("y", "Yes side", { "talaris:script": 'when I receive "pulse"\n  log join "yes got " message value\nend\n' }),
      note("n", "No side", { "talaris:script": 'when I receive "pulse"\n  log "no got it"\nend\n' }),
    ],
    links: [
      { id: "l1", from: "s", to: "y", label: "Yes" },
      { id: "l2", from: "s", to: "n", label: "No", "talaris:script": "when a message passes\n  stop the message\nend\n" },
    ],
  });
  h.answers.push("No");
  await rt.clicked(ref("s"));
  assert.deepEqual(h.errors, []);
  assert.deepEqual(h.said, ["yes got 1", "ask Which way? [Yes|No]", "picked No side"]);
});

test("the Library: a card's fields, and off when the canvas doesn't allow it", async () => {
  const fields: Record<string, Value> = { status: "open" };
  const lib: Library = { get: (_e, f) => fields[f] ?? null, set: (_e, f, v) => { fields[f] = v; } };
  const doc = { items: [{ id: "c", kind: "card", entity: "e1", x: 0, y: 0, w: 1, h: 1, "talaris:script": 'when clicked\n  set status of card to "done"\nend\n' } as Obj] };
  const a = canvas(doc, host(), lib);
  await a.rt.clicked(ref("c"));
  assert.equal(fields.status, "done");
  const b = canvas(JSON.parse(JSON.stringify(doc)));
  await b.rt.clicked(ref("c"));
  assert.match(b.h.errors[0] ?? b.rt.problems()[0]?.problems[0]?.message ?? "", /doesn't allow Library blocks/);
});

test("stamps, a timeline, and a tour", async () => {
  const { world, rt, h } = canvas({
    items: [
      note("d", "Decision", { fill: "green", "talaris:attrs": { type: "decision" } }),
      note("a", "A", { "talaris:attrs": { start: 30, tour: 2 } }),
      note("b", "B", { "talaris:attrs": { start: 10 } }),
      note("c", "C", { "talaris:attrs": { start: 20 } }),
      note("go", "Go", { "talaris:script": [
        "when clicked",
        '  stamp the selection like item "Decision"',
        "  arrange items where start of it is not empty by start along x from 0 to 1000",
        '  set tour of item "B" to 1',
        "  zoom to next in tour",
        "  zoom to next in tour",
        "  zoom to next in tour",
        "end", ""].join("\n") }),
    ],
  });
  world.selection = ["a", "b"];
  await rt.clicked(ref("go"));
  assert.deepEqual(h.errors, []);
  assert.equal(item(world, "a").fill, "green");
  assert.equal((item(world, "b")["talaris:attrs"] as Record<string, unknown>).type, "decision");
  assert.deepEqual(["b", "c", "a"].map((id) => item(world, id).x), [0, 500, 1000]);
  assert.deepEqual(h.said, ["zoom b", "zoom a", "zoom b"].map((s) => s), "B (1) then A (2), and round again");
});

test("making things: create, connect, and the new item", async () => {
  const { world, rt, h } = canvas({
    items: [note("m", "Maker", { x: 100, y: 50, "talaris:script": 'when clicked\n  create note "Call Ann"\n  connect me to the new item with label "next"\n  log name of the new item\nend\n' })],
  });
  await rt.clicked(ref("m"));
  assert.deepEqual(h.errors, []);
  const made = world.doc.items[1]!;
  assert.equal(made.text, "Call Ann");
  assert.equal(made.x, 340, "beside the maker");
  assert.equal(world.doc.links[0]!.label, "next");
  assert.deepEqual(h.said, ["Call Ann"]);
});

test("a scrap: taken, kept, made again by name, and each copy its own", async () => {
  const from = {
    id: "cv0", title: "Bits", regions: [],
    items: [
      note("n", "0", { x: 40, y: 40, fill: "#abc", "talaris:attrs": { step: 2 }, "talaris:script": "when clicked\n  change text of me by step of me\nend\n" }),
      note("k", "Count", { x: 40, y: 200 }),
      note("far", "Not taken", { x: 900, y: 900 }),
    ],
    links: [{ id: "l1", from: "n", to: "k" }, { id: "l2", from: "n", to: "far" }],
  } as Doc;
  const clip = takeClip(from, ["n", "k"], "pB")!;
  assert.deepEqual([clip.items.map((i) => [i.x, i.y]), clip.links.length], [[[0, 0], [0, 160]], 1]);
  const { world, rt, h } = canvas({
    items: [note("m", "Maker", { "talaris:script": 'when clicked\n  create scrap "counter" at 500 60\n  log text of the new item\nend\nwhen I receive "no"\n  create scrap "Nothing"\nend\n' })],
  });
  world.scraps = () => [{ name: "Counter", clip: { ...clip, items: [note("x", "elsewhere")] } }, { name: "Counter", here: true, clip }];
  const brought: number[] = [];
  world.broughtIn = (_s, items) => { brought.push(items.length); };
  await rt.clicked(ref("m"));
  await rt.clicked(ref("m"));
  assert.deepEqual(h.errors, []);
  assert.deepEqual([h.said, brought], [["0", "0"], [2, 2]], "this canvas's own first");
  const [, a, , b] = world.doc.items;
  assert.deepEqual([a!.x, a!.y, a!.fill], [500, 60, "#abc"]);
  assert.equal(world.doc.links[0]!.from, a!.id);
  rt.reload();
  await rt.clicked(ref(a!.id));
  assert.deepEqual([a!.text, b!.text, from.items[0]!.text], ["2", "0", "0"]);
  await rt.broadcast("no");
  assert.match(JSON.stringify(h.errors), /no scrap named/);
});

test("what a copy is: a child canvas a link to it, a card its card still, a note no one's, a map its own", () => {
  const doc = {
    items: [
      note("c", "", { kind: "canvas", canvas: "cv9" }), note("e", "", { kind: "card", entity: "e1" }), note("n", "Ann", { entity: "e2" }),
      note("top", "Map", { mind: { flow: "right" } }), note("kid", "Branch", { mind: { parent: "top", order: 0 } }), note("leaf", "Leaf", { mind: { parent: "kid", order: 0 } }),
      note("ink", "", { kind: "ink" }),
    ],
    links: [], regions: [{ id: "r", title: "Box", members: ["c", "n"] }],
  } as Doc;
  const c = takeClip(doc, ["r", "e", "kid", "leaf", "ink"], "pA")!;
  let n = 0;
  const into = { items: [], links: [], regions: [] } as unknown as Doc;
  const made = dropClip(into, c, 10, 10, (p) => `${p}${n++}`);
  const by = (text: string) => made.items.find((i) => i.text === text)!;
  assert.deepEqual(made.items.map((i) => [i.kind, i.canvas, i.project, i.entity]), [["canvas-link", "cv9", "pA", undefined], ["card", undefined, undefined, "e1"], [undefined, undefined, undefined, undefined], [undefined, undefined, undefined, undefined], [undefined, undefined, undefined, undefined]]);
  assert.deepEqual([by("Branch").mind, by("Leaf").mind], [{ order: 0 }, { parent: by("Branch").id, order: 0 }]);
  assert.deepEqual(made.regions[0]!.members, [made.items[0]!.id, by("Ann").id]);
  assert.equal(takeClip(doc, ["ink"], "pA"), null);
});

test("a wait lets the canvas go on, and closing stops what is waiting", async () => {
  let release: () => void = () => {};
  const h = host();
  h.sleep = () => new Promise<void>((r) => { release = r; });
  const { rt } = canvas({
    items: [
      note("a", "A", { "talaris:script": 'when clicked\n  wait 10 seconds\n  log "after the wait"\nend\n' }),
      note("b", "B", { "talaris:script": 'when clicked\n  log "b meanwhile"\nend\n' }),
    ],
  }, h);
  const waiting = rt.clicked(ref("a"));
  await rt.clicked(ref("b"));
  assert.deepEqual(h.said, ["b meanwhile"]);
  await rt.closing();
  release();
  await waiting;
  assert.deepEqual(h.said, ["b meanwhile"], "stopped while it waited");
});

test("a message along a connector waits to arrive while the page draws it going, and the script goes on after", async () => {
  const h = host();
  const went: string[] = [];
  h.travel = async (link, backward) => { went.push(`${link.id}${backward ? " back" : ""}`); await new Promise((r) => setTimeout(r, 300)); };
  const { rt } = canvas({
    items: [
      note("s", "Start", { "talaris:script": 'when clicked\n  send "pulse" along outgoing\n  log "after"\nend\n' }),
      note("y", "Yes", { "talaris:script": 'when I receive "pulse"\n  log "arrived"\nend\n' }),
    ],
    links: [{ id: "l1", from: "s", to: "y" }],
  }, h);
  await rt.clicked(ref("s"));
  assert.deepEqual(h.errors, [], "a wait, not work: no time limit tripped");
  assert.deepEqual(went, ["l1"]);
  assert.deepEqual(h.said, ["arrived", "after"]);
});

test("which scrap a piece came from is not its copy's", () => {
  const from = { id: "sc_1", saved: 1, put: "p" };
  const doc = { items: [{ id: "a", x: 0, y: 0, w: 9, h: 9, "talaris:scrap": from }], links: [], regions: [{ id: "r", members: ["a"], title: "R", "talaris:scrap": from }] } as unknown as Doc;
  const c = takeClip(doc, ["r"], "pA")!;
  assert.equal("talaris:scrap" in c.items[0]! || "talaris:scrap" in c.regions[0]!, false);
  assert.equal(c.regions[0]!.title, "R");
  assert.deepEqual(doc.items[0]!["talaris:scrap"], from);
});
