// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// fitness.ts: health from a tracker, through Google Health — your client kept in the keyring, signing in through a
// listener on 127.0.0.1, and Google's answers read (shapes from its docs, 2026-12).

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

const sandbox = mkdtempSync(join(tmpdir(), "talaris-fitness-"));
process.env.TALARIS_DATA_DIR = join(sandbox, "data");
process.env.TALARIS_CONFIG_DIR = join(sandbox, "config");
process.env.TALARIS_STATE_DIR = join(sandbox, "state");
process.env.TALARIS_KEY = randomBytes(32).toString("base64");
after(() => rmSync(sandbox, { recursive: true, force: true }));

const fitness = await import("../src/fitness.js");

test("your client: kept in the keyring, never shown back; a wrong id refused; signing in asks Google's page, with PKCE", async () => {
  assert.deepEqual(fitness.healthStatus(), { client: false, clientId: "", connected: false, signingIn: false });
  assert.throws(() => fitness.setHealthClient({ clientId: "not-a-client", clientSecret: "x" }), /apps\.googleusercontent\.com/);
  await assert.rejects(fitness.beginSignIn(), /client's id and secret/);
  const s = fitness.setHealthClient({ clientId: "123-abc.apps.googleusercontent.com", clientSecret: "SECRETVALUE" });
  assert.equal(s.client, true);
  assert.equal(JSON.stringify(s).includes("SECRETVALUE"), false, "the secret never comes back");
  assert.deepEqual(await fitness.healthToday(), { connected: false });
  const { url } = await fitness.beginSignIn();
  const u = new URL(url);
  assert.equal(u.origin + u.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.equal(u.searchParams.get("client_id"), "123-abc.apps.googleusercontent.com");
  assert.equal(u.searchParams.get("access_type"), "offline");
  assert.equal(u.searchParams.get("code_challenge_method"), "S256");
  assert.match(u.searchParams.get("scope")!, /googlehealth\.sleep\.readonly/);
  assert.match(u.searchParams.get("redirect_uri")!, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(fitness.healthStatus().signingIn, true);
  // An answer not for this sign-in: refused, and nothing kept.
  const wrong = await fetch(`${u.searchParams.get("redirect_uri")}/?state=nope&code=abc`).then((r) => r.text());
  assert.match(wrong, /not for this sign-in/);
  // Google said no: said, and the listener closed.
  const no = await fetch(`${u.searchParams.get("redirect_uri")}/?state=${u.searchParams.get("state")}&error=access_denied`).then((r) => r.text());
  assert.match(no, /access_denied/);
  assert.equal(fitness.healthStatus().signingIn, false);
  assert.equal(fitness.healthStatus().error, "access_denied");
  // The client taken away: signed out of everything.
  assert.equal(fitness.setHealthClient({ clientId: "" }).client, false);
});

test("Google's answers read: steps, sleep, the latest heart rate, daily measures, the tracker", () => {
  assert.equal(fitness.stepsOf({ rollupDataPoints: [{ civilStartTime: {}, steps: { countSum: "11245" } }] }), 11245);
  assert.equal(fitness.stepsOf({ rollupDataPoints: [{ civilStartTime: {} }] }), null, "not worn: none");
  assert.equal(fitness.stepsOf({ rollupDataPoints: [{ steps: { countSum: "0" } }] }), 0, "worn, and still");
  const nap = { interval: { startTime: "2026-12-15T13:00:00Z", endTime: "2026-12-15T13:40:00Z" }, metadata: { mainSleep: false }, summary: { minutesAsleep: "35", minutesInSleepPeriod: "40" } };
  const night = { interval: { startTime: "2026-12-14T03:57:30Z", endTime: "2026-12-14T11:41:30Z" }, type: "STAGES", metadata: { stagesStatus: "SUCCEEDED", processed: true, mainSleep: true },
    summary: { minutesInSleepPeriod: "464", minutesAsleep: "407", minutesAwake: "57",
      stagesSummary: [{ type: "AWAKE", minutes: "56", count: "12" }, { type: "LIGHT", minutes: "198" }, { type: "DEEP", minutes: "114" }, { type: "REM", minutes: "94" }] } };
  assert.deepEqual(fitness.sleepOf({ dataPoints: [{ sleep: nap }, { sleep: night }] }),
    { start: "2026-12-14T03:57:30Z", end: "2026-12-14T11:41:30Z", asleep: 407, inBed: 464, stages: { awake: 56, light: 198, deep: 114, rem: 94 } });
  assert.equal(fitness.sleepOf({ dataPoints: [] }), null);
  assert.deepEqual(fitness.latestHeart({ dataPoints: [
    { heartRate: { beatsPerMinute: "61", sampleTime: { physicalTime: "2026-12-15T14:00:00Z" } } },
    { heartRate: { beatsPerMinute: "72", sampleTime: { physicalTime: "2026-12-15T14:05:00Z" } } }] }), { bpm: 72, at: "2026-12-15T14:05:00Z" });
  // A daily measure whose field names the docs do not give: its day and its one number found all the same.
  const since = new Date(2026, 11, 8);
  assert.equal(fitness.latestNumber({ dataPoints: [
    { dataPointName: "users/1/dataTypes/daily-resting-heart-rate/dataPoints/9", dailyRestingHeartRate: { date: { year: 2026, month: 12, day: 14 }, beatsPerMinute: "58" } },
    { dataPointName: "x", dailyRestingHeartRate: { date: { year: 2026, month: 12, day: 15 }, beatsPerMinute: "56" } }] }, since), 56);
  assert.equal(fitness.latestNumber({ dataPoints: [{ dailyRestingHeartRate: { date: { year: 2026, month: 11, day: 1 }, beatsPerMinute: "60" } }] }, since), null, "too old: none");
  assert.equal(fitness.latestNumber({ dataPoints: [{ dailyOxygenSaturation: { sampleTime: { physicalTime: "2026-12-15T07:00:00Z" }, percentage: 96.42 } }] }, since), 96.4);
  assert.deepEqual(fitness.deviceOf({ pairedDevices: [
    { deviceType: "TRACKER", batteryStatus: "HIGH", batteryLevel: 88, lastSyncTime: "2026-12-15T07:05:00Z", deviceVersion: "Fitbit Air" },
    { deviceType: "PHONE", lastSyncTime: "2026-12-01T00:00:00Z" }] }), { name: "Fitbit Air", battery: 88, batteryStatus: "HIGH", lastSync: "2026-12-15T07:05:00Z" });
});

test("carried to the other machines: another's reading kept, sealed, the newest only, answered when not signed in here", async () => {
  const { existsSync, readFileSync } = await import("node:fs");
  const day = fitness.dayOf(new Date());
  const t = (at: number, steps: number) => ({ day, steps, sleep: null, restingHeartRate: 58, heartRate: null, hrv: null, spo2: null, device: null, at, problems: {} });
  assert.equal(fitness.applyHealth({ of: "health:", set: { today: t(2000, 900), by: "jpmoo-XPS" } } as never), true);
  assert.equal(fitness.applyHealth({ of: "health:", set: { today: t(1000, 100), by: "jpmoo-XPS" } } as never), true, "an older one: taken, and let go");
  const got = await fitness.healthToday() as { connected: boolean; steps: number; by: string };
  assert.deepEqual([got.connected, got.steps, got.by], [true, 900, "jpmoo-XPS"]);
  const kept = join(sandbox, "data", "health.sealed");
  assert.equal(existsSync(kept), true);
  assert.equal(readFileSync(kept).includes(Buffer.from("jpmoo-XPS")), false, "sealed");
  assert.equal(fitness.applyHealth({ of: "health:", set: {} } as never), false);
});
