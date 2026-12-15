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
 * Voices you have named (in the meeting, as it goes) hold: a turn said to be someone's is theirs, and so is the voice it
 * falls in; two people named in one voice, it is shared out between them by which each turn is more like.
 *
 * Measured on made-up meetings (Kokoro's voices in a room, 2 to 11 people), speech put with the right person: 95–99%,
 * and about 70% with eleven in a very echoing room, where some voices are truly alike.
 */

export interface Turn { t: number; channel: string; seconds: number; text: string; vector?: number[] | null }
export interface Voice { label: string; channel: "mic" | "call"; seconds: number; person: string; sample: string; vector?: number[];
  /** You said who it is, or that it is no one known (`person` empty): not guessed at. */
  settled?: boolean;
  /** Its turns, by `turnId`. */
  turns: string[] }
/** A voice said to be someone (a card's id, "me", "new:Name"; "" for no one known): by its turns when it was said. */
export interface Named { person: string; turns: string[] }
export const turnId = (t: Pick<Turn, "t" | "channel">) => `${t.channel === "call" ? "call" : "mic"}:${t.t.toFixed(2)}`;

/** Two groups this alike are one voice; fewer voices than expected, only this surely; more, this much is enough. */
const ONE = 0.54;
const SURELY = 0.62;
const ENOUGH = 0.42;
/** A turn this long (s) has a print sure enough to be gathered by; a voice heard for less than this in all is no one's. */
const SURE_S = 2;
const TINY_S = 5;
/** Gathered by at most this many turns, the longest: a long meeting's others go to the voices those make. */
const MOST = 700;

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
  const seeds = (sure.length ? sure : printed).sort((a, b) => b.seconds - a.seconds).slice(0, MOST);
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

/** The voices as you named them: `whose`, each turn's voice, changed to say who ("mic=<person>"). */
function hold(said: Turn[], whose: string[], named: Named[]): void {
  const by = new Map<string, number>();
  named.forEach((n, k) => n.turns.forEach((id) => by.set(id, k)));
  if (!by.size) return;
  const ids = said.map(turnId);
  const prints = said.map((t) => (t.vector?.length ? unit(t.vector.map(Number)) : null));
  // Each of no one known stays apart from the others.
  const keyOf = (voice: string, k: number) => `${voice.slice(0, voice.startsWith("call") ? 4 : 3)}=${named[k]!.person}${named[k]!.person ? "" : `#${k}`}`;
  for (const voice of new Set(whose)) {
    const mine = said.map((_, i) => i).filter((i) => whose[i] === voice);
    const people = [...new Set(mine.map((i) => by.get(ids[i]!)).filter((k): k is number => k !== undefined))];
    if (!people.length) continue;
    const like = people.map((k) => {
      const of = mine.filter((i) => by.get(ids[i]!) === k && prints[i]).map((i) => ({ i, seconds: said[i]!.seconds, v: prints[i]! }));
      return of.length ? center(of) : null;
    });
    let last = people[0]!;
    for (const i of mine) {
      const told = by.get(ids[i]!);
      if (told !== undefined) last = told;
      else if (prints[i] && people.length > 1) {
        let top = -Infinity;
        people.forEach((k, j) => { const x = like[j] ? dot(like[j]!, prints[i]!) : -1; if (x > top) { top = x; last = k; } });
      }
      whose[i] = keyOf(voice, last);
    }
  }
}

/**
 * Voices you said are one, and how many people you said are there, as the meeting goes (2026-12-15).
 * `same`: groups of turns, each said to be one voice (a voice joined to another by hand, by the turns each had then):
 *   every voice with a turn in a group is joined, but never one in the room with one on the call, nor two said to be
 *   different people.
 * `room`: how many people there are: the two voices most alike joined, then the next two, until there are no more
 *   than that — as review's count does (listen.ts, `regroup`) — but never two you have each said who they are.
 */
export interface Joins { same?: string[][]; room?: number }

function join(said: Turn[], whose: string[], { same = [], room = 0 }: Joins): void {
  if (!same.length && !(room > 0)) return;
  const keys = [...new Set(whose)];
  const up = new Map(keys.map((k) => [k, k]));
  const root = (k: string): string => { let r = k; while (up.get(r) !== r) r = up.get(r)!; up.set(k, r); return r; };
  const sound = (k: string) => (k.startsWith("call") ? "call" : "mic");
  const personOf = (k: string) => { const i = k.indexOf("="); return i < 0 ? null : k.slice(i + 1).replace(/#\d+$/, ""); };
  // Of the voices in one, the one it is called by: someone said, then said to be no one known, then the longest.
  const seconds = new Map<string, number>();
  said.forEach((t, i) => seconds.set(whose[i]!, (seconds.get(whose[i]!) ?? 0) + t.seconds));
  const rank = (k: string) => (personOf(k) ? 2e9 : personOf(k) === "" ? 1e9 : 0) + (seconds.get(k) ?? 0);
  const members = new Map(keys.map((k) => [k, [k]]));
  const unite = (a: string, b: string) => {
    const [x, y] = [root(a), root(b)];
    if (x === y) return;
    const [keep, gone] = rank(x) >= rank(y) ? [x, y] : [y, x];
    up.set(gone, keep);
    members.set(keep, [...members.get(keep)!, ...members.get(gone)!]);
    members.delete(gone);
  };
  // Said to be different people: two named, not the same one.
  const apart = (a: string, b: string) => {
    const pa = new Set(members.get(root(a))!.map(personOf).filter((p): p is string => Boolean(p)));
    const pb = new Set(members.get(root(b))!.map(personOf).filter((p): p is string => Boolean(p)));
    return pa.size > 0 && pb.size > 0 && ![...pa].some((p) => pb.has(p));
  };
  const at = new Map(said.map((t, i) => [turnId(t), i]));
  for (const group of same) {
    const ks = [...new Set(group.map((id) => at.get(id)).filter((i): i is number => i !== undefined).map((i) => whose[i]!))];
    for (const s of ["mic", "call"]) {
      const of = ks.filter((k) => sound(k) === s);
      for (const k of of.slice(1)) if (!apart(of[0]!, k)) unite(of[0]!, k);
    }
  }
  if (room > 0) {
    // Each voice's middle, by how long each of its turns is.
    const sum = new Map<string, { v: number[]; w: number }>();
    said.forEach((t, i) => {
      if (!t.vector?.length) return;
      const r = root(whose[i]!), u = unit(t.vector.map(Number)), s = sum.get(r) ?? { v: new Array<number>(u.length).fill(0), w: 0 };
      u.forEach((x, k) => { s.v[k] = (s.v[k] ?? 0) + x * t.seconds; });
      s.w += t.seconds;
      sum.set(r, s);
    });
    const settled = (r: string) => members.get(r)!.some((k) => personOf(k) !== null);
    for (;;) {
      const roots = [...members.keys()];
      if (roots.length <= room) break;
      let best: [string, string] | null = null, top = -Infinity;
      for (let i = 0; i < roots.length; i++) for (let j = i + 1; j < roots.length; j++) {
        const a = roots[i]!, b = roots[j]!;
        if (sound(a) !== sound(b) || (settled(a) && settled(b)) || apart(a, b) || !sum.has(a) || !sum.has(b)) continue;
        const x = dot(unit(sum.get(a)!.v), unit(sum.get(b)!.v));
        if (x > top) { top = x; best = [a, b]; }
      }
      if (!best) break;
      const [a, b] = best, sa = sum.get(a)!, sb = sum.get(b)!;
      unite(a, b);
      sum.set(root(a), { v: sa.v.map((x, k) => x + (sb.v[k] ?? 0)), w: sa.w + sb.w });
    }
  }
  for (let i = 0; i < whose.length; i++) whose[i] = root(whose[i]!);
}

/** A meeting's turns as lines by voice, and the voices, the one heard longest first. `expected`: how many in the room. */
export function gather(turns: Turn[], expected = 0, named: Named[] = [], joins: Joins = {}): { lines: { speaker: string; text: string }[]; speakers: Voice[] } {
  const said = [...turns].sort((a, b) => a.t - b.t);
  const whose = new Array<string>(said.length).fill("");
  for (const channel of ["mic", "call"]) {
    const here = said.map((t, i) => ({ t, i })).filter(({ t }) => (t.channel === "call" ? "call" : "mic") === channel);
    const of = group(here.map(({ t }) => t), channel === "mic" ? expected : 0);
    // With no print of its own (a word or two): whoever spoke just before on that sound, or first after.
    let last = of.find((k) => k >= 0) ?? 0;
    here.forEach(({ i }, j) => { if (of[j]! >= 0) last = of[j]!; whose[i] = `${channel}${last}`; });
  }
  hold(said, whose, named);
  join(said, whose, joins);
  const voices = [...new Set(whose)].map((key) => {
    const mine = said.filter((_, i) => whose[i] === key);
    const printed = mine.map((t, i) => ({ i, seconds: t.seconds, v: t.vector?.length ? unit(t.vector.map(Number)) : [] })).filter((p) => p.v.length);
    const words = (t: Turn) => Math.min(t.text.split(/\s+/).length, 14);
    const who = key.indexOf("=");
    return { key, channel: (key.startsWith("call") ? "call" : "mic") as "mic" | "call", person: who < 0 ? "" : key.slice(who + 1).replace(/#\d+$/, ""),
      ...(who < 0 ? {} : { settled: true }), turns: mine.map(turnId), seconds: mine.reduce((s, t) => s + t.seconds, 0),
      sample: mine.reduce((best, t) => (words(t) > words(best) ? t : best)).text, ...(printed.length ? { vector: center(printed) } : {}) };
  }).sort((a, b) => b.seconds - a.seconds);
  const label = new Map(voices.map((v, i) => [v.key, `Speaker ${i + 1}`]));
  return { lines: said.map((t, i) => ({ speaker: label.get(whose[i]!)!, text: t.text })),
    speakers: voices.map(({ key, ...v }) => ({ label: label.get(key)!, ...v, seconds: Math.round(v.seconds) })) };
}

/** As alike as this to the turns put right, and more like them than like the rest of its own voice: theirs too. */
const SIMILAR = 0.55;

/**
 * Turns put right by hand (`seed`: the turns behind one point Morgan wrote), and every other turn that sounds like them:
 * BoardMind's way (app/review.py, move_segment with `similar`). A turn goes with them when it is at least SIMILAR alike
 * to what has been gathered and more like it than like the rest of the voice it is in; what is gathered is gathered
 * again from its own middle, up to four times. A voice of more than two turns is never taken whole, the one the seed
 * came from included. `voiceOf`: each turn's voice now; `keep`: turns not to be taken (named by hand to someone).
 */
export function similarTurns(seed: string[], turns: Turn[], voiceOf: Map<string, string>, keep: Set<string> = new Set()): Set<string> {
  const unit = (v: number[]) => { const n = Math.sqrt(dot(v, v)) || 1; return v.map((x) => x / n); };
  const emb = new Map<string, number[]>();
  for (const t of turns) if (t.vector?.length) emb.set(turnId(t), unit(t.vector));
  const seeds = seed.filter((id) => emb.has(id));
  if (!seeds.length) return new Set(seed);
  const pool = [...emb.keys()].filter((id) => voiceOf.has(id) && !keep.has(id));
  const by = new Map<string, string[]>();
  for (const id of pool) by.set(voiceOf.get(id)!, [...(by.get(voiceOf.get(id)!) ?? []), id]);
  const add = (a: number[], b: number[], k = 1) => a.map((x, i) => x + k * (b[i] ?? 0));
  const zero = () => new Array(emb.get(seeds[0]!)!.length).fill(0) as number[];
  const sums = new Map([...by].map(([v, ids]) => [v, ids.reduce((s, id) => add(s, emb.get(id)!), zero())]));
  const centre = (ids: Iterable<string>) => unit([...ids].reduce((s, id) => add(s, emb.get(id)!), zero()));
  let middle = centre(seeds);
  let chosen = new Set(seeds);
  for (let round = 0; round < 4; round++) {
    const next = new Set(seeds);
    for (const id of pool) {
      const v = voiceOf.get(id)!;
      // The rest of its own voice: without it, and without what has already been gathered from that voice.
      let rest = add(sums.get(v)!, emb.get(id)!, -1);
      for (const k of chosen) if (k !== id && voiceOf.get(k) === v) rest = add(rest, emb.get(k)!, -1);
      const n = Math.sqrt(dot(rest, rest));
      const own = n > 1e-6 ? dot(emb.get(id)!, rest) / n : 0;
      const alike = dot(emb.get(id)!, middle);
      if (alike >= SIMILAR && alike > own) next.add(id);
    }
    const same = next.size === chosen.size && [...next].every((id) => chosen.has(id));
    chosen = next;
    if (same) break;
    middle = centre(chosen);
  }
  // Never a whole voice of more than two turns: that is renaming the voice, which is done on the voice itself.
  const from = new Set(seeds.map((id) => voiceOf.get(id)));
  for (const [v, ids] of by) {
    if (ids.length > 2 && ids.every((id) => chosen.has(id))) {
      for (const id of ids) if (!from.has(v) || !seeds.includes(id)) chosen.delete(id);
    }
  }
  return chosen;
}
