// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * Handwriting read (the on-screen keyboard's writing block, surfaces/ui/keystrip.js): a picture of a few words, by a
 * model that sees, on the AI server; `tesseract`, on this machine, when that cannot be reached or is slow.
 *
 * **The model first, not as a second try.** Measured on the same twelve (2027-01-01): a model read all twelve in 0.3 s;
 * tesseract six, in 0.15 s, missing just what a writing block is given — "if", "is", half a word. Wrong words typed
 * are worse than a fifth of a second. What is slow is a model not loaded (7 s), so the block loads it as it opens
 * (`warm`), and keeps it while it is written in.
 */

import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BadRequest } from "./errors.js";
import { meaningSettings } from "./meaning.js";
import { CONFIG_DIR } from "./paths.js";
import { readJson } from "./store.js";

const PROMPT = "Transcribe the handwriting in this picture exactly. It may be one word, part of a word, or a few words. "
  + "Add no punctuation that is not written. Reply with only the text written, nothing else.";
/** Past this, tesseract's answer is taken if it has one: the words are being waited for. */
const PATIENCE_MS = 1200;
const LONGEST_MS = 12_000;
const KEEP = "15m";
/** Larger than this is slow to answer, however well it reads. */
const LARGEST = 30e9;

interface Model { name: string; size: number; context_length?: number }
/** `context`: as it is loaded already, by whatever else uses it. Asked for with another, it is loaded over again (seconds). */
interface Reader { url: string; model: string; context: number }
const CONTEXT = 2048;
let chosen: (Reader & { at: number }) | null = null;
/** The server not answering: not asked again for a while, so each word does not wait to find out. */
let awayUntil = 0;

function settings(): { url: string; model: string } {
  let own: { url?: string; model?: string } = {};
  try { own = readJson<{ handwriting?: { url?: string; model?: string } }>(join(CONFIG_DIR, "config.json")).handwriting ?? {}; } catch { /* none */ }
  return { url: (own.url || meaningSettings().url || "").replace(/\/+$/, ""), model: own.model || "" };
}
async function ask<T>(url: string, body?: unknown, ms = 2500, signal?: AbortSignal): Promise<T> {
  const until = signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);
  const r = await fetch(url, body === undefined ? { signal: until } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: until });
  if (!r.ok) throw new Error(`the AI server answered ${r.status}`);
  return await r.json() as T;
}

/** The model that reads: the one settings name; else one that sees and is loaded already; else the smallest that sees. */
async function model(): Promise<Reader | null> {
  const s = settings();
  if (!s.url || Date.now() < awayUntil) return null;
  if (chosen && chosen.url === s.url && (!s.model || chosen.model === s.model) && Date.now() - chosen.at < 10 * 60_000) return chosen;
  const [all, up] = await Promise.all([
    ask<{ models?: Model[] }>(`${s.url}/api/tags`), ask<{ models?: Model[] }>(`${s.url}/api/ps`).catch(() => ({ models: [] as Model[] })),
  ]);
  const loaded = new Map((up.models ?? []).map((m) => [m.name, m.context_length || CONTEXT]));
  const pick = (name: string) => (chosen = { url: s.url, model: name, context: loaded.get(name) ?? CONTEXT, at: Date.now() });
  if (s.model) return pick(s.model);
  const order = (all.models ?? []).filter((m) => m.size < LARGEST).sort((a, b) => Number(loaded.has(b.name)) - Number(loaded.has(a.name)) || a.size - b.size);
  for (const m of order) {
    const { capabilities } = await ask<{ capabilities?: string[] }>(`${s.url}/api/show`, { model: m.name }).catch(() => ({ capabilities: [] as string[] }));
    if (capabilities?.includes("vision")) return pick(m.name);
  }
  return null;
}

/** The block opened: the model loaded, so the first word written does not wait for it. */
export async function warm(): Promise<{ model: string }> {
  try {
    // Looked at again: what is loaded may have changed since.
    chosen = null;
    const m = await model();
    if (!m) return { model: "" };
    await ask(`${m.url}/api/generate`, { model: m.model, keep_alive: KEEP, options: { num_ctx: m.context } }, 60_000);
    return { model: m.model };
  } catch { return { model: "" }; }
}

/** What a model said, as the words written: one that answers with a sentence about the picture has read nothing. */
export function written(said: string): string {
  let t = said.replace(/<think>[\s\S]*?<\/think>/g, "").replace(/^```\w*\n?|```$/g, "").trim();
  const quoted = /^(["“'])(.+)(["”'])$/s.exec(t);
  if (quoted && !quoted[2]!.includes(quoted[1]!)) t = quoted[2]!;
  t = t.replace(/\s*\n\s*/g, " ").trim();
  return t.length > 200 || /^(the (image|picture|handwriting|text)\b|i (can't|cannot|see)\b|there is no\b|sorry\b)/i.test(t) && t.length > 24 ? "" : t;
}

async function byModel(image: string, signal: AbortSignal): Promise<string | null> {
  try {
    const m = await model();
    if (!m) return null;
    const r = await ask<{ response?: string }>(`${m.url}/api/generate`, {
      model: m.model, prompt: PROMPT, images: [image], stream: false, think: false, keep_alive: KEEP, options: { temperature: 0, num_predict: 60, num_ctx: m.context },
    }, LONGEST_MS, signal);
    return written(r.response ?? "");
  } catch (e) {
    if (!signal.aborted) {
      chosen = null;
      // No way through, rather than an answer that was no good.
      if (e instanceof TypeError || (e as Error).name === "TimeoutError") awayUntil = Date.now() + 30_000;
    }
    return null;
  }
}

function byTesseract(png: Buffer, signal: AbortSignal): Promise<string | null> {
  const dir = mkdtempSync(join(tmpdir(), "talaris-hand-"));
  const file = join(dir, "w.png");
  writeFileSync(file, png, { mode: 0o600 });
  return new Promise<string | null>((ok) => {
    execFile("tesseract", [file, "-", "--psm", "7"], { timeout: 5000, signal, env: { ...process.env, OMP_THREAD_LIMIT: "1" } }, (err, out) => ok(err ? null : out.replace(/\s+/g, " ").trim()));
  }).finally(() => rmSync(dir, { recursive: true, force: true }));
}

/** What is being read, by which writing it is: a stroke added asks again, and what it was before is no longer wanted. */
const current = new Map<number, AbortController>();

/** The words in a picture (base64 PNG), and who read them: "ai", "ocr", or "" for a picture no longer wanted or not read. */
export async function readHandwriting(b: { image?: string; of?: number }): Promise<{ text: string; by: "ai" | "ocr" | "" }> {
  const image = b.image ?? "";
  if (typeof image !== "string" || image.length > 3e6 || !/^iVBOR[A-Za-z0-9+/=]+$/.test(image)) throw new BadRequest("a picture of the writing, a PNG in base64");
  const mine = new AbortController();
  const of = Number.isInteger(b.of) ? b.of! : 0;
  current.get(of)?.abort();
  current.set(of, mine);
  try { return await read(image, mine); } finally { if (current.get(of) === mine) current.delete(of); }
}

async function read(image: string, mine: AbortController): Promise<{ text: string; by: "ai" | "ocr" | "" }> {
  const ai = byModel(image, mine.signal);
  const first = await Promise.race([ai, new Promise<undefined>((ok) => { setTimeout(() => ok(undefined), PATIENCE_MS); })]);
  if (mine.signal.aborted) return { text: "", by: "" };
  if (first) return { text: first, by: "ai" };
  const ocr = await byTesseract(Buffer.from(image, "base64"), mine.signal);
  if (mine.signal.aborted) return { text: "", by: "" };
  if (ocr) { mine.abort(); return { text: ocr, by: "ocr" }; }
  const late = await ai;
  return { text: late ?? "", by: late ? "ai" : "" };
}
