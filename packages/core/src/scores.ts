// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * Health's scores (DESIGN, *Health*): four lines worked out of the rest, each 0 to 100.
 *
 * - **Effort** is the day's demand, from the calendar (calendar-view.ts): how much of the working day is taken by
 *   events, and how many there are. A day away (an all-day vacation, holiday or out of office) is light, whatever else
 *   is on it. It is only suggested: the daily page offers it, and the person confirms it or says another (gut.ts).
 * - **Load** is that effort as it weighs on the person: confirmed effort against the energy they said. Nothing until
 *   both are said.
 * - **Sleep quality** is the night that ended that morning: its length, how unbroken it was, its deep and REM, its
 *   HRV against their own usual, and its temperature against their own usual nights (the tracker's baseline takes weeks to come; their own nights do not).
 *   Nothing until all three are there with four nights of each before (USUAL_NIGHTS): a part-score would change its
 *   meaning as the rest arrived. State, made of it, waits with it.
 * - **State** is that night's sleep quality with the mood they said. Nothing until both are there.
 *
 * Worked out as they are asked, never kept: change a gauge or a night, and every score that leans on it follows.
 */

import { viewRange, type ViewEvent } from "./calendar-view.js";
import { healthDays, type Day } from "./fitness.js";
import { gutDays, type Gut } from "./gut.js";
import { isHidden } from "./hidden-events.js";

const DAY_MS = 86_400_000;
const pad = (n: number) => String(n).padStart(2, "0");
const dayOf = (t: Date) => `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
const dateOf = (day: string) => { const [y, m, d] = day.split("-").map(Number); return new Date(y!, m! - 1, d!); };
const clamp = (x: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };

// ------------------------------------------------------------ effort, from the calendar

/** A day away: all of it, whatever else is on it. */
const AWAY = /\b(vacation|holiday|pto|out of (the )?office|ooo|day off|off work|annual leave|sick( day| leave)?|leave|recess|break|no school|school closed)\b/i;
/** Time that asks nothing of you, though it is on the calendar. */
const RESTFUL = /\b(lunch|commute|travel time|drive|flight|gym|workout|walk|dinner|breakfast|personal|doctor|dentist|birthday)\b/i;
/** The working day the busy time is counted within. */
const WORK_FROM = 8, WORK_TO = 18;

export interface EffortGuess { value: 1 | 2 | 3 | 4 | 5; busyMinutes: number; events: number; away?: string }

/** Whether the person said no to an event: their own answer among its attendees, by the calendar's address. */
function declined(e: ViewEvent, emails: Set<string>): boolean {
  const at = Array.isArray(e.attendees) ? (e.attendees as { email?: string; answer?: string; partstat?: string }[]) : [];
  return at.some((a) => a.email && emails.has(a.email.toLowerCase()) && /declin/i.test(String(a.answer ?? a.partstat ?? "")));
}

/** The day's demand, from what is on the calendar: light (1) to heavy (5). */
export function effortGuess(day: string, items: ViewEvent[], emails: Set<string> = new Set()): EffortGuess {
  const start = dateOf(day).getTime(), end = start + DAY_MS;
  // Hidden by hand (a duplicate, say: hidden-events.ts) is not on the day.
  const today = items.filter((e) => e.end > start && e.start < end && !declined(e, emails) && !isHidden(e));
  const away = today.find((e) => e.allDay && AWAY.test(e.title ?? ""));
  if (away) return { value: 1, busyMinutes: 0, events: 0, away: String(away.title) };
  const from = start + WORK_FROM * 3_600_000, to = start + WORK_TO * 3_600_000;
  const timed = today.filter((e) => !e.allDay && !RESTFUL.test(e.title ?? "") && e.end - e.start < 12 * 3_600_000)
    .map((e) => [Math.max(e.start, from), Math.min(e.end, to)] as [number, number]).filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0]);
  // Overlapping events (the same meeting on two calendars) count once.
  let busy = 0, upTo = 0;
  for (const [a, b] of timed) { if (b > upTo) { busy += b - Math.max(a, upTo); upTo = b; } }
  const minutes = Math.round(busy / 60_000);
  let value = minutes < 60 ? 1 : minutes < 150 ? 2 : minutes < 270 ? 3 : minutes < 390 ? 4 : 5;
  // Many short meetings ask more than the minutes say: switching between them.
  if (timed.length >= 6) value = Math.min(5, value + 1);
  return { value: value as 1 | 2 | 3 | 4 | 5, busyMinutes: minutes, events: timed.length };
}

/** Each day's guess between two, from the calendar as the desktop machine shared it. */
export function effortGuesses(from: string, to: string): Record<string, EffortGuess> {
  const view = viewRange(dateOf(from).getTime(), dateOf(to).getTime() + DAY_MS) as { items: ViewEvent[]; calendars: { email?: string }[]; covers: unknown };
  const emails = new Set((view.calendars ?? []).map((c) => String(c.email ?? "").toLowerCase()).filter(Boolean));
  const out: Record<string, EffortGuess> = {};
  for (let t = dateOf(from); dayOf(t) <= to; t = new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1)) out[dayOf(t)] = effortGuess(dayOf(t), view.items ?? [], emails);
  return out;
}

// ------------------------------------------------------------ the scores

export interface Scored extends Day { gut?: Gut; effortGuess?: EffortGuess; sleepQuality?: number; sleepParts?: QualityParts; state?: number; load?: number; effort?: number }

/**
 * Sleep quality, 0–100, from five parts:
 * - length, three tenths: seven and a half hours asleep is full marks, less in proportion;
 * - unbroken, a quarter: the minutes awake once asleep, and past twenty minutes to fall asleep. Twenty or fewer is full
 *   marks, four hours none (two until 2026-12-28: a broken night scored well under Google's own). From the night's stretches (nightOf); a night without them, by its time in bed not asleep;
 * - deep and REM, three twentieths: their share of the time asleep, 40% full marks, 15% none;
 * - HRV against the person's usual, a fifth;
 * - temperature against their usual, a tenth: a degree off, either way, none.
 * Only whole: a night with its length, stages, HRV and temperature, and USUAL_NIGHTS before it with HRV and with
 * temperature to be usual by — nothing until then, rather than a part-score that changes its meaning when the rest
 * arrives (2026-12-17). Broken nights counted from 2026-12-21.
 */
export const USUAL_NIGHTS = 4;
export interface QualityParts { length: number; unbroken: number; deepRem: number; hrv: number; temp: number }
export function sleepParts(d: Day, before: Day[]): QualityParts | null {
  if (d.asleep == null || d.hrv == null || d.sleepTemp == null || !d.stages) return null;
  // An HRV of 0 is a reading missing, not a night that bad.
  if (!d.hrv) return null;
  const hrvs = before.map((x) => x.hrv).filter((x): x is number => x != null && x > 0);
  const temps = before.map((x) => x.sleepTemp).filter((x): x is number => x != null);
  if (hrvs.length < USUAL_NIGHTS || temps.length < USUAL_NIGHTS) return null;
  const usualHrv = median(hrvs)!, usualTemp = median(temps)!;
  const awake = d.waso != null ? d.waso + Math.max(0, (d.latency ?? 0) - 20) : Math.max(0, (d.inBed ?? d.asleep) - d.asleep);
  const deepRem = d.asleep ? ((d.stages.deep ?? 0) + (d.stages.rem ?? 0)) / d.asleep : 0;
  return {
    length: clamp(d.asleep / 450),
    unbroken: clamp(1 - (awake - 20) / 220),
    deepRem: clamp((deepRem - 0.15) / 0.25),
    hrv: usualHrv ? clamp(0.5 + (d.hrv / usualHrv - 1) * 1.5) : 0.5,
    temp: clamp(1 - Math.abs(d.sleepTemp - usualTemp)),
  };
}
export function sleepQuality(d: Day, before: Day[]): number | null {
  const p = sleepParts(d, before);
  return p && Math.round((0.3 * p.length + 0.25 * p.unbroken + 0.15 * p.deepRem + 0.2 * p.hrv + 0.1 * p.temp) * 100);
}
/** The night that ended on a day, scored, with its parts (0–1 each), for the Health panel; null until it can be. */
export function nightScore(day: string): { score: number; parts: QualityParts } | null {
  const early = dayOf(new Date(dateOf(day).getTime() - 30 * DAY_MS));
  const h = healthDays(early, day), d = h[day];
  if (!d) return null;
  const before = Object.keys(h).filter((x) => x < day).map((x) => h[x]!);
  const parts = sleepParts(d, before), score = sleepQuality(d, before);
  return parts && score != null ? { score, parts } : null;
}
/** State, 0–100: the night's sleep quality and the mood said, as equals. */
export const stateOf = (quality: number | null, mood?: number) => (quality == null || mood == null ? null : Math.round(quality / 2 + ((mood - 1) / 3) * 50));
/** Load, 0–100: the effort confirmed (three fifths) against how little energy there was (two fifths). */
export const loadOf = (effort?: number, energy?: number) => (effort == null || energy == null ? null : Math.round(((effort - 1) / 4) * 60 + ((4 - energy) / 3) * 40));

/** Each day between two: its health, its gut check, the calendar's guess of its effort, and the four scores. */
export function scoredDays(from: string, to: string): Record<string, Scored> {
  // A month before, for each night's usual.
  const early = dayOf(new Date(dateOf(from).getTime() - 35 * DAY_MS));
  const h = healthDays(early, to), g = gutDays(from, to);
  const guesses = (() => { try { return effortGuesses(from, to); } catch { return {}; } })();
  const out: Record<string, Scored> = {};
  const today = dayOf(new Date());
  for (const day of new Set([...Object.keys(h).filter((d) => d >= from), ...Object.keys(g), ...Object.keys(guesses).filter((d) => d <= today)])) {
    const d: Scored = { ...(h[day] ?? {}) };
    if (g[day]) d.gut = g[day];
    if (guesses[day] && day <= today) d.effortGuess = guesses[day];
    const before = Object.keys(h).filter((x) => x < day && x >= dayOf(new Date(dateOf(day).getTime() - 30 * DAY_MS))).map((x) => h[x]!);
    const q = sleepQuality(d, before), parts = sleepParts(d, before);
    if (q != null) d.sleepQuality = q;
    if (q != null && parts) d.sleepParts = parts;
    const st = stateOf(q, g[day]?.mood);
    if (st != null) d.state = st;
    if (g[day]?.effort != null) d.effort = g[day]!.effort!;
    const ld = loadOf(g[day]?.effort, g[day]?.energy);
    if (ld != null) d.load = ld;
    if (Object.keys(d).length) out[day] = d;
  }
  return out;
}
