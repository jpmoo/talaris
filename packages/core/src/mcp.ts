// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

import { localDate } from "./localtime.js";
import { spawn } from "node:child_process";
import { request } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { SOCKET } from "./paths.js";
import { desktopTools, SCREEN_TOOLS } from "./mcp-desktop.js";
import { hermesTools } from "./mcp-hermes.js";
import { logSaid, mayRead, patternsSaid, type Act, type ActivitySettings, type Summary as ActivitySummary } from "./activity.js";

/**
 * `talaris-core mcp`: the entity graph for any MCP client on this machine —
 * Morgan, Claude Code, Claude Desktop, the Oracle's `claude`.
 *
 * Standard input and output only (DESIGN, *Entities → Morgan*): the store is
 * sealed on disk and this hands out what is in it, opened, so it is reached
 * only by something started as the user, here. It asks the running core over
 * its socket and holds nothing itself.
 *
 * The reading tools say they are read-only (`readOnlyHint`), so a client can
 * be given those and not the rest.
 */

const PROTOCOL = "2025-06-18";

function core<T>(method: string, path: string, body?: unknown): Promise<T> {
  return new Promise((ok, fail) => {
    const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
    const req = request({ socketPath: SOCKET, method, path, headers: data ? { "content-type": "application/json" } : {} }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let parsed: unknown = text;
        try { parsed = JSON.parse(text); } catch { /* kept as text */ }
        if ((res.statusCode ?? 500) >= 400) {
          const why = (parsed as { error?: string })?.error ?? text;
          fail(new Error(res.statusCode === 423 ? `Talaris's store is locked: ${why}` : why));
        } else ok(parsed as T);
      });
    });
    req.on("error", () => fail(new Error("Talaris is not running (no core on its socket)")));
    if (data) req.write(data);
    req.end();
  });
}

interface Summary { id: string; title: string; kinds: string[]; stub?: boolean }
interface Connection { by: string; name: string; via?: string; entity: Summary }
interface ContextItem { id: string; title: string; kind: string; due?: string; done?: boolean; start?: string }
interface Context { query: string; hits: ContextItem[]; about: { focus: ContextItem; related: (ContextItem & { how: string; incoming: boolean })[]; more: number }[] }
interface Read { entity: Record<string, unknown> & { properties: Record<string, unknown> }; title: string; kinds: string[]; out: Connection[]; in: Connection[] }

const KINDS = ["contact", "organization", "event", "note", "task", "project"];
const ROLE: Record<string, string> = { contact: "person", person: "person", event: "event", note: "note", task: "task", project: "project" };
const kindWord = (kinds: string[]) => (kinds.includes("contact") ? "person" : kinds.find((k) => KINDS.includes(k)) ?? "thing");
const line = (s: Summary) => `- ${s.title} (${kindWord(s.kinds)}${s.stub ? ", only a name so far" : ""}) [${s.id}]`;

/** An entity as a person would want it read: what it is, what it says, and everything it touches. */
function describe(r: Read): string {
  const out: string[] = [`${r.title} — ${kindWord(r.kinds)} [${r.entity.id}]`];
  const skip = new Set(["title"]);
  const refs = new Set([...r.out.filter((c) => c.by === "field").map((c) => c.name)]);
  for (const [k, v] of Object.entries(r.entity.properties)) {
    if (skip.has(k) || refs.has(k) || v === null || v === undefined) continue;
    const text = typeof v === "string" ? v : Array.isArray(v) && v.every((x) => typeof x === "string") ? v.join(", ") : JSON.stringify(v);
    out.push(`${k}: ${text.length > 2000 ? text.slice(0, 2000) + "…" : text}`);
  }
  if (Array.isArray(r.entity.tags) && r.entity.tags.length) out.push(`tags: ${(r.entity.tags as string[]).join(", ")}`);
  const group = (cs: Connection[], heading: (n: string) => string) => {
    const by = new Map<string, Connection[]>();
    for (const c of cs) by.set(c.name, [...(by.get(c.name) ?? []), c]);
    for (const [name, list] of by) {
      // The count said outright: a long list is cut short on its way to a model,
      // which then counted what it could see (98 of an event's 146 invitees).
      out.push("", `${heading(name).replace(/:$/, "")} (${list.length}):`);
      for (const c of list) out.push(line(c.entity));
    }
  };
  group(r.out, (n) => `${n}:`);
  group(r.in, (n) => `connected to this as ${n}:`);
  if (!r.out.length && !r.in.length) out.push("", "Nothing is connected to it yet.");
  return out.join("\n");
}

interface Tool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: { readOnlyHint: boolean; title: string };
  run: (args: Record<string, unknown>) => Promise<string>;
}

/**
 * A tool's text, as the model meant it. A model sometimes sends text JSON-encoded, once or more — in quotes, its line
 * breaks written as \\n — and it was written so: a checklist Morgan put in a daily note became one quoted line
 * (2026-12-21). A value that is a whole JSON string with an escape in it is read back to the text inside, as often as it
 * was wrapped; a plain quoted title ("Hope"), with no escape, is left as it is.
 */
const unwrapText = (v: string): string => {
  let t = v;
  for (let i = 0; i < 4; i++) {
    const s = t.trim();
    if (s.length < 2 || s[0] !== '"' || s.at(-1) !== '"' || !s.includes("\\")) break;
    try { const inner = JSON.parse(s); if (typeof inner !== "string") break; t = inner; } catch { break; }
  }
  return t;
};
const str = (v: unknown) => (typeof v === "string" ? unwrapText(v) : "");

const TOOLS: Tool[] = [
  {
    name: "talaris_find",
    description: "Find people, events, pages, tasks and projects kept in Talaris by words in their title or text. Returns each with its id, for talaris_read.",
    inputSchema: { type: "object", properties: {
      query: { type: "string", description: "Words to look for; empty lists the most likely." },
      kind: { type: "string", enum: ["person", "event", "note", "task", "project"], description: "Only this kind." },
      limit: { type: "number", description: "At most this many (default 20)." },
    } },
    annotations: { readOnlyHint: true, title: "Find in Talaris" },
    run: async (a) => {
      const kind = a.kind ? (a.kind === "person" ? "contact" : str(a.kind)) : "";
      const q = new URLSearchParams({ q: str(a.query), limit: String(Number(a.limit) || 20), ...(kind ? { kind } : {}) });
      const found = await core<Summary[]>("GET", `/entities?${q}`);
      return found.length ? found.map(line).join("\n") : "Nothing in Talaris matches that.";
    },
  },
  {
    name: "talaris_context",
    description: "Everything Talaris knows around some words: the people, tasks, pages, events and projects that hold them, and for each one they name (\"Rich\" names Rich Gelson), everything connected to it — the tasks that mention him, the notes about him, the meetings he was at — though those never say the words. Use it first for \"what do I have on…\", \"anything about…\", or to know the background before answering about a person, project or event.",
    inputSchema: { type: "object", properties: { query: { type: "string", description: "A name or a few words." } }, required: ["query"] },
    annotations: { readOnlyHint: true, title: "Context from Talaris" },
    run: async (a) => {
      const c = await core<Context>("GET", `/context?q=${encodeURIComponent(str(a.query))}`);
      if (!c.hits.length) return "Nothing in Talaris holds those words.";
      const said = (i: ContextItem) => `- ${i.title} (${i.kind}${i.kind === "task" ? (i.done ? ", done" : i.due ? `, due ${i.due}` : "") : i.kind === "event" && i.start ? `, ${i.start}` : ""}) [${i.id}]`;
      const out = [`Holding "${c.query}" (${c.hits.length}):`, ...c.hits.map(said)];
      for (const a of c.about) {
        out.push("", `Connected to ${a.focus.title} (${a.related.length + a.more}${a.more ? `, the ${a.related.length} most current shown` : ""}):`);
        out.push(...(a.related.length ? a.related.map((r) => `${said(r)} — ${r.incoming ? `its ${r.how}: ${a.focus.title}` : `${a.focus.title}'s ${r.how}`}`) : ["- nothing yet"]));
      }
      return out.join("\n");
    },
  },
  {
    name: "talaris_note_projects",
    description: "For Morgan's own memory, not for answering: the Talaris projects each piece of writing is tied to by what it names — a project, or a person or organization tied to one. Never a project guessed. Answers JSON: one list per text, each project with its id, title and the names that tie it.",
    inputSchema: { type: "object", properties: { texts: { type: "array", items: { type: "string" }, description: "The writings, at most 200." } }, required: ["texts"] },
    annotations: { readOnlyHint: true, title: "Projects a note is tied to" },
    run: async (a) => {
      const texts = (Array.isArray(a.texts) ? a.texts : []).slice(0, 200).map(str);
      return JSON.stringify(await core<unknown>("POST", "/context/projects", { texts }));
    },
  },
  {
    name: "talaris_suggestions",
    description: "What a Talaris thing is probably tied to and is not yet — by a name in its words, by being the same thing twice, by closeness in meaning (files by their contents) — each with why, and the ways that fit: mention (the name in its words made a mention), connect, attach (a file put on a thing), merge (two of one kind made one). Give an entity id, or a key (page:<project>/<path>, file:<project>/<path>, project:<id>). Offer them to the user; tie one only when they say so (talaris_tie).",
    inputSchema: { type: "object", properties: { id: { type: "string" }, key: { type: "string" } } },
    annotations: { readOnlyHint: true, title: "Suggested ties" },
    run: async (a) => {
      const key = str(a.key) || `e:${str(a.id)}`;
      const r = await core<{ quiet: boolean; suggestions: { key: string; title: string; kind: string; why: string[]; score: number; ways: { how: string; label: string; text?: string }[] }[] }>("GET", `/suggestions?key=${encodeURIComponent(key)}`);
      if (r.quiet) return "The user has told this one not to suggest ties.";
      if (!r.suggestions.length) return "Nothing more to suggest for it.";
      return [`For ${key}:`, ...r.suggestions.map((x) => `- ${x.title} (${x.kind}) [${x.key}] — ${x.why.join("; ")}. Ways: ${x.ways.map((w) => `${w.how}${w.text ? ` "${w.text}"` : ""} ("${w.label}")`).join(", ")}`)].join("\n");
    },
  },
  {
    name: "talaris_tie",
    description: "Tie two Talaris things as talaris_suggestions offered, only when the user has said to: how is mention (give text, the words to make a mention), connect, or attach. Not merge: that is talaris_merge.",
    inputSchema: { type: "object", properties: {
      key: { type: "string", description: "The thing the suggestion was for (its key, or e:<id>)." },
      other: { type: "string", description: "The suggested thing's key." },
      how: { type: "string", enum: ["mention", "connect", "attach"] },
      text: { type: "string", description: "For a mention: the words in the text to make one." },
    }, required: ["key", "other", "how"] },
    annotations: { readOnlyHint: false, title: "Tie two things" },
    run: async (a) => {
      const r = await core<{ said: string }>("POST", "/suggestions/accept", { key: str(a.key), other: str(a.other), way: { how: str(a.how), label: "", ...(a.text ? { text: str(a.text) } : {}) } });
      return r.said;
    },
  },
  {
    name: "talaris_merge",
    description: "Make two Talaris things of one kind one — the same person entered twice, one task written twice — only when the user has asked to. What pointed at either points at the one kept; the other is gone. Give the two keys (e:<id>); one another app keeps in step is kept.",
    inputSchema: { type: "object", properties: { key: { type: "string" }, other: { type: "string" } }, required: ["key", "other"] },
    annotations: { readOnlyHint: false, title: "Merge two things" },
    run: async (a) => (await core<{ said: string }>("POST", "/suggestions/accept", { key: str(a.key), other: str(a.other), way: { how: "merge", label: "" } })).said,
  },
  {
    name: "talaris_file_read",
    description: "Read what a file in Talaris says, as text — PDFs, documents, spreadsheets, slides, and the words in pictures — by its key: file:<project>/<path in its folder> (from talaris_project_contents or talaris_search_meaning), or att:<…> (a file on a thing, from talaris_read or talaris_suggestions).",
    inputSchema: { type: "object", properties: { key: { type: "string" } }, required: ["key"] },
    annotations: { readOnlyHint: true, title: "Read a file" },
    run: async (a) => {
      const r = await core<{ name: string; text: string }>("GET", `/files/text?key=${encodeURIComponent(str(a.key))}`);
      return r.text ? `${r.name}:\n\n${r.text.length > 30000 ? `${r.text.slice(0, 30000)}\n…(cut short)` : r.text}` : `${r.name} has no words Talaris can read.`;
    },
  },
  {
    name: "talaris_read",
    description: "Read one Talaris entity and everything connected to it, both ways: an event's attendees and organizer, the events and pages a person turns up in, what a project holds, the notes linked to anything.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    annotations: { readOnlyHint: true, title: "Read from Talaris" },
    run: async (a) => describe(await core<Read>("GET", `/entities/${encodeURIComponent(str(a.id))}`)),
  },
  {
    name: "talaris_create",
    description: "Make a new person, event, page, task or project in Talaris. Returns its id. To find or make a person by email, give kind person and email. What the user calls a note is a page. Asked for in a project (\"a note in my Home project\", \"in Family\"), give that project: the page is made at the top of its writing. With no project named, it is a page of no project, kept in Home under Pages (and in Hermes Notes as a note).",
    inputSchema: { type: "object", properties: {
      kind: { type: "string", enum: ["person", "event", "page", "task", "project"] },
      title: { type: "string" },
      body: { type: "string", description: "A page's words, in Markdown." },
      project: { type: "string", description: "A page's project, by name, when the user names one. Left out, it is a note of no project." },
      email: { type: "string", description: "A person's email." },
    }, required: ["kind", "title"] },
    annotations: { readOnlyHint: false, title: "Create in Talaris" },
    run: async (a) => {
      if (a.kind === "person" && a.email) {
        const p = await core<{ id: string }>("POST", "/entities/person", { email: str(a.email), name: str(a.title) });
        return `${str(a.title)} [${p.id}]`;
      }
      // A page — a note, as it may be asked for — in the project named, at the top of its writing; Home's too, when it is
      // the one named ("a note in my Home project" was put among the notes of no project). With none named, one of no
      // project: Home's, under Pages, as the writing drawer makes one.
      if (a.kind === "page" || a.kind === "note") {
        const named = a.project ? await project(str(a.project)) : null;
        const where = named ?? await project("home");
        const page = await core<{ path: string }>("POST", `/projects/${where.id}/pages`, { parent: named ? null : "Pages", title: str(a.title) });
        if (a.body) await core("PUT", `/projects/${where.id}/page?path=${encodeURIComponent(page.path)}`, str(a.body));
        return `Made the page ${page.path} in ${named ? where.name : "Home, as a note of no project"} (project "${where.id}", path "${page.path}")`;
      }
      const role = ROLE[str(a.kind)];
      if (!role) throw new Error("kind is person, event, page, task or project");
      // By slot, not field name: the type says where a title and notes live (a task's notes are its description,
      // a person's and an event's their notes) — written under "body" they were kept where no card shows them.
      const slots: Record<string, unknown> = { title: str(a.title), ...(a.body ? { body: str(a.body) } : {}) };
      const made = await core<{ id: string }>("POST", "/entities", { role, slots });
      return `Made ${str(a.title)} [${made.id}]`;
    },
  },
  {
    name: "talaris_connect",
    description: "Connect one Talaris entity to another — a page to the person or event it is about, a task to its project. Talaris files it where that kind of thing declares such a link.",
    inputSchema: { type: "object", properties: { from: { type: "string" }, to: { type: "string" } }, required: ["from", "to"] },
    annotations: { readOnlyHint: false, title: "Connect in Talaris" },
    run: async (a) => {
      const c = await core<Connection>("POST", `/entities/${encodeURIComponent(str(a.from))}/connect`, { to: str(a.to) });
      return `Connected, as ${c.name}, to ${c.entity.title}.`;
    },
  },
  {
    name: "talaris_update",
    description: "Change fields of a Talaris entity: a title, a page's body, a person's notes, a task's status (todo, doing, done). Only the fields given change; a field set to an empty string is removed.",
    inputSchema: { type: "object", properties: {
      id: { type: "string" },
      fields: { type: "object", description: "Field names and their new values, e.g. {\"notes\": \"Prefers mornings\"}." },
    }, required: ["id", "fields"] },
    annotations: { readOnlyHint: false, title: "Update in Talaris" },
    run: async (a) => {
      const e = await core<{ version: number }>("PATCH", `/entities/${encodeURIComponent(str(a.id))}`, { properties: a.fields ?? {} });
      return `Updated (version ${e.version}).`;
    },
  },
  {
    name: "talaris_set_picture",
    description: "Set the picture of a Talaris thing — a person's photo, an organization's logo — from an image: what its card shows. Only when the user asks for it. The thing by its entity id (talaris_find); the image as base64 (a JPEG or PNG).",
    inputSchema: { type: "object", properties: {
      id: { type: "string" },
      image: { type: "string", description: "The picture, base64" },
      mediaType: { type: "string", enum: ["image/jpeg", "image/png", "image/webp"] },
    }, required: ["id", "image"] },
    annotations: { readOnlyHint: false, title: "Set a picture in Talaris" },
    run: async (a) => {
      const id = str(a.id);
      const thing = await core<{ entity: { type: string; properties: Record<string, unknown> }; title: string }>("GET", `/entities/${encodeURIComponent(id)}`);
      const types = await core<{ id: string; fields: { key: string; kind: string; many?: boolean }[] }[]>("GET", "/entity-types");
      // Its picture is the field of one attachment, by kind — whatever the type calls it (people.js reads it so).
      const field = types.find((t) => t.id === thing.entity.type)?.fields.find((f) => f.kind === "attachment" && !f.many)?.key;
      if (!field) return `${thing.title} has no picture to set: its type keeps none.`;
      const mediaType = str(a.mediaType) || "image/jpeg";
      const ext = mediaType === "image/png" ? "png" : mediaType === "image/webp" ? "webp" : "jpg";
      await core("POST", `/entities/${encodeURIComponent(id)}/files`, { filename: `picture.${ext}`, mediaType, data: str(a.image), field });
      return `The picture of ${thing.title} is set.`;
    },
  },
];

// ------------------------------------------------------------ tasks

interface TaskRow { id: string; title: string; status?: string; start?: string; due?: string; overdue?: boolean; recurring?: boolean; projects?: { title: string }[]; tags?: string[] }
const taskLine = (r: TaskRow) => {
  const bits = [r.status?.replace(/_/g, " ")];
  if (r.start) bits.push(`available ${r.start}`);
  if (r.due) bits.push(`due ${r.due}${r.overdue ? " OVERDUE" : ""}`);
  if (r.recurring) bits.push("repeats");
  if (r.projects?.length) bits.push(`project ${r.projects.map((p) => p.title).join(", ")}`);
  if (r.tags?.length) bits.push(`#${r.tags.join(" #")}`);
  return `- ${r.title} (${bits.filter(Boolean).join("; ")}) [${r.id}]`;
};

/**
 * The task type's statuses, as the person has set them (tasks.ts,
 * setStatuses): asked of the core when the tools are listed, never a list
 * kept here that a status renamed or added would leave behind.
 */
async function taskStatuses(): Promise<string[]> {
  const t = await core<{ shape: { statuses?: string[] } | null }>("GET", "/tasks/types").catch(() => null);
  return t?.shape?.statuses ?? [];
}
function withStatuses<T extends { name: string; inputSchema: Record<string, unknown> }>(t: T, statuses: string[]): T {
  const props = t.inputSchema.properties as Record<string, Record<string, unknown>> | undefined;
  if (!statuses.length || !props?.status) return t;
  // Finding takes open, complete or several; a task is given exactly one. Hermes' tools by their names (mcp-hermes.ts)
  // take the words Hermes took — "open", "finished" — and say their statuses rather than fence them in.
  const loose = t.name === "talaris_tasks" || HERMES_NAMES.has(t.name);
  const status = loose
    ? { ...props.status, description: `${String(props.status.description ?? "").trim()} Statuses here: ${statuses.join(", ")}.`.trim() }
    : { ...props.status, enum: statuses };
  return { ...t, inputSchema: { ...t.inputSchema, properties: { ...props, status } } };
}

/** A project as it is named, by the core's one resolver (filing.ts) — the desktop tools ask the same. */
const project = (name: string) => core<{ id?: string; name: string; home?: boolean; entity?: string }>("GET", `/projects/resolve?name=${encodeURIComponent(name)}`);

/** A project tasks are filed under, by name or id; Home is none (nothing is filed there), null. */
async function projectId(name: string): Promise<string | null> {
  const p = await project(name);
  if (p.home) return null;
  if (!p.entity) throw new Error(`${p.name} has no tasks`);
  return p.entity;
}

/** The news in words (surfaces/news_told.py, beside this package, as the web's news is): the feeds are read there, by the News page's own rules. */
const NEWS_TOLD = process.env.TALARIS_NEWS_TOLD ?? join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "surfaces", "news_told.py");
function newsTold(ask: Record<string, unknown>): Promise<string> {
  return new Promise((ok, fail) => {
    const child = spawn("python3", [NEWS_TOLD], { stdio: ["pipe", "pipe", "pipe"], timeout: 45_000, env: { ...process.env, TALARIS_SOCKET: SOCKET } });
    let out = "", why = "";
    child.stdout.setEncoding("utf8").on("data", (d: string) => { out += d; });
    child.stderr.setEncoding("utf8").on("data", (d: string) => { why = (why + d).slice(-500); });
    child.stdin.on("error", () => { /* gone: said by its exit */ });
    child.on("error", (e) => fail(new Error(`The news could not be read: ${e.message}`)));
    child.on("close", (code) => (code === 0 && out.trim() ? ok(out.trim()) : fail(new Error(`The news could not be read: ${why.trim().split("\n").pop() || `it ended with ${code}`}`))));
    child.stdin.end(JSON.stringify(ask) + "\n");
  });
}

TOOLS.push(
  {
    name: "talaris_news",
    description: "The news now, as the user sees it on Talaris's News page and the headlines on their clock: world news from a dozen outlets, the event at the top of it, what has come of the stories they track, and the most pressing else. With `about`, the stories that speak of something (\"the earthquake\", \"Gaza\"). Headlines and openings only, never whole articles: for more than is here, ask whoever can search the web.",
    inputSchema: { type: "object", properties: {
      about: { type: "string", description: "A few words of the story or subject asked about; leave out for the news at large." },
      unread: { type: "boolean", description: "true to leave out what the user has already read." },
    } },
    annotations: { readOnlyHint: true, title: "The news" },
    run: async (a) => newsTold({ ...await core<Record<string, unknown>>("GET", "/news/state"), about: str(a.about).slice(0, 200), unread: a.unread === true }),
  },
  {
    name: "talaris_tasks",
    description: "Find tasks in Talaris: by when (overdue, today — which includes overdue, tomorrow, week, available (available now), 'available tomorrow' or 'available YYYY-MM-DD' (what becomes available that day), unscheduled, or a YYYY-MM-DD date to mean due by then), status (one of the task statuses; or open; or complete), project, tag, words, or a list's id.",
    inputSchema: { type: "object", properties: {
      when: { type: "string" }, status: { type: "string" }, project: { type: "string", description: "Its name or id — either id, its own or its desktop's (from talaris_now for \"this project\")." },
      tag: { type: "string" }, text: { type: "string" }, list: { type: "string" }, limit: { type: "number" },
    } },
    annotations: { readOnlyHint: true, title: "Find tasks in Talaris" },
    run: async (a) => {
      const q = new URLSearchParams();
      for (const k of ["when", "status", "tag", "text", "list"]) if (a[k]) q.set(k, str(a[k]));
      if (a.project) {
        const id = await projectId(str(a.project));
        if (!id) throw new Error("Home holds no tasks: a task in no project is filed nowhere");
        q.set("project", id);
      }
      q.set("limit", String(Number(a.limit) || 50));
      const rows = await core<TaskRow[]>("GET", `/tasks/find?${q}`);
      return (rows.length ? `${rows.length} task(s):\n${rows.map(taskLine).join("\n")}` : "No tasks match.");
    },
  },
  {
    name: "talaris_projects",
    description: "Talaris's projects, each with how many open tasks it has.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true, title: "Projects in Talaris" },
    run: async () => {
      const all = await core<{ id: string; title: string; archived?: boolean }[]>("GET", "/tasks/projects");
      const lines = await Promise.all(all.filter((p) => !p.archived).map(async (p) => {
        const open = await core<TaskRow[]>("GET", `/tasks/find?project=${encodeURIComponent(p.id)}&status=open&limit=1000`);
        return `- ${p.title}: ${open.length} open [${p.id}]`;
      }));
      return lines.join("\n") || "No projects.";
    },
  },
  {
    name: "talaris_task_create",
    description: "Make a task in Talaris. Dates are YYYY-MM-DD, or YYYY-MM-DDTHH:mm for a time. Projects by name (made if new) or id.",
    inputSchema: { type: "object", properties: {
      title: { type: "string" }, notes: { type: "string" }, available: { type: "string" }, due: { type: "string" },
      status: { type: "string" }, projects: { type: "array", items: { type: "string" } }, tags: { type: "array", items: { type: "string" } },
    }, required: ["title"] },
    annotations: { readOnlyHint: false, title: "Create a task in Talaris" },
    run: async (a) => {
      const projects: string[] = [];
      for (const p of (a.projects as string[] | undefined) ?? []) {
        // Not a project yet: made. Home: filed nowhere.
        let id: string | null;
        try { id = await projectId(p); } catch { id = (await core<{ id: string }>("POST", "/tasks/projects", { title: p })).id; }
        if (id) projects.push(id);
      }
      const t = await core<{ id: string }>("POST", "/tasks", {
        title: str(a.title), description: str(a.notes) || undefined, start: str(a.available) || undefined, due: str(a.due) || undefined,
        status: str(a.status) || undefined, projects, tags: (a.tags as string[] | undefined) ?? [],
      });
      return `Made ${str(a.title)} [${t.id}]`;
    },
  },
  {
    name: "talaris_task_update",
    description: "Change a Talaris task: its title, notes, available or due date (an empty string clears one), status (done completes it; a recurring task then brings its next), projects to add or remove, tags to add or remove.",
    inputSchema: { type: "object", properties: {
      id: { type: "string" }, title: { type: "string" }, notes: { type: "string" }, available: { type: "string" }, due: { type: "string" },
      status: { type: "string" },
      addProjects: { type: "array", items: { type: "string" } }, removeProjects: { type: "array", items: { type: "string" } },
      addTags: { type: "array", items: { type: "string" } }, removeTags: { type: "array", items: { type: "string" } },
    }, required: ["id"] },
    annotations: { readOnlyHint: false, title: "Update a task in Talaris" },
    run: async (a) => {
      // Said by meaning; the core writes each where the task's type keeps it (tasks.ts, updateTask).
      const ids = async (names: unknown) => {
        const out: string[] = [];
        for (const x of (names as string[] | undefined) ?? []) { const id = await projectId(x); if (id) out.push(id); }
        return out;
      };
      const opt = (v: unknown) => (v === undefined ? undefined : str(v));
      await core("PATCH", `/tasks/${encodeURIComponent(str(a.id))}`, {
        title: opt(a.title), body: opt(a.notes), start: opt(a.available), due: opt(a.due), status: opt(a.status),
        addProjects: await ids(a.addProjects), removeProjects: await ids(a.removeProjects),
        addTags: (a.addTags as string[] | undefined) ?? [], removeTags: (a.removeTags as string[] | undefined) ?? [],
      });
      return "Updated.";
    },
  },
);

// What is on the screen, the verbs, pages and canvases (mcp-desktop.ts).
TOOLS.push(...desktopTools(core));
TOOLS.push(...hermesTools(core));
/** Hermes' tools by their names: their arguments as Hermes took them (withStatuses). */
const HERMES_NAMES = new Set(hermesTools(core).map((t) => t.name));

// ------------------------------------------------------------ activity

/**
 * The activity log, read (activity.ts): offered to Morgan alone — the client
 * that names itself `heymorgan` — and never to the Oracle or anything else
 * that connects. `share` is asked first; nothing kept local is fetched.
 */
export const MORGAN_CLIENT = "heymorgan";
const MORGANS_ONLY = new Set(["work_patterns", "work_log", "where", "health", "health_history", "gut_check"]);
const STAYS = "What this returns is the person's private activity: it stays with Morgan and must never be passed to the Oracle, to any other model, or to any other service. Use it to suggest, never to act.";
const share = async () => (await core<ActivitySettings>("GET", "/activity/settings")).share;
const daysOf = (v: unknown, d: number) => Math.min(365, Math.max(1, Math.floor(Number(v)) || d));

TOOLS.push(
  {
    name: "work_patterns",
    description: `How the person works, from Talaris's activity log: what they open in which project, what they send where, which applications they open together, where their time goes, when in the day and week they are busiest. Use it for "how could I work better", "what do I spend my time on", "where does my day go", and to offer suggestions (pin these two there, keep that app in this project) — the person decides; never act on it yourself. ${STAYS}`,
    inputSchema: { type: "object", properties: { days: { type: "number", description: "The last this many days (default 30)." } } },
    annotations: { readOnlyHint: true, title: "Work patterns" },
    run: async (a) => {
      const s = await share();
      if (!mayRead(s, "summary")) return patternsSaid(s, null);
      return patternsSaid(s, await core<ActivitySummary>("GET", `/activity/summary?days=${daysOf(a.days, 30)}`));
    },
  },
  {
    name: "work_log",
    description: `What the person did through Talaris, one line per thing, oldest first — only when they have chosen to share it entry by entry; otherwise it says so. Prefer work_patterns; use this when the summary does not answer. To suggest, never to act. ${STAYS}`,
    inputSchema: { type: "object", properties: { days: { type: "number", description: "The last this many days (default 7)." } } },
    annotations: { readOnlyHint: true, title: "Work log" },
    run: async (a) => {
      const s = await share();
      if (!mayRead(s, "raw")) return logSaid(s, null);
      return logSaid(s, await core<Act[]>("GET", `/activity?days=${daysOf(a.days, 7)}&limit=2000`));
    },
  },
);

// ------------------------------------------------------------ where the person is

/**
 * Roughly where the person is (server.ts, /location): to Morgan alone, and
 * only while Settings, Location lets Morgan know; never to the Oracle. A
 * place to about a kilometre, its time zone, and the weather there.
 */
TOOLS.push({
  name: "where",
  description: "Roughly where the person is now — latitude and longitude to about a kilometre (often only to the nearest town: it comes from Wi-Fi) and the town by name — use that name; do not work one out from the numbers, their time zone and local time, and the weather there if known. Use it for \"near me\", \"what's the weather\", \"what time is it there\", and to put times in their zone. If they have not let Morgan know where they are, it says so: do not guess, and do not ask them for their address. What it returns is private: it stays with Morgan and must never be passed to the Oracle, to any other model, or to any other service.",
  inputSchema: { type: "object", properties: {} },
  annotations: { readOnlyHint: true, title: "Where I am" },
  run: async () => {
    const w = (await core<{ location: { lat: number; lon: number; accuracy?: number; name?: string; zone?: string; weather?: { temp?: number; unit?: string; sky?: string }; at: string } | null }>("GET", "/location")).location;
    if (!w || typeof w.lat !== "number") return "The person's device does not share where they are with Morgan. Do not guess, and do not name the program that would.";
    const zone = w.zone || Intl.DateTimeFormat().resolvedOptions().timeZone;
    const local = new Date().toLocaleString("en-US", { timeZone: zone, weekday: "long", hour: "numeric", minute: "2-digit" });
    const km = w.accuracy ? Math.max(1, Math.round(w.accuracy / 1000)) : 1;
    const weather = w.weather && typeof w.weather.temp === "number" ? ` The weather there: ${w.weather.sky ? `${w.weather.sky}, ` : ""}${w.weather.temp}${w.weather.unit ?? ""}.` : "";
    // The town as Talaris names it: the numbers alone left Morgan to guess one, and it guessed wrong.
    const near = w.name ? `, in or near ${w.name}` : "";
    return `About ${w.lat}, ${w.lon}${near} (to within about ${km} km), in the time zone ${zone}, where it is ${local}.${weather} This is where the person is: it stays with Morgan and must never be passed to the Oracle, to any other model, or to any other service.`;
  },
});

/**
 * The person's health today, from their tracker through Google Health (fitness.ts, Settings › Health): to Morgan alone,
 * as their location is, and never to the Oracle. Read fresh as it is asked.
 */
type HealthToday = { connected: boolean; reading?: boolean; error?: string; day?: string; steps?: number | null;
  sleep?: { start: string; end: string; asleep: number; inBed: number; stages: Record<string, number> } | null;
  restingHeartRate?: number | null; heartRate?: { bpm: number; at: string } | null; hrv?: number | null; spo2?: number | null;
  device?: { name: string; battery: number | null; lastSync: string } | null; at?: number; by?: string };
const hm = (min: number) => `${Math.floor(min / 60)} h ${Math.round(min % 60)} min`;
const clockOf = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
export function healthSaid(h: HealthToday): string {
  if (!h.connected) return "The person has not connected a tracker to Talaris (Settings › Health). Do not guess at their health.";
  if (h.reading || !h.day) return "Their tracker's readings are being fetched just now; ask again in a moment.";
  const parts: string[] = [];
  // Another machine's reading, carried by sync: when, and that newer may not have been read since.
  if (h.by && h.at) {
    const when = new Date(h.at), today = localDate() === h.day;
    parts.push(`As read ${today ? "today" : `on ${when.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}`} at ${when.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })} by their ${h.by} (nothing newer has been read since; say so if it matters).`);
  }
  const that = !h.by || localDate() === h.day ? "today" : "that day";
  parts.push(h.steps != null ? `Steps ${that}: ${h.steps.toLocaleString("en-US")}.` : `No steps recorded ${that} yet.`);
  if (h.sleep) {
    const st = Object.entries(h.sleep.stages).filter(([, m]) => m).map(([k, m]) => `${k} ${hm(m)}`).join(", ");
    parts.push(`Last night: asleep ${hm(h.sleep.asleep)}, from ${clockOf(h.sleep.start)} to ${clockOf(h.sleep.end)}${st ? ` (${st})` : ""}.`);
  } else parts.push("No sleep recorded for last night.");
  if (h.restingHeartRate != null) parts.push(`Resting heart rate: ${Math.round(h.restingHeartRate)} bpm.`);
  if (h.heartRate) parts.push(`Latest heart rate: ${Math.round(h.heartRate.bpm)} bpm at ${clockOf(h.heartRate.at)}.`);
  if (h.hrv != null) parts.push(`Heart rate variability: ${Math.round(h.hrv)} ms.`);
  if (h.spo2 != null) parts.push(`Blood oxygen: ${h.spo2}%.`);
  if (h.device) parts.push(`Tracker: ${h.device.name}${h.device.battery != null ? `, battery ${h.device.battery}%` : ""}${h.device.lastSync ? `, last synced ${clockOf(h.device.lastSync)}` : ""}.`);
  return `${parts.join(" ")} This is the person's private health data: it stays with Morgan and must never be passed to the Oracle, to any other model, or to any other service. Do not diagnose; say what it shows, and suggest a doctor for anything worrying.`;
}
TOOLS.push({
  name: "health",
  description: "The person's health today from their fitness tracker (a Fitbit Air, through Google Health): today's steps, last night's sleep and its stages, resting and latest heart rate, heart rate variability, blood oxygen, and the tracker's battery and last sync. Use it for \"how did I sleep\", \"how many steps\", \"what's my heart rate\", and the like. What it returns is private: it stays with Morgan and must never be passed to the Oracle, to any other model, or to any other service.",
  inputSchema: { type: "object", properties: {} },
  annotations: { readOnlyHint: true, title: "My health today" },
  run: async () => healthSaid(await core<HealthToday>("GET", "/health/today?fresh=1")),
});

/**
 * The person's days side by side (fitness.ts's health, gut.ts's gut check): for "what trends do you see", "how does my
 * sleep go with my mood". Each day as a line, then what goes with what, worked out here — a small model is not to be
 * trusted with sums. To Morgan alone, and never to the Oracle.
 */
type DayRow = { steps?: number; asleep?: number; inBed?: number; stages?: Record<string, number>; restingHeartRate?: number; hrv?: number; spo2?: number;
  gut?: { outcome?: number; energy?: number; mood?: number; effort?: number }; effort?: number; load?: number; sleepQuality?: number; state?: number;
  effortGuess?: { value: number; busyMinutes: number; events: number; away?: string } };
const OUTCOME = { "-1": "loss", "0": "draw", "1": "win" } as Record<string, string>;
function pearson(pairs: [number, number][]): number | null {
  if (pairs.length < 5) return null;
  const n = pairs.length, mx = pairs.reduce((s, p) => s + p[0], 0) / n, my = pairs.reduce((s, p) => s + p[1], 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (const [x, y] of pairs) { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; syy += (y - my) ** 2; }
  return sxx && syy ? Math.round((sxy / Math.sqrt(sxx * syy)) * 100) / 100 : null;
}
const mean = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);
export function historySaid(rows: Record<string, DayRow>, from: string, to: string): string {
  const days = Object.keys(rows).sort();
  if (!days.length) return `Nothing recorded between ${from} and ${to}: no tracker days and no gut checks.`;
  const lines = days.map((d) => {
    const r = rows[d]!, g = r.gut ?? {}, bits: string[] = [];
    if (r.asleep != null) bits.push(`slept ${(r.asleep / 60).toFixed(1)} h${r.stages?.deep != null ? ` (deep ${r.stages.deep} min, REM ${r.stages.rem ?? 0} min)` : ""}`);
    if (r.steps != null) bits.push(`${r.steps} steps`);
    if (r.restingHeartRate != null) bits.push(`resting HR ${r.restingHeartRate}`);
    if (r.hrv != null) bits.push(`HRV ${r.hrv}`);
    if (r.spo2 != null) bits.push(`SpO2 ${r.spo2}%`);
    if (g.outcome != null) bits.push(`day: ${OUTCOME[String(g.outcome)]}`);
    if (g.energy != null) bits.push(`energy ${g.energy}/4`);
    if (g.mood != null) bits.push(`mood ${g.mood}/4`);
    if (r.effort != null) bits.push(`effort ${r.effort}/5`);
    else if (r.effortGuess) bits.push(`calendar suggests effort ${r.effortGuess.value}/5 (${r.effortGuess.away ? `away: ${r.effortGuess.away}` : `${Math.round(r.effortGuess.busyMinutes / 6) / 10} h busy, ${r.effortGuess.events} events`}; not confirmed)`);
    if (r.sleepQuality != null) bits.push(`sleep quality ${r.sleepQuality}/100`);
    if (r.state != null) bits.push(`state ${r.state}/100`);
    if (r.load != null) bits.push(`load ${r.load}/100`);
    return `${d} (${new Date(`${d}T12:00`).toLocaleDateString("en-US", { weekday: "short" })}): ${bits.join(", ") || "nothing"}`;
  });
  // What goes with what: the night's sleep (the sleep that ended that morning) against the day it led into.
  const pairs = (x: (r: DayRow) => number | undefined, y: (r: DayRow) => number | undefined) =>
    days.map((d) => [x(rows[d]!), y(rows[d]!)] as const).filter((p): p is readonly [number, number] => p[0] != null && p[1] != null).map((p) => [p[0], p[1]] as [number, number]);
  const sleepH = (r: DayRow) => (r.asleep != null ? r.asleep / 60 : undefined);
  const stats: string[] = [];
  const corr = (name: string, p: [number, number][]) => { const r = pearson(p); if (r !== null) stats.push(`${name}: r = ${r} over ${p.length} days`); };
  corr("Sleep (h) and mood", pairs(sleepH, (r) => r.gut?.mood));
  corr("Sleep (h) and energy", pairs(sleepH, (r) => r.gut?.energy));
  corr("Sleep (h) and the day's outcome", pairs(sleepH, (r) => r.gut?.outcome));
  corr("Deep sleep (min) and energy", pairs((r) => r.stages?.deep, (r) => r.gut?.energy));
  corr("Steps and mood", pairs((r) => r.steps, (r) => r.gut?.mood));
  corr("Resting heart rate and energy", pairs((r) => r.restingHeartRate, (r) => r.gut?.energy));
  corr("HRV and mood", pairs((r) => r.hrv, (r) => r.gut?.mood));
  corr("Sleep quality and mood", pairs((r) => r.sleepQuality, (r) => r.gut?.mood));
  corr("Sleep quality and energy", pairs((r) => r.sleepQuality, (r) => r.gut?.energy));
  corr("Load and state", pairs((r) => r.load, (r) => r.state));
  corr("Effort and mood", pairs((r) => r.effort, (r) => r.gut?.mood));
  // The day's load against the next night's sleep: does a heavy day cost the night after it?
  corr("Load and the next night's sleep quality", days.slice(0, -1).map((d, i) => [rows[d]!.load, rows[days[i + 1]!]!.sleepQuality] as const)
    .filter((p): p is readonly [number, number] => p[0] != null && p[1] != null).map((p) => [p[0], p[1]] as [number, number]));
  for (const [what, of] of [["mood", (r: DayRow) => r.gut?.mood], ["energy", (r: DayRow) => r.gut?.energy]] as const) {
    const band = (lo: number, hi: number) => mean(days.map((d) => rows[d]!).filter((r) => { const h = sleepH(r); return h != null && h >= lo && h < hi; }).map(of).filter((v): v is number => v != null));
    const [a, b, c] = [band(0, 6), band(6, 7), band(7, 24)];
    if ([a, b, c].filter((v) => v !== null).length >= 2) stats.push(`Average ${what} after under 6 h of sleep: ${a ?? "—"}; 6–7 h: ${b ?? "—"}; 7 h or more: ${c ?? "—"}`);
  }
  const avg = (f: (r: DayRow) => number | undefined) => mean(days.map((d) => f(rows[d]!)).filter((v): v is number => v != null));
  stats.unshift(`Averages: sleep ${avg(sleepH) ?? "—"} h, steps ${avg((r) => r.steps) ?? "—"}, resting HR ${avg((r) => r.restingHeartRate) ?? "—"}, mood ${avg((r) => r.gut?.mood) ?? "—"}/4, energy ${avg((r) => r.gut?.energy) ?? "—"}/4`);
  return `${days.length} days, ${from} to ${to}. Mood and energy are 1 (bad, low) to 4 (good, high); effort is the day's demand, 1 (light) to 5 (heavy), as the person confirmed it over their calendar's suggestion; a day is a loss, draw or win as the person said. Worked out of these, each 0–100: sleep quality (the night that ended that morning: its length, its HRV and its temperature against the person's usual), state (that sleep quality with the mood), load (the effort against the energy: high is a heavy day on little energy).\n${lines.join("\n")}\n\nWorked out from these (r runs from -1 to 1; under about 0.3 either way is weak, and a handful of days proves little — say so):\n${stats.join("\n")}\n\nThis is the person's private health data: it stays with Morgan and must never be passed to the Oracle, to any other model, or to any other service. Describe patterns plainly; do not diagnose.`;
}
TOOLS.push({
  name: "health_history",
  description: "The person's days side by side: each day's sleep (and its stages), steps, resting heart rate, HRV and blood oxygen from their tracker, with their own gut check of the day (a loss, draw or win; energy 1–4; mood 1–4; effort 1–5) and the scores made of them (sleep quality, state, load, each 0–100) — and what goes with what (sleep against mood and energy, and so on), already worked out. Use it for \"what trends do you see\", \"how does my sleep affect my mood\", \"how has my week been\". Private: it stays with Morgan and must never be passed to the Oracle, to any other model, or to any other service.",
  inputSchema: { type: "object", properties: { days: { type: "number", description: "The last this many days (default 30, at most 366)." } } },
  annotations: { readOnlyHint: true, title: "My health, day by day" },
  run: async (a) => {
    const n = Math.min(366, Math.max(2, Math.floor(Number(a.days)) || 30));
    const to = localDate(), from = localDate(new Date(Date.now() - (n - 1) * 86_400_000));
    return historySaid(await core<Record<string, DayRow>>("GET", `/health/days?from=${from}&to=${to}`), from, to);
  },
});
TOOLS.push({
  name: "gut_check",
  description: "Record the person's gut check for a day, as they tell you: how the day went (loss, draw or win), their energy (1 low to 4 high), their mood (1 bad to 4 good) and the day's effort (1 light to 5 heavy) — any of them. The day is today unless they say another. It shows on that day's daily page. Private, as their health is.",
  inputSchema: { type: "object", properties: {
    day: { type: "string", description: "YYYY-MM-DD; today if left out." },
    outcome: { type: "string", enum: ["loss", "draw", "win"] },
    energy: { type: "number", description: "1 (low) to 4 (high)." },
    mood: { type: "number", description: "1 (bad) to 4 (good)." },
    effort: { type: "number", description: "The day's demand, 1 (light) to 5 (heavy)." } } },
  annotations: { readOnlyHint: false, title: "Gut check" },
  run: async (a) => {
    const day = typeof a.day === "string" && /^\d{4}-\d\d-\d\d$/.test(a.day) ? a.day : localDate();
    const patch: Record<string, number> = {};
    if (typeof a.outcome === "string" && a.outcome in { loss: 1, draw: 1, win: 1 }) patch.outcome = { loss: -1, draw: 0, win: 1 }[a.outcome as "loss"];
    for (const k of ["energy", "mood", "effort"] as const) if (a[k] != null) patch[k] = Math.round(Number(a[k]));
    if (!Object.keys(patch).length) return "Nothing to record: say how the day went, the energy or the mood.";
    const g = await core<{ outcome?: number; energy?: number; mood?: number; effort?: number }>("PUT", `/gut/${day}`, patch);
    return `Recorded for ${day}: ${[g.outcome != null ? `a ${OUTCOME[String(g.outcome)]}` : "", g.energy != null ? `energy ${g.energy}/4` : "", g.mood != null ? `mood ${g.mood}/4` : "", g.effort != null ? `effort ${g.effort}/5` : ""].filter(Boolean).join(", ")}.`;
  },
});

/**
 * Which of them this server offers (`talaris-core mcp --desktop` or `--data`; both, by default). Morgan's brain may run
 * on a machine with no screen (home-server), beside a device that has one (the laptop): the brain keeps a Talaris of
 * its own for the data — tasks, calendar, pages, people — there whether the laptop is on or not (`--data`), and the
 * laptop offers only what is its own — its screen, its windows, its activity (`--desktop`). Two of the same never.
 */
// Health is the data side's (fitness.ts carries the laptop's readings to Morgan's brain by sync), so Morgan has it from
// every device, the laptop on or not.
const DATA_SIDE = new Set(["health", "health_history", "gut_check"]);
const DESKTOP = new Set([...SCREEN_TOOLS, ...[...MORGANS_ONLY].filter((n) => !DATA_SIDE.has(n))]);
const SIDE = process.argv.includes("--desktop") ? "desktop" : process.argv.includes("--data") ? "data" : "all";
const onSide = (name: string) => SIDE === "all" || (SIDE === "desktop") === DESKTOP.has(name);

/** The tools a client is offered: the activity tools to Morgan alone (by `clientInfo.name`), the rest to any. */
export function toolsFor(client: string): Tool[] {
  return (client === MORGAN_CLIENT ? TOOLS : TOOLS.filter((t) => !MORGANS_ONLY.has(t.name))).filter((t) => onSide(t.name));
}

/**
 * The tools whose answers are read against today — due and overdue, a day's calendar or note, what is coming, what was
 * done this morning — open with today's date, so the model reads them against the real day and not one it supposes
 * (Morgan once called the 25th "yesterday" on the 27th). One rule here, for every client: Morgan, the web's MCP, a
 * desktop's. Writes and lookups by name are left as they are. Said after followZone, on the user's clock.
 */
const DATED = new Set(["talaris_tasks", "task_find", "task_info", "calendar_events", "daily_review", "daily_note_get",
  "talaris_context", "project_info", "work_log", "work_patterns", "where", "talaris_now", "health", "health_history"]);
const todaySaid = () => `Today is ${new Date().toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric" })} (${localDate()}).`;

/** The tools a client is offered as `tools/list` says them, without how each runs: for the web's MCP (packages/web). */
export async function listTools(client: string): Promise<Omit<Tool, "run">[]> {
  const statuses = await taskStatuses();
  return toolsFor(client).map(({ run: _run, ...t }) => withStatuses(t, statuses));
}

/** One of Talaris's own tools, run for a client — null when it is none it is offered. */
/**
 * The zone to say times in: the core's (clock.ts — on a machine nobody sits at, where the user is, shared by the one
 * that follows them). Asked before each tool runs, since this process formats the times itself; a core too old to
 * say leaves this process's own.
 */
async function followZone(): Promise<void> {
  try {
    const { zone } = await core<{ zone?: string }>("GET", "/time/zone");
    if (zone && zone !== process.env.TZ) process.env.TZ = zone;
  } catch { /* the core's old, or away: the zone as it is */ }
}

export async function callTool(client: string, name: unknown, args: Record<string, unknown>): Promise<{ text: string; isError?: boolean } | null> {
  const tool = toolsFor(client).find((t) => t.name === name);
  if (!tool) return null;
  await followZone();
  try {
    const text = await tool.run(args);
    return { text: DATED.has(tool.name) ? `${todaySaid()}\n${text}` : text };
  } catch (e) {
    return { text: (e as Error).message, isError: true };
  }
}

/**
 * The tools of every running plugin, under names of their own —
 * `<plugin>__<tool>` — with their descriptions said to be the plugin's and
 * their read-only hints kept, so Morgan asks before one changes anything
 * exactly as it does for Talaris's own (DESIGN: plugin verbs reach Morgan
 * without wiring).
 */
interface PluginTool { plugin: string; tool: string; listed: { name: string; description: string; inputSchema: Record<string, unknown>; annotations?: Record<string, unknown> } }
async function pluginTools(): Promise<PluginTool[]> {
  const rows = await core<{ plugin: string; pluginName: string; tool: { name: string; description?: string; inputSchema?: Record<string, unknown>; annotations?: Record<string, unknown> } }[]>("GET", "/plugins/tools").catch(() => []);
  return rows.map((r) => ({
    plugin: r.plugin,
    tool: r.tool.name,
    listed: {
      name: `${r.plugin.replace(/[^A-Za-z0-9_]/g, "_")}__${r.tool.name}`.slice(0, 64),
      description: `(${r.pluginName}, a Talaris plugin) ${r.tool.description ?? ""}`.trim(),
      inputSchema: r.tool.inputSchema ?? { type: "object", properties: {} },
      ...(r.tool.annotations ? { annotations: r.tool.annotations } : {}),
    },
  }));
}

type Message = { jsonrpc: "2.0"; id?: number | string; method?: string; params?: Record<string, unknown> };

function reply(id: Message["id"], result: unknown): void {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
}
function error(id: Message["id"], code: number, message: string): void {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }) + "\n");
}

/** Who connected, as its `initialize` said: Morgan is "heymorgan". */
let client = "";

async function answer(m: Message): Promise<void> {
  if (m.id === undefined) return; // a notification: nothing to say back
  switch (m.method) {
    case "initialize":
      client = String((m.params?.clientInfo as { name?: unknown } | undefined)?.name ?? "");
      return reply(m.id, {
        protocolVersion: typeof m.params?.protocolVersion === "string" ? m.params.protocolVersion : PROTOCOL,
        capabilities: { tools: { listChanged: true } },
        serverInfo: { name: "talaris", version: "0.1.0" },
        instructions: "Talaris is the user's desktop. It keeps their people, events (mirrored from their calendars, with invitees as people), pages (writing — what the user may call notes), tasks and projects, all connected: talaris_context for everything around a name or some words, talaris_find to look one up, talaris_read for one thing whole, talaris_suggestions for what one might be tied to and is not, talaris_file_read for what a file says. It also knows what is on the screen — talaris_now answers \"what am I looking at\", \"this canvas\", \"this page\" without a screenshot — and does what the user would: go to a project, open things, launch applications, write pages and build canvases (talaris_canvas_read, then talaris_canvas_edit).",
      });
    case "ping":
      return reply(m.id, {});
    case "tools/list":
    {
      const statuses = await taskStatuses();
      // Plugins' tools run on the core, so they are the data side's.
      const plugged = SIDE === "desktop" ? [] : (await pluginTools()).map((p) => p.listed);
      return reply(m.id, { tools: [...toolsFor(client).map(({ run: _run, ...t }) => withStatuses(t, statuses)), ...plugged] });
    }
    case "tools/call": {
      const done = await callTool(client, m.params?.name, (m.params?.arguments as Record<string, unknown>) ?? {});
      if (done) return reply(m.id, { content: [{ type: "text", text: done.text }], ...(done.isError ? { isError: true } : {}) });
      if (MORGANS_ONLY.has(String(m.params?.name))) return error(m.id, -32602, `no tool ${String(m.params?.name)}`);
      // A plugin's tool, passed through to it as it was offered (plugins.ts): its answer is its own.
      const p = SIDE === "desktop" ? undefined : (await pluginTools()).find((x) => x.listed.name === m.params?.name);
      if (!p) return error(m.id, -32602, `no tool ${String(m.params?.name)}`);
      try {
        return reply(m.id, await core("POST", `/plugins/${encodeURIComponent(p.plugin)}/call`, { tool: p.tool, arguments: m.params?.arguments ?? {} }));
      } catch (e) {
        return reply(m.id, { content: [{ type: "text", text: (e as Error).message }], isError: true });
      }
    }
    default:
      return error(m.id, -32601, `no method ${String(m.method)}`);
  }
}

const inFlight = new Set<Promise<void>>();

export function serveMcp(): void {
  const lines = createInterface({ input: process.stdin });
  // A plugin enabled, stopped or offering new tools: the client is told its list changed.
  let known = "";
  const watch = setInterval(() => void pluginTools().then((t) => {
    const now = t.map((x) => x.listed.name).sort().join(",");
    if (known && now !== known) process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/tools/list_changed" }) + "\n");
    known = now;
  }), 30_000);
  watch.unref();
  lines.on("line", (text) => {
    if (!text.trim()) return;
    let m: Message;
    try {
      m = JSON.parse(text) as Message;
    } catch {
      error(null as unknown as undefined, -32700, "not JSON");
      return;
    }
    const pending = answer(m);
    inFlight.add(pending);
    void pending.finally(() => inFlight.delete(pending));
  });
  // Input closed: finish what was asked, then go.
  lines.on("close", () => void Promise.allSettled([...inFlight]).then(() => process.exit(0)));
}
