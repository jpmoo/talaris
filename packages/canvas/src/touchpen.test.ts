// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
// Pen only (touchpen.ts): `pnpm --filter @talaris/canvas test`.

import { TouchPen } from "./touchpen.ts";

let failed = 0;
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok" : "NOT OK"} - ${name}${ok ? "" : `: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`}`);
}

const p = new TouchPen();
check("one touch draws, once it has moved", [p.down(1, 0, 0, 0, true), p.move(1, 3, 0), p.move(1, 8, 0), p.move(1, 9, 0)], ["hold", "hold", "begin", "draw"]);
check("another landing meanwhile is nobody's", [p.down(2, 90, 90, 500, false), p.move(2, 120, 90), p.move(1, 12, 0), p.up(2, 600)], ["ignore", "ignore", "draw", "ignore"]);
check("and the line ends as the first lifts", [p.up(1, 700), p.mine], ["end", false]);
p.down(1, 0, 0, 0, true); p.move(1, 20, 0); p.down(2, 90, 90, 100, false); p.up(1, 200);
check("one left down draws nothing after it", [p.move(2, 200, 90), p.up(2, 300)], ["canvas", "canvas"]);
check("two at once are the canvas's", [p.down(1, 0, 0, 0, true), p.down(2, 50, 0, 60, false), p.mine, p.move(1, 30, 0), p.move(2, 90, 0)], ["hold", "canvas", false, "canvas", "canvas"]);
check("and stay so till both lift", [p.up(1, 200), p.down(3, 0, 0, 250, false), p.up(2, 300), p.up(3, 320), p.down(4, 0, 0, 400, true)], ["canvas", "canvas", "canvas", "canvas", "hold"]);
check("a tap is a dot", p.up(4, 480), "dot");
check("a hand's edge brushing is not", [p.down(5, 0, 0, 0, true), p.up(5, 20)], ["hold", "ignore"]);
p.down(6, 0, 0, 0, true); p.down(7, 50, 0, 10, false);
check("lifts never heard of are forgotten at the next first touch", [p.down(8, 0, 0, 900, true), p.move(8, 40, 0)], ["hold", "begin"]);

(globalThis as unknown as { process: { exit(code: number): void } }).process.exit(failed ? 1 : 0);
