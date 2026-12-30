// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * Morgan's Musings (docs/MUSINGS.md): what you are at, matched to something you keep. A page the browser has been
 * settled on for a while comes here with its words (`looked`); what is alike among your open tasks and projects, by
 * meaning and by shared words, goes to Morgan with it (heymorgan's `muse`, 1.28) to say which one it plainly is, or
 * none, as usual. What comes of it waits in Today: pin that task, or save the page to that project.
 *
 * **The words are not kept**, here or by Morgan: held while the page is judged, and let go of. Kept, sealed: the
 * musing (the page's title, or the document's, and address, what it was matched to and why) for a week; and what you turned down, for a
 * year, so that it is not said again. On this machine alone: it is no part of what syncs.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { basename, extname, isAbsolute, join } from "node:path";
import { BadRequest, NotFound } from "./errors.js";
import { getEntity, titleOf } from "./entities.js";
import { canvasName, canvasWords, readCanvas } from "./canvases.js";
import { textOf } from "./filetext.js";
import { localDate } from "./localtime.js";
import { findTasks } from "./lists.js";
import { likeness } from "./meaning.js";
import { morganCommand } from "./morgan-describe.js";
import { DAILY, readPage } from "./pages.js";
import { seal, unseal } from "./seal.js";
import { writeAtomic } from "./store.js";
import { isComplete, pinTask, pinnedAt, taskProjects } from "./tasks.js";
import { DATA_DIR, storeKey } from "./vault.js";
import { projectLinks, saveLink } from "./weblinks.js";

/**
 * A page in front of you, as the browser's helper sends it; `project`, the one the desktop is on. Or, from the desktop
 * (surfaces/musings.py), something being written: `doc` a file's path, its words as `text` or else read here as saved; a
 * draft's own name ("draft:wordcraft/…") with its `text`; or a page or canvas of Talaris's ("page:<project>/<path>",
 * "canvas:<project>/<id>"), read here; or, where a program's words can't be had, "title:<program>/<title>", judged by
 * that alone; or one of Talaris's panels ("panel:<name>"), with what it says. `app`, the program.
 */
export interface Looked { title?: string; url?: string; text?: string; project?: string; doc?: string; app?: string }
/** One as it is judged. */
export interface Look { title: string; url: string; text: string; project: string; page: string; form: Form; site: string; doc: boolean }
/** One musing. `target` is a task's id, or a project's (its workspace, where a page is saved). */
export interface Musing { id: string; at: number; page: string; url: string; title: string; kind: "task" | "project"; target: string; why: string; app?: string; answer?: "yes" | "no" }
/** As Today shows it. */
export interface MusingRow { id: string; kind: "task" | "project"; target: string; at: number; name: string; title: string; app: string; url: string; why: string }

const FILE = () => join(DATA_DIR, "musings.sealed");
const DAY = 86_400_000;
const KEEP = 7 * DAY, KEEP_NO = 365 * DAY;
/** How many of each go to Morgan. */
const TASKS = 8, PROJECTS = 4;
/** How alike in meaning, on `likeness`'s scale, for a thing to be worth asking about. Low: Morgan does the judging. */
const ALIKE = 0.55;
/** Too few words to know a page by. */
const FEWEST = 12;
/** …of what you wrote yourself: a note is short, and says what it means. */
const FEWEST_NOTED = 5;

/** A page's own name for itself: the same Google document at any of its addresses, and no page's place within it. */
export function pageKey(url: string, title = ""): string {
  let u: URL;
  try { u = new URL(url); } catch { throw new BadRequest("a page has a web address"); }
  if (!/^https?:$/.test(u.protocol)) throw new BadRequest("a page has a web address");
  // Gmail says which message is open after the #.
  if (u.hostname === "mail.google.com" && /[?&]compose=/.test(u.hash)) return `mail.google.com/writing/${title.toLowerCase()}`; // its address changes as it is saved
  if (u.hostname === "mail.google.com") return `mail.google.com/${u.hash.replace(/^#/, "").split("/").pop() || ""}`;
  const doc = u.hostname === "docs.google.com" ? /\/d\/([\w-]+)/.exec(u.pathname)?.[1] : undefined;
  return doc ? `docs.google.com/${doc}` : `${u.hostname}${u.pathname}${u.search}`;
}
const idOf = (page: string, target: string) => `mu_${createHash("sha256").update(`${page}\n${target}`).digest("hex").slice(0, 16)}`;

const COMMON = new Set(("a an and the to of for on in at by with from about into over up out it its is be are was this that i you we my our your "
  + "do get go make send set see check follow need new next document untitled google docs page").split(" "));
const words = (text: string) => new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !COMMON.has(w)).map((w) => w.replace(/(ing|ed|es|s)$/, "")));

/** What sort of thing a page is, by its address, in the word a task would use for it; and the others it goes by. */
const FORMS = {
  document: [], presentation: ["slides", "slide deck", "slideshow", "powerpoint"], spreadsheet: ["sheet", "excel", "workbook"],
  form: ["survey", "questionnaire"], email: ["mail", "message", "letter"], drawing: ["diagram"], "web page": [], panel: [],
} as const;
type Form = keyof typeof FORMS;
export function formOf(url: string): Form {
  const u = new URL(url), at = `${u.hostname}${u.pathname}`;
  const google = /^docs\.google\.com\/(?:a\/[^/]+\/)?(document|presentation|spreadsheets|forms|drawings)\//.exec(at)?.[1];
  if (google) return google === "spreadsheets" ? "spreadsheet" : google === "forms" ? "form" : google === "drawings" ? "drawing" : google as Form;
  if (/^(mail\.google\.com|outlook\.(live|office|office365)\.com|mail\.proton\.me|app\.fastmail\.com)\//.test(at)) return "email";
  // Office on the web, where the address says which.
  const office = /\/:([wxp]):\//.exec(u.pathname)?.[1] ?? /^(word|excel|powerpoint)[\w-]*\.(?:cloud\.microsoft|officeapps\.live\.com)/.exec(at)?.[1]?.replace("powerpoint", "p").replace("excel", "x").replace("word", "w");
  return office === "w" ? "document" : office === "x" ? "spreadsheet" : office === "p" ? "presentation" : "web page";
}
/** What a page is in, as you would say it: Gmail, Google Docs; else its site. */
export function appOf(url: string): string {
  if (!url) return "";
  const u = new URL(url), google = /^\/(?:a\/[^/]+\/)?(document|presentation|spreadsheets|forms|drawings)\//.exec(u.pathname)?.[1];
  if (u.hostname === "mail.google.com") return "Gmail";
  if (u.hostname === "docs.google.com" && google) return `Google ${{ document: "Docs", presentation: "Slides", spreadsheets: "Sheets", forms: "Forms", drawings: "Drawings" }[google]}`;
  return u.hostname.replace(/^www\./, "");
}
/** A page's title without what its site adds to it: whose mail it is, and what it is in, which is said beside it. */
export const plainTitle = (title: string, app: string): string =>
  (app === "Gmail" ? title.replace(/ - \S+@\S+ - .*$/, "") : title.replace(/ - Google (Docs|Slides|Sheets|Forms|Drawings)$/, "")).trim();

/** The same of a file, by its name; a draft is by its name's too, or a document. Undefined: not something written, and never read. */
export function fileForm(doc: string): Form | undefined {
  if (/^(page|canvas):[^/]+\/./.test(doc)) return "document";
  if (/^panel:\w+$/.test(doc)) return "panel";
  const e = extname(doc).toLowerCase();
  if (/^(draft|title):/.test(doc) && !/^\.(ods|odp)$/.test(e)) return "document";
  return /^\.(odt|docx?|rtf|md|markdown|txt|pdf|tex)$/.test(e) ? "document" : /^\.(ods|xlsx?|csv)$/.test(e) ? "spreadsheet" : /^\.(odp|pptx?)$/.test(e) ? "presentation" : undefined;
}
/** A task that names a sort of thing is not done in another: slides are no spreadsheet. A document may be the draft of any. */
export function wrongForm(task: string, form: Form): boolean {
  if (form !== "presentation" && form !== "spreadsheet" && form !== "form") return false;
  const names = (f: Form) => [f, ...FORMS[f]].some((w) => new RegExp(`\\b${w}s?\\b`, "i").test(task));
  return !names(form) && (["presentation", "spreadsheet", "form", "email"] as Form[]).some(names);
}
/** The short names of what is named at length: "Board of Education" is BOE, and BE. */
export function initials(text: string): string[] {
  const out = new Set<string>();
  for (const [run] of text.matchAll(/\p{Lu}[\p{L}’']+(?:[ \t]+(?:(?:of|for|the|and|in|on|&)[ \t]+)*\p{Lu}[\p{L}’']+){1,6}/gu)) {
    const parts = run.split(/[ \t]+/);
    // Any stretch of it: a title in capitals runs the name together with what is beside it.
    for (let i = 0; i < parts.length; i++) for (let j = i + 2; j <= Math.min(parts.length, i + 7); j++) {
      const some = parts.slice(i, j), letters = (w: string[]) => w.map((x) => x[0]!).join("").toLowerCase();
      for (const s of [letters(some), letters(some.filter((x) => /^\p{Lu}/u.test(x)))]) if (s.length > 2) out.add(s);
    }
  }
  return [...out];
}

/** How much of a thing's name is in the page: 0 to 1, and one word alone counts for half. */
export function named(name: string, page: Set<string>): number {
  const mine = [...words(name)], here = mine.filter((w) => page.has(w)).length;
  return mine.length ? (here / mine.length) * (here > 1 ? 1 : 0.5) : 0;
}

/** Kept now, but those past their time. */
function kept(now: number): Musing[] {
  const key = storeKey(); // locked stops here
  if (!existsSync(FILE())) return [];
  let all: Musing[];
  try { all = JSON.parse(unseal(key, readFileSync(FILE())).toString("utf8")) as Musing[]; } catch { return []; }
  return all.filter((m) => now - m.at <= (m.answer === "no" ? KEEP_NO : KEEP));
}
/** One kept, in place of any of its id; those past their time go with the writing. */
function keep(m: Musing, now: number): void {
  writeAtomic(FILE(), seal(storeKey(), JSON.stringify([...kept(now).filter((x) => x.id !== m.id), m])));
}

interface Choice { kind: "task" | "project"; target: string; title: string; about: string }
/** What the page may be, the likeliest first of each kind: never one turned down for it, one pinned already, or the project you are in. */
async function mayBe(look: Look, no: Set<string>): Promise<Choice[]> {
  const projects = taskProjects().filter((p) => !p.archived);
  const nameOf = new Map(projects.map((p) => [p.id, p.title]));
  const all: Choice[] = [], form = look.form;
  for (const r of findTasks({ status: "open", limit: 100_000 }) as unknown as { id: string; title?: string; due?: string; projects?: { id: string }[] }[]) {
    if (!r.title?.trim() || no.has(r.id) || wrongForm(r.title, form) || pinnedAt(getEntity(r.id))) continue;
    const where = (r.projects ?? []).map((p) => nameOf.get(p.id)).filter(Boolean).join(", ");
    all.push({ kind: "task", target: r.id, title: r.title, about: [where && `in ${where}`, r.due && `due ${r.due.slice(0, 10)}`].filter(Boolean).join(", ") });
  }
  // A panel lists tasks, and cards that are tasks: one only named there is no news. The panel's own name is what you are doing.
  if (form === "panel") {
    const flat = (s: string) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `, text = flat(look.text), title = flat(look.title);
    for (let i = all.length; i--;) { const t = flat(all[i]!.title); if (text.includes(t) && !title.includes(t) && !t.includes(title)) all.splice(i, 1); }
  }
  // A document is matched to tasks alone: there is no page to save to a project.
  for (const p of look.doc ? [] : projects) {
    if (!p.workspace || p.workspace === look.project || no.has(p.workspace)) continue;
    all.push({ kind: "project", target: p.workspace, title: p.title, about: p.description?.replace(/\s+/g, " ").trim().slice(0, 300) ?? "" });
  }
  if (!all.length) return [];
  const here = words(`${look.title} ${look.text} ${form === "web page" || form === "panel" ? "" : [form, ...FORMS[form]].join(" ")}`);
  for (const s of initials(`${look.title}\n${look.text}`)) here.add(s);
  // The page by its name, by its beginning, and by both: a document begun has only one, and a name may say nothing.
  const said = [`${form}: ${look.title}`, look.text.slice(0, 1200), `${look.title}. ${look.text.slice(0, 400)}`].filter((t) => t.trim());
  const alike = await likeness(said, all.map((c) => (c.kind === "project" && c.about ? `${c.title}: ${c.about}` : c.title)));
  const scored = all.map((c, i) => {
    const sense = alike ? Math.max(...alike.map((row) => row[i] ?? 0)) : 0, name = named(c.title, here);
    return { c, ok: sense >= ALIKE || name >= 0.5 || look.page.startsWith("title:"), score: sense + name * 0.4 };
  }).filter((x) => x.ok).sort((a, b) => b.score - a.score);
  // A title alone is little to go on: only what shares two words with it.
  if (look.page.startsWith("title:")) return scored.filter((x) => [...words(x.c.title)].filter((w) => here.has(w)).length > 1).slice(0, TASKS).map((x) => x.c);
  const best = (kind: Choice["kind"], most: number) => scored.filter((x) => x.c.kind === kind).slice(0, most).map((x) => x.c);
  return [...best("task", TASKS), ...best("project", PROJECTS)];
}

/** Morgan's to answer; a test puts its own here. */
export let judge = async (look: Look, choices: Choice[]): Promise<{ which: number; why: string } | null> => {
  const got = await morganCommand(`muse ${JSON.stringify({ title: look.title, what: look.form, site: look.site, text: look.page.startsWith("title:") ? "(Its words can't be read. Only the title and the program are known.)" : look.text.slice(0, 6000),
    choices: choices.map(({ kind, title, about }) => ({ kind, title, ...(about ? { about } : {}) })) })}`, 130_000);
  // Away, or from before it could muse: nothing is noticed.
  return got?.ok === true ? { which: Number(got.which) || 0, why: String(got.why ?? "") } : null;
};
export function setJudge(f: typeof judge): void { judge = f; }

const isDay = (doc: string) => new RegExp(`^page:[^/]+/${DAILY}(/|$)`).test(doc);
/** A page or a canvas of Talaris's: its name and its words. A canvas's cards are what it is about, not what you are writing: its notes alone. */
function ours(doc: string, part: string): { title: string; text: string } | null {
  const m = /^(page|canvas):([^/]+)\/(.+)$/.exec(doc);
  if (!m) return null;
  const [, kind, project, at] = m as unknown as [string, string, string, string];
  // A day's page is about the whole day, like a dozen tasks and none of them: only the part being written in, which comes with it.
  if (kind === "page") return isDay(doc) ? { title: "Daily note", text: part } : { title: at.split("/").pop()!, text: readPage(project, at) };
  const c = readCanvas(project, at);
  return { title: canvasName(project, c), text: canvasWords({ ...c, items: (c.items ?? []).filter((i) => (i.kind ?? "note") === "note") }, false) };
}
/** The words each was last judged by, as a digest: a page saved again, or a canvas with its cards moved about, says nothing new. */
const judged = new Map<string, string>();

/** What was sent, as it is judged: a file's words read here, as saved, unless they came with it. */
async function lookOf(asked: Looked): Promise<Look> {
  const title = String(asked.title ?? "").replace(/\s+/g, " ").trim().slice(0, 300), project = String(asked.project ?? "");
  const words = (t: unknown) => String(t ?? "").trim().slice(0, 20_000);
  if (asked.doc === undefined) {
    const url = String(asked.url ?? ""), page = pageKey(url, title);
    return { title, url, text: words(asked.text), project, page, form: formOf(url), site: new URL(url).hostname, doc: false };
  }
  const doc = String(asked.doc), form = fileForm(doc), draft = /^(draft|title|panel):/.test(doc), own = ours(doc, String(asked.text ?? ""));
  if (!form || !(draft || own || isAbsolute(doc))) throw new BadRequest("a document is a file, or a draft");
  return { title: own?.title || title || (draft ? "Untitled document" : basename(doc)), url: "", text: words(own ? own.text : draft || asked.text ? asked.text : await textOf(doc)), project,
    page: draft || own ? doc : `file:${doc}`, form, site: String(asked.app ?? "").slice(0, 80), doc: true };
}

/** One page or document judged; the musing made of it, or null. */
export async function lookAt(asked: Looked, now = Date.now()): Promise<Musing | null> {
  const look = await lookOf(asked), page = look.page;
  // What came of it, for when nothing shows: never what the page is, or what it was matched to.
  const tell = (what: string) => console.log(`musings: ${/^(page|canvas):/.test(page) ? "a note or canvas" : look.form}: ${what}`);
  if (!page.startsWith("title:") && `${look.title} ${look.text}`.split(/\s+/).length < (/^(page|canvas):/.test(page) ? FEWEST_NOTED : FEWEST)) { tell("too few words"); return null; }
  const digest = createHash("sha256").update(`${look.title}\n${look.text}`).digest("hex");
  if (look.doc && judged.get(page) === digest) return null;
  const mine = kept(now).filter((m) => m.page === page);
  // Said once a day of a page, whatever you made of it. A panel shows one thing and then another, and so does a day's page: once a day of each task.
  const several = look.form === "panel" || isDay(page);
  const today = several ? mine.filter((m) => localDate(new Date(m.at)) === localDate(new Date(now))).map((m) => m.target) : [];
  if (!several && mine.some((m) => m.answer !== "no" && localDate(new Date(m.at)) === localDate(new Date(now)))) { tell("said today already"); return null; }
  const choices = await mayBe(look, new Set([...today, ...mine.filter((m) => m.answer === "no").map((m) => m.target)]));
  if (!choices.length) { tell("nothing alike"); return null; }
  const said = await judge(look, choices);
  if (said && look.doc) judged.set(page, digest);
  const it = said && choices[said.which - 1];
  tell(`${choices.length} alike, ` + (!said ? "Morgan did not answer" : it ? `a ${it.kind}` : "none of them"));
  if (!it) return null;
  // The project has it already: nothing to offer.
  if (it.kind === "project" && projectLinks(it.target).some((l) => { try { return pageKey(l.url) === page; } catch { return false; } })) return null;
  const m: Musing = { id: idOf(page, it.target), at: now, page, url: look.url, title: look.title, kind: it.kind, target: it.target, why: said.why.slice(0, 160), ...(look.doc && look.site ? { app: look.site } : {}) };
  keep(m, now);
  return m;
}

let line: Promise<unknown> = Promise.resolve();
let latest = 0;
/** A page to be judged, when the one before it has been; one overtaken while it waited is let go of. Whether it made a musing. */
export function looked(look: Looked): Promise<{ made: boolean }> {
  if (look.doc === undefined) pageKey(String(look.url ?? ""));
  else if (!fileForm(String(look.doc))) throw new BadRequest("a document is a file, or a draft");
  const mine = ++latest;
  const done = line.then(async () => {
    if (mine !== latest) return { made: false };
    // Never the page's name or words in the log.
    try { return { made: Boolean(await lookAt(look)) }; } catch (e) { console.error(`musings: ${(e as Error).message.slice(0, 120)}`); return { made: false }; }
  });
  line = done;
  return done;
}

/** Today's, not yet answered, the latest first: what each was matched to by its name now; one done, pinned or gone left out. */
export function musings(now = Date.now()): MusingRow[] {
  const day = localDate(new Date(now)), projects = new Map(taskProjects().filter((p) => p.workspace && !p.archived).map((p) => [p.workspace!, p.title]));
  const seen = new Set<string>();
  return kept(now).filter((m) => !m.answer && localDate(new Date(m.at)) === day).sort((a, b) => b.at - a.at).flatMap((m) => {
    let name = projects.get(m.target);
    if (m.kind === "task") {
      try {
        const o = getEntity(m.target);
        name = isComplete(o) || pinnedAt(o, new Date(now)) || o.archived ? undefined : titleOf(o);
      } catch { name = undefined; }
    }
    // The same thing from two pages (an email written, then read as sent) is one.
    if (seen.has(m.target)) return [];
    seen.add(m.target);
    const app = m.app ?? appOf(m.url);
    return name ? [{ id: m.id, kind: m.kind, target: m.target, at: m.at, name, title: plainTitle(m.title, app), app, url: m.url, why: m.why }] : [];
  });
}

/** Taken up (the task pinned, the page saved to the project), or not this: then never said again of that pair. */
export function answerMusing(id: string, yes: boolean, now = Date.now()): MusingRow[] {
  const m = kept(now).find((x) => x.id === id);
  if (!m) throw new NotFound("no such musing");
  if (yes) {
    if (m.kind === "task") pinTask(m.target, true);
    else saveLink(m.target, { url: m.url, title: m.title });
  }
  keep({ ...m, answer: yes ? "yes" : "no" }, now);
  return musings(now);
}
