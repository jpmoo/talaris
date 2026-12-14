// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
// This page's changes laid over a newer canvas (merge.ts): `pnpm --filter @talaris/canvas test`.

import { rebase } from "./merge.ts";
import type { CanvasDocument } from "./document.ts";

let failed = 0;
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok" : "NOT OK"} - ${name}${ok ? "" : `: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`}`);
}

const note = (id: string, text: string, x = 0) => ({ id, x, y: 0, w: 1, h: 1, text });
const doc = (items: ReturnType<typeof note>[], more: Record<string, unknown> = {}) =>
  ({ items, links: [], regions: [], ...more }) as CanvasDocument;
const texts = (d: CanvasDocument) => d.items.map((i) => `${i.id}:${i.text}:${i.x}`);

const base = doc([note("a", "one"), note("b", "two"), note("c", "three")], { "talaris:rev": 4, background: "#111111" });

{
  const mine = doc([note("a", "ONE"), note("b", "two"), note("c", "three")], { background: "#111111" });
  const theirs = doc([note("a", "one"), note("b", "TWO"), note("c", "three")], { "talaris:rev": 5, background: "#111111" });
  const got = rebase(base, mine, theirs);
  check("a note changed here and one changed there are both kept", texts(got), ["a:ONE:0", "b:TWO:0", "c:three:0"]);
  check("and the count is the newer document's", got["talaris:rev"], 5);
}
{
  const mine = doc([note("a", "mine"), note("b", "two"), note("c", "three")]);
  const theirs = doc([note("a", "theirs"), note("b", "two"), note("c", "three")]);
  check("the same note changed both places is as the core has it", texts(rebase(base, mine, theirs)), ["a:theirs:0", "b:two:0", "c:three:0"]);
}
{
  const mine = doc([note("a", "one"), note("c", "three"), note("d", "new")]);
  const theirs = doc([note("a", "one"), note("b", "two"), note("c", "three"), note("e", "theirs")]);
  check("made here is added, taken off here is off, and theirs stays", texts(rebase(base, mine, theirs)), ["a:one:0", "c:three:0", "e:theirs:0", "d:new:0"]);
}
{
  const mine = doc([note("a", "one"), note("c", "three")]);
  const theirs = doc([note("a", "one"), note("b", "changed there"), note("c", "three")]);
  check("taken off here but changed there stays", texts(rebase(base, mine, theirs)), ["a:one:0", "b:changed there:0", "c:three:0"]);
}
{
  const mine = doc([note("a", "moved", 50), note("b", "two"), note("c", "three")]);
  const theirs = doc([note("b", "two"), note("c", "three")]);
  check("changed here but taken off there is off", texts(rebase(base, mine, theirs)), ["b:two:0", "c:three:0"]);
}
{
  const mine = doc(base.items as never, { background: "#222222" });
  const theirs = doc(base.items as never, { background: "#111111", title: "Renamed" });
  const got = rebase(base, mine, theirs) as Record<string, unknown>;
  check("a key changed here is kept", got.background, "#222222");
  check("and one changed there", got.title, "Renamed");
  const off = rebase(base, doc(base.items as never), theirs) as Record<string, unknown>;
  check("a key taken off here is off", "background" in off, false);
}
{
  const theirs = doc(base.items as never, { background: "#333333" });
  check("a key changed both places is the core's", (rebase(base, doc(base.items as never, { background: "#222222" }), theirs) as Record<string, unknown>).background, "#333333");
}

(globalThis as unknown as { process: { exit(code: number): void } }).process.exit(failed ? 1 : 0);
