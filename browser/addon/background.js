// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The add-on's middle (docs/DESIGN.md, *The browser*): what talks to Talaris (browser/host.py), and what keeps each tab
// and window with its project. The sidebar asks it for things (`ask` in sidebar.js) and is told of what changes.

"use strict";

// ---------------------------------------------------------------- Talaris

const state = { here: false, project: null, oneDesktop: false, look: null };
const settings = { follow: "auto", colors: true, never: [], own: {} };
const pages = new Set(); // the sidebars open
let port = null, asked = 0;
const waiting = new Map();

function connect() {
  port = browser.runtime.connectNative("talaris");
  port.onMessage.addListener((m) => {
    if (m.event === "desktop") return desktop(m);
    if (m.event === "reads") return settle.told(m.reads);
    if (m.event === "morgan") return tell({ morgan: m.said });
    const w = waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    if (m.ok) w.done(m); else w.failed(new Error(m.error));
  });
  port.onDisconnect.addListener(() => {
    port = null;
    const was = state.here;
    state.here = false;
    settle.told(0);
    for (const w of waiting.values()) w.failed(new Error("Talaris is not answering"));
    waiting.clear();
    if (was) tell({ state: said() });
    setTimeout(connect, 10_000);
  });
}
/** One thing asked of Talaris, by its name in host.py. */
function talaris(what, more = {}) {
  return new Promise((done, failed) => {
    if (!port) return failed(new Error("Talaris is not answering"));
    const id = ++asked;
    waiting.set(id, { done, failed });
    port.postMessage({ ...more, id, do: what });
  });
}

async function desktop(m) {
  const before = state.project?.id;
  Object.assign(state, { here: true, project: m.project.id ? m.project : null, oneDesktop: m.oneDesktop, look: m.look });
  browser.storage.local.set({ look: m.look }); // for the colors to be right from the start, next time
  dress();
  tell({ state: said() });
  neverToo = Array.isArray(m.never) ? m.never : [];
  settle.told(m.reads);
  await ready;
  if (state.project && state.project.id !== before) await followTo(state.project.id);
}
function dress() {
  if (state.look && settings.colors) {
    const t = Look.theme(state.look);
    if (t) browser.theme.update(t);
  } else browser.theme.reset();
}
Look.light.addEventListener("change", () => { if (state.look?.mode === "system") { dress(); tell({ state: said() }); } });

const said = () => ({ here: state.here, project: state.project, look: state.look, settings });
function tell(m) { for (const p of pages) p.postMessage(m); }

// ---------------------------------------------------------------- tabs and their projects

/** Every tab and window with what is known of it: `{project, url, title, pinned, window}`, and a window's project. */
const tabs = new Map();
const windows = new Map();
/** When a tab of a window was last closed: Firefox then moves to another, which may be one put away. */
const closedAt = new Map();

const normal = (w) => w && w.type === "normal" && !w.incognito;

async function setTab(id, project) {
  const t = tabs.get(id);
  if (!t) return;
  t.project = project || null;
  await (project ? browser.sessions.setTabValue(id, "project", project) : browser.sessions.removeTabValue(id, "project")).catch(() => {});
  remember();
}
async function setWindow(id, project) {
  windows.set(id, project || null);
  if (project) await browser.sessions.setWindowValue(id, "project", project).catch(() => {});
  tell({ window: id, project: project || null });
}
/** The project a window is on: its own, else the one in front in Talaris. */
const projectOf = (windowId) => windows.get(windowId) || state.project?.id || null;

const facts = (t, project) => ({ project, url: t.url, title: t.title, pinned: t.pinned, window: t.windowId });

async function learn() {
  for (const w of await browser.windows.getAll({ windowTypes: ["normal"], populate: true })) {
    if (!normal(w)) continue;
    windows.set(w.id, await browser.sessions.getWindowValue(w.id, "project").catch(() => null) || null);
    // A tab from before the add-on is no project's, and stays in sight in every one.
    for (const t of w.tabs) tabs.set(t.id, facts(t, await browser.sessions.getTabValue(t.id, "project").catch(() => null) || null));
  }
}

const switching = new Map();
/** A window turned to a project, one turn at a time. */
function turnTo(windowId, project) {
  const next = (switching.get(windowId) || Promise.resolve()).then(() => turned(windowId, project)).catch((e) => console.error(e));
  switching.set(windowId, next);
  return next;
}
async function turned(windowId, project) {
  const here = (await browser.tabs.query({ windowId })).map((t) => ({ id: t.id, active: t.active, hidden: t.hidden, pinned: t.pinned, used: t.lastAccessed, project: tabs.get(t.id)?.project || null }));
  const plan = Plan.turn(here, project);
  await setWindow(windowId, project);
  if (plan.show.length) await browser.tabs.show(plan.show);
  if (plan.blank) await newTab(windowId, project);
  else if (plan.activate !== null) await browser.tabs.update(plan.activate, { active: true });
  if (plan.hide.length) await browser.tabs.hide(plan.hide);
}
async function newTab(windowId, project, more = {}) {
  const store = settings.own[project];
  const t = await browser.tabs.create({ windowId, active: true, ...(store ? { cookieStoreId: store } : {}), ...more });
  tabs.set(t.id, facts(t, project));
  await setTab(t.id, project);
  return t;
}

/** Talaris's project changed. */
async function followTo(project) {
  const all = (await browser.windows.getAll({ windowTypes: ["normal"], populate: true })).filter(normal)
    .map((w) => ({ id: w.id, used: Math.max(0, ...w.tabs.map((t) => t.lastAccessed || 0)), tabs: w.tabs.map((t) => ({ project: tabs.get(t.id)?.project || null })) }));
  for (const id of Plan.turning(all, project, { follow: settings.follow, oneDesktop: state.oneDesktop })) await turnTo(id, project);
}

browser.tabs.onCreated.addListener(async (t) => {
  if (t.incognito) return;
  await ready;
  // One brought back (undo close, a restored session) knows its own; one opened from a tab is its project's.
  const own = await browser.sessions.getTabValue(t.id, "project").catch(() => null);
  if (tabs.has(t.id)) return;
  const from = t.openerTabId != null ? tabs.get(t.openerTabId) : null;
  const project = own || (from && from.window === t.windowId ? from.project : null) || projectOf(t.windowId);
  tabs.set(t.id, facts(t, project));
  await setTab(t.id, project);
  // A project with logins of its own: a new, empty tab opened again among them. Not a page already loading.
  const store = settings.own[project];
  if (store && t.cookieStoreId === "firefox-default" && !own) {
    const now = await browser.tabs.get(t.id).catch(() => null);
    if (now && /^about:(newtab|home)$/.test(now.url)) {
      await newTab(t.windowId, project, { index: t.index + 1 });
      await browser.tabs.remove(t.id);
    }
  }
});
browser.tabs.onUpdated.addListener((id, change, t) => {
  const had = tabs.get(id);
  if (!had) return;
  Object.assign(had, { url: t.url, title: t.title, pinned: t.pinned, window: t.windowId });
  remember();
}, { properties: ["url", "title", "pinned"] });
browser.tabs.onAttached.addListener(async (id, { newWindowId }) => {
  await ready;
  const t = tabs.get(id);
  if (!t) return;
  t.window = newWindowId;
  if (windows.get(newWindowId) && t.project) await setTab(id, windows.get(newWindowId));
});
browser.tabs.onRemoved.addListener((id, { windowId, isWindowClosing }) => {
  // A window closing: its tabs are kept to be opened again, once it has gone (below).
  if (isWindowClosing) return;
  closedAt.set(windowId, Date.now());
  tabs.delete(id);
  remember();
});
browser.tabs.onActivated.addListener(async ({ tabId, windowId }) => {
  await ready;
  const t = tabs.get(tabId), on = windows.get(windowId);
  if (!t || !t.project || !on || t.project === on || t.pinned) return;
  await switching.get(windowId);
  if (t.project === windows.get(windowId)) return;
  // The project's last tab closed, and Firefox moved to one that was put away: a new tab here, not another project.
  if (Date.now() - (closedAt.get(windowId) || 0) < 800) {
    await newTab(windowId, on);
    await browser.tabs.hide(tabId);
    return;
  }
  // Gone to by name (the list of all tabs, the address bar): the window goes with it.
  await turnTo(windowId, t.project);
});
browser.windows.onCreated.addListener(async (w) => {
  if (!normal(w)) return;
  await ready;
  // A window being restored is given its project by Firefox a moment after it is made.
  await new Promise((r) => setTimeout(r, 400));
  if (windows.get(w.id)) return;
  const own = await browser.sessions.getWindowValue(w.id, "project").catch(() => null);
  await setWindow(w.id, own || state.project?.id || null);
});
browser.windows.onRemoved.addListener(async (id) => {
  await ready;
  const gone = [...tabs].filter(([, t]) => t.window === id);
  for (const [k] of gone) tabs.delete(k);
  windows.delete(id);
  await keepClosed(Plan.byProject(gone.map(([, t]) => t)));
  remember();
});

// ---------------------------------------------------------------- tabs kept, to be opened again

let sets = {};
async function keepClosed(by) {
  if (!Object.keys(by).length) return;
  for (const [project, list] of Object.entries(by)) sets[project] = Plan.keepSet(sets[project], list, Date.now());
  await browser.storage.local.set({ sets });
  tell({ sets: true });
}
let soon = 0;
/** What is open, by project, written down a moment after it changes: for a Firefox that ends without saying so. */
function remember() {
  clearTimeout(soon);
  soon = setTimeout(() => browser.storage.local.set({ open: Plan.byProject([...tabs.values()]) }), 1000);
}
/** At the start: what was open when Firefox last ended and was not restored. */
async function recover(open = {}) {
  const now = new Set([...tabs.values()].map((t) => t.url));
  const lost = {};
  for (const [p, list] of Object.entries(open)) if (!list.some((t) => now.has(t.url))) lost[p] = list;
  await keepClosed(lost);
}
async function reopen(windowId, project, at) {
  const set = (sets[project] || []).find((s) => s.at === at);
  if (!set) return;
  const store = settings.own[project];
  for (const t of set.tabs) {
    // Not loaded until gone to: twenty tabs at once would be twenty pages fetched.
    const made = await browser.tabs.create({ windowId, url: t.url, active: false, discarded: true, title: t.title, ...(store ? { cookieStoreId: store } : {}) })
      .catch(() => browser.tabs.create({ windowId, url: t.url, active: false }));
    tabs.set(made.id, facts({ ...made, url: t.url, title: t.title }, project));
    await setTab(made.id, project);
  }
  sets[project] = sets[project].filter((s) => s.at !== at);
  await browser.storage.local.set({ sets });
  tell({ sets: true });
  if (windows.get(windowId) !== project) await turnTo(windowId, project);
}

// ---------------------------------------------------------------- saving, and Morgan

const active = async (windowId) => (await browser.tabs.query({ active: true, ...(windowId ? { windowId } : { lastFocusedWindow: true }) }))[0];

let badge = 0;
function mark(ok, title) {
  clearTimeout(badge);
  browser.browserAction.setBadgeText({ text: ok ? "✓" : "!" });
  browser.browserAction.setTitle({ title });
  badge = setTimeout(() => { browser.browserAction.setBadgeText({ text: "" }); named(); }, ok ? 1600 : 5000);
}
async function savePage(tab, link) {
  await ready;
  const project = projectOf(tab.windowId);
  try {
    if (!project) throw new Error("Talaris is not answering");
    const { saved } = await talaris("save", { project, url: link?.url || tab.url, title: link?.title || (link ? "" : tab.title) });
    mark(true, saved.already ? `Already in ${saved.title}` : `Saved to ${saved.title}`);
    tell({ links: project });
  } catch (e) {
    mark(false, e.message);
    tell({ error: e.message });
  }
}
/** Never read: the sites named in the add-on's own settings, and those in Talaris's. */
let neverToo = [];
const isKept = (url) => Plan.kept(url, [...settings.never, ...neverToo]);
/** A page, for Morgan: `{title, url, text, chosen}`, or `{refused}` in words. When asked, or once settled on (settle.js). */
const readPage = async (windowId) => readTab(await active(windowId));
async function readTab(tab) {
  if (!tab || !Plan.web(tab.url)) return { refused: "Nothing to read here" };
  if (isKept(tab.url)) return { refused: "Not read: a private site" };
  // A Google document's words are not in its page. Its own logins (a container's) are not this request's, so not read there.
  if (Docs.exportOf(tab.url)) {
    const text = tab.cookieStoreId === "firefox-default" ? await Docs.read(tab.url) : null;
    return text === null ? { refused: Docs.NOT_GIVEN } : { title: tab.title, url: tab.url, text, chosen: "" };
  }
  const [got] = await browser.tabs.executeScript(tab.id, { file: "/read.js" }).catch(() => [null]);
  if (!got) return { refused: "Firefox does not let this page be read" };
  if (got.refused) return { refused: "Not read: it asks for a password or a card" };
  return got;
}

/** What you have settled on, handed to Talaris by itself while it says so (settle.js). */
const settle = Settle.make({
  front: async () => {
    const w = await browser.windows.getLastFocused({ populate: true });
    return normal(w) && w.focused ? w.tabs.find((t) => t.active) || null : null;
  },
  may: (tab) => Plan.web(tab.url) && !tab.incognito && !isKept(tab.url),
  read: readTab,
  send: (page) => talaris("looked", page),
});
browser.windows.onFocusChanged.addListener(() => settle.look());
browser.tabs.onActivated.addListener(() => settle.look());
browser.tabs.onUpdated.addListener(() => settle.look(), { properties: ["url", "status"] });

browser.browserAction.onClicked.addListener((tab) => savePage(tab));
let intent = null;
browser.commands.onCommand.addListener((name, tab) => {
  if (name === "ask-morgan") {
    browser.sidebarAction.open(); // first, while Firefox still counts it as the key's doing
    intent = { at: Date.now(), window: tab?.windowId, morgan: true };
    tell({ intent });
    return;
  }
  if (name === "save-page") (tab ? Promise.resolve(tab) : active()).then((t) => t && savePage(t));
});

const MENUS = [
  { id: "save-page", title: "Save page to project", contexts: ["page"] },
  { id: "save-link", title: "Save link to project", contexts: ["link"] },
  { id: "ask", title: "Ask Morgan about this", contexts: ["selection"] },
  { id: "sidebar", title: "Show the sidebar", contexts: ["browser_action"] },
  { id: "tab", title: "Move to project", contexts: ["tab"] },
];
for (const m of MENUS) browser.menus.create({ ...m, documentUrlPatterns: ["page", "link", "selection"].includes(m.contexts[0]) ? ["http://*/*", "https://*/*"] : undefined });
browser.menus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === "sidebar") browser.sidebarAction.open();
  else if (info.menuItemId === "save-page") savePage(tab);
  else if (info.menuItemId === "save-link") savePage(tab, { url: info.linkUrl, title: info.linkText });
  else if (info.menuItemId === "ask") {
    browser.sidebarAction.open();
    intent = { at: Date.now(), window: tab.windowId, morgan: true, page: isKept(tab.url) ? null : { title: tab.title, url: tab.url, text: info.selectionText, chosen: true } };
    tell({ intent });
  } else if (String(info.menuItemId).startsWith("to:")) moveTabs(tab, info.menuItemId.slice(3));
});
/** The tab, and those chosen with it, given to a project — or to every one. */
async function moveTabs(tab, project) {
  const chosen = await browser.tabs.query({ windowId: tab.windowId, highlighted: true });
  for (const t of chosen.some((x) => x.id === tab.id) ? chosen : [tab]) await setTab(t.id, project);
  const on = windows.get(tab.windowId);
  if (on) await turnTo(tab.windowId, on);
}
let listed = [];
async function listProjects() {
  const { projects } = await talaris("projects");
  const key = JSON.stringify(projects);
  if (key === JSON.stringify(listed)) return projects;
  for (const p of listed) browser.menus.remove(`to:${p.id}`);
  if (!listed.length) browser.menus.create({ id: "to:", parentId: "tab", title: "Every project" });
  listed = projects;
  for (const p of projects) browser.menus.create({ id: `to:${p.id}`, parentId: "tab", title: p.name.replace(/&/g, "&&") });
  named();
  return projects;
}
const nameOf = (id) => listed.find((p) => p.id === id)?.name || (state.project?.id === id ? state.project.name : "");
function named() { browser.browserAction.setTitle({ title: "Save to project" }); }
browser.menus.onShown.addListener((info, tab) => {
  // The project it would go to, by name, as the menu opens.
  const name = nameOf(projectOf(tab?.windowId));
  if (!name) return;
  browser.menus.update("save-page", { title: `Save page to ${name.replace(/&/g, "&&")}` });
  browser.menus.update("save-link", { title: `Save link to ${name.replace(/&/g, "&&")}` });
  browser.menus.refresh();
});

// ---------------------------------------------------------------- the sidebar's questions

/** Logins of its own for a project: a Firefox container, made the first time. */
async function ownLogins(project, on) {
  if (on && !settings.own[project]) {
    const name = nameOf(project) || "Project";
    const had = (await browser.contextualIdentities.query({ name }))[0];
    settings.own[project] = (had || await browser.contextualIdentities.create({ name, color: "toolbar", icon: "briefcase" })).cookieStoreId;
  } else if (!on) delete settings.own[project]; // the container stays, with its logins, for when it is wanted again
  await browser.storage.local.set({ settings });
  tell({ state: said() });
}

const ANSWERS = {
  start: async ({ window: w }) => { const i = intent && intent.window === w && Date.now() - intent.at < 5000 ? intent : null; if (i) intent = null; return { state: said(), project: projectOf(w), intent: i }; },
  talaris: ({ what, more }) => talaris(what, more),
  projects: async () => ({ projects: await listProjects() }),
  turn: ({ window: w, project }) => turnTo(w, project),
  sets: ({ project }) => ({ sets: (sets[project] || []).map((s) => ({ at: s.at, count: s.tabs.length, titles: s.tabs.slice(0, 12).map((t) => t.title) })) }),
  reopen: ({ window: w, project, at }) => reopen(w, project, at),
  read: ({ window: w }) => readPage(w),
  own: ({ project, on }) => ownLogins(project, on),
  settings: async ({ set }) => {
    for (const k of ["follow", "colors", "never"]) if (k in set) settings[k] = set[k];
    await browser.storage.local.set({ settings });
    dress();
    tell({ state: said() });
    return { settings };
  },
  /** A link pressed: the tab it is open in, else a new one, in the window's project. */
  visit: async ({ window: w, url, background }) => {
    if (!Plan.web(url)) return;
    const project = projectOf(w);
    const open = [...tabs].find(([, t]) => t.window === w && t.project === project && t.url === url);
    if (open && !background) return void await browser.tabs.update(open[0], { active: true });
    await newTab(w, project, { url, active: !background });
  },
};
browser.runtime.onConnect.addListener((p) => {
  if (p.name !== "page" || p.sender?.id !== browser.runtime.id) return;
  pages.add(p);
  p.onDisconnect.addListener(() => pages.delete(p));
  p.onMessage.addListener(async (m) => {
    try {
      await ready;
      const got = await ANSWERS[m.ask](m);
      p.postMessage({ id: m.id, got: got ?? {} });
    } catch (e) {
      p.postMessage({ id: m.id, error: e.message });
    }
  });
});

const ready = (async () => {
  const kept = await browser.storage.local.get(["settings", "look", "sets", "open"]);
  Object.assign(settings, kept.settings);
  sets = kept.sets || {};
  if (kept.look) { state.look = kept.look; dress(); }
  await learn();
  await recover(kept.open);
})().catch((e) => console.error(e));
connect();
listProjects().catch(() => {});
