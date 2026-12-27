// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// What the add-on decides, apart from the browser it does it in (docs/DESIGN.md, *The browser*), so it can be tested:
// which tabs a window shows for a project, which windows change when the project does, which sets of tabs are kept to
// be opened again, and which pages Morgan is never given.

"use strict";

const Plan = (() => {
  /**
   * A window turned to a project: `{show, hide, activate, blank}`, tab ids. A tab of no project (`project` null: from
   * before the add-on, or put in every project) is always shown, and so is a pinned one, which Firefox will not hide.
   * `blank`: the project has no tab here to stand on, so one is opened.
   */
  function turn(tabs, project) {
    const mine = tabs.filter((t) => t.project === project);
    const away = tabs.filter((t) => t.project && t.project !== project && !t.pinned);
    const active = tabs.find((t) => t.active);
    const leaving = !active || away.includes(active);
    const last = [...mine].sort((a, b) => (b.used || 0) - (a.used || 0))[0];
    return {
      show: mine.filter((t) => t.hidden).map((t) => t.id),
      hide: away.filter((t) => !t.hidden).map((t) => t.id),
      activate: mine.length && !(active && mine.includes(active)) ? last.id : null,
      blank: !mine.length && leaving,
    };
  }

  /**
   * Which windows turn when Talaris's project changes. `follow`: "auto" (only where projects share one desktop — on
   * desktops of their own, a window is on its project's, and stays that project's), "always" or "never". Those that
   * hold some of its tabs; else the one last used.
   */
  function turning(windows, project, { follow = "auto", oneDesktop = false } = {}) {
    if (follow === "never" || (follow !== "always" && !oneDesktop) || !project) return [];
    const holding = windows.filter((w) => w.tabs.some((t) => t.project === project));
    if (holding.length) return holding.map((w) => w.id);
    const last = [...windows].sort((a, b) => (b.used || 0) - (a.used || 0))[0];
    return last ? [last.id] : [];
  }

  const web = (url) => /^https?:\/\//i.test(url || "");

  /** Tabs as kept to open again, by project: web pages only, in their order. */
  function byProject(tabs) {
    const out = {};
    for (const t of tabs) if (t.project && web(t.url)) (out[t.project] ||= []).push({ url: t.url, title: t.title || t.url, ...(t.pinned ? { pinned: true } : {}) });
    return out;
  }

  /** Sets of closed tabs kept for each project, the newest first: this many. The same set closed twice is one. */
  const SETS = 3;
  function keepSet(sets, tabs, at) {
    if (!tabs.length) return sets || [];
    const same = (a) => a.tabs.length === tabs.length && a.tabs.every((t, i) => t.url === tabs[i].url);
    return [{ at, tabs }, ...(sets || []).filter((s) => !same(s))].slice(0, SETS);
  }

  /** Sites Morgan is never given a page of: banks, payments, health records, password managers — and those you add. */
  const PRIVATE = /(^|[.-])(bank|banking|creditunion|paypal|venmo|wise|chase|citi|citibank|wellsfargo|capitalone|americanexpress|discover|usbank|pnc|schwab|fidelity|vanguard|robinhood|coinbase|intuit|turbotax|irs|mychart|healthcare|1password|bitwarden|lastpass|dashlane)([.-]|$)|bank\.[a-z.]+$|bankof|\.bank$/i;
  function kept(url, yours = []) {
    let host = "";
    try { host = new URL(url).hostname.toLowerCase(); } catch { return true; }
    if (!web(url)) return true;
    return PRIVATE.test(host) || yours.some((y) => { const s = String(y).trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\.|\/.*$/g, ""); return s && (host === s || host.endsWith(`.${s}`)); });
  }

  return { turn, turning, byProject, keepSet, kept, web, SETS };
})();
