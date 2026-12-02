// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/**
 * Who said what: a meeting's turns (each heard by itself, with its voiceprint — Morgan's `hear`, 1.18) gathered into
 * voices, once all is heard. The turns long enough to have a sure print are joined, the likeliest two groups first, by
 * how alike they are on the whole, until no two are alike enough; then every turn goes to the voice it is most like.
 *
 * How many people were expected steers where to stop: with more voices than that, two less alike are still joined;
 * with that many or fewer, only two surely the same. It is never forced: fewer who spoke are fewer voices.
 *
 * Measured on made-up meetings (Kokoro's voices in a room, 2 to 11 people), speech put with the right person: 95–99%,
 * and about 70% with eleven in a very echoing room, where some voices are truly alike.
 */

export interface Turn { t: number; channel: string; seconds: number; text: string; vector?: number[] | null }
export interface Voice { label: string; channel: "mic" | "call"; seconds: number; person: string; sample: string; vector?: number[] }

/** Two groups this alike are one voice; fewer voices than expected, only this surely; more, this much is enough. */
const ONE = 0.54;
const SURELY = 0.62;
const ENOUGH = 0.42;
/** A turn this long (s) has a print sure enough to be gathered by; a voice heard for less than this in all is no one's. */
const SURE_S = 2;
const TINY_S = 5;

const unit = (v: number[]) => { const n = Math.hypot(...v) || 1; return v.map((x) => x / n); };
const dot = (a: number[], b: number[]) => { let s = 0; for (let i = 0; i < Math.min(a.length, b.length); i++) s += a[i]! * b[i]!; return s; };
type Printed = { i: number; seconds: number; v: number[] };
function center(of: Printed[]): number[] {
  const sum = new Array<number>(of[0]!.v.length).fill(0);
  for (const p of of) for (let k = 0; k < sum.length; k++) sum[k] = sum[k]! + p.v[k]! * p.seconds;
  return unit(sum);
}

/** The voice of each turn, as a number (-1: no print to tell by), for one sound's turns. `expected` 0: not known. */
function group(turns: Turn[], expected: number): number[] {
  const printed: Printed[] = turns.map((t, i) => ({ i, seconds: t.seconds, v: t.vector?.length ? unit(t.vector.map(Number)) : [] })).filter((p) => p.v.length);
  const of = turns.map(() => -1);
  if (!printed.length) return of;
  const sure = printed.filter((p) => p.seconds >= SURE_S);
  const seeds = sure.length ? sure : printed;
  const n = seeds.length;
  const members = seeds.map((p) => [p]);
  const secs = seeds.map((p) => p.seconds);
  const alive = seeds.map(() => true);
  // How alike, summed over each pair of turns by how long they are, and how much that weighs: joined, they add.
  const like = seeds.map((a) => Float32Array.from(seeds, (b) => dot(a.v, b.v) * Math.sqrt(a.seconds * b.seconds)));
  const weight = seeds.map((a) => Float32Array.from(seeds, (b) => Math.sqrt(a.seconds * b.seconds)));
  const at = (i: number, j: number) => like[i]![j]! / weight[i]![j]!;
  const nearest = new Int32Array(n).fill(-1);
  const look = (i: number) => {
    let best = -1, top = -Infinity;
    for (let j = 0; j < n; j++) if (j !== i && alive[j] && at(i, j) > top) { top = at(i, j); best = j; }
    nearest[i] = best;
  };
  for (let i = 0; i < n; i++) look(i);
  for (;;) {
    let a = -1, top = -Infinity, heard = 0;
    for (let i = 0; i < n; i++) {
      if (!alive[i]) continue;
      if (secs[i]! >= TINY_S) heard++;
      if (nearest[i]! >= 0 && at(i, nearest[i]!) > top) { top = at(i, nearest[i]!); a = i; }
    }
    if (a < 0) break;
    const b = nearest[a]!;
    const enough = expected && secs[a]! >= TINY_S && secs[b]! >= TINY_S ? (heard > expected ? ENOUGH : SURELY) : ONE;
    if (top < enough) break;
    members[a]!.push(...members[b]!);
    secs[a] = secs[a]! + secs[b]!;
    alive[b] = false;
    for (let k = 0; k < n; k++) {
      if (k === a || !alive[k]) continue;
      like[a]![k] = like[a]![k]! + like[b]![k]!;
      weight[a]![k] = weight[a]![k]! + weight[b]![k]!;
      like[k]![a] = like[a]![k]!;
      weight[k]![a] = weight[a]![k]!;
    }
    look(a);
    // Whoever was nearest to either half, or is nearer to the whole, is looked at again.
    for (let k = 0; k < n; k++) if (alive[k] && k !== a && (nearest[k] === a || nearest[k] === b || at(k, a) > at(k, nearest[k]!))) look(k);
  }
  const groups = members.filter((_, i) => alive[i]).sort((x, y) => y.reduce((s, p) => s + p.seconds, 0) - x.reduce((s, p) => s + p.seconds, 0));
  const kept = groups.filter((g) => g.reduce((s, p) => s + p.seconds, 0) >= TINY_S);
  let centers = (kept.length ? kept : groups.slice(0, 1)).map(center);
  // Each turn to the voice it is most like, and the voices made again of theirs, a few times over.
  for (let round = 0; round < 3; round++) {
    for (const p of printed) {
      let best = 0, top = -Infinity;
      centers.forEach((c, k) => { const x = dot(c, p.v); if (x > top) { top = x; best = k; } });
      of[p.i] = best;
    }
    centers = centers.map((c, k) => { const mine = printed.filter((p) => of[p.i] === k); return mine.length ? center(mine) : c; });
  }
  return of;
}

/** A meeting's turns as lines by voice, and the voices, the one heard longest first. `expected`: how many in the room. */
export function gather(turns: Turn[], expected = 0): { lines: { speaker: string; text: string }[]; speakers: Voice[] } {
  const said = [...turns].sort((a, b) => a.t - b.t);
  const whose = new Array<string>(said.length).fill("");
  for (const channel of ["mic", "call"]) {
    const here = said.map((t, i) => ({ t, i })).filter(({ t }) => (t.channel === "call" ? "call" : "mic") === channel);
    const of = group(here.map(({ t }) => t), channel === "mic" ? expected : 0);
    // With no print of its own (a word or two): whoever spoke just before on that sound, or first after.
    let last = of.find((k) => k >= 0) ?? 0;
    here.forEach(({ i }, j) => { if (of[j]! >= 0) last = of[j]!; whose[i] = `${channel}${last}`; });
  }
  const voices = [...new Set(whose)].map((key) => {
    const mine = said.filter((_, i) => whose[i] === key);
    const printed = mine.map((t, i) => ({ i, seconds: t.seconds, v: t.vector?.length ? unit(t.vector.map(Number)) : [] })).filter((p) => p.v.length);
    const words = (t: Turn) => Math.min(t.text.split(/\s+/).length, 14);
    return { key, channel: (key.startsWith("call") ? "call" : "mic") as "mic" | "call", seconds: mine.reduce((s, t) => s + t.seconds, 0),
      sample: mine.reduce((best, t) => (words(t) > words(best) ? t : best)).text, ...(printed.length ? { vector: center(printed) } : {}) };
  }).sort((a, b) => b.seconds - a.seconds);
  const label = new Map(voices.map((v, i) => [v.key, `Speaker ${i + 1}`]));
  return { lines: said.map((t, i) => ({ speaker: label.get(whose[i]!)!, text: t.text })),
    speakers: voices.map(({ key, ...v }) => ({ label: label.get(key)!, person: "", ...v, seconds: Math.round(v.seconds) })) };
}
