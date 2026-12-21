// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/*
 * What a script's values are while it runs, and how they compare and add.
 *
 * As HyperTalk did: text and numbers are one another where they can be ("5" is
 * 5), `is` ignores case, and nothing — an attribute never set — is empty text in a
 * join, 0 in a sum, and false in a test.
 */

export type RefKind = "item" | "connector" | "region" | "canvas" | "card";
export interface Ref { ref: RefKind; id: string }
export interface DateV { date: number }
export interface Dur { dur: number }
export type Value = null | number | string | boolean | Ref | DateV | Dur | Value[];

export class ScriptError extends Error {}

export const isRef = (v: Value): v is Ref => typeof v === "object" && v !== null && !Array.isArray(v) && "ref" in v;
export const isDate = (v: Value): v is DateV => typeof v === "object" && v !== null && !Array.isArray(v) && "date" in v;
export const isDur = (v: Value): v is Dur => typeof v === "object" && v !== null && !Array.isArray(v) && "dur" in v;

export const UNIT_MS: Record<string, number> = {
  second: 1000, seconds: 1000, minute: 60_000, minutes: 60_000, hour: 3_600_000, hours: 3_600_000,
  day: 86_400_000, days: 86_400_000, week: 604_800_000, weeks: 604_800_000,
};

/** A number, if the value reads as one; else null. */
export function num(v: Value): number | null {
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v === null) return 0;
  if (typeof v === "string") {
    const t = v.trim();
    if (t === "") return 0;
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export function mustNum(v: Value, what: string): number {
  const n = num(v);
  if (n === null) throw new ScriptError(`${what}: “${text(v)}” isn't a number.`);
  return n;
}

export function truthy(v: Value): boolean {
  if (v === null || v === false || v === "" || v === 0) return false;
  if (typeof v === "string") return !["false", "no"].includes(v.toLowerCase());
  if (Array.isArray(v)) return v.length > 0;
  return true;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The text a value shows as. `names` turns a reference into its name. */
export function text(v: Value, names?: (r: Ref) => string): string {
  if (v === null) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e6) / 1e6);
  if (typeof v === "boolean") return v ? "true" : "false";
  if (Array.isArray(v)) return v.map((x) => text(x, names)).join(", ");
  if (isRef(v)) return names ? names(v) : v.id;
  if (isDate(v)) return formatDate(v.date, "Mon Jan 15, 2024");
  if (isDur(v)) return durText(v.dur);
  return "";
}

function durText(ms: number): string {
  const units: [number, string][] = [[UNIT_MS.week!, "week"], [UNIT_MS.day!, "day"], [UNIT_MS.hour!, "hour"], [UNIT_MS.minute!, "minute"], [1000, "second"]];
  for (const [n, u] of units) {
    if (Math.abs(ms) >= n) {
      const k = Math.round((ms / n) * 10) / 10;
      return `${k} ${u}${k === 1 ? "" : "s"}`;
    }
  }
  return `${ms / 1000} seconds`;
}

/** `is`: the same, as a person would mean it. */
export function same(a: Value, b: Value): boolean {
  if (a === null || b === null) return isEmpty(a) && isEmpty(b);
  if (isRef(a) || isRef(b)) return isRef(a) && isRef(b) && a.ref === b.ref && a.id === b.id;
  if (isDate(a) && isDate(b)) return a.date === b.date;
  if (isDur(a) && isDur(b)) return a.dur === b.dur;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]!));
  }
  if (typeof a === "boolean" || typeof b === "boolean") return truthy(a) === truthy(b);
  const na = num(a), nb = num(b);
  if (na !== null && nb !== null && (typeof a === "number" || typeof b === "number" || (String(a).trim() !== "" && String(b).trim() !== ""))) return na === nb;
  return String(a).toLowerCase() === String(b).toLowerCase();
}

export function isEmpty(v: Value): boolean {
  return v === null || v === "" || (Array.isArray(v) && v.length === 0);
}

/** `<`: numbers, dates, durations, else text in alphabetical order. Negative, zero or positive. */
export function compare(a: Value, b: Value): number {
  if (isDate(a) && isDate(b)) return a.date - b.date;
  if (isDur(a) && isDur(b)) return a.dur - b.dur;
  const na = num(a), nb = num(b);
  if (na !== null && nb !== null) return na - nb;
  return text(a).localeCompare(text(b), undefined, { sensitivity: "base" });
}

export function add(a: Value, b: Value, sign: 1 | -1): Value {
  if (isDate(a) && isDur(b)) return { date: a.date + sign * b.dur };
  if (isDur(a) && isDate(b) && sign === 1) return { date: b.date + a.dur };
  if (isDate(a) && isDate(b) && sign === -1) return { dur: a.date - b.date };
  if (isDur(a) && isDur(b)) return { dur: a.dur + sign * b.dur };
  if (isDate(a) || isDate(b) || isDur(a) || isDur(b)) {
    // A number with a date or a length of time is that many seconds.
    if (isDate(a)) return { date: a.date + sign * mustNum(b, "Adding") * 1000 };
    if (isDur(a)) return { dur: a.dur + sign * mustNum(b, "Adding") * 1000 };
  }
  return mustNum(a, sign === 1 ? "Adding" : "Taking away") + sign * mustNum(b, sign === 1 ? "Adding" : "Taking away");
}

export function contains(a: Value, b: Value): boolean {
  if (Array.isArray(a)) return a.some((x) => same(x, b));
  return text(a).toLowerCase().includes(text(b).toLowerCase());
}

// ---------------------------------------------------------------------------
// Dates

export function midnight(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** `date "2027-01-15"`, `date "Jan 15"`, `time "9:30"`, `time "2:15 PM"`. */
export function parseDate(s: string, now: number): number | null {
  const t = s.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?$/.exec(t);
  if (iso) return new Date(+iso[1]!, +iso[2]! - 1, +iso[3]!, +(iso[4] ?? 0), +(iso[5] ?? 0)).getTime();
  const tm = parseTime(t, now);
  if (tm !== null) return tm;
  const p = Date.parse(t);
  if (!Number.isNaN(p)) {
    const d = new Date(p);
    // "Jan 15" with no year means this year, not 2001's.
    if (!/\d{4}/.test(t)) d.setFullYear(new Date(now).getFullYear());
    return d.getTime();
  }
  return null;
}

export function parseTime(s: string, now: number): number | null {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm|AM|PM|a\.m\.|p\.m\.)?$/.exec(s.trim());
  if (!m || (m[2] === undefined && m[3] === undefined)) return null;
  let h = +m[1]!;
  const min = +(m[2] ?? 0);
  const ap = m[3]?.toLowerCase();
  if (ap?.startsWith("p") && h < 12) h += 12;
  if (ap?.startsWith("a") && h === 12) h = 0;
  if (h > 23 || min > 59) return null;
  const d = new Date(midnight(now));
  d.setHours(h, min);
  return d.getTime();
}

/**
 * A date shown the way an example shows Monday, January 15, 2024 at 9:30:
 * `"Mon Jan 15"`, `"Monday 1/15"`, `"9:30 PM"`, `"2024-01-15"`.
 */
export function formatDate(ms: number, example: string): string {
  const d = new Date(ms);
  const h24 = d.getHours();
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const two = (n: number) => String(n).padStart(2, "0");
  const twelve = /AM|PM|am|pm/.test(example);
  return example.replace(/Monday|Mon|January|Jan|2024|09:30|9:30|PM|AM|pm|am|15|01|1(?=\/)/g, (tok) => {
    switch (tok) {
      case "Monday": return WEEKDAYS[d.getDay()]!;
      case "Mon": return WEEKDAYS[d.getDay()]!.slice(0, 3);
      case "January": return MONTHS[d.getMonth()]!;
      case "Jan": return MONTHS[d.getMonth()]!.slice(0, 3);
      case "2024": return String(d.getFullYear());
      case "09:30": return `${two(twelve ? h12 : h24)}:${two(d.getMinutes())}`;
      case "9:30": return `${twelve ? h12 : h24}:${two(d.getMinutes())}`;
      case "PM": case "AM": return h24 < 12 ? "AM" : "PM";
      case "pm": case "am": return h24 < 12 ? "am" : "pm";
      case "15": return String(d.getDate());
      case "01": return two(d.getMonth() + 1);
      default: return String(d.getMonth() + 1);
    }
  });
}

export function dateAttr(ms: number, attr: string): Value {
  const d = new Date(ms);
  switch (attr) {
    case "weekday": return WEEKDAYS[d.getDay()]!;
    case "day": return d.getDate();
    case "month": return MONTHS[d.getMonth()]!;
    case "year": return d.getFullYear();
    case "hour": return d.getHours();
    case "minute": return d.getMinutes();
    default: return null;
  }
}

/** A date-like value: a date, or text that reads as one. */
export function asDate(v: Value, now: number): number | null {
  if (isDate(v)) return v.date;
  if (typeof v === "string") return parseDate(v, now);
  if (typeof v === "number" && v > 1e11) return v;
  return null;
}
