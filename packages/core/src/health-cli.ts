// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * `talaris-core health sign-in [--port N]` (fitness.ts): Google Health signed in from a terminal, beside a running
 * core — for one with no screen of its own, Morgan's brain on home-server, so that Morgan can read the tracker from
 * every device, the laptop on or not. Run over ssh with the port tunnelled from a machine that has a browser:
 *
 *   ssh -t -L 8765:127.0.0.1:8765 home-server talaris-core health sign-in --port 8765
 *
 * The client's id and secret are asked first if the core has none (the secret typed unseen), and kept by the core in
 * its keyring; then Google's page is printed to open in that machine's browser, which comes back through the tunnel.
 */

import { request } from "node:http";
import { createInterface } from "node:readline";
import { SOCKET } from "./paths.js";

function core<T>(method: string, path: string, body?: unknown): Promise<T> {
  return new Promise((ok, fail) => {
    const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
    const req = request({ socketPath: process.env.TALARIS_SOCKET ?? SOCKET, method, path, headers: data ? { "content-type": "application/json" } : {} }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let parsed: unknown = text;
        try { parsed = JSON.parse(text); } catch { /* text */ }
        if ((res.statusCode ?? 500) >= 400) fail(new Error((parsed as { error?: string })?.error ?? text)); else ok(parsed as T);
      });
    });
    req.on("error", () => fail(new Error("Talaris is not running here (no core on its socket)")));
    if (data) req.write(data);
    req.end();
  });
}

/** A line typed; `unseen`, not echoed (a secret). */
function ask(question: string, unseen = false): Promise<string> {
  return new Promise((ok) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (unseen) {
      const out = rl as unknown as { _writeToOutput: (s: string) => void };
      out._writeToOutput = (s: string) => { if (s.includes(question)) process.stdout.write(s); };
    }
    rl.question(question, (a) => { rl.close(); if (unseen) process.stdout.write("\n"); ok(a.trim()); });
  });
}

type Status = { client: boolean; connected: boolean; signingIn: boolean; error?: string };

export async function healthCli(args: string[]): Promise<number> {
  if (args[0] !== "sign-in") { console.log("talaris-core health sign-in [--port N]"); return 2; }
  const at = args.indexOf("--port");
  const port = at >= 0 ? Number(args[at + 1]) || 0 : 0;
  try {
    let s = await core<Status>("GET", "/health/status");
    if (!s.client || args.includes("--client")) {
      console.log("Your Google client (Google Auth Platform › Clients, a Desktop app client):");
      const clientId = await ask("Client ID: ");
      const clientSecret = await ask("Client secret (not shown): ", true);
      s = await core<Status>("PUT", "/health/client", { clientId, clientSecret });
    }
    const { url } = await core<{ url: string }>("POST", "/health/sign-in", { port });
    console.log(`\nOpen this in your browser${port ? ` (with port ${port} tunnelled here)` : ""}:\n\n${url}\n\nWaiting for Google…`);
    for (let i = 0; i < 300; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      s = await core<Status>("GET", "/health/status");
      if (s.connected) { console.log("Signed in. Morgan can read your tracker from here now."); return 0; }
      if (!s.signingIn) { console.log(`Not signed in${s.error ? `: ${s.error}` : ""}.`); return 1; }
    }
    console.log("Gave up waiting.");
    return 1;
  } catch (e) {
    console.log((e as Error).message);
    return 1;
  }
}
