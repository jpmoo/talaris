// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * OAuth for Talaris's MCP (docs/WEB.md, *Claude and Morgan*): what a claude.ai connector needs to be let in — the
 * metadata documents (RFC 9728, RFC 8414), dynamic client registration, the authorization code with PKCE (S256
 * only), and the token. Shaped as Hermes Notes' was, which claude.ai already accepted.
 *
 * Approving is signed in by passkey: the consent page answers only to a passkey session (auth.mjs), and sends anyone
 * else to sign in first, then back. The token given is one of auth.mjs's — named, revocable, kept only as its hash.
 */

import { createHash, randomBytes, randomUUID } from "node:crypto";
import * as auth from "./auth.mjs";

const CODE_TTL_MS = 5 * 60_000;
const codes = new Map(); // code → {challenge, redirectUri, clientId, client, until}
const clients = new Map(); // client_id → name, from registration (in memory: a client registers again if lost)

/**
 * A key given through sign-in to an MCP connector, whichever it is (its name is the key's). Keys given before were
 * tagged "claude", and are one still.
 */
export const CONNECTOR = "connector";
export const isConnector = (key) => Boolean(key && (key.client === CONNECTOR || key.client === "claude"));
export const publicBase = (prefix) => `${auth.ORIGIN}${prefix}`;
/** Where a client learns how to sign in to the MCP at `${prefix}/mcp`, the well-known segment put before its path. */
export const resourceMetadataUrl = (prefix) => `${auth.ORIGIN}/.well-known/oauth-protected-resource${prefix}/mcp`;

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const redirectOk = (uri) => /^https:\/\//.test(uri) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(uri);

export const protectedResource = (prefix) => ({
  resource: `${publicBase(prefix)}/mcp`,
  authorization_servers: [publicBase(prefix)],
  bearer_methods_supported: ["header"],
  resource_name: "Talaris",
});
/**
 * Another service on this machine kept behind the same sign-in: RAGDoll, whose MCP Caddy lets through only once
 * Talaris has checked the key (`/gate/<name>`, Caddy's forward_auth). Its document names the address the client used,
 * as a connector may reach one by the tailnet's name and Talaris by its public one. Which there are is this machine's
 * to say (config.mjs, `gated`).
 */
import { GATED } from "./config.mjs";
export { GATED };
const hostOk = (h) => /^[a-z0-9.-]+(:\d+)?$/i.test(h);
export const gatedResource = (name, host, prefix) => ({
  resource: `https://${hostOk(host) ? host : auth.RP_ID}/${name}`,
  authorization_servers: [publicBase(prefix)],
  bearer_methods_supported: ["header"],
  resource_name: GATED[name].name,
});
export const gatedMetadataUrl = (name, host) => `https://${hostOk(host) ? host : auth.RP_ID}/.well-known/oauth-protected-resource/${name}`;

export const authServer = (prefix) => ({
  issuer: publicBase(prefix),
  authorization_endpoint: `${publicBase(prefix)}/oauth/authorize`,
  token_endpoint: `${publicBase(prefix)}/oauth/token`,
  registration_endpoint: `${publicBase(prefix)}/oauth/register`,
  response_types_supported: ["code"],
  grant_types_supported: ["authorization_code"],
  code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: ["none"],
  scopes_supported: ["talaris"],
});

export function register(body) {
  const id = randomUUID();
  const name = typeof body?.client_name === "string" ? body.client_name.slice(0, 80) : "MCP client";
  clients.set(id, name);
  return {
    client_id: id, client_name: name, redirect_uris: Array.isArray(body?.redirect_uris) ? body.redirect_uris : [],
    token_endpoint_auth_method: "none", grant_types: ["authorization_code"], response_types: ["code"],
  };
}

function authorizeParams(q) {
  const p = Object.fromEntries(q.entries());
  if (p.response_type !== "code" || !p.client_id || !p.redirect_uri || !p.code_challenge || p.code_challenge_method !== "S256") return null;
  if (!redirectOk(p.redirect_uri)) return null;
  return p;
}

/** The consent page: who is asking, and Approve or Deny. Shown only to a passkey session (the caller sees to it). */
export function consentPage(prefix, q) {
  const p = authorizeParams(q);
  if (!p) return { status: 400, html: "<p>That is not an authorization request Talaris can answer.</p>" };
  const who = clients.get(p.client_id) || "An app";
  // A key asked for one of the gated services (RFC 8707's resource names it): said so, not "your Talaris".
  const gated = Object.keys(GATED).find((n) => String(p.resource ?? "").replace(/\/+$/, "").endsWith(`/${n}`));
  const asks = gated ? `asks to use ${esc(GATED[gated].what)}` : "asks to use your Talaris: your tasks, projects, notes, people, calendar and canvases — reading them and changing them, as you would";
  const fields = ["client_id", "redirect_uri", "state", "code_challenge"].map((k) => `<input type="hidden" name="${k}" value="${esc(p[k] ?? "")}">`).join("");
  const deny = `${p.redirect_uri}${p.redirect_uri.includes("?") ? "&" : "?"}error=access_denied${p.state ? `&state=${encodeURIComponent(p.state)}` : ""}`;
  return { status: 200, html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Allow access to Talaris</title>
<script>document.documentElement.dataset.mode = matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";</script>
<link rel="stylesheet" href="${esc(prefix)}/ui/tokens.css"><link rel="stylesheet" href="${esc(prefix)}/web/login.css"></head><body><main><h1>Talaris</h1>
<p><b>${esc(who)}</b> ${asks}.</p>
<p>It gets a key of its own, listed in Talaris and taken back there whenever you like.</p>
<form method="post" action="${esc(publicBase(prefix))}/oauth/approve"><div class="row">${fields}<button type="submit">Allow</button><a href="${esc(deny)}">Deny</a></div></form>
</main></body></html>` };
}

/** Approved: a code for the client, back to where it waits. */
export function approve(form) {
  const p = { response_type: "code", code_challenge_method: "S256", ...form };
  if (!p.client_id || !p.redirect_uri || !p.code_challenge || !redirectOk(p.redirect_uri)) return { status: 400, error: "That approval is not one Talaris asked for" };
  const code = randomBytes(24).toString("base64url");
  codes.set(code, { challenge: p.code_challenge, redirectUri: p.redirect_uri, clientId: p.client_id, client: clients.get(p.client_id) || "MCP client", until: Date.now() + CODE_TTL_MS });
  const sep = p.redirect_uri.includes("?") ? "&" : "?";
  return { status: 302, location: `${p.redirect_uri}${sep}code=${encodeURIComponent(code)}${p.state ? `&state=${encodeURIComponent(p.state)}` : ""}` };
}

/** The code, and its verifier, exchanged for a token. */
export function token(form) {
  if (form.grant_type !== "authorization_code" || !form.code || !form.code_verifier) return { status: 400, body: { error: "invalid_request" } };
  const entry = codes.get(form.code);
  codes.delete(form.code);
  if (!entry || entry.until < Date.now()) return { status: 400, body: { error: "invalid_grant" } };
  if (form.redirect_uri && form.redirect_uri !== entry.redirectUri) return { status: 400, body: { error: "invalid_grant" } };
  if (createHash("sha256").update(form.code_verifier).digest("base64url") !== entry.challenge) return { status: 400, body: { error: "invalid_grant" } };
  const t = auth.makeToken({ client: CONNECTOR, name: `${entry.client} (${new Date().toISOString().slice(0, 10)})` });
  return { status: 200, body: { access_token: t, token_type: "Bearer", scope: "talaris" } };
}
