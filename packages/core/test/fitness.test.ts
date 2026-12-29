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
  assert.equal(fitness.sleepOf({ dataPoints: [{ sleep: { ...nap, metadata: { nap: true, mainSleep: true } } }] }), null, "a nap is no night, though it be the day's only sleep");
  const read = { day: "2026-12-14", steps: 900, stepsByHour: [900], sleep: fitness.sleepOf({ dataPoints: [{ sleep: night }] }), restingHeartRate: 70, heartRate: { bpm: 80, at: "" }, hrv: 72, spo2: 95, device: null, at: 1, problems: {} };
  assert.equal(fitness.asOfToday(read, "2026-12-14"), read);
  assert.deepEqual(fitness.asOfToday(read, "2026-12-15"), { day: "2026-12-15", readOn: "2026-12-14", steps: null, sleep: null, restingHeartRate: 70, heartRate: null, hrv: 72, spo2: 95, device: null, at: 1, problems: {} }, "the day before's night is not last night's");
  const minute = (day: number, h: number, n: string, m = 5) => ({ steps: { count: n, interval: { civilStartTime: { date: { year: 2026, month: 12, day }, time: { hours: h, minutes: m } } } } });
  const hours = fitness.stepsByHourOf({ dataPoints: [minute(21, 9, "30"), minute(21, 9, "12", 6), minute(21, 9, "20", 6), minute(21, 14, "100"), minute(20, 9, "999"), { ...minute(21, 10, "500"), dataSource: { platform: "HEALTH_KIT" } }] }, "2026-12-21")!;
  assert.equal(hours.length, 24);
  assert.deepEqual([hours[9], hours[14], hours.reduce((a, b) => a + b, 0)], [50, 100, 150], "summed by the hour, a minute once, the phone's left out as another day's is");
  assert.equal(fitness.stepsByHourOf({ dataPoints: [] }, "2026-12-21"), null);
  const staged = { ...night, stages: [{ startTime: "2026-12-14T04:20:00Z", endTime: "2026-12-14T04:50:00Z", type: "DEEP" }, { startTime: "2026-12-14T03:57:30Z", endTime: "2026-12-14T04:20:00Z", type: "LIGHT" }, { type: "REM" }],
    shortAwakenings: [{ startTime: "2026-12-14T04:30:00Z", endTime: "2026-12-14T04:31:00Z", type: "LIGHT" }] };
  const got = fitness.sleepOf({ dataPoints: [{ sleep: staged }] })!;
  assert.deepEqual(got.timeline, [{ stage: "light", start: "2026-12-14T03:57:30Z", end: "2026-12-14T04:20:00Z" }, { stage: "deep", start: "2026-12-14T04:20:00Z", end: "2026-12-14T04:50:00Z" }], "in order, a stretch with no times left out");
  assert.deepEqual(got.wakes, [{ start: "2026-12-14T04:30:00Z", end: "2026-12-14T04:31:00Z" }]);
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

test("gut check: said a field at a time, taken back, refused out of range, kept sealed, another machine's applied", async () => {
  const gut = await import("../src/gut.js");
  const { existsSync, readFileSync } = await import("node:fs");
  assert.deepEqual(gut.setGut("2026-12-14", { outcome: 1, mood: 3 }), { outcome: 1, mood: 3 });
  assert.deepEqual(gut.setGut("2026-12-14", { energy: 2, mood: null }), { outcome: 1, energy: 2 });
  assert.throws(() => gut.setGut("2026-12-14", { mood: 5 as never }), /mood is one of/);
  assert.throws(() => gut.setGut("yesterday", { mood: 2 }), /YYYY-MM-DD/);
  assert.equal(gut.applyGut({ of: "gut:2026-12-13", set: { energy: 4, mood: 9 } } as never), true);
  assert.deepEqual(gut.gutDays("2026-12-13", "2026-12-14"), { "2026-12-13": { energy: 4 }, "2026-12-14": { outcome: 1, energy: 2 } });
  const f = join(sandbox, "data", "gut.sealed");
  assert.equal(existsSync(f) && !readFileSync(f).includes(Buffer.from("outcome")), true, "sealed");
});

test("health day by day: what is new kept, a day's sleep by the morning it ended; Google's history read by day", () => {
  assert.equal(fitness.keepDay("2026-12-10", { steps: 4000 }), true);
  assert.equal(fitness.keepDay("2026-12-10", { steps: 4000 }), false, "nothing new, nothing written");
  assert.equal(fitness.applyHealthDay({ of: "hday:2026-12-10", set: { asleep: 400 } } as never), true);
  assert.deepEqual(fitness.healthDays("2026-12-10", "2026-12-10"), { "2026-12-10": { steps: 4000, asleep: 400 } });
  const steps = fitness.stepsByDay({ rollupDataPoints: [{ civilStartTime: { date: { year: 2026, month: 12, day: 8 } }, steps: { countSum: "812" } }, { civilStartTime: { date: { year: 2026, month: 12, day: 9 } } }] });
  assert.deepEqual([...steps], [["2026-12-08", 812]]);
  const night = (end: string, mins: string, main: boolean) => ({ sleep: { interval: { startTime: "2026-12-08T03:00:00Z", endTime: end }, metadata: { mainSleep: main }, summary: { minutesAsleep: mins } } });
  const byDay = fitness.sleepByDay({ dataPoints: [night("2026-12-08T12:00:00Z", "380", true), night("2026-12-08T19:00:00Z", "30", false)] });
  assert.equal(byDay.size, 1);
  assert.equal([...byDay.values()][0]!.asleep, 380, "the main sleep, not the nap");
  assert.deepEqual([...fitness.numbersByDay({ dataPoints: [{ x: { date: { year: 2026, month: 12, day: 7 }, bpm: "61" } }, { x: { date: { year: 2026, month: 12, day: 8 }, bpm: "63" } }] })], [["2026-12-07", 61], ["2026-12-08", 63]]);
});

test("Morgan's history: a line a day, and what goes with what worked out, said to be weak with few days", async () => {
  const { historySaid } = await import("../src/mcp.js");
  const rows: Record<string, unknown> = {};
  for (let i = 1; i <= 10; i++) rows[`2026-12-${String(i).padStart(2, "0")}`] = { asleep: 300 + i * 20, steps: 5000 + i * 100, gut: { mood: i <= 5 ? 2 : 3, energy: i <= 3 ? 1 : 3, outcome: i % 3 - 1 } };
  const said = historySaid(rows as never, "2026-12-01", "2026-12-10");
  assert.match(said, /2026-12-01 \(\w{3}\): slept 5\.3 h, 5100 steps, day: draw, energy 1\/4, mood 2\/4/);
  assert.match(said, /Sleep \(h\) and mood: r = 0\.87 over 10 days/);
  assert.match(said, /Average mood after under 6 h of sleep: 2; 6–7 h: 2; 7 h or more: 3/);
  assert.match(said, /never be passed to the Oracle/);
  assert.match(historySaid({}, "2026-12-01", "2026-12-02"), /Nothing recorded/);
});

test("scores: effort guessed from the calendar (away is light, overlaps once, many meetings more), sleep quality, state and load", async () => {
  const s = await import("../src/scores.js");
  const at = (h: number, m = 0) => new Date(2026, 11, 15, h, m).getTime();
  const ev = (title: string, a: number, b: number, extra = {}) => ({ calendar: "c", uid: title + a, title, start: a, end: b, ...extra });
  assert.equal(s.effortGuess("2026-12-15", []).value, 1, "nothing on: light");
  const vac = s.effortGuess("2026-12-15", [ev("Vacation", at(0), at(24), { allDay: true }), ev("Standup", at(9), at(17))]);
  assert.deepEqual([vac.value, vac.away], [1, "Vacation"], "a day away is light, whatever else is on it");
  const twice = s.effortGuess("2026-12-15", [ev("Central Staff", at(9), at(11)), ev("Central Staff Mtg", at(9, 15), at(11)), ev("Lunch", at(12), at(13))]);
  assert.deepEqual([twice.busyMinutes, twice.events, twice.value], [120, 2, 2], "the same meeting on two calendars once; lunch asks nothing");
  const many = s.effortGuess("2026-12-15", Array.from({ length: 6 }, (_, i) => ev(`M${i}`, at(9 + i), at(9 + i, 30))));
  assert.equal(many.value, 4, "three hours in six meetings: a step heavier than the minutes");
  const declined = s.effortGuess("2026-12-15", [ev("All day workshop", at(8), at(18), { attendees: [{ email: "me@x.org", answer: "declined" }] })], new Set(["me@x.org"]));
  assert.equal(declined.busyMinutes, 0, "declined: not busy");
  assert.equal(s.sleepQuality({}, []), null);
  assert.equal(s.sleepQuality({ asleep: 450 }, []), null, "length alone: nothing yet");
  const st = { deep: 90, rem: 90, light: 270 };
  assert.equal(s.sleepQuality({ asleep: 450, hrv: 40, sleepTemp: 33, stages: st }, Array.from({ length: 3 }, () => ({ hrv: 40, sleepTemp: 33 }))), null, "three usual nights: not yet");
  const usual = Array.from({ length: 10 }, () => ({ hrv: 40, sleepTemp: 33 }));
  assert.equal(s.sleepQuality({ asleep: 450, hrv: 40, stages: st }, usual), null, "no temperature that night: nothing");
  assert.equal(s.sleepQuality({ asleep: 450, hrv: 40, sleepTemp: 33 }, usual), null, "no stages: nothing");
  const good = { asleep: 450, hrv: 40, sleepTemp: 33, stages: st, waso: 10, latency: 10 };
  assert.equal(s.sleepQuality(good, usual), 90, "all full but HRV, which is usual: half");
  assert.equal(s.sleepQuality({ ...good, waso: 240 }, usual), 65, "four hours awake in the night: the unbroken part gone");
  assert.equal(s.sleepQuality({ ...good, waso: 10, latency: 70 }, usual), 85, "an hour awake in all, counting fifty minutes past twenty to fall asleep: under a fifth of it gone");
  const noStretches = { asleep: 450, inBed: 530, hrv: 40, sleepTemp: 33, stages: st };
  assert.equal(s.sleepQuality(noStretches, usual), 83, "no stretches: by time in bed not asleep (80 minutes, over a quarter gone)");
  assert.equal(s.sleepQuality({ ...good, hrv: 20, sleepTemp: 34.5 }, usual), 70, "a poor HRV and a fevered night pull it down");
  assert.deepEqual(fitness.nightOf([{ stage: "awake", start: "2026-12-14T03:00:00Z", end: "2026-12-14T03:25:00Z" }, { stage: "light", start: "2026-12-14T03:25:00Z", end: "2026-12-14T05:00:00Z" },
    { stage: "awake", start: "2026-12-14T05:00:00Z", end: "2026-12-14T05:40:00Z" }, { stage: "deep", start: "2026-12-14T05:40:00Z", end: "2026-12-14T06:00:00Z" },
    { stage: "awake", start: "2026-12-14T06:00:00Z", end: "2026-12-14T06:05:00Z" }, { stage: "rem", start: "2026-12-14T06:05:00Z", end: "2026-12-14T07:00:00Z" },
    { stage: "awake", start: "2026-12-14T07:00:00Z", end: "2026-12-14T07:30:00Z" }]), { latency: 25, waso: 45, longestWake: 40 }, "the final waking left out");
  assert.equal(s.stateOf(80, 4), 90);
  assert.equal(s.stateOf(80, undefined), null, "no mood, no state");
  assert.equal(s.loadOf(5, 1), 100, "heaviest day, least energy");
  assert.equal(s.loadOf(1, 4), 0);
  assert.equal(s.loadOf(3, undefined), null, "no energy, no load");
});

test("who the ranges are for: a birth year and a sex, kept, checked, and taken from another machine", () => {
  assert.deepEqual(fitness.healthProfile(), {});
  assert.deepEqual(fitness.setHealthProfile({ birthYear: 1968, sex: "male" }), { birthYear: 1968, sex: "male" });
  assert.deepEqual(fitness.healthProfile(), { birthYear: 1968, sex: "male" });
  assert.throws(() => fitness.setHealthProfile({ birthYear: 1800 }), /birth year/);
  assert.deepEqual(fitness.setHealthProfile({ birthYear: 1968 }), { birthYear: 1968 }, "sex left unsaid");
  assert.equal(fitness.applyHealthProfile({ of: "hprof:", set: { profile: { birthYear: 1975, sex: "female", extra: 1 } } } as never), true);
  assert.deepEqual(fitness.healthProfile(), { birthYear: 1975, sex: "female" });
});
