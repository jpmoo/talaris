// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

import { drawnEvent, isOwnEvent } from "./own-calendar.js";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { createInterface } from "node:readline";
import { allRecords, getEntity, profilesOf, types } from "./entities.js";
import { onRecord } from "./feed.js";
import { restoreLinks, unbacked } from "./links.js";
import { createObject, defineCollection, getInterchangeFile, liveManifest, makeCollection, patchObject, putInterchangeFile, readEnvelope, writeMember, type WritePatch } from "./interchange.js";
import { notifyDesktop } from "./desktop-notify.js";
import { CONFIG_DIR, STATE_DIR } from "./paths.js";
import { Conflict, NotFound, BadRequest } from "./errors.js";
import { readJson, writeJson } from "./store.js";
import { parseToml } from "./toml.js";
import { forgetSecret, getSecret, setSecret } from "./vault.js";
import { machine, syncing, write as writeRecord, type Rec } from "./records.js";
import { dropBlob, getBlob, putBlob } from "./sync-files.js";
import { DATA_DIR } from "./vault.js";
import { createHash } from "node:crypto";

/**
 * Plugins (DESIGN, *Plugins*). A plugin is **its own process**, any language,
 * any license, started and supervised here and spoken to over **MCP on its
 * standard input and output** — Talaris is the client. Its tools are its
 * verbs, passed through to Morgan by Talaris's own MCP (mcp.ts) without
 * wiring; what MCP has no words for, it asks Talaris with `talaris/…`
 * requests on the same connection (the extension, offered at `initialize` in
 * MCP's own `experimental` capabilities).
 *
 * **A manifest says everything before anything runs** (`plugin.toml`): what
 * it is, the command that starts it, the tools it offers, the settings it
 * keeps, and **what it may ask of Talaris** — which kinds of things it may
 * read and change through the interchange binding, whether it may notify.
 * Talaris shows that before it is enabled and holds it to it after: a request
 * outside it is refused, and a tool it did not declare is not passed on.
 *
 * **A plugin is a program running as you.** What it may ask of Talaris is
 * what Talaris controls; it cannot stop a plugin reading files or using the
 * network, and does not pretend to (`network` and `files` in a manifest are
 * said, and shown, not enforced).
 *
 * Installed is a folder in `~/.local/share/talaris/plugins/<id>/`, copied in
 * or cloned; enabled, settings and supervision are here. Secrets go in the
 * login keyring, never in a file.
 */

const xdgData = () => (process.env.XDG_DATA_HOME && process.env.XDG_DATA_HOME.trim()) || join(homedir(), ".local/share");
export const PLUGINS_DIR = () => process.env.TALARIS_PLUGINS ?? join(xdgData(), "talaris", "plugins");
const STATE = () => join(CONFIG_DIR, "plugins.json");

/** The kinds a plugin may name, as the format's profiles; "person" is a contact. */
const KINDS = ["task", "project", "event", "contact", "note", "organization"];
const kindOf = (k: string) => (k === "person" ? "contact" : k);
/** The lists an action may be on as a whole: People's, and Tasks' (its tasks and projects). */
// Places with no one thing in them: a list's top, or the plugin's own part of Settings.
const LISTS = ["people", "tasks", "notes", "daily", "settings"];

export interface SettingDef {
  key: string;
  label: string;
  kind: "text" | "secret" | "choice" | "boolean" | "number" | "color";
  choices?: string[];
  default?: unknown;
  help?: string;
}
export interface ToolDecl {
  name: string;
  description?: string;
}
/**
 * A window a plugin offers (`[[apps]]`): a web app in a window of its own
 * (surfaces, webapps.py), with its own saved sign-in, in the launcher and
 * the dock by its name, and on a key while the plugin is enabled. Its address
 * may name the plugin's own settings, as `{server}` — never a secret.
 */
export interface AppDecl {
  id: string;
  name: string;
  url: string;
  key?: string;
  /** An image in the plugin's folder, for the dock and the launcher. */
  icon?: string;
}
/**
 * A button a plugin offers on Talaris's own sheets (`[[actions]]`): on a
 * person, a task or a project, running one of its tools with the thing it
 * was pressed on (`{entity, kind}`) — or over a whole list, People's
 * (`people`) or Tasks' (`tasks`: its tasks and projects), with only the
 * `kind`. Shown while the plugin runs — and, naming some of its yes-or-no
 * settings (`when`, one or several), only while every one is on.
 */
export interface ActionDecl {
  id: string;
  label: string;
  /** Which sheets: task, project, contact (a person), note (an unaffiliated one); or which lists: people, tasks, notes (the unaffiliated ones), daily (Home's daily notes). */
  on: string[];
  tool: string;
  /** The yes-or-no settings it is shown under — every one of them on. */
  when?: string[];
  /** Shown only on a thing in this state: `missing-files` — a linked file gone from disk (links.ts). */
  only?: string;
}
export interface Manifest {
  id: string;
  name: string;
  version: string;
  description?: string;
  author?: string;
  license?: string;
  homepage?: string;
  /** The command, run in the plugin's folder: the program and its arguments. */
  command: string[];
  tools: ToolDecl[];
  apps: AppDecl[];
  actions: ActionDecl[];
  /** A calendar of its own in Talaris (`[calendar]`): its events, while the setting named in `when` is on, in the color the setting named in `color` holds. */
  calendar?: { name: string; when?: string; color?: string };
  settings: SettingDef[];
  /**
   * What of its own a backup carries (`[backup] state = [...]`): files and
   * folders in its state folder (`TALARIS_PLUGIN_STATE`), named relative to
   * it. Its settings go too, always, but never a secret.
   */
  backup: { state: string[] };
  /**
   * `[sync] one = true`: it talks to something outside and must not run on two machines at once (docs/SYNC.md,
   * *Who runs a one-at-a-time plugin*). It runs on one machine, which Settings names and can move; the rest keep it
   * idle, and what it knows (`backup.state`) goes with it when it moves.
   */
  sync?: { one: boolean };
  permissions: {
    read: string[];
    write: string[];
    notify: boolean;
    /** Said and shown, not enforced: Talaris cannot stop a program using the network. */
    network: string[];
    files: string[];
  };
}

const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** A plugin.toml read and checked: what it is, or why it is not one. */
export function readManifest(dir: string): Manifest {
  const file = join(dir, "plugin.toml");
  if (!existsSync(file)) throw new NotFound(`${dir} has no plugin.toml`);
  const t = parseToml(readFileSync(file, "utf8"));
  const need = (k: string) => {
    if (typeof t[k] !== "string" || !(t[k] as string).trim()) throw new Conflict(`plugin.toml needs ${k}`);
    return (t[k] as string).trim();
  };
  const id = need("id");
  if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(id)) throw new Conflict("a plugin's id is lowercase letters, digits and dashes");
  const command = typeof t.command === "string" ? [t.command] : strs(t.command);
  if (!command.length) throw new BadRequest("plugin.toml needs command: the program that starts it, and its arguments");
  const p = (t.permissions ?? {}) as Record<string, unknown>;
  const kinds = (v: unknown) => {
    const out = strs(v).map(kindOf);
    const bad = out.filter((k) => !KINDS.includes(k));
    if (bad.length) throw new Conflict(`permissions name kinds Talaris does not have: ${bad.join(", ")} (it has ${KINDS.join(", ")})`);
    return [...new Set(out)];
  };
  const settings = (Array.isArray(t.settings) ? t.settings : []).map((s, n) => {
    const x = s as Record<string, unknown>;
    if (typeof x.key !== "string" || !/^[A-Za-z0-9_-]+$/.test(x.key)) throw new Conflict(`settings ${n + 1} needs a key of letters, digits and dashes`);
    const kind = (typeof x.kind === "string" ? x.kind : "text") as SettingDef["kind"];
    if (!["text", "secret", "choice", "boolean", "number", "color"].includes(kind)) throw new Conflict(`setting ${x.key}: kind is text, secret, choice, boolean or number`);
    return { key: x.key, label: typeof x.label === "string" ? x.label : x.key, kind, ...(x.choices ? { choices: strs(x.choices) } : {}),
      ...(x.default !== undefined ? { default: x.default } : {}), ...(typeof x.help === "string" ? { help: x.help } : {}) };
  });
  const cal = t.calendar as Record<string, unknown> | undefined;
  const calendar = cal && typeof cal.name === "string" && cal.name.trim()
    ? { name: cal.name.trim(), ...(typeof cal.when === "string" ? { when: cal.when } : {}), ...(typeof cal.color === "string" ? { color: cal.color } : {}) } : undefined;
  const tools = (Array.isArray(t.tools) ? t.tools : []).map((x) => {
    const d = x as Record<string, unknown>;
    if (typeof d.name !== "string") throw new BadRequest("each [[tools]] needs a name");
    return { name: d.name, ...(typeof d.description === "string" ? { description: d.description } : {}) };
  });
  const secrets = new Set(settings.filter((s) => s.kind === "secret").map((s) => s.key));
  const apps = (Array.isArray(t.apps) ? t.apps : []).map((x, n) => {
    const a = x as Record<string, unknown>;
    if (typeof a.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,30}$/.test(a.id)) throw new Conflict(`apps ${n + 1} needs an id of lowercase letters, digits and dashes`);
    if (typeof a.name !== "string" || !a.name.trim()) throw new Conflict(`app ${a.id} needs a name`);
    if (typeof a.url !== "string" || !a.url.trim()) throw new Conflict(`app ${a.id} needs a url`);
    // An address is shown, written into a desktop entry, and opened: a secret has no place in it.
    for (const [, key] of a.url.matchAll(/\{([A-Za-z0-9_-]+)\}/g)) {
      if (secrets.has(key!)) throw new Conflict(`app ${a.id}'s url names the secret ${key}`);
      if (!settings.some((s) => s.key === key)) throw new Conflict(`app ${a.id}'s url names ${key}, which is not one of its settings`);
    }
    if (a.key !== undefined && (typeof a.key !== "string" || !/^[A-Z ]*,\s*\S+$/.test(a.key))) throw new Conflict(`app ${a.id}'s key is Hyprland's form, e.g. "SUPER SHIFT, H"`);
    return { id: a.id, name: a.name.trim(), url: a.url.trim(), ...(typeof a.key === "string" ? { key: a.key } : {}), ...(typeof a.icon === "string" ? { icon: a.icon } : {}) };
  });
  const actions = (Array.isArray(t.actions) ? t.actions : []).map((x, n) => {
    const a = x as Record<string, unknown>;
    if (typeof a.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,30}$/.test(a.id)) throw new Conflict(`actions ${n + 1} needs an id of lowercase letters, digits and dashes`);
    if (typeof a.label !== "string" || !a.label.trim()) throw new Conflict(`action ${a.id} needs a label`);
    const on = strs(a.on).map(kindOf);
    const sheets = ["task", "project", "contact", "note", ...LISTS];
    if (!on.length || on.some((k) => !sheets.includes(k))) throw new Conflict(`action ${a.id} is on task, project, person or unaffiliated note sheets, or the people, tasks, notes or daily lists, or its own part of Settings`);
    if (typeof a.tool !== "string" || !tools.some((d) => d.name === a.tool)) throw new Conflict(`action ${a.id} runs one of the plugin's [[tools]]`);
    // One setting, or several, each to be on.
    const when = a.when === undefined ? [] : typeof a.when === "string" ? [a.when] : strs(a.when);
    for (const w of when) if (!settings.some((s) => s.key === w && s.kind === "boolean")) throw new Conflict(`action ${a.id}'s when names its yes-or-no settings`);
    if (a.only !== undefined && a.only !== "missing-files") throw new Conflict(`action ${a.id}'s only is missing-files`);
    return { id: a.id, label: a.label.trim(), on: [...new Set(on)], tool: a.tool, ...(when.length ? { when } : {}), ...(a.only ? { only: a.only as string } : {}) };
  });
  const b = (t.backup ?? {}) as Record<string, unknown>;
  const state = strs(b.state);
  for (const s of state) {
    if (!s || s.startsWith("/") || s.split("/").some((x) => x === ".." || x === "")) throw new Conflict(`backup state ${s}: a path inside its state folder`);
  }
  const read = kinds(p.read);
  const write = kinds(p.write);
  return {
    id, name: need("name"), version: need("version"),
    ...(typeof t.description === "string" ? { description: t.description } : {}),
    ...(typeof t.author === "string" ? { author: t.author } : {}),
    ...(typeof t.license === "string" ? { license: t.license } : {}),
    ...(typeof t.homepage === "string" ? { homepage: t.homepage } : {}),
    command, tools, apps, actions, ...(calendar ? { calendar } : {}), settings, backup: { state },
    ...((t.sync as Record<string, unknown> | undefined)?.one === true ? { sync: { one: true } } : {}),
    // Changing a kind means reading it: a write permission brings the read with it.
    permissions: { read: [...new Set([...read, ...write])], write, notify: p.notify === true, network: strs(p.network), files: strs(p.files) },
  };
}

// ------------------------------------------------------------ what is kept

interface Runner { machine: string; name: string }
interface Kept {
  enabled: Record<string, boolean>;
  settings: Record<string, Record<string, unknown>>;
  /** A one-at-a-time plugin's machine, as the machines agree on it (`runner:<id>` records). */
  runsOn?: Record<string, Runner>;
  /** Moved here and waiting for what it knows from the machine it was on (`pstate:<id>`). */
  handover?: Record<string, boolean>;
  /** Its machine's latest standby copy of what it knows (`pstate:<id>`, standby): for Start now, here. */
  standby?: Record<string, Record<string, string>>;
  /** The standby copy this machine last left, while it ran it here: replaced, its old bytes dropped. */
  standbyOut?: Record<string, Record<string, string>>;
}
const kept = (): Kept => {
  try {
    const k = readJson<Partial<Kept>>(STATE());
    return { enabled: k.enabled ?? {}, settings: k.settings ?? {}, runsOn: k.runsOn ?? {}, handover: k.handover ?? {}, standby: k.standby ?? {}, standbyOut: k.standbyOut ?? {} };
  } catch {
    return { enabled: {}, settings: {}, runsOn: {}, handover: {} };
  }
};
const keep = (k: Kept) => writeJson(STATE(), k);
const secretName = (id: string, key: string) => `plugin:${id}:${key}`;

/** A plugin's settings, its secrets out of the keyring: what the plugin itself is handed. */
function settingsFor(m: Manifest): Record<string, unknown> {
  const mine = kept().settings[m.id] ?? {};
  const out: Record<string, unknown> = {};
  for (const s of m.settings) {
    if (s.kind === "secret") { const v = getSecret(secretName(m.id, s.key)); if (v !== null) out[s.key] = v; }
    else if (s.key in mine) out[s.key] = mine[s.key];
    else if (s.default !== undefined) out[s.key] = s.default;
  }
  return out;
}

/** Settings as a person sees them: a secret only as whether it is set. */
function settingsShown(m: Manifest): Record<string, unknown> {
  const mine = kept().settings[m.id] ?? {};
  const out: Record<string, unknown> = {};
  for (const s of m.settings) {
    if (s.kind === "secret") {
      let set = false;
      try { set = getSecret(secretName(m.id, s.key)) !== null; } catch { /* the keyring is not up yet: shown as not set */ }
      out[s.key] = { set };
    } else out[s.key] = s.key in mine ? mine[s.key] : s.default ?? null;
  }
  return out;
}

export function setSettings(id: string, values: Record<string, unknown>): void {
  const m = installed().find((x) => x.manifest.id === id)?.manifest;
  if (!m) throw new NotFound(`no plugin ${id}`);
  const k = kept();
  const mine = { ...(k.settings[id] ?? {}) };
  for (const [key, v] of Object.entries(values)) {
    const s = m.settings.find((x) => x.key === key);
    if (!s) throw new Conflict(`${m.name} has no setting ${key}`);
    if (s.kind === "secret") {
      if (v === null || v === "") forgetSecret(secretName(id, key));
      else setSecret(secretName(id, key), String(v));
      continue;
    }
    if (v === null) { delete mine[key]; continue; }
    if (s.kind === "boolean" && typeof v !== "boolean") throw new Conflict(`${s.label} is on or off`);
    if (s.kind === "number" && typeof v !== "number") throw new Conflict(`${s.label} is a number`);
    if (s.kind === "color" && !/^#[0-9a-f]{6}$/i.test(String(v))) throw new Conflict(`${s.label} is a color, as #rrggbb`);
    if (s.kind === "choice" && !(s.choices ?? []).includes(String(v))) throw new Conflict(`${s.label} is one of ${(s.choices ?? []).join(", ")}`);
    mine[key] = v;
  }
  k.settings[id] = mine;
  keep(k);
  // What changed, to your other machines (sync-apply.ts): never a secret — those stay in this machine's keyring.
  const shared: Record<string, unknown> = {}, cleared: string[] = [];
  for (const [key, v] of Object.entries(values)) {
    if (m.settings.find((x) => x.key === key)?.kind === "secret") continue;
    if (v === null) cleared.push(key); else shared[key] = v;
  }
  writeRecord({ of: `plugin:${id}`, set: shared, unset: cleared });
  // Told at once, so a sync with a new address does not wait for a restart.
  running.get(id)?.notify("notifications/talaris/settings_changed", { settings: settingsFor(m) });
}

// ------------------------------------------------------------ installed

interface Installed { dir: string; manifest: Manifest; error?: undefined }
interface Broken { dir: string; manifest?: undefined; error: string }

export function installed(): Installed[] {
  return scan().filter((x): x is Installed => !x.error);
}
function scan(): (Installed | Broken)[] {
  const root = PLUGINS_DIR();
  if (!existsSync(root)) return [];
  return readdirSync(root).filter((n) => !n.startsWith(".") && statSync(join(root, n)).isDirectory()).map((n) => {
    const dir = join(root, n);
    try {
      const manifest = readManifest(dir);
      if (manifest.id !== n) return { dir, error: `its folder is ${n} but its id is ${manifest.id}` };
      return { dir, manifest };
    } catch (e) {
      return { dir, error: (e as Error).message };
    }
  });
}

/** From a folder, or a git address: copied (or cloned) in, never enabled by being installed. */
export function install(from: string, options: { replace?: boolean } = {}): Manifest {
  let source = from.trim();
  let temp: string | null = null;
  if (/^(https?:\/\/|git@|ssh:\/\/)/.test(source) || source.endsWith(".git")) {
    temp = mkdtempSync(join(tmpdir(), "talaris-plugin-"));
    try {
      execFileSync("git", ["clone", "--depth", "1", "--", source, join(temp, "src")], { stdio: "pipe", timeout: 120_000 });
    } catch (e) {
      rmSync(temp, { recursive: true, force: true });
      throw new Conflict(`could not clone it: ${String((e as { stderr?: Buffer }).stderr ?? (e as Error).message).trim().split("\n").pop()}`);
    }
    source = join(temp, "src");
  }
  try {
    source = resolve(source.replace(/^~(?=\/)/, homedir()));
    const m = readManifest(source);
    const dest = join(PLUGINS_DIR(), m.id);
    if (resolve(dest) === source) return m;
    if (existsSync(dest)) {
      if (!options.replace) throw new Conflict(`${m.name} is already installed`);
      stop(m.id);
      rmSync(dest, { recursive: true, force: true });
    }
    cpSync(source, dest, { recursive: true, filter: (p) => !p.split("/").includes(".git") });
    if (kept().enabled[m.id]) start(m.id);
    return m;
  } finally {
    if (temp) rmSync(temp, { recursive: true, force: true });
  }
}

// ------------------------------------------------------------ in a backup

/** Where a plugin keeps what it knows (`TALARIS_PLUGIN_STATE`): Talaris's state folder, under its id. */
export const pluginStateDir = (id: string) => join(STATE_DIR, "plugins", id);
/** More than this of one plugin's state is left out of a backup, and the backup says so. */
const MOST_STATE = 32 << 20;

export interface PluginBackup {
  id: string;
  name: string;
  version: string;
  enabled: boolean;
  /** Its settings but its secrets, which stay in this machine's keyring and are typed again. */
  settings: Record<string, unknown>;
  /** The files its manifest names, relative to its state folder, as base64. */
  state: Record<string, string>;
  /** What could not be carried, said. */
  left?: string;
}

/** Every installed plugin's part of a backup: whether it was on, its settings, the state it declares. */
export function backupPlugins(): PluginBackup[] {
  const k = kept();
  return installed().map(({ manifest: m }) => {
    const root = pluginStateDir(m.id);
    const state: Record<string, string> = {};
    let bytes = 0, left = "";
    const add = (abs: string) => {
      const st = statSync(abs);
      if (st.isDirectory()) { for (const n of readdirSync(abs)) add(join(abs, n)); return; }
      if (!st.isFile()) return;
      if (bytes + st.size > MOST_STATE) { left = `its state is larger than ${MOST_STATE >> 20} MB`; return; }
      bytes += st.size;
      state[relative(root, abs)] = readFileSync(abs).toString("base64");
    };
    for (const s of m.backup.state) {
      const abs = join(root, s);
      if (existsSync(abs)) add(abs);
    }
    return { id: m.id, name: m.name, version: m.version, enabled: k.enabled[m.id] === true, settings: { ...(k.settings[m.id] ?? {}) }, state, ...(left ? { left } : {}) };
  });
}

/**
 * Plugins' parts of a backup, put back: each one's settings and state, and
 * whether it was on — stopped while its files are written, started again if
 * it was. One not installed here has its settings and state waiting for it,
 * found when it is installed. Secrets are never in a backup: they are asked
 * for again.
 */
export function restorePlugins(list: PluginBackup[]): { restored: string[]; waiting: string[]; secrets: string[] } {
  const here = new Map(installed().map((p) => [p.manifest.id, p.manifest]));
  const restored: string[] = [], waiting: string[] = [], secrets: string[] = [];
  const k = kept();
  for (const b of list) {
    if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(b.id)) continue;
    const m = here.get(b.id);
    if (m) stop(b.id);
    k.settings[b.id] = { ...(b.settings ?? {}) };
    k.enabled[b.id] = b.enabled === true;
    const root = pluginStateDir(b.id);
    for (const [rel, data] of Object.entries(b.state ?? {})) {
      const abs = resolve(root, rel);
      if (!abs.startsWith(root + "/")) continue;
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, Buffer.from(data, "base64"));
    }
    if (m) {
      restored.push(m.name);
      const missing = m.settings.filter((s) => s.kind === "secret" && getSecret(secretName(m.id, s.key)) === null).map((s) => s.label);
      if (missing.length) secrets.push(`${m.name}: ${missing.join(", ")}`);
    } else waiting.push(b.name);
  }
  keep(k);
  for (const b of list) if (here.has(b.id) && b.enabled) { try { start(b.id); } catch { /* said by its state */ } }
  return { restored, waiting, secrets };
}

/** Gone: stopped, its folder removed, its settings and secrets forgotten. */
export function uninstall(id: string): void {
  const p = installed().find((x) => x.manifest.id === id);
  if (!p) throw new NotFound(`no plugin ${id}`);
  stop(id);
  rmSync(p.dir, { recursive: true, force: true });
  for (const s of p.manifest.settings) if (s.kind === "secret") forgetSecret(secretName(id, s.key));
  const k = kept();
  delete k.enabled[id];
  delete k.settings[id];
  keep(k);
}

export function enable(id: string, on: boolean): void {
  if (!installed().some((x) => x.manifest.id === id)) throw new NotFound(`no plugin ${id}`);
  const k = kept();
  k.enabled[id] = on;
  keep(k);
  if (on) start(id); else stop(id);
}

// ------------------------------------------------------------ one machine at a time

const me = () => machine();
const first = () => existsSync(join(DATA_DIR, "sync", "first"));
const oneAtATime = (m: Manifest) => Boolean(m.sync?.one);

/**
 * Why it cannot be asked now, said plainly: running on another machine (one at a time) — "Hermes Notes sync runs on
 * XPS 13" — or simply not running here.
 */
export function notRunning(id: string): string {
  const m = installed().find((x) => x.manifest.id === id)?.manifest;
  const name = m?.name ?? id;
  const r = runnerOf(id);
  if (m && oneAtATime(m) && syncing() && r && r.machine !== me().id) return `${name} runs on ${r.name}, not on this machine. To run it here: Settings, Plugins, Run it here.`;
  if (m && oneAtATime(m) && syncing() && kept().handover?.[id]) return `${name} is waiting for what it knows from the machine it ran on.`;
  return `${name} is not running`;
}

/** The machine a one-at-a-time plugin runs on, as the machines agree; null if none has been named yet. */
export function runnerOf(id: string): Runner | null { return kept().runsOn?.[id] ?? null; }

/**
 * Whether it may run here now. Not one at a time, or not syncing: yes. Otherwise only on its machine, and not while
 * it waits for what it knows. With none named, the first machine (the one the others joined) takes it — the one it
 * was running on before there were two.
 */
function runsHere(m: Manifest, claim = true): boolean {
  if (!oneAtATime(m) || !syncing()) return true;
  const k = kept();
  const r = k.runsOn?.[m.id];
  if (!r) {
    if (!first()) return false;
    if (claim) nameRunner(m.id);
    return true;
  }
  return r.machine === me().id && !k.handover?.[m.id];
}

function nameRunner(id: string, waiting = false): void {
  const k = kept();
  k.runsOn = { ...k.runsOn, [id]: { machine: me().id, name: me().name } };
  k.handover = { ...k.handover };
  if (waiting) k.handover[id] = true; else delete k.handover[id];
  keep(k);
  writeRecord({ of: `runner:${id}`, set: { machine: me().id, name: me().name } });
}

/**
 * Run it here, from Settings. The machine it was on stops it and sends what it knows; it starts here when that has
 * come. `now`: started at once, without — for a machine that is away (asleep, off). Things it makes outside have ids
 * worked out from Talaris's, so a second run makes nothing twice.
 */
export function runHere(id: string, now = false): void {
  const m = installed().find((x) => x.manifest.id === id)?.manifest;
  if (!m) throw new NotFound(`no plugin ${id}`);
  const r = runnerOf(id);
  const already = r?.machine === me().id;
  if (!already) nameRunner(id, !now && Boolean(r));
  else if (now) { const k = kept(); k.handover = { ...k.handover }; delete k.handover[id]; keep(k); }
  // At once, without the other machine: from its latest standby copy, where one has come (`leaveStandby`).
  if (now) {
    const files = kept().standby?.[id] ?? {};
    const root = pluginStateDir(id);
    for (const [name, sha] of Object.entries(files)) {
      if (name.includes("..") || name.startsWith("/")) continue;
      const bytes = getBlob(sha);
      if (bytes) { mkdirSync(root, { recursive: true, mode: 0o700 }); writeFileSync(join(root, name), bytes, { mode: 0o600 }); }
    }
  }
  if (kept().enabled[id]) start(id);
}

/** Another machine took it (`runner:<id>`): kept as agreed; here, stopped, and what it knows sent to the new one. */
export function applyRunner(r: Rec): boolean {
  const id = r.of.slice("runner:".length);
  const machineId = typeof r.set?.machine === "string" ? r.set.machine : "";
  if (!machineId) return false;
  const k = kept();
  const was = k.runsOn?.[id];
  k.runsOn = { ...k.runsOn, [id]: { machine: machineId, name: typeof r.set?.name === "string" ? r.set.name : machineId } };
  if (machineId !== me().id && k.handover?.[id]) { k.handover = { ...k.handover }; delete k.handover[id]; }
  keep(k);
  if (machineId === me().id) return true;
  const wasHere = running.has(id) || was?.machine === me().id;
  stop(id);
  if (wasHere) handOver(id, machineId);
  return true;
}

/** What it knows (`[backup] state`), its files kept by hash in the folder's blobs: name → hash. */
function stateFiles(id: string): Record<string, string> {
  const m = installed().find((x) => x.manifest.id === id)?.manifest;
  const root = pluginStateDir(id);
  const files: Record<string, string> = {};
  for (const name of m?.backup.state ?? []) {
    const path = join(root, name);
    if (!existsSync(path) || !statSync(path).isFile()) continue;
    const bytes = readFileSync(path);
    const sha = createHash("sha256").update(bytes).digest("hex");
    putBlob(sha, bytes);
    files[name] = sha;
  }
  return files;
}

/** What it knows, sent to the machine it moved to. */
function handOver(id: string, to: string): void {
  writeRecord({ of: `pstate:${id}`, set: { for: to, files: stateFiles(id) } });
}

/**
 * Now and then, while it runs here, a standby copy of what it knows left for the others: should this machine be
 * away when another takes it (Start now), that one starts from pairings at most an hour old rather than none. Only
 * when it has changed; the copy before it dropped, so the folder keeps one. The log carries a line, the blobs the bytes.
 */
const STANDBY_EVERY_MS = 60 * 60 * 1000;
let standbyTimer: NodeJS.Timeout | null = null;
export function leaveStandby(): void {
  if (!syncing()) return;
  for (const p of installed()) {
    const id = p.manifest.id;
    if (!oneAtATime(p.manifest) || !running.has(id) || runnerOf(id)?.machine !== me().id) continue;
    const k = kept();
    const before = k.standbyOut?.[id] ?? {};
    const files = stateFiles(id);
    if (JSON.stringify(files) === JSON.stringify(before)) continue;
    writeRecord({ of: `pstate:${id}`, set: { standby: true, from: me().id, files } });
    const keep = new Set(Object.values(files));
    for (const sha of Object.values(before)) if (!keep.has(sha)) dropBlob(sha);
    k.standbyOut = { ...k.standbyOut, [id]: files };
    keep_(k);
  }
}
const keep_ = (k: Kept) => keep(k);

/** The hashes a handed-over state names, for the folder to wait on until their bytes have come (sync-folder.ts). */
export function pluginStateBlobs(r: Rec): string[] {
  // A standby copy is only noted, never waited on: its bytes are read when it is used, and may be replaced by then.
  if (r.set?.standby) return [];
  const files = r.set?.files;
  return files && typeof files === "object" ? Object.values(files as Record<string, unknown>).filter((x): x is string => typeof x === "string") : [];
}

/** What it knows, from the machine it was on: written here, and it starts. For another machine: nothing. */
export function applyPluginState(r: Rec): boolean {
  const id = r.of.slice("pstate:".length);
  if (r.set?.standby) {
    // Another machine's standby copy: noted, for Start now here.
    if (r.set.from === me().id) return false;
    const k = kept();
    k.standby = { ...k.standby, [id]: (r.set.files ?? {}) as Record<string, string> };
    keep(k);
    return true;
  }
  if (r.set?.for !== me().id) return false;
  const root = pluginStateDir(id);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  for (const [name, sha] of Object.entries((r.set?.files ?? {}) as Record<string, string>)) {
    if (name.includes("..") || name.startsWith("/")) continue;
    const bytes = getBlob(sha);
    if (bytes) writeFileSync(join(root, name), bytes, { mode: 0o600 });
  }
  const k = kept();
  k.handover = { ...k.handover };
  delete k.handover[id];
  keep(k);
  if (k.enabled[id] && k.runsOn?.[id]?.machine === me().id) start(id);
  return true;
}

// ------------------------------------------------------------ running

const PROTOCOL = "2025-06-18";
const LOG_LINES = 300;
type State = "stopped" | "starting" | "running" | "crashed";

interface McpTool { name: string; description?: string; inputSchema?: Record<string, unknown>; annotations?: Record<string, unknown> }

class Running {
  state: State = "starting";
  error = "";
  child: ChildProcess | null = null;
  tools: McpTool[] = [];
  /** A line the plugin sets about itself ("synced 2 minutes ago"), shown in Settings. */
  status = "";
  /** What it has put to the person to decide (`talaris/decide`): its whole list, as it last said it. */
  decisions: Decision[] = [];
  log: string[] = [];
  startedAt = 0;
  private next = 1;
  private waiting = new Map<number, { ok: (v: unknown) => void; fail: (e: Error) => void }>();
  private restarts = 0;
  private timer: NodeJS.Timeout | null = null;
  private stopping = false;

  constructor(readonly dir: string, readonly manifest: Manifest) {}

  say(line: string): void {
    for (const l of line.split("\n")) if (l.trim()) this.log.push(`${new Date().toISOString().slice(11, 19)} ${l}`);
    if (this.log.length > LOG_LINES) this.log.splice(0, this.log.length - LOG_LINES);
  }

  start(): void {
    this.stopping = false;
    this.state = "starting";
    this.error = "";
    const [cmd, ...args] = this.manifest.command;
    const child = spawn(cmd!, args, {
      cwd: this.dir,
      env: { ...process.env, TALARIS_PLUGIN: this.manifest.id, TALARIS_PLUGIN_DIR: this.dir, TALARIS_PLUGIN_STATE: pluginStateDir(this.manifest.id) },
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.child = child;
    this.startedAt = Date.now();
    child.on("error", (e) => { this.error = e.message; this.say(`could not start: ${e.message}`); });
    createInterface({ input: child.stderr! }).on("line", (l) => this.say(l));
    createInterface({ input: child.stdout! }).on("line", (l) => this.receive(l));
    child.on("exit", (code, signal) => {
      for (const w of this.waiting.values()) w.fail(new Error(`${this.manifest.name} stopped`));
      this.waiting.clear();
      this.child = null;
      this.tools = [];
      if (this.stopping) { this.state = "stopped"; return; }
      this.state = "crashed";
      this.error ||= `stopped by itself (${signal ?? `exit ${code}`})`;
      this.say(this.error);
      // Again, later each time: a second, then two, four… at most five minutes; a while up, and it starts counting again.
      if (Date.now() - this.startedAt > 10 * 60_000) this.restarts = 0;
      const wait = Math.min(1000 * 2 ** this.restarts++, 5 * 60_000);
      this.timer = setTimeout(() => { this.timer = null; if (!this.stopping) this.start(); }, wait);
    });
    void this.handshake();
  }

  private async handshake(): Promise<void> {
    try {
      const init = (await this.request("initialize", {
        protocolVersion: PROTOCOL,
        // Talaris's extension (DESIGN, *The protocol*): what a plugin may ask, said once, up front.
        // Its settings come with the greeting, so the first call has them; changes follow as notifications.
        capabilities: { experimental: { talaris: { version: 1, requests: ["talaris/settings", "talaris/interchange", "talaris/notify", "talaris/status", "talaris/decide", "talaris/restoreLinks"],
          settings: settingsFor(this.manifest) } } },
        clientInfo: { name: "talaris", version: "0.1.0" },
      }, 20_000)) as { serverInfo?: { name?: string } };
      this.notify("notifications/initialized", {});
      await this.refreshTools();
      this.state = "running";
      this.say(`running${init?.serverInfo?.name ? ` (${init.serverInfo.name})` : ""}`);
    } catch (e) {
      this.error = `did not answer as an MCP server: ${(e as Error).message}`;
      this.say(this.error);
      this.child?.kill("SIGTERM");
    }
  }

  async refreshTools(): Promise<void> {
    const got = (await this.request("tools/list", {}, 20_000)) as { tools?: McpTool[] };
    const declared = new Set(this.manifest.tools.map((t) => t.name));
    const offered = got?.tools ?? [];
    // Only what the manifest said it would offer: what is shown before enabling is what is given.
    const undeclared = offered.filter((t) => !declared.has(t.name)).map((t) => t.name);
    if (undeclared.length) this.say(`offers tools its manifest does not name, not passed on: ${undeclared.join(", ")}`);
    this.tools = offered.filter((t) => declared.has(t.name));
  }

  stop(): void {
    this.stopping = true;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    const c = this.child;
    if (!c) { this.state = "stopped"; return; }
    c.stdin?.end();
    c.kill("SIGTERM");
    setTimeout(() => { if (c.exitCode === null && c.signalCode === null) c.kill("SIGKILL"); }, 3000).unref();
  }

  private send(m: unknown): void {
    this.child?.stdin?.write(JSON.stringify(m) + "\n");
  }
  notify(method: string, params: unknown): void {
    this.send({ jsonrpc: "2.0", method, params });
  }
  request(method: string, params: unknown, timeout = 120_000): Promise<unknown> {
    return new Promise((ok, fail) => {
      if (!this.child) { fail(new Error(`${this.manifest.name} is not running`)); return; }
      const id = this.next++;
      const timer = setTimeout(() => { this.waiting.delete(id); fail(new Error(`${this.manifest.name} took too long to answer`)); }, timeout);
      this.waiting.set(id, { ok: (v) => { clearTimeout(timer); ok(v); }, fail: (e) => { clearTimeout(timer); fail(e); } });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }

  private receive(line: string): void {
    if (!line.trim()) return;
    let m: { id?: number | string; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message?: string } };
    try { m = JSON.parse(line); } catch { this.say(`not JSON on its output: ${line.slice(0, 200)}`); return; }
    if (m.method) {
      if (m.id === undefined) {
        // A notification: its tools changed, or a line for its log.
        if (m.method === "notifications/tools/list_changed") void this.refreshTools().catch(() => undefined);
        else if (m.method === "notifications/message") this.say(String((m.params as { data?: unknown })?.data ?? ""));
        return;
      }
      void this.answer(m.id, m.method, m.params ?? {});
      return;
    }
    const w = typeof m.id === "number" ? this.waiting.get(m.id) : undefined;
    if (!w) return;
    this.waiting.delete(m.id as number);
    if (m.error) w.fail(new Error(m.error.message ?? "it answered with an error"));
    else w.ok(m.result);
  }

  /** What a plugin asks of Talaris, within what its manifest says. */
  private async answer(id: number | string, method: string, params: Record<string, unknown>): Promise<void> {
    const reply = (result: unknown) => this.send({ jsonrpc: "2.0", id, result });
    const refuse = (code: number, message: string) => { this.say(`refused ${method}: ${message}`); this.send({ jsonrpc: "2.0", id, error: { code, message } }); };
    try {
      if (method === "ping") return reply({});
      if (method === "talaris/settings") return reply({ settings: settingsFor(this.manifest) });
      if (method === "talaris/status") { this.status = String(params.text ?? "").slice(0, 200); return reply({}); }
      if (method === "talaris/decide") {
        // Its whole list, each time: an item answered or gone simply is not in the next one.
        this.decisions = checkedDecisions(params.items);
        return reply({});
      }
      if (method === "talaris/notify") {
        if (!this.manifest.permissions.notify) return refuse(-32001, "its manifest does not ask to notify");
        notifyDesktop(this.manifest.name, String(params.title ?? this.manifest.name), String(params.body ?? ""));
        return reply({});
      }
      if (method === "talaris/interchange") return reply(interchangeFor(this.manifest, params));
      // Missing linked files put back from copies it handed over first (links.ts) — on things it may change.
      if (method === "talaris/restoreLinks") {
        const id = String(params.entity ?? "");
        let typeId: string | undefined;
        try { typeId = getEntity(id).type; } catch { return refuse(-32000, `no object ${id}`); }
        if (!kindsOfType(typeId).some((k) => this.manifest.permissions.write.includes(k))) return refuse(-32000, "its manifest does not ask to change that kind of thing");
        return reply(restoreLinks(id));
      }
      return refuse(-32601, `Talaris has no ${method}`);
    } catch (e) {
      return refuse(-32000, (e as Error).message);
    }
  }
}

/**
 * Something a plugin puts to the person (DESIGN, *Plugins*: drawn by Talaris,
 * in its own look, from what the plugin describes): a question, the values
 * it is about side by side, and the answers to choose from. Answered in
 * Settings, Plugins; the answer goes back to the plugin as `talaris/decided`.
 */
export interface Decision {
  id: string;
  title: string;
  detail?: string;
  /** What it is about, side by side: a label, and each side's value as words — `text`, writing to compare line by line. */
  fields?: { label: string; here?: string; there?: string; text?: boolean }[];
  /** What the two sides are called, for the columns ("Talaris", "Hermes"). */
  sides?: [string, string];
  /** The answers. One that is `edit` is written by the person (a merge of the two), and its words go back with it. */
  choices: { key: string; label: string; edit?: boolean }[];
  /** Asked where it belongs rather than in Settings: a place a plugin's actions go ("tasks", "people"…). */
  on?: string;
  /** Asked with others like it, under the plugin's words for them: what they are ("eligible collections"), and what to do ("Choose which to sync."). */
  group?: string;
  prompt?: string;
}
/** The most a field's value, or a written answer, may hold: a long note, whole. */
const MOST_TEXT = 200_000;
function checkedDecisions(v: unknown): Decision[] {
  const items = Array.isArray(v) ? v : [];
  return items.slice(0, 500).flatMap((x) => {
    const d = x as Record<string, unknown>;
    if (typeof d.id !== "string" || typeof d.title !== "string" || !Array.isArray(d.choices) || !d.choices.length) return [];
    const words = (w: unknown, text = false) => (w === undefined || w === null ? undefined : String(w).slice(0, text ? MOST_TEXT : 2000));
    return [{
      id: d.id.slice(0, 200), title: d.title.slice(0, 300), ...(typeof d.detail === "string" ? { detail: d.detail.slice(0, 2000) } : {}),
      ...(Array.isArray(d.fields) ? { fields: (d.fields as Record<string, unknown>[]).slice(0, 40).map((f) => ({ label: String(f.label ?? ""), here: words(f.here, f.text === true), there: words(f.there, f.text === true), ...(f.text === true ? { text: true } : {}) })) } : {}),
      ...(Array.isArray(d.sides) && d.sides.length === 2 ? { sides: [String(d.sides[0]), String(d.sides[1])] as [string, string] } : {}),
      choices: (d.choices as Record<string, unknown>[]).slice(0, 12).map((c) => ({ key: String(c.key ?? ""), label: String(c.label ?? c.key ?? ""), ...(c.edit === true ? { edit: true } : {}) })),
      ...(typeof d.on === "string" && LISTS.includes(d.on) ? { on: d.on } : {}),
      ...(typeof d.group === "string" ? { group: d.group.slice(0, 100) } : {}),
      ...(typeof d.prompt === "string" ? { prompt: d.prompt.slice(0, 200) } : {}),
    }];
  });
}

/** An answer, given in Settings: sent to the plugin, which acts on it and says its list again. */
export async function decide(id: string, item: string, choice: string, value?: string, on?: string): Promise<unknown> {
  const r = running.get(id);
  if (!r || r.state !== "running") throw new Conflict(notRunning(id));
  const d = r.decisions.find((x) => x.id === item);
  if (!d) throw new NotFound("that has been decided already, or is no longer asked");
  // Answered from a place (Tasks): only what is asked there.
  if (on !== undefined && d.on !== on) throw new Conflict("that is not asked here");
  const c = d.choices.find((x) => x.key === choice);
  if (!c) throw new Conflict("not one of its answers");
  // Words go back only with an answer that asks for them, and no more than a field may hold.
  if (c.edit && typeof value !== "string") throw new Conflict("that answer is written: send the words");
  if (value !== undefined && (!c.edit || value.length > MOST_TEXT)) throw new Conflict("words go only with a written answer, and no more than 200,000 characters");
  r.decisions = r.decisions.filter((x) => x.id !== item);
  return r.request("talaris/decided", { item, choice, ...(c.edit ? { value } : {}) }, 120_000);
}

const running = new Map<string, Running>();

/*
 * Something in the store changed: each running plugin that reads anything is
 * told (`notifications/talaris/changed`), a moment later and once for a burst,
 * so a sync carries a change at once rather than at its next look. Only that
 * something changed — what changed it asks for, through the binding, under
 * its permissions.
 */
let changedSoon: NodeJS.Timeout | null = null;
onRecord(() => {
  if (changedSoon) return;
  changedSoon = setTimeout(() => {
    changedSoon = null;
    for (const r of running.values()) if (r.state === "running" && r.manifest.permissions.read.length) r.notify("notifications/talaris/changed", {});
  }, 1500);
  changedSoon.unref();
});

function start(id: string): void {
  const p = installed().find((x) => x.manifest.id === id);
  if (!p) throw new NotFound(`no plugin ${id}`);
  stop(id);
  // One at a time: only on its machine, and there only once what it knows has come.
  if (!runsHere(p.manifest)) return;
  const r = new Running(p.dir, p.manifest);
  running.set(id, r);
  r.start();
}

function stop(id: string): void {
  const r = running.get(id);
  if (!r) return;
  r.stop();
  running.delete(id);
}

export function restart(id: string): void {
  if (!kept().enabled[id]) throw new Conflict("it is not enabled");
  start(id);
}

/** At the core's start: every enabled plugin, started. */
export function startPlugins(): void {
  if (!standbyTimer) { standbyTimer = setInterval(() => { try { leaveStandby(); } catch (e) { console.error(`talaris-core: plugin standby: ${(e as Error).message}`); } }, STANDBY_EVERY_MS); standbyTimer.unref(); }
  const k = kept();
  for (const p of installed()) {
    if (!k.enabled[p.manifest.id]) continue;
    try { start(p.manifest.id); } catch (e) { console.error(`talaris-core: plugin ${p.manifest.id}: ${(e as Error).message}`); }
  }
}

export function stopPlugins(): void {
  for (const id of [...running.keys()]) stop(id);
}

// ------------------------------------------------------------ what a plugin may ask

/** The kinds (profiles) a type is, of those a plugin may name. */
const kindsOfType = (typeId: string | undefined) =>
  Object.keys(types().find((t) => t.id === typeId)?.profiles ?? {}).filter((k) => KINDS.includes(k));

/**
 * The interchange binding, for a plugin: reads narrowed to the kinds it may
 * read, writes to the kinds it may change — the same rules and the same
 * store as the binding on the socket, held to the manifest.
 */
function interchangeFor(m: Manifest, p: Record<string, unknown>): unknown {
  const verb = String(p.method ?? "GET").toUpperCase();
  const path = String(p.path ?? "");
  const url = new URL(path, "http://talaris");
  const may = (kinds: string[], typeId: string | undefined) => kindsOfType(typeId).some((k) => kinds.includes(k));
  if (verb === "GET" && url.pathname === "/conformance") return { format: "pkm-interchange/0", ...liveManifest() };
  if (verb === "GET" && url.pathname === "/interchange") {
    if (!m.permissions.read.length) throw new Error("its manifest does not ask to read anything");
    // Collections (Tasks' boards, matrices, smart lists) to a plugin that reads tasks, and asks for them.
    const wantsLists = url.searchParams.get("collections") === "1" && m.permissions.read.includes("task");
    const env = readEnvelope({ since: url.searchParams.get("since") ?? undefined, profile: url.searchParams.get("profile") ?? undefined, q: url.searchParams.get("q") ?? undefined, collections: wantsLists });
    const objects = (env.objects ?? []).filter((o) => may(m.permissions.read, o.type));
    const ids = new Set(objects.map((o) => o.id));
    // Deletions are said by id alone: a follower must hear of them, and an id says nothing else.
    const collections = ((env as { collections?: { members?: { object: string }[] }[] }).collections ?? []).map((c) => ({ ...c, members: (c.members ?? []).filter((x) => ids.has(x.object)) }));
    return { ...env, objects, relations: (env.relations ?? []).filter((r) => ids.has(r.from)), ...(wantsLists ? { collections } : {}) };
  }
  // Files by their hash (*Files*), as base64 inside the request — the one place a plugin's words are JSON.
  const file = /^\/interchange\/files\/([0-9a-f]{64})$/.exec(url.pathname);
  if (file) {
    const sha = file[1]!;
    if (verb === "PUT") {
      if (!m.permissions.write.length) throw new Error("its manifest does not ask to write anything");
      return putInterchangeFile(sha, Buffer.from(String((p.body as { bytes?: string } | undefined)?.bytes ?? ""), "base64"));
    }
    if (verb === "GET" || verb === "HEAD") {
      if (!m.permissions.read.length) throw new Error("its manifest does not ask to read anything");
      const got = getInterchangeFile(sha);
      return got.ok ? { ok: true, ...(verb === "GET" ? { bytes: got.bytes!.toString("base64") } : {}), reports: [] } : got;
    }
  }
  // A collection's members, and a collection made (*Collections and placement*): a plugin that may change tasks.
  const member = /^\/interchange\/collections\/([^/]+)\/members\/([^/]+)$/.exec(url.pathname);
  if (member && (verb === "PUT" || verb === "PATCH" || verb === "DELETE")) {
    if (!m.permissions.write.includes("task")) throw new Error("its manifest does not ask to change tasks, or the collections they are in");
    const object = decodeURIComponent(member[2]!);
    let typeId: string | undefined;
    try { typeId = getEntity(object).type; } catch { return { ok: false, reports: ["member.object-not-found"] }; }
    if (!may(m.permissions.write, typeId)) throw new Error(`its manifest does not ask to change ${kindsOfType(typeId).join(" or ") || "that kind of thing"}`);
    return writeMember(verb, decodeURIComponent(member[1]!), object, (p.body ?? {}) as { region?: string | null });
  }
  const made = /^\/interchange\/collections\/([^/]+)$/.exec(url.pathname);
  if (made && verb === "PUT") {
    if (!m.permissions.write.includes("task")) throw new Error("its manifest does not ask to change tasks, or the collections they are in");
    return makeCollection(decodeURIComponent(made[1]!), (p.body ?? {}) as Record<string, unknown>, { id: m.id, name: m.name });
  }
  // A synced collection's definition, kept in step (interchange.ts, defineCollection).
  const defined = /^\/interchange\/collections\/([^/]+)\/definition$/.exec(url.pathname);
  if (defined && verb === "PUT") {
    if (!m.permissions.write.includes("task")) throw new Error("its manifest does not ask to change tasks, or the collections they are in");
    return defineCollection(decodeURIComponent(defined[1]!), (p.body ?? {}) as Parameters<typeof defineCollection>[1], { id: m.id, name: m.name });
  }
  const object = /^\/interchange\/objects\/([^/]+)$/.exec(url.pathname);
  if (object) {
    const id = decodeURIComponent(object[1]!);
    if (verb === "PUT") {
      const body = (p.body ?? {}) as { type?: string; properties?: Record<string, unknown> };
      if (!may(m.permissions.write, body.type)) throw new Error(`its manifest does not ask to make ${kindsOfType(body.type).join(" or ") || "that kind of thing"}`);
      return createObject(id, body);
    }
    if (verb === "PATCH") {
      let typeId: string | undefined;
      try { typeId = getEntity(id).type; } catch { throw new Error(`no object ${id}`); }
      if (!may(m.permissions.write, typeId)) throw new Error(`its manifest does not ask to change ${kindsOfType(typeId).join(" or ") || "that kind of thing"}`);
      return patchObject(id, (p.body ?? {}) as WritePatch);
    }
  }
  throw new Error(`not a route of the binding: ${verb} ${path}`);
}


// ------------------------------------------------------------ for the routes and Morgan

export interface PluginRow {
  id: string;
  dir: string;
  manifest?: Manifest;
  error?: string;
  enabled: boolean;
  state: State | "disabled" | "elsewhere";
  status: string;
  problem: string;
  tools: McpTool[];
  settings: Record<string, unknown>;
  decisions: Decision[];
  one?: { on: string | null; here: boolean; waiting: boolean };
}

export function listPlugins(): PluginRow[] {
  const k = kept();
  return scan().map((x) => {
    const id = x.manifest?.id ?? x.dir.split("/").pop()!;
    const r = running.get(id);
    return {
      id, dir: x.dir,
      ...(x.manifest ? { manifest: x.manifest } : { error: x.error }),
      enabled: Boolean(k.enabled[id]),
      state: r ? r.state : k.enabled[id] ? (x.manifest && oneAtATime(x.manifest) && syncing() && !runsHere(x.manifest, false) ? "elsewhere" : "stopped") : "disabled",
      // One at a time (docs/SYNC.md): which machine it runs on, whether that is this one, and whether it waits here.
      ...(x.manifest && oneAtATime(x.manifest) && syncing() ? { one: { on: k.runsOn?.[id]?.name ?? null, here: k.runsOn?.[id]?.machine === me().id, waiting: Boolean(k.handover?.[id]) } } : {}),
      status: r?.status ?? "",
      problem: r?.error ?? "",
      tools: r?.tools ?? [],
      settings: x.manifest ? settingsShown(x.manifest) : {},
      decisions: r?.decisions ?? [],
    };
  });
}

export function pluginLog(id: string): string[] {
  return running.get(id)?.log ?? [];
}

/**
 * Every enabled plugin's windows (`[[apps]]`), their addresses filled in
 * from the plugin's settings — only those whose address is whole and a web
 * address: one waiting on a setting is not offered yet. For the surfaces,
 * which make each a window, a launcher entry and a key (webapps.py).
 */
export function pluginApps(): { plugin: string; pluginName: string; id: string; name: string; url: string; key?: string; icon?: string }[] {
  const k = kept();
  return installed().filter((p) => k.enabled[p.manifest.id]).flatMap((p) => {
    const mine = settingsShown(p.manifest);
    return p.manifest.apps.flatMap((a) => {
      let whole = true;
      const url = a.url.replace(/\{([A-Za-z0-9_-]+)\}/g, (_m, key: string) => {
        const v = mine[key];
        if (typeof v !== "string" || !v.trim()) whole = false;
        return typeof v === "string" ? v.trim() : "";
      });
      if (!whole || !/^https?:\/\/\S+$/.test(url)) return [];
      const icon = a.icon ? resolve(p.dir, a.icon) : undefined;
      return [{ plugin: p.manifest.id, pluginName: p.manifest.name, id: a.id, name: a.name, url, ...(a.key ? { key: a.key } : {}),
        ...(icon && icon.startsWith(p.dir + "/") && existsSync(icon) ? { icon } : {}) }];
    });
  });
}

/**
 * The calendars enabled plugins bring (`[calendar]`): for Talaris's calendar
 * and Settings to list beside the real ones. Read only: what is on them is the plugin's.
 */
export function pluginCalendars(): { id: string; name: string; account: string; plugin: string; writable: false; color?: string }[] {
  const k = kept();
  return installed().filter((p) => k.enabled[p.manifest.id] && p.manifest.calendar).flatMap((p) => {
    const c = p.manifest.calendar!;
    const mine = settingsShown(p.manifest);
    if (c.when && mine[c.when] === false) return [];
    const color = c.color ? mine[c.color] : null;
    return [{ id: `plugin:${p.manifest.id}`, name: c.name, account: c.name, plugin: p.manifest.id, writable: false as const,
      ...(typeof color === "string" && color ? { color } : {}) }];
  });
}

/**
 * What is on those calendars between two times, drawn as a calendar's events
 * are: an event of no real calendar (no source of its own) that the plugin
 * linked (`<plugin>:link`), which is how a sync says a copy is its own — but
 * never one of Talaris's own (own-calendar.ts), which is shown on that
 * calendar however many apps a sync has carried it to.
 */
export function pluginCalendarEvents(from: number, to: number): Record<string, unknown>[] {
  const cals = pluginCalendars();
  if (!cals.length) return [];
  const out: Record<string, unknown>[] = [];
  for (const { object: o } of allRecords()) {
    if (o.archived || o.stub || isOwnEvent(o) || !profilesOf(o).includes("event") || ((o["talaris:sources"] as unknown[] | undefined) ?? []).length) continue;
    const cal = cals.find((c) => o.properties[`${c.plugin}:link`]);
    const drawn = cal && drawnEvent(o, cal.id, from, to);
    if (drawn) out.push(drawn);
  }
  return out;
}

/**
 * The buttons plugins offer on one kind of sheet (`[[actions]]`): every
 * running plugin's that are on it — and whose `when` setting, if they name
 * one, is on.
 */
export function pluginActions(kind: string, entity?: string): { plugin: string; pluginName: string; id: string; label: string }[] {
  const k = kindOf(kind);
  // `only`: shown on a thing in that state — asked of the thing, once, if any action wants it.
  const missing = entity ? unbacked().some((u) => u.id === entity && u.missing.length) : false;
  return [...running.values()].filter((r) => r.state === "running").flatMap((r) => {
    const mine = settingsShown(r.manifest);
    return (r.manifest.actions ?? []).filter((a) => a.on.includes(k) && (a.when ?? []).every((w) => mine[w] === true) && (a.only !== "missing-files" || missing))
      .map((a) => ({ plugin: r.manifest.id, pluginName: r.manifest.name, id: a.id, label: a.label }));
  });
}

/**
 * An action pressed: its tool run with what it was pressed on. Answers what
 * the tool said, and how many decisions the plugin is waiting on now, so the
 * button can say "2 to decide" rather than "done".
 */
export async function runAction(id: string, action: string, entity: string | undefined, kind: string): Promise<{ text: string; error: boolean; decisions: number; here: number }> {
  if (!entity && !LISTS.includes(kind)) throw new Conflict("pressed on what?");
  const r = running.get(id);
  if (!r || r.state !== "running") throw new Conflict(notRunning(id));
  const a = (r.manifest.actions ?? []).find((x) => x.id === action);
  if (!a) throw new NotFound(`${r.manifest.name} offers no ${action}`);
  const res = await callPluginTool(id, a.tool, { ...(entity ? { entity } : {}), kind: kindOf(kind) }) as { content?: { type: string; text?: string }[]; isError?: boolean };
  const text = (res?.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("\n").trim();
  const asked = running.get(id)?.decisions ?? [];
  // Those asked in Settings, and those asked right where it was pressed (`on`).
  return { text, error: Boolean(res?.isError), decisions: asked.filter((d) => !d.on).length, here: asked.filter((d) => d.on === kind).length };
}

/** What plugins ask in one place (Tasks, People…), there rather than in Settings: each with whose question it is. */
export function decisionsOn(place: string): (Decision & { plugin: string; pluginName: string })[] {
  return [...running.values()].filter((r) => r.state === "running")
    .flatMap((r) => r.decisions.filter((d) => d.on === place).map((d) => ({ ...d, plugin: r.manifest.id, pluginName: r.manifest.name })));
}

/** Every running plugin's tools, for Talaris's MCP to pass to Morgan. */
export function pluginTools(): { plugin: string; pluginName: string; tool: McpTool }[] {
  return [...running.values()].filter((r) => r.state === "running").flatMap((r) => r.tools.map((tool) => ({ plugin: r.manifest.id, pluginName: r.manifest.name, tool })));
}

export async function callPluginTool(id: string, tool: string, args: Record<string, unknown>): Promise<unknown> {
  const r = running.get(id);
  if (!r || r.state !== "running") throw new Conflict(notRunning(id));
  if (!r.tools.some((t) => t.name === tool)) throw new NotFound(`${r.manifest.name} offers no ${tool}`);
  return r.request("tools/call", { name: tool, arguments: args ?? {} });
}

/** Whether a plugin is installed here: another machine's settings for it wait until it is (sync-folder.ts). */
export function isInstalled(id: string): boolean {
  return installed().some((x) => x.manifest.id === id);
}

/** A plugin's settings as they are here, its secrets only as whether they are set (sync-apply.ts). */
export function settingsOf(id: string): Record<string, unknown> {
  const m = installed().find((x) => x.manifest.id === id)?.manifest;
  return m ? settingsShown(m) : {};
}
