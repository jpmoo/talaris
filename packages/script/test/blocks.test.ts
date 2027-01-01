// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
import assert from "node:assert/strict";
import { test } from "node:test";
import { blockDefinitions, fromBlocks, parse, print, toBlocks, toolbox, type BlockJSON } from "../src/index.js";

/** Text → tree → blocks → tree → text. */
const viaBlocks = (text: string) => {
  const p = parse(text);
  const ws = JSON.parse(JSON.stringify(toBlocks(p.script)));
  return print(fromBlocks(ws));
};

const types = new Set(blockDefinitions().map((d) => d.type));
function allTypes(b: BlockJSON | undefined, out: string[] = []): string[] {
  if (!b) return out;
  out.push(b.type);
  for (const i of Object.values(b.inputs ?? {})) { allTypes(i.block, out); allTypes(i.shadow, out); }
  allTypes(b.next?.block, out);
  return out;
}

const SCRIPTS = [
  `attribute status, text, default "open", choices "open" "late" "done"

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
`,
  `when clicked if status of me is not "done"  -- only open ones
  if x of me > 100
    move me by -10 0
  else if x of me < 0  -- off the left
    move me to 0 y of me
  else
    say "Fine"
  end if
end when
`,
  `when clicked
  broadcast "tally" with 5 and wait
  say "Done!" for 2 seconds
  ask "Ready?" with choices "Yes" "Not yet"
  stamp the selection with status "decision", fill "green"
  arrange items where start of it is not empty by start along x from 0 to 1000 in 1 second
  create note "Call Ann" at 50 60
  create scrap "Counter" at 50 60
  -- a comment of its own
  frob the knob
  repeat 3 times
    change n by 1
  end
end
`,
];

test("every block made has a definition, and so has everything in the palette", () => {
  for (const t of SCRIPTS) for (const top of toBlocks(parse(t).script).blocks.blocks) for (const ty of allTypes(top)) assert.ok(types.has(ty), `no definition for ${ty}`);
  const walk = (x: unknown): void => {
    if (!x || typeof x !== "object") return;
    const o = x as { kind?: string; type?: string; contents?: unknown[]; inputs?: Record<string, { shadow?: BlockJSON }> };
    if (o.kind === "block") { assert.ok(types.has(o.type!), `palette has ${o.type}`); for (const i of Object.values(o.inputs ?? {})) for (const ty of allTypes(i.shadow)) assert.ok(types.has(ty), ty); }
    for (const c of o.contents ?? []) walk(c);
  };
  walk(toolbox());
  const names = new Set<string>();
  for (const d of blockDefinitions()) { assert.ok(!names.has(d.type), `twice: ${d.type}`); names.add(d.type); }
});

test("scripts come back from blocks as the same text", () => {
  for (const t of SCRIPTS) assert.equal(viaBlocks(t), t);
});

test("every sample line of the language comes back from blocks", async () => {
  // The language tests' samples, each in a hat, through blocks and back.
  const src = (await import("node:fs")).readFileSync(new URL("../../test/language.test.ts", import.meta.url), "utf8");
  const block = (name: string) => src.slice(src.indexOf(`const ${name}`), src.indexOf("};", src.indexOf(`const ${name}`)));
  const lines = (name: string) => [...block(name).matchAll(/^\s*"[^"]+": ('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"),?$/gm)].map((m) => eval(m[1]!) as string);
  for (const line of lines("COMMAND_SAMPLES")) {
    const t = `when clicked\n  ${line}\nend\n`;
    assert.equal(viaBlocks(t), t, line);
  }
  for (const line of lines("HAT_SAMPLES")) {
    const t = `${line}\nend\n`;
    assert.equal(viaBlocks(t), t, line);
  }
  for (const line of lines("BLOCK_SAMPLES")) {
    const t = `when clicked\n  ${line}\n    hide me\n  end\nend\n`;
    assert.equal(viaBlocks(t), t, line);
  }
  for (const line of lines("REPORTER_SAMPLES")) {
    const t = `when clicked\n  log ${line}\nend\n`;
    assert.equal(viaBlocks(t), t, line);
  }
});

test("a line that didn't read is a red block holding it, and comes back as it was", () => {
  const ws = toBlocks(parse("when clicked\n  frob the knob\nend\n").script);
  const body = ws.blocks.blocks[0]!.next!.block;
  assert.equal(body.type, "s:broken");
  assert.equal(body.fields!.RAW, "frob the knob");
});
