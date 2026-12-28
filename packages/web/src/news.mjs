// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * The news on the web (docs/WEB.md, *News*): the desktop's page, its stories gathered on this machine by the desktop's
 * own rules (surfaces/news_web.py, kept running while a page is open and a while after), and what is read, muted and
 * tracked kept by the core, which carries it to the other machines (its newsstate.ts).
 *
 * `core(method, path, body)` and `tell(signals)` — said to every News page open — are the server's.
 */

import { execFileSync, spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";

/** How long the helper is kept once no page is open: a phone's page put away and brought back finds the stories there. */
const IDLE_MS = 15 * 60_000;
/** The feeds are asked again this often while a page is open. */
const AGAIN_MS = 10 * 60_000;

export function newsFor({ root, sockets, core, tell, open }) {
  const surfaces = join(root, "surfaces");
  let child = null, wantedAt = 0, readAt = 0, was = "";
  const last = { stories: "", marks: "" }; // as last told, for a page that connects after
  const say = (signal, text) => { last[signal] = text; tell([[signal, text]]); };
  const failed = () => tell([["stories", JSON.stringify({ error: "The news could not be read just now", sources: {}, muted: [] })]]);
  const stop = () => { child?.kill(); child = null; };
  process.once("exit", stop);

  function helper() {
    if (child) return child;
    const own = child = spawn("python3", [join(surfaces, "news_web.py")], { stdio: ["pipe", "pipe", "inherit"], env: { ...process.env, TALARIS_SOCKET: sockets.core, HEYMORGAN_SOCKET: sockets.morgan } });
    createInterface({ input: own.stdout }).on("line", (line) => {
      const out = JSON.parse(line);
      if (out.track) said({ track: [out.track] }).catch(() => { /* the core is away: not tracked */ });
      else say("stories", JSON.stringify(out.stories));
    });
    own.stdin.on("error", () => { /* gone: said by its exit */ });
    const gone = (why) => {
      if (child !== own) return;
      child = null;
      console.error(`talaris-web: news: the helper ended (${why})`);
      failed();
    };
    own.on("error", (e) => gone(e.message));
    own.on("exit", (code, signal) => gone(signal ?? code));
    return own;
  }
  /** The state as the core has it, told to the pages if it is not as they were told; the helper told what bears on the stories. */
  async function share(state, read) {
    const { links, muted, tracked } = state;
    say("marks", JSON.stringify(links));
    const now = JSON.stringify([muted, tracked]);
    if (read === undefined && (now === was || !child)) return;
    was = now;
    helper().stdin.write(JSON.stringify({ muted, tracked, ...(read === undefined ? {} : { read }) }) + "\n");
  }
  async function state(op) {
    const r = op ? await core("POST", "/news/state", op) : await core("GET", "/news/state");
    if (r.status !== 200) throw new Error(`the core answered ${r.status}`);
    return JSON.parse(r.text);
  }
  const words = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
  const said = async (op) => { await share(await state(op)); return null; };

  setInterval(() => {
    if (open()) { wantedAt = Date.now(); if (child && Date.now() - readAt >= AGAIN_MS) void calls.read(false); }
    else if (child && Date.now() - wantedAt > IDLE_MS) stop();
  }, 30_000).unref();

  /** The names to write on the map (newsplaces.py), read once. */
  let names = null;
  const calls = {
    read: async (afresh) => {
      wantedAt = readAt = Date.now();
      try { await share(await state(), afresh === true ? "afresh" : ""); } catch (e) { console.error(`talaris-web: news: ${e.message}`); failed(); }
      return null;
    },
    mark: (links, read) => {
      const which = words(JSON.parse(links)), at = Math.floor(Date.now() / 1000);
      return which.length ? said(read === true ? { read: Object.fromEntries(which.map((l) => [l, at])) } : { unread: which }) : null;
    },
    mute: (outlet, on) => said({ [on === true ? "mute" : "unmute"]: [String(outlet)] }),
    untrack: (key) => said({ untrack: [String(key)] }),
    /** By its id: the helper says what is kept of it (above). */
    track: async (id) => { child?.stdin.write(JSON.stringify({ track: String(id) }) + "\n"); return null; },
    places: () => (names ??= execFileSync("python3", ["-c", "import sys,json;sys.path.insert(0,sys.argv[1]);from newsplaces import PLACES;print(json.dumps([[p['name'],p['lat'],p['lon'],int(p['city'])] for p in PLACES.values()]))", surfaces], { encoding: "utf8" }).trim()),
    /** A page connected: what it may have asked for before it was, or missed while it was put away. */
    met: (one) => {
      for (const [signal, text] of Object.entries(last)) if (text && child) one([[signal, text]]);
      if (child && Date.now() - readAt >= AGAIN_MS) void calls.read(false);
    },
    stop,
    /** Something came from another machine. */
    changed: async () => { if (open()) await share(await state()); },
  };
  return calls;
}
