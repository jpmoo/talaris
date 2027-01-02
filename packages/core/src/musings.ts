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
import { askDesktop } from "./desktop-notify.js";
import { BadRequest, NotFound } from "./errors.js";
import { connections, getEntity, titleOf } from "./entities.js";
import { canvasName, canvasWords, readCanvas } from "./canvases.js";
import { makeShortcut } from "./files.js";
import { textOf } from "./filetext.js";
import { gutDays } from "./gut.js";
import { fileLive, liveSoFar } from "./live.js";
import { localDate } from "./localtime.js";
import { findTasks } from "./lists.js";
import { likeness, searchMeaning } from "./meaning.js";
import { lastTime, meetingsAround } from "./meeting-about.js";
import { morganCommand } from "./morgan-describe.js";
import { DAILY, readPage, transferPage } from "./pages.js";
import { listProjects } from "./projects.js";
import { seal, unseal } from "./seal.js";
import { writeAtomic } from "./store.js";
import { createTask, isComplete, shapeOf, pinTask, pinnedAt, setDone, taskProjects } from "./tasks.js";
import { DATA_DIR, storeKey } from "./vault.js";
import { projectLinks, saveLink } from "./weblinks.js";

/**
 * A page in front of you, as the browser's helper sends it; `project`, the one the desktop is on. Or, from the desktop
 * (surfaces/musings.py), something being written: `doc` a file's path, its words as `text` or else read here as saved; a
 * draft's own name ("draft:wordcraft/…") with its `text`; or a page or canvas of Talaris's ("page:<project>/<path>",
 * "canvas:<project>/<id>"), read here; or, where a program's words can't be had, "title:<program>/<title>", judged by
 * that alone; or one of Talaris's panels ("panel:<name>"), with what it says. `app`, the program.
 */
export interface Looked {
  title?: string; url?: string; text?: string; project?: string; doc?: string; app?: string;
  /** What else to notice of it (Settings, Activity: a switch each): `finished`, `promises`, `earlier`, `belongs`. */
  also?: string[];
  /** What you say the program is for (Settings, Activity): "coffee, roasting". */
  keywords?: string;
  /** Mail: being written in the thread it answers; and just sent, with the words it was last read with. */
  writing?: boolean; sent?: boolean;
}
/** One as it is judged. */
export interface Look { title: string; url: string; text: string; project: string; page: string; form: Form; site: string; doc: boolean; belongs?: boolean; pinned?: boolean; keywords?: string }
/**
 * What sort of thing was noticed: what you are at is a task (`task`), or a page of a project (`project`), or a note or
 * file that a project should have (`belongs`); a task's work looks finished (`finished`); something said you will do
 * (`promise`); something of yours about the same matter (`earlier`); the meeting being listened to is about a project
 * (`meeting`); a meeting is near, and there is something to look at first (`coming`); something of your day
 * and your health, one against the other (`day`), or the day's gut check still to do (`gut`), both day-notice.ts's.
 */
export type Kind = "task" | "project" | "belongs" | "finished" | "promise" | "earlier" | "meeting" | "coming" | "day" | "gut";
/** Where a thing opens, as the desktop is asked for it (desktop_api.py). */
type Open = { do: "open"; kind: string; project: string; where: string } | { do: "glance"; key: string };
/** One musing. `target` is a task's id, or a project's (its workspace, where a page is saved; for a meeting, its card), or what is opened. */
export interface Musing { id: string; at: number; page: string; url: string; title: string; kind: Kind; target: string; why: string; app?: string; answer?: "yes" | "no"; answered?: number;
  /** What is said of it by name, where that is not a task's or a project's own. */
  name?: string; due?: string; open?: Open; until?: number }
/** As Today shows it. `quiet`: three of its kind running were turned down, so it is only there. */
export interface MusingRow { id: string; kind: Kind; target: string; at: number; name: string; title: string; app: string; url: string; why: string; due?: string; quiet?: boolean }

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
export const idOf = (page: string, target: string) => `mu_${createHash("sha256").update(`${page}\n${target}`).digest("hex").slice(0, 16)}`;

const COMMON = new Set(("a an and the to of for on in at by with from about into over up out it its is be are was this that i you we my our your "
  + "do get go make send set see check follow need new next document untitled google docs page").split(" "));
const words = (text: string) => new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !COMMON.has(w)).map((w) => w.replace(/(ing|ed|es|s)$/, "")));

/** What sort of thing a page is, by its address, in the word a task would use for it; and the others it goes by. */
const FORMS = {
  document: [], presentation: ["slides", "slide deck", "slideshow", "powerpoint"], spreadsheet: ["sheet", "excel", "workbook"],
  form: ["survey", "questionnaire"], email: ["mail", "message", "letter"], drawing: ["diagram"], "web page": [], panel: [], meeting: [],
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
export function kept(now: number): Musing[] {
  const key = storeKey(); // locked stops here
  if (!existsSync(FILE())) return [];
  let all: Musing[];
  try { all = JSON.parse(unseal(key, readFileSync(FILE())).toString("utf8")) as Musing[]; } catch { return []; }
  return all.filter((m) => now - m.at <= (m.answer === "no" ? KEEP_NO : KEEP));
}
/** One kept, in place of any of its id; those past their time go with the writing. */
export function keep(m: Musing, now: number): void {
  writeAtomic(FILE(), seal(storeKey(), JSON.stringify([...kept(now).filter((x) => x.id !== m.id), m])));
}

interface Choice { kind: "task" | "project"; target: string; title: string; about: string; pinned?: boolean }
/** What the page may be, the likeliest first of each kind: never one turned down for it, one pinned already, or the project you are in. */
async function mayBe(look: Look, no: Set<string>): Promise<Choice[]> {
  const projects = taskProjects().filter((p) => !p.archived);
  const nameOf = new Map(projects.map((p) => [p.id, p.title]));
  const all: Choice[] = [], form = look.form, home = look.doc ? listProjects().find((p) => p.home)?.id : undefined;
  for (const r of findTasks({ status: "open", limit: 100_000 }) as unknown as { id: string; title?: string; due?: string; projects?: { id: string }[] }[]) {
    if (!r.title?.trim() || no.has(r.id) || wrongForm(r.title, form)) continue;
    // One pinned already is no news; but that this is its work is worth knowing, to see it finished.
    const pinned = Boolean(pinnedAt(getEntity(r.id)));
    if (pinned && !look.pinned) continue;
    const where = (r.projects ?? []).map((p) => nameOf.get(p.id)).filter(Boolean).join(", ");
    all.push({ kind: "task", target: r.id, title: r.title, about: [where && `in ${where}`, r.due && `due ${r.due.slice(0, 10)}`].filter(Boolean).join(", "), ...(pinned ? { pinned } : {}) });
  }
  // A panel lists tasks, and cards that are tasks: one only named there is no news. The panel's own name is what you are doing.
  if (form === "panel") {
    const flat = (s: string) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `, text = flat(look.text), title = flat(look.title);
    for (let i = all.length; i--;) { const t = flat(all[i]!.title); if (text.includes(t) && !title.includes(t) && !t.includes(title)) all.splice(i, 1); }
  }
  // A document is matched to tasks alone, but for a note or a file that is in no project, where that is asked for.
  for (const p of look.doc && !look.belongs ? [] : projects) {
    if (!p.workspace || (p.workspace === look.project && !look.doc) || p.workspace === home || no.has(p.workspace)) continue;
    all.push({ kind: "project", target: p.workspace, title: p.title, about: p.description?.replace(/\s+/g, " ").trim().slice(0, 300) ?? "" });
  }
  if (!all.length) return [];
  const here = words(`${look.title} ${look.text} ${form === "web page" || form === "panel" ? "" : [form, ...FORMS[form]].join(" ")}`);
  for (const s of initials(`${look.title}\n${look.text}`)) here.add(s);
  // What its program is for, as you put it: one word of that in a task's name is enough to ask.
  const meant = words(look.keywords ?? ""), means = (c: Choice) => meant.size > 0 && c.kind === "task" && [...words(c.title)].some((w) => meant.has(w));
  for (const w of meant) here.add(w);
  // The page by its name, by its beginning, and by both: a document begun has only one, and a name may say nothing.
  const said = [`${form}: ${look.title}`, look.text.slice(0, 1200), `${look.title}. ${look.text.slice(0, 400)}`].filter((t) => t.trim());
  const alike = await likeness(said, all.map((c) => (c.kind === "project" && c.about ? `${c.title}: ${c.about}` : c.title)));
  const scored = all.map((c, i) => {
    const sense = alike ? Math.max(...alike.map((row) => row[i] ?? 0)) : 0, name = named(c.title, here);
    return { c, ok: sense >= ALIKE || name >= 0.5 || look.page.startsWith("title:") || means(c), score: sense + name * 0.4 };
  }).filter((x) => x.ok).sort((a, b) => b.score - a.score);
  // A title alone is little to go on: only what shares two words with it.
  if (look.page.startsWith("title:")) return scored.filter((x) => means(x.c) || [...words(x.c.title)].filter((w) => here.has(w)).length > 1).slice(0, TASKS).map((x) => x.c);
  const best = (kind: Choice["kind"], most: number) => scored.filter((x) => x.c.kind === kind).slice(0, most).map((x) => x.c);
  return [...best("task", TASKS), ...best("project", PROJECTS)];
}

/** Morgan's to answer; a test puts its own here. */
export let judge = async (look: Look, choices: Choice[]): Promise<{ which: number; why: string } | null> => {
  const got = await morganCommand(`muse ${JSON.stringify({ title: look.title, what: look.form, site: look.site, text: [look.page.startsWith("title:") ? "(Its words can't be read: only the title and the program are known.)" : look.text.slice(0, 6000),
    look.keywords && `The user says ${look.site} is what they use for: ${look.keywords}. So a task whose work is done by using ${look.site} is this one, even if the title does not name it. A task done away from the computer, or in another program, is 0.`].filter(Boolean).join("\n"),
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
    page: draft || own ? doc : `file:${doc}`, form, site: String(asked.app ?? "").slice(0, 80), doc: true, ...(asked.keywords ? { keywords: String(asked.keywords).replace(/\s+/g, " ").trim().slice(0, 200) } : {}) };
}

/** Whether a musing shown is over: a meeting begun, or done with. */
const over = (m: Musing, now: number) => (m.until !== undefined && now > m.until) || (m.kind === "meeting" && liveSoFar()?.page !== m.page);
/** What a page was matched to: about what you are at, not something else noticed in it. */
const MATCHED = new Set<Kind>(["task", "project", "belongs"]);

/** One page or document judged; the musing made of it, or null: one at most, and the likeliest to help first. */
export async function lookAt(asked: Looked, now = Date.now()): Promise<Musing | null> {
  const look = await lookOf(asked), also = new Set(asked.also ?? []);
  if (asked.sent) return sent(look, also, now);
  look.pinned = also.has("finished");
  look.belongs = also.has("belongs") && look.doc && loose(look.page);
  const digest = createHash("sha256").update(`${look.title}\n${look.text}\n${look.keywords ?? ""}`).digest("hex");
  if (look.doc && judged.get(look.page) === digest) return null;
  letFinish(look.page);
  const m = await matched(look, now);
  // Morgan away: all of it another time.
  if (m || m === undefined) return m ?? null;
  if (look.doc) judged.set(look.page, digest);
  const bare = look.page.startsWith("title:") || look.form === "panel";
  if (bare || `${look.title} ${look.text}`.split(/\s+/).length < FEWEST_NOTED) return null;
  if (also.has("finished")) await finishing(look, now);
  // What you write yourself, to someone or to yourself: not a page read, nor a document, which speaks for others.
  if (also.has("promises") && (/^(page|canvas):/.test(look.page) || (look.form === "email" && asked.writing === true && !writingNew(look.page)))) {
    const p = await promised(look, now);
    if (p) return p;
  }
  return also.has("earlier") && (look.doc || look.site === "docs.google.com") ? before(look, now) : null;
}

/** Matched to a task or a project of yours; undefined where Morgan did not answer. */
async function matched(look: Look, now: number): Promise<Musing | null | undefined> {
  const page = look.page;
  // What came of it, for when nothing shows: never what the page is, or what it was matched to.
  const tell = (what: string) => console.log(`musings: ${/^(page|canvas):/.test(page) ? "a note or canvas" : look.form}: ${what}`);
  if (!page.startsWith("title:") && `${look.title} ${look.text}`.split(/\s+/).length < (/^(page|canvas):/.test(page) ? FEWEST_NOTED : FEWEST)) { tell("too few words"); return null; }
  const mine = kept(now).filter((m) => m.page === page && MATCHED.has(m.kind));
  // Said once a day of a page, whatever you made of it. A panel shows one thing and then another, and so does a day's page: once a day of each task.
  const several = look.form === "panel" || isDay(page);
  const today = several ? mine.filter((m) => localDate(new Date(m.at)) === localDate(new Date(now))).map((m) => m.target) : [];
  if (!several && mine.some((m) => m.answer !== "no" && localDate(new Date(m.at)) === localDate(new Date(now)))) { tell("said today already"); return null; }
  const choices = await mayBe(look, new Set([...today, ...mine.filter((m) => m.answer === "no" || m.kind === "belongs").map((m) => m.target)]));
  if (!choices.length) { tell("nothing alike"); return null; }
  const said = await judge(look, choices);
  const it = said && choices[said.which - 1];
  tell(`${choices.length} alike, ` + (!said ? "Morgan did not answer" : it ? `a ${it.kind}` : "none of them"));
  if (!said) return undefined;
  if (!it) return null;
  // Pinned already: nothing to say, but known for its work from here on.
  const of = { id: idOf(page, it.target), at: now, page, url: look.url, title: look.title, target: it.target, why: said.why.slice(0, 160), ...(look.doc && look.site ? { app: look.site } : {}) };
  if (it.pinned) { keep({ ...of, kind: "task", answer: "yes" }, now); return null; }
  // The project has it already: nothing to offer.
  if (it.kind === "project" && !look.doc && projectLinks(it.target).some((l) => { try { return pageKey(l.url) === page; } catch { return false; } })) return null;
  const m: Musing = { ...of, kind: it.kind === "project" && look.doc ? "belongs" : it.kind };
  keep(m, now);
  return m;
}

// ------------------------------------------------------------ what else there is to notice

/** Morgan asked one thing more of it (heymorgan's `notice`, 1.29): null, not reached or from before it could. A test puts its own here. */
export let notice = async (ask: { op: "finished" | "promises" | "earlier" | "day" } & Record<string, unknown>): Promise<Record<string, unknown> | null> => {
  const got = await morganCommand(`notice ${JSON.stringify(ask)}`, 130_000);
  return got?.ok === true ? got : null;
};
export function setNotice(f: typeof notice): void { notice = f; }
const seen = (l: Look) => ({ title: l.title, what: l.form === "web page" ? "document" : l.form, site: l.site, text: l.text.slice(0, 8000) });
const note = (what: string) => console.log(`musings: ${what}`);

/** A note at Home's top, or a file in no project's folder: one a project might want. */
function loose(page: string): boolean {
  const all = listProjects();
  const m = /^page:([^/]+)\/(.+)$/.exec(page);
  if (m) return !isDay(page) && all.some((p) => p.id === m[1] && p.home);
  return page.startsWith("file:/") && !all.some((p) => page.startsWith(`file:${p.folder}/`));
}

/** An email begun by itself, not in the thread it answers: known when it is sent. */
const writingNew = (page: string) => page.startsWith("mail.google.com/writing/");
/** The open task a page is the work of, by what was made of it before; not one you said it is not. */
function workOf(page: string, now: number): string | undefined {
  return kept(now).filter((m) => m.page === page && m.kind === "task" && m.answer !== "no").sort((a, b) => b.at - a.at)
    .map((m) => m.target).find((id) => { try { const o = getEntity(id); return !isComplete(o) && !o.archived; } catch { return false; } });
}
/**
 * A task's work that reads as finished: said once it has been left alone a while, not as its last words are typed. Kept
 * waiting here, by page; read again meanwhile, it waits for that.
 */
export const patience = { ms: 5 * 60_000 };
const ending = new Map<string, NodeJS.Timeout>();
function letFinish(page: string): void { clearTimeout(ending.get(page)); ending.delete(page); }
function finish(look: Look, target: string, why: string, now: number): Musing | null {
  const id = idOf(`finished ${look.page}`, target);
  if (workOf(look.page, now) !== target || kept(now).some((m) => m.id === id)) return null;
  const m: Musing = { id, at: now, page: look.page, url: look.url, title: look.title, kind: "finished", target, why, ...(look.doc && look.site ? { app: look.site } : {}) };
  keep(m, now);
  return m;
}
async function finishing(look: Look, now: number): Promise<void> {
  const target = workOf(look.page, now);
  // Mail is finished when it is sent, and not before.
  if (!target || look.form === "email" || kept(now).some((m) => m.id === idOf(`finished ${look.page}`, target))) return;
  const got = await notice({ op: "finished", task: titleOf(getEntity(target)), ...seen(look) });
  note(got?.finished === true ? "looks finished" : got ? "not finished" : "Morgan did not say whether it is finished");
  if (got?.finished !== true) return;
  const t = setTimeout(() => {
    ending.delete(look.page);
    try { if (finish(look, target, String(got.why ?? "").slice(0, 160), Date.now())) askDesktop({ do: "mused" }); } catch { /* locked meanwhile */ }
  }, patience.ms);
  t.unref();
  ending.set(look.page, t);
}

/** An email sent: the task it was is done, and what it promises is yours to do. */
async function sent(look: Look, also: Set<string>, now: number): Promise<Musing | null> {
  const target = also.has("finished") ? workOf(look.page, now) : undefined;
  const p = also.has("promises") && look.text ? await promised(look, now) : null;
  return (target ? finish(look, target, "The email has been sent", now) : null) ?? p;
}

/** Something said there that you will do, that is no task yet. */
async function promised(look: Look, now: number): Promise<Musing | null> {
  // A line with a box is a task already, or is meant to be a list.
  const text = look.text.split("\n").filter((l) => !/^\s*[-*] \[[ xX]\]/.test(l)).join("\n").trim();
  if (text.split(/\s+/).length < FEWEST_NOTED) return null;
  const today = localDate(new Date(now));
  const got = await notice({ op: "promises", today, ...seen(look), text: text.slice(0, 8000) });
  const all = (Array.isArray(got?.promises) ? got.promises : []) as { text?: unknown; due?: unknown }[];
  note(got ? `${all.length} promised` : "Morgan did not say what was promised");
  // The same thing said another way is the same: more than half the words of either.
  const same = (a: string, b: string) => { const x = words(a), y = words(b), n = [...x].filter((w) => y.has(w)).length; return n > 0 && n * 2 > Math.min(x.size, y.size) && n * 3 >= Math.max(x.size, y.size); };
  const had = [...(findTasks({ status: "open", limit: 100_000 }) as unknown as { title?: string }[]).map((t) => t.title ?? ""), ...kept(now).filter((m) => m.kind === "promise").map((m) => m.name ?? "")];
  for (const x of all) {
    const name = String(x.text ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
    if (name.length < 4 || had.some((h) => same(h, name))) continue;
    const due = /^\d{4}-\d\d-\d\d$/.test(String(x.due)) && String(x.due) >= today ? String(x.due) : "";
    const m: Musing = { id: idOf(`promise ${look.page}`, name.toLowerCase()), at: now, page: look.page, url: look.url, title: look.title, kind: "promise", target: "", why: "", name, ...(due ? { due } : {}),
      ...(look.doc && look.site ? { app: look.site } : {}) };
    keep(m, now);
    return m;
  }
  return null;
}

/** Enough written to know what it is about, before looking for another like it. */
const FEWEST_EARLIER = 25;
/** Something of yours about the same matter, written before today. */
async function before(look: Look, now: number): Promise<Musing | null> {
  const mine = kept(now).filter((m) => m.page === look.page && m.kind === "earlier");
  if (look.text.split(/\s+/).length < FEWEST_EARLIER || mine.some((m) => localDate(new Date(m.at)) === localDate(new Date(now)))) return null;
  const self = look.page.replace(/^file:/, ""), plain = (t: string) => t.toLowerCase().replace(/\.\w{1,5}$/, "").trim();
  const no = new Set(mine.map((m) => m.target)), today = `/${localDate(new Date(now))}`;
  const found = (await searchMeaning(`${look.title}. ${look.text.slice(0, 1200)}`, { limit: 30, floor: 0.6 }))
    .filter((d) => /^(page|canvas|file|thread|event)$/.test(d.kind) && d.key !== look.page && d.abs !== self && !no.has(d.key)
      && !(d.kind === "page" && d.path?.endsWith(today)) && plain(d.title) !== plain(look.title) && d.passage.trim()).slice(0, 6);
  if (!found.length) return null;
  const got = await notice({ op: "earlier", ...seen(look), text: look.text.slice(0, 4000), earlier: found.map((d) => ({ title: d.title, text: d.passage })) });
  const it = got && found[(Number(got.which) || 0) - 1];
  note(`${found.length} written before, ` + (!got ? "Morgan did not answer" : it ? "one of them" : "none of them"));
  if (!it) return null;
  const open: Open = (it.kind === "page" || it.kind === "canvas") && it.project && it.path ? { do: "open", kind: it.kind, project: it.project, where: it.path } : { do: "glance", key: it.key };
  const m: Musing = { id: idOf(`earlier ${look.page}`, it.key), at: now, page: look.page, url: look.url, title: look.title, kind: "earlier", target: it.key, name: it.title, open, why: String(got!.why ?? "").slice(0, 160),
    ...(look.doc && look.site ? { app: look.site } : {}) };
  keep(m, now);
  return m;
}

// ------------------------------------------------------------ meetings

/** What the meeting's notes said when it was last asked about: asked again only when they say more. */
let heard = "";
/** The meeting being listened to, by Morgan's running notes of it (never the words): the project it is about. Asked by the desktop, about once a minute. */
export async function meetingNow(now = Date.now()): Promise<{ made: boolean }> {
  const l = liveSoFar();
  // One in a project already, by its event's card or your saying so, has nothing to be offered.
  if (!l || l.projects.length || l.points.length < 3) return { made: false };
  const digest = `${l.page} ${Math.floor(l.points.length / 3)}`;
  const mine = kept(now).filter((m) => m.page === l.page);
  if (digest === heard || mine.some((m) => m.answer !== "no")) return { made: false };
  heard = digest;
  const look: Look = { title: l.title, url: "", text: l.points.join("\n"), project: "", page: l.page, form: "meeting", site: "", doc: false };
  const choices = (await mayBe(look, new Set(mine.map((m) => m.target)))).filter((c) => c.kind === "project");
  if (!choices.length) return { made: false };
  const said = await judge(look, choices), it = said && choices[said.which - 1];
  note(`a meeting: ${choices.length} alike, ` + (!said ? "Morgan did not answer" : it ? "a project" : "none of them"));
  if (!it || liveSoFar()?.page !== l.page) return { made: false };
  keep({ id: idOf(l.page, it.target), at: now, page: l.page, url: "", title: l.title, kind: "meeting", target: it.target, why: said.why.slice(0, 160) }, now);
  return { made: true };
}

/** How long before a meeting there is something to say of it. */
const COMING_MS = 10 * 60_000;
/** The meeting about to begin, where there is something to look at first: the notes of last time, and your open tasks with who is coming. */
export function comingUp(now = Date.now()): { made: boolean } {
  let made = false;
  for (const m of meetingsAround(now, now + COMING_MS).filter((x) => x.start > now && x.start <= now + COMING_MS)) {
    const page = `event:${m.start}/${m.title.toLowerCase()}`;
    if (kept(now).some((x) => x.page === page)) continue;
    const last = lastTime(m, now), tasks = new Map<string, string>();
    for (const p of m.people ?? []) {
      if (p.id.startsWith("new:")) continue;
      try {
        for (const { entity: e } of [...connections(p.id).in, ...connections(p.id).out]) {
          const o = getEntity(e.id);
          if (e.id !== p.id && openTask(o)) tasks.set(e.id, p.name);
        }
      } catch { /* gone */ }
    }
    if (!last && !tasks.size) continue;
    const who = [...new Set(tasks.values())], n = tasks.size;
    const why = [last ? `Last time's notes, ${new Date(last.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : "", n ? `${n} open task${n === 1 ? "" : "s"} with ${who.length > 2 ? `${who[0]} and ${who.length - 1} others` : who.join(" and ")}` : ""].filter(Boolean).join("; ");
    const key = m.entity ? `e:${m.entity}` : `e:${(m.people ?? []).find((p) => p.name === who[0])?.id ?? ""}`;
    keep({ id: idOf(page, "coming"), at: now, page, url: "", title: m.title, kind: "coming", target: m.entity ?? "", name: m.title, why, until: m.start + 5 * 60_000,
      open: last ? { do: "open", kind: "page", project: last.project, where: last.where } : { do: "glance", key } }, now);
    made = true;
  }
  return { made };
}
/** A task that is still to be done. */
function openTask(o: ReturnType<typeof getEntity>): boolean {
  return shapeOf(o) !== null && !isComplete(o) && !o.archived;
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
  const seen = new Set<string>(), all = kept(now);
  // Three of a kind running turned down: not said any more, only here. But for a task, which is what Musings are for: a no
  // there is of that one guess.
  const tired = (kind: Kind) => { const last = all.filter((m) => m.kind === kind && m.answer).sort((a, b) => (b.answered ?? b.at) - (a.answered ?? a.at)).slice(0, 3); return last.length === 3 && last.every((m) => m.answer === "no"); };
  return all.filter((m) => !m.answer && localDate(new Date(m.at)) === day && !over(m, now)).sort((a, b) => b.at - a.at).flatMap((m) => {
    let name = m.name ?? projects.get(m.target);
    if (m.kind === "task" || m.kind === "finished") {
      try {
        const o = getEntity(m.target);
        name = isComplete(o) || (m.kind === "task" && pinnedAt(o, new Date(now))) || o.archived ? undefined : titleOf(o);
      } catch { name = undefined; }
    }
    // Its gut check said meanwhile.
    if (m.kind === "gut" && (gutDays(day, day)[day] as Record<string, unknown> | undefined)?.[m.target] != null) return [];
    // The same thing from two pages (an email written, then read as sent) is one.
    const key = m.kind === "promise" || m.kind === "day" ? m.id : m.kind === "coming" ? m.page : m.target;
    if (seen.has(key)) return [];
    seen.add(key);
    const app = m.app ?? appOf(m.url);
    return name ? [{ id: m.id, kind: m.kind, target: m.target, at: m.at, name, title: plainTitle(m.title, app), app, url: m.url, why: m.why, ...(m.due ? { due: m.due } : {}), ...(m.kind !== "task" && tired(m.kind) ? { quiet: true } : {}) }] : [];
  });
}

/** What a yes does, by the kind. */
async function take(m: Musing): Promise<void> {
  switch (m.kind) {
    case "task": pinTask(m.target, true); return;
    case "finished": setDone(m.target, true); return;
    case "project": saveLink(m.target, { url: m.url, title: m.title }); return;
    case "promise": createTask({ title: m.name!, ...(m.due ? { due: m.due } : {}) }); return;
    case "meeting": fileLive(m.page.slice("live:".length), m.target); return;
    case "belongs": {
      const at = /^page:([^/]+)\/(.+)$/.exec(m.page);
      if (!at) { await makeShortcut(m.target, m.page.slice("file:".length)); return; }
      const to = transferPage(at[1]!, at[2]!, m.target, null, false);
      // Shown where it is now: the drawer still on the old place would write it there again.
      askDesktop({ do: "open", kind: "page", project: m.target, where: to.path });
      return;
    }
    default: if (m.open) askDesktop(m.open);
  }
}
/** Taken up (the task pinned, the page saved to the project…), or not this: then never said again of that pair. */
export async function answerMusing(id: string, yes: boolean, now = Date.now()): Promise<MusingRow[]> {
  const m = kept(now).find((x) => x.id === id);
  if (!m) throw new NotFound("no such musing");
  if (yes) await take(m);
  keep({ ...m, answer: yes ? "yes" : "no", answered: now }, now);
  return musings(now);
}
