// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * What belongs to this machine's deployment, not to the code: where Talaris is reached on the web, and which other
 * services sit behind its sign-in. Read from `web.config.json` beside the web app's state (or `TALARIS_WEB_CONFIG`);
 * the environment's `TALARIS_WEB_ORIGIN` / `TALARIS_WEB_RP_ID` over it. Nothing is assumed: with no address the web app
 * says so and does not start, rather than binding passkeys to somebody else's (spaghetti audit, 2026-12-14).
 *
 * ```json
 * { "origin": "https://talaris.example.org",
 *   "gated": { "ragdoll": { "name": "RAGDoll", "what": "your RAGDoll library: searching your documents, …" } } }
 * ```
 */

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const CONFIG_FILE = process.env.TALARIS_WEB_CONFIG
  ?? join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "talaris", "web.config.json");

function read() {
  try { return JSON.parse(readFileSync(CONFIG_FILE, "utf8")); } catch (e) {
    if (e.code !== "ENOENT") console.error(`talaris-web: ${CONFIG_FILE} not read: ${e.message}`);
    return {};
  }
}
const given = read();

const origin = String(process.env.TALARIS_WEB_ORIGIN ?? given.origin ?? "").replace(/\/+$/, "");
let host = "";
try { host = origin ? new URL(origin).hostname : ""; } catch { /* said below */ }

/** Where Talaris is reached: the passkeys are bound to its name, and only pages from it may use them. */
export const ORIGIN = origin;
export const RP_ID = process.env.TALARIS_WEB_RP_ID ?? given.rpId ?? host;

/** Other services on this machine kept behind the same sign-in (oauth.mjs, `/gate/<name>`), by the name Caddy asks with. */
export const GATED = Object.fromEntries(Object.entries(given.gated && typeof given.gated === "object" ? given.gated : {})
  .filter(([k, v]) => /^[a-z]+$/.test(k) && v && typeof v === "object")
  .map(([k, v]) => [k, { name: String(v.name ?? k), what: String(v.what ?? `your ${v.name ?? k}`) }]));

/** Not set up enough to run: why, in a sentence; else "". */
export function missing() {
  if (!ORIGIN) return `no address for Talaris on the web: put {"origin": "https://…"} in ${CONFIG_FILE}, or set TALARIS_WEB_ORIGIN`;
  if (!/^https:\/\//.test(ORIGIN) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(ORIGIN)) return `${ORIGIN} is not an https address`;
  if (!RP_ID) return `${ORIGIN} names no host`;
  return "";
}
