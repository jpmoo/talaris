// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * Morgan on the web (docs/WEB.md, *Morgan*): the desktop's conversation page, talking to Morgan's brain over the
 * brain's own socket — this machine is where the brain runs (home-server), so there is no device between. Nothing
 * here listens or speaks: a turn spoken on the web is recorded and played in the browser, and made words and sound by
 * Morgan's speech service (voice.mjs); here it is only a line, `say`.
 *
 * **The socket can do anything** (heymorgan's docs/protocol.md, §1: whatever reaches it may add an MCP server, which
 * runs a program). So the page's lines are let through by name, and only those the conversation page sends: a turn
 * typed or spoken (`say`), the conversations and their record, reminders. `ask` loses any `files` (paths on this
 * machine); `admin` passes only cancelling a reminder. Anything else is answered as Morgan answers an unknown command.
 *
 * **What Morgan is doing** (`watch`, §3) is followed on one connection while any page wants it, and handed to each
 * (server.mjs, the `morgan` events).
 */

import { createConnection } from "node:net";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** The brain's socket: `HEYMORGAN_SOCKET`; a server's, in its checkout; else this user's own daemon's. */
export const SOCKET = process.env.HEYMORGAN_SOCKET ?? [join(homedir(), "heymorgan", "data", "heymorgan.sock"),
  join(process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid()}`, "heymorgan.sock")].find((p) => existsSync(p))
  ?? join(homedir(), "heymorgan", "data", "heymorgan.sock");

/** The commands the conversation page sends (ui/morgan/index.html), and nothing else. */
const PLAIN = new Set(["status", "type", "say", "new", "interview", "stop", "interrupt", "continue", "rate", "settle", "delete",
  "reminders", "recent", "days", "conversation", "incognito"]);
const ADMIN_OPS = new Set(["reminders.cancel"]);
/** A project's chat (projectchat.js; the desktop's core.py `projectChat`): Morgan's `project`, these four ops only. */
const PROJECT_OPS = new Set(["list", "history", "chat", "clear"]);

/** The line as it may go to the brain, or null. */
export function allowed(line) {
  const text = String(line ?? "").replace(/[\r\n]+/g, " ").trim();
  const word = text.split(" ")[0];
  if (PLAIN.has(word)) return text;
  if (word === "ask") {
    try {
      const a = JSON.parse(text.slice(4));
      // Files are paths on the brain's machine, never the web's to name; what was attached travels as its content.
      return `ask ${JSON.stringify({ text: String(a.text ?? ""), attached: Array.isArray(a.attached) ? a.attached : [] })}`;
    } catch { return null; }
  }
  if (word === "project") {
    try { return PROJECT_OPS.has(JSON.parse(text.slice(8)).op) ? text : null; } catch { return null; }
  }
  if (word === "admin") {
    try { return ADMIN_OPS.has(JSON.parse(text.slice(6)).op) ? text : null; } catch { return null; }
  }
  return null;
}

/** One command, and its one line of answer (or Morgan's way of saying it is not there). */
export async function command(line, timeoutMs = 20_000) {
  let ok = allowed(line);
  if (!ok) return JSON.stringify({ ok: false, error: `not on the web: ${String(line).split(" ")[0]}` });
  // A turn spoken on the web (voice.js) is `say`: answered as spoken, in short plain sentences, which the browser
  // speaks. To a brain that is all it is (a brain has no speaker). To a device's socket — a laptop running this for a
  // trial — `say` would be spoken aloud there as well, so it goes as typed.
  if (ok.startsWith("say ") && (await about()).role === "client") ok = `type ${ok.slice(4)}`;
  return send(ok, timeoutMs);
}

let known = null;
/** Who answers on the socket (`status`: its `name`, and `role: "client"` for a device), asked once while it answers. */
export async function about() {
  if (known) return known;
  try {
    const s = JSON.parse(await send("status", 5000));
    if (s.ok) known = { name: String(s.name || "Morgan"), role: String(s.role || "") };
    return known ?? { name: "Morgan", role: "" };
  } catch { return { name: "Morgan", role: "" }; }
}

/** A line already allowed, and its answer. */
function send(ok, timeoutMs) {
  return new Promise((resolve) => {
    let out = "";
    const s = createConnection(SOCKET);
    const done = (text) => { clearTimeout(timer); s.destroy(); resolve(text); };
    const timer = setTimeout(() => done(JSON.stringify({ ok: false, error: "Morgan didn't answer in time" })), timeoutMs);
    s.on("connect", () => s.write(`${ok}\n`));
    s.on("data", (c) => { out += c; });
    s.on("end", () => done(out.trim() || JSON.stringify({ ok: false, error: "Morgan didn't answer" })));
    s.on("error", (e) => done(JSON.stringify({ ok: false, error: `Morgan is not running (${e.code || e.message})` })));
  });
}

// ------------------------------------------------------------ what Morgan is doing, followed

const hearers = new Set();
let stream = null;
let retry = null;

function follow() {
  if (stream || !hearers.size) return;
  let buffer = "";
  const s = createConnection(SOCKET);
  stream = s;
  s.on("connect", () => s.write("watch\n"));
  s.on("data", (c) => {
    buffer += c;
    const lines = buffer.split("\n");
    buffer = lines.pop();
    for (const line of lines) if (line.trim()) for (const h of hearers) h(line);
  });
  const lost = () => {
    if (stream !== s) return;
    stream = null;
    known = null;
    for (const h of hearers) h(JSON.stringify({ type: "state", state: "absent" }));
    // The brain's unit brings it back within seconds; looked for again a little after.
    clearTimeout(retry);
    if (hearers.size) retry = setTimeout(follow, 3000);
  };
  s.on("close", lost);
  s.on("error", lost);
}

/** Each of Morgan's events, as the brain writes it, until the returned function is called. */
export function hear(fn) {
  hearers.add(fn);
  follow();
  return () => {
    hearers.delete(fn);
    if (!hearers.size && stream) { const s = stream; stream = null; s.destroy(); }
  };
}

// ------------------------------------------------------------ a question from elsewhere (Siri)

/**
 * A typed turn, waited on: Morgan's answer as it would be spoken (its `sentence` events, markdown gone), for
 * something that only asks and reads back — "Hey Siri, Ask Morgan", an iPhone Shortcut (docs/WEB.md, *Asking from
 * Siri*). Answered when Morgan has written its answer, or with what there is after `ms` — a Shortcut does not wait long.
 */
export function askAndWait(text, ms = 25_000) {
  const said = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!said) return Promise.resolve({ ok: false, error: "Nothing was asked" });
  return new Promise((resolve) => {
    const sentences = [];
    let whole = "", started = false, finished = false, proposed = false;
    const finish = (extra = {}) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      stop();
      const answer = (sentences.join(" ") || whole.replace(/[*_`#>]/g, "")).replace(/\s+/g, " ").trim();
      // `asks`: Morgan waits on an answer — a change put forward for a yes, or a question — so a Shortcut listens
      // once more and sends what it hears ("yes" carries the change out), rather than ending on a question.
      // Only there when true: a Shortcut's If can ask "has any value" of a field, but cannot tell true from false.
      const asks = proposed || /\?["”’)]*$/.test(answer) ? { asks: true } : {};
      resolve(answer ? { ok: true, answer, ...asks, ...extra } : { ok: false, ...(proposed ? { asks: true } : {}), error: "Morgan is still working on that. Look in Talaris for the answer.", ...extra });
    };
    const stop = hear((line) => {
      let e;
      try { e = JSON.parse(line); } catch { return; }
      if (e.type === "user") started = true;
      if (!started) return;
      if (e.type === "sentence" && e.text) sentences.push(e.text);
      // Put forward for a yes (heymorgan's `confirm` with its args), or settled (`done`).
      if (e.type === "confirm") proposed = e.done === undefined;
      if (e.type === "assistant") { whole = String(e.text ?? ""); finish(); }
      if (e.type === "state" && e.state === "idle" && (sentences.length || whole)) finish();
      if (e.type === "state" && e.state === "absent") finish();
    });
    const timer = setTimeout(() => finish({ partial: true }), ms);
    // Followed first, then asked: nothing of the answer is missed.
    setTimeout(() => command(`type ${said}`).then((r) => {
      try { const j = JSON.parse(r); if (!j.ok) { finished = true; clearTimeout(timer); stop(); resolve({ ok: false, error: j.error || "Morgan didn't take it" }); } } catch { /* answered below */ }
    }), 150);
  });
}
