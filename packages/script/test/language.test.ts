// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
import assert from "node:assert/strict";
import { test } from "node:test";
import { check, parse, parseExpr, print, printExpr, BLOCKS, COMMANDS, HATS, REPORTERS, type Expr, type Script } from "../src/index.js";

/** Text → tree → text, and no complaint on the way. */
function same(text: string) {
  const p = parse(text);
  assert.deepEqual(p.diagnostics.filter((d) => d.severity === "error"), [], text);
  assert.equal(print(p.script), text);
  return p.script;
}

const hat = (lines: string) => `when clicked\n${lines.split("\n").map((l) => "  " + l).join("\n")}\nend\n`;

// One line for every entry in the table, written the way the printer writes it.
const HAT_SAMPLES: Record<string, string> = {
  "clicked": "when clicked",
  "double-clicked": "when double-clicked",
  "hovered": "when hovered",
  "unhovered": "when no longer hovered",
  "moved": "when moved",
  "resized": "when resized",
  "changes": "when text color changes",
  "connected": "when connected",
  "disconnected": "when disconnected",
  "created": "when created",
  "enters": "when an item enters",
  "leaves": "when an item leaves",
  "receive": 'when I receive "tally"',
  "passes": "when a message passes",
  "opens": "when canvas opens",
  "closes": "when canvas closes",
  "key": 'when key "n" pressed',
  "every": "every 5 minutes",
  "at": 'at "9:00" on "weekdays"',
};

const BLOCK_SAMPLES: Record<string, string> = {
  "if": 'if status of me is "open"',
  "repeat-until": "repeat until x of me > 500",
  "repeat-while": "repeat while count of items in region \"Inbox\" > 0",
  "for-each": "for each task in items where kind of it is \"card\"",
  "repeat": "repeat 3 times",
};

const COMMAND_SAMPLES: Record<string, string> = {
  "set-attr": 'set status of card of the clicked item to "done"',
  "set-var": "set total to 0",
  "change-attr": "change cost of me by -5",
  "change-var": "change total by cost of me",
  "stamp-like": 'stamp the selection like item "Decision"',
  "stamp-with": 'stamp the selection with status "decision", fill "green"',
  "show": 'show item "Hint"',
  "hide": "hide me",
  "say": 'say "Done!" for 2 seconds',
  "flash": "flash me",
  "front": "bring me to front",
  "back": "bring me to back",
  "move-to": "move me to 100 200",
  "move-by": "move me by -10 (y of me / 2)",
  "glide-xy": "glide me to 400 300 in 1 second",
  "glide": 'glide me to region "Done" in 0.5 seconds',
  "resize": "resize me to 200 120",
  "put-in": 'put me in region "Waiting on"',
  "arrange-grid": 'arrange items in region "Ideas" in a grid by name',
  "arrange": "arrange items where kind of it is \"card\" by due along x from 100 to 900 in 1 second",
  "create": 'create note "Call Ann" at 50 60',
  "create-scrap": 'create scrap "Counter" at 50 60',
  "connect": 'connect me to the new item with label "next"',
  "duplicate": "duplicate me",
  "delete": "delete the new item",
  "wait-until": "wait until status of me is \"done\"",
  "wait": "wait 3 seconds",
  "stop-script": "stop this script",
  "stop-all": "stop all",
  "pass": "pass",
  "stop-message": "stop the message",
  "broadcast": 'broadcast "tally" with 5 and wait',
  "send-along": 'send "pulse" along outgoing with 1',
  "send": 'send "refresh" to item "Totals"',
  "ask-along": 'ask "Which way?" along outgoing',
  "ask": 'ask "Ready?" with choices "Yes" "Not yet"',
  "notify": 'notify join "Late: " name of me',
  "play": 'play sound "chime"',
  "log": "log now",
  "open": "open me",
  "go-canvas": 'go to canvas "Planning"',
  "zoom": "zoom to next in tour in 1 second",
};

const REPORTER_SAMPLES: Record<string, string> = {
  "items-where": 'items where status of it is "late"',
  "items-in": 'items in region "Done"',
  "items-connected": "items connected to me",
  "items-from": "items from me",
  "items-to": "items to me",
  "items": "items",
  "item": 'item "Budget"',
  "region": 'region "Q1"',
  "count": "count of items",
  "sum": "sum of cost of items in region \"Q1\"",
  "average": "average of cost of items",
  "min": "min of due of items",
  "max": "max of cost of items",
  "first": "first of sorted items by due",
  "last": "last of items",
  "any": "any of items",
  "sorted": "sorted items by tour",
  "join": 'join "Open: " count of items',
  "round": "round (sum of cost of items / 3)",
  "random": "random 1 to 6",
  "date": 'date "2027-01-15"',
  "time": 'time "9:30"',
  "since": "days since modified of card",
  "until": "hours until due of card",
  "next-tour": "next in tour",
  "previous-tour": "previous in tour",
};

test("every entry in the table has a sample here", () => {
  for (const [list, samples] of [[HATS, HAT_SAMPLES], [BLOCKS, BLOCK_SAMPLES], [COMMANDS, COMMAND_SAMPLES], [REPORTERS, REPORTER_SAMPLES]] as const) {
    for (const e of list) assert.ok(samples[e.id], `no sample for “${e.id}”`);
  }
});

test("every hat reads as itself and back", () => {
  for (const [id, line] of Object.entries(HAT_SAMPLES)) {
    const s = same(`${line}\nend\n`);
    const h = s.stmts[0]!;
    assert.equal(h.k === "hat" && h.id, id, line);
  }
});

test("every C-block reads as itself and back", () => {
  for (const [id, line] of Object.entries(BLOCK_SAMPLES)) {
    const s = same(hat(`${line}\n  hide me\nend`));
    const h = s.stmts[0]!;
    const b = h.k === "hat" ? h.body[0]! : undefined;
    assert.equal(b?.k === "block" && b.id, id, line);
  }
});

test("every stack block reads as itself and back", () => {
  for (const [id, line] of Object.entries(COMMAND_SAMPLES)) {
    const s = same(hat(line));
    const h = s.stmts[0]!;
    const c = h.k === "hat" ? h.body[0]! : undefined;
    assert.equal(c?.k === "cmd" && c.id, id, line);
  }
});

test("every reporter reads as itself and back", () => {
  for (const [id, text] of Object.entries(REPORTER_SAMPLES)) {
    const e = parseExpr(text);
    assert.ok(e, text);
    assert.equal(e.t === "call" ? e.id : `${e.t}:${(e as { a?: Expr }).a ? "" : ""}`, id, text);
    assert.equal(printExpr(e, 0, true), text);
  }
});

test("the design doc's samples read back unchanged", () => {
  same(`attribute status, text, default "open", choices "open" "late" "done"

every 60 seconds
  for each task in items where kind of it is "card"
    if due of card of task is before today and status of card of task is not "done"
      set fill of task to "red"
    end
  end
end

when I receive "tally"
  set text of item "Total" to join "Open: " (count of items where status of it is "open")
end
`);
  same(`when clicked
  set status of me to "done"
  glide me to region "Done" in 0.5 seconds
  broadcast "tally"
end
`);
});

test("comments, blank lines, end labels and else if are kept", () => {
  same(`-- The button
when clicked if status of me is not "done"  -- only open ones
  if x of me > 100
    move me by -10 0

  else if x of me < 0  -- off the left
    move me to 0 y of me
  else
    say "Fine"
  end if
end when
`);
});

test("the short forms are read, and written out long", () => {
  const cases: [string, string][] = [
    ['set me.fill = "red"', 'set fill of me to "red"'],
    ['set self.fill to "red"', 'set fill of me to "red"'],
    ["set total = 3", "set total to 3"],
    ["change me.cost by 2", "change cost of me by 2"],
    ['if me.status = "open"', 'if status of me is "open"'],
    ["if a != b", "if a is not b"],
    ["if a ≠ b and yes", "if a is not b and true"],
    ["if a ≤ b", "if a <= b"],
    ["SET Total TO 3", "set Total to 3"],
    ["if   x  is  1", "if x is 1"],
    ["Hide Me", "hide me"],
    ["say “curly”", 'say "curly"'],
  ];
  for (const [typed, written] of cases) {
    const opens = written.startsWith("if");
    const text = `when clicked\n  ${typed}\n${opens ? "  end\n" : ""}end\n`;
    const p = parse(text);
    assert.deepEqual(p.diagnostics, [], typed);
    assert.equal(print(p.script), `when clicked\n  ${written}\n${opens ? "  end\n" : ""}end\n`, typed);
  }
});

test("the comment marks are both read, and written as --", () => {
  const p = parse("// a note\nwhen clicked // why\nend\n");
  assert.equal(print(p.script), "-- a note\nwhen clicked  -- why\nend\n");
});

test("operators bind as the blocks nest them", () => {
  const e = parseExpr("1 + 2 * 3 is 7 and not x is 2 or y")!;
  assert.equal(e.t, "op");
  assert.equal(e.t === "op" && e.op, "or");
  const sum = parseExpr("due of card - 1 week")!;
  assert.equal(sum.t === "op" && sum.b.t, "dur");
  const cnt = parseExpr("count of items + 1")!;
  assert.equal(cnt.t === "op" && cnt.a.t, "call", "count of items, then + 1");
  const dot = parseExpr("me.fill")!;
  assert.deepEqual(dot, { t: "of", attr: "fill", of: { t: "word", w: "me" } });
  const to = parseExpr("to of answer")!;
  assert.deepEqual(to, { t: "of", attr: "to", of: { t: "word", w: "answer" } });
  const post = parseExpr("due of card is not today")!;
  assert.equal(post.t === "post" && post.op, "is not today");
});

test("a slot cut short where the block goes on: `and wait`, `in`", () => {
  const s = same(hat('broadcast "a" and wait'));
  const c = s.stmts[0]!.k === "hat" ? (s.stmts[0] as { body: Script["stmts"] }).body[0]! : undefined;
  assert.deepEqual(c && c.k === "cmd" && c.opts, [1]);
  same(hat("glide me to the clicked item in 2 seconds"));
});

test("a tree the blocks made gets brackets where a value would run on", () => {
  // `count of (items where …) > 3`: the where would swallow the `> 3` without them.
  const where: Expr = { t: "call", id: "items-where", args: { test: { t: "op", op: "is", a: { t: "of", attr: "status", of: { t: "word", w: "it" } }, b: { t: "str", v: "late" } } } };
  const test1: Expr = { t: "op", op: ">", a: { t: "call", id: "count", args: { list: where } }, b: { t: "num", raw: "3" } };
  const text = printExpr(test1, 0, true);
  assert.equal(text, 'count of (items where status of it is "late") > 3');
  // And it reads back to the same value, brackets aside.
  const back = parseExpr(text)!;
  const strip = (e: unknown): unknown => JSON.parse(JSON.stringify(e, (_k, v) => (v && v.t === "group" ? v.e : v)));
  assert.deepEqual(strip(back), strip(test1));
  // A sum in a slot that takes one value: `move me by (x + 1) 0`.
  const sum: Expr = { t: "op", op: "+", a: { t: "var", name: "x" }, b: { t: "num", raw: "1" } };
  assert.equal(printExpr({ t: "op", op: "*", a: sum, b: { t: "num", raw: "2" } }, 0, true), "(x + 1) * 2");
  assert.equal(printExpr({ t: "not", a: { t: "op", op: "or", a: { t: "var", name: "a" }, b: { t: "var", name: "b" } } }, 0, true), "not (a or b)");
});

test("a line that doesn't read is kept, and says why", () => {
  const text = "when clicked\n  frob the knob\n  set fill of me\nend\n";
  const p = parse(text);
  assert.equal(print(p.script), text);
  const [a, b] = p.diagnostics;
  assert.equal(a?.line, 2);
  assert.match(a!.message, /“frob” isn't a block/);
  assert.equal(b?.line, 3);
  assert.match(b!.message, /stops short: expected “to”/);
});

test("a block opener that doesn't read keeps what is under it", () => {
  const text = "when clicked\n  if status of me is\n    hide me\n  end\n  show me\nend\n";
  const p = parse(text);
  assert.equal(print(p.script), text);
  const h = p.script.stmts[0]!;
  assert.equal(h.k === "hat" && h.body.length, 2, "the broken if holds `hide me`; `show me` stays in the hat");
  assert.equal(p.diagnostics.length, 1);
});

test("missing and stray ends, misplaced else and hats", () => {
  const msgs = (t: string) => parse(t).diagnostics.map((d) => `${d.line}: ${d.message}`);
  assert.deepEqual(msgs("when clicked\n  hide me\n"), ["1: This “when” has no “end”."]);
  assert.deepEqual(msgs("end\n"), ["1: This “end” has nothing to close."]);
  assert.deepEqual(msgs("when clicked\n  else\nend\n"), ["2: This “else” has no “if” to go with."]);
  assert.match(msgs("when clicked\n  when moved\n  end\nend\n")[0]!, /A hat can't go inside another block/);
  assert.match(msgs('when clicked\n  say "unfinished\nend\n')[0]!, /no closing quote/);
  assert.match(msgs("when clicked\n  hide me @\nend\n")[0]!, /“@” is no part of the language/);
  assert.match(msgs("when clicked\n  hied me\nend\n")[0]!, /Did you mean “hide”\?/);
});

test("attribute declarations", () => {
  same('attribute status, text, default "open", choices "open" "late" "done"\n');
  same("attribute urgent, yes or no, default false\n");
  same("attribute due, date\n");
  same("attribute cost\n");
  const p = parse("attribute cost, money\n");
  assert.match(p.diagnostics[0]!.message, /expected a type/);
});

test("the checker: where hats go, and what they can see", () => {
  const msgs = (t: string, kind: "canvas" | "item" | "connector" | "region" = "item", extra = {}) =>
    check(t, { kind, ...extra }).diagnostics.map((d) => `${d.line} ${d.severity}: ${d.message}`);
  assert.deepEqual(msgs("when canvas opens\nend\n"), ["1 error: “when canvas opens” goes in the canvas's script script, not an item's.".replace(" script script", " script")]);
  assert.deepEqual(msgs("when canvas opens\nend\n", "canvas"), []);
  assert.deepEqual(msgs("hide me\n"), ["1 warning: This block isn't under a hat, so it never runs."]);
  assert.deepEqual(msgs("when clicked\n  hide it\nend\n"), ["2 error: “it” only means something inside “items where …”."]);
  assert.deepEqual(msgs("when clicked\n  log count of items where it is me\nend\n"), []);
  assert.deepEqual(msgs("when clicked\n  set status of me to done\nend\n"), ["2 warning: “done” isn't set anywhere in this script, so it reads as the text “done”."]);
  assert.deepEqual(msgs("when clicked\n  for each t in items\n    hide t\n  end\nend\n"), []);
  assert.deepEqual(msgs("when clicked\n  set kind of me to \"x\"\nend\n"), ["2 error: “kind” can't be set: it is worked out from the canvas."]);
  assert.deepEqual(msgs("every 0.5 seconds\nend\n"), ["1 error: The heartbeat beats once a second, so “every” can't be quicker than 1 second."]);
  assert.deepEqual(msgs("when clicked\n  log answer\nend\n"), ["2 warning: Nothing has asked yet, so “answer” is empty here."]);
  assert.deepEqual(msgs('when clicked\n  ask "Go?"\n  log answer\nend\n'), []);
  assert.deepEqual(msgs("attribute cost\n", "item"), ["1 error: Attributes are declared in the canvas's script."]);
  assert.deepEqual(msgs("attribute fill\n", "canvas"), ["1 error: “fill” is a built-in attribute already."]);
});

test("the checker: against what the canvas holds", () => {
  const ctx = { kind: "item" as const, attributes: ["status"], items: ["Budget"], regions: ["Done"], scraps: ["Counter"], library: false };
  const msgs = (t: string) => check(t, ctx).diagnostics.map((d) => `${d.line} ${d.severity}: ${d.message}`);
  assert.deepEqual(msgs('when clicked\n  hide item "Budget"\n  put me in region "Done"\nend\n'), []);
  assert.deepEqual(msgs('when clicked\n  hide item "Budgte"\nend\n'), ["2 warning: There's no item named “Budgte” on this canvas."]);
  assert.deepEqual(msgs('when clicked\n  create scrap "Counter"\n  create scrap "Clock"\nend\n'), ["3 warning: There's no scrap named “Clock”."]);
  assert.deepEqual(msgs('when clicked\n  put me in region "Doing"\nend\n'), ["2 warning: There's no region named “Doing” on this canvas."]);
  assert.deepEqual(msgs('when clicked\n  log priority of me\nend\n'), ["2 warning: No item has “priority” yet. It will be made when a script sets it."]);
  assert.deepEqual(msgs('when clicked\n  set priority of me to 1\nend\n'), []);
  assert.deepEqual(msgs('when clicked\n  log status of card\nend\n'), ["2 warning: “status of card” is a Library block, and this canvas doesn't allow those. Turn them on in the canvas's settings."]);
  assert.deepEqual(msgs('when clicked\n  log status of me\nend\n'), []);
});

test("the editor's offers: blocks at a line's start, names and values after", async () => {
  const { offers } = await import("../src/index.js");
  const start = offers("", "");
  assert.ok(start.some((o) => o.label === "when clicked" && o.snippet === "when clicked\n\t${}\nend"));
  assert.ok(start.some((o) => o.label === "set [attr] of [item] to [value]" && o.snippet === "set ${attr} of ${item} to ${value}"));
  assert.ok(start.some((o) => o.label.startsWith("if [test]")));
  const items = offers('  hide item ', "", { items: ["Budget", "Total"] });
  assert.deepEqual(items.filter((o) => o.type === "item").map((o) => o.label), ['"Budget"', '"Total"']);
  assert.deepEqual(offers("  put me in region ", "", { regions: ["Done"] }).map((o) => o.label), ['"Done"']);
  assert.deepEqual(offers("  broadcast ", 'when I receive "tally"\nend\n').map((o) => o.label), ['"tally"']);
  const set = offers("  set ", "", { attributes: ["status"] });
  assert.ok(set.some((o) => o.label === "status" && o.detail === "its own"));
  assert.ok(set.some((o) => o.label === "set [attr] of [item] to [value]"), "the blocks that begin so, too");
  assert.ok(!set.some((o) => o.type === "value"), "a name goes there, not a value");
  assert.ok(offers("when ", "").some((o) => o.label === "when clicked"));
  const value = offers("  log ", "");
  assert.ok(value.some((o) => o.label === "me") && value.some((o) => o.label.startsWith("count of")));
});
