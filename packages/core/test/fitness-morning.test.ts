// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// fitness.ts and scores.ts over a morning: the night's temperature and HRV come from Google some time after its sleep
// does, and the sleep score with them — not the next day (2026-12-26).

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

const sandbox = mkdtempSync(join(tmpdir(), "talaris-morning-"));
process.env.TALARIS_DATA_DIR = join(sandbox, "data");
process.env.TALARIS_CONFIG_DIR = join(sandbox, "config");
process.env.TALARIS_STATE_DIR = join(sandbox, "state");
process.env.TALARIS_KEY = randomBytes(32).toString("base64");
const realFetch = globalThis.fetch;
after(() => { globalThis.fetch = realFetch; rmSync(sandbox, { recursive: true, force: true }); });

const { setSecret } = await import("../src/vault.js");
const fitness = await import("../src/fitness.js");
const { nightScore } = await import("../src/scores.js");

const now = new Date(), ago = (n: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - n);
const point = (n: number, value: number) => ({ d: { date: { year: ago(n).getFullYear(), month: ago(n).getMonth() + 1, day: ago(n).getDate() }, value } });
const at = (h: number) => new Date(ago(0).getTime() + h * 3_600_000).toISOString();
/** Which days Google has each measure for: how many days ago the latest is. */
const latest = { temp: 1, hrv: 1 };
const from = (n: number, value: number) => ({ dataPoints: Array.from({ length: 7 - n }, (_, i) => point(n + i, value + n)) });
globalThis.fetch = (async (url: string | URL) => {
  const u = String(url);
  const body = u.includes("oauth2") ? { access_token: "t", expires_in: 3600 }
    : u.includes("sleep-temperature") ? from(latest.temp, 34)
    : u.includes("heart-rate-variability") ? from(latest.hrv, 70)
    : u.includes("dataTypes/sleep/") ? { dataPoints: [{ sleep: { interval: { startTime: at(-1), endTime: at(0.01) }, metadata: { mainSleep: true },
        stages: [{ type: "DEEP", startTime: at(-1), endTime: at(0.01) }], summary: { minutesAsleep: "420", minutesInSleepPeriod: "450" } } }] }
    : {};
  return new Response(JSON.stringify(body), { status: 200 });
}) as typeof fetch;

test("a sleep score once the night's temperature and HRV have come, however early the morning was first looked at", async () => {
  setSecret("health:refreshToken", "r");
  const today = fitness.dayOf(now), kept = () => fitness.healthDays(today, today)[today] ?? {};
  const first = await fitness.healthToday(true) as { hrv?: number };
  await new Promise((r) => setTimeout(r, 200)); // the day's one long reading (backfill), done before Google has them
  assert.equal(first.hrv, 71, "shown: the latest there is");
  assert.equal(kept().hrv, undefined, "but yesterday's is not kept as today's");
  assert.equal(kept().asleep, 420);
  assert.equal(nightScore(today), null, "nothing until both are there");
  latest.temp = 0;
  await fitness.healthToday(true);
  assert.equal(kept().sleepTemp, 34);
  assert.equal(nightScore(today), null, "the HRV still to come");
  latest.hrv = 0;
  await fitness.healthToday(true);
  assert.equal(kept().hrv, 70);
  assert.ok(nightScore(today)!.score > 0);
});
