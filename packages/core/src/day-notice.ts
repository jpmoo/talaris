// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * Your day, noticed (a kind of musing, musings.ts). What is known of it is laid side by side: last night and your
 * readings against what is usual for you, what you said of the day in its gut check, what is on the calendar and due,
 * and how days like it have gone. **No rule here says which of it matters**: the sums and comparisons are worked out,
 * since a small model is not to be trusted with them, and Morgan says whether anything in it is worth a word, and in
 * what words (heymorgan's `notice`, op `day`), having been told what was said lately. Asked only once something has changed.
 *
 * And the day's gut check, where you keep one, still to do.
 *
 * To Morgan's own model alone: none of it goes to Claude, and no event's title is in it.
 */

import { effortGuesses, scoredDays, type Scored } from "./scores.js";
import { gutDays, type Gut } from "./gut.js";
import { findTasks } from "./lists.js";
import { localDate } from "./localtime.js";
import { meetingsAround } from "./meeting-about.js";
import { idOf, keep, kept, notice } from "./musings.js";
import { DAILY } from "./pages.js";
import { ensureHome } from "./projects.js";

const HOUR = 3_600_000;
/** The most said of a day; and the hours it is said in. */
const MOST = 3, FROM = 6, TO = 21;
const ENERGY = ["low", "fair", "good", "high"], MOOD = ["bad", "not great", "good", "great"], EFFORT = ["light", "easy", "steady", "busy", "heavy"], OUTCOME: Record<string, string> = { "-1": "a loss", 0: "a draw", 1: "a win" };

const midday = (t: number, days: number) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, 12); };
const round = (x: number, places = 0) => Math.round(x * 10 ** places) / 10 ** places;
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const plural = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

/** The gut check in words. */
function gutSaid(g: Gut): string[] {
  return [...(g.effort ? [`effort: ${EFFORT[g.effort - 1]} (${g.effort} of 5)`] : []), ...(g.energy ? [`energy: ${ENERGY[g.energy - 1]} (${g.energy} of 4)`] : []),
    ...(g.mood ? [`mood: ${MOOD[g.mood - 1]} (${g.mood} of 4)`] : []), ...(g.outcome !== undefined ? [`the day was ${OUTCOME[g.outcome]}`] : [])];
}

/** What is known of the day, a line for each thing, already compared with what is usual. */
export function dayFacts(now = Date.now()): string[] {
  const today = localDate(new Date(now)), day = (n: number) => localDate(midday(now, n));
  const rows = scoredDays(day(-60), today), mine: Scored = rows[today] ?? {};
  const back = (from: number, to: number, of: (r: Scored) => number | undefined) => {
    const out: number[] = [];
    for (let n = from; n <= to; n++) { const v = rows[day(-n)] && of(rows[day(-n)]!); if (v !== undefined && v !== null) out.push(v); }
    return out;
  };
  const facts: string[] = [];
  /** One reading against the month before it: as it is, and how far off usual. */
  const against = (what: string, of: (r: Scored) => number | undefined, unit: string, places = 0, least = 7) => {
    const v = of(mine), usual = back(1, 30, of);
    if (v === undefined) return;
    if (usual.length < least) { facts.push(`${what}: ${round(v, places)}${unit} (too few days yet to know what is usual)`); return; }
    const m = mean(usual), sd = Math.sqrt(mean(usual.map((x) => (x - m) ** 2))), off = v - m;
    const below = usual.filter((x) => x <= v).length, above = usual.filter((x) => x >= v).length;
    const extreme = !below ? `, the lowest in ${usual.length + 1} days` : !above ? `, the highest in ${usual.length + 1} days` : "";
    facts.push(`${what}: ${round(v, places)}${unit}; usually ${round(m, places)}${unit}${Math.abs(off) <= sd * 0.75 ? " (about usual)" : ` (${round(Math.abs(off), places)}${unit} ${off < 0 ? "below" : "above"} usual${extreme})`}`);
  };
  const hours = (r: Scored) => (r.asleep === undefined ? undefined : r.asleep / 60);
  against("Asleep last night", hours, " h", 1);
  against("Sleep quality last night, of 100", (r) => r.sleepQuality, "");
  against("Awake in the night", (r) => r.waso, " min");
  against("Resting heart rate", (r) => r.restingHeartRate, " bpm");
  against("Heart rate variability", (r) => r.hrv, " ms");
  /** The last week against the three before. */
  const week = (what: string, of: (r: Scored) => number | undefined, unit: string, places = 0) => {
    const late = back(1, 7, of), early = back(8, 28, of);
    if (late.length < 5 || early.length < 10) return;
    const a = mean(late), b = mean(early), by = b ? (a - b) / b : 0;
    if (Math.abs(by) >= 0.1) facts.push(`${what}, a day on average: ${round(a, places)}${unit} this past week, ${round(b, places)}${unit} in the three weeks before (${by < 0 ? "down" : "up"})`);
  };
  week("Sleep", hours, " h", 1);
  week("Steps", (r) => r.steps, "");
  week("Mood, of 4", (r) => r.gut?.mood, "", 1);
  week("Energy, of 4", (r) => r.gut?.energy, "", 1);
  const healthy = facts.length > 0;
  // How days like this one have gone: only where there are enough of each to say.
  const after = (test: (h: number) => boolean) => { const out: number[] = []; for (let n = 1; n <= 60; n++) { const r = rows[day(-n)], h = r && hours(r); if (h !== undefined && test(h) && r!.gut?.energy) out.push(r!.gut.energy); } return out; };
  const short = after((h) => h < 6), long = after((h) => h >= 7);
  if (short.length >= 4 && long.length >= 4) facts.push(`Over two months, energy after under 6 h asleep averaged ${round(mean(short), 1)} of 4, and after 7 h or more ${round(mean(long), 1)}`);
  const said = gutSaid(mine.gut ?? {});
  if (said.length) facts.push(`In today's gut check, the user said: ${said.join("; ")}`);
  const yesterday = gutSaid(gutDays(day(-1), day(-1))[day(-1)] ?? {});
  if (yesterday.length) facts.push(`In yesterday's: ${yesterday.join("; ")}`);
  if (!healthy && !said.length) return []; // the calendar is no news by itself

  const midnight = new Date(now); midnight.setHours(24, 0, 0, 0);
  const left = meetingsAround(now, midnight.getTime()).filter((m) => m.start > now && m.start < midnight.getTime() && m.end - m.start < 12 * HOUR);
  const guess = mine.effortGuess ?? effortGuesses(today, today)[today], guesses = back(1, 28, (r) => r.effortGuess?.value);
  if (guess?.away) facts.push("The calendar has the user away or off today");
  else if (guess) facts.push(`On today's calendar: ${plural(guess.events, "event")}, ${round(guess.busyMinutes / 60, 1)} h busy in the working day, which would make it ${EFFORT[guess.value - 1]} (${guess.value} of 5)${guesses.length >= 10 ? `; the usual day is ${round(mean(guesses), 1)}` : ""}`);
  facts.push(left.length ? `Still to come today: ${plural(left.length, "event")}, the first at ${new Date(Math.min(...left.map((m) => m.start))).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : "Nothing more on the calendar today");
  const due = findTasks({ when: "today", status: "open", limit: 200 }), late = due.filter((r) => r.overdue).length;
  facts.push(`Tasks: ${due.length - late} due today${late ? `, ${late} overdue` : ""}`);
  const next = effortGuesses(day(1), day(1))[day(1)];
  if (next && !next.away && new Date(now).getHours() >= 15) facts.push(`Tomorrow's calendar: ${plural(next.events, "event")}, ${round(next.busyMinutes / 60, 1)} h busy`);
  return facts;
}

let waiting = "", judged = "", retryAt = 0;
/** Anything of the day worth saying, if something has changed since it was last asked. Called by the desktop each minute. */
export async function dayNotice(now = Date.now()): Promise<{ made: boolean }> {
  const at = new Date(now), h = at.getHours(), today = localDate(at);
  if (h < FROM || h >= TO || now < retryAt) return { made: false };
  const mine = scoredDays(today, today)[today] ?? {};
  // What you said, last night, and the part of the day: not the steps, which change all day.
  const changed = JSON.stringify([today, h < 12 ? 0 : h < 17 ? 1 : 2, mine.asleep, mine.restingHeartRate, mine.hrv, mine.gut ?? null]);
  if (changed === judged) return { made: false };
  // A gut check is said one row after another: looked at once it has been let be.
  if (changed !== waiting) { waiting = changed; return { made: false }; }
  const before = kept(now).filter((m) => m.kind === "day"), todays = before.filter((m) => localDate(new Date(m.at)) === today);
  const facts = todays.length >= MOST ? [] : dayFacts(now);
  if (!facts.length) { judged = changed; return { made: false }; }
  const got = await notice({ op: "day", now: at.toLocaleString("en-US", { weekday: "long", hour: "numeric", minute: "2-digit" }), facts,
    said: before.sort((a, b) => b.at - a.at).slice(0, 8).map((m) => `${localDate(new Date(m.at)) === today ? "today" : localDate(new Date(m.at))}: ${m.why}`) });
  if (!got) { retryAt = now + 10 * 60_000; return { made: false }; }
  judged = changed;
  const say = String(got.say ?? "").trim(), name = String(got.name ?? "").trim();
  if (!say || !name) return { made: false };
  const page = `day:${today}/${todays.length}`;
  keep({ id: idOf(page, "day"), at: now, page, url: "", title: "", kind: "day", target: page, name, why: say, until: Math.min(now + 5 * HOUR, new Date(at).setHours(24, 0, 0, 0)), open: openDay(today) }, now);
  return { made: true };
}

const openDay = (day: string) => ({ do: "open" as const, kind: "page", project: ensureHome().id, where: `${DAILY}/${day}` });

/** The gut check still to do, if you have been keeping one: how you are, from ten; how the day went, from five. Once each. */
export function gutReminder(now = Date.now()): { made: boolean } {
  const at = new Date(now), h = at.getHours(), today = localDate(at);
  const what = h >= 17 && h < 22 ? "outcome" : h >= 10 && h < 17 ? "energy" : "";
  if (!what) return { made: false };
  const page = `gut:${today}/${what}`;
  const lately = Object.entries(gutDays(localDate(midday(now, -14)), today));
  if (lately.find(([d]) => d === today)?.[1][what] !== undefined || lately.filter(([d, g]) => d !== today && g[what] !== undefined).length < 3) return { made: false };
  if (kept(now).some((m) => m.page === page)) return { made: false };
  keep({ id: idOf(page, "gut"), at: now, page, url: "", title: "", kind: "gut", target: what, name: "Gut check",
    why: what === "outcome" ? "How did today go? You haven't said yet." : "You haven't said how you're doing today. How's your energy?",
    until: new Date(at).setHours(what === "outcome" ? 23 : 17, 0, 0, 0), open: openDay(today) }, now);
  return { made: true };
}
