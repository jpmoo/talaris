// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
// The canvas's pure parts tested (`pnpm test`): each *.test.ts and what it imports, their types stripped by vite's
// esbuild into a folder of their own, then run.
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { transformWithEsbuild } from "vite";

const src = new URL("./src/", import.meta.url).pathname;
const out = mkdtempSync(join(tmpdir(), "canvas-test-"));
let failed = false;
try {
  const tests = readdirSync(src).filter((f) => f.endsWith(".test.ts"));
  const wanted = new Set(tests);
  for (const t of tests) for (const m of readFileSync(join(src, t), "utf8").matchAll(/from "\.\/([\w-]+\.ts)"/g)) wanted.add(m[1]);
  for (const f of wanted) {
    const { code } = await transformWithEsbuild(readFileSync(join(src, f), "utf8"), f, { loader: "ts", format: "esm" });
    writeFileSync(join(out, f.replace(/\.ts$/, ".mjs")), code.replace(/from "\.\/([\w-]+)\.ts"/g, 'from "./$1.mjs"'));
  }
  for (const t of tests) {
    try { execFileSync("node", [join(out, t.replace(/\.ts$/, ".mjs"))], { stdio: "inherit" }); } catch { failed = true; }
  }
} finally {
  rmSync(out, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
