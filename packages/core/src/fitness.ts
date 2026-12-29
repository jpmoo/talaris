// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * Health, from a tracker (DESIGN, *Health*): a Fitbit Air, or anything that syncs to Google Health, read through the
 * Google Health API (the Fitbit Web API was switched off on 2026-11-02). Today's steps, last night's sleep, the
 * resting heart rate, HRV and SpO2 Google worked out, the latest heart rate, and the tracker's battery and last sync —
 * for the bar's Health item and its popup.
 *
 * **Your own Google sign-in.** Google gives no shared client for this: you make one (a Desktop app client, in a Google
 * Cloud project of your own with the Google Health API on), and type its id and secret into Settings › Health. Both,
 * and the refresh token the sign-in gives, are kept in the login keyring, never in a file. Signing in is Google's own
 * page in your browser, coming back to a listener here on 127.0.0.1 for as long as it takes (PKCE, a state checked).
 *
 * **Read, never written to Google.** What was read is held here for the bar, read again when it is ten minutes old and
 * something asks. Each measure is read on its own, so one Google does not have (or answers oddly) leaves the rest.
 *
 * **Carried to your other machines** by Talaris's own sync (`health:`, sealed in its log, as everything it carries is):
 * the machine signed in (the laptop) says what it read, and the others — Morgan's brain on home-server, the decks —
 * keep the latest, sealed, and answer with it, saying when it was read and by which machine. So Morgan has it from
 * every device; while the laptop is closed nothing newer is read (decided 2026-12-15, over a second sign-in).
 */

import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import { BadRequest, Conflict } from "./errors.js";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR, forgetSecret, getSecret, setSecret, storeKey } from "./vault.js";
import { machine, write as writeRecord, type Rec } from "./records.js";
import { seal, unseal } from "./seal.js";
import { writeAtomic } from "./store.js";

const API = "https://health.googleapis.com/v4/users/me";
const AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";
const SCOPES = ["activity_and_fitness", "health_metrics_and_measurements", "sleep", "settings"].map((s) => `https://www.googleapis.com/auth/googlehealth.${s}.readonly`);
const ID = "health:clientId", SECRET = "health:clientSecret", REFRESH = "health:refreshToken";
/** Read again once this old, when asked. */
const STALE_MS = 10 * 60_000;
/** A sign-in not finished in this long is let go of, and its listener closed. */
const SIGN_IN_MS = 10 * 60_000;

/**
 * A night. `timeline`: each stretch of it in order, its stage and when (ISO times), for the hour-by-hour chart; `wakes`:
 * the short awakenings Google lists apart, too brief to be stretches of their own. Both absent when Google gave none.
 */
export interface Sleep { start: string; end: string; asleep: number; inBed: number; stages: Record<string, number>;
  timeline?: { stage: string; start: string; end: string }[]; wakes?: { start: string; end: string }[] }
export interface Today {
  day: string;
  steps: number | null;
  sleep: Sleep | null;
  restingHeartRate: number | null;
  heartRate: { bpm: number; at: string } | null;
  hrv: number | null;
  spo2: number | null;
  device: { name: string; battery: number | null; batteryStatus: string; lastSync: string } | null;
  /** Today's steps hour by hour, by the clock's hour (0–23), for the panel's bars; absent when it could not be read. */
  stepsByHour?: number[];
  /** Read on an earlier day than `day` (asOfToday): nothing of today's has come yet, for the panel to say so. */
  readOn?: string;
  /** When it was read; what could not be, by measure, said plainly (for Settings, not the bar). */
  at: number;
  problems: Record<string, string>;
}

const secret = (name: string): string => { try { return getSecret(name) ?? ""; } catch { return ""; } };

// ------------------------------------------------------------ your client, and signing in

/** What Settings › Health shows: whether a client is there, and whether you are signed in. Never the secrets. */
export function healthStatus() {
  const id = secret(ID);
  return { client: Boolean(id && secret(SECRET)), clientId: id, connected: Boolean(secret(REFRESH)), signingIn: Boolean(pending),
    ...(lastError ? { error: lastError } : {}), ...(cache ? { at: cache.at, problems: cache.problems } : {}) };
}

/** Your client's id and secret, typed in Settings: kept in the keyring. A new client signs you out of the old. */
export function setHealthClient(b: { clientId?: string; clientSecret?: string }) {
  const id = String(b.clientId ?? "").trim(), sec = b.clientSecret === undefined ? undefined : String(b.clientSecret).trim();
  if (!id) { forgetSecret(ID); forgetSecret(SECRET); signOut(); return healthStatus(); }
  if (!/\.apps\.googleusercontent\.com$/.test(id)) throw new BadRequest("a Google client id ends in .apps.googleusercontent.com");
  if (id !== secret(ID)) signOut();
  setSecret(ID, id);
  if (sec) setSecret(SECRET, sec);
  return healthStatus();
}

let pending: { server: Server; state: string; verifier: string; redirect: string; timer: NodeJS.Timeout } | null = null;
let lastError = "";

/**
 * Signing in begun: a listener on 127.0.0.1, and Google's page to open in the browser (the page opens it). `port`: the
 * listener's, fixed — a machine with no screen (Morgan's brain, on home-server) signs in through a tunnel from one that
 * has one (`talaris-core health sign-in`, ssh -L), which needs to know the port before it starts.
 */
export async function beginSignIn(port = 0): Promise<{ url: string }> {
  const id = secret(ID), sec = secret(SECRET);
  if (!id || !sec) throw new Conflict("type your Google client's id and secret first");
  endSignIn();
  const state = randomBytes(16).toString("hex"), verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://127.0.0.1");
    if (u.pathname !== "/") { res.writeHead(404).end(); return; }
    const page = (title: string, said: string) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:16px system-ui;margin:4em auto;max-width:32em"><h2>${title}</h2><p>${said}</p>`);
    };
    if (u.searchParams.get("state") !== state) { page("Not signed in", "That answer was not for this sign-in. Start again from Settings › Health."); return; }
    const code = u.searchParams.get("code");
    if (!code) { lastError = u.searchParams.get("error") ?? "Google did not sign you in"; page("Not signed in", `Google said: ${lastError}. You can close this tab.`); endSignIn(); return; }
    void tokens({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: pending!.redirect }).then((t) => {
      if (!t.refresh_token) throw new Error("Google gave no refresh token; remove Talaris's access in your Google account and sign in again");
      setSecret(REFRESH, t.refresh_token);
      access = { token: t.access_token, until: Date.now() + (Number(t.expires_in) || 3600) * 1000 - 60_000 };
      lastError = "";
      cache = null;
      page("Signed in", "Talaris can read your health data now. You can close this tab.");
      void refresh();
    }, (e: Error) => { lastError = e.message; page("Not signed in", `${e.message}. You can close this tab.`); }).finally(endSignIn);
  });
  await new Promise<void>((ok, fail) => { server.once("error", fail); server.listen(Math.max(0, Math.min(65535, Math.floor(port) || 0)), "127.0.0.1", ok); });
  const redirect = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  pending = { server, state, verifier, redirect, timer: setTimeout(endSignIn, SIGN_IN_MS) };
  pending.timer.unref?.();
  const q = new URLSearchParams({ client_id: id, redirect_uri: redirect, response_type: "code", scope: SCOPES.join(" "), access_type: "offline", prompt: "consent",
    state, code_challenge: challenge, code_challenge_method: "S256" });
  return { url: `${AUTH}?${q}` };
}
function endSignIn(): void {
  if (!pending) return;
  clearTimeout(pending.timer);
  pending.server.close();
  pending = null;
}

/** Signed out: the refresh token let go of here (and revoked at Google, as far as it can be). */
export function signOut() {
  const r = secret(REFRESH);
  if (r) void fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(r)}`, { method: "POST", signal: AbortSignal.timeout(10_000) }).catch(() => {});
  forgetSecret(REFRESH);
  access = null;
  cache = null;
  return healthStatus();
}

let access: { token: string; until: number } | null = null;
async function tokens(body: Record<string, string>): Promise<{ access_token: string; expires_in?: number; refresh_token?: string }> {
  const res = await fetch(TOKEN, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, signal: AbortSignal.timeout(20_000),
    body: new URLSearchParams({ client_id: secret(ID), client_secret: secret(SECRET), ...body }) });
  const got = await res.json().catch(() => ({})) as Record<string, string>;
  if (!res.ok) throw new Error(got.error_description || got.error || `Google answered ${res.status}`);
  return got as never;
}
async function accessToken(): Promise<string> {
  if (access && Date.now() < access.until) return access.token;
  const r = secret(REFRESH);
  if (!r) throw new Conflict("not signed in to Google Health");
  try {
    const t = await tokens({ grant_type: "refresh_token", refresh_token: r });
    access = { token: t.access_token, until: Date.now() + (Number(t.expires_in) || 3600) * 1000 - 60_000 };
    return access.token;
  } catch (e) {
    // Revoked, or expired (a client left in Testing gives tokens for 7 days): signed out, and said so.
    if (/invalid_grant|expired|revoked/i.test((e as Error).message)) { forgetSecret(REFRESH); lastError = "Google's sign-in has expired: sign in again in Settings › Health"; }
    throw e;
  }
}
async function call(path: string, init: { method?: string; body?: unknown } = {}): Promise<Record<string, unknown>> {
  const res = await fetch(`${API}/${path}`, { method: init.method ?? "GET", signal: AbortSignal.timeout(20_000),
    headers: { Authorization: `Bearer ${await accessToken()}`, Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}) },
    ...(init.body ? { body: JSON.stringify(init.body) } : {}) });
  const got = await res.json().catch(() => ({})) as Record<string, unknown>;
  if (!res.ok) {
    const err = (got.error ?? {}) as { message?: string; status?: string; details?: { reason?: string }[] };
    if (JSON.stringify(err).includes("ACCOUNT_NOT_LINKED")) throw new Error("your Google account is not linked to Google Health yet (the Google Health app does it)");
    throw new Error(err.message || err.status || `Google answered ${res.status}`);
  }
  return got;
}

/** Google's answer to one read-only path as it came (Settings' problems, and putting a reading right): GET only. */
export async function healthRaw(path: string): Promise<Record<string, unknown>> {
  if (!/^(dataTypes|pairedDevices|identity)[\w\-/:.?=&%"<>!* ]*$/.test(path)) throw new BadRequest("not a Google Health path");
  return call(path);
}

// ------------------------------------------------------------ what is read

let cache: Today | null = null;
let reading: Promise<Today> | null = null;

/**
 * A reading as it stands today: one made on an earlier day keeps its daily measures (the latest there is, as ever),
 * but its steps, its heart rate and its night are that day's. Shown as today's until the morning's first reading came
 * (on a machine not signed in, until the one that is was opened), the night before last was "last night" (2026-12-28).
 */
export function asOfToday(t: Today, today = dayOf(new Date())): Today {
  if (t.day === today) return t;
  const { stepsByHour: _s, ...rest } = t;
  return { ...rest, day: today, readOn: t.day, steps: null, sleep: null, heartRate: null };
}

/** What was read, at once (the bar asks often, and must never wait); read again behind it when it is old. `fresh`: waited for. */
export async function healthToday(fresh = false): Promise<(Today & { connected: true; by?: string; profile: Profile }) | { connected: boolean; reading?: boolean; error?: string }> {
  if (!secret(REFRESH)) {
    // Not signed in here: what the machine that is signed in last said, if it has (another machine's, by sync).
    const k = keptHere();
    if (k) return { ...asOfToday(k), by: k.by, connected: true, profile: healthProfile() };
    return { connected: false, ...(lastError ? { error: lastError } : {}) };
  }
  const old = !cache || Date.now() - cache.at > STALE_MS || cache.day !== dayOf(new Date());
  if (old || fresh) { const r = refresh(); if (fresh) await r.catch(() => {}); }
  return cache ? { ...asOfToday(cache), connected: true, profile: healthProfile() } : { connected: true, reading: true, ...(lastError ? { error: lastError } : {}) };
}

function refresh(): Promise<Today> {
  if (reading) return reading;
  reading = readAll().then(({ today: t, measured }) => { cache = t; carry(t); keepToday(t, measured); void backfill(); return t; }).finally(() => { reading = null; });
  return reading;
}

// ------------------------------------------------------------ day by day

/**
 * Each day's health, kept for seeing what goes with what (the Health popup's calendar, Morgan's health_history, beside
 * the gut check, gut.ts): its steps, the sleep that ended that morning, its resting heart rate, HRV and SpO2. Filled as
 * the day is read, and once a day the last BACKFILL days are read again from Google, so a day the laptop was closed
 * is filled too. Sealed, and carried to the other machines by sync (`hday:<day>`), a field at a time.
 */
export interface Day { steps?: number; asleep?: number; inBed?: number; stages?: Record<string, number>; restingHeartRate?: number; hrv?: number; spo2?: number;
  /** The night's skin temperature on the wrist (°C), as the tracker derives it: its own number, the person's usual worked out from it (scores.ts). */
  sleepTemp?: number;
  /** From the night's stretches (nightOf): minutes to fall asleep, minutes awake after it (not the final waking), the longest of those. */
  latency?: number; waso?: number; longestWake?: number;
  /** The night itself, for seeing a past day as today is seen (the Health panel's days): when it began and ended, its stretches. */
  night?: { start: string; end: string; timeline?: Sleep["timeline"]; wakes?: Sleep["wakes"] };
  /** Its steps hour by hour, as last read that day (kept from 2026-12-21 on; not read back for days before). */
  stepsByHour?: number[] }
const DAYS = () => join(DATA_DIR, "health-days.sealed");
/** A year: as far as the Health popup's trends go. */
const BACKFILL = 366;
let days: Record<string, Day> | null = null;
function loadDays(): Record<string, Day> {
  if (days) return days;
  try { days = existsSync(DAYS()) ? JSON.parse(unseal(storeKey(), readFileSync(DAYS())).toString("utf8")) as Record<string, Day> : {}; } catch { days = {}; }
  return days;
}
const saveDays = () => writeAtomic(DAYS(), seal(storeKey(), JSON.stringify(loadDays())));

/** What is newly known of a day, kept, and said to the others. Nothing new, nothing written. */
export function keepDay(day: string, d: Day, save = true): boolean {
  const all = loadDays(), was = all[day] ?? {}, set: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(d) as [keyof Day, unknown][]) {
    if (v === null || v === undefined || (typeof v === "number" && !Number.isFinite(v))) continue;
    if (JSON.stringify(was[k]) !== JSON.stringify(v)) set[k] = v;
  }
  if (!Object.keys(set).length) return false;
  all[day] = { ...was, ...set } as Day;
  if (save) saveDays();
  writeRecord({ of: `hday:${day}`, set });
  return true;
}
const nightAt = (s: Sleep) => ({ start: s.start, end: s.end, ...(s.timeline ? { timeline: s.timeline } : {}), ...(s.wakes ? { wakes: s.wakes } : {}) });
/**
 * What was read, on the days it is of. The measures a day has one of (`measured`) by their own dates: what the panel
 * shows is the latest there is, which until the morning's has come is an earlier day's.
 */
function keepToday(t: Today, measured: Record<string, Day>): void {
  keepDay(t.day, { ...(t.steps !== null ? { steps: t.steps } : {}), ...(t.stepsByHour ? { stepsByHour: t.stepsByHour } : {}) });
  for (const [day, d] of Object.entries(measured)) keepDay(day, d);
  if (t.sleep) keepDay(dayOf(new Date(t.sleep.end)), { asleep: t.sleep.asleep, inBed: t.sleep.inBed, stages: t.sleep.stages, ...nightOf(t.sleep.timeline), night: nightAt(t.sleep) });
}
/** Another machine's day (sync-apply.ts). */
export function applyHealthDay(r: Rec): boolean {
  const day = r.of.slice("hday:".length);
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || !r.set) return false;
  const all = loadDays();
  all[day] = { ...(all[day] ?? {}), ...(r.set as Day) };
  saveDays();
  return true;
}
/** The days between two (inclusive) as kept. */
export function healthDays(from: string, to: string): Record<string, Day> {
  const out: Record<string, Day> = {};
  for (const [day, d] of Object.entries(loadDays())) if (day >= from && day <= to) out[day] = d;
  return out;
}

let backfilled = "";
/** The last BACKFILL days read again from Google, once a day, by the machine signed in. */
async function backfill(): Promise<void> {
  const today = dayOf(new Date());
  if (backfilled === today || !secret(REFRESH)) return;
  backfilled = today;
  try {
    const now = new Date(), end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1), start = new Date(end.getTime() - (BACKFILL + 1) * 86_400_000);
    const found: Record<string, Day> = {};
    const add = (day: string, d: Day) => { found[day] = { ...(found[day] ?? {}), ...d }; };
    // Steps a roll-up of at most 90 days at a time (aggregate-data's limit).
    for (let from = start; from < end; from = new Date(Math.min(end.getTime(), from.getTime() + 90 * 86_400_000))) {
      const to = new Date(Math.min(end.getTime(), from.getTime() + 90 * 86_400_000));
      const steps = await call("dataTypes/steps/dataPoints:dailyRollUp", { method: "POST", body: { range: { start: civil(from), end: civil(to) }, windowSizeDays: 1 } }).catch(() => ({}));
      for (const [day, n] of stepsByDay(steps)) add(day, { steps: n });
    }
    let token = "", sleeps: Record<string, unknown>[] = [];
    for (let page = 0; page < 20; page++) {
      const got = await call(`dataTypes/sleep/dataPoints:reconcile?filter=${encodeURIComponent(`sleep.interval.civil_end_time >= "${dayOf(start)}"`)}&pageSize=25${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`).catch(() => ({} as Record<string, unknown>));
      sleeps = [...sleeps, ...((got.dataPoints ?? []) as Record<string, unknown>[])];
      token = String(got.nextPageToken ?? "");
      if (!token) break;
    }
    for (const [day, s] of sleepByDay({ dataPoints: sleeps })) add(day, { asleep: s.asleep, inBed: s.inBed, stages: s.stages, ...nightOf(s.timeline), night: nightAt(s) });
    for (const [type, field] of [["daily-resting-heart-rate", "restingHeartRate"], ["daily-heart-rate-variability", "hrv"], ["daily-oxygen-saturation", "spo2"], ["daily-sleep-temperature-derivations", "sleepTemp"]] as const) {
      const got = await call(`dataTypes/${type}/dataPoints?pageSize=1000`).catch(() => ({}));
      for (const [day, v] of numbersByDay(got)) if (day >= dayOf(start)) add(day, { [field]: v } as Day);
    }
    let any = false;
    for (const [day, d] of Object.entries(found)) any = keepDay(day, d, false) || any;
    if (any) saveDays();
  } catch { backfilled = ""; }
}

// ------------------------------------------------------------ who it is for

/**
 * The person's birth year and, if they say it, their sex (Settings › Health): what the panel's usual ranges are by —
 * sleep's length, each stage's share and the day's step goal change with age, the stages a little with sex. Kept
 * sealed, and carried to the other machines (`hprof:`) so the web's Health and the decks read the same.
 */
export interface Profile { birthYear?: number; sex?: "female" | "male" }
const PROFILE = () => join(DATA_DIR, "health-profile.sealed");
let profile: Profile | undefined;
export function healthProfile(): Profile {
  if (profile) return profile;
  try { profile = existsSync(PROFILE()) ? JSON.parse(unseal(storeKey(), readFileSync(PROFILE())).toString("utf8")) as Profile : {}; } catch { profile = {}; }
  return profile;
}
function cleanProfile(b: Record<string, unknown>): Profile {
  const year = Number(b.birthYear), now = new Date().getFullYear();
  return { ...(Number.isInteger(year) && year >= now - 110 && year <= now - 13 ? { birthYear: year } : {}),
    ...(b.sex === "female" || b.sex === "male" ? { sex: b.sex } : {}) };
}
export function setHealthProfile(b: Record<string, unknown>): Profile {
  if (b.birthYear != null && b.birthYear !== "" && !cleanProfile({ birthYear: b.birthYear }).birthYear) throw new BadRequest("a birth year between 110 and 13 years ago");
  profile = cleanProfile(b);
  writeAtomic(PROFILE(), seal(storeKey(), JSON.stringify(profile)));
  writeRecord({ of: "hprof:", set: { profile } });
  return profile;
}
export function applyHealthProfile(r: Rec): boolean {
  if (!r.set || typeof r.set.profile !== "object") return false;
  profile = cleanProfile(r.set.profile as Record<string, unknown>);
  writeAtomic(PROFILE(), seal(storeKey(), JSON.stringify(profile)));
  return true;
}

// ------------------------------------------------------------ carried to the other machines

/** What another machine read and said, kept sealed here: the latest, and which machine read it. */
export type Carried = Today & { by: string };
const KEPT = () => join(DATA_DIR, "health.sealed");
let carried: Carried | null | undefined;
let said = "";
/** Said to the others when something but the moment of reading changed (or an hour has gone by without saying). */
function carry(t: Today): void {
  if (!Object.keys(t.problems).length || t.steps !== null || t.sleep || t.heartRate) {
    const { at: _a, problems: _p, ...what } = t;
    const now = JSON.stringify(what);
    if (now === said.split("\n")[0] && Date.now() - Number(said.split("\n")[1] ?? 0) < 3_600_000) return;
    said = `${now}\n${Date.now()}`;
    writeRecord({ of: "health:", set: { today: { ...t, problems: {} }, by: machine().name } });
  }
}
function keptHere(): Carried | null {
  if (carried !== undefined) return carried;
  try { carried = existsSync(KEPT()) ? JSON.parse(unseal(storeKey(), readFileSync(KEPT())).toString("utf8")) as Carried : null; } catch { carried = null; }
  return carried;
}
/** Another machine's reading arrived (sync-apply.ts): the latest kept, sealed; an older one let go. */
export function applyHealth(r: Rec): boolean {
  const t = r.set?.today as Today | undefined;
  if (!t || typeof t !== "object" || typeof t.at !== "number") return false;
  const was = keptHere();
  if (was && was.at >= t.at) return true;
  carried = { ...t, problems: {}, by: String(r.set?.by ?? "") };
  writeAtomic(KEPT(), seal(storeKey(), JSON.stringify(carried)));
  return true;
}

const pad = (n: number) => String(n).padStart(2, "0");
export const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const civil = (d: Date) => ({ date: { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() }, time: { hours: 0, minutes: 0, seconds: 0, nanos: 0 } });

async function readAll(): Promise<{ today: Today; measured: Record<string, Day> }> {
  const now = new Date(), today = new Date(now.getFullYear(), now.getMonth(), now.getDate()), tomorrow = new Date(today.getTime() + 86_400_000);
  const weekAgo = new Date(today.getTime() - 7 * 86_400_000);
  const problems: Record<string, string> = {};
  const one = async <T>(name: string, f: () => Promise<T>): Promise<T | null> => {
    try { return await f(); } catch (e) { problems[name] = (e as Error).message; return null; }
  };
  // A measure with one value a day: the last ten days' each kept for its day, the latest of the week answered.
  const measured: Record<string, Day> = {};
  const daily = async (type: string, field: "restingHeartRate" | "hrv" | "spo2" | "sleepTemp") => {
    const got = await call(`dataTypes/${type}/dataPoints?pageSize=10`);
    for (const [day, v] of numbersByDay(got)) measured[day] = { ...measured[day], [field]: v };
    return latestNumber(got, weekAgo);
  };
  const q = (filter: string, size = 25) => `filter=${encodeURIComponent(filter)}&pageSize=${size}`;
  const [steps, sleep, resting, heart, hrv, spo2, device] = await Promise.all([
    one("steps", async () => stepsOf(await call("dataTypes/steps/dataPoints:dailyRollUp", { method: "POST", body: { range: { start: civil(today), end: civil(tomorrow) }, windowSizeDays: 1 } }))),
    one("sleep", async () => sleepOf(await call(`dataTypes/sleep/dataPoints:reconcile?${q(`sleep.interval.civil_end_time >= "${dayOf(new Date(today.getTime() - 86_400_000))}T12:00:00" AND sleep.interval.civil_end_time < "${dayOf(tomorrow)}"`)}`))),
    one("restingHeartRate", () => daily("daily-resting-heart-rate", "restingHeartRate")),
    one("heartRate", async () => latestHeart(await call(`dataTypes/heart-rate/dataPoints?${q(`heart_rate.sample_time.physical_time >= "${new Date(now.getTime() - 3 * 3_600_000).toISOString()}"`, 1000)}`))),
    one("hrv", () => daily("daily-heart-rate-variability", "hrv")),
    one("spo2", () => daily("daily-oxygen-saturation", "spo2")),
    one("device", async () => deviceOf(await call("pairedDevices"))),
    // The night's temperature comes some time after waking: read once a day (backfill), a morning opened early went
    // without it, and without a sleep score, all day (2026-12-26). Not shown itself, so no problem of its own.
    daily("daily-sleep-temperature-derivations", "sleepTemp").catch(() => null),
  ]);
  // Hour by hour: Google keeps steps a minute at a time; read a page at a time and summed by the hour on the clock.
  const byHour = await (async () => {
    let token = "", points: Record<string, unknown>[] = [];
    for (let page = 0; page < 10; page++) {
      const got = await call(`dataTypes/steps/dataPoints?${q(`steps.interval.civil_start_time >= "${dayOf(today)}T00:00:00"`, 1000)}${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`);
      points = [...points, ...((got.dataPoints ?? []) as Record<string, unknown>[])];
      token = String(got.nextPageToken ?? "");
      if (!token) break;
    }
    return stepsByHourOf({ dataPoints: points }, dayOf(today));
  })().catch(() => null);
  if (Object.keys(problems).length === 7) lastError = Object.values(problems)[0]!;
  else lastError = "";
  const read: Today = { day: dayOf(now), steps, sleep, restingHeartRate: resting, heartRate: heart, hrv, spo2, device, ...(byHour ? { stepsByHour: byHour } : {}), at: Date.now(), problems };
  return { today: read, measured };
}

// ------------------------------------------------------------ Google's answers, read (exported for the tests)

const num = (v: unknown): number | null => { const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN; return Number.isFinite(n) ? n : null; };

/** Today's steps, from a daily roll-up: none worn, null; worn and still, 0. */
export function stepsOf(got: Record<string, unknown>): number | null {
  const points = (got.rollupDataPoints ?? []) as { steps?: { countSum?: unknown } }[];
  const sums = points.map((p) => num(p.steps?.countSum)).filter((n): n is number => n !== null);
  return sums.length ? sums.reduce((a, b) => a + b, 0) : null;
}

/** A day's minute-by-minute steps summed by the hour on the clock where they were taken; null when none are that day. */
export function stepsByHourOf(got: Record<string, unknown>, day: string): number[] | null {
  type P = { steps?: { count?: unknown; interval?: { civilStartTime?: { date?: { year?: number; month?: number; day?: number }; time?: { hours?: number } } } } };
  const hours = Array<number>(24).fill(0);
  // One source: the one with the most points, which is the tracker's minute by minute. The phone's longer stretches
  // (HealthKit's) overlap its minutes, and Google's day total counts the tracker's alone; and within it, a minute once.
  type Q = P & { dataSource?: { platform?: string }; steps?: { interval?: { civilStartTime?: { time?: { minutes?: number } } } } };
  const all = (got.dataPoints ?? []) as Q[], counts = new Map<string, number>();
  for (const p of all) counts.set(p.dataSource?.platform ?? "", (counts.get(p.dataSource?.platform ?? "") ?? 0) + 1);
  const source = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
  const minutes = new Map<string, { h: number; n: number }>();
  for (const p of all.filter((x) => (x.dataSource?.platform ?? "") === source)) {
    const c = p.steps?.interval?.civilStartTime, d = c?.date;
    if (!d || `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}` !== day) continue;
    const h = c?.time?.hours ?? 0, key = `${h}:${c?.time?.minutes ?? 0}`, n = num(p.steps?.count) ?? 0;
    if (h >= 0 && h < 24 && n >= (minutes.get(key)?.n ?? -1)) minutes.set(key, { h, n });
  }
  for (const { h, n } of minutes.values()) hours[h]! += n;
  const any = minutes.size > 0;
  return any ? hours : null;
}

/**
 * Last night's sleep: the main one if Google says which, else the longest. Never a nap, though it be all there is (the
 * afternoon's, until the night comes; and Google may call a day's only nap its main sleep): that is not a night.
 */
export function sleepOf(got: Record<string, unknown>): Sleep | null {
  type Span = { startTime?: string; endTime?: string; type?: string };
  type P = { sleep?: { interval?: { startTime?: string; endTime?: string }; stages?: Span[]; shortAwakenings?: Span[]; metadata?: { mainSleep?: boolean; main?: boolean; nap?: boolean }; summary?: Record<string, unknown> & { stagesSummary?: { type?: string; minutes?: unknown }[] } } };
  const all = ((got.dataPoints ?? []) as P[]).map((p) => p.sleep).filter((s): s is NonNullable<P["sleep"]> => Boolean(s?.interval?.endTime) && !s?.metadata?.nap);
  if (!all.length) return null;
  const asleep = (s: (typeof all)[number]) => num(s.summary?.minutesAsleep) ?? 0;
  const main = all.find((s) => s.metadata?.mainSleep || s.metadata?.main) ?? all.sort((a, b) => asleep(b) - asleep(a))[0]!;
  const stages: Record<string, number> = {};
  for (const x of main.summary?.stagesSummary ?? []) if (x.type) stages[x.type.toLowerCase()] = num(x.minutes) ?? 0;
  const night: Sleep = { start: main.interval!.startTime ?? "", end: main.interval!.endTime!, asleep: asleep(main),
    inBed: num(main.summary?.minutesInSleepPeriod) ?? asleep(main) + (num(main.summary?.minutesAwake) ?? 0), stages };
  const timeline = (main.stages ?? []).filter((x) => x.type && x.startTime && x.endTime)
    .map((x) => ({ stage: x.type!.toLowerCase(), start: x.startTime!, end: x.endTime! }))
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const wakes = (main.shortAwakenings ?? []).filter((x) => x.startTime && x.endTime).map((x) => ({ start: x.startTime!, end: x.endTime! }));
  if (timeline.length) night.timeline = timeline;
  if (wakes.length) night.wakes = wakes;
  return night;
}

/**
 * How the night went, from its stretches: `latency`, the minutes awake before the first sleep; `waso`, the minutes
 * awake after it, the final waking left out (getting up is not a broken night); `longestWake`, the longest of those.
 * Nothing without stretches.
 */
export function nightOf(timeline?: Sleep["timeline"]): Pick<Day, "latency" | "waso" | "longestWake"> {
  if (!timeline?.length) return {};
  const min = (x: { start: string; end: string }) => (Date.parse(x.end) - Date.parse(x.start)) / 60_000;
  const first = timeline.findIndex((x) => x.stage !== "awake");
  if (first < 0) return {};
  let last = timeline.length - 1;
  while (last > first && timeline[last]!.stage === "awake") last--;
  const latency = timeline.slice(0, first).reduce((n, x) => n + min(x), 0);
  const awake = timeline.slice(first, last + 1).filter((x) => x.stage === "awake").map(min);
  return { latency: Math.round(latency), waso: Math.round(awake.reduce((a, b) => a + b, 0)), longestWake: Math.round(Math.max(0, ...awake)) };
}

/** The latest heart rate in what came back, by its sample time. */
export function latestHeart(got: Record<string, unknown>): { bpm: number; at: string } | null {
  const pts = ((got.dataPoints ?? []) as { heartRate?: { beatsPerMinute?: unknown; sampleTime?: { physicalTime?: string } } }[])
    .map((p) => ({ bpm: num(p.heartRate?.beatsPerMinute), at: p.heartRate?.sampleTime?.physicalTime ?? "" })).filter((p) => p.bpm !== null && p.at);
  pts.sort((a, b) => b.at.localeCompare(a.at));
  return pts[0] ? { bpm: pts[0].bpm!, at: pts[0].at } : null;
}

/**
 * The newest value of a daily measure (resting heart rate, HRV, SpO2), not older than `since`: each point's day found
 * wherever it says it (a civil date, or a time), and its value as the one number it holds that is not part of a date —
 * read so, because the docs do not say these types' field names.
 */
export function latestNumber(got: Record<string, unknown>, since: Date): number | null {
  const found = [...numbersByDay(got)].map(([day, value]) => ({ day, value }));
  found.sort((a, b) => b.day.localeCompare(a.day));
  const top = found.find((f) => f.day >= dayOf(since));
  return top ? top.value : null;
}

/** A daily measure's value for each day it has one (latestNumber's reading of a point), to one decimal. */
export function numbersByDay(got: Record<string, unknown>): Map<string, number> {
  const found: { day: string; value: number }[] = [];
  for (const p of (got.dataPoints ?? []) as Record<string, unknown>[]) {
    let day = "", value: number | null = null;
    const walk = (v: unknown, key: string) => {
      if (v && typeof v === "object") {
        const o = v as Record<string, unknown>;
        if (typeof o.year === "number" && typeof o.month === "number" && typeof o.day === "number") { day ||= `${o.year}-${pad(o.month)}-${pad(o.day)}`; return; }
        for (const [k, x] of Object.entries(o)) walk(x, k);
        return;
      }
      if (typeof v === "string" && /^\d{4}-\d\d-\d\dT/.test(v)) { day ||= v.slice(0, 10); return; }
      if (/name|offset|count|status|version|type|nanos|seconds/i.test(key)) return;
      const n = num(v);
      if (n !== null && value === null) value = n;
    };
    walk(p, "");
    if (value !== null && day) found.push({ day, value });
  }
  return new Map(found.map((f) => [f.day, Math.round(f.value * 10) / 10]));
}

/** Steps for each day of a daily roll-up, by its civil start. */
export function stepsByDay(got: Record<string, unknown>): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of (got.rollupDataPoints ?? []) as { civilStartTime?: { date?: { year: number; month: number; day: number } }; steps?: { countSum?: unknown } }[]) {
    const d = p.civilStartTime?.date, n = num(p.steps?.countSum);
    if (d && n !== null) out.set(`${d.year}-${pad(d.month)}-${pad(d.day)}`, n);
  }
  return out;
}

/** Each morning's sleep (the day it ended on, here): the main one if Google says, else the longest. */
export function sleepByDay(got: Record<string, unknown>): Map<string, Sleep> {
  const by = new Map<string, Record<string, unknown>[]>();
  for (const p of (got.dataPoints ?? []) as { sleep?: { interval?: { endTime?: string } } }[]) {
    const end = p.sleep?.interval?.endTime;
    if (!end) continue;
    const day = dayOf(new Date(end));
    by.set(day, [...(by.get(day) ?? []), p as Record<string, unknown>]);
  }
  const out = new Map<string, Sleep>();
  for (const [day, pts] of by) { const s = sleepOf({ dataPoints: pts }); if (s) out.set(day, s); }
  return out;
}

/** The tracker: the one synced most lately. */
export function deviceOf(got: Record<string, unknown>): Today["device"] {
  const all = ((got.pairedDevices ?? got.devices ?? []) as Record<string, unknown>[]).map((d) => ({
    name: String(d.deviceVersion ?? d.deviceType ?? "Tracker"), battery: num(d.batteryLevel), batteryStatus: String(d.batteryStatus ?? ""), lastSync: String(d.lastSyncTime ?? "") }));
  all.sort((a, b) => b.lastSync.localeCompare(a.lastSync));
  return all[0] ?? null;
}
